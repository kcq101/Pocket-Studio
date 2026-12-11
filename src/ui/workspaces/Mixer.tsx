import { useCallback, useState } from 'react';
import { useStudio, mutate, setUi } from '../../state/store';
import type { Track } from '../../state/types';
import { Fader, Knob, LedMeter, HwButton, Sheet, VuMeter, Seg } from '../controls';
import { engine, resolvePreset } from '../../engine/engine';
import { peakOf } from '../../engine/mixer';
import { isAudioReady } from '../../studio';
import { updateTrack } from '../../state/trackOps';

const pct = (v: number) => Math.round(v * 100) + '%';
const db = (v: number) => (v > 0 ? '+' : '') + v.toFixed(1) + ' dB';
const panFmt = (v: number) => (Math.abs(v) < 0.02 ? 'C' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`);
const volFmt = (v: number) => {
  if (v <= 0) return '−∞';
  const d = v >= 1 ? (v - 1) * 17.5 : 40 * Math.log10(v);
  return (d > 0 ? '+' : '') + d.toFixed(1) + ' dB';
};

function StripFx({ track, onClose }: { track: Track; onClose: () => void }) {
  const set = (fn: (t: Track) => void, key: string) => updateTrack(track.id, fn, `fx:${track.id}:${key}`);
  return (
    <Sheet title={`${track.name} · Channel FX`} onClose={onClose}>
      <div className="fx-sections">
        <div className="fx-sec">
          <span className="silk bright">3-Band EQ</span>
          <div className="fx-knobs">
            <Knob label="Low" value={track.fx.eq.low} min={-15} max={15} bipolar defaultValue={0} format={db} onChange={(v) => set((t) => { t.fx.eq.low = v; }, 'low')} />
            <Knob label="Mid" value={track.fx.eq.mid} min={-15} max={15} bipolar defaultValue={0} format={db} onChange={(v) => set((t) => { t.fx.eq.mid = v; }, 'mid')} />
            <Knob label="High" value={track.fx.eq.high} min={-15} max={15} bipolar defaultValue={0} format={db} onChange={(v) => set((t) => { t.fx.eq.high = v; }, 'high')} />
          </div>
        </div>
        <div className="fx-sec">
          <span className="silk bright">Filter · Dynamics</span>
          <div className="fx-knobs">
            <Knob label="LP ◂ Filter ▸ HP" value={track.fx.filter} min={-1} max={1} bipolar defaultValue={0}
              format={(v) => (Math.abs(v) < 0.02 ? 'OFF' : v < 0 ? `LP ${Math.round(20000 * Math.pow(2, v * 9))}Hz` : `HP ${Math.round(20 * Math.pow(2, v * 9))}Hz`)}
              onChange={(v) => set((t) => { t.fx.filter = v; }, 'filter')} />
            <Knob label="Comp" value={track.fx.comp} defaultValue={0} format={pct} onChange={(v) => set((t) => { t.fx.comp = v; }, 'comp')} />
            <Knob label="Drive" value={track.fx.drive} defaultValue={0} format={pct} onChange={(v) => set((t) => { t.fx.drive = v; }, 'drive')} />
          </div>
        </div>
        <div className="fx-sec">
          <span className="silk bright">Sends</span>
          <div className="fx-knobs">
            <Knob label="Reverb" value={track.sends.reverb} defaultValue={0} format={pct} onChange={(v) => set((t) => { t.sends.reverb = v; }, 'rev')} />
            <Knob label="Delay" value={track.sends.delay} defaultValue={0} format={pct} onChange={(v) => set((t) => { t.sends.delay = v; }, 'del')} />
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 6, marginTop: 12 }}>
        <HwButton size="sm" onClick={() => set((t) => { t.fx = { eq: { low: 0, mid: 0, high: 0 }, filter: 0, comp: 0, drive: 0 }; }, 'reset')}>Reset FX</HwButton>
      </div>
    </Sheet>
  );
}

function Strip({ track, selected }: { track: Track; selected: boolean }) {
  const project = useStudio((s) => s.project);
  const userPresets = useStudio((s) => s.userPresets);
  const [fx, setFx] = useState(false);
  const getL = useCallback(() => (isAudioReady() && engine.graph.strips.get(track.id) ? peakOf(engine.graph.strips.get(track.id)!.meterL) : 0), [track.id]);
  const getR = useCallback(() => (isAudioReady() && engine.graph.strips.get(track.id) ? peakOf(engine.graph.strips.get(track.id)!.meterR) : 0), [track.id]);
  const set = (fn: (t: Track) => void, key: string) => updateTrack(track.id, fn, `mix:${track.id}:${key}`);
  const sub = track.kind === 'instrument' ? resolvePreset(track.instrumentId, project, userPresets).name : track.kind === 'drum' ? 'Drum Machine' : 'Audio';
  const fxActive = track.fx.comp > 0.01 || track.fx.drive > 0.01 || Math.abs(track.fx.filter) > 0.02 || track.fx.eq.low !== 0 || track.fx.eq.mid !== 0 || track.fx.eq.high !== 0;
  const anySolo = project.tracks.some((t) => t.solo);
  const dimmed = track.mute || (anySolo && !track.solo);
  return (
    <div className={'strip' + (selected ? ' sel' : '') + (dimmed ? ' dim' : '')}>
      <button className="strip-name" onClick={() => setUi({ selectedTrackId: track.id })} style={{ borderTopColor: track.color }}>
        <span className="n">{track.name}</span>
        <span className="s">{sub}</span>
      </button>
      <Knob size={34} label="Pan" value={track.pan} min={-1} max={1} bipolar defaultValue={0} format={panFmt} onChange={(v) => set((t) => { t.pan = v; }, 'pan')} />
      <div className="sends">
        <Knob size={28} label="Rev" value={track.sends.reverb} defaultValue={0} format={pct} onChange={(v) => set((t) => { t.sends.reverb = v; }, 'rev')} color="#9be15d" />
        <Knob size={28} label="Dly" value={track.sends.delay} defaultValue={0} format={pct} onChange={(v) => set((t) => { t.sends.delay = v; }, 'dly')} color="#9be15d" />
      </div>
      <HwButton size="xs" led on={fxActive} onClick={() => setFx(true)}>FX</HwButton>
      <div className="fader-meter">
        <Fader value={track.volume} onChange={(v) => set((t) => { t.volume = v; }, 'vol')} height={0} width={34} />
        <div className="meters">
          <LedMeter get={getL} height={100} width={4} segments={14} />
          <LedMeter get={getR} height={100} width={4} segments={14} />
        </div>
      </div>
      <span className="vol-read">{volFmt(track.volume)}</span>
      <div className="ms">
        <HwButton size="xs" variant="red" on={track.mute} onClick={() => set((t) => { t.mute = !t.mute; }, 'mute')}>M</HwButton>
        <HwButton size="xs" variant="green" on={track.solo} onClick={() => set((t) => { t.solo = !t.solo; }, 'solo')}>S</HwButton>
      </div>
      {fx && <StripFx track={track} onClose={() => setFx(false)} />}
    </div>
  );
}

function MasterSection() {
  const m = useStudio((s) => s.project.master);
  const getL = useCallback(() => (isAudioReady() ? peakOf(engine.graph.meterL) : 0), []);
  const getR = useCallback(() => (isAudioReady() ? peakOf(engine.graph.meterR) : 0), []);
  const set = (fn: (d: typeof m) => void, key: string) => mutate((d) => fn(d.master), { coalesce: `master:${key}` });
  return (
    <div className="master">
      <div className="master-fx panel">
        <div className="mfx-group">
          <span className="silk bright">Reverb</span>
          <div className="mfx-knobs">
            <Knob size={34} label="Size" value={m.reverb.size} defaultValue={0.45} format={pct} onChange={(v) => set((d) => { d.reverb.size = Math.round(v * 20) / 20; }, 'rsize')} />
            <Knob size={34} label="Damp" value={m.reverb.damp} defaultValue={0.5} format={pct} onChange={(v) => set((d) => { d.reverb.damp = Math.round(v * 20) / 20; }, 'rdamp')} />
            <Knob size={34} label="Return" value={m.reverb.level} max={1.5} defaultValue={0.8} format={pct} onChange={(v) => set((d) => { d.reverb.level = v; }, 'rlvl')} />
          </div>
        </div>
        <div className="mfx-group">
          <span className="silk bright">Tape Delay</span>
          <div className="mfx-knobs">
            <Seg options={['1/16', '1/8', '1/8d', '1/4', '1/4d'] as const} value={m.delay.time} onChange={(v) => set((d) => { d.delay.time = v; }, 'dtime')} />
          </div>
          <div className="mfx-knobs">
            <Knob size={34} label="Feedback" value={m.delay.feedback} max={0.9} defaultValue={0.35} format={pct} onChange={(v) => set((d) => { d.delay.feedback = v; }, 'dfb')} />
            <Knob size={34} label="Tone" value={m.delay.tone} defaultValue={0.5} format={pct} onChange={(v) => set((d) => { d.delay.tone = v; }, 'dtone')} />
            <Knob size={34} label="Return" value={m.delay.level} max={1.5} defaultValue={0.6} format={pct} onChange={(v) => set((d) => { d.delay.level = v; }, 'dlvl')} />
          </div>
        </div>
        <div className="mfx-group">
          <span className="silk bright">Master Bus</span>
          <div className="mfx-knobs">
            <Knob size={34} label="Low" value={m.eq.low} min={-12} max={12} bipolar defaultValue={0} format={db} onChange={(v) => set((d) => { d.eq.low = v; }, 'low')} />
            <Knob size={34} label="Mid" value={m.eq.mid} min={-12} max={12} bipolar defaultValue={0} format={db} onChange={(v) => set((d) => { d.eq.mid = v; }, 'mid')} />
            <Knob size={34} label="High" value={m.eq.high} min={-12} max={12} bipolar defaultValue={0} format={db} onChange={(v) => set((d) => { d.eq.high = v; }, 'high')} />
            <Knob size={34} label="Glue" value={m.comp} defaultValue={0.3} format={pct} onChange={(v) => set((d) => { d.comp = v; }, 'comp')} />
          </div>
        </div>
      </div>
      <div className="master-strip panel">
        <span className="silk bright">Master</span>
        <div className="vu-pair">
          <VuMeter get={getL} width={64} height={42} label="L" />
          <VuMeter get={getR} width={64} height={42} label="R" />
        </div>
        <div className="fader-meter">
          <Fader value={m.volume} onChange={(v) => set((d) => { d.volume = v; }, 'vol')} height={0} width={38} defaultValue={0.9} />
          <div className="meters">
            <LedMeter get={getL} height={100} width={5} segments={16} />
            <LedMeter get={getR} height={100} width={5} segments={16} />
          </div>
        </div>
        <span className="vol-read">{volFmt(m.volume)}</span>
      </div>
    </div>
  );
}

export function MixerWorkspace() {
  const tracks = useStudio((s) => s.project.tracks);
  const sel = useStudio((s) => s.ui.selectedTrackId);
  return (
    <div className="mixer-ws">
      <div className="strips panel scroll-x">
        {tracks.map((t) => <Strip key={t.id} track={t} selected={t.id === sel} />)}
      </div>
      <MasterSection />
    </div>
  );
}
