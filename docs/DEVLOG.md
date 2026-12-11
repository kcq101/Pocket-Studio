# Development log

## 2026-12-11: Milestones 1–6, first complete build (v0.9.0)

Everything was built in one pass, but foundation first: the engine core and clock, then each workspace, with a test after each step.

**M1 Foundation.** Vite + React + TS app, PS-1 design system (brushed-aluminium top panel, walnut cheeks, graphite panels, cream keys, amber/orange/green LEDs, LCD, knobs, faders, VU), five-mode navigation, persistent transport, landscape layout, rotate hint, POWER audio unlock, haptics.

**M2 Keyboard and sound engine.** Hybrid instrument, 30 presets, Salamander piano, adaptive keyboard, wheels, sustain, octave, chords, scales, arpeggiator, quick knobs.

**M3 Drum machine.** 8 synthesized kits, pad editor, 16/32-step sequencer, velocity, swing, patterns A–H, chain, templates, live pad recording.

**M4 Recording.** Loop MIDI overdub and replace, count-in, input quantize, AudioWorklet capture (instrument print, master resample, mic), IndexedDB project and audio persistence.

**M5 Mixer and arranger.** Strips, meters, channel FX, master FX; timeline, loop region, sections, clip editing, piano roll; WAV, stems and MIDI export.

**M6 Sound Lab.** Full synth editor, scope, envelope graphs, non-destructive editing, Save As user presets.

### Automated test results (Playwright, headless Chrome, 800×360 mobile touch viewport)

`tests/functional.mjs`: **17/17 passing**

| Check | Result |
|---|---|
| All 16 pads produce audio | pass (peaks 0.24–0.91) |
| 8 kits × 16 sounds render, none silent | pass |
| All 30 presets produce audio | pass. After loudness trim, peaks are 0.14–0.30 (was 0.04–0.87) |
| Sequencer 16ths at 120 BPM | exactly 125.000 ms every step |
| Live pad strikes during playback | sequencer intervals unchanged |
| Loop MIDI recording + overdub | 4 notes in pass 1 + 1 overdub note in pass 2, in one looping clip |
| Recorded MIDI plays back | pass |
| Mute / solo / fader at 0 | silence on the affected strips |
| Audio recording (master resample, one loop pass) | 2.00 s take, peak 0.62, new audio track |
| Audio clip playback | pass |
| WAV export (loop ×2) | 6.5 s, both passes non-silent, peak −3.3 dBFS, decodes back |
| MIDI export | valid SMF header |
| Undo/redo | pass |
| Reload persistence (tracks, notes, tempo, audio) | pass |
| No page errors | pass |

Multi-touch: a three-finger chord over CDP touch events produced 3 voices and 3 lit keys, all released correctly. Offline: with the production build, the service worker controlled the page, and after going offline and reloading, the grand piano still loaded and played.

### Open issues
- Not yet measured on a physical Android device.
- See LIMITATIONS.md for feature gaps (audio import, Web MIDI, automation).
