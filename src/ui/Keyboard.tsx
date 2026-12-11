// Adaptive multi-touch keyboard. A single pointer handler per manual resolves
// keys from geometry, so any number of fingers can hold, slide (glissando)
// and release notes independently. Key lighting bypasses React for latency.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useStudio } from '../state/store';
import { performer } from '../engine/performer';
import { settings } from '../engine/settings';
import { haptic } from './haptics';
import { inScale, NOTE_NAMES } from '../engine/theory';

const WHITE_PCS = [0, 2, 4, 5, 7, 9, 11];
const BLACK_OFFSETS: Record<number, number> = { 1: 0.62, 3: 0.72, 6: 0.6, 8: 0.68, 10: 0.76 }; // position after white key index

interface KeyGeom {
  pitch: number;
  black: boolean;
  x: number;
  w: number;
}

function buildKeys(low: number, whiteCount: number, ww: number, bwRatio: number): KeyGeom[] {
  const keys: KeyGeom[] = [];
  let wi = 0;
  let m = low;
  while (wi < whiteCount) {
    const pc = ((m % 12) + 12) % 12;
    if (WHITE_PCS.includes(pc)) {
      keys.push({ pitch: m, black: false, x: wi * ww, w: ww });
      wi++;
    } else {
      const bw = ww * bwRatio;
      const off = BLACK_OFFSETS[pc] ?? 0.67;
      // centred on the white-key boundary, nudged per pitch class like real keyboards
      keys.push({ pitch: m, black: true, x: wi * ww - bw / 2 + (off - 0.67) * bw, w: bw });
    }
    m++;
  }
  // trailing black key not needed (keyboard ends on a white key)
  return keys;
}

interface ManualProps {
  low: number; // MIDI note of leftmost white key (C)
  whiteCount: number;
  height: number;
  whiteWidth: number;
  scrollPx: number;
  id: string;
}

export function Manual({ low, whiteCount, height, whiteWidth, scrollPx, id }: ManualProps) {
  const kb = useStudio((s) => s.kb);
  const key = useStudio((s) => s.project.key);
  const ref = useRef<HTMLDivElement>(null);
  const keys = useMemo(() => buildKeys(low, whiteCount, whiteWidth, kb.blackWidth), [low, whiteCount, whiteWidth, kb.blackWidth]);
  const blackH = height * kb.blackRatio;
  const els = useRef(new Map<number, HTMLDivElement>());
  const pointers = useRef(new Map<number, number>()); // pointerId -> pitch

  // light keys from performer state (covers chords + multi-finger)
  useEffect(() => {
    return performer.onChange((sounding) => {
      els.current.forEach((el, p) => el.classList.toggle('down', sounding.has(p)));
    });
  }, []);

  const hit = (cx: number, cy: number): { pitch: number; vel: number } | null => {
    const r = ref.current!.getBoundingClientRect();
    const x = cx - r.left + scrollPx;
    const y = cy - r.top;
    if (y < 0 || y > height) return null;
    if (y < blackH) {
      for (const k of keys) if (k.black && x >= k.x && x < k.x + k.w) return { pitch: k.pitch, vel: y / blackH };
    }
    for (const k of keys) if (!k.black && x >= k.x && x < k.x + k.w) return { pitch: k.pitch, vel: y / height };
    return null;
  };

  const velocity = (posNorm: number, e: React.PointerEvent) => {
    const mode = settings.velocityMode;
    if (mode === 'fixed') return settings.fixedVelocity;
    if (mode === 'pressure' && e.pressure > 0 && e.pressure !== 0.5) return Math.min(1, Math.max(0.1, e.pressure));
    // Position-based: playing nearer the front edge of a key is louder; a
    // larger contact patch (if reported) adds a little extra.
    const contact = e.width && e.width > 1 ? Math.min(1, (e.width - 8) / 30) : 0;
    const v = Math.min(1, 0.3 + 0.7 * Math.pow(posNorm, kb.velocityCurve) + contact * 0.15);
    return settings.fixedVelocity * (1 - settings.velocitySens) + v * settings.velocitySens;
  };

  const onDown = (e: React.PointerEvent) => {
    e.preventDefault();
    ref.current!.setPointerCapture(e.pointerId);
    const h = hit(e.clientX, e.clientY);
    if (!h) return;
    pointers.current.set(e.pointerId, h.pitch);
    performer.press(`${id}:${e.pointerId}`, h.pitch, velocity(h.vel, e));
    haptic('key');
  };
  const onMove = (e: React.PointerEvent) => {
    const cur = pointers.current.get(e.pointerId);
    if (cur === undefined) return;
    const h = hit(e.clientX, e.clientY);
    if (!h || h.pitch === cur) return;
    // glissando: slide to the next key
    pointers.current.set(e.pointerId, h.pitch);
    performer.press(`${id}:${e.pointerId}`, h.pitch, velocity(h.vel, e) * 0.9);
    haptic('detent');
  };
  const onUp = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.delete(e.pointerId);
    performer.release(`${id}:${e.pointerId}`);
  };

  useEffect(() => () => {
    // release everything when unmounting (workspace switch)
    for (const pid of pointers.current.keys()) performer.release(`${id}:${pid}`);
  }, [id]);

  const totalW = whiteCount * whiteWidth;
  return (
    <div className="manual" style={{ height }} ref={ref} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onContextMenu={(e) => e.preventDefault()}>
      <div className="keys" style={{ width: totalW, transform: `translateX(${-scrollPx}px)` }}>
        {keys.map((k) => {
          const pc = ((k.pitch % 12) + 12) % 12;
          const inS = kb.scaleHighlight && inScale(k.pitch, key.root, key.scale);
          const isRoot = kb.scaleHighlight && pc === key.root;
          const label = kb.labels === 'all' || (kb.labels === 'c' && pc === 0) ? NOTE_NAMES[pc] + (pc === 0 || kb.labels === 'all' ? Math.floor(k.pitch / 12) - 1 : '') : '';
          return (
            <div
              key={k.pitch}
              ref={(el) => { if (el) els.current.set(k.pitch, el); else els.current.delete(k.pitch); }}
              className={(k.black ? 'bk' : 'wk') + (inS ? ' inscale' : '') + (isRoot ? ' root' : '') + (kb.scaleHighlight && !inS ? ' outscale' : '')}
              style={{ left: k.x, width: k.w, height: k.black ? blackH : height }}
            >
              {label && <span className="kl">{label}</span>}
              {(inS || isRoot) && <span className="sd" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function Keyboard() {
  const kb = useStudio((s) => s.kb);
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 600, h: 200 });
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);

  const dual = kb.layout === 'dual';
  const visibleWhite = Math.max(5, Math.round(kb.visibleOctaves * 7));
  // Auto width fits the requested octaves; fixed widths enable scrolling.
  const ww = kb.keyWidth > 0 ? kb.keyWidth : size.w / visibleWhite;
  const totalOctaves = 4; // playable span per manual (scrollable)
  const whiteCount = totalOctaves * 7 + 1;
  const maxScroll = Math.max(0, whiteCount * ww - size.w);
  const scrollPx = Math.min(maxScroll, Math.max(0, kb.scroll * ww));
  const manualH = (dual ? (size.h - 6) / 2 : size.h) * kb.keyHeight;
  const low = 12 * (kb.baseOctave + 1) - 12; // one octave of headroom below the "base" for scrolling

  return (
    <div className="keyboard-wrap" ref={wrap}>
      {dual && <Manual id="upper" low={low + 12} whiteCount={whiteCount} height={manualH} whiteWidth={ww} scrollPx={scrollPx} />}
      <Manual id="lower" low={low} whiteCount={whiteCount} height={manualH} whiteWidth={ww} scrollPx={scrollPx} />
    </div>
  );
}
