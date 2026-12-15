"""Falling Keys Piano song-splitting server.

Serves the player in ../web and an API that splits a song into parts and turns each part into notes.
Run:  python app.py   (or start-server.bat on Windows). Then open the printed address on your phone.
"""
from __future__ import annotations

import io
import json
import os
import queue
import re
import socket
import sys
import threading
import time
import traceback
import uuid
from pathlib import Path

import numpy as np
import soundfile as sf
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

HERE = Path(__file__).resolve().parent
WEB = HERE.parent / "web"
SONGS = Path(os.environ.get("FKP_SONGS_DIR", HERE / "songs"))
SONGS.mkdir(parents=True, exist_ok=True)
PORT = int(os.environ.get("FKP_PORT", "8765"))
MAX_BYTES = 250 * 1024 * 1024  # about 20 minutes of 44.1 kHz stereo WAV
MAX_SECONDS = 12 * 60

app = FastAPI(title="Falling Keys Piano server")
jobs: dict[str, dict] = {}
work: "queue.Queue[tuple[str, np.ndarray, int, bool]]" = queue.Queue()
_lock = threading.Lock()


def _safe_name(s: str) -> str:
    s = re.sub(r"[\x00-\x1f<>]", "", s or "").strip()
    return s[:80] or "My song"


def _set(job_id: str, **kw):
    with _lock:
        jobs[job_id].update(kw)


def _worker():
    import pipeline

    while True:
        job_id, audio, sr, do_split = work.get()
        _set(job_id, state="running", progress=0.01, message="Starting")
        t0 = time.time()
        try:
            res = pipeline.process(audio, sr, lambda f, m: _set(job_id, progress=round(float(f), 3), message=m), do_split)
            with _lock:
                job = jobs[job_id]
                res.update(id=job_id, name=job["name"], at=int(time.time() * 1000), seconds=round(time.time() - t0, 1))
            (SONGS / f"{job_id}.json").write_text(json.dumps(res), encoding="utf-8")
            _set(job_id, state="done", progress=1.0, message="Done", result=res)
        except Exception as e:  # report the failure to the phone instead of dying
            traceback.print_exc()
            _set(job_id, state="error", message=f"Something went wrong: {e}")
        finally:
            work.task_done()


threading.Thread(target=_worker, daemon=True).start()


@app.get("/api/health")
def health():
    info = {"ok": True, "app": "falling-keys-piano", "queue": work.qsize()}
    try:
        import torch

        info["device"] = "cuda" if torch.cuda.is_available() else "cpu"
    except Exception:
        info["device"] = "unknown"
    return info


@app.post("/api/jobs")
async def create_job(request: Request, name: str = "My song", split: int = 1):
    body = await request.body()
    if not body:
        raise HTTPException(400, "No audio was sent.")
    if len(body) > MAX_BYTES:
        raise HTTPException(413, "That recording is too long.")
    try:
        audio, sr = sf.read(io.BytesIO(body), dtype="float32", always_2d=True)
    except Exception:
        raise HTTPException(400, "The server could not read that audio. The page should send a WAV file.")
    audio = audio.T  # (channels, samples)
    if audio.shape[1] < sr * 2:
        raise HTTPException(400, "That recording is shorter than two seconds.")
    if audio.shape[1] > sr * MAX_SECONDS:
        audio = audio[:, : sr * MAX_SECONDS]
    job_id = uuid.uuid4().hex[:12]
    with _lock:
        jobs[job_id] = {"id": job_id, "name": _safe_name(name), "state": "queued", "progress": 0.0,
                        "message": "Waiting for the laptop" if work.qsize() else "Starting", "created": time.time()}
    work.put((job_id, audio, sr, bool(split)))
    return {"id": job_id}


@app.get("/api/jobs/{job_id}")
def job_status(job_id: str):
    with _lock:
        job = jobs.get(job_id)
        if not job:
            raise HTTPException(404, "No such job. The server may have restarted.")
        return {k: v for k, v in job.items() if k != "created"}


def _song_path(song_id: str) -> Path:
    if not re.fullmatch(r"[0-9a-f]{12}", song_id):
        raise HTTPException(404, "No such song.")
    return SONGS / f"{song_id}.json"


@app.get("/api/songs")
def list_songs():
    out = []
    for f in SONGS.glob("*.json"):
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
            out.append({"id": d.get("id", f.stem), "name": d.get("name", f.stem), "at": d.get("at", 0), "duration": d.get("duration")})
        except Exception:
            continue
    out.sort(key=lambda x: -x["at"])
    return out


@app.get("/api/songs/{song_id}")
def get_song(song_id: str):
    p = _song_path(song_id)
    if not p.exists():
        raise HTTPException(404, "No such song.")
    return FileResponse(p, media_type="application/json")


@app.delete("/api/songs/{song_id}")
def delete_song(song_id: str):
    p = _song_path(song_id)
    if p.exists():
        p.unlink()
    return {"ok": True}


@app.middleware("http")
async def no_cache_for_page(request: Request, call_next):
    resp = await call_next(request)
    if request.url.path in ("/", "/index.html", "/core.js"):
        resp.headers["Cache-Control"] = "no-cache"
    return resp


app.mount("/", StaticFiles(directory=WEB, html=True), name="web")


def lan_addresses() -> list[str]:
    addrs = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))  # no packet is sent; this just picks the Wi-Fi interface
        addrs.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith("127."):
                addrs.add(ip)
    except OSError:
        pass
    return sorted(addrs)


if __name__ == "__main__":
    import uvicorn

    print("\nFalling Keys Piano server")
    print(f"  On this laptop:  http://localhost:{PORT}")
    for ip in lan_addresses():
        print(f"  On your phone:   http://{ip}:{PORT}   (same Wi-Fi)")
    print("  Stop with Ctrl+C.\n")
    sys.stdout.flush()
    uvicorn.run(app, host=os.environ.get("FKP_HOST", "0.0.0.0"), port=PORT, log_level="warning")
