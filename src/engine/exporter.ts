// Offline rendering + file export (WAV, stems, Standard MIDI File).
// The offline render builds the same mixer graph and instruments as live
// playback and feeds them the same events, so exports match what you hear.

import type { Project } from '../state/types';
import { PPQ, TICKS_PER_16TH } from '../state/types';
import { MixerGraph } from './mixer';
import { Instrument } from './instrument';
import { DrumMachine } from './drumMachine';
import { collectEvents, songEndTick, type MusicEvent } from './events';
import { resolvePreset } from './engine';
import { ensureAudio, getAudio } from './audioStore';
import type { InstrumentPreset } from '../state/types';

export interface RenderOpts {
  from: number;
  to: number;
  repeats?: number; // for loop export
  soloTrackId?: string;
  sampleRate?: number;
  tail?: number; // seconds
  onProgress?: (f: number) => void;
}

export async function renderProject(p: Project, user: InstrumentPreset[], o: RenderOpts): Promise<AudioBuffer> {
  const sr = o.sampleRate ?? 44100;
  const spt = 60 / (p.bpm * PPQ);
  const repeats = Math.max(1, o.repeats ?? 1);
  const span = o.to - o.from;
  const tail = o.tail ?? 2.5;
  const dur = span * spt * repeats + tail;
  const ctx = new OfflineAudioContext(2, Math.ceil(dur * sr), sr);
  // Solo: render a single track by treating it as the only soloed one.
  const proj: Project = o.soloTrackId
    ? { ...p, tracks: p.tracks.map((t) => ({ ...t, solo: t.id === o.soloTrackId, mute: false })) }
    : p;
  const graph = new MixerGraph(ctx, ctx.destination, false);
  graph.sync(proj);
  const insts = new Map<string, Instrument>();
  const drums = new Map<string, DrumMachine>();
  for (const t of proj.tracks) {
    const strip = graph.strip(t.id);
    if (t.kind === 'instrument') {
      const inst = new Instrument(ctx, resolvePreset(t.instrumentId, proj, user));
      inst.polyLimit = 48;
      await inst.ready();
      inst.output.connect(strip.input);
      insts.set(t.id, inst);
    } else if (t.kind === 'drum') {
      const dm = new DrumMachine(ctx, strip.input, graph.reverbIn, graph.delayIn);
      await dm.preload(t.pads);
      drums.set(t.id, dm);
    } else {
      for (const c of t.clips) if (c.type === 'audio') await ensureAudio(c.audioId, ctx);
    }
  }
  const t0 = 0.05;
  for (let r = 0; r < repeats; r++) {
    const evs: MusicEvent[] = collectEvents(proj, o.from, o.to);
    // audio clips that started before the range
    for (const t of proj.tracks) for (const c of t.clips) {
      if (c.type === 'audio' && c.start < o.from && c.start + c.length > o.from) {
        evs.push({ kind: 'audio', trackId: t.id, tick: o.from, clip: c, offsetTicks: o.from - c.start });
      }
    }
    const base = t0 + r * span * spt;
    for (const e of evs) {
      const time = base + (e.tick - o.from) * spt;
      const tr = proj.tracks.find((x) => x.id === e.trackId)!;
      if (e.kind === 'note') {
        const inst = insts.get(e.trackId);
        if (!inst) continue;
        const durT = Math.min(e.dur, o.to - e.tick);
        inst.noteOn(e.pitch, e.vel, time, 'seq');
        inst.noteOff(e.pitch, time + Math.max(0.01, durT * spt), 'seq');
      } else if (e.kind === 'drum') {
        const pad = tr.pads[e.pad];
        if (pad) drums.get(e.trackId)?.trigger(pad, e.vel, time);
      } else if (e.kind === 'audio') {
        const buf = getAudio(e.clip.audioId);
        if (!buf) continue;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const g = ctx.createGain();
        g.gain.value = e.clip.gain;
        src.connect(g).connect(graph.strip(e.trackId).input);
        const len = Math.min(e.clip.length - e.offsetTicks, o.to - e.tick) * spt;
        if (len > 0) src.start(time, e.clip.offset + e.offsetTicks * spt, len);
      }
    }
  }
  o.onProgress?.(0.1);
  const out = await ctx.startRendering();
  o.onProgress?.(1);
  return out;
}

export function songRange(p: Project) {
  const end = songEndTick(p);
  const bar = PPQ * 4;
  return { from: 0, to: Math.max(bar, Math.ceil(end / bar) * bar) };
}

export function encodeWav(buf: AudioBuffer, bits: 16 | 24 = 16): Blob {
  const ch = buf.numberOfChannels;
  const len = buf.length;
  const bps = bits / 8;
  const dataLen = len * ch * bps;
  const ab = new ArrayBuffer(44 + dataLen);
  const v = new DataView(ab);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF');
  v.setUint32(4, 36 + dataLen, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, ch, true);
  v.setUint32(24, buf.sampleRate, true);
  v.setUint32(28, buf.sampleRate * ch * bps, true);
  v.setUint16(32, ch * bps, true);
  v.setUint16(34, bits, true);
  w(36, 'data');
  v.setUint32(40, dataLen, true);
  const chans = Array.from({ length: ch }, (_, i) => buf.getChannelData(i));
  let o = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < ch; c++) {
      const s = Math.max(-1, Math.min(1, chans[c][i]));
      if (bits === 16) {
        v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        o += 2;
      } else {
        const x = Math.round(s < 0 ? s * 0x800000 : s * 0x7fffff);
        v.setUint8(o, x & 0xff);
        v.setUint8(o + 1, (x >> 8) & 0xff);
        v.setUint8(o + 2, (x >> 16) & 0xff);
        o += 3;
      }
    }
  }
  return new Blob([ab], { type: 'audio/wav' });
}

/** Trim trailing near-silence (keeps reverb tails that are audible). */
export function trimTail(buf: AudioBuffer, minLen: number): AudioBuffer {
  const thr = 0.0005;
  let last = minLen;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = d.length - 1; i > last; i--) if (Math.abs(d[i]) > thr) { last = i; break; }
  }
  const n = Math.min(buf.length, last + Math.floor(buf.sampleRate * 0.05));
  if (n >= buf.length) return buf;
  const out = new AudioBuffer({ length: n, numberOfChannels: buf.numberOfChannels, sampleRate: buf.sampleRate });
  for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(0, n), c);
  return out;
}

export function analyse(buf: AudioBuffer) {
  let peak = 0;
  let sum = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > peak) peak = a;
      sum += d[i] * d[i];
    }
  }
  const rms = Math.sqrt(sum / (buf.length * buf.numberOfChannels));
  return { peakDb: 20 * Math.log10(peak || 1e-9), rmsDb: 20 * Math.log10(rms || 1e-9), seconds: buf.duration };
}

// ------------------------------------------------------------------ MIDI file

function vlq(n: number): number[] {
  const out = [n & 0x7f];
  n >>= 7;
  while (n > 0) {
    out.unshift((n & 0x7f) | 0x80);
    n >>= 7;
  }
  return out;
}

const GM_DRUM_MAP = [36, 35, 38, 39, 42, 46, 45, 47, 50, 37, 56, 49, 75, 63, 70, 51];

export function exportMidi(p: Project): Blob {
  const tracks: number[][] = [];
  // tempo / time signature track
  const tempo = Math.round(60000000 / p.bpm);
  const t0: number[] = [0, 0xff, 0x51, 0x03, (tempo >> 16) & 0xff, (tempo >> 8) & 0xff, tempo & 0xff,
    0, 0xff, 0x58, 0x04, p.timeSig[0], Math.log2(p.timeSig[1]), 24, 8];
  let lastM = 0;
  for (const s of [...p.sections].sort((a, b) => a.start - b.start)) {
    const txt = Array.from(new TextEncoder().encode(s.name));
    t0.push(...vlq(Math.round(s.start) - lastM), 0xff, 0x06, ...vlq(txt.length), ...txt);
    lastM = Math.round(s.start);
  }
  t0.push(0, 0xff, 0x2f, 0x00);
  tracks.push(t0);
  const melodicChannels = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
  let chan = 0;
  const range = songRange(p);
  for (const t of p.tracks) {
    if (t.kind === 'audio') continue;
    const evs = collectEvents({ ...p, tracks: [t] }, range.from, range.to);
    const isDrum = t.kind === 'drum';
    const ch = isDrum ? 9 : melodicChannels[chan++ % melodicChannels.length];
    const list: { t: number; d: number[] }[] = [];
    for (const e of evs) {
      if (e.kind === 'note') {
        const vel = Math.max(1, Math.round(e.vel * 127));
        list.push({ t: Math.round(e.tick), d: [0x90 | ch, e.pitch, vel] });
        list.push({ t: Math.round(e.tick + e.dur), d: [0x80 | ch, e.pitch, 0] });
      } else if (e.kind === 'drum') {
        const n = GM_DRUM_MAP[e.pad] ?? 36 + e.pad;
        const tk = Math.round(e.tick);
        list.push({ t: tk, d: [0x99, n, Math.max(1, Math.round(e.vel * 127))] });
        list.push({ t: tk + TICKS_PER_16TH / 2, d: [0x89, n, 0] });
      }
    }
    list.sort((a, b) => a.t - b.t || (a.d[0] & 0xf0) - (b.d[0] & 0xf0));
    const name = Array.from(new TextEncoder().encode(t.name));
    const bytes: number[] = [0, 0xff, 0x03, ...vlq(name.length), ...name];
    let last = 0;
    for (const e of list) {
      bytes.push(...vlq(e.t - last), ...e.d);
      last = e.t;
    }
    bytes.push(0, 0xff, 0x2f, 0x00);
    tracks.push(bytes);
  }
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, (tracks.length >> 8) & 0xff, tracks.length & 0xff, (PPQ >> 8) & 0xff, PPQ & 0xff];
  const chunks: number[] = [...header];
  for (const tr of tracks) {
    chunks.push(0x4d, 0x54, 0x72, 0x6b, (tr.length >> 24) & 0xff, (tr.length >> 16) & 0xff, (tr.length >> 8) & 0xff, tr.length & 0xff, ...tr);
  }
  return new Blob([new Uint8Array(chunks)], { type: 'audio/midi' });
}

export async function deliverFile(blob: Blob, filename: string) {
  // Prefer the native share sheet on Android (lets users send to Drive, etc.)
  const file = new File([blob], filename, { type: blob.type });
  const nav = navigator as Navigator & { canShare?: (d: unknown) => boolean };
  if (nav.canShare && nav.canShare({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
    try {
      await nav.share({ files: [file], title: filename });
      return 'shared';
    } catch {
      /* fall through to download */
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'downloaded';
}
