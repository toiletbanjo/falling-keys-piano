"""Falling Keys Piano song-splitting server.

Serves the player in ../web and an API that splits a song into parts and turns each part into notes.
Run:  python app.py   (or start-server.bat on Windows).

It also opens a free Cloudflare quick tunnel, which gives the laptop an https address. The app on
GitHub Pages (https) can only call an https server, and iPhones only allow the microphone on https
pages, so this is what lets Record and Upload in the app reach the splitter from anywhere.
Set FKP_TUNNEL=0 to skip the tunnel and use the plain Wi-Fi address only.
"""
from __future__ import annotations

import io
import json
import os
import platform
import queue
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import traceback
import uuid
from pathlib import Path

import numpy as np
import soundfile as sf
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

HERE = Path(__file__).resolve().parent
WEB = HERE.parent / "web"
SONGS = Path(os.environ.get("FKP_SONGS_DIR", HERE / "songs"))
SONGS.mkdir(parents=True, exist_ok=True)
PORT = int(os.environ.get("FKP_PORT", "8765"))
MAX_BYTES = 250 * 1024 * 1024  # about 20 minutes of 44.1 kHz stereo WAV
MAX_SECONDS = 12 * 60
APP_URL = os.environ.get("FKP_APP_URL", "https://toiletbanjo.github.io/falling-keys-piano/")

app = FastAPI(title="Falling Keys Piano server")
# The app on GitHub Pages calls this server from another origin.
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST", "DELETE"], allow_headers=["Content-Type"], max_age=3600)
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


# ---------- the https tunnel ----------
TUNNEL_RE = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com")


def find_cloudflared() -> str | None:
    """cloudflared on PATH, in its usual Windows install folders, or downloaded once into server/bin."""
    exe = "cloudflared.exe" if os.name == "nt" else "cloudflared"
    cands = [os.environ.get("FKP_CLOUDFLARED"), shutil.which("cloudflared"), str(HERE / "bin" / exe)]
    if os.name == "nt":
        for pf in (os.environ.get("ProgramFiles", ""), os.environ.get("ProgramFiles(x86)", "")):
            if pf:
                cands.append(os.path.join(pf, "cloudflared", "cloudflared.exe"))
    for c in cands:
        if c and os.path.isfile(c):
            return c
    asset = {("Windows", "AMD64"): "cloudflared-windows-amd64.exe", ("Windows", "ARM64"): "cloudflared-windows-amd64.exe",
             ("Linux", "x86_64"): "cloudflared-linux-amd64", ("Linux", "aarch64"): "cloudflared-linux-arm64"}.get((platform.system(), platform.machine()))
    if not asset:
        return None
    dest = HERE / "bin" / exe
    url = f"https://github.com/cloudflare/cloudflared/releases/latest/download/{asset}"
    print(f"  Downloading cloudflared (one time, about 40 MB) from {url}")
    try:
        import urllib.request

        dest.parent.mkdir(exist_ok=True)
        tmp = dest.with_suffix(".part")
        urllib.request.urlretrieve(url, tmp)
        tmp.replace(dest)
        dest.chmod(0o755)
        return str(dest)
    except Exception as e:
        print(f"  Could not download cloudflared: {e}")
        return None


def print_link(tunnel: str):
    link = APP_URL + "?splitter=" + tunnel
    print("\n  Secure address for the app:  " + tunnel)
    print("  On your phone, scan this code with the Camera app (it opens the app already connected):\n")
    try:
        import qrcode

        qr = qrcode.QRCode(border=2)
        qr.add_data(link)
        qr.print_ascii(invert=True)
    except Exception:
        pass
    print("  Or open:  " + link)
    print("  Or open the secure address itself in Safari; it serves the app too.\n")
    sys.stdout.flush()


def start_tunnel():
    exe = find_cloudflared()
    if not exe:
        print("  No secure link: cloudflared was not found. The app on GitHub Pages can't reach this laptop without it.")
        return None
    proc = subprocess.Popen([exe, "tunnel", "--no-autoupdate", "--url", f"http://localhost:{PORT}"],
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace")

    def read():
        shown = False
        for line in proc.stdout:
            m = TUNNEL_RE.search(line)
            if m and not shown:
                shown = True
                print_link(m.group(0))
        if not shown:
            print("  The secure link stopped before it started. Check the internet connection and restart.")

    threading.Thread(target=read, daemon=True).start()
    return proc


if __name__ == "__main__":
    import atexit

    import uvicorn

    print("\nFalling Keys Piano song splitter")
    print(f"  On this laptop:  http://localhost:{PORT}")
    for ip in lan_addresses():
        print(f"  Same Wi-Fi:      http://{ip}:{PORT}   (no microphone there; use the secure link)")
    print("  Keep this window open while you use the app. Stop with Ctrl+C.")
    sys.stdout.flush()
    if os.environ.get("FKP_TUNNEL", "1") != "0":
        tp = start_tunnel()
        if tp:
            atexit.register(tp.terminate)
    uvicorn.run(app, host=os.environ.get("FKP_HOST", "0.0.0.0"), port=PORT, log_level="warning")
