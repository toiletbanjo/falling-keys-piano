# Falling Keys Piano

A falling-notes piano tutor for the phone. Notes fall onto an on-screen keyboard and land when it's time to play. Songs come from built-in demos, MIDI files, or recordings (humming, singing or solo piano) that are turned into notes in the browser.

## What Works Now

- Falling notes with a touch keyboard, computer-key playing (A W S E D F T G Y H U J K) and Web MIDI where the browser allows it
- Practice modes: Listen, Wait for Me, speed 20–120%, right or left hand alone, loop a section, drag to scrub
- Three levels: Easy (melody), Medium (melody plus left-hand chord roots), Full (the whole piece, or melody plus a left-hand pattern for hummed tunes)
- Add Song button: Record (listens through the microphone like a voice message, then writes the notes) or Upload a voice memo, song or video. The microphone needs the page opened at its own https address; inside the Claude app it is blocked, so use a Voice Memo and Upload there
- Humming and singing to notes with auto-tune (`web/voice.js`): a YIN pitch tracker follows the voice, then the page corrects how sharp or flat the singer is (overall and as they drift), snaps notes to the song's key, and ignores slides and vibrato
- Piano and full-song recordings to notes with Spotify's Basic Pitch, running in the page on TensorFlow.js
- iPhone sound: audio starts on the first tap and keeps playing with the ringer switch on silent
- Key, beat and chord detection for arranging (`web/core.js`)

## Run It

**On your phone:** the app is published to GitHub Pages from `web/` whenever `main` changes (`.github/workflows/pages.yml`). Open the Pages link in Safari, then Share > Add to Home Screen. The microphone Record button works there.

One-time setup: Settings > Pages > Source: GitHub Actions. A private repo needs GitHub Pro for Pages (free with the GitHub Student Developer Pack); the published site itself is public to anyone with the link.


Serve the `web` folder with any static server, for example `npx serve web`, and open it. On an iPhone, open it in Safari and use Share > Add to Home Screen.

## Split Full Songs on Your Laptop

The `server` folder is the song splitter: a small Python app that splits a full song into vocals, drums, bass, guitar, piano and other (Demucs `htdemucs_6s`) and writes down the notes in each part (Basic Pitch). It also opens a free Cloudflare quick tunnel, so the laptop gets an https address the app can reach from anywhere. The app is https, so it can't call a plain `http://192.168…` address, and an iPhone only lets https pages use the microphone.

On Windows:

1. Install Python 3.11 from python.org (tick "Add python.exe to PATH").
2. Double-click `server\install.bat` once. It makes a `.venv`, installs PyTorch (CPU build), Demucs and Basic Pitch, and downloads the Demucs model (about 1 GB in all).
3. Double-click `server\start-server.bat` and keep the window open. The first start downloads `cloudflared` (about 40 MB) into `server\bin`. It then shows a QR code.
4. Scan the code with the iPhone Camera. It opens the app with the splitter connected. (Or paste the `…trycloudflare.com` address under Songs > Song Splitter.)
5. Tap Add song, choose **A full song**, then Record (play the song out loud near the phone) or Upload (an MP3, a voice memo or a screen recording).

When it finishes, a picker at the top switches between the Arrangement and each part on its own (Vocals, Piano, Guitar, Bass, Other), each at Easy, Medium and Full. Split songs are saved in `server/songs` and listed under Songs on the Splitter.

The quick-tunnel address changes every time the splitter starts, so scan the new code each time. A four-minute song takes roughly 3 to 6 minutes on a laptop CPU; an NVIDIA GPU is used automatically if PyTorch can see one. Set `FKP_TUNNEL=0` to skip the tunnel.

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
- Where the server for full songs runs: the laptop for now (decided Dec 28, 2026); a cloud host later would just be a new splitter address
- Reading a real MIDI keyboard on iPhone needs the native app; Safari has no Web MIDI

## Credits

Basic Pitch and TensorFlow.js (Apache 2.0), Tone.js MIDI (MIT), Demucs (MIT), FastAPI (MIT), PyTorch (BSD). See their licenses in `node_modules` after building.
