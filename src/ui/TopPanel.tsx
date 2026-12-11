import { useEffect, useRef, useCallback } from 'react';
import { useStudio, setUi, setTransport, mutate, undo, redo, toast } from '../state/store';
import type { Workspace } from '../state/types';
import { PPQ } from '../state/types';
import { Logo, Icon } from './icons';
import { VuMeter } from './controls';
import { engine } from '../engine/engine';
import { peakOf } from '../engine/mixer';
import { togglePlay, stop, toggleRecord, toggleLoop, rewind, isAudioReady } from '../studio';
import { haptic } from './haptics';
import { resolvePreset } from '../engine/engine';

const MODES: { id: Workspace; label: string; icon: () => React.ReactElement }[] = [
  { id: 'keys', label: 'KEYS', icon: Icon.keys },
  { id: 'drums', label: 'DRUMS', icon: Icon.drums },
  { id: 'mixer', label: 'MIXER', icon: Icon.mixer },
  { id: 'arranger', label: 'ARRANGE', icon: Icon.arranger },
  { id: 'lab', label: 'LAB', icon: Icon.lab },
];

export function formatPos(tick: number, beatsPerBar: number) {
  const t = Math.max(0, tick);
  const beat = Math.floor(t / PPQ);
  const bar = Math.floor(beat / beatsPerBar) + 1;
  const b = (beat % beatsPerBar) + 1;
  const six = Math.floor((t % PPQ) / (PPQ / 4)) + 1;
  return `${String(bar).padStart(3, '0')}.${b}.${six}`;
}

function Lcd() {
  const posRef = useRef<HTMLSpanElement>(null);
  const project = useStudio((s) => s.project);
  const ui = useStudio((s) => s.ui);
  const tr = useStudio((s) => s.transport);
  const userPresets = useStudio((s) => s.userPresets);
  const track = project.tracks.find((t) => t.id === ui.selectedTrackId);
  const beatsPerBar = project.timeSig[0];

  useEffect(() => {
    let raf = 0;
    let last = '';
    const loop = () => {
      const tick = isAudioReady() ? engine.displayTick() : 0;
      const s = tick < 0 || (tr.countingIn && engine.playing) ? `-${Math.ceil(-tick / PPQ)} CNT` : formatPos(tick, beatsPerBar);
      if (s !== last && posRef.current) {
        posRef.current.textContent = s;
        last = s;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [beatsPerBar, tr.countingIn]);

  // BPM drag
  const drag = useRef<{ y: number; bpm: number } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, bpm: project.bpm };
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const nb = Math.round(Math.min(240, Math.max(40, drag.current.bpm + (drag.current.y - e.clientY) / 4)));
    if (nb !== project.bpm) {
      haptic('detent');
      mutate((d) => {
        d.bpm = nb;
      }, { coalesce: 'bpm' });
    }
  };
  const instName = track?.kind === 'instrument'
    ? resolvePreset(track.instrumentId, project, userPresets).name
    : track?.kind === 'drum' ? 'Drum Machine' : track?.kind === 'audio' ? 'Audio' : '';

  return (
    <div className="lcd">
      <span className="pos" ref={posRef}>001.1.1</span>
      <span className="bpm" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => (drag.current = null)} title="Drag to change tempo">
        {project.bpm}<small>BPM</small>
      </span>
      <span className="meta">
        <span>{tr.recording ? <b className="rec-ind">● REC </b> : null}{track ? track.name.toUpperCase() : '—'}</span>
        <span className="dim">{instName} · {project.timeSig[0]}/{project.timeSig[1]}{project.loop.on ? ' · LOOP' : ''}</span>
      </span>
    </div>
  );
}

export function TopPanel() {
  const ws = useStudio((s) => s.ui.workspace);
  const tr = useStudio((s) => s.transport);
  const loopOn = useStudio((s) => s.project.loop.on);
  const canUndo = useStudio((s) => s.past.length > 0);
  const canRedo = useStudio((s) => s.future.length > 0);
  const getPeak = useCallback(() => (isAudioReady() ? Math.max(peakOf(engine.graph.meterL), peakOf(engine.graph.meterR)) : 0), []);

  return (
    <div className="toppanel">
      <span className="screw" />
      <div className="logo full"><Logo /></div><div className="logo compact"><Logo compact /></div>
      <div className="modes" role="tablist">
        {MODES.map((m) => (
          <button key={m.id} role="tab" aria-selected={ws === m.id} className={'modebtn' + (ws === m.id ? ' on' : '')}
            onClick={() => { haptic('button'); setUi({ workspace: m.id }); }}>
            <m.icon />
            {m.label}
          </button>
        ))}
      </div>
      <Lcd />
      <div className="transport">
        <button className="tbtn small wide-only" title="Undo" disabled={!canUndo} onClick={() => { if (undo()) { haptic('button'); toast('Undo'); } }} style={{ opacity: canUndo ? 1 : .5 }}><Icon.undo /></button>
        <button className="tbtn small wide-only" title="Redo" disabled={!canRedo} onClick={() => { if (redo()) { haptic('button'); toast('Redo'); } }} style={{ opacity: canRedo ? 1 : .5 }}><Icon.redo /></button>
        <button className="tbtn wide-only" title="Return to start" onClick={rewind}><Icon.rewind /></button>
        <button className="tbtn" title="Stop (twice: return to start)" onClick={stop}><Icon.stop /></button>
        <button className={'tbtn play' + (tr.playing ? ' on' : '')} title="Play" onClick={togglePlay}><span className="led g" /><Icon.play /></button>
        <button className={'tbtn rec' + (tr.recording ? ' on' : '')} title="Record" onClick={toggleRecord}><span className="led r" /><Icon.rec /></button>
        <button className={'tbtn' + (loopOn ? ' on' : '')} title="Loop" onClick={toggleLoop}><span className="led a" /><Icon.loop /></button>
        <button className={'tbtn' + (tr.metronome ? ' on' : '')} title="Metronome" onClick={() => { haptic('button'); setTransport({ metronome: !tr.metronome }); }}>
          <span className="led a" /><Icon.metro />
        </button>
      </div>
      <div className="vu-mini"><VuMeter get={getPeak} /></div>
      <button className="menubtn" title="Menu" onClick={() => { haptic('button'); setUi({ showProjects: true }); }}><Icon.menu /></button>
      <span className="screw" />
    </div>
  );
}
