// Music theory helpers: scales, chords, key detection, progressions.

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const SCALES: Record<string, { name: string; steps: number[] }> = {
  major: { name: 'Major', steps: [0, 2, 4, 5, 7, 9, 11] },
  minor: { name: 'Minor', steps: [0, 2, 3, 5, 7, 8, 10] },
  dorian: { name: 'Dorian', steps: [0, 2, 3, 5, 7, 9, 10] },
  mixolydian: { name: 'Mixolydian', steps: [0, 2, 4, 5, 7, 9, 10] },
  phrygian: { name: 'Phrygian', steps: [0, 1, 3, 5, 7, 8, 10] },
  harmonic: { name: 'Harm. Minor', steps: [0, 2, 3, 5, 7, 8, 11] },
  pentMaj: { name: 'Pentatonic Maj', steps: [0, 2, 4, 7, 9] },
  pentMin: { name: 'Pentatonic Min', steps: [0, 3, 5, 7, 10] },
  blues: { name: 'Blues', steps: [0, 3, 5, 6, 7, 10] },
};

export function noteName(m: number) {
  return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}

export function inScale(m: number, root: number, scale: string) {
  const s = SCALES[scale] ?? SCALES.major;
  return s.steps.includes((((m - root) % 12) + 12) % 12);
}

export function snapToScale(m: number, root: number, scale: string) {
  if (inScale(m, root, scale)) return m;
  for (let d = 1; d < 6; d++) {
    if (inScale(m - d, root, scale)) return m - d;
    if (inScale(m + d, root, scale)) return m + d;
  }
  return m;
}

export const CHORDS: Record<string, { name: string; iv: number[] }> = {
  maj: { name: 'Major', iv: [0, 4, 7] },
  min: { name: 'Minor', iv: [0, 3, 7] },
  '7': { name: 'Dom 7', iv: [0, 4, 7, 10] },
  maj7: { name: 'Maj 7', iv: [0, 4, 7, 11] },
  min7: { name: 'Min 7', iv: [0, 3, 7, 10] },
  sus4: { name: 'Sus 4', iv: [0, 5, 7] },
  power: { name: 'Power', iv: [0, 7, 12] },
};

/** Diatonic triad (or 7th) built on a note within the key. */
export function diatonicChord(m: number, root: number, scale: string, seventh = false) {
  const s = SCALES[scale]?.steps.length === 7 ? SCALES[scale].steps : SCALES.major.steps;
  const base = snapToScale(m, root, scale);
  const rel = (((base - root) % 12) + 12) % 12;
  const deg = s.indexOf(rel);
  if (deg < 0) return [base];
  const out: number[] = [];
  const n = seventh ? 4 : 3;
  for (let i = 0; i < n; i++) {
    const di = deg + i * 2;
    const oct = Math.floor(di / 7);
    out.push(base - rel + s[di % 7] + oct * 12);
  }
  return out;
}

export function expandChord(m: number, mode: string, root: number, scale: string): number[] {
  if (mode === 'off') return [m];
  if (mode === 'diatonic') return diatonicChord(m, root, scale);
  const c = CHORDS[mode];
  return c ? c.iv.map((i) => m + i) : [m];
}

/** Krumhansl-Schmuckler key detection from a list of (pitch, weight). */
const MAJ_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MIN_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export function detectKey(notes: { pitch: number; dur: number }[]): { root: number; scale: 'major' | 'minor'; confidence: number } | null {
  if (notes.length < 3) return null;
  const hist = new Array(12).fill(0);
  for (const n of notes) hist[((n.pitch % 12) + 12) % 12] += Math.max(1, n.dur);
  const corr = (a: number[], b: number[]) => {
    const ma = a.reduce((x, y) => x + y) / 12;
    const mb = b.reduce((x, y) => x + y) / 12;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < 12; i++) {
      num += (a[i] - ma) * (b[i] - mb);
      da += (a[i] - ma) ** 2;
      db += (b[i] - mb) ** 2;
    }
    return num / Math.sqrt(da * db || 1);
  };
  let best = { root: 0, scale: 'major' as 'major' | 'minor', confidence: -2 };
  for (let r = 0; r < 12; r++) {
    const rot = hist.slice(r).concat(hist.slice(0, r));
    const cM = corr(rot, MAJ_PROFILE);
    const cm = corr(rot, MIN_PROFILE);
    if (cM > best.confidence) best = { root: r, scale: 'major', confidence: cM };
    if (cm > best.confidence) best = { root: r, scale: 'minor', confidence: cm };
  }
  return best;
}

/** Common progressions as scale degrees (0-based) for suggestions. */
export const PROGRESSIONS: { name: string; mood: string; degrees: number[] }[] = [
  { name: 'I–V–vi–IV', mood: 'Anthemic pop', degrees: [0, 4, 5, 3] },
  { name: 'vi–IV–I–V', mood: 'Emotional', degrees: [5, 3, 0, 4] },
  { name: 'ii–V–I', mood: 'Jazzy resolve', degrees: [1, 4, 0, 0] },
  { name: 'i–VI–III–VII', mood: 'Epic minor', degrees: [0, 5, 2, 6] },
  { name: 'i–iv–v–i', mood: 'Dark & classic', degrees: [0, 3, 4, 0] },
  { name: 'I–IV–I–V', mood: 'Bright & simple', degrees: [0, 3, 0, 4] },
  { name: 'i–VII–VI–VII', mood: 'Driving', degrees: [0, 6, 5, 6] },
  { name: 'I–iii–IV–V', mood: 'Bittersweet', degrees: [0, 2, 3, 4] },
];

export function progressionChords(root: number, scale: string, degrees: number[], octave = 4): number[][] {
  const s = SCALES[scale]?.steps.length === 7 ? SCALES[scale].steps : SCALES.major.steps;
  const base = 12 * (octave + 1) + root;
  return degrees.map((d) => diatonicChord(base + s[d], root, scale));
}
