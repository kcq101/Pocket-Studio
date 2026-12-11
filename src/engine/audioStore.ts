// In-memory cache of recorded/imported audio, backed by IndexedDB.

import { loadAudio, saveAudio } from '../state/db';

const buffers = new Map<string, AudioBuffer>();
const peaks = new Map<string, Float32Array>();
const loading = new Map<string, Promise<AudioBuffer | undefined>>();

export function getAudio(id: string) {
  return buffers.get(id);
}

export async function putAudio(id: string, buf: AudioBuffer) {
  buffers.set(id, buf);
  peaks.delete(id);
  const channels: Float32Array[] = [];
  for (let c = 0; c < buf.numberOfChannels; c++) channels.push(new Float32Array(buf.getChannelData(c)));
  await saveAudio(id, { sampleRate: buf.sampleRate, channels });
}

export function ensureAudio(id: string, ctx: BaseAudioContext): Promise<AudioBuffer | undefined> {
  const have = buffers.get(id);
  if (have) return Promise.resolve(have);
  const l = loading.get(id);
  if (l) return l;
  const p = loadAudio(id).then((a) => {
    loading.delete(id);
    if (!a) return undefined;
    const b = ctx.createBuffer(a.channels.length, a.channels[0].length, a.sampleRate);
    a.channels.forEach((ch, i) => b.copyToChannel(new Float32Array(ch), i));
    buffers.set(id, b);
    return b;
  });
  loading.set(id, p);
  return p;
}

/** Downsampled absolute peaks for waveform drawing (cached). */
export function getPeaks(id: string, buckets = 2000): Float32Array | undefined {
  const b = buffers.get(id);
  if (!b) return undefined;
  const key = id;
  const have = peaks.get(key);
  if (have && have.length === buckets) return have;
  const out = new Float32Array(buckets);
  const chs = Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i));
  const per = b.length / buckets;
  for (let i = 0; i < buckets; i++) {
    let m = 0;
    const s = Math.floor(i * per);
    const e = Math.min(b.length, Math.floor((i + 1) * per));
    for (const ch of chs) for (let j = s; j < e; j++) {
      const v = Math.abs(ch[j]);
      if (v > m) m = v;
    }
    out[i] = m;
  }
  peaks.set(key, out);
  return out;
}
