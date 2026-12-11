// Lazy-loaded multisample sets. Buffers are decoded once and shared between
// the live context and offline export contexts (AudioBuffers are context-free).

export interface SampleZone {
  pitch: number;
  buffer: AudioBuffer;
}

interface SetDef {
  id: string;
  label: string;
  base: string;
  files: { file: string; pitch: number }[];
  credit: string;
}

const NOTE_OFFSETS: Record<string, number> = { C: 0, Ds: 3, Fs: 6, A: 9 };

function salamanderFiles() {
  const files: { file: string; pitch: number }[] = [];
  for (let o = 1; o <= 7; o++) {
    for (const n of ['C', 'Ds', 'Fs', 'A']) files.push({ file: `${n}${o}.mp3`, pitch: 12 * (o + 1) + NOTE_OFFSETS[n] });
  }
  files.push({ file: 'C8.mp3', pitch: 108 });
  return files;
}

export const SAMPLE_SETS: Record<string, SetDef> = {
  grand: {
    id: 'grand',
    label: 'Salamander Grand (Yamaha C5)',
    base: 'samples/grand/',
    files: salamanderFiles(),
    credit: 'Salamander Grand Piano V3 by Alexander Holm, CC-BY 3.0',
  },
};

const loaded = new Map<string, SampleZone[]>();
const loading = new Map<string, Promise<SampleZone[]>>();
type ProgressFn = (setId: string, done: number, total: number) => void;
const progressListeners = new Set<ProgressFn>();

export function onSampleProgress(fn: ProgressFn) {
  progressListeners.add(fn);
  return () => { progressListeners.delete(fn); };
}

export function getZones(setId: string): SampleZone[] | undefined {
  return loaded.get(setId);
}

export function loadSet(setId: string, ctx: BaseAudioContext): Promise<SampleZone[]> {
  const have = loaded.get(setId);
  if (have) return Promise.resolve(have);
  const inflight = loading.get(setId);
  if (inflight) return inflight;
  const def = SAMPLE_SETS[setId];
  if (!def) return Promise.reject(new Error(`Unknown sample set ${setId}`));
  let done = 0;
  const total = def.files.length;
  progressListeners.forEach((l) => l(setId, 0, total));
  const base = (import.meta.env.BASE_URL || '/') + def.base;
  const p = Promise.all(
    def.files.map(async (f) => {
      const res = await fetch(base + f.file);
      if (!res.ok) throw new Error(`Failed to load ${f.file}`);
      const arr = await res.arrayBuffer();
      const buffer = await ctx.decodeAudioData(arr);
      done++;
      progressListeners.forEach((l) => l(setId, done, total));
      return { pitch: f.pitch, buffer };
    }),
  ).then((zones) => {
    zones.sort((a, b) => a.pitch - b.pitch);
    loaded.set(setId, zones);
    loading.delete(setId);
    return zones;
  });
  p.catch(() => loading.delete(setId));
  loading.set(setId, p);
  return p;
}

export function nearestZone(zones: SampleZone[], pitch: number): SampleZone {
  let best = zones[0];
  let bd = Infinity;
  for (const z of zones) {
    const d = Math.abs(z.pitch - pitch);
    // Prefer pitching up slightly less than pitching down (keeps timbre brighter)
    if (d < bd || (d === bd && z.pitch < pitch)) {
      bd = d;
      best = z;
    }
  }
  return best;
}
