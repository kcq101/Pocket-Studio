import { useEffect, useRef, useState } from 'react';
import { useStudio, mutate, setUi, setTransport, undo, redo, toast } from '../../state/store';
import type { Clip, MidiClip, Section, Track } from '../../state/types';
import { PPQ, TICKS_PER_16TH } from '../../state/types';
import { HwButton, Seg, Sheet } from '../controls';
import { Icon } from '../icons';
import { ClipCanvas } from '../ClipCanvas';
import { engine } from '../../engine/engine';
import { isAudioReady, locate, setAudioInputMode, getAudioInputMode, type AudioInputMode } from '../../studio';
import { addTrack, deleteTrack, duplicateTrack, updateTrack } from '../../state/trackOps';
import { uid, BAR, TRACK_COLORS } from '../../state/defaults';
import { haptic } from '../haptics';
import { PianoRoll } from '../PianoRoll';
import { barTicks } from '../../engine/events';

const HEADER_W = 104;
const LANE_H = 52;
const RULER_H = 22;
const SECT_H = 20;
const SECTION_NAMES = ['Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Break', 'Drop', 'Outro'];
const SECTION_COLORS: Record<string, string> = { Intro: '#5aa6a0', Verse: '#8fb35a', 'Pre-Chorus': '#c9b25a', Chorus: '#e8a33d', Bridge: '#a07cc4', Break: '#6d8fc9', Drop: '#d9633a', Outro: '#7d8a99' };

type Drag =
  | { kind: 'clip-move'; trackId: string; clipId: string; startX: number; startY: number; origStart: number; origTrack: number; moved: boolean; pid: number }
  | { kind: 'clip-resize'; trackId: string; clipId: string; startX: number; origLen: number; pid: number; moved: boolean }
  | { kind: 'clip-trim'; trackId: string; clipId: string; startX: number; origStart: number; origLen: number; origOffset: number; pid: number; moved: boolean }
  | { kind: 'loop'; edge: 'start' | 'end' | 'move'; startX: number; orig: { start: number; end: number }; pid: number }
  | { kind: 'section-move'; id: string; startX: number; origStart: number; pid: number; moved: boolean }
  | { kind: 'section-resize'; id: string; startX: number; origLen: number; pid: number };

function clipLabel(c: Clip, t: Track, patNames: Map<string, string>) {
  if (c.type === 'drum') return c.chain.map((id) => patNames.get(id) ?? '?').join(' ');
  return c.name ?? t.name;
}

export function ArrangerWorkspace() {
  const project = useStudio((s) => s.project);
  const ui = useStudio((s) => s.ui);
  const tr = useStudio((s) => s.transport);
  const canUndo = useStudio((s) => s.past.length > 0);
  const canRedo = useStudio((s) => s.future.length > 0);
  const [snap, setSnap] = useState<number>(BAR);
  const [sel, setSel] = useState<{ trackId: string; clipId: string } | null>(null);
  const [selSection, setSelSection] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [showRec, setShowRec] = useState(false);
  const [showSong, setShowSong] = useState(false);
  const [inputMode, setInputMode] = useState<AudioInputMode>(getAudioInputMode());
  const scrollRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const lastTap = useRef<{ id: string; t: number }>({ id: '', t: 0 });
  const zoom = ui.arrZoom; // px per beat
  const ppt = zoom / PPQ; // px per tick
  const bar = barTicks(project);
  const songEnd = Math.max(...project.tracks.flatMap((t) => t.clips.map((c) => c.start + c.length)), ...project.sections.map((s) => s.start + s.length), project.loop.end, 0);
  const totalTicks = Math.max(bar * 32, Math.ceil((songEnd + bar * 8) / bar) * bar);
  const width = totalTicks * ppt;
  const patNames = new Map(project.patterns.map((p) => [p.id, p.name]));
  const snapT = (t: number) => Math.round(t / snap) * snap;

  // playhead (rAF, no React renders)
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      if (playheadRef.current) {
        const tick = isAudioReady() ? Math.max(0, engine.displayTick()) : 0;
        playheadRef.current.style.transform = `translateX(${tick * ppt}px)`;
        // auto-scroll while playing
        const sc = scrollRef.current;
        if (sc && engine.playing && !drag.current) {
          const x = tick * ppt;
          if (x > sc.scrollLeft + sc.clientWidth - HEADER_W - 40 || x < sc.scrollLeft) sc.scrollLeft = Math.max(0, x - 40);
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [ppt]);

  const selectedClip = sel ? project.tracks.find((t) => t.id === sel.trackId)?.clips.find((c) => c.id === sel.clipId) : undefined;
  const selectedTrack = sel ? project.tracks.find((t) => t.id === sel.trackId) : undefined;

  // ------------------------------------------------------------ pointer logic
  const xToTick = (clientX: number) => {
    const sc = scrollRef.current!;
    const r = sc.getBoundingClientRect();
    return (clientX - r.left - HEADER_W + sc.scrollLeft) / ppt;
  };

  const onClipDown = (e: React.PointerEvent, t: Track, c: Clip, zone: 'body' | 'right' | 'left') => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setSel({ trackId: t.id, clipId: c.id });
    setSelSection(null);
    setUi({ selectedTrackId: t.id });
    const now = performance.now();
    if (zone === 'body' && lastTap.current.id === c.id && now - lastTap.current.t < 320) {
      lastTap.current = { id: '', t: 0 };
      openClip(t, c);
      return;
    }
    lastTap.current = { id: c.id, t: now };
    haptic('button');
    const ti = project.tracks.findIndex((x) => x.id === t.id);
    if (zone === 'right') drag.current = { kind: 'clip-resize', trackId: t.id, clipId: c.id, startX: e.clientX, origLen: c.length, pid: e.pointerId, moved: false };
    else if (zone === 'left') drag.current = { kind: 'clip-trim', trackId: t.id, clipId: c.id, startX: e.clientX, origStart: c.start, origLen: c.length, origOffset: c.type === 'audio' ? c.offset : 0, pid: e.pointerId, moved: false };
    else drag.current = { kind: 'clip-move', trackId: t.id, clipId: c.id, startX: e.clientX, startY: e.clientY, origStart: c.start, origTrack: ti, moved: false, pid: e.pointerId };
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pid !== e.pointerId) return;
    const dxT = (e.clientX - d.startX) / ppt;
    if (d.kind === 'clip-move') {
      const dy = e.clientY - d.startY;
      if (!d.moved && Math.abs(e.clientX - d.startX) < 6 && Math.abs(dy) < 10) return;
      const first = !d.moved;
      d.moved = true;
      const newStart = Math.max(0, snapT(d.origStart + dxT));
      const tIdx = Math.max(0, Math.min(project.tracks.length - 1, d.origTrack + Math.round(dy / LANE_H)));
      mutate((dr) => {
        const from = dr.tracks.find((x) => x.id === d.trackId)!;
        const ci = from.clips.findIndex((x) => x.id === d.clipId);
        if (ci < 0) return;
        const clip = from.clips[ci];
        clip.start = newStart;
        const to = dr.tracks[tIdx];
        const compatible = to && to.id !== from.id && ((to.kind === 'drum') === (clip.type === 'drum')) && ((to.kind === 'audio') === (clip.type === 'audio'));
        if (compatible) {
          from.clips.splice(ci, 1);
          to.clips.push(clip);
          d.trackId = to.id;
          setSel({ trackId: to.id, clipId: clip.id });
        }
      }, first ? undefined : { coalesce: 'clipdrag:' + d.clipId });
    } else if (d.kind === 'clip-resize') {
      const first = !d.moved;
      d.moved = true;
      const nl = Math.max(TICKS_PER_16TH, snapT(d.origLen + dxT) || snap);
      mutate((dr) => {
        const c = dr.tracks.find((x) => x.id === d.trackId)?.clips.find((x) => x.id === d.clipId);
        if (c) c.length = nl;
      }, first ? undefined : { coalesce: 'clipsize:' + d.clipId });
    } else if (d.kind === 'clip-trim') {
      const first = !d.moved;
      d.moved = true;
      const ns = Math.max(0, Math.min(d.origStart + d.origLen - TICKS_PER_16TH, snapT(d.origStart + dxT)));
      const delta = ns - d.origStart;
      mutate((dr) => {
        const c = dr.tracks.find((x) => x.id === d.trackId)?.clips.find((x) => x.id === d.clipId);
        if (!c) return;
        const shift = ns - c.start;
        c.start = ns;
        c.length = d.origLen - delta;
        if (c.type === 'audio') c.offset = Math.max(0, d.origOffset + delta * engine.secondsPerTickFor(project.bpm));
        // keep notes at their absolute song positions
        if (c.type === 'midi') c.notes.forEach((n) => { n.start -= shift; });
      }, first ? undefined : { coalesce: 'cliptrim:' + d.clipId });
    } else if (d.kind === 'loop') {
      const o = d.orig;
      let s = o.start, en = o.end;
      if (d.edge === 'start') s = Math.min(o.end - bar / 4, Math.max(0, snapT(o.start + dxT)));
      else if (d.edge === 'end') en = Math.max(o.start + bar / 4, snapT(o.end + dxT));
      else {
        const len = o.end - o.start;
        s = Math.max(0, snapT(o.start + dxT));
        en = s + len;
      }
      mutate((dr) => { dr.loop.start = s; dr.loop.end = en; }, { history: false });
    } else if (d.kind === 'section-move') {
      if (!d.moved && Math.abs(e.clientX - d.startX) < 6) return;
      const first = !d.moved;
      d.moved = true;
      mutate((dr) => {
        const s = dr.sections.find((x) => x.id === d.id);
        if (s) s.start = Math.max(0, Math.round((d.origStart + dxT) / bar) * bar);
      }, first ? undefined : { coalesce: 'sect:' + d.id });
    } else if (d.kind === 'section-resize') {
      mutate((dr) => {
        const s = dr.sections.find((x) => x.id === d.id);
        if (s) s.length = Math.max(bar, Math.round((d.origLen + dxT) / bar) * bar);
      }, { coalesce: 'sectsize:' + d.id });
    }
  };
  const onUp = (e: React.PointerEvent) => {
    if (drag.current?.pid === e.pointerId) drag.current = null;
  };

  const openClip = (t: Track, c: Clip) => {
    haptic('confirm');
    if (c.type === 'midi') setUi({ pianoRollClip: { trackId: t.id, clipId: c.id } });
    else if (c.type === 'drum') {
      setUi({ workspace: 'drums', drumTrackId: t.id, editPatternId: c.chain[0] ?? ui.editPatternId });
    } else toast('Drag the clip edges to trim audio');
  };

  const onLaneDown = (e: React.PointerEvent, t: Track) => {
    setUi({ selectedTrackId: t.id });
    setSel(null);
    const now = performance.now();
    const key = 'lane:' + t.id;
    if (lastTap.current.id === key && now - lastTap.current.t < 320) {
      lastTap.current = { id: '', t: 0 };
      const tick = Math.floor(xToTick(e.clientX) / bar) * bar;
      createClipAt(t, tick);
      return;
    }
    lastTap.current = { id: key, t: now };
  };

  const createClipAt = (t: Track, tick: number) => {
    if (t.kind === 'audio') return toast('Record or import audio onto audio tracks');
    const id = uid('clp_');
    const next = t.clips.filter((c) => c.start > tick).sort((a, b) => a.start - b.start)[0];
    let len = t.kind === 'drum' ? Math.max(bar, (project.patterns.find((p) => p.id === ui.editPatternId)?.length ?? 16) * TICKS_PER_16TH) : bar;
    if (next) len = Math.min(len, next.start - tick);
    if (len <= 0) return;
    if (t.clips.some((c) => tick >= c.start && tick < c.start + c.length)) return;
    mutate((d) => {
      const dt = d.tracks.find((x) => x.id === t.id)!;
      if (t.kind === 'drum') dt.clips.push({ id, type: 'drum', start: tick, length: len, chain: [ui.editPatternId || d.patterns[0].id] });
      else dt.clips.push({ id, type: 'midi', start: tick, length: len, notes: [], name: t.name });
    });
    setSel({ trackId: t.id, clipId: id });
    haptic('confirm');
  };

  // ------------------------------------------------------------ clip ops
  const dupClip = () => {
    if (!selectedClip || !selectedTrack) return;
    const c = selectedClip;
    const copy: Clip = { ...JSON.parse(JSON.stringify(c)), id: uid('clp_'), start: c.start + c.length };
    if (copy.type === 'midi') copy.notes = copy.notes.map((n) => ({ ...n, id: uid('n_') }));
    // push following clips if they'd overlap
    mutate((d) => {
      const t = d.tracks.find((x) => x.id === selectedTrack.id)!;
      for (const o of t.clips) if (o.start >= copy.start && o.start < copy.start + copy.length) o.start += copy.length;
      t.clips.push(copy);
    });
    setSel({ trackId: selectedTrack.id, clipId: copy.id });
    haptic('confirm');
  };
  const delClip = () => {
    if (!sel) return;
    mutate((d) => {
      const t = d.tracks.find((x) => x.id === sel.trackId);
      if (t) t.clips = t.clips.filter((c) => c.id !== sel.clipId);
    });
    setSel(null);
    haptic('button');
  };
  const splitClip = () => {
    if (!selectedClip || !selectedTrack) return;
    const at = snapT(isAudioReady() ? engine.displayTick() : engine.position);
    const c = selectedClip;
    if (at <= c.start || at >= c.start + c.length) return toast('Move the playhead inside the clip to split');
    const leftLen = at - c.start;
    const right: Clip = { ...JSON.parse(JSON.stringify(c)), id: uid('clp_'), start: at, length: c.length - leftLen };
    if (right.type === 'midi' && c.type === 'midi') {
      right.notes = c.notes.filter((n) => n.start >= leftLen).map((n) => ({ ...n, id: uid('n_'), start: n.start - leftLen }));
    }
    if (right.type === 'audio' && c.type === 'audio') right.offset = c.offset + leftLen * engine.secondsPerTickFor(project.bpm);
    if (right.type === 'drum' && c.type === 'drum') right.hits = (c.hits ?? []).filter((h) => h.t >= leftLen).map((h) => ({ ...h, t: h.t - leftLen }));
    mutate((d) => {
      const t = d.tracks.find((x) => x.id === selectedTrack.id)!;
      const lc = t.clips.find((x) => x.id === c.id)!;
      lc.length = leftLen;
      if (lc.type === 'midi') lc.notes = lc.notes.filter((n) => n.start < leftLen);
      t.clips.push(right);
    });
    haptic('confirm');
  };

  // ------------------------------------------------------------ sections
  const addSection = (name: string) => {
    const last = [...project.sections].sort((a, b) => a.start + a.length - (b.start + b.length)).pop();
    const start = last ? last.start + last.length : 0;
    const s: Section = { id: uid('sec_'), name, start, length: bar * 4, color: SECTION_COLORS[name] ?? TRACK_COLORS[project.sections.length % TRACK_COLORS.length] };
    mutate((d) => { d.sections.push(s); });
    setSelSection(s.id);
  };
  const selectedSection = project.sections.find((s) => s.id === selSection);

  /** Copy every clip in the loop region into a section-length block (song building). */
  const fillSectionFromLoop = (s: Section) => {
    const lp = project.loop;
    const lpLen = lp.end - lp.start;
    if (lpLen <= 0) return;
    mutate((d) => {
      for (const t of d.tracks) {
        // remove existing clips inside the section
        t.clips = t.clips.filter((c) => c.start + c.length <= s.start || c.start >= s.start + s.length);
        const src = t.clips.filter((c) => c.start < lp.end && c.start + c.length > lp.start && !(c.start >= s.start && c.start < s.start + s.length));
        for (let off = 0; off < s.length; off += lpLen) {
          for (const c of src) {
            const ns = s.start + off + (c.start - lp.start);
            if (ns >= s.start + s.length) continue;
            const copy: Clip = { ...JSON.parse(JSON.stringify(c)), id: uid('clp_'), start: ns, length: Math.min(c.length, s.start + s.length - ns) };
            if (copy.type === 'midi') copy.notes = copy.notes.map((n) => ({ ...n, id: uid('n_') }));
            t.clips.push(copy);
          }
        }
      }
    });
    toast(`Filled ${s.name} with the loop`);
  };

  const pianoClip = ui.pianoRollClip;
  if (pianoClip) {
    const t = project.tracks.find((x) => x.id === pianoClip.trackId);
    const c = t?.clips.find((x) => x.id === pianoClip.clipId) as MidiClip | undefined;
    if (t && c) return <PianoRoll track={t} clip={c} onClose={() => setUi({ pianoRollClip: null })} />;
  }

  const sortedTracks = project.tracks;
  return (
    <div className="arr-ws">
      <div className="arr-toolbar">
        <HwButton size="sm" onClick={() => setShowAdd(true)}><Icon.plus /> Track</HwButton>
        <Seg options={[BAR, PPQ, TICKS_PER_16TH] as const} value={snap as typeof BAR} labels={{ [BAR]: 'BAR', [PPQ]: 'BEAT', [TICKS_PER_16TH]: '1/16' }} onChange={setSnap} />
        <span className="tb-sep" />
        <HwButton size="sm" disabled={!selectedClip} onClick={dupClip} title="Duplicate clip"><Icon.copy /></HwButton>
        <HwButton size="sm" disabled={!selectedClip} onClick={splitClip} title="Split at playhead"><Icon.split /></HwButton>
        <HwButton size="sm" disabled={!selectedClip} onClick={delClip} title="Delete clip"><Icon.trash /></HwButton>
        <HwButton size="sm" disabled={!selectedClip || selectedClip.type === 'audio'} onClick={() => selectedClip && selectedTrack && openClip(selectedTrack, selectedClip)} title="Edit clip"><Icon.edit /></HwButton>
        <span className="tb-sep" />
        <HwButton size="sm" onClick={() => setShowSong(true)}>Song</HwButton>
        <HwButton size="sm" led on={tr.recSource === 'audio'} variant={tr.recSource === 'audio' ? 'red' : undefined} onClick={() => setShowRec(true)}>
          Rec: {tr.recSource === 'audio' ? 'Audio' : 'MIDI'}
        </HwButton>
        <span style={{ flex: 1 }} />
        <HwButton size="sm" onClick={() => setUi({ arrZoom: Math.max(6, zoom / 1.4) })} title="Zoom out"><Icon.minus /></HwButton>
        <HwButton size="sm" onClick={() => setUi({ arrZoom: Math.min(120, zoom * 1.4) })} title="Zoom in"><Icon.plus /></HwButton>
        <HwButton size="sm" disabled={!canUndo} onClick={() => undo()} title="Undo"><Icon.undo /></HwButton>
        <HwButton size="sm" disabled={!canRedo} onClick={() => redo()} title="Redo"><Icon.redo /></HwButton>
      </div>
      <div className="arr-main panel inset scroll-xy" ref={scrollRef} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <div className="arr-canvas" style={{ width: width + HEADER_W, height: RULER_H + SECT_H + sortedTracks.length * LANE_H + 60 }}>
          {/* Ruler */}
          <div className="ruler" style={{ left: HEADER_W, width, height: RULER_H }}
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).dataset.loop) return;
              const t = Math.max(0, Math.floor(xToTick(e.clientX) / (snap)) * snap);
              locate(t);
              haptic('button');
            }}>
            {Array.from({ length: Math.ceil(totalTicks / bar) }, (_, i) => (
              <span key={i} className="bar-num" style={{ left: i * bar * ppt }}>{(i * bar * ppt > -1) && (zoom >= 10 || i % 4 === 0) ? i + 1 : ''}</span>
            ))}
            <div className={'loop-bar' + (project.loop.on ? ' on' : '')} data-loop="1" style={{ left: project.loop.start * ppt, width: (project.loop.end - project.loop.start) * ppt }}
              onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); drag.current = { kind: 'loop', edge: 'move', startX: e.clientX, orig: { ...project.loop }, pid: e.pointerId }; }}>
              <span className="lh l" data-loop="1" onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); drag.current = { kind: 'loop', edge: 'start', startX: e.clientX, orig: { ...project.loop }, pid: e.pointerId }; }} />
              <span className="lh r" data-loop="1" onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); drag.current = { kind: 'loop', edge: 'end', startX: e.clientX, orig: { ...project.loop }, pid: e.pointerId }; }} />
            </div>
          </div>
          {/* Sections lane */}
          <div className="sect-lane" style={{ left: HEADER_W, top: RULER_H, width, height: SECT_H }}>
            {project.sections.length === 0 && <button className="sect-hint" onClick={() => setShowSong(true)}>+ Add song sections (Intro, Verse, Chorus…)</button>}
            {project.sections.map((s) => (
              <div key={s.id} className={'section' + (s.id === selSection ? ' sel' : '')} style={{ left: s.start * ppt, width: s.length * ppt, background: s.color }}
                onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); setSelSection(s.id); setSel(null); drag.current = { kind: 'section-move', id: s.id, startX: e.clientX, origStart: s.start, pid: e.pointerId, moved: false }; }}>
                <span>{s.name}</span>
                <i className="sh" onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); drag.current = { kind: 'section-resize', id: s.id, startX: e.clientX, origLen: s.length, pid: e.pointerId }; }} />
              </div>
            ))}
          </div>
          {/* Grid background */}
          <div className="arr-grid" style={{ left: HEADER_W, top: RULER_H + SECT_H, width, height: sortedTracks.length * LANE_H, backgroundSize: `${bar * ppt}px 100%, ${PPQ * ppt}px 100%` }} />
          {project.loop.on && <div className="loop-shade" style={{ left: HEADER_W + project.loop.start * ppt, width: (project.loop.end - project.loop.start) * ppt, top: RULER_H, height: SECT_H + sortedTracks.length * LANE_H }} />}
          {/* Lanes */}
          {sortedTracks.map((t, i) => (
            <div key={t.id} className={'lane' + (ui.selectedTrackId === t.id ? ' sel' : '')} style={{ top: RULER_H + SECT_H + i * LANE_H, height: LANE_H, width: width + HEADER_W }}>
              <div className="lane-head" style={{ width: HEADER_W, borderLeftColor: t.color }} onPointerDown={() => setUi({ selectedTrackId: t.id })}>
                <span className="ln">{t.name}</span>
                <div className="lh-btns">
                  <button className={'mini' + (t.mute ? ' on red' : '')} onClick={() => updateTrack(t.id, (x) => { x.mute = !x.mute; })}>M</button>
                  <button className={'mini' + (t.solo ? ' on green' : '')} onClick={() => updateTrack(t.id, (x) => { x.solo = !x.solo; })}>S</button>
                  <button className={'mini' + (ui.selectedTrackId === t.id ? ' on red' : '')} title="Record target" onClick={() => setUi({ selectedTrackId: t.id })}>●</button>
                  <span className="kind">{t.kind === 'drum' ? 'DRM' : t.kind === 'audio' ? 'AUD' : 'INS'}</span>
                </div>
              </div>
              <div className="lane-body" style={{ left: HEADER_W, width }} onPointerDown={(e) => onLaneDown(e, t)}>
                {t.clips.map((c) => {
                  const w = Math.max(6, c.length * ppt);
                  const isSel = sel?.clipId === c.id;
                  return (
                    <div key={c.id} className={'clip ' + c.type + (isSel ? ' sel' : '')} style={{ left: c.start * ppt, width: w, background: t.color }}
                      onPointerDown={(e) => onClipDown(e, t, c, 'body')}>
                      <span className="clip-name">{clipLabel(c, t, patNames)}</span>
                      <ClipCanvas clip={c} width={w - 2} height={LANE_H - 18} color={t.color} patterns={project.patterns} secPerTick={engine.secondsPerTickFor(project.bpm)} />
                      {isSel && <i className="edge l" onPointerDown={(e) => onClipDown(e, t, c, 'left')} />}
                      {isSel && <i className="edge r" onPointerDown={(e) => onClipDown(e, t, c, 'right')} />}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="playhead" ref={playheadRef} style={{ left: HEADER_W, height: RULER_H + SECT_H + sortedTracks.length * LANE_H }} />
        </div>
      </div>
      {selectedSection && (
        <div className="section-bar panel">
          <span className="silk bright">Section</span>
          <div className="seg wrap">
            {SECTION_NAMES.map((n) => (
              <button key={n} className={selectedSection.name === n ? 'on' : ''} onClick={() => mutate((d) => {
                const s = d.sections.find((x) => x.id === selectedSection.id)!;
                s.name = n;
                s.color = SECTION_COLORS[n] ?? s.color;
              })}>{n}</button>
            ))}
          </div>
          <HwButton size="xs" onClick={() => { mutate((d) => { d.loop = { on: true, start: selectedSection.start, end: selectedSection.start + selectedSection.length }; }, { history: false }); toast(`Looping ${selectedSection.name}`); }}>Loop it</HwButton>
          <HwButton size="xs" onClick={() => fillSectionFromLoop(selectedSection)}>Fill from loop</HwButton>
          <HwButton size="xs" onClick={() => { mutate((d) => { d.sections = d.sections.filter((x) => x.id !== selectedSection.id); }); setSelSection(null); }}><Icon.trash /></HwButton>
          <HwButton size="xs" onClick={() => setSelSection(null)}>✕</HwButton>
        </div>
      )}
      {showAdd && (
        <Sheet title="Tracks" onClose={() => setShowAdd(false)}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <HwButton variant="cream" onClick={() => { addTrack('instrument'); setShowAdd(false); }}>+ Instrument track</HwButton>
            <HwButton variant="cream" onClick={() => { addTrack('drum'); setShowAdd(false); }}>+ Drum machine track</HwButton>
            <HwButton variant="cream" onClick={() => { addTrack('audio'); setShowAdd(false); }}>+ Audio track</HwButton>
          </div>
          {(() => {
            const t = project.tracks.find((x) => x.id === ui.selectedTrackId);
            if (!t) return null;
            return (
              <>
                <h3 className="subhead">Selected: {t.name}</h3>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <input type="text" defaultValue={t.name} onBlur={(e) => updateTrack(t.id, (x) => { x.name = e.target.value.trim() || x.name; })} style={{ width: 160 }} />
                  <div className="seg">{TRACK_COLORS.map((c) => <button key={c} style={{ background: c, minWidth: 22 }} className={t.color === c ? 'on' : ''} onClick={() => updateTrack(t.id, (x) => { x.color = c; })} />)}</div>
                  <HwButton size="sm" onClick={() => duplicateTrack(t.id)}>Duplicate</HwButton>
                  <HwButton size="sm" variant="red" onClick={() => { deleteTrack(t.id); setShowAdd(false); }}>Delete track</HwButton>
                </div>
              </>
            );
          })()}
          <p className="hint">Up to 16 tracks. Instrument tracks record MIDI from KEYS, drum tracks record pad hits into patterns, audio tracks hold recorded takes.</p>
        </Sheet>
      )}
      {showRec && (
        <Sheet title="Recording" onClose={() => setShowRec(false)}>
          <div className="form-grid">
            <label className="silk">Record</label>
            <Seg options={['midi', 'audio'] as const} value={tr.recSource} labels={{ midi: 'MIDI NOTES', audio: 'AUDIO' }} onChange={(v) => setTransport({ recSource: v })} />
            {tr.recSource === 'audio' && (
              <>
                <label className="silk">Audio source</label>
                <Seg options={['track', 'master', 'mic'] as const} value={inputMode} labels={{ track: 'SELECTED INSTRUMENT', master: 'MASTER (RESAMPLE)', mic: 'MICROPHONE' }}
                  onChange={(v) => { setInputMode(v); setAudioInputMode(v); }} />
              </>
            )}
            <label className="silk">Mode</label>
            <Seg options={['overdub', 'replace'] as const} value={tr.overdub ? 'overdub' : 'replace'} labels={{ overdub: 'OVERDUB', replace: 'REPLACE' }} onChange={(v) => setTransport({ overdub: v === 'overdub' })} />
            <label className="silk">Count-in</label>
            <Seg options={['on', 'off'] as const} value={tr.countIn ? 'on' : 'off'} labels={{ on: '1 BAR', off: 'OFF' }} onChange={(v) => setTransport({ countIn: v === 'on' })} />
            <label className="silk">Input quantize</label>
            <Seg options={[0, 48, 24, 12] as const} value={tr.quantizeRec as 0} labels={{ 0: 'OFF', 48: '1/8', 24: '1/16', 12: '1/32' }} onChange={(v) => setTransport({ quantizeRec: v })} />
          </div>
          <p className="hint">
            {tr.recSource === 'midi'
              ? 'Press ● to record on the selected track. With LOOP on, each pass layers onto the same clip (overdub) so you can build a part one hand at a time.'
              : 'Audio takes land on a new audio track with a real waveform. With LOOP on, exactly one pass of the loop is captured. Printing an instrument mutes its source track.'}
          </p>
        </Sheet>
      )}
      {showSong && (
        <Sheet title="Song Settings" onClose={() => setShowSong(false)}>
          <div className="form-grid">
            <label className="silk">Tempo</label>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <HwButton size="sm" onClick={() => mutate((d) => { d.bpm = Math.max(40, d.bpm - 1); }, { coalesce: 'bpm' })}>−</HwButton>
              <span className="oct-lcd" style={{ minWidth: 60 }}>{project.bpm} BPM</span>
              <HwButton size="sm" onClick={() => mutate((d) => { d.bpm = Math.min(240, d.bpm + 1); }, { coalesce: 'bpm' })}>+</HwButton>
              <div className="seg">{[70, 90, 100, 120, 128, 140, 174].map((b) => <button key={b} className={project.bpm === b ? 'on' : ''} onClick={() => mutate((d) => { d.bpm = b; })}>{b}</button>)}</div>
              <TapTempo />
            </div>
            <label className="silk">Time signature</label>
            <Seg options={['4/4', '3/4', '6/8', '5/4', '7/8'] as const} value={`${project.timeSig[0]}/${project.timeSig[1]}` as '4/4'}
              onChange={(v) => mutate((d) => { const [a, b] = v.split('/').map(Number); d.timeSig = [a, b]; })} />
            <label className="silk">Add section</label>
            <div className="seg wrap">{SECTION_NAMES.map((n) => <button key={n} onClick={() => { addSection(n); }}>+ {n}</button>)}</div>
            <label className="silk">Loop</label>
            <div style={{ display: 'flex', gap: 6 }}>
              {[1, 2, 4, 8].map((n) => <HwButton key={n} size="sm" onClick={() => mutate((d) => { d.loop.end = d.loop.start + n * bar; d.loop.on = true; }, { history: false })}>{n} bar{n > 1 ? 's' : ''}</HwButton>)}
            </div>
          </div>
          <p className="hint">Build a song: make a loop, add sections (Intro, Verse, Chorus…), select a section and tap “Fill from loop”, then vary each part. Turn LOOP off to play the whole arrangement.</p>
        </Sheet>
      )}
    </div>
  );
}

function TapTempo() {
  const taps = useRef<number[]>([]);
  return (
    <HwButton size="sm" onClick={() => {
      const now = performance.now();
      taps.current = [...taps.current.filter((t) => now - t < 2500), now].slice(-6);
      if (taps.current.length >= 3) {
        const iv = (taps.current[taps.current.length - 1] - taps.current[0]) / (taps.current.length - 1);
        const bpm = Math.round(60000 / iv);
        if (bpm >= 40 && bpm <= 240) mutate((d) => { d.bpm = bpm; }, { coalesce: 'bpm' });
      }
    }}>Tap</HwButton>
  );
}

