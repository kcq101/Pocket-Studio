import { useEffect, useState } from 'react';
import { Sheet, HwButton, Seg } from './controls';
import { useStudio, setUi, loadIntoStore, saveNow, toast, S, mutate } from '../state/store';
import { listProjects, loadProject, deleteProject, saveProject, type ProjectMeta } from '../state/db';
import { newProject, uid, DRUM_TEMPLATES, patternFromTemplate, padsForKit } from '../state/defaults';
import { migrate, stop } from '../studio';
import { engine } from '../engine/engine';
import { renderProject, songRange, encodeWav, exportMidi, deliverFile, analyse, trimTail } from '../engine/exporter';
import { settings, updateSettings } from '../engine/settings';
import { hapticsSupported, haptic } from './haptics';
import { SAMPLE_SETS } from '../engine/sampleLibrary';

type Tab = 'projects' | 'export' | 'settings' | 'about';

function fmtDate(t: number) {
  const d = new Date(t);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function ProjectsTab() {
  const current = useStudio((s) => s.project);
  const [list, setList] = useState<ProjectMeta[]>([]);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState('');
  const refresh = () => void listProjects().then(setList);
  useEffect(refresh, [current.id, current.name]);

  const open = async (id: string) => {
    await saveNow();
    const p = await loadProject(id);
    if (!p) return toast('Could not open project');
    stop();
    loadIntoStore(migrate(p));
    haptic('confirm');
    setUi({ showProjects: false });
  };
  const create = async (tplId: string | null) => {
    await saveNow();
    stop();
    const p = newProject('Song ' + new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
    if (tplId === 'blank') {
      p.patterns = p.patterns.map((x) => ({ ...x, rows: x.rows.map((r) => r.map(() => ({ on: false, vel: 0.8 }))) }));
    } else if (tplId) {
      const tpl = DRUM_TEMPLATES.find((t) => t.id === tplId)!;
      p.patterns[0] = { ...patternFromTemplate(tpl, 'A'), id: p.patterns[0].id };
      p.bpm = tpl.bpm;
      p.swing = tpl.swing;
      const drums = p.tracks.find((t) => t.kind === 'drum')!;
      drums.kitId = tpl.kit;
      drums.pads = padsForKit(tpl.kit);
    }
    await saveProject(p);
    loadIntoStore(p);
    haptic('confirm');
    setUi({ showProjects: false });
  };
  const duplicate = async (id: string) => {
    await saveNow();
    const p = await loadProject(id);
    if (!p) return;
    const c = { ...JSON.parse(JSON.stringify(p)), id: uid('prj_'), name: p.name + ' copy', createdAt: Date.now(), updatedAt: Date.now() };
    await saveProject(c);
    refresh();
    toast('Duplicated');
  };
  const remove = async (id: string) => {
    if (confirmDel !== id) {
      setConfirmDel(id);
      haptic('error');
      return;
    }
    await deleteProject(id);
    setConfirmDel(null);
    if (id === current.id) {
      const np = newProject('Untitled Song');
      await saveProject(np);
      loadIntoStore(np);
    }
    refresh();
    toast('Project deleted');
  };
  const rename = async (id: string) => {
    const nm = name.trim();
    if (!nm) return setRenaming(null);
    if (id === current.id) {
      mutate((d) => { d.name = nm; }, { history: false });
      await saveNow();
    } else {
      const p = await loadProject(id);
      if (p) await saveProject({ ...p, name: nm, updatedAt: Date.now() });
    }
    setRenaming(null);
    refresh();
  };

  return (
    <div>
      <div className="new-row">
        <span className="silk">New song</span>
        <HwButton size="sm" variant="cream" onClick={() => void create('blank')}>Blank</HwButton>
        {DRUM_TEMPLATES.map((t) => (
          <HwButton key={t.id} size="sm" onClick={() => void create(t.id)} title={`${t.genre} starter at ${t.bpm} BPM`}>{t.genre}</HwButton>
        ))}
      </div>
      <div className="proj-list">
        {list.map((m) => (
          <div key={m.id} className={'proj' + (m.id === current.id ? ' on' : '')}>
            {renaming === m.id ? (
              <input type="text" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void rename(m.id)} onBlur={() => void rename(m.id)} />
            ) : (
              <button className="proj-open" onClick={() => void open(m.id)}>
                <span className="pn">{m.id === current.id ? current.name : m.name}</span>
                <span className="pm">{fmtDate(m.updatedAt)} · {m.bpm} BPM · {m.tracks} tracks</span>
              </button>
            )}
            <HwButton size="xs" onClick={() => { setRenaming(m.id); setName(m.id === current.id ? current.name : m.name); }}>Rename</HwButton>
            <HwButton size="xs" onClick={() => void duplicate(m.id)}>Copy</HwButton>
            <HwButton size="xs" variant={confirmDel === m.id ? 'red' : undefined} on={confirmDel === m.id} onClick={() => void remove(m.id)}>
              {confirmDel === m.id ? 'Confirm' : 'Delete'}
            </HwButton>
          </div>
        ))}
      </div>
      <p className="hint">Projects autosave on this device a second after every change, and whenever the app goes to the background.</p>
    </div>
  );
}

function ExportTab() {
  const p = useStudio((s) => s.project);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [scope, setScope] = useState<'song' | 'loop'>(p.sections.length || p.tracks.some((t) => t.clips.some((c) => c.start >= p.loop.end)) ? 'song' : 'loop');
  const [loops, setLoops] = useState(4);
  const safeName = p.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'pocket_studio';

  const range = () => (scope === 'song' ? { ...songRange(p), repeats: 1 } : { from: p.loop.start, to: p.loop.end, repeats: loops });

  const doMix = async () => {
    setBusy('Rendering mix…');
    setResult(null);
    try {
      await saveNow();
      const r = range();
      const buf = await renderProject(p, S().userPresets, { ...r });
      const trimmed = trimTail(buf, Math.floor(((r.to - r.from) * r.repeats * engine.secondsPerTickFor(p.bpm)) * buf.sampleRate));
      const a = analyse(trimmed);
      const wav = encodeWav(trimmed);
      setPreview((old) => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(wav); });
      const how = await deliverFile(wav, `${safeName}.wav`);
      setResult(`${how === 'shared' ? 'Shared' : 'Saved'} ${safeName}.wav · ${a.seconds.toFixed(1)}s · peak ${a.peakDb.toFixed(1)} dBFS`);
      haptic('confirm');
    } catch (e) {
      console.error(e);
      setResult('Export failed: ' + (e as Error).message);
    }
    setBusy(null);
  };
  const doStems = async () => {
    setResult(null);
    try {
      await saveNow();
      const r = range();
      const tracks = p.tracks.filter((t) => t.clips.length);
      for (let i = 0; i < tracks.length; i++) {
        const t = tracks[i];
        setBusy(`Rendering stem ${i + 1}/${tracks.length}: ${t.name}`);
        const buf = await renderProject(p, S().userPresets, { ...r, soloTrackId: t.id });
        await deliverFile(encodeWav(buf), `${safeName}_${String(i + 1).padStart(2, '0')}_${t.name.replace(/\W+/g, '_')}.wav`);
      }
      setResult(`Exported ${tracks.length} stems`);
      haptic('confirm');
    } catch (e) {
      setResult('Export failed: ' + (e as Error).message);
    }
    setBusy(null);
  };
  const doMidi = async () => {
    const how = await deliverFile(exportMidi(p), `${safeName}.mid`);
    setResult(`${how === 'shared' ? 'Shared' : 'Saved'} ${safeName}.mid`);
    haptic('confirm');
  };

  return (
    <div>
      <div className="form-grid">
        <label className="silk">Range</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <Seg options={['song', 'loop'] as const} value={scope} labels={{ song: 'WHOLE SONG', loop: 'LOOP REGION' }} onChange={setScope} />
          {scope === 'loop' && <Seg options={[1, 2, 4, 8] as const} value={loops as 4} labels={{ 1: '×1', 2: '×2', 4: '×4', 8: '×8' }} onChange={setLoops} />}
        </div>
        <label className="silk">Mixdown</label>
        <div><HwButton variant="cream" disabled={!!busy} onClick={() => void doMix()}>Export WAV mix</HwButton></div>
        <label className="silk">Stems</label>
        <div><HwButton disabled={!!busy} onClick={() => void doStems()}>Export each track</HwButton></div>
        <label className="silk">MIDI</label>
        <div><HwButton disabled={!!busy} onClick={() => void doMidi()}>Export .mid</HwButton></div>
      </div>
      {busy && <p className="hint" style={{ color: 'var(--amber)' }}>{busy}</p>}
      {result && <p className="hint" style={{ color: 'var(--green)' }}>{result}</p>}
      {preview && <audio className="export-player" controls src={preview} />}
      <p className="hint">Exports render offline through the same instruments, mixer and effects you hear, at 44.1 kHz / 16-bit stereo. On Android the share sheet opens so you can save to Files or Drive.</p>
    </div>
  );
}

function SettingsTab() {
  const [s, setS] = useState({ ...settings });
  const upd = (p: Partial<typeof settings>) => {
    updateSettings(p);
    setS({ ...settings });
  };
  const ctx = engine.ready ? engine.ctx : null;
  return (
    <div className="form-grid">
      <label className="silk">Haptic feedback</label>
      <div>
        <Seg options={['off', 'light', 'strong'] as const} value={s.haptics} onChange={(v) => { upd({ haptics: v }); haptic('confirm'); }} />
        {!hapticsSupported && <span className="hint" style={{ marginLeft: 8 }}>Not supported on this device</span>}
      </div>
      <label className="silk">Max polyphony</label>
      <Seg options={[6, 8, 12, 16, 24] as const} value={s.maxPolyphony as 16} onChange={(v) => upd({ maxPolyphony: v })} />
      <label className="silk">Scheduling buffer</label>
      <Seg options={[0.08, 0.12, 0.2, 0.3] as const} value={s.lookahead as 0.12} labels={{ 0.08: 'TIGHT', 0.12: 'NORMAL', 0.2: 'SAFE', 0.3: 'MAX' }} onChange={(v) => upd({ lookahead: v })} />
      <label className="silk">Visual effects</label>
      <Seg options={['full', 'reduced'] as const} value={s.reducedVisuals ? 'reduced' : 'full'} labels={{ full: 'FULL', reduced: 'REDUCED' }} onChange={(v) => upd({ reducedVisuals: v === 'reduced' })} />
      <label className="silk">Audio status</label>
      <span className="hint" style={{ margin: 0 }}>
        {ctx ? `${ctx.state} · ${ctx.sampleRate} Hz · base latency ${(ctx.baseLatency * 1000).toFixed(1)} ms${(ctx as AudioContext & { outputLatency?: number }).outputLatency ? ` · output ${(((ctx as AudioContext & { outputLatency?: number }).outputLatency ?? 0) * 1000).toFixed(1)} ms` : ''}` : 'Audio not started'}
      </span>
      <label className="silk">Performance mode</label>
      <div><HwButton size="sm" onClick={() => { upd({ maxPolyphony: 8, reducedVisuals: true, lookahead: 0.2 }); toast('Performance mode: 8 voices, reduced visuals, safe buffer'); }}>Apply low-power preset</HwButton></div>
    </div>
  );
}

function AboutTab() {
  return (
    <div className="about">
      <p><b>Pocket Studio PS-1</b> is a self-contained music workstation that runs entirely on your device, offline.</p>
      <p className="hint">Sound credits: {Object.values(SAMPLE_SETS).map((s) => s.credit).join('; ')}. All drum kits, synthesizers and effects are original synthesis created for Pocket Studio.</p>
      <p className="hint">Tips: tap POWER once to enable audio. Double-tap any knob or fader to reset it. Stop twice to return to the start. Space bar plays, R records, Ctrl+Z undoes when a keyboard is attached.</p>
    </div>
  );
}

export function ProjectsSheet() {
  const [tab, setTab] = useState<Tab>('projects');
  return (
    <Sheet title="Studio" onClose={() => setUi({ showProjects: false })} wide
      actions={<Seg options={['projects', 'export', 'settings', 'about'] as const} value={tab} onChange={setTab} labels={{ projects: 'PROJECTS', export: 'EXPORT', settings: 'SETTINGS', about: 'ABOUT' }} />}>
      {tab === 'projects' && <ProjectsTab />}
      {tab === 'export' && <ExportTab />}
      {tab === 'settings' && <SettingsTab />}
      {tab === 'about' && <AboutTab />}
    </Sheet>
  );
}
