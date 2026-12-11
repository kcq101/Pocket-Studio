# Pocket Studio PS-1

A portable music workstation for Android phones, held in landscape. It combines a synthesizer, drum machine, step sequencer, multitrack recorder, mixer, arranger and sound-design lab in one offline-capable Progressive Web App styled after late-70s to early-90s studio hardware.

- **KEYS**: an adaptive multi-touch keyboard (1–4 octaves, adjustable key sizes, one or two manuals), with velocity from touch position, sustain, pitch-bend and mod strips, octave shift, chord memory, scale highlight and lock, and a clock-synced arpeggiator. It has 30 factory instruments.
- **DRUMS**: 16 velocity-sensitive pads, 8 kits (128 original sounds), per-pad pitch, level, pan, decay, start and end, sends, velocity response and choke groups. The 16/32-step sequencer has per-step velocity, swing, 8 pattern slots, copy, clear, chains and genre templates. Pad hits can be recorded live.
- **MIXER**: channel strips with LED meters, fader, pan, mute, solo, reverb and delay sends, and per-channel 3-band EQ, filter, compressor and drive. The master section has a reverb, tempo-synced ping-pong delay, EQ, glue compressor, limiter and analog VU meters.
- **ARRANGE**: a timeline with loop region, song sections (Intro, Verse, Chorus…), and clips you can move, resize, trim, split and duplicate. It also has a piano roll with quantize, transpose, velocity and key detection, plus MIDI and audio recording, overdub, count-in, tempo, tap tempo and time signature.
- **LAB**: a synth programming page with two oscillators (6 waveforms, unison and detune), FM, sub, noise, a multimode filter with envelope, amp ADSR, LFO, glide and mono, chorus, an oscilloscope, non-destructive editing, and Save As custom presets.
- **Studio menu**: projects (new from genre starters, open, rename, duplicate, delete) with autosave to IndexedDB. Export covers WAV mixdown (whole song or loop × N), per-track stems and a Standard MIDI File. Settings cover haptics, polyphony, the scheduling buffer and reduced visuals.

## Run it

```bash
npm install
npm run dev          # http://localhost:5173 (use --host to try on a phone on the same Wi-Fi)
npm run build        # production PWA in dist/ (service worker precaches everything, ~2.5 MB)
npm run preview
```

Install on Android: open the hosted build in Chrome, then choose ⋮ → **Add to Home screen** / **Install app**. The app opens full-screen in landscape and works offline.

Tests (Playwright + Chrome; the dev server must be running):

```bash
npx playwright install chromium   # or set CHROME=/path/to/chrome
npm test
```

## Docs

- [User guide](docs/USER_GUIDE.md): make a beat, layer parts, arrange, save and export
- [Architecture](docs/ARCHITECTURE.md): technical decisions and module map
- [Development log](docs/DEVLOG.md): milestones, test results and open issues
- [Known limitations and roadmap](docs/LIMITATIONS.md)
- [Sound and asset credits](docs/CREDITS.md)
