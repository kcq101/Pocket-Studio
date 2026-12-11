import { useEffect, useRef, useState } from 'react';
import { useStudio, setKb, setUi, mutate } from '../../state/store';
import { Keyboard } from '../Keyboard';
import { HwButton, Knob, Seg, Sheet } from '../controls';
import { performer } from '../../engine/performer';
import { engine, resolvePreset } from '../../engine/engine';
import { isAudioReady } from '../../studio';
import { haptic } from '../haptics';
import { currentPreset, editTrackPreset, isEdited } from '../../state/presetOps';
import { InstrumentBrowser } from '../InstrumentBrowser';
import { NOTE_NAMES, SCALES, CHORDS, PROGRESSIONS, progressionChords, noteName } from '../../engine/theory';
import { settings, updateSettings } from '../../engine/settings';

/** Spring-loaded pitch bend / latching mod wheel as a vertical touch strip. */
function Wheel({ label, spring, onValue }: { label: string; spring: boolean; onValue: (v: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [v, setV] = useState(spring ? 0 : 0);
  const active = useRef<number | null>(null);
  const set = (clientY: number) => {
    const r = ref.current!.getBoundingClientRect();
    const n = 1 - (clientY - r.top) / r.height;
    const val = spring ? Math.max(-1, Math.min(1, n * 2 - 1)) : Math.max(0, Math.min(1, n));
    setV(val);
    onValue(val);
  };
  const pos = spring ? (1 - (v + 1) / 2) : 1 - v;
  return (
    <div className="wheel-col">
      <div className="wheel" ref={ref}
        onPointerDown={(e) => { e.preventDefault(); ref.current!.setPointerCapture(e.pointerId); active.current = e.pointerId; set(e.clientY); haptic('detent'); }}
        onPointerMove={(e) => { if (active.current === e.pointerId) set(e.clientY); }}
        onPointerUp={(e) => {
          if (active.current !== e.pointerId) return;
          active.current = null;
          if (spring) { setV(0); onValue(0); haptic('detent'); }
        }}
        onPointerCancel={() => { active.current = null; if (spring) { setV(0); onValue(0); } }}
      >
        <div className="wheel-ridges" style={{ backgroundPositionY: `${(spring ? v : v) * 60}px` }} />
        {spring && <div className="wheel-center" />}
        <div className="wheel-mark" style={{ top: `calc(${pos * 100}% - 2px)` }} />
      </div>
      <span className="silk">{label}</span>
    </div>
  );
}

function KbSettings({ onClose }: { onClose: () => void }) {
  const kb = useStudio((s) => s.kb);
  const [vm, setVm] = useState(settings.velocityMode);
  const [vs, setVs] = useState(settings.velocitySens);
  return (
    <Sheet title="Keyboard Setup" onClose={onClose}>
      <div className="form-grid">
        <label className="silk">Visible octaves</label>
        <Seg options={[1, 1.5, 2, 2.5, 3, 4] as const} value={kb.visibleOctaves as 1} onChange={(v) => setKb({ visibleOctaves: v, keyWidth: 0 })} />
        <label className="silk">Key width</label>
        <Seg options={[0, 34, 44, 54, 66] as const} value={kb.keyWidth as 0} labels={{ 0: 'FIT', 34: 'S', 44: 'M', 54: 'L', 66: 'XL' }} onChange={(v) => setKb({ keyWidth: v })} />
        <label className="silk">Key height</label>
        <Seg options={[0.6, 0.75, 0.9, 1] as const} value={kb.keyHeight as 1} labels={{ 0.6: '60%', 0.75: '75%', 0.9: '90%', 1: '100%' }} onChange={(v) => setKb({ keyHeight: v })} />
        <label className="silk">Black key length</label>
        <Seg options={[0.5, 0.6, 0.68] as const} value={kb.blackRatio as 0.6} labels={{ 0.5: 'SHORT', 0.6: 'STD', 0.68: 'LONG' }} onChange={(v) => setKb({ blackRatio: v })} />
        <label className="silk">Black key width</label>
        <Seg options={[0.52, 0.62, 0.72] as const} value={kb.blackWidth as 0.62} labels={{ 0.52: 'SLIM', 0.62: 'STD', 0.72: 'WIDE' }} onChange={(v) => setKb({ blackWidth: v })} />
        <label className="silk">Layout</label>
        <Seg options={['single', 'dual'] as const} value={kb.layout} labels={{ single: 'ONE MANUAL', dual: 'TWO MANUALS' }} onChange={(v) => setKb({ layout: v })} />
        <label className="silk">Note labels</label>
        <Seg options={['none', 'c', 'all'] as const} value={kb.labels} labels={{ none: 'OFF', c: 'C ONLY', all: 'ALL' }} onChange={(v) => setKb({ labels: v })} />
        <label className="silk">Velocity</label>
        <Seg options={['position', 'pressure', 'fixed'] as const} value={vm} labels={{ position: 'TOUCH POS', pressure: 'PRESSURE', fixed: 'FIXED' }}
          onChange={(v) => { setVm(v); updateSettings({ velocityMode: v }); }} />
        <label className="silk">Velocity sensitivity</label>
        <Seg options={[0.3, 0.5, 0.7, 0.9, 1] as const} value={vs as 0.7} onChange={(v) => { setVs(v); updateSettings({ velocitySens: v }); }} />
        <label className="silk">Velocity curve</label>
        <Seg options={[0.6, 1, 1.6] as const} value={kb.velocityCurve as 1} labels={{ 0.6: 'SOFT', 1: 'LINEAR', 1.6: 'HARD' }} onChange={(v) => setKb({ velocityCurve: v })} />
      </div>
      <p className="hint">Touch position sets velocity: play near the front edge of a key for louder notes. Slide across keys for glissando.</p>
    </Sheet>
  );
}

function AssistSheet({ onClose }: { onClose: () => void }) {
  const kb = useStudio((s) => s.kb);
  const key = useStudio((s) => s.project.key);
  const trackId = useStudio((s) => s.ui.selectedTrackId);
  const playChord = (notes: number[]) => {
    if (!isAudioReady()) return;
    const inst = engine.instrumentFor(trackId);
    if (!inst) return;
    const t = engine.ctx.currentTime;
    notes.forEach((n) => { inst.noteOn(n, 0.7, t, 'audition'); inst.noteOff(n, t + 0.9, 'audition'); });
  };
  const writeProgression = (degrees: number[]) => {
    const chords = progressionChords(key.root, key.scale, degrees, 3);
    const p = useStudio.getState().project;
    const bar = 384;
    mutate((d) => {
      const t = d.tracks.find((x) => x.id === trackId);
      if (!t || t.kind !== 'instrument') return;
      const start = p.loop.on ? p.loop.start : 0;
      const notes = chords.flatMap((c, i) => c.map((pitch, j) => ({ id: `n_${Date.now().toString(36)}_${i}_${j}`, pitch, start: i * bar, dur: bar - 12, vel: 0.7 })));
      t.clips = t.clips.filter((c) => c.start + c.length <= start || c.start >= start + bar * 4);
      t.clips.push({ id: 'clp_' + Math.random().toString(36).slice(2, 9), type: 'midi', start, length: bar * 4, notes, name: 'Progression' });
      if (p.loop.on && p.loop.end - p.loop.start < bar * 4) d.loop.end = start + bar * 4;
    });
    onClose();
  };
  return (
    <Sheet title="Scale · Chords · Arp" onClose={onClose}>
      <div className="form-grid">
        <label className="silk">Key</label>
        <div className="seg wrap">{NOTE_NAMES.map((n, i) => (
          <button key={n} className={key.root === i ? 'on' : ''} onClick={() => mutate((d) => { d.key.root = i; })}>{n}</button>))}</div>
        <label className="silk">Scale</label>
        <div className="seg wrap">{Object.entries(SCALES).map(([id, s]) => (
          <button key={id} className={key.scale === id ? 'on' : ''} onClick={() => mutate((d) => { d.key.scale = id; })}>{s.name}</button>))}</div>
        <label className="silk">Scale tools</label>
        <div style={{ display: 'flex', gap: 6 }}>
          <HwButton size="sm" led on={kb.scaleHighlight} onClick={() => setKb({ scaleHighlight: !kb.scaleHighlight })}>Highlight</HwButton>
          <HwButton size="sm" led on={kb.scaleLock} onClick={() => setKb({ scaleLock: !kb.scaleLock })}>Lock to scale</HwButton>
        </div>
        <label className="silk">Chord memory</label>
        <div className="seg wrap">
          {(['off', 'diatonic', ...Object.keys(CHORDS)] as const).map((c) => (
            <button key={c} className={kb.chord === c ? 'on' : ''} onClick={() => setKb({ chord: c as typeof kb.chord })}>
              {c === 'off' ? 'OFF' : c === 'diatonic' ? 'IN KEY' : CHORDS[c].name}
            </button>
          ))}
        </div>
        <label className="silk">Arpeggiator</label>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <Seg options={['up', 'down', 'updown', 'random', 'order'] as const} value={kb.arp.mode} onChange={(v) => setKb({ arp: { ...kb.arp, mode: v } })}
            labels={{ up: 'UP', down: 'DOWN', updown: 'UP/DN', random: 'RND', order: 'PLAYED' }} />
          <Seg options={['1/8', '1/8t', '1/16', '1/32'] as const} value={kb.arp.rate} onChange={(v) => setKb({ arp: { ...kb.arp, rate: v } })} />
          <Seg options={[1, 2, 3] as const} value={kb.arp.octaves as 1} labels={{ 1: '1 OCT', 2: '2 OCT', 3: '3 OCT' }} onChange={(v) => setKb({ arp: { ...kb.arp, octaves: v } })} />
          <Seg options={[0.25, 0.5, 0.75, 0.95] as const} value={kb.arp.gate as 0.5} labels={{ 0.25: 'STAC', 0.5: 'GATE 50', 0.75: 'GATE 75', 0.95: 'LEGATO' }} onChange={(v) => setKb({ arp: { ...kb.arp, gate: v } })} />
          <HwButton size="sm" led on={kb.arp.latch} onClick={() => setKb({ arp: { ...kb.arp, latch: !kb.arp.latch } })}>Latch</HwButton>
        </div>
      </div>
      <h3 className="subhead">Chord progression ideas in {NOTE_NAMES[key.root]} {SCALES[key.scale]?.name}</h3>
      <div className="prog-list">
        {PROGRESSIONS.map((pr) => {
          const chords = progressionChords(key.root, key.scale, pr.degrees, 3);
          return (
            <div key={pr.name} className="prog">
              <div><b>{pr.name}</b> <span className="silk">{pr.mood}</span></div>
              <div className="prog-chords">
                {chords.map((c, i) => (
                  <HwButton key={i} size="xs" onClick={() => playChord(c)}>{noteName(c[0]).replace(/\d+$/, '')}{c[1] - c[0] === 3 ? 'm' : c[2] - c[0] === 6 ? '°' : ''}</HwButton>
                ))}
                <HwButton size="xs" variant="cream" onClick={() => writeProgression(pr.degrees)} title="Write as a 4-bar clip on this track">Write clip</HwButton>
              </div>
            </div>
          );
        })}
      </div>
    </Sheet>
  );
}

export function KeysWorkspace() {
  const kb = useStudio((s) => s.kb);
  const project = useStudio((s) => s.project);
  const userPresets = useStudio((s) => s.userPresets);
  const selId = useStudio((s) => s.ui.selectedTrackId);
  const [sustain, setSustain] = useState(false);
  const [showKbSet, setShowKbSet] = useState(false);
  const [showAssist, setShowAssist] = useState(false);
  const [showBrowser, setShowBrowser] = useState(false);
  const instTracks = project.tracks.filter((t) => t.kind === 'instrument');
  const track = project.tracks.find((t) => t.id === selId);
  const isInst = track?.kind === 'instrument';

  useEffect(() => {
    if (!isInst && instTracks[0]) setUi({ selectedTrackId: instTracks[0].id });
  }, [isInst, instTracks]);

  useEffect(() => () => performer.releaseAll(), []);
  useEffect(() => {
    if (!kb.arp.on) performer.setArpEnabled(false);
  }, [kb.arp.on]);

  const inst = () => (isAudioReady() && track ? engine.instrumentFor(track.id) : undefined);
  const preset = track && isInst ? resolvePreset(track.instrumentId, project, userPresets) : null;
  const s = preset?.synth;
  const edited = track ? isEdited(track.id) : false;

  const setSus = (on: boolean) => {
    setSustain(on);
    inst()?.setSustain(on);
    haptic('button');
  };

  const octave = (d: number) => {
    const nb = Math.max(1, Math.min(7, kb.baseOctave + d));
    setKb({ baseOctave: nb, scroll: 7 });
    haptic('button');
  };

  const cycleTrack = (d: number) => {
    if (!instTracks.length) return;
    performer.releaseAll();
    const i = instTracks.findIndex((t) => t.id === selId);
    const n = instTracks[(i + d + instTracks.length) % instTracks.length];
    setUi({ selectedTrackId: n.id });
    haptic('button');
  };

  const sampleEngine = preset?.engine === 'sample';
  return (
    <div className="keys-ws">
      <div className="wheels panel">
        <Wheel label="PITCH" spring onValue={(v) => inst()?.setBend(v)} />
        <Wheel label="MOD" spring={false} onValue={(v) => inst()?.setMod(v)} />
      </div>
      <div className="keys-main">
        <div className="keys-controls panel">
          <div className="trk-sel">
            <HwButton size="sm" onClick={() => cycleTrack(-1)} title="Previous track">‹</HwButton>
            <button className="inst-display" onClick={() => { haptic('button'); setShowBrowser(true); }} title="Choose instrument">
              <span className="trk-dot" style={{ background: track?.color }} />
              <span className="inst-text">
                <span className="t">{track?.name ?? '—'}</span>
                <span className="p">{preset ? preset.name + (edited ? ' *' : '') : 'No instrument track'}</span>
              </span>
              <span className="caret">▾</span>
            </button>
            <HwButton size="sm" onClick={() => cycleTrack(1)} title="Next track">›</HwButton>
          </div>
          <div className="oct">
            <HwButton size="sm" onClick={() => octave(-1)} title="Octave down">OCT−</HwButton>
            <span className="oct-lcd">C{kb.baseOctave}</span>
            <HwButton size="sm" onClick={() => octave(1)} title="Octave up">OCT+</HwButton>
          </div>
          <HwButton size="sm" led on={sustain} onClick={() => setSus(!sustain)}>Sustain</HwButton>
          <HwButton size="sm" led on={kb.arp.on} onClick={() => { performer.releaseAll(); setKb({ arp: { ...kb.arp, on: !kb.arp.on } }); }}>Arp</HwButton>
          <HwButton size="sm" led on={kb.chord !== 'off' || kb.scaleLock || kb.scaleHighlight} onClick={() => setShowAssist(true)}>
            {kb.chord !== 'off' ? (kb.chord === 'diatonic' ? 'CHORD·KEY' : 'CHORD') : 'SCALE'}
          </HwButton>
          <div className="quick-knobs">
            {s && track && !sampleEngine && (
              <>
                <Knob size={36} label="Tone" value={s.filter.cutoff} min={60} max={18000} log format={(v) => `${Math.round(v)}Hz`}
                  onChange={(v) => editTrackPreset(track.id, (p) => { p.synth.filter.cutoff = v; }, 'qk-cut')} />
                <Knob size={36} label="Reso" value={s.filter.res} min={0.1} max={18} log format={(v) => v.toFixed(1)}
                  onChange={(v) => editTrackPreset(track.id, (p) => { p.synth.filter.res = v; }, 'qk-res')} />
                <Knob size={36} label="Attack" value={s.ampEnv.a} min={0.001} max={4} log format={(v) => `${v < 1 ? Math.round(v * 1000) + 'ms' : v.toFixed(2) + 's'}`}
                  onChange={(v) => editTrackPreset(track.id, (p) => { p.synth.ampEnv.a = v; }, 'qk-att')} />
                <Knob size={36} label="Release" value={s.ampEnv.r} min={0.01} max={6} log format={(v) => `${v < 1 ? Math.round(v * 1000) + 'ms' : v.toFixed(2) + 's'}`}
                  onChange={(v) => editTrackPreset(track.id, (p) => { p.synth.ampEnv.r = v; }, 'qk-rel')} />
              </>
            )}
            {preset?.sample && track && sampleEngine && (
              <>
                <Knob size={36} label="Tone" value={preset.sample.tone} min={400} max={18000} log format={(v) => `${Math.round(v)}Hz`}
                  onChange={(v) => editTrackPreset(track.id, (p) => { p.sample!.tone = v; }, 'qk-tone')} />
                <Knob size={36} label="Release" value={preset.sample.release} min={0.05} max={4} log format={(v) => v.toFixed(2) + 's'}
                  onChange={(v) => editTrackPreset(track.id, (p) => { p.sample!.release = v; }, 'qk-srel')} />
                <Knob size={36} label="Dynamics" value={preset.sample.velSens} onChange={(v) => editTrackPreset(track.id, (p) => { p.sample!.velSens = v; }, 'qk-vs')} format={(v) => Math.round(v * 100) + '%'} />
                <Knob size={36} label="Reverb" value={track.sends.reverb} onChange={(v) => mutate((d) => { d.tracks.find((t) => t.id === track.id)!.sends.reverb = v; }, { coalesce: 'qk-rev' })} format={(v) => Math.round(v * 100) + '%'} />
              </>
            )}
          </div>
          <HwButton size="sm" onClick={() => setShowKbSet(true)} title="Keyboard setup">⚙</HwButton>
        </div>
        <KeyScroller />
        <Keyboard />
      </div>
      {showKbSet && <KbSettings onClose={() => setShowKbSet(false)} />}
      {showAssist && <AssistSheet onClose={() => setShowAssist(false)} />}
      {showBrowser && track && <InstrumentBrowser trackId={track.id} onClose={() => setShowBrowser(false)} />}
      {track && !isInst && !instTracks.length && <div className="empty-note">Add an instrument track in the Arranger to play keys.</div>}
    </div>
  );
}

/** Mini-map strip showing the visible key range; drag to scroll the keyboard. */
function KeyScroller() {
  const kb = useStudio((s) => s.kb);
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; s: number } | null>(null);
  const whiteTotal = 4 * 7 + 1;
  const visible = kb.keyWidth > 0 && ref.current ? (ref.current.clientWidth / kb.keyWidth) : kb.visibleOctaves * 7;
  const maxS = Math.max(0, whiteTotal - visible);
  const sc = Math.min(maxS, kb.scroll);
  const lowOct = kb.baseOctave - 1;
  return (
    <div className="key-scroller" ref={ref}
      onPointerDown={(e) => { ref.current!.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, s: sc }; }}
      onPointerMove={(e) => {
        if (!drag.current || !ref.current) return;
        const perPx = whiteTotal / ref.current.clientWidth;
        const ns = Math.round(Math.max(0, Math.min(maxS, drag.current.s + (e.clientX - drag.current.x) * perPx)));
        if (ns !== kb.scroll) { setKb({ scroll: ns }); haptic('detent'); }
      }}
      onPointerUp={() => (drag.current = null)}>
      {Array.from({ length: 4 }, (_, i) => <span key={i} className="oct-mark" style={{ left: `${(i * 7 / whiteTotal) * 100}%` }}>C{lowOct + i}</span>)}
      <div className="win" style={{ left: `${(sc / whiteTotal) * 100}%`, width: `${(Math.min(visible, whiteTotal) / whiteTotal) * 100}%` }} />
    </div>
  );
}

export { currentPreset };
