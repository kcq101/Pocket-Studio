import { useEffect, useRef } from 'react';
import type { Clip, DrumPattern } from '../state/types';
import { TICKS_PER_16TH } from '../state/types';
import { getPeaks, ensureAudio, getAudio } from '../engine/audioStore';
import { engine } from '../engine/engine';
import { isAudioReady } from '../studio';

/** Draws a clip's contents (notes, drum hits, or a real waveform). */
export function ClipCanvas({ clip, width, height, color, patterns, secPerTick }: { clip: Clip; width: number; height: number; color: string; patterns: DrumPattern[]; secPerTick: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || width < 2) return;
    let cancelled = false;
    const draw = () => {
      if (cancelled) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      c.width = Math.max(1, Math.round(width * dpr));
      c.height = Math.max(1, Math.round(height * dpr));
      const g = c.getContext('2d')!;
      g.scale(dpr, dpr);
      g.clearRect(0, 0, width, height);
      const pxPerTick = width / clip.length;
      if (clip.type === 'midi') {
        if (!clip.notes.length) return;
        let lo = 127, hi = 0;
        for (const n of clip.notes) { lo = Math.min(lo, n.pitch); hi = Math.max(hi, n.pitch); }
        const span = Math.max(12, hi - lo + 1);
        const rowH = Math.max(1.5, (height - 4) / span);
        g.fillStyle = 'rgba(20,16,12,.85)';
        for (const n of clip.notes) {
          if (n.start >= clip.length) continue;
          const x = n.start * pxPerTick;
          const w = Math.max(1.5, Math.min(n.dur, clip.length - n.start) * pxPerTick - 0.5);
          const y = height - 2 - (n.pitch - lo + 1) * rowH - (span - (hi - lo + 1)) * rowH / 2;
          g.globalAlpha = 0.45 + n.vel * 0.55;
          g.fillRect(x, y, w, Math.max(1.5, rowH - 0.5));
        }
        g.globalAlpha = 1;
      } else if (clip.type === 'drum') {
        const pats = clip.chain.map((id) => patterns.find((p) => p.id === id)).filter(Boolean) as DrumPattern[];
        const cyc = pats.reduce((a, p) => a + p.length * TICKS_PER_16TH, 0);
        if (!cyc) return;
        g.fillStyle = 'rgba(20,16,12,.8)';
        const rowH = (height - 6) / 16;
        for (let base = 0; base < clip.length; base += cyc) {
          let off = base;
          for (const p of pats) {
            for (let s = 0; s < p.length; s++) {
              const t = off + s * TICKS_PER_16TH;
              if (t >= clip.length) break;
              for (let r = 0; r < 16; r++) {
                const st = p.rows[r]?.[s];
                if (st?.on) g.fillRect(t * pxPerTick, 3 + (15 - r) * rowH, Math.max(1.5, TICKS_PER_16TH * pxPerTick * 0.6), Math.max(1.2, rowH - 0.6));
              }
            }
            off += p.length * TICKS_PER_16TH;
          }
        }
      } else if (clip.type === 'audio') {
        const buf = getAudio(clip.audioId);
        if (!buf) {
          if (isAudioReady()) void ensureAudio(clip.audioId, engine.ctx).then(() => draw());
          return;
        }
        const peaks = getPeaks(clip.audioId, 4000)!;
        const dur = buf.duration;
        const mid = height / 2;
        g.fillStyle = 'rgba(20,16,12,.85)';
        for (let x = 0; x < width; x++) {
          const tSec = clip.offset + (x / pxPerTick) * secPerTick;
          const tSec2 = clip.offset + ((x + 1) / pxPerTick) * secPerTick;
          if (tSec >= dur) break;
          const i0 = Math.floor((tSec / dur) * peaks.length);
          const i1 = Math.max(i0 + 1, Math.floor((tSec2 / dur) * peaks.length));
          let m = 0;
          for (let i = i0; i < i1 && i < peaks.length; i++) m = Math.max(m, peaks[i]);
          const h = Math.max(0.5, m * clip.gain * (height / 2 - 2));
          g.fillRect(x, mid - h, 1, h * 2);
        }
      }
    };
    draw();
    return () => { cancelled = true; };
  }, [clip, width, height, color, patterns, secPerTick]);
  return <canvas ref={ref} className="clip-canvas" style={{ width, height }} />;
}
