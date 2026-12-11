import type { InstrumentPreset, OscSettings, SynthParams, SampleParams } from '../state/types';

// ---------------------------------------------------------------------------
// Factory instrument library.
// Every preset is a full parameter set for the hybrid voice engine:
//   engine 'sample' -> multisampled playback (Salamander Grand, CC-BY 3.0)
//   engine 'synth'  -> subtractive / FM / noise synthesis on native nodes
// ---------------------------------------------------------------------------

const osc = (p: Partial<OscSettings> = {}): OscSettings => ({
  on: true, wave: 'sawtooth', octave: 0, semi: 0, detune: 0, level: 0.7, unison: 1, spread: 12, ...p,
});
const off = (): OscSettings => osc({ on: false, level: 0 });

export function defaultSynth(): SynthParams {
  return {
    osc1: osc(),
    osc2: off(),
    sub: 0,
    noise: 0,
    fm: { on: false, ratio: 2, index: 0, decay: 0.5, feedbackish: 0 },
    filter: { type: 'lowpass', cutoff: 4000, res: 1, envAmt: 0, keyTrack: 0.5, drive: 0 },
    filterEnv: { a: 0.005, d: 0.3, s: 0.5, r: 0.3 },
    ampEnv: { a: 0.005, d: 0.2, s: 0.8, r: 0.25 },
    lfo: { wave: 'sine', rate: 5, depth: 0, target: 'off', delay: 0 },
    glide: 0,
    mono: false,
    velSens: 0.7,
    pitchBendRange: 2,
    volume: 0.7,
    chorus: 0,
  };
}

type SynthPatch = Partial<Omit<SynthParams, 'filter' | 'filterEnv' | 'ampEnv' | 'lfo' | 'fm'>> & {
  filter?: Partial<SynthParams['filter']>;
  filterEnv?: Partial<SynthParams['filterEnv']>;
  ampEnv?: Partial<SynthParams['ampEnv']>;
  lfo?: Partial<SynthParams['lfo']>;
  fm?: Partial<SynthParams['fm']>;
};

function synth(p: SynthPatch): SynthParams {
  const d = defaultSynth();
  return {
    ...d,
    ...p,
    filter: { ...d.filter, ...p.filter },
    filterEnv: { ...d.filterEnv, ...p.filterEnv },
    ampEnv: { ...d.ampEnv, ...p.ampEnv },
    lfo: { ...d.lfo, ...p.lfo },
    fm: { ...d.fm, ...p.fm },
  } as SynthParams;
}

function sample(p: Partial<SampleParams>): SampleParams {
  return { set: 'grand', tone: 12000, detune: 0, attack: 0.001, release: 0.6, velSens: 0.8, volume: 0.9, hammer: 0, ...p };
}

const P = (
  id: string, name: string, category: string, s: SynthPatch, smp?: Partial<SampleParams>,
): InstrumentPreset => ({
  id, name, category, engine: smp ? 'sample' : 'synth', synth: synth(s), sample: smp ? sample(smp) : undefined,
});

export const CATEGORIES = ['Piano', 'Vintage Keys', 'Synth', 'Bass', 'Orchestral', 'Atmos'] as const;

export const FACTORY_PRESETS: InstrumentPreset[] = [
  // ---------------- PIANO ----------------
  P('grand', 'Grand Piano', 'Piano', { ampEnv: { a: 0.001, d: 1, s: 1, r: 0.6 } },
    { set: 'grand', tone: 16000, release: 0.7, velSens: 0.85 }),
  P('upright', 'Upright Piano', 'Piano', { ampEnv: { a: 0.001, d: 1, s: 1, r: 0.45 } },
    { set: 'grand', tone: 5200, detune: 7, release: 0.45, velSens: 0.8, hammer: 0.35, volume: 1 }),
  P('felt', 'Felt Piano', 'Piano', { ampEnv: { a: 0.012, d: 1, s: 1, r: 0.9 } },
    { set: 'grand', tone: 1500, detune: 2, attack: 0.012, release: 0.9, velSens: 0.55, volume: 1.25 }),
  P('epiano', 'Stage EP', 'Piano', {
    osc1: osc({ wave: 'sine', level: 0.8 }), osc2: osc({ wave: 'sine', octave: 1, level: 0.12, detune: 3 }),
    fm: { on: true, ratio: 1, index: 2.2, decay: 0.6 },
    filter: { cutoff: 7000, res: 0.5, keyTrack: 0.4 },
    ampEnv: { a: 0.002, d: 2.6, s: 0.15, r: 0.35 }, lfo: { target: 'amp', rate: 4.5, depth: 0.0 }, chorus: 0.35, volume: 0.75,
  }),

  // ---------------- VINTAGE KEYS ----------------
  P('rhodes', 'Tine Keys 73', 'Vintage Keys', {
    osc1: osc({ wave: 'sine', level: 0.85 }), osc2: off(),
    fm: { on: true, ratio: 1, index: 3.4, decay: 0.35 },
    filter: { cutoff: 9000, res: 0.4 }, ampEnv: { a: 0.001, d: 3.5, s: 0.08, r: 0.4 },
    lfo: { target: 'amp', rate: 5.2, depth: 0.28 }, chorus: 0.2, velSens: 0.9, volume: 0.8,
  }),
  P('wurli', 'Reed Keys 200', 'Vintage Keys', {
    osc1: osc({ wave: 'triangle', level: 0.7 }), osc2: osc({ wave: 'square', level: 0.12, octave: 0 }),
    fm: { on: true, ratio: 2, index: 1.6, decay: 0.15 },
    filter: { cutoff: 3800, res: 1.2, envAmt: 0.25, drive: 0.35 }, filterEnv: { a: 0.001, d: 0.25, s: 0.3, r: 0.2 },
    ampEnv: { a: 0.001, d: 1.8, s: 0.22, r: 0.25 }, lfo: { target: 'amp', rate: 6, depth: 0.18 }, velSens: 0.9, volume: 0.75,
  }),
  P('clav', 'Funk Clav', 'Vintage Keys', {
    osc1: osc({ wave: 'pulse', level: 0.7 }), osc2: osc({ wave: 'sawtooth', octave: 1, level: 0.25 }),
    filter: { type: 'bandpass', cutoff: 1800, res: 3.5, envAmt: 0.5, keyTrack: 0.8 }, filterEnv: { a: 0.001, d: 0.18, s: 0.15, r: 0.1 },
    ampEnv: { a: 0.001, d: 0.6, s: 0.25, r: 0.08 }, velSens: 1, volume: 0.8,
  }),
  P('organ', 'Combo Organ', 'Vintage Keys', {
    osc1: osc({ wave: 'square', level: 0.45 }), osc2: osc({ wave: 'sine', octave: 1, level: 0.45 }), sub: 0.35,
    filter: { cutoff: 5200, res: 0.6, keyTrack: 0.2 }, ampEnv: { a: 0.004, d: 0.05, s: 1, r: 0.05 },
    lfo: { target: 'pitch', rate: 6.5, depth: 0.12 }, velSens: 0.1, chorus: 0.6, volume: 0.5,
  }),

  // ---------------- SYNTH ----------------
  P('alead', 'Analog Lead', 'Synth', {
    osc1: osc({ wave: 'sawtooth', level: 0.6 }), osc2: osc({ wave: 'square', detune: 9, level: 0.45 }),
    filter: { cutoff: 2600, res: 3, envAmt: 0.45 }, filterEnv: { a: 0.002, d: 0.4, s: 0.4, r: 0.3 },
    ampEnv: { a: 0.004, d: 0.3, s: 0.85, r: 0.18 }, lfo: { target: 'pitch', rate: 5.5, depth: 0, delay: 0.3 },
    glide: 0.04, mono: true, volume: 0.6,
  }),
  P('monolead', 'Mono Sync Lead', 'Synth', {
    osc1: osc({ wave: 'sawtooth', level: 0.6 }), osc2: osc({ wave: 'sawtooth', octave: 1, detune: -6, level: 0.35 }),
    filter: { cutoff: 3400, res: 6, envAmt: 0.6, drive: 0.4 }, filterEnv: { a: 0.001, d: 0.25, s: 0.3, r: 0.2 },
    ampEnv: { a: 0.002, d: 0.2, s: 0.9, r: 0.12 }, glide: 0.08, mono: true, volume: 0.55,
  }),
  P('pad', 'Warm Pad', 'Synth', {
    osc1: osc({ wave: 'sawtooth', unison: 3, spread: 18, level: 0.5 }), osc2: osc({ wave: 'triangle', octave: -1, level: 0.35 }),
    filter: { cutoff: 1500, res: 0.8, envAmt: 0.25, keyTrack: 0.3 }, filterEnv: { a: 1.2, d: 1.5, s: 0.6, r: 1.5 },
    ampEnv: { a: 0.6, d: 1, s: 0.85, r: 1.6 }, lfo: { target: 'filter', rate: 0.35, depth: 0.25 }, chorus: 0.5, volume: 0.55, velSens: 0.4,
  }),
  P('bell', 'Digital Bell', 'Synth', {
    osc1: osc({ wave: 'sine', level: 0.8 }), osc2: osc({ wave: 'sine', octave: 2, semi: 7, level: 0.15 }),
    fm: { on: true, ratio: 3.5, index: 4, decay: 1.4 }, filter: { cutoff: 12000, res: 0.3 },
    ampEnv: { a: 0.001, d: 3, s: 0, r: 2.5 }, chorus: 0.25, volume: 0.55,
  }),
  P('fmkeys', 'FM E.Keys', 'Synth', {
    osc1: osc({ wave: 'sine', level: 0.8 }), osc2: osc({ wave: 'sine', octave: 1, level: 0.1 }),
    fm: { on: true, ratio: 14, index: 1.1, decay: 0.12 },
    ampEnv: { a: 0.001, d: 2.2, s: 0.2, r: 0.5 }, chorus: 0.4, volume: 0.65,
  }),
  P('wavetex', 'Glass Texture', 'Synth', {
    osc1: osc({ wave: 'pulse', unison: 3, spread: 10, level: 0.45 }), osc2: osc({ wave: 'sine', octave: 2, level: 0.2 }),
    fm: { on: true, ratio: 1.5, index: 0.8, decay: 3 },
    filter: { type: 'bandpass', cutoff: 2200, res: 2.5, envAmt: 0.3 }, filterEnv: { a: 0.8, d: 2, s: 0.4, r: 1.5 },
    ampEnv: { a: 0.25, d: 1.2, s: 0.7, r: 1.4 }, lfo: { target: 'filter', rate: 0.9, depth: 0.5 }, chorus: 0.6, volume: 0.6,
  }),
  P('arpsynth', 'Pluck Arp', 'Synth', {
    osc1: osc({ wave: 'sawtooth', level: 0.6 }), osc2: osc({ wave: 'square', octave: 1, detune: 5, level: 0.3 }),
    filter: { cutoff: 900, res: 4, envAmt: 0.7 }, filterEnv: { a: 0.001, d: 0.22, s: 0.0, r: 0.15 },
    ampEnv: { a: 0.001, d: 0.35, s: 0.0, r: 0.2 }, chorus: 0.3, volume: 0.6,
  }),

  // ---------------- BASS ----------------
  P('subbass', 'Sub Bass', 'Bass', {
    osc1: osc({ wave: 'sine', level: 0.9 }), osc2: osc({ wave: 'triangle', level: 0.2 }),
    filter: { cutoff: 900, res: 0.3, keyTrack: 0 }, ampEnv: { a: 0.004, d: 0.3, s: 0.95, r: 0.12 }, mono: true, glide: 0.02, volume: 0.85,
  }),
  P('synbass', 'Acid Synth Bass', 'Bass', {
    osc1: osc({ wave: 'sawtooth', level: 0.7 }), sub: 0.3,
    filter: { cutoff: 380, res: 9, envAmt: 0.75, drive: 0.5, keyTrack: 0.3 }, filterEnv: { a: 0.001, d: 0.2, s: 0.1, r: 0.12 },
    ampEnv: { a: 0.002, d: 0.3, s: 0.8, r: 0.08 }, mono: true, glide: 0.05, volume: 0.6,
  }),
  P('ebass', 'Finger Bass', 'Bass', {
    osc1: osc({ wave: 'triangle', level: 0.75 }), osc2: osc({ wave: 'sawtooth', level: 0.2 }),
    fm: { on: true, ratio: 1, index: 1.2, decay: 0.08 }, filter: { cutoff: 1100, res: 1.2, envAmt: 0.35, keyTrack: 0.2 },
    filterEnv: { a: 0.001, d: 0.12, s: 0.25, r: 0.1 }, ampEnv: { a: 0.001, d: 1.4, s: 0.35, r: 0.1 }, velSens: 0.9, volume: 0.8,
  }),
  P('vbass', 'Vintage Ladder Bass', 'Bass', {
    osc1: osc({ wave: 'square', level: 0.55 }), osc2: osc({ wave: 'sawtooth', octave: -1, detune: 6, level: 0.45 }),
    filter: { cutoff: 600, res: 3, envAmt: 0.55, drive: 0.3 }, filterEnv: { a: 0.001, d: 0.35, s: 0.25, r: 0.15 },
    ampEnv: { a: 0.002, d: 0.6, s: 0.7, r: 0.1 }, mono: true, volume: 0.6,
  }),

  // ---------------- ORCHESTRAL ----------------
  P('strings', 'String Ensemble', 'Orchestral', {
    osc1: osc({ wave: 'sawtooth', unison: 4, spread: 22, level: 0.45 }), osc2: osc({ wave: 'sawtooth', octave: 1, unison: 2, spread: 14, level: 0.15 }),
    filter: { cutoff: 3200, res: 0.4, keyTrack: 0.4 }, ampEnv: { a: 0.35, d: 0.6, s: 0.9, r: 0.8 },
    lfo: { target: 'pitch', rate: 5.2, depth: 0.08, delay: 0.4 }, chorus: 0.55, velSens: 0.5, volume: 0.5,
  }),
  P('brass', 'Brass Section', 'Orchestral', {
    osc1: osc({ wave: 'sawtooth', unison: 2, spread: 10, level: 0.6 }), osc2: osc({ wave: 'sawtooth', detune: -7, level: 0.35 }),
    filter: { cutoff: 900, res: 1, envAmt: 0.6, keyTrack: 0.5 }, filterEnv: { a: 0.06, d: 0.4, s: 0.6, r: 0.2 },
    ampEnv: { a: 0.04, d: 0.3, s: 0.85, r: 0.2 }, lfo: { target: 'pitch', rate: 5, depth: 0.06, delay: 0.5 }, velSens: 0.8, volume: 0.5,
  }),
  P('choir', 'Aah Choir', 'Orchestral', {
    osc1: osc({ wave: 'sawtooth', unison: 3, spread: 16, level: 0.4 }), osc2: osc({ wave: 'triangle', level: 0.3 }), noise: 0.03,
    filter: { type: 'bandpass', cutoff: 900, res: 1.6, keyTrack: 0.2 }, ampEnv: { a: 0.45, d: 0.6, s: 0.9, r: 0.9 },
    lfo: { target: 'pitch', rate: 4.6, depth: 0.08, delay: 0.3 }, chorus: 0.7, velSens: 0.4, volume: 0.75,
  }),
  P('mallet', 'Marimba', 'Orchestral', {
    osc1: osc({ wave: 'sine', level: 0.9 }), osc2: osc({ wave: 'sine', octave: 2, level: 0.1 }),
    fm: { on: true, ratio: 4, index: 1.8, decay: 0.05 },
    ampEnv: { a: 0.001, d: 0.7, s: 0, r: 0.4 }, velSens: 0.9, volume: 0.8,
  }),
  P('vibes', 'Vibraphone', 'Orchestral', {
    osc1: osc({ wave: 'sine', level: 0.85 }), osc2: osc({ wave: 'sine', octave: 2, semi: 0, level: 0.08 }),
    fm: { on: true, ratio: 4, index: 0.6, decay: 0.2 }, ampEnv: { a: 0.001, d: 3.5, s: 0, r: 1.2 },
    lfo: { target: 'amp', rate: 5.5, depth: 0.35 }, volume: 0.7,
  }),
  P('tbells', 'Tubular Bells', 'Orchestral', {
    osc1: osc({ wave: 'sine', level: 0.7 }), osc2: osc({ wave: 'sine', octave: 1, semi: 2, detune: 30, level: 0.25 }),
    fm: { on: true, ratio: 2.76, index: 3, decay: 2.5 }, ampEnv: { a: 0.001, d: 5, s: 0, r: 3 }, volume: 0.5,
  }),
  P('pizz', 'Pizzicato', 'Orchestral', {
    osc1: osc({ wave: 'sawtooth', unison: 2, spread: 8, level: 0.5 }), osc2: osc({ wave: 'triangle', level: 0.4 }),
    filter: { cutoff: 1400, res: 1.5, envAmt: 0.5, keyTrack: 0.6 }, filterEnv: { a: 0.001, d: 0.12, s: 0, r: 0.1 },
    ampEnv: { a: 0.001, d: 0.32, s: 0, r: 0.18 }, volume: 0.7,
  }),

  // ---------------- ATMOS ----------------
  P('ambient', 'Ambient Haze', 'Atmos', {
    osc1: osc({ wave: 'triangle', unison: 3, spread: 25, level: 0.5 }), osc2: osc({ wave: 'sine', octave: 1, semi: 7, level: 0.15 }), noise: 0.05,
    filter: { cutoff: 1800, res: 1, keyTrack: 0.2 }, ampEnv: { a: 1.8, d: 2, s: 0.8, r: 3 },
    lfo: { target: 'filter', rate: 0.15, depth: 0.6 }, chorus: 0.8, velSens: 0.2, volume: 0.6,
  }),
  P('cinema', 'Cinematic Swell', 'Atmos', {
    osc1: osc({ wave: 'sawtooth', unison: 5, spread: 30, level: 0.45 }), osc2: osc({ wave: 'sawtooth', octave: -1, unison: 2, level: 0.3 }),
    filter: { cutoff: 400, res: 2, envAmt: 0.8 }, filterEnv: { a: 3, d: 2, s: 0.7, r: 2 },
    ampEnv: { a: 2.2, d: 1, s: 0.9, r: 2.5 }, chorus: 0.5, velSens: 0.3, volume: 0.45,
  }),
  P('drone', 'Evolving Drone', 'Atmos', {
    osc1: osc({ wave: 'sawtooth', level: 0.4, unison: 2, spread: 6 }), osc2: osc({ wave: 'square', octave: -1, detune: 4, level: 0.4 }), noise: 0.08,
    fm: { on: true, ratio: 0.5, index: 0.6, decay: 8 },
    filter: { type: 'bandpass', cutoff: 700, res: 4, keyTrack: 0.1 }, ampEnv: { a: 2.5, d: 2, s: 1, r: 4 },
    lfo: { target: 'filter', rate: 0.08, depth: 1 }, chorus: 0.6, velSens: 0.1, volume: 0.6,
  }),
  P('fxnoise', 'Space Sweep FX', 'Atmos', {
    osc1: osc({ wave: 'square', level: 0.25 }), osc2: off(), noise: 0.6,
    filter: { type: 'bandpass', cutoff: 600, res: 8, envAmt: 0.9 }, filterEnv: { a: 1.5, d: 1.5, s: 0.2, r: 1.5 },
    ampEnv: { a: 0.6, d: 1.5, s: 0.6, r: 2 }, lfo: { target: 'pitch', rate: 7, depth: 0.5 }, chorus: 0.4, volume: 0.6,
  }),
];

// Loudness trim measured by the automated preset test (peak of a two-note
// chord), so switching presets doesn't jump wildly in level.
const LEVEL_TRIM: Record<string, number> = {felt: 0.75, epiano: 0.77, wurli: 0.35, clav: 4, organ: 0.75, alead: 1.67, monolead: 0.43, wavetex: 4, arpsynth: 1.74, subbass: 1.39, synbass: 0.35, vbass: 0.44, strings: 1.45, brass: 1.31, choir: 1.78, tbells: 1.45, cinema: 1.5, drone: 4, fxnoise: 4};
for (const p of FACTORY_PRESETS) {
  const k = LEVEL_TRIM[p.id];
  if (!k) continue;
  if (p.engine === 'sample' && p.sample) p.sample.volume *= k;
  else p.synth.volume *= k;
}

export const FACTORY_BY_ID: Record<string, InstrumentPreset> = Object.fromEntries(FACTORY_PRESETS.map((p) => [p.id, p]));
