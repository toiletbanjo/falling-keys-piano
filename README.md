# Falling Keys Piano

A falling-notes piano tutor for the phone. Notes fall onto an on-screen keyboard and land when it's time to play. Songs come from built-in demos, MIDI files, or recordings (humming, singing or solo piano) that are turned into notes in the browser.

## What Works Now

- Falling notes with a touch keyboard, computer-key playing (A W S E D F T G Y H U J K) and Web MIDI where the browser allows it
- Practice modes: Listen, Wait for Me, speed 20–120%, right or left hand alone, loop a section, drag to scrub
- Three levels: Easy (melody), Medium (melody plus left-hand chord roots), Full (the whole piece, or melody plus a left-hand pattern for hummed tunes)
- Recording to notes with Spotify's Basic Pitch, running in the page on TensorFlow.js
- Key, beat and chord detection for arranging (`web/core.js`)

## Run It

Serve the `web` folder with any static server, for example `npx serve web`, and open it. On an iPhone, open it in Safari and use Share > Add to Home Screen.

## Split Full Songs on Your Laptop

The `server` folder is a small Python app that splits a full song into vocals, drums, bass, guitar, piano and other (Demucs `htdemucs_6s`), writes down the notes in each part (Basic Pitch), and serves the player so your phone can use it over Wi-Fi.

On Windows:

1. Install Python 3.11 from python.org (tick "Add python.exe to PATH").
2. Double-click `server\install.bat` once. It makes a `.venv`, installs PyTorch (CPU build), Demucs and Basic Pitch, and downloads the Demucs model (about 1 GB in all).
3. Double-click `server\start-server.bat`. It prints an "On your phone" address such as `http://192.168.1.20:8765`.
4. On your phone, on the same Wi-Fi, open that address in Safari. If it won't load, allow Python through Windows Firewall on private networks when Windows asks.
5. Tap Songs > Split a Full Song and choose a recording: a voice memo of the song playing out loud, or a screen recording of a video.

When it finishes, a picker at the top switches between the Arrangement and each part on its own (Vocals, Piano, Guitar, Bass, Other), each at Easy, Medium and Full. Songs you split are saved in `server/songs` and listed under Songs on the Laptop.

A four-minute song takes roughly 3 to 6 minutes on a laptop CPU; an NVIDIA GPU is used automatically if PyTorch can see one.

## Layout

- `web/index.html` — the player, UI and audio
- `web/core.js` — cleanup, key, beat and chord detection, and arranging at three levels
- `web/bp.js`, `web/midi.js` — bundled Basic Pitch + TensorFlow.js, and Tone.js MIDI
- `web/model/` — the Basic Pitch model (weights stored as base64 JSON)
- `tools/build-basic-pitch/` — rebuilds the bundles: `npm install && npm run build`
- `server/app.py` — the laptop server (FastAPI): job queue, saved songs, and it serves `web/`
- `server/pipeline.py` — Demucs splitting and per-part Basic Pitch transcription

## Roadmap

1. Input: upload, hum or play. Humming and solo piano work on the phone now.
2. Separate a full song into parts (Demucs, server-side).
3. Transcribe: Basic Pitch on the phone; Transkun or ByteDance's piano model on a server for piano audio.
4. Arrange: melody plus chords at three levels; Pop2Piano for whole piano covers of pop songs (server-side).
5. Teach: scoring, a song library, and later a guitar mode.

## Open Choices

- Web app on the home screen, or a native iPhone wrapper (Capacitor or React Native; needs a Mac with Xcode, and the $99 a year Apple Developer Program for TestFlight)
- Where the server for full songs runs (own PC, free GPU host, or paid)
- Reading a real MIDI keyboard on iPhone needs the native app; Safari has no Web MIDI

## Credits

Basic Pitch and TensorFlow.js (Apache 2.0), Tone.js MIDI (MIT), Demucs (MIT), FastAPI (MIT), PyTorch (BSD). See their licenses in `node_modules` after building.
