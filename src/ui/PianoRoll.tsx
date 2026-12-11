import { useEffect, useMemo, useRef, useState } from 'react';
import type { MidiClip, Note, Track } from '../state/types';
import { PPQ, TICKS_PER_16TH } from '../state/types';
import { mutate, undo, redo, useStudio, toast } from '../state/store';
import { HwButton, Knob, Seg } from './controls';
import { Icon } from './icons';
import { engine } from '../engine/engine';
import { isAudioReady, play } from '../studio';
import { uid, BAR } from '../state/defaults';
import { haptic } from './haptics';
import { NOTE_NAMES, detectKey, inScale, SCALES } from '../engine/theory';

const ROW_H = 18;
const LOW = 24;
const HIGH = 108;
const KEYS_W = 44;

export function PianoRoll({ track, clip, onClose }: { track: Track; clip: MidiClip; onClose: () => void }) {
  const key = useStudio((s) => s.project.key);
  const loop = useStudio((s) => s.project.loop);
  const canUndo = useStudio((s) => s.past.length > 0);
  const canRedo = useStudio((s) => s.future.length > 0);
  const [grid, setGrid] = useState(TICKS_PER_16TH);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<'draw' | 'select'>('draw');
  const [hzoom, setHzoom] = useState(0); // 0 = fit
  const scrollRef = useRef<HTMLDivElement>(null);
  const keysRef = useRef<HTMLDivElement>(null);
  const playRef = useRef<HTMLDivElement>(null);
  const [vw, setVw] = useState(600);
  const drag = useRef<{ kind: 'move' | 'resize'; pid: number; x: number; y: number; orig: Map<string, { start: number; pitch: number; dur: number }>; moved: boolean; lastPitch: number } | null>(null);
  const tap = useRef<{ x: number; y: number; pid: number } | null>(null);
  const lastNoteTap = useRef({ id: '', t: 0 });

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setVw(e.contentRect.width));
    if (scrollRef.current) ro.observe(scrollRef.current);
    return () => ro.disconnect();
  }, []);

  const ppt = hzoom > 0 ? hzoom / PPQ : Math.max(0.15, (vw - 8) / clip.length);
  const width = clip.length * ppt;
  const rows = HIGH - LOW + 1;
  const height = rows * ROW_H;
  const yOf = (pitch: number) => (HIGH - pitch) * ROW_H;

  // center vertically on notes (or C4) when opened
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    const ps = clip.notes.map((n) => n.pitch);
    const mid = ps.length ? (Math.min(...ps) + Math.max(...ps)) / 2 : 60;
    sc.scrollTop = Math.max(0, yOf(mid) - sc.clientHeight / 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip.id]);

  // playhead
  useEffect(() => {
    let raf = 0;
    const f = () => {
      if (playRef.current && isAudioReady()) {
        const t = engine.displayTick() - clip.start;
        playRef.current.style.display = engine.playing && t >= 0 && t <= clip.length ? 'block' : 'none';
        playRef.current.style.transform = `translateX(${t * ppt}px)`;
      }
      raf = requestAnimationFrame(f);
    };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
  }, [clip.start, clip.length, ppt]);

  const audition = (pitch: number, vel = 0.75) => {
    if (!isAudioReady()) return;
    const inst = engine.instrumentFor(track.id);
    if (!inst) return;
    const t = engine.ctx.currentTime;
    inst.noteOn(pitch, vel, t, 'audition');
    inst.noteOff(pitch, t + 0.25, 'audition');
  };

  const edit = (fn: (c: MidiClip) => void, coalesce?: string) => mutate((d) => {
    const c = d.tracks.find((t) => t.id === track.id)?.clips.find((x) => x.id === clip.id) as MidiClip | undefined;
    if (c) fn(c);
  }, coalesce ? { coalesce } : undefined);

  const pointToNote = (clientX: number, clientY: number) => {
    const sc = scrollRef.current!;
    const r = sc.getBoundingClientRect();
    const x = clientX - r.left + sc.scrollLeft;
    const y = clientY - r.top + sc.scrollTop;
    return { tick: x / ppt, pitch: HIGH - Math.floor(y / ROW_H) };
  };

  // ---- empty grid: tap to add (drag scrolls natively)
  const onGridDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.pr-note')) return;
    tap.current = { x: e.clientX, y: e.clientY, pid: e.pointerId };
  };
  const onGridUp = (e: React.PointerEvent) => {
    const t = tap.current;
    tap.current = null;
    if (!t || t.pid !== e.pointerId || Math.hypot(e.clientX - t.x, e.clientY - t.y) > 8) return;
    if (mode === 'select') {
      setSelected(new Set());
      return;
    }
    const p = pointToNote(e.clientX, e.clientY);
    if (p.pitch < LOW || p.pitch > HIGH) return;
    const start = Math.floor(p.tick / grid) * grid;
    if (start >= clip.length) return;
    const n: Note = { id: uid('n_'), pitch: p.pitch, start, dur: grid, vel: 0.8 };
    edit((c) => { c.notes.push(n); });
    setSelected(new Set([n.id]));
    audition(p.pitch);
    haptic('step');
  };

  // ---- notes: drag to move, right edge to resize, double-tap to delete
  const onNoteDown = (e: React.PointerEvent, n: Note) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const now = performance.now();
    if (lastNoteTap.current.id === n.id && now - lastNoteTap.current.t < 320) {
      edit((c) => { c.notes = c.notes.filter((x) => x.id !== n.id); });
      setSelected((s) => { const ns = new Set(s); ns.delete(n.id); return ns; });
      lastNoteTap.current = { id: '', t: 0 };
      haptic('button');
      return;
    }
    lastNoteTap.current = { id: n.id, t: now };
    let sel = selected;
    if (mode === 'select') {
      sel = new Set(selected);
      if (sel.has(n.id)) sel.delete(n.id); else sel.add(n.id);
    } else if (!selected.has(n.id)) sel = new Set([n.id]);
    setSelected(sel);
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const resize = e.clientX > r.right - Math.min(16, r.width * 0.4);
    const ids = sel.has(n.id) ? sel : new Set([n.id]);
    const orig = new Map<string, { start: number; pitch: number; dur: number }>();
    clip.notes.forEach((x) => ids.has(x.id) && orig.set(x.id, { start: x.start, pitch: x.pitch, dur: x.dur }));
    drag.current = { kind: resize ? 'resize' : 'move', pid: e.pointerId, x: e.clientX, y: e.clientY, orig, moved: false, lastPitch: n.pitch };
    audition(n.pitch, n.vel);
  };
  const onNoteMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pid !== e.pointerId) return;
    const dx = (e.clientX - d.x) / ppt;
    const dy = Math.round((d.y - e.clientY) / ROW_H);
    if (!d.moved && Math.abs(e.clientX - d.x) < 5 && Math.abs(d.y - e.clientY) < 5) return;
    const first = !d.moved;
    d.moved = true;
    edit((c) => {
      for (const n of c.notes) {
        const o = d.orig.get(n.id);
        if (!o) continue;
        if (d.kind === 'move') {
          n.start = Math.max(0, Math.min(c.length - grid, Math.round((o.start + dx) / grid) * grid));
          n.pitch = Math.max(LOW, Math.min(HIGH, o.pitch + dy));
        } else {
          n.dur = Math.max(grid / 2, Math.round((o.dur + dx) / grid) * grid || grid / 2);
        }
      }
    }, first ? undefined : 'prdrag');
    if (d.kind === 'move') {
      const firstO = [...d.orig.values()][0];
      const np = firstO ? Math.max(LOW, Math.min(HIGH, firstO.pitch + dy)) : d.lastPitch;
      if (np !== d.lastPitch) {
        d.lastPitch = np;
        audition(np);
        haptic('detent');
      }
    }
  };
  const onNoteUp = (e: React.PointerEvent) => {
    if (drag.current?.pid === e.pointerId) drag.current = null;
  };

  const target = () => (selected.size ? selected : new Set(clip.notes.map((n) => n.id)));
  const quantize = () => {
    const ids = target();
    edit((c) => {
      for (const n of c.notes) {
        if (!ids.has(n.id)) continue;
        n.start = Math.round(n.start / grid) * grid;
        n.dur = Math.max(grid, Math.round(n.dur / grid) * grid);
      }
    });
    toast(`Quantized ${ids.size} notes to 1/${(PPQ * 4) / grid}`);
    haptic('confirm');
  };
  const transpose = (st: number) => {
    const ids = target();
    edit((c) => { for (const n of c.notes) if (ids.has(n.id)) n.pitch = Math.max(LOW, Math.min(HIGH, n.pitch + st)); });
  };
  const delSel = () => {
    if (!selected.size) return;
    edit((c) => { c.notes = c.notes.filter((n) => !selected.has(n.id)); });
    setSelected(new Set());
  };
  const selVel = clip.notes.filter((n) => selected.has(n.id)).reduce((a, n, _, arr) => a + n.vel / arr.length, 0);
  const detected = useMemo(() => detectKey(clip.notes), [clip.notes]);

  const keyRows = useMemo(() => Array.from({ length: rows }, (_, i) => HIGH - i), [rows]);

  return (
    <div className="pr-ws">
      <div className="arr-toolbar">
        <HwButton size="sm" onClick={onClose}>◂ Arrange</HwButton>
        <span className="pr-title"><span className="trk-dot" style={{ background: track.color }} />{track.name} · {clip.name ?? 'Clip'}</span>
        <Seg options={[PPQ, PPQ / 2, TICKS_PER_16TH, TICKS_PER_16TH / 2, PPQ / 3] as const} value={grid as 24}
          labels={{ [PPQ]: '1/4', [PPQ / 2]: '1/8', [TICKS_PER_16TH]: '1/16', [TICKS_PER_16TH / 2]: '1/32', [PPQ / 3]: '1/8T' }} onChange={setGrid} />
        <Seg options={['draw', 'select'] as const} value={mode} onChange={setMode} labels={{ draw: 'DRAW', select: 'SELECT' }} />
        <HwButton size="sm" onClick={quantize}>Quantize</HwButton>
        <HwButton size="sm" onClick={() => transpose(-12)} title="Octave down">−8va</HwButton>
        <HwButton size="sm" onClick={() => transpose(-1)} title="Semitone down">−1</HwButton>
        <HwButton size="sm" onClick={() => transpose(1)} title="Semitone up">+1</HwButton>
        <HwButton size="sm" onClick={() => transpose(12)} title="Octave up">+8va</HwButton>
        <HwButton size="sm" disabled={!selected.size} onClick={delSel} title="Delete selected"><Icon.trash /></HwButton>
        {selected.size > 0 && (
          <Knob size={30} label="Vel" value={selVel} min={0.05} max={1} format={(v) => String(Math.round(v * 127))}
            onChange={(v) => edit((c) => { for (const n of c.notes) if (selected.has(n.id)) n.vel = v; }, 'prvel')} />
        )}
        <span style={{ flex: 1 }} />
        <HwButton size="sm" onClick={() => edit((c) => { c.length = Math.max(BAR, c.length - BAR); })} title="Shorten clip by a bar">−Bar</HwButton>
        <HwButton size="sm" onClick={() => edit((c) => { c.length += BAR; })} title="Lengthen clip by a bar">+Bar</HwButton>
        <HwButton size="sm" led on={loop.on && loop.start === clip.start && loop.end === clip.start + clip.length} onClick={() => {
          mutate((d) => { d.loop = { on: true, start: clip.start, end: clip.start + clip.length }; }, { history: false });
          if (!engine.playing) { engine.locate(clip.start); play(); }
        }}>Loop clip</HwButton>
        <HwButton size="sm" onClick={() => setHzoom(hzoom === 0 ? Math.max(30, ppt * PPQ * 1.6) : 0)}>{hzoom ? 'Fit' : 'Zoom'}</HwButton>
        <HwButton size="sm" disabled={!canUndo} onClick={() => undo()}><Icon.undo /></HwButton>
        <HwButton size="sm" disabled={!canRedo} onClick={() => redo()}><Icon.redo /></HwButton>
      </div>
      <div className="pr-body panel inset">
        <div className="pr-keys" ref={keysRef} style={{ width: KEYS_W }}>
          <div style={{ height, position: 'relative' }}>
            {keyRows.map((p) => {
              const black = [1, 3, 6, 8, 10].includes(((p % 12) + 12) % 12);
              return (
                <div key={p} className={'pr-key' + (black ? ' b' : '')} style={{ top: yOf(p), height: ROW_H }} onPointerDown={() => { audition(p); haptic('key'); }}>
                  {p % 12 === 0 ? `C${p / 12 - 1}` : ''}
                </div>
              );
            })}
          </div>
        </div>
        <div className="pr-grid scroll-xy" ref={scrollRef}
          onScroll={(e) => { if (keysRef.current) keysRef.current.scrollTop = (e.target as HTMLElement).scrollTop; }}
          onPointerDown={onGridDown} onPointerUp={onGridUp} onPointerCancel={() => (tap.current = null)}>
          <div className="pr-canvas" style={{ width, height }}>
            {keyRows.map((p) => {
              const pc = ((p % 12) + 12) % 12;
              const black = [1, 3, 6, 8, 10].includes(pc);
              const inS = inScale(p, key.root, key.scale);
              return <div key={p} className={'pr-row' + (black ? ' b' : '') + (inS ? ' in' : '') + (pc === key.root ? ' root' : '')} style={{ top: yOf(p), height: ROW_H }} />;
            })}
            <div className="pr-vlines" style={{ backgroundSize: `${grid * ppt}px 100%, ${PPQ * ppt}px 100%, ${BAR * ppt}px 100%` }} />
            {clip.notes.map((n) => (
              <div key={n.id} className={'pr-note' + (selected.has(n.id) ? ' sel' : '') + (n.start + n.dur > clip.length ? ' over' : '')}
                style={{ left: n.start * ppt, top: yOf(n.pitch) + 1, width: Math.max(6, n.dur * ppt - 1), height: ROW_H - 2, opacity: 0.45 + n.vel * 0.55 }}
                onPointerDown={(e) => onNoteDown(e, n)} onPointerMove={onNoteMove} onPointerUp={onNoteUp} onPointerCancel={onNoteUp}>
                <span>{n.dur * ppt > 26 ? NOTE_NAMES[n.pitch % 12] + (Math.floor(n.pitch / 12) - 1) : ''}</span>
              </div>
            ))}
            <div className="pr-playhead" ref={playRef} />
          </div>
        </div>
      </div>
      <div className="pr-status">
        <span>{clip.notes.length} notes · {selected.size} selected</span>
        <span>Tap grid = add · drag note = move · drag right edge = length · double-tap = delete</span>
        {detected && clip.notes.length >= 6 && (
          <button className="detect" onClick={() => mutate((d) => { d.key = { root: detected.root, scale: detected.scale }; })}>
            Detected key: {NOTE_NAMES[detected.root]} {SCALES[detected.scale].name} {key.root === detected.root && key.scale === detected.scale ? '✓' : '· tap to set'}
          </button>
        )}
      </div>
    </div>
  );
}
