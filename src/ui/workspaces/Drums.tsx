import { useEffect, useMemo, useRef, useState } from 'react';
import { useStudio, setUi, mutate, toast, S } from '../../state/store';
import type { DrumClip, DrumPattern, PadSettings, Track } from '../../state/types';
import { TICKS_PER_16TH } from '../../state/types';
import { HwButton, Knob, Seg, Sheet } from '../controls';
import { padHit, isAudioReady } from '../../studio';
import { engine } from '../../engine/engine';
import { haptic } from '../haptics';
import { DRUM_KITS, KIT_BY_ID, DRUM_SOUNDS, DRUM_SOUND_BY_ID, renderDrum } from '../../engine/drumSynth';
import { padsForKit, PATTERN_NAMES, DRUM_TEMPLATES, patternFromTemplate, emptySteps, BAR } from '../../state/defaults';
import { addTrack } from '../../state/trackOps';

/** Flash bus: pads light up exactly when the scheduler plays them. */
const flashSubs = new Set<(pad: number) => void>();
function flashPad(pad: number) {
  flashSubs.forEach((f) => f(pad));
}

function useDrumTrack(): Track | undefined {
  const tracks = useStudio((s) => s.project.tracks);
  const id = useStudio((s) => s.ui.drumTrackId);
  return tracks.find((t) => t.id === id) ?? tracks.find((t) => t.kind === 'drum');
}

/** The drum clip under the playhead (or at the loop start when stopped). */
function activeClip(t: Track | undefined, tick: number): DrumClip | undefined {
  if (!t) return undefined;
  const clips = t.clips.filter((c) => c.type === 'drum') as DrumClip[];
  return clips.find((c) => tick >= c.start && tick < c.start + c.length) ?? clips[0];
}

function Pad({ index, pad, selected, onSelect, trackId, hasSteps }: { index: number; pad: PadSettings; selected: boolean; onSelect: () => void; trackId: string; hasSteps: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const f = (p: number) => {
      if (p !== index || !ref.current) return;
      const el = ref.current;
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 110);
    };
    flashSubs.add(f);
    return () => { flashSubs.delete(f); };
  }, [index]);
  const onDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const r = ref.current!.getBoundingClientRect();
    // Velocity from strike position: centre of the pad is loudest.
    const dx = (e.clientX - r.left) / r.width - 0.5;
    const dy = (e.clientY - r.top) / r.height - 0.5;
    const dist = Math.min(1, Math.sqrt(dx * dx + dy * dy) * 1.6);
    const vel = e.pressure > 0 && e.pressure !== 0.5 ? e.pressure : 1 - dist * 0.55;
    padHit(trackId, index, vel);
    haptic('pad');
    const el = ref.current!;
    el.classList.add('hit');
    onSelect();
  };
  const onUp = () => ref.current?.classList.remove('hit');
  return (
    <button ref={ref} className={'pad' + (selected ? ' sel' : '') + (hasSteps ? ' has' : '')} onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={onUp}
      onContextMenu={(e) => e.preventDefault()}>
      <span className="glow" />
      <span className="num">{String(index + 1).padStart(2, '0')}</span>
      <span className="act" />
      <span className="name">{pad.name}</span>
    </button>
  );
}

function useStepPosition(track: Track | undefined, pattern: DrumPattern | undefined) {
  const [step, setStep] = useState(-1);
  useEffect(() => {
    if (!track || !pattern) return;
    let raf = 0;
    let last = -2;
    const loop = () => {
      let s = -1;
      if (isAudioReady() && engine.playing) {
        const tick = engine.displayTick();
        const clip = activeClip(track, tick);
        if (clip && tick >= clip.start && tick < clip.start + clip.length) {
          const pats = clip.chain.map((id) => S().project.patterns.find((x) => x.id === id)).filter(Boolean) as DrumPattern[];
          const cyc = pats.reduce((a, x) => a + x.length * TICKS_PER_16TH, 0);
          if (cyc > 0) {
            let rel = (tick - clip.start) % cyc;
            for (const p of pats) {
              const len = p.length * TICKS_PER_16TH;
              if (rel < len) {
                if (p.id === pattern.id) s = Math.floor(rel / TICKS_PER_16TH);
                break;
              }
              rel -= len;
            }
          }
        }
      }
      if (s !== last) {
        last = s;
        setStep(s);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [track, pattern]);
  return step;
}

function StepButton({ on, vel, cur, beat, onToggle, onVel, compact }: { on: boolean; vel: number; cur: boolean; beat: boolean; onToggle: () => void; onVel: (v: number) => void; compact?: boolean }) {
  const drag = useRef<{ y: number; v: number; moved: boolean } | null>(null);
  return (
    <button
      className={'step' + (on ? ' on' : '') + (on && vel < 0.55 ? ' soft' : '') + (cur ? ' cur' : '') + (beat ? ' beat' : '')}
      onPointerDown={(e) => {
        (e.target as Element).setPointerCapture(e.pointerId);
        drag.current = { y: e.clientY, v: vel, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || !on || compact) return;
        const dy = d.y - e.clientY;
        if (Math.abs(dy) > 6) d.moved = true;
        if (d.moved) onVel(Math.max(0.1, Math.min(1, d.v + dy / 80)));
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (d && !d.moved) {
          onToggle();
          haptic('step');
        }
      }}
    >
      {on && !compact && <span className="velbar" style={{ height: `${vel * 100}%` }} />}
    </button>
  );
}

function PadEditor({ track, padIdx, onClose }: { track: Track; padIdx: number; onClose: () => void }) {
  const pad = track.pads[padIdx];
  const [browse, setBrowse] = useState(false);
  const [kitView, setKitView] = useState(pad.sound.split('.')[0]);
  const set = (fn: (p: PadSettings) => void, key: string) => mutate((d) => {
    const t = d.tracks.find((x) => x.id === track.id)!;
    fn(t.pads[padIdx]);
  }, { coalesce: `pad:${padIdx}:${key}` });
  const preview = () => padHit(track.id, padIdx, 0.9);
  const pct = (v: number) => Math.round(v * 100) + '%';
  if (browse) {
    const sounds = DRUM_SOUNDS.filter((s) => s.id.startsWith(kitView + '.'));
    return (
      <div className="pad-editor">
        <div className="pe-head">
          <span className="silk bright">Assign sound to pad {padIdx + 1}</span>
          <div className="seg wrap" style={{ marginLeft: 8 }}>
            {DRUM_KITS.map((k) => <button key={k.id} className={kitView === k.id ? 'on' : ''} onClick={() => setKitView(k.id)}>{k.short}</button>)}
          </div>
          <HwButton size="sm" onClick={() => setBrowse(false)} style={{ marginLeft: 'auto' }}>Done</HwButton>
        </div>
        <div className="sound-grid">
          {sounds.map((s) => (
            <button key={s.id} className={'pitem' + (pad.sound === s.id ? ' on' : '')} onClick={async () => {
              await renderDrum(s.id);
              mutate((d) => {
                const p = d.tracks.find((x) => x.id === track.id)!.pads[padIdx];
                p.sound = s.id;
                p.name = s.name;
                p.chokeGroup = /hat|hiss/i.test(s.name) ? 1 : 0;
              });
              setTimeout(preview, 20);
            }}>
              <span className="pname">{s.name}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="pad-editor">
      <div className="pe-head">
        <span className="pe-name">PAD {padIdx + 1} · {pad.name}</span>
        <span className="silk">{DRUM_SOUND_BY_ID[pad.sound] ? KIT_BY_ID[pad.sound.split('.')[0]]?.name : ''}</span>
        <HwButton size="sm" onClick={preview}>▶ Preview</HwButton>
        <HwButton size="sm" onClick={() => setBrowse(true)}>Sound…</HwButton>
        <HwButton size="sm" onClick={onClose} style={{ marginLeft: 'auto' }}>Steps</HwButton>
      </div>
      <div className="pe-knobs">
        <Knob label="Level" value={pad.volume} max={1.5} defaultValue={0.9} format={pct} onChange={(v) => set((p) => { p.volume = v; }, 'vol')} />
        <Knob label="Pitch" value={pad.pitch} min={-24} max={24} bipolar steps={48} defaultValue={0} format={(v) => (v > 0 ? '+' : '') + Math.round(v) + ' st'} onChange={(v) => set((p) => { p.pitch = Math.round(v); }, 'pitch')} />
        <Knob label="Pan" value={pad.pan} min={-1} max={1} bipolar defaultValue={0} format={(v) => (Math.abs(v) < 0.02 ? 'C' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`)} onChange={(v) => set((p) => { p.pan = v; }, 'pan')} />
        <Knob label="Decay" value={pad.decay} min={0.02} defaultValue={1} format={pct} onChange={(v) => set((p) => { p.decay = v; }, 'decay')} />
        <Knob label="Start" value={pad.start} max={0.9} defaultValue={0} format={pct} onChange={(v) => set((p) => { p.start = Math.min(v, p.end - 0.05); }, 'start')} />
        <Knob label="End" value={pad.end} min={0.05} defaultValue={1} format={pct} onChange={(v) => set((p) => { p.end = Math.max(v, p.start + 0.05); }, 'end')} />
        <Knob label="Reverb" value={pad.reverb} defaultValue={0} format={pct} onChange={(v) => set((p) => { p.reverb = v; }, 'rev')} />
        <Knob label="Delay" value={pad.delay} defaultValue={0} format={pct} onChange={(v) => set((p) => { p.delay = v; }, 'del')} />
        <Knob label="Vel Sens" value={pad.velSens} defaultValue={0.6} format={pct} onChange={(v) => set((p) => { p.velSens = v; }, 'vs')} />
        <Knob label="Choke" value={pad.chokeGroup} min={0} max={4} steps={4} defaultValue={0} format={(v) => (v < 0.5 ? 'OFF' : 'GRP ' + Math.round(v))} onChange={(v) => set((p) => { p.chokeGroup = Math.round(v); }, 'choke')} />
      </div>
    </div>
  );
}

function TemplatesSheet({ onClose, onPick }: { onClose: () => void; onPick: (id: string, applyKit: boolean) => void }) {
  const [kit, setKit] = useState(true);
  return (
    <Sheet title="Drum Pattern Templates" onClose={onClose} actions={<HwButton size="sm" led on={kit} onClick={() => setKit(!kit)}>Load kit + tempo</HwButton>}>
      <div className="plist">
        {DRUM_TEMPLATES.map((t) => (
          <div key={t.id} className="pitem" onClick={() => onPick(t.id, kit)}>
            <span className="pname">{t.name}</span>
            <span className="ptype">{t.genre} · {t.bpm}</span>
          </div>
        ))}
      </div>
      <p className="hint">Templates fill the selected pattern slot. Every step stays editable.</p>
    </Sheet>
  );
}

function ChainSheet({ track, onClose }: { track: Track; onClose: () => void }) {
  const patterns = useStudio((s) => s.project.patterns);
  const clip = activeClip(track, isAudioReady() ? engine.displayTick() : 0);
  if (!clip) return <Sheet title="Pattern Chain" onClose={onClose}><p className="hint">No drum clip yet. Add one in the Arranger.</p></Sheet>;
  const setChain = (chain: string[]) => mutate((d) => {
    const c = d.tracks.find((t) => t.id === track.id)?.clips.find((x) => x.id === clip.id) as DrumClip | undefined;
    if (!c) return;
    c.chain = chain;
    const cyc = chain.reduce((a, id) => a + (d.patterns.find((p) => p.id === id)?.length ?? 16) * TICKS_PER_16TH, 0);
    // grow the clip so the whole chain plays at least once
    if (cyc > c.length) c.length = Math.ceil(cyc / BAR) * BAR;
  });
  const name = (id: string) => patterns.find((p) => p.id === id)?.name ?? '?';
  return (
    <Sheet title="Pattern Chain" onClose={onClose}>
      <div className="chain-row">
        {clip.chain.map((id, i) => (
          <button key={i} className="chain-slot" onClick={() => setChain(clip.chain.filter((_, j) => j !== i))} title="Tap to remove">{name(id)}</button>
        ))}
        {clip.chain.length === 0 && <span className="hint">Empty</span>}
      </div>
      <div className="seg wrap" style={{ marginTop: 10 }}>
        {patterns.map((p) => <button key={p.id} onClick={() => { haptic('button'); setChain([...clip.chain, p.id]); }}>+ {p.name}</button>)}
      </div>
      <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
        <HwButton size="sm" onClick={() => setChain(clip.chain.slice(0, 1))}>Reset to first</HwButton>
      </div>
      <p className="hint">The chain plays in order and repeats for the length of the drum clip under the playhead. Tap a slot to remove it. Longer arrangements live in the Arranger.</p>
    </Sheet>
  );
}

export function DrumsWorkspace() {
  const track = useDrumTrack();
  const project = useStudio((s) => s.project);
  const ui = useStudio((s) => s.ui);
  const [view, setView] = useState<'step' | 'grid' | 'pad'>('step');
  const [newVel, setNewVel] = useState(0.8);
  const [page, setPage] = useState(0);
  const [follow, setFollow] = useState(true);
  const [showTpl, setShowTpl] = useState(false);
  const [showChain, setShowChain] = useState(false);
  const [showKits, setShowKits] = useState(false);
  const pattern = project.patterns.find((p) => p.id === ui.editPatternId) ?? project.patterns[0];
  const curStep = useStepPosition(track, pattern);

  useEffect(() => {
    if (track && ui.selectedTrackId !== track.id) setUi({ selectedTrackId: track.id, drumTrackId: track.id });
  }, [track, ui.selectedTrackId]);

  useEffect(() => {
    if (!isAudioReady()) return;
    return engine.onEvent((e, time) => {
      if (e.kind !== 'drum' || e.trackId !== track?.id) return;
      const ms = Math.max(0, (time - engine.ctx.currentTime) * 1000);
      setTimeout(() => flashPad(e.pad), ms);
    });
  }, [track?.id]);

  useEffect(() => {
    if (follow && curStep >= 0 && pattern && pattern.length > 16) {
      const pg = Math.floor(curStep / 16);
      if (pg !== page) setPage(pg);
    }
  }, [curStep, follow, page, pattern]);

  const stepsUsed = useMemo(() => {
    const s = new Set<number>();
    pattern?.rows.forEach((r, i) => r.some((x) => x.on) && s.add(i));
    return s;
  }, [pattern]);

  if (!track) {
    return (
      <div className="panel center-msg">
        <p>No drum track in this project.</p>
        <HwButton variant="cream" onClick={() => addTrack('drum')}>Add drum machine track</HwButton>
      </div>
    );
  }

  const padIdx = ui.selectedPad;
  const setStep = (row: number, step: number, fn: (s: { on: boolean; vel: number }) => void, coalesce?: string) => mutate((d) => {
    const p = d.patterns.find((x) => x.id === pattern.id);
    if (p) fn(p.rows[row][step]);
  }, coalesce ? { coalesce } : undefined);

  const selectPattern = (id: string) => {
    haptic('button');
    setUi({ editPatternId: id });
    // Live pattern switching: retarget a single-pattern clip under the playhead.
    const tick = isAudioReady() ? engine.displayTick() : 0;
    const clip = activeClip(track, tick);
    if (clip && clip.chain.length <= 1 && clip.chain[0] !== id) {
      mutate((d) => {
        const c = d.tracks.find((t) => t.id === track.id)?.clips.find((x) => x.id === clip.id) as DrumClip | undefined;
        if (c) c.chain = [id];
      }, { history: false });
    }
  };

  const setLength = (len: number) => mutate((d) => {
    const p = d.patterns.find((x) => x.id === pattern.id)!;
    if (len > p.length) {
      // extend by repeating existing steps (more musical than blank)
      p.rows = p.rows.map((r) => Array.from({ length: len }, (_, i) => ({ ...r[i % p.length] })));
    } else p.rows = p.rows.map((r) => r.slice(0, len));
    p.length = len;
    if (len <= 16) setPage(0);
  });

  const copyPattern = () => {
    const target = project.patterns.find((p) => p.id !== pattern.id && p.rows.every((r) => r.every((s) => !s.on)));
    if (!target) return toast('No empty pattern slot: clear one first');
    mutate((d) => {
      const t = d.patterns.find((p) => p.id === target.id)!;
      const src = d.patterns.find((p) => p.id === pattern.id)!;
      t.length = src.length;
      t.rows = src.rows.map((r) => r.map((s) => ({ ...s })));
    });
    setUi({ editPatternId: target.id });
    toast(`Copied ${pattern.name} → ${target.name}`);
  };
  const clearPattern = () => {
    mutate((d) => {
      const p = d.patterns.find((x) => x.id === pattern.id)!;
      p.rows = emptySteps(p.length);
    });
    toast(`Cleared pattern ${pattern.name}`);
  };
  const clearRow = () => mutate((d) => {
    const p = d.patterns.find((x) => x.id === pattern.id)!;
    p.rows[padIdx] = p.rows[padIdx].map(() => ({ on: false, vel: 0.8 }));
  });
  const applyTemplate = (id: string, withKit: boolean) => {
    const tpl = DRUM_TEMPLATES.find((t) => t.id === id)!;
    const np = patternFromTemplate(tpl, pattern.name);
    mutate((d) => {
      const p = d.patterns.find((x) => x.id === pattern.id)!;
      p.rows = np.rows;
      p.length = 16;
      if (withKit) {
        d.bpm = tpl.bpm;
        d.swing = tpl.swing;
        const t = d.tracks.find((x) => x.id === track.id)!;
        t.kitId = tpl.kit;
        t.pads = padsForKit(tpl.kit);
      }
    });
    setShowTpl(false);
    toast(`Loaded ${tpl.name}`);
  };
  const setKit = (kitId: string) => {
    mutate((d) => {
      const t = d.tracks.find((x) => x.id === track.id)!;
      t.kitId = kitId;
      t.pads = padsForKit(kitId);
    });
    setShowKits(false);
    haptic('confirm');
    toast(`Kit: ${KIT_BY_ID[kitId].name}`);
  };

  const len = pattern.length;
  const pages = Math.ceil(len / 16);
  const visibleSteps = Array.from({ length: 16 }, (_, i) => page * 16 + i).filter((i) => i < len);

  // pad grid: bottom-left = pad 1, like classic samplers
  const padOrder = [12, 13, 14, 15, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3];

  return (
    <div className="drums-ws">
      <div className="pads-area panel">
        <div className="pads-grid">
          {padOrder.map((i) => (
            <Pad key={i} index={i} pad={track.pads[i]} trackId={track.id} selected={padIdx === i} hasSteps={stepsUsed.has(i)}
              onSelect={() => { if (padIdx !== i) setUi({ selectedPad: i }); }} />
          ))}
        </div>
      </div>
      <div className="seq-area">
        <div className="seq-top panel">
          <button className="kit-display" onClick={() => setShowKits(true)}>
            <span className="t">KIT</span>
            <span className="p">{KIT_BY_ID[track.kitId]?.name ?? 'Custom'}</span>
          </button>
          <div className="pat-slots">
            {project.patterns.slice(0, 8).map((p, i) => {
              const used = p.rows.some((r) => r.some((s) => s.on));
              return (
                <button key={p.id} className={'pat-slot' + (p.id === pattern.id ? ' on' : '') + (used ? ' used' : '')} onClick={() => selectPattern(p.id)}>
                  {PATTERN_NAMES[i] ?? p.name}
                </button>
              );
            })}
          </div>
          <Seg options={[16, 32] as const} value={len as 16} onChange={setLength} />
          <Knob size={34} label="Swing" value={project.swing} max={0.75} defaultValue={0} format={(v) => Math.round(v * 100) + '%'}
            onChange={(v) => mutate((d) => { d.swing = v; }, { coalesce: 'swing' })} />
        </div>
        <div className="seq-tools">
          <Seg options={['step', 'grid', 'pad'] as const} value={view} onChange={setView} labels={{ step: 'STEP', grid: 'GRID', pad: 'PAD EDIT' }} />
          {view !== 'pad' && <Seg options={[0.45, 0.8, 1] as const} value={newVel as 0.8} onChange={setNewVel} labels={{ 0.45: 'SOFT', 0.8: 'MED', 1: 'ACCENT' }} />}
          {pages > 1 && view !== 'pad' && (
            <div className="seg">
              {Array.from({ length: pages }, (_, i) => (
                <button key={i} className={page === i ? 'on' : ''} onClick={() => { setFollow(false); setPage(i); }}>{i * 16 + 1}–{i * 16 + 16}</button>
              ))}
              <button className={follow ? 'on' : ''} onClick={() => setFollow(!follow)}>FOLLOW</button>
            </div>
          )}
          <span style={{ flex: 1 }} />
          <HwButton size="sm" onClick={() => setShowTpl(true)}>Templates</HwButton>
          <HwButton size="sm" onClick={copyPattern} title="Duplicate to next empty slot">Copy</HwButton>
          <HwButton size="sm" onClick={() => setShowChain(true)}>Chain</HwButton>
          <HwButton size="sm" onClick={view === 'step' ? clearRow : clearPattern} title={view === 'step' ? 'Clear this pad row' : 'Clear whole pattern'}>
            {view === 'step' ? 'Clr Row' : 'Clear'}
          </HwButton>
        </div>
        <div className="seq-body panel inset">
          {view === 'step' && (
            <div className="step-view">
              <div className="step-label"><span className="silk bright">{String(padIdx + 1).padStart(2, '0')} {track.pads[padIdx].name}</span>
                <span className="silk">Tap = on/off · drag up/down = velocity</span></div>
              <div className="step-row big" style={{ gridTemplateColumns: `repeat(16, 1fr)` }}>
                {visibleSteps.map((i) => {
                  const st = pattern.rows[padIdx][i];
                  return (
                    <StepButton key={i} on={st.on} vel={st.vel} cur={curStep === i} beat={i % 4 === 0}
                      onToggle={() => setStep(padIdx, i, (s) => { s.on = !s.on; s.vel = newVel; })}
                      onVel={(v) => setStep(padIdx, i, (s) => { s.vel = v; }, `vel:${i}`)} />
                  );
                })}
              </div>
              <div className="step-nums" style={{ gridTemplateColumns: `repeat(16, 1fr)` }}>
                {visibleSteps.map((i) => <span key={i} className={curStep === i ? 'cur' : ''}>{i + 1}</span>)}
              </div>
            </div>
          )}
          {view === 'grid' && (
            <div className="grid-view scroll-y">
              {track.pads.map((p, r) => (
                <div key={r} className={'grid-row' + (r === padIdx ? ' sel' : '')}>
                  <button className="row-name" onClick={() => { setUi({ selectedPad: r }); padHit(track.id, r, 0.85); }}>{p.name}</button>
                  <div className="step-row" style={{ gridTemplateColumns: `repeat(16, 1fr)` }}>
                    {visibleSteps.map((i) => {
                      const st = pattern.rows[r][i];
                      return <StepButton key={i} compact on={st.on} vel={st.vel} cur={curStep === i} beat={i % 4 === 0}
                        onToggle={() => setStep(r, i, (s) => { s.on = !s.on; s.vel = newVel; })} onVel={() => undefined} />;
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
          {view === 'pad' && <PadEditor track={track} padIdx={padIdx} onClose={() => setView('step')} />}
        </div>
      </div>
      {showTpl && <TemplatesSheet onClose={() => setShowTpl(false)} onPick={applyTemplate} />}
      {showChain && <ChainSheet track={track} onClose={() => setShowChain(false)} />}
      {showKits && (
        <Sheet title="Drum Kits" onClose={() => setShowKits(false)}>
          <div className="plist">
            {DRUM_KITS.map((k) => (
              <div key={k.id} className={'pitem' + (track.kitId === k.id ? ' on' : '')} onClick={() => setKit(k.id)}>
                <span className="pname">{k.name}</span><span className="ptype">{k.short}</span>
              </div>
            ))}
          </div>
          <p className="hint">Changing kit reassigns all 16 pads and keeps your patterns. Individual pads can take any sound via PAD EDIT → Sound.</p>
        </Sheet>
      )}
    </div>
  );
}

