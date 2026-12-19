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

## Layout

- `web/index.html` — the player, UI and audio
- `web/core.js` — cleanup, key, beat and chord detection, and arranging at three levels
- `web/bp.js`, `web/midi.js` — bundled Basic Pitch + TensorFlow.js, and Tone.js MIDI
- `web/model/` — the Basic Pitch model (weights stored as base64 JSON)
- `tools/build-basic-pitch/` — rebuilds the bundles: `npm install && npm run build`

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

Basic Pitch and TensorFlow.js (Apache 2.0), Tone.js MIDI (MIT). See their licenses in `node_modules` after building.
