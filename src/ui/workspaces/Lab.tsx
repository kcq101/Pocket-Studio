import { useEffect, useRef, useState } from 'react';
import { useStudio, setUi } from '../../state/store';
import type { Envelope, OscSettings, InstrumentPreset, WaveType } from '../../state/types';
import { HwButton, Knob, Seg, Sheet } from '../controls';
import { WaveIcon } from '../icons';
import { Manual } from '../Keyboard';
import { InstrumentBrowser } from '../InstrumentBrowser';
import { editTrackPreset, isEdited, revertTrackPreset, saveAsUserPreset } from '../../state/presetOps';
import { engine, resolvePreset } from '../../engine/engine';
import { isAudioReady } from '../../studio';
import { CATEGORIES } from '../../engine/presets';
import { haptic } from '../haptics';
import { updateTrack } from '../../state/trackOps';

const ms = (v: number) => (v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`);
const pct = (v: number) => `${Math.round(v * 100)}%`;
const hz = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`);

function EnvGraph({ env, color = '#ffb347' }: { env: Envelope; color?: string }) {
  const W = 150, H = 54;
  const total = env.a + env.d + 0.5 + env.r;
  const sx = (t: number) => 4 + (t / total) * (W - 8);
  const y = (v: number) => H - 4 - v * (H - 10);
  const pts = [
    [sx(0), y(0)], [sx(env.a), y(1)], [sx(env.a + env.d), y(env.s)], [sx(env.a + env.d + 0.5), y(env.s)], [sx(total), y(0)],
  ];
  return (
    <svg className="env-graph" width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
      <path d={`M ${pts.map((p) => p.join(' ')).join(' L ')}`} fill="none" stroke={color} strokeWidth={2} style={{ filter: `drop-shadow(0 0 3px ${color})` }} />
      <path d={`M ${pts.map((p) => p.join(' ')).join(' L ')} Z`} fill={color} opacity={0.12} />
    </svg>
  );
}

function Scope({ trackId }: { trackId: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const W = 150, H = 44;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = W * dpr;
    c.height = H * dpr;
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    const buf = new Float32Array(256);
    let raf = 0;
    const draw = () => {
      g.clearRect(0, 0, W, H);
      g.strokeStyle = 'rgba(255,179,71,.15)';
      g.beginPath();
      g.moveTo(0, H / 2);
      g.lineTo(W, H / 2);
      g.stroke();
      const strip = isAudioReady() ? engine.graph.strips.get(trackId) : undefined;
      if (strip) {
        strip.meterL.getFloatTimeDomainData(buf);
        // trigger on rising zero crossing for a stable display
        let start = 0;
        for (let i = 1; i < 128; i++) if (buf[i - 1] < 0 && buf[i] >= 0) { start = i; break; }
        g.strokeStyle = '#ffb347';
        g.shadowColor = '#ffb347';
        g.shadowBlur = 4;
        g.lineWidth = 1.4;
        g.beginPath();
        for (let i = 0; i < 128; i++) {
          const v = buf[start + i] ?? 0;
          const x = (i / 127) * W;
          const yv = H / 2 - Math.max(-1, Math.min(1, v * 2.2)) * (H / 2 - 2);
          if (i) g.lineTo(x, yv); else g.moveTo(x, yv);
        }
        g.stroke();
        g.shadowBlur = 0;
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [trackId]);
  return <canvas ref={ref} className="scope" style={{ width: 150, height: 44 }} />;
}

const WAVES: WaveType[] = ['sine', 'triangle', 'sawtooth', 'square', 'pulse', 'noise'];

function OscPanel({ name, o, onChange }: { name: string; o: OscSettings; onChange: (fn: (o: OscSettings) => void, key: string) => void }) {
  return (
    <div className={'lab-sec' + (o.on ? '' : ' off')}>
      <div className="lab-sec-head">
        <HwButton size="xs" led on={o.on} onClick={() => onChange((x) => { x.on = !x.on; if (x.on && x.level < 0.05) x.level = 0.6; }, 'on')}>{name}</HwButton>
        <div className="wave-sel">
          {WAVES.map((w) => (
            <button key={w} className={o.wave === w ? 'on' : ''} onClick={() => { haptic('button'); onChange((x) => { x.wave = w; }, 'wave'); }} title={w}><WaveIcon type={w} /></button>
          ))}
        </div>
      </div>
      <div className="lab-knobs">
        <Knob size={40} label="Octave" value={o.octave} min={-2} max={2} steps={4} bipolar defaultValue={0} format={(v) => (v > 0 ? '+' : '') + Math.round(v)} onChange={(v) => onChange((x) => { x.octave = Math.round(v); }, 'oct')} />
        <Knob size={40} label="Semi" value={o.semi} min={-12} max={12} steps={24} bipolar defaultValue={0} format={(v) => (v > 0 ? '+' : '') + Math.round(v)} onChange={(v) => onChange((x) => { x.semi = Math.round(v); }, 'semi')} />
        <Knob size={40} label="Fine" value={o.detune} min={-50} max={50} bipolar defaultValue={0} format={(v) => `${Math.round(v)} ct`} onChange={(v) => onChange((x) => { x.detune = v; }, 'det')} />
        <Knob size={40} label="Level" value={o.level} defaultValue={0.7} format={pct} onChange={(v) => onChange((x) => { x.level = v; }, 'lvl')} />
        <Knob size={40} label="Unison" value={o.unison} min={1} max={5} steps={4} defaultValue={1} format={(v) => `${Math.round(v)} v`} onChange={(v) => onChange((x) => { x.unison = Math.round(v); }, 'uni')} />
        <Knob size={40} label="Spread" value={o.spread} min={0} max={50} defaultValue={12} format={(v) => `${Math.round(v)} ct`} onChange={(v) => onChange((x) => { x.spread = v; }, 'spr')} />
      </div>
    </div>
  );
}

function AdsrKnobs({ env, onChange, prefix }: { env: Envelope; onChange: (fn: (e: Envelope) => void, key: string) => void; prefix: string }) {
  return (
    <>
      <Knob size={40} label="Attack" value={env.a} min={0.001} max={6} log format={ms} onChange={(v) => onChange((e) => { e.a = v; }, prefix + 'a')} />
      <Knob size={40} label="Decay" value={env.d} min={0.01} max={8} log format={ms} onChange={(v) => onChange((e) => { e.d = v; }, prefix + 'd')} />
      <Knob size={40} label="Sustain" value={env.s} format={pct} onChange={(v) => onChange((e) => { e.s = v; }, prefix + 's')} />
      <Knob size={40} label="Release" value={env.r} min={0.01} max={8} log format={ms} onChange={(v) => onChange((e) => { e.r = v; }, prefix + 'r')} />
    </>
  );
}

function SaveSheet({ trackId, preset, onClose }: { trackId: string; preset: InstrumentPreset; onClose: () => void }) {
  const [name, setName] = useState(preset.name.replace(/\s*\*$/, '') + ' (mine)');
  const [cat, setCat] = useState(preset.category);
  return (
    <Sheet title="Save as custom preset" onClose={onClose}>
      <div className="form-grid">
        <label className="silk">Name</label>
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        <label className="silk">Category</label>
        <Seg options={CATEGORIES} value={cat as (typeof CATEGORIES)[number]} onChange={setCat} />
      </div>
      <div style={{ marginTop: 12 }}>
        <HwButton variant="cream" onClick={async () => { await saveAsUserPreset(trackId, name.trim() || 'My Sound', cat); haptic('confirm'); onClose(); }}>Save preset</HwButton>
      </div>
      <p className="hint">Custom presets are stored on this device and appear under “User” in the instrument library for every project.</p>
    </Sheet>
  );
}

export function LabWorkspace() {
  const project = useStudio((s) => s.project);
  const userPresets = useStudio((s) => s.userPresets);
  const ui = useStudio((s) => s.ui);
  const [browse, setBrowse] = useState(false);
  const [save, setSave] = useState(false);
  const instTracks = project.tracks.filter((t) => t.kind === 'instrument');
  const track = project.tracks.find((t) => t.id === ui.selectedTrackId && t.kind === 'instrument') ?? instTracks[0];
  const wrapRef = useRef<HTMLDivElement>(null);
  const [kbW, setKbW] = useState(600);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setKbW(e.contentRect.width));
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (track && ui.selectedTrackId !== track.id) setUi({ selectedTrackId: track.id });
  }, [track, ui.selectedTrackId]);

  if (!track) return <div className="panel center-msg"><p>Add an instrument track in the Arranger to design sounds.</p></div>;
  const preset = resolvePreset(track.instrumentId, project, userPresets);
  const s = preset.synth;
  const edited = isEdited(track.id);
  const isSample = preset.engine === 'sample';
  const tab = ui.labTab;
  const ed = (fn: (p: InstrumentPreset) => void, key: string) => editTrackPreset(track.id, (p) => fn(p as InstrumentPreset), 'lab:' + key);
  const cycle = (d: number) => {
    const i = instTracks.findIndex((t) => t.id === track.id);
    setUi({ selectedTrackId: instTracks[(i + d + instTracks.length) % instTracks.length].id });
  };

  return (
    <div className="lab-ws">
      <div className="lab-top panel">
        <HwButton size="sm" onClick={() => cycle(-1)}>‹</HwButton>
        <button className="inst-display" onClick={() => setBrowse(true)}>
          <span className="trk-dot" style={{ background: track.color }} />
          <span className="inst-text"><span className="t">{track.name} · {isSample ? 'SAMPLE ENGINE' : s.fm.on ? 'FM + SUBTRACTIVE' : 'ANALOG SUBTRACTIVE'}</span><span className="p">{preset.name}{edited ? ' *' : ''}</span></span>
          <span className="caret">▾</span>
        </button>
        <HwButton size="sm" onClick={() => cycle(1)}>›</HwButton>
        <Scope trackId={track.id} />
        <Seg options={(isSample ? ['sample', 'filter', 'mod', 'fx'] : ['osc', 'filter', 'env', 'mod', 'fx']) as readonly string[]} value={tab === 'osc' && isSample ? 'sample' : tab}
          onChange={(v) => setUi({ labTab: (v === 'sample' ? 'osc' : v) as typeof tab })}
          labels={{ osc: 'OSC', sample: 'SAMPLE', filter: 'FILTER', env: 'AMP', mod: 'LFO', fx: 'FX' }} />
        <span style={{ flex: 1 }} />
        <HwButton size="sm" disabled={!edited} onClick={() => revertTrackPreset(track.id)} title="Discard edits">Revert</HwButton>
        <HwButton size="sm" variant="cream" onClick={() => setSave(true)}>Save As</HwButton>
      </div>
      <div className="lab-body panel inset">
        {!isSample && tab === 'osc' && (
          <div className="lab-row">
            <OscPanel name="OSC 1" o={s.osc1} onChange={(fn, k) => ed((p) => fn(p.synth.osc1), 'o1' + k)} />
            <OscPanel name="OSC 2" o={s.osc2} onChange={(fn, k) => ed((p) => fn(p.synth.osc2), 'o2' + k)} />
            <div className="lab-sec">
              <div className="lab-sec-head">
                <HwButton size="xs" led on={s.fm.on} onClick={() => ed((p) => { p.synth.fm.on = !p.synth.fm.on; if (p.synth.fm.on && p.synth.fm.index < 0.1) p.synth.fm.index = 1.5; }, 'fmon')}>FM</HwButton>
                <span className="silk">+ SUB · NOISE</span>
              </div>
              <div className="lab-knobs">
                <Knob size={40} label="Ratio" value={s.fm.ratio} min={0.5} max={16} log format={(v) => v.toFixed(2)} onChange={(v) => ed((p) => { p.synth.fm.ratio = v; }, 'fmr')} />
                <Knob size={40} label="Index" value={s.fm.index} max={10} format={(v) => v.toFixed(1)} onChange={(v) => ed((p) => { p.synth.fm.index = v; }, 'fmi')} />
                <Knob size={40} label="FM Decay" value={s.fm.decay} min={0.02} max={8} log format={ms} onChange={(v) => ed((p) => { p.synth.fm.decay = v; }, 'fmd')} />
                <Knob size={40} label="Sub" value={s.sub} format={pct} defaultValue={0} onChange={(v) => ed((p) => { p.synth.sub = v; }, 'sub')} />
                <Knob size={40} label="Noise" value={s.noise} format={pct} defaultValue={0} onChange={(v) => ed((p) => { p.synth.noise = v; }, 'noise')} />
              </div>
            </div>
          </div>
        )}
        {isSample && tab === 'osc' && preset.sample && (
          <div className="lab-row">
            <div className="lab-sec wide">
              <div className="lab-sec-head"><span className="silk bright">Multisample · Salamander Grand (CC-BY)</span></div>
              <div className="lab-knobs">
                <Knob size={44} label="Tone" value={preset.sample.tone} min={300} max={18000} log format={hz} onChange={(v) => ed((p) => { p.sample!.tone = v; }, 'stone')} />
                <Knob size={44} label="Attack" value={preset.sample.attack} min={0.001} max={1} log format={ms} onChange={(v) => ed((p) => { p.sample!.attack = v; }, 'satt')} />
                <Knob size={44} label="Release" value={preset.sample.release} min={0.05} max={5} log format={ms} onChange={(v) => ed((p) => { p.sample!.release = v; }, 'srel')} />
                <Knob size={44} label="Detune" value={preset.sample.detune} max={30} format={(v) => `±${Math.round(v)} ct`} onChange={(v) => ed((p) => { p.sample!.detune = v; }, 'sdet')} />
                <Knob size={44} label="Hammer" value={preset.sample.hammer} format={pct} onChange={(v) => ed((p) => { p.sample!.hammer = v; }, 'sham')} />
                <Knob size={44} label="Dynamics" value={preset.sample.velSens} format={pct} onChange={(v) => ed((p) => { p.sample!.velSens = v; }, 'svs')} />
                <Knob size={44} label="Volume" value={preset.sample.volume} max={1.6} format={pct} onChange={(v) => ed((p) => { p.sample!.volume = v; }, 'svol')} />
              </div>
            </div>
          </div>
        )}
        {tab === 'filter' && (
          <div className="lab-row">
            <div className="lab-sec wide">
              <div className="lab-sec-head">
                <span className="silk bright">Filter</span>
                {!isSample && <Seg options={['lowpass', 'highpass', 'bandpass'] as const} value={s.filter.type} labels={{ lowpass: 'LP', highpass: 'HP', bandpass: 'BP' }} onChange={(v) => ed((p) => { p.synth.filter.type = v; }, 'ftype')} />}
              </div>
              {isSample ? (
                <p className="hint">The sample engine uses its velocity-tracking TONE filter (see SAMPLE). The LFO can still sweep it.</p>
              ) : (
                <div className="lab-knobs">
                  <Knob size={44} label="Cutoff" value={s.filter.cutoff} min={40} max={18000} log format={hz} onChange={(v) => ed((p) => { p.synth.filter.cutoff = v; }, 'fcut')} />
                  <Knob size={44} label="Resonance" value={s.filter.res} min={0.1} max={20} log format={(v) => v.toFixed(1)} onChange={(v) => ed((p) => { p.synth.filter.res = v; }, 'fres')} />
                  <Knob size={44} label="Env Amt" value={s.filter.envAmt} format={pct} onChange={(v) => ed((p) => { p.synth.filter.envAmt = v; }, 'fenv')} />
                  <Knob size={44} label="Key Track" value={s.filter.keyTrack} format={pct} onChange={(v) => ed((p) => { p.synth.filter.keyTrack = v; }, 'fkt')} />
                  <Knob size={44} label="Drive" value={s.filter.drive} format={pct} defaultValue={0} onChange={(v) => ed((p) => { p.synth.filter.drive = v; }, 'fdrv')} />
                </div>
              )}
            </div>
            {!isSample && (
              <div className="lab-sec">
                <div className="lab-sec-head"><span className="silk bright">Filter envelope</span></div>
                <EnvGraph env={s.filterEnv} color="#9be15d" />
                <div className="lab-knobs"><AdsrKnobs env={s.filterEnv} prefix="fe" onChange={(fn, k) => ed((p) => fn(p.synth.filterEnv), k)} /></div>
              </div>
            )}
          </div>
        )}
        {tab === 'env' && !isSample && (
          <div className="lab-row">
            <div className="lab-sec">
              <div className="lab-sec-head"><span className="silk bright">Amp envelope</span></div>
              <EnvGraph env={s.ampEnv} />
              <div className="lab-knobs"><AdsrKnobs env={s.ampEnv} prefix="ae" onChange={(fn, k) => ed((p) => fn(p.synth.ampEnv), k)} /></div>
            </div>
            <div className="lab-sec">
              <div className="lab-sec-head">
                <span className="silk bright">Voice</span>
                <HwButton size="xs" led on={s.mono} onClick={() => ed((p) => { p.synth.mono = !p.synth.mono; }, 'mono')}>Mono</HwButton>
              </div>
              <div className="lab-knobs">
                <Knob size={40} label="Glide" value={s.glide} max={0.6} format={ms} defaultValue={0} onChange={(v) => ed((p) => { p.synth.glide = v; }, 'glide')} />
                <Knob size={40} label="Vel Sens" value={s.velSens} format={pct} onChange={(v) => ed((p) => { p.synth.velSens = v; }, 'vsens')} />
                <Knob size={40} label="Bend" value={s.pitchBendRange} min={1} max={12} steps={11} format={(v) => `±${Math.round(v)} st`} onChange={(v) => ed((p) => { p.synth.pitchBendRange = Math.round(v); }, 'pbr')} />
                <Knob size={40} label="Volume" value={s.volume} max={1.2} format={pct} onChange={(v) => ed((p) => { p.synth.volume = v; }, 'vol')} />
              </div>
            </div>
          </div>
        )}
        {tab === 'mod' && (
          <div className="lab-row">
            <div className="lab-sec wide">
              <div className="lab-sec-head">
                <span className="silk bright">LFO</span>
                <Seg options={['sine', 'triangle', 'square', 'sawtooth'] as const} value={s.lfo.wave} labels={{ sine: 'SIN', triangle: 'TRI', square: 'SQR', sawtooth: 'SAW' }} onChange={(v) => ed((p) => { p.synth.lfo.wave = v; }, 'lfow')} />
                <Seg options={['off', 'pitch', 'filter', 'amp', 'pan'] as const} value={s.lfo.target} labels={{ off: 'OFF', pitch: 'PITCH', filter: 'FILTER', amp: 'AMP', pan: 'PAN' }} onChange={(v) => ed((p) => { p.synth.lfo.target = v; if (v !== 'off' && p.synth.lfo.depth < 0.05) p.synth.lfo.depth = 0.3; }, 'lfot')} />
              </div>
              <div className="lab-knobs">
                <Knob size={44} label="Rate" value={s.lfo.rate} min={0.05} max={20} log format={(v) => `${v.toFixed(2)} Hz`} onChange={(v) => ed((p) => { p.synth.lfo.rate = v; }, 'lfor')} />
                <Knob size={44} label="Depth" value={s.lfo.depth} format={pct} onChange={(v) => ed((p) => { p.synth.lfo.depth = v; }, 'lfod')} />
              </div>
              <p className="hint">The MOD wheel on the KEYS page adds vibrato on top of this LFO.</p>
            </div>
          </div>
        )}
        {tab === 'fx' && (
          <div className="lab-row">
            <div className="lab-sec">
              <div className="lab-sec-head"><span className="silk bright">Instrument FX</span></div>
              <div className="lab-knobs">
                <Knob size={44} label="Chorus" value={s.chorus} format={pct} defaultValue={0} onChange={(v) => ed((p) => { p.synth.chorus = v; }, 'chorus')} />
              </div>
            </div>
            <div className="lab-sec wide">
              <div className="lab-sec-head"><span className="silk bright">Track channel</span></div>
              <div className="lab-knobs">
                <Knob size={44} label="Reverb" value={track.sends.reverb} format={pct} defaultValue={0} onChange={(v) => updateTrack(track.id, (t) => { t.sends.reverb = v; }, 'lab:rev')} />
                <Knob size={44} label="Delay" value={track.sends.delay} format={pct} defaultValue={0} onChange={(v) => updateTrack(track.id, (t) => { t.sends.delay = v; }, 'lab:dly')} />
                <Knob size={44} label="Drive" value={track.fx.drive} format={pct} defaultValue={0} onChange={(v) => updateTrack(track.id, (t) => { t.fx.drive = v; }, 'lab:drv')} />
                <Knob size={44} label="Low" value={track.fx.eq.low} min={-15} max={15} bipolar defaultValue={0} format={(v) => v.toFixed(1) + ' dB'} onChange={(v) => updateTrack(track.id, (t) => { t.fx.eq.low = v; }, 'lab:lo')} />
                <Knob size={44} label="High" value={track.fx.eq.high} min={-15} max={15} bipolar defaultValue={0} format={(v) => v.toFixed(1) + ' dB'} onChange={(v) => updateTrack(track.id, (t) => { t.fx.eq.high = v; }, 'lab:hi')} />
              </div>
            </div>
          </div>
        )}
      </div>
      <div className="lab-kb" ref={wrapRef}>
        <Manual id="lab" low={48} whiteCount={Math.max(10, Math.min(22, Math.round(kbW / 44)))} height={62} whiteWidth={kbW / Math.max(10, Math.min(22, Math.round(kbW / 44)))} scrollPx={0} />
      </div>
      {browse && <InstrumentBrowser trackId={track.id} onClose={() => setBrowse(false)} />}
      {save && <SaveSheet trackId={track.id} preset={preset} onClose={() => setSave(false)} />}
    </div>
  );
}


