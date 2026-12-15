"""Checks that everything the server needs is installed, and downloads the Demucs model (about 50 MB) once."""
import sys
import time

print(f"Python {sys.version.split()[0]}")
ok = True
for mod in ["torch", "demucs", "soundfile", "fastapi", "uvicorn", "onnxruntime", "librosa", "basic_pitch"]:
    try:
        __import__(mod)
        print(f"  {mod}: ok")
    except Exception as e:
        ok = False
        print(f"  {mod}: MISSING ({e})")
if not ok:
    sys.exit("Something is missing. Run install.bat again.")

import numpy as np
import pipeline

t = time.time()
print("Loading the Demucs model (the first time downloads it)...")
pipeline._load_demucs()
print("Loading the Basic Pitch model...")
pipeline._load_bp()
sr = 44100
x = np.arange(sr * 3) / sr
tone = (0.3 * np.sin(2 * np.pi * 261.63 * x)).astype(np.float32)
res = pipeline.process(np.stack([tone, tone]), sr, lambda f, m: None)
print(f"Test song split into: {', '.join(res['parts']) or 'nothing (fine for a test tone)'}")
print(f"All good ({time.time() - t:.0f} s). Start the server with start-server.bat.")
