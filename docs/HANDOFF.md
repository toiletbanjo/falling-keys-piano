# Handoff Notes (Dec 15, 2026)

## Where Things Stand

- **Prototype:** `web/` is a phone-friendly falling-keys player. Easy, Medium and Full levels; Listen and Wait for Me modes; speed, one hand and A/B loop practice; chord names over the keys. It plays the built-in demos, MIDI files and recordings (hum, solo piano, or a rough full song) that it turns into notes with Spotify's Basic Pitch inside the browser.
- **Arranging logic:** `web/core.js` (no DOM, runs in Node too). Key detection, beat estimate, chord detection, skyline melody, cleanup and the three levels.
- **Basic Pitch bundle:** `web/bp.js` built from `tools/build-basic-pitch/`. Model weights are base64 JSON in `web/model/` because the hosting page refused `.bin` files.

## What Aidan Asked For Next

His main goal, in his words: "I need to be able to just play a song up to the speaker or share a youtube video and an arrangement to pop out." He also wants to see each instrument and the vocal on its own, and arrangements at several levels. He said "Build it" to a song-splitting server that runs on his Windows laptop.

## Song-Splitting Server: Built (Dec 15, 2026)

Steps 1 to 7 below are built: `server/` (see the README for setup), `Core.prepareStems` and `Core.arrangePart` in `web/core.js`, and the part picker plus Split a Full Song section in the player. The section only appears when the page is opened from the server.

Tested in a Linux sandbox: Basic Pitch (ONNX) on real audio, the Demucs code path with a random-weight `htdemucs_6s`-shaped model (the real weights host was blocked there), and the whole upload, progress, part picker and saved-songs flow in a phone-sized browser. Not yet run with the real Demucs weights or on Aidan's Windows laptop.

Next ideas: Pop2Piano for a piano-cover style Full level, using the real bass part for the left hand in Full, and HTTPS so the phone can record live.

## Splitter Reaches the App (Dec 28, 2026)

Aidan: "it needs to be able to seperate the stems when i play a song into the speakers or upload an mp3". He chose to keep splitting on the laptop, reached over a secure link. In the Add Song screen, "A full song" now goes to the splitter for both Record and Upload when one is connected. The splitter opens a Cloudflare quick tunnel and prints a QR code that opens the GitHub Pages app with `?splitter=<https address>`; the app saves the address. The server allows cross-origin calls (CORS).

## Original Plan for the Song-Splitting Server

1. `server/`: a small Python app (FastAPI + uvicorn) that also serves `web/`, so his phone can open it from the laptop on the same Wi-Fi.
2. The browser decodes the recording (voice memos are .m4a) and uploads 16-bit WAV, so the server needs no ffmpeg.
3. Demucs `htdemucs_6s` splits vocals, drums, bass, guitar, piano and other. Load audio with soundfile and call `demucs.apply.apply_model` directly to avoid torchaudio file I/O.
4. Basic Pitch on each stem. The pip package pins TensorFlow below 2.15.1 (needs Python 3.11 or older), so install `basic-pitch --no-deps` plus onnxruntime, librosa, scipy, pretty_midi, resampy, mir_eval and scikit-learn, and use the bundled `nmp.onnx`.
5. Jobs run in a background thread; the page polls for progress (a 4-minute song may take several minutes on a laptop CPU).
6. In `core.js`, add a `prepareStems` step: melody from the vocal part (falling back to the top line of piano, guitar or other), chords from bass, piano, guitar and other, beat from all parts including drums.
7. In the player, add a part picker (Arrangement, Vocals, Piano, Guitar, Bass, Other) so each part can be viewed on its own.
8. Later: Pop2Piano for a full piano cover style, live mic once the app is served over HTTPS or wrapped as a native app.

## Limits to Keep

- No downloading audio from YouTube links (YouTube's terms forbid it). Playing a video out loud or screen-recording it is the route.
- Demucs says its piano part has a lot of bleed; expect the Piano view to be rough.
- Aidan likes proper capitalization in titles and headings.
