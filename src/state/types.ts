// Core project data model. Everything here is plain JSON so it can be
// persisted to IndexedDB, snapshotted for undo/redo and rendered offline.

/** Ticks per quarter note. 16th step = PPQ / 4. */
export const PPQ = 96;
export const TICKS_PER_16TH = PPQ / 4;

export type WaveType = 'sine' | 'triangle' | 'sawtooth' | 'square' | 'pulse' | 'noise';

export interface Envelope {
  a: number; // seconds
  d: number; // seconds
  s: number; // 0..1
  r: number; // seconds
}

export interface OscSettings {
  on: boolean;
  wave: WaveType;
  octave: number; // -2..2
  semi: number; // -12..12
  detune: number; // cents
  level: number; // 0..1
  unison: number; // 1..5 voices
  spread: number; // cents across unison voices
}

export type FilterType = 'lowpass' | 'highpass' | 'bandpass';
export type LfoTarget = 'off' | 'pitch' | 'filter' | 'amp' | 'pan';

export interface SynthParams {
  osc1: OscSettings;
  osc2: OscSettings;
  sub: number; // sub oscillator level (square, -1 oct)
  noise: number; // noise level
  fm: { on: boolean; ratio: number; index: number; decay: number; feedbackish: number };
  filter: { type: FilterType; cutoff: number; res: number; envAmt: number; keyTrack: number; drive: number };
  filterEnv: Envelope;
  ampEnv: Envelope;
  lfo: { wave: 'sine' | 'triangle' | 'square' | 'sawtooth'; rate: number; depth: number; target: LfoTarget; delay: number };
  glide: number; // seconds
  mono: boolean;
  velSens: number; // 0..1
  pitchBendRange: number; // semitones
  volume: number; // 0..1 preset gain
  chorus: number; // 0..1 built-in stereo detune/chorus amount
}

export type EngineKind = 'synth' | 'sample';

export interface SampleParams {
  /** Sample set id in the sample library. */
  set: string;
  /** Tone shaping applied to the sample voice */
  tone: number; // lowpass cutoff Hz
  detune: number; // cents random spread for "upright" style
  attack: number;
  release: number;
  velSens: number;
  volume: number;
  hammer: number; // 0..1 extra attack transient
}

export interface InstrumentPreset {
  id: string;
  name: string;
  category: string;
  engine: EngineKind;
  synth: SynthParams; // always present (sample engine uses amp/filter/lfo where relevant)
  sample?: SampleParams;
  custom?: boolean;
  basedOn?: string;
}

// ---------- Drums ----------

export interface PadSettings {
  sound: string; // drum sound id in the library, e.g. "analog.kick"
  name: string;
  volume: number; // 0..1.5
  pitch: number; // semitones
  pan: number; // -1..1
  start: number; // 0..1
  end: number; // 0..1
  decay: number; // 0..1 (1 = full sample)
  reverb: number; // send 0..1
  delay: number; // send 0..1
  velSens: number; // 0..1
  chokeGroup: number; // 0 = none
}

export interface DrumStep {
  on: boolean;
  vel: number; // 0..1
}

export interface DrumPattern {
  id: string;
  name: string;
  /** steps: 16 or 32 (architecture supports any multiple of 16) */
  length: number;
  /** rows[pad][step] */
  rows: DrumStep[][];
}

// ---------- Tracks & clips ----------

export interface Note {
  id: string;
  pitch: number; // MIDI note
  start: number; // ticks relative to clip start
  dur: number; // ticks
  vel: number; // 0..1
}

export interface ClipBase {
  id: string;
  start: number; // ticks (absolute)
  length: number; // ticks
  name?: string;
}

export interface MidiClip extends ClipBase {
  type: 'midi';
  notes: Note[];
  /** Pitch-bend / mod automation recorded during performance */
  cc?: { t: number; kind: 'bend' | 'mod' | 'sustain'; v: number }[];
}

export interface DrumClip extends ClipBase {
  type: 'drum';
  /** Patterns played in sequence and repeated across the clip (pattern chain) */
  chain: string[];
  /** Live recorded / free hits not quantized to a pattern */
  hits?: { t: number; pad: number; vel: number }[];
}

export interface AudioClip extends ClipBase {
  type: 'audio';
  audioId: string; // key into audio store
  offset: number; // seconds into source audio
  gain: number;
}

export type Clip = MidiClip | DrumClip | AudioClip;

export type TrackKind = 'instrument' | 'drum' | 'audio';

export interface EqSettings {
  low: number; // dB
  mid: number;
  high: number;
}

export interface TrackFx {
  eq: EqSettings;
  filter: number; // -1 (LP) .. 0 (off) .. 1 (HP)
  comp: number; // 0..1 amount
  drive: number; // 0..1
}

export interface Track {
  id: string;
  name: string;
  color: string;
  kind: TrackKind;
  instrumentId: string; // preset id (instrument tracks)
  kitId: string; // drum kit (drum tracks)
  pads: PadSettings[]; // drum tracks
  volume: number; // 0..1.2 (linear-ish, fader taper applied)
  pan: number;
  mute: boolean;
  solo: boolean;
  armed: boolean;
  sends: { reverb: number; delay: number };
  fx: TrackFx;
  clips: Clip[];
}

export interface Section {
  id: string;
  name: string; // Intro, Verse...
  start: number; // ticks
  length: number; // ticks
  color: string;
}

export interface MasterSettings {
  volume: number;
  eq: EqSettings;
  comp: number;
  reverb: { size: number; level: number; damp: number };
  delay: { time: '1/8' | '1/8d' | '1/4' | '1/16' | '1/4d'; feedback: number; level: number; tone: number };
}

export interface Project {
  version: number;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  bpm: number;
  timeSig: [number, number];
  swing: number; // 0..0.75
  loop: { on: boolean; start: number; end: number }; // ticks
  tracks: Track[];
  patterns: DrumPattern[];
  sections: Section[];
  master: MasterSettings;
  key: { root: number; scale: string };
  /** Project-local edited presets (Sound Lab working copies), keyed by id */
  localPresets: Record<string, InstrumentPreset>;
}

export type Workspace = 'keys' | 'drums' | 'mixer' | 'arranger' | 'lab';
