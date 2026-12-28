"""Song splitting and transcription.

split(): Demucs htdemucs_6s turns a mix into vocals, drums, bass, guitar, piano and other.
transcribe_parts(): Basic Pitch (ONNX model, no TensorFlow) turns each pitched part into notes,
and the drum part into onset times for the beat estimate.

Audio goes in and out with soundfile and numpy, so neither ffmpeg nor torchaudio's file I/O is needed.
"""
from __future__ import annotations

import os
import tempfile
import threading
from typing import Callable, Dict, List, Tuple

import numpy as np

Progress = Callable[[float, str], None]

DEMUCS_MODEL = os.environ.get("FKP_DEMUCS_MODEL", "htdemucs_6s")

# Basic Pitch settings per part: onset threshold, frame threshold, shortest note (ms), lowest and highest Hz.
BP_SETTINGS = {
    "vocals": dict(onset_threshold=0.5, frame_threshold=0.3, minimum_note_length=100, minimum_frequency=70, maximum_frequency=1400),
    "bass": dict(onset_threshold=0.5, frame_threshold=0.3, minimum_note_length=80, minimum_frequency=30, maximum_frequency=400),
    "guitar": dict(onset_threshold=0.55, frame_threshold=0.35, minimum_note_length=70, minimum_frequency=70, maximum_frequency=1600),
    "piano": dict(onset_threshold=0.5, frame_threshold=0.3, minimum_note_length=60, minimum_frequency=27, maximum_frequency=4200),
    "other": dict(onset_threshold=0.6, frame_threshold=0.4, minimum_note_length=80, minimum_frequency=50, maximum_frequency=2500),
    "mix": dict(onset_threshold=0.6, frame_threshold=0.4, minimum_note_length=80, minimum_frequency=30, maximum_frequency=3000),
}

# A part quieter than this (RMS relative to the loudest part) is treated as absent.
SILENT_RATIO = 0.06

_model_lock = threading.Lock()
_demucs = None
_bp_model = None


def _device() -> str:
    import torch

    if torch.cuda.is_available():
        return "cuda"
    return "cpu"


def _load_demucs():
    global _demucs
    with _model_lock:
        if _demucs is None:
            from demucs.pretrained import get_model

            m = get_model(DEMUCS_MODEL)
            m.eval()
            _demucs = m
    return _demucs


def _load_bp():
    global _bp_model
    with _model_lock:
        if _bp_model is None:
            from basic_pitch import ICASSP_2022_MODEL_PATH
            from basic_pitch.inference import Model

            _bp_model = Model(ICASSP_2022_MODEL_PATH)
    return _bp_model


class _TqdmShim:
    """Stands in for the tqdm module inside demucs.apply so its chunk loop reports progress to us."""

    def __init__(self, cb: Callable[[float], None]):
        self.cb = cb

    def tqdm(self, iterable, *a, **k):
        items = list(iterable)
        total = len(items) or 1
        for i, x in enumerate(items):
            yield x
            self.cb((i + 1) / total)


def split(audio: np.ndarray, sr: int, progress: Progress) -> Tuple[Dict[str, np.ndarray], int]:
    """audio: float32 (channels, samples). Returns ({part: float32 (2, samples)}, sample rate)."""
    import torch
    import demucs.apply as dapply

    model = _load_demucs()
    progress(0.0, "Splitting the song into parts")
    wav = torch.from_numpy(np.ascontiguousarray(audio, dtype=np.float32))
    if wav.shape[0] == 1:
        wav = wav.repeat(2, 1)
    elif wav.shape[0] > 2:
        wav = wav[:2]
    if sr != model.samplerate:
        import julius

        wav = julius.resample_frac(wav, sr, model.samplerate)
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8
    wav = (wav - mean) / std

    # A bag of models runs each sub-model in turn; spread progress across them.
    n_models = len(getattr(model, "models", [model]))
    state = {"done": 0}

    def on_chunk(f):
        progress(min(1.0, (state["done"] + f) / n_models), "Splitting the song into parts")
        if f >= 1:
            state["done"] += 1

    old = getattr(dapply, "tqdm", None)
    dapply.tqdm = _TqdmShim(on_chunk)
    try:
        with torch.no_grad():
            out = dapply.apply_model(model, wav[None], device=_device(), shifts=1, split=True, overlap=0.25, progress=True)[0]
    finally:
        if old is not None:
            dapply.tqdm = old
    out = out * std + mean
    return {name: out[i].cpu().numpy() for i, name in enumerate(model.sources)}, model.samplerate


def _rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(x, dtype=np.float64)))) if x.size else 0.0


def _to_mono_22k(x: np.ndarray, sr: int) -> np.ndarray:
    import librosa

    mono = x.mean(0) if x.ndim == 2 else x
    return librosa.resample(mono.astype(np.float32), orig_sr=sr, target_sr=22050)


def notes_from(mono22k: np.ndarray, settings: dict) -> List[dict]:
    """Run Basic Pitch on 22.05 kHz mono audio. Returns [{p, s, d, v}]."""
    import soundfile as sf
    from basic_pitch.inference import predict

    model = _load_bp()
    fd, path = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    try:
        sf.write(path, mono22k, 22050, subtype="PCM_16")
        _, _, events = predict(path, model, melodia_trick=True, **settings)
    finally:
        try:
            os.remove(path)
        except OSError:
            pass
    out = []
    for e in events:
        s, t, p, amp = float(e[0]), float(e[1]), int(e[2]), float(e[3])
        if t - s <= 0.02:
            continue
        out.append({"p": p, "s": round(s, 3), "d": round(t - s, 3), "v": round(min(1.0, amp), 2)})
    out.sort(key=lambda n: (n["s"], n["p"]))
    return out


def drum_onsets(x: np.ndarray, sr: int) -> List[float]:
    import librosa

    mono = x.mean(0) if x.ndim == 2 else x
    y = librosa.resample(mono.astype(np.float32), orig_sr=sr, target_sr=22050)
    on = librosa.onset.onset_detect(y=y, sr=22050, units="time", backtrack=False)
    return [round(float(t), 3) for t in on]


def transcribe_parts(parts: Dict[str, np.ndarray], sr: int, progress: Progress) -> dict:
    levels = {k: _rms(v) for k, v in parts.items()}
    loudest = max(levels.values()) or 1.0
    result = {"parts": {}, "levels": {k: round(v / loudest, 3) for k, v in levels.items()}, "drums": []}
    pitched = [k for k in ("vocals", "piano", "guitar", "bass", "other") if k in parts]
    steps = len(pitched) + (1 if "drums" in parts else 0)
    i = 0
    for name in pitched:
        progress(i / steps, f"Finding the notes in the {name} part")
        if levels[name] / loudest >= SILENT_RATIO:
            result["parts"][name] = notes_from(_to_mono_22k(parts[name], sr), BP_SETTINGS[name])
        i += 1
    if "drums" in parts:
        progress(i / steps, "Finding the beat in the drums")
        if levels["drums"] / loudest >= SILENT_RATIO:
            result["drums"] = drum_onsets(parts["drums"], sr)
    progress(1.0, "Done")
    return result


def process(audio: np.ndarray, sr: int, progress: Progress, do_split: bool = True) -> dict:
    """Whole pipeline. progress(fraction 0..1, message)."""
    duration = audio.shape[-1] / sr
    if not do_split:
        res = {"parts": {"mix": notes_from(_to_mono_22k(audio, sr), BP_SETTINGS["mix"])}, "levels": {}, "drums": []}
        res["duration"] = round(duration, 2)
        return res
    # Splitting takes most of the time; weight progress 80/20.
    parts, psr = split(audio, sr, lambda f, m: progress(0.02 + 0.78 * f, m))
    res = transcribe_parts(parts, psr, lambda f, m: progress(0.8 + 0.2 * f, m))
    res["duration"] = round(duration, 2)
    res["model"] = DEMUCS_MODEL
    return res
