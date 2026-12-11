# Known limitations and roadmap

## Limitations
- **Only the pianos are sampled.** Every other instrument (Rhodes-, Wurlitzer- and clav-style keys, organ, strings, brass, choir, mallets, bass, pads) is synthesized. I found no permissively licensed multisamples for those that are compact enough for a phone. The synthesized versions are designed to sound distinct, but they are approximations of the acoustic instruments.
- **Single tempo per song.** There is no tempo automation, and the time signature applies to the whole song.
- **No live pitch-bend or mod recording.** Recording captures notes and velocity but not bend or mod-wheel moves (the data model has a `cc` field ready for this).
- **Audio editing** covers trim, move, split, duplicate and delete. There is no fades UI or time-stretch, and audio clips don't follow tempo changes.
- **Importing audio files** is not implemented yet. Audio comes from internal printing, master resampling or the microphone.
- **Inside the claude.ai artifact preview** the frame blocks service workers, downloads, the share sheet and the microphone. Export still renders and plays in the in-page player there. Install the hosted build as a PWA for file export, mic recording and offline use.
- **Real-device latency** depends on the phone. Chrome on Android usually reports 20–40 ms output latency. I have measured it only in an emulated environment, not on physical Android devices.
- **External MIDI controllers** (Web MIDI) are not wired up yet. The app is fully usable without them.

## Recommended next steps
1. Test on physical Android phones (Pixel, Samsung mid-range) for latency, multi-touch limits and thermal behaviour.
2. Host the build (GitHub Pages, Netlify or Cloudflare Pages) so it can be installed as a PWA.
3. Web MIDI input mapped to the performer (notes, sustain, bend, mod).
4. Audio file import (decodeAudioData) onto audio tracks and drum pads.
5. Automation lanes (volume, pan, filter) and bend/mod recording.
6. More sampled instruments when suitable CC0/CC-BY multisamples are found (for example electric piano, strings).
7. Per-section mute and pattern overrides in song mode.
