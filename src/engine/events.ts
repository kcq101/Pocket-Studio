// Pure event generation: turns the project timeline into time-stamped musical
// events for a tick range. Used by both the live lookahead scheduler and the
// offline WAV renderer, so what you hear is exactly what you export.

import type { AudioClip, DrumPattern, Project, Track } from '../state/types';
import { TICKS_PER_16TH } from '../state/types';

export type MusicEvent =
  | { kind: 'note'; trackId: string; tick: number; dur: number; pitch: number; vel: number }
  | { kind: 'drum'; trackId: string; tick: number; pad: number; vel: number }
  | { kind: 'audio'; trackId: string; tick: number; clip: AudioClip; offsetTicks: number };

export function audibleTracks(p: Project): Track[] {
  const anySolo = p.tracks.some((t) => t.solo);
  return p.tracks.filter((t) => (anySolo ? t.solo : !t.mute));
}

export function patternMap(p: Project): Map<string, DrumPattern> {
  return new Map(p.patterns.map((x) => [x.id, x]));
}

/** Swing offset in ticks for a 16th step index. */
export function swingOffset(step: number, swing: number) {
  return step % 2 === 1 ? swing * TICKS_PER_16TH * 0.66 : 0;
}

/**
 * Collect events whose start tick lies in [from, to).
 * Muted tracks are still emitted (mute is applied in the mixer so that
 * un-muting is instant); callers can filter if they want.
 */
export function collectEvents(p: Project, from: number, to: number, out: MusicEvent[] = []): MusicEvent[] {
  if (to <= from) return out;
  const pats = patternMap(p);
  for (const tr of p.tracks) {
    for (const clip of tr.clips) {
      const cs = clip.start;
      const ce = clip.start + clip.length;
      if (ce <= from || cs >= to) continue;
      if (clip.type === 'midi') {
        for (const n of clip.notes) {
          if (n.start >= clip.length || n.start < 0) continue;
          const t = cs + n.start;
          if (t >= from && t < to) {
            out.push({ kind: 'note', trackId: tr.id, tick: t, dur: Math.min(n.dur, clip.length - n.start), pitch: n.pitch, vel: n.vel });
          }
        }
      } else if (clip.type === 'drum') {
        collectDrumClip(p, tr.id, clip.start, clip.length, clip.chain, pats, from, to, out);
        if (clip.hits) {
          for (const h of clip.hits) {
            const t = cs + h.t;
            if (h.t < clip.length && t >= from && t < to) out.push({ kind: 'drum', trackId: tr.id, tick: t, pad: h.pad, vel: h.vel });
          }
        }
      } else if (clip.type === 'audio') {
        if (cs >= from && cs < to) out.push({ kind: 'audio', trackId: tr.id, tick: cs, clip, offsetTicks: 0 });
      }
    }
  }
  return out;
}

function collectDrumClip(
  p: Project, trackId: string, cs: number, clen: number, chain: string[], pats: Map<string, DrumPattern>,
  from: number, to: number, out: MusicEvent[],
) {
  const chainPats = chain.map((id) => pats.get(id)).filter(Boolean) as DrumPattern[];
  if (!chainPats.length) return;
  const cycleLen = chainPats.reduce((a, x) => a + x.length * TICKS_PER_16TH, 0);
  const lo = Math.max(from, cs);
  const hi = Math.min(to, cs + clen);
  // iterate cycles that overlap [lo, hi)
  let cycle = Math.floor((lo - cs) / cycleLen);
  for (; ; cycle++) {
    const cyStart = cs + cycle * cycleLen;
    if (cyStart >= hi) break;
    let pStart = cyStart;
    for (const pat of chainPats) {
      const pLen = pat.length * TICKS_PER_16TH;
      if (pStart + pLen > lo && pStart < hi) {
        const s0 = Math.max(0, Math.floor((lo - pStart) / TICKS_PER_16TH) - 1);
        const s1 = Math.min(pat.length, Math.ceil((hi - pStart) / TICKS_PER_16TH) + 1);
        for (let s = s0; s < s1; s++) {
          const base = pStart + s * TICKS_PER_16TH;
          if (base < lo || base >= hi) continue; // step ownership by un-swung grid tick
          const t = base + swingOffset(s, p.swing);
          for (let pad = 0; pad < pat.rows.length; pad++) {
            const st = pat.rows[pad][s];
            if (st && st.on) out.push({ kind: 'drum', trackId, tick: t, pad, vel: st.vel });
          }
        }
      }
      pStart += pLen;
    }
  }
}

/** Audio clips that are already sounding at `tick` (for starting playback mid-clip). */
export function activeAudioAt(p: Project, tick: number, secPerTick: number): MusicEvent[] {
  const out: MusicEvent[] = [];
  for (const tr of p.tracks) {
    for (const c of tr.clips) {
      if (c.type !== 'audio') continue;
      if (c.start < tick && c.start + c.length > tick) {
        out.push({ kind: 'audio', trackId: tr.id, tick, clip: c, offsetTicks: tick - c.start });
      }
    }
  }
  void secPerTick;
  return out;
}

export function songEndTick(p: Project): number {
  let end = 0;
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.length);
  for (const s of p.sections) end = Math.max(end, s.start + s.length);
  return end;
}

export function barTicks(p: Project) {
  return (p.timeSig[0] * 4 * 96) / p.timeSig[1];
}
