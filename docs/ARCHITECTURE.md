# Architecture

## Technology choices

| Concern | Choice | Why |
|---|---|---|
| UI | React 19 + TypeScript + Vite | Component model for five dense workspaces, fast builds. React never drives audio timing. |
| State | zustand + immer | Small, non-React-bound store. The audio engine reads `getState()` directly. Immutable snapshots make undo/redo cheap (structural sharing). |
| Audio | **Custom Web Audio engine** (no Tone.js) | Native nodes (Oscillator, Biquad, Gain, Convolver, DynamicsCompressor) run on the audio thread, which is the most efficient path on Android. Owning the scheduler lets live playback and offline export share the same code. It also avoids ~200 KB of dependency and Tone's global Transport, which fights per-project clocks. |
| AudioWorklet | Recorder only (`public/worklets/recorder.js`) | Sample-accurate capture with start/stop at context frames. Synthesis uses native nodes because they cost less CPU than JS DSP on phones. |
| Storage | IndexedDB via `idb-keyval` | Projects (JSON), recorded audio (Float32 PCM), user presets, project index. |
| Offline/PWA | `vite-plugin-pwa` (Workbox) | Precaches app, fonts, worklet and piano samples (~2.5 MB). Landscape, full-screen manifest. |
| Fonts | Barlow Condensed + Share Tech Mono, bundled via @fontsource | No network dependency. |

The app needs no account, subscription or network once installed. All dependencies are MIT/ISC/OFL.

## Module map (`src/`)

```
engine/
  context.ts        AudioContext creation, resume on visibility/device change, latency
  timer.ts          Web Worker heartbeat (not throttled like setInterval)
  engine.ts         Live engine: track sources, the single shared clock + lookahead scheduler,
                    loop wrap, count-in, metronome, live input, event bus for UI flashes
  events.ts         PURE: project timeline -> events for a tick range (live + export share it)
  instrument.ts     Hybrid polyphonic instrument (synth voices + multisample voices), voice
                    stealing, mono/legato/glide, sustain, bend, LFO, chorus
  presets.ts        30 factory presets + loudness trim table
  sampleLibrary.ts  Lazy multisample loading/decoding (Salamander Grand)
  drumSynth.ts      128 original drum sounds synthesised offline into AudioBuffers; 8 kits
  drumMachine.ts    Pad playback: pitch, start/end, decay, pan, sends, velocity, choke groups
  mixer.ts          Channel strips (EQ, filter, drive, comp, pan, fader, mute/solo, sends,
                    meters), reverb (procedural IR), ping-pong delay, master bus + limiter
  exporter.ts       OfflineAudioContext render using the same graph; WAV encoder; SMF writer
  performer.ts      Touch -> chords, scale lock, clock-synced arpeggiator
  theory.ts         Scales, chords, progressions, Krumhansl key detection
  audioStore.ts     Recorded audio cache + waveform peaks
  settings.ts       Device settings (haptics, polyphony, lookahead, visuals)
state/
  types.ts          Project model (plain JSON). PPQ = 96 ticks per quarter.
  store.ts          Store, mutate() with history coalescing, undo/redo, autosave
  db.ts             IndexedDB persistence
  defaults.ts       New-project factory, kit pad defaults, drum templates
  presetOps.ts      Non-destructive preset editing (project-local working copies)
  trackOps.ts       Add/delete/duplicate tracks
studio.ts           Controller: store <-> engine wiring, transport, MIDI/audio recording
ui/                 Design system (controls.tsx, icons.tsx, index.css) and workspaces
```

## Timing: one clock for everything

- Positions are **ticks** (96 PPQ). A 16th note is 24 ticks.
- `engine.schedule()` runs every 20 ms from a worker timer. It schedules all events in the next `lookahead` seconds (default 120 ms) at exact `AudioContext` times. It never relies on UI timers for sound.
- The loop wrap is handled inside the scheduler. An anchor list maps context time to tick across wraps and tempo changes (`tickAt`). The UI, recording and arpeggiator all read this one mapping, so no workspace has its own clock.
- Drum steps, MIDI clips, audio clips, the metronome and the arpeggiator are all driven by this clock. In the automated test, 16th-note intervals came out at exactly 125.000 ms at 120 BPM, and live pad strikes did not disturb them.
- Recording timestamps live input at `currentTime - outputLatency`, so takes line up with what the performer heard.

## Live and export parity

`collectEvents(project, from, to)` is a pure function. Live playback feeds its events to the live graph. `renderProject()` builds a fresh `MixerGraph`, instruments and drum machines on an `OfflineAudioContext` and feeds them the same events. WAV export therefore contains exactly what plays live, including effects, sends and mute/solo.

## Hybrid sound engine

- **Sample voices:** the Salamander Grand multisample (29 zones, minor thirds), with a velocity-tracking low-pass that stands in for velocity layers, a hammer transient, release and detune. Grand, Upright and Felt piano are all built from it.
- **Synth voices:** 2 oscillators (sine, triangle, saw, square, 25% pulse, noise) × up to 5 unison voices, plus sub, noise and FM (a modulator into the carrier frequency with a decaying index). Then optional drive, a multimode biquad with key-tracking and envelope (on `detune`), and an amp ADSR. Envelope releases are computed analytically, so scheduled releases are click-free in every browser.
- **Drums:** each sound is a small synthesis recipe (pitch-swept sine kicks, two-mode plus noise snares, 6-square metallic hats and cymbals, modal toms, FM metal, bit-crushed noise, formant vocal chops). They are rendered once into buffers and normalized with role-based gain, then played as samples. This is why pads support start, end and pitch like a sampler.
- Voice stealing respects the polyphony setting (default 16, low-power preset 8). Offline export uses up to 48 voices.

## Persistence and safety
- `mutate()` produces a new immutable project. A debounced autosave runs 1.2 s after a change and flushes on `visibilitychange` and `pagehide`.
- Recorded audio is stored once by id. Deleting a project garbage-collects audio that no other project uses.
- An undo snapshot is taken per gesture. Knob drags coalesce, and a recording take is one undo step.

## Mobile considerations
- Multi-touch: each keyboard manual has one pointer handler that resolves keys from geometry, so any number of fingers can hold, slide and release independently. Key lighting is done with direct DOM class changes, not React renders.
- Meters, playhead and LCD update through `requestAnimationFrame` and refs, with no React re-render per frame.
- The AudioContext uses `latencyHint: 'interactive'` and resumes when the app becomes visible again or the output device changes. A POWER overlay returns if Android suspends audio.
- Haptics use the Vibration API with distinct patterns per action and rate-limited knob detents. They fail silently where unsupported.
