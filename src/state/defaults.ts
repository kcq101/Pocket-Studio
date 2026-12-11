import type { DrumPattern, DrumStep, PadSettings, Project, Track, TrackKind } from './types';
import { PPQ } from './types';
import { DRUM_SOUND_BY_ID, KIT_BY_ID } from '../engine/drumSynth';

export const uid = (p = '') => p + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export const TRACK_COLORS = ['#e8a33d', '#d9633a', '#8fb35a', '#5aa6a0', '#d8c9a3', '#c4504a', '#a07cc4', '#6d8fc9', '#e0c45a', '#9a7b5a'];

export function padsForKit(kitId: string): PadSettings[] {
  const kit = KIT_BY_ID[kitId] ?? KIT_BY_ID.analog;
  return kit.sounds.map((id) => {
    const name = DRUM_SOUND_BY_ID[id]?.name ?? id;
    const isHat = /hat|hiss/i.test(name);
    return {
      sound: id, name, volume: 0.9, pitch: 0, pan: 0, start: 0, end: 1, decay: 1, reverb: 0, delay: 0, velSens: 0.6,
      chokeGroup: isHat ? 1 : 0,
    };
  });
}

export function emptySteps(len: number, pads = 16): DrumStep[][] {
  return Array.from({ length: pads }, () => Array.from({ length: len }, () => ({ on: false, vel: 0.8 })));
}

export const PATTERN_NAMES = 'ABCDEFGH'.split('');

export function emptyPattern(name: string, len = 16): DrumPattern {
  return { id: uid('pat_'), name, length: len, rows: emptySteps(len) };
}

/**
 * Drum pattern templates. Row strings use x = accent, o = normal, . = off.
 * Pads are referenced by role so templates work across kits:
 * 0 kick, 1 kick2, 2 snare, 3 clap/snare2, 4 closed hat, 5 open hat, 6..8 toms/perc, 9 rim ...
 */
export interface DrumTemplate {
  id: string;
  name: string;
  genre: string;
  bpm: number;
  swing: number;
  kit: string;
  rows: Record<number, string>;
}

export const DRUM_TEMPLATES: DrumTemplate[] = [
  { id: 'boombap', name: 'Boom Bap', genre: 'Hip-Hop', bpm: 90, swing: 0.35, kit: 'hiphop', rows: {
    0: 'x.....o...x.....', 2: '....x.......x...', 4: 'o.o.o.o.o.o.o.oo', 9: '..........o.....' } },
  { id: 'four', name: 'Four on the Floor', genre: 'House', bpm: 122, swing: 0.15, kit: 'house', rows: {
    0: 'x...x...x...x...', 2: '....x.......x...', 5: '..x...x...x...x.', 7: 'o.oo.o.oo.o.o.oo', 12: '.......o......o.' } },
  { id: 'trap', name: 'Trap Rolls', genre: 'Trap', bpm: 140, swing: 0, kit: 'trap', rows: {
    0: 'x......x..x.....', 2: 'x......x..x.....', 3: '........x.......', 4: '........x.......', 5: 'o.o.o.ooo.o.oooo' } },
  { id: 'analog', name: 'Electro Funk', genre: 'Electro', bpm: 110, swing: 0.1, kit: 'analog', rows: {
    0: 'x.....x...x..o..', 2: '....x.......x...', 4: 'o.o.o.o.o.o.o.o.', 10: '...o.....o....o.', 3: '............x...' } },
  { id: 'rock', name: 'Straight Rock', genre: 'Rock', bpm: 118, swing: 0, kit: 'acoustic', rows: {
    0: 'x.......x.o.....', 1: '....x.......x...', 2: '.......o......o.', 4: 'o.o.o.o.o.o.o.o.' } },
  { id: 'dnb', name: 'Two-Step Break', genre: 'Breaks', bpm: 172, swing: 0, kit: 'edm', rows: {
    0: 'x.........x.....', 2: '....x.......x...', 4: 'o.o.o.o.o.o.o.o.', 8: '.......o......o.' } },
  { id: 'industrial', name: 'Machine Shop', genre: 'Industrial', bpm: 128, swing: 0, kit: 'ind', rows: {
    0: 'x...x...x...x...', 1: '....x.......x...', 2: '..o.......o.....', 5: 'o.o.o.o.o.o.o.o.', 7: '...o..o.....o...' } },
  { id: 'exp', name: 'Odd Bubbles', genre: 'Experimental', bpm: 100, swing: 0.25, kit: 'exp', rows: {
    10: 'x.....x.....x...', 11: '....o.......o.o.', 12: 'o.o.oo.o.o.oo.o.', 0: 'x..x..x.....x...', 14: '..o.....o.......' } },
];

export function patternFromTemplate(t: DrumTemplate, name: string): DrumPattern {
  const p = emptyPattern(name, 16);
  for (const [row, str] of Object.entries(t.rows)) {
    const r = Number(row);
    for (let i = 0; i < 16; i++) {
      const ch = str[i];
      if (ch === 'x') p.rows[r][i] = { on: true, vel: 1 };
      else if (ch === 'o') p.rows[r][i] = { on: true, vel: 0.62 };
    }
  }
  return p;
}

export function newTrack(kind: TrackKind, index: number, opts: Partial<Track> = {}): Track {
  return {
    id: uid('trk_'),
    name: kind === 'drum' ? 'Drums' : kind === 'audio' ? `Audio ${index + 1}` : `Track ${index + 1}`,
    color: TRACK_COLORS[index % TRACK_COLORS.length],
    kind,
    instrumentId: 'grand',
    kitId: 'analog',
    pads: kind === 'drum' ? padsForKit(opts.kitId ?? 'analog') : [],
    volume: 0.85,
    pan: 0,
    mute: false,
    solo: false,
    armed: false,
    sends: { reverb: kind === 'drum' ? 0.05 : 0.15, delay: 0 },
    fx: { eq: { low: 0, mid: 0, high: 0 }, filter: 0, comp: kind === 'drum' ? 0.2 : 0, drive: 0 },
    clips: [],
    ...opts,
  };
}

export const BAR = PPQ * 4;

export function newProject(name = 'Untitled Song'): Project {
  const tpl = DRUM_TEMPLATES[0];
  const patterns = PATTERN_NAMES.map((n) => emptyPattern(n));
  patterns[0] = { ...patternFromTemplate(tpl, 'A'), id: patterns[0].id };
  const drums = newTrack('drum', 0, { name: 'Drums', kitId: tpl.kit, pads: padsForKit(tpl.kit) });
  drums.clips.push({ id: uid('clp_'), type: 'drum', start: 0, length: BAR * 2, chain: [patterns[0].id] });
  const now = Date.now();
  return {
    version: 1,
    id: uid('prj_'),
    name,
    createdAt: now,
    updatedAt: now,
    bpm: tpl.bpm,
    timeSig: [4, 4],
    swing: tpl.swing,
    loop: { on: true, start: 0, end: BAR * 2 },
    tracks: [
      drums,
      newTrack('instrument', 1, { name: 'Keys', instrumentId: 'rhodes' }),
      newTrack('instrument', 2, { name: 'Bass', instrumentId: 'synbass', sends: { reverb: 0.02, delay: 0 } }),
      newTrack('instrument', 3, { name: 'Lead', instrumentId: 'alead', sends: { reverb: 0.2, delay: 0.15 } }),
    ],
    patterns,
    sections: [],
    master: {
      volume: 0.9,
      eq: { low: 0, mid: 0, high: 0 },
      comp: 0.3,
      reverb: { size: 0.45, level: 0.8, damp: 0.5 },
      delay: { time: '1/8d', feedback: 0.35, level: 0.6, tone: 0.5 },
    },
    key: { root: 0, scale: 'minor' },
    localPresets: {},
  };
}
