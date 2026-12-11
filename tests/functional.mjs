import { chromium } from 'playwright';
const URL = process.argv[2] || 'http://localhost:5173/';
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 800, height: 360 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console.error: ' + m.text()); });
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); };
const ev = (fn, arg) => page.evaluate(fn, arg);
const sleep = (ms) => page.waitForTimeout(ms);

await page.goto(URL);
await sleep(700);
await page.click('.power');
await sleep(1200);

// fresh project for determinism
await ev(async () => {
  const { store, studio } = window.__ps;
  studio.stop();
});

// helper in page: peak of a track strip over ms
await ev(() => {
  window.__peak = (trackId, ms) => new Promise((res) => {
    const { engine, peakOf } = window.__ps;
    let p = 0; const t0 = performance.now();
    const f = () => {
      const s = trackId ? engine.graph.strips.get(trackId) : null;
      const v = s ? Math.max(peakOf(s.meterL), peakOf(s.meterR)) : Math.max(peakOf(engine.graph.meterL), peakOf(engine.graph.meterR));
      p = Math.max(p, v);
      if (performance.now() - t0 < ms) setTimeout(f, 8); else res(p);
    };
    f();
  });
});

// 1. Every pad produces sound
const padResults = await ev(async () => {
  const { useStudio, studio } = window.__ps;
  const p = useStudio.getState().project;
  const drum = p.tracks.find((t) => t.kind === 'drum');
  // make sure kit is rendered
  await new Promise((r) => setTimeout(r, 500));
  const out = [];
  for (let i = 0; i < 16; i++) {
    studio.padHit(drum.id, i, 0.9);
    out.push(await window.__peak(drum.id, 160));
    await new Promise((r) => setTimeout(r, 60));
  }
  return out;
});
check('all 16 pads produce audio', padResults.every((v) => v > 0.01), padResults.map((v) => v.toFixed(2)).join(','));

// 2. All 8 kits render 16 sounds
const kits = await ev(async () => {
  const mod = await import('/src/engine/drumSynth.ts');
  const res = [];
  for (const k of mod.DRUM_KITS) {
    const bufs = await mod.renderKit(k.id);
    res.push({ id: k.id, n: bufs.length, silent: bufs.filter((b) => { const d = b.getChannelData(0); let m = 0; for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i])); return m < 0.05; }).length });
  }
  return res;
}).catch((e) => [{ err: String(e) }]);
check('8 kits x 16 rendered sounds, none silent', kits.length === 8 && kits.every((k) => k.n === 16 && k.silent === 0), JSON.stringify(kits));

// 3. Each factory preset produces sound
const presets = await ev(async () => {
  const { useStudio, engine } = window.__ps;
  const pm = await import('/src/engine/presets.ts');
  const { Instrument } = await import('/src/engine/instrument.ts');
  const res = [];
  for (const pr of pm.FACTORY_PRESETS) {
    const c = new OfflineAudioContext(2, 44100 * 4, 44100);
    const inst = new Instrument(c, pr);
    inst.polyLimit = 16;
    await inst.ready();
    inst.output.connect(c.destination);
    inst.noteOn(pr.category === 'Bass' ? 40 : 60, 0.8, 0.05, 'seq');
    inst.noteOn(pr.category === 'Bass' ? 47 : 64, 0.8, 0.05, 'seq');
    inst.noteOff(pr.category === 'Bass' ? 40 : 60, 3.2, 'seq');
    inst.noteOff(pr.category === 'Bass' ? 47 : 64, 3.2, 'seq');
    const b = await c.startRendering();
    let m = 0; const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
    res.push([pr.id, +m.toFixed(3)]);
  }
  return res;
});
check(`all ${presets.length} presets produce audio`, presets.every(([, m]) => m > 0.02 && m < 4), presets.map((p) => p.join(':')).join(' '));

// 4. Sequencer timing: intervals between scheduled hats/kicks
const timing = await ev(async () => {
  const { engine, store, studio } = window.__ps;
  store.mutate((d) => { d.swing = 0; d.bpm = 120; d.loop = { on: true, start: 0, end: 384 }; const p = d.patterns[0]; p.rows.forEach((r) => r.forEach((s) => { s.on = false; })); p.rows[4].forEach((s) => { s.on = true; }); });
  const times = [];
  const off = engine.onEvent((e, t) => { if (e.kind === 'drum' && e.pad === 4) times.push(t); });
  engine.locate(0);
  studio.play();
  await new Promise((r) => setTimeout(r, 2600));
  studio.stop();
  off();
  const iv = times.slice(1).map((t, i) => t - times[i]);
  return { n: times.length, min: Math.min(...iv), max: Math.max(...iv) };
});
check('sequencer 16ths are sample-accurate at 120 BPM (125 ms)', timing.n > 15 && Math.abs(timing.min - 0.125) < 1e-6 && Math.abs(timing.max - 0.125) < 1e-6, JSON.stringify(timing));

// 5. Live pad hits while pattern plays don't interrupt the sequencer
const live = await ev(async () => {
  const { engine, store, studio, useStudio } = window.__ps;
  const drum = useStudio.getState().project.tracks.find((t) => t.kind === 'drum');
  const times = [];
  const off = engine.onEvent((e, t) => { if (e.kind === 'drum' && e.pad === 4) times.push(t); });
  engine.locate(0);
  studio.play();
  for (let i = 0; i < 10; i++) { await new Promise((r) => setTimeout(r, 90)); studio.padHit(drum.id, i % 3, 1); }
  await new Promise((r) => setTimeout(r, 400));
  studio.stop();
  off();
  const iv = times.slice(1).map((t, i) => t - times[i]);
  return { n: times.length, ok: iv.every((x) => Math.abs(x - 0.125) < 1e-6) };
});
check('manual pad strikes during playback keep sequencer steady', live.ok && live.n > 8, JSON.stringify(live));

// 6. MIDI loop recording + overdub
const midi = await ev(async () => {
  const { engine, store, studio, useStudio } = window.__ps;
  const st = () => useStudio.getState();
  const keys = st().project.tracks.find((t) => t.kind === 'instrument');
  store.setUi({ selectedTrackId: keys.id });
  store.setTransport({ countIn: false, overdub: true, recSource: 'midi', quantizeRec: 0 });
  store.mutate((d) => { d.bpm = 120; d.loop = { on: true, start: 0, end: 384 * 1 }; d.tracks.find((t) => t.id === keys.id).clips = []; });
  engine.locate(0);
  studio.toggleRecord();
  const w = (ms) => new Promise((r) => setTimeout(r, ms));
  await w(250);
  // pass 1: play 4 quarter notes C D E F
  const passStart = engine.inputTick();
  for (const p of [60, 62, 64, 65]) { studio.noteOn(keys.id, p, 0.8); await w(250); studio.noteOff(keys.id, p); await w(230); }
  // wait into pass 2 then add a high note (overdub)
  while (engine.inputTick().pass < 1) await w(20);
  await w(100);
  studio.noteOn(keys.id, 72, 0.9); await w(300); studio.noteOff(keys.id, 72);
  await w(200);
  studio.toggleRecord();
  studio.stop();
  const clip = st().project.tracks.find((t) => t.id === keys.id).clips[0];
  return { clipStart: clip?.start, clipLen: clip?.length, notes: clip?.notes.map((n) => ({ p: n.pitch, s: Math.round(n.start), d: Math.round(n.dur) })) ?? [] };
});
const pitches = midi.notes.map((n) => n.p).sort();
check('MIDI loop recording captured 4 notes + overdubbed 5th in one looping clip', midi.notes.length === 5 && pitches.join() === '60,62,64,65,72' && midi.clipLen === 384, JSON.stringify(midi));

// 7. Recorded clip plays back (notes scheduled from timeline)
const playback = await ev(async () => {
  const { engine, studio, useStudio } = window.__ps;
  const keys = useStudio.getState().project.tracks.find((t) => t.kind === 'instrument');
  const got = [];
  const off = engine.onEvent((e) => { if (e.kind === 'note' && e.trackId === keys.id) got.push(e.pitch); });
  engine.locate(0);
  studio.play();
  const pk = await window.__peak(keys.id, 1800);
  studio.stop();
  off();
  return { got, pk };
});
check('recorded MIDI plays back through the instrument', playback.got.length >= 5 && playback.pk > 0.01, JSON.stringify(playback));

// 8. Mixer: volume, mute, solo affect actual audio
const mix = await ev(async () => {
  const { engine, store, studio, useStudio } = window.__ps;
  const p = () => useStudio.getState().project;
  const drum = p().tracks.find((t) => t.kind === 'drum');
  const keys = p().tracks.find((t) => t.kind === 'instrument');
  store.mutate((d) => { const pat = d.patterns[0]; pat.rows[0].forEach((s, i) => { s.on = i % 4 === 0; }); });
  engine.locate(0); studio.play();
  const base = await window.__peak(null, 700);
  store.mutate((d) => { d.tracks.forEach((t) => { t.mute = t.id !== drum.id; }); });
  const drumOnly = await window.__peak(null, 600);
  store.mutate((d) => { d.tracks.find((t) => t.id === drum.id).mute = true; });
  await new Promise((r) => setTimeout(r, 200));
  const allMuted = await window.__peak(null, 600);
  store.mutate((d) => { d.tracks.forEach((t) => { t.mute = false; }); d.tracks.find((t) => t.id === keys.id).solo = true; });
  await new Promise((r) => setTimeout(r, 150));
  const drumWhileKeysSolo = await window.__peak(drum.id, 600);
  store.mutate((d) => { d.tracks.forEach((t) => { t.solo = false; }); d.tracks.find((t) => t.id === drum.id).volume = 0; });
  await new Promise((r) => setTimeout(r, 150));
  const drumAtZero = await window.__peak(drum.id, 600);
  store.mutate((d) => { d.tracks.find((t) => t.id === drum.id).volume = 0.85; });
  studio.stop();
  return { base, drumOnly, allMuted, drumWhileKeysSolo, drumAtZero };
});
check('mute silences tracks', mix.drumOnly > 0.05 && mix.allMuted < 0.01, JSON.stringify(mix));
check('solo isolates a track', mix.drumWhileKeysSolo < 0.01);
check('fader at 0 silences the strip', mix.drumAtZero < 0.005);

// 9. Audio recording (resample master for one loop pass)
const audio = await ev(async () => {
  const { engine, store, studio, useStudio } = window.__ps;
  studio.setAudioInputMode('master');
  store.setTransport({ recSource: 'audio', countIn: false });
  const before = useStudio.getState().project.tracks.length;
  engine.locate(0);
  studio.toggleRecord();
  const w = (ms) => new Promise((r) => setTimeout(r, ms));
  await w(3200);
  studio.stop();
  await w(800);
  const p = useStudio.getState().project;
  const t = p.tracks[p.tracks.length - 1];
  const clip = t.clips[0];
  const { getAudio } = await import('/src/engine/audioStore.ts');
  const buf = clip && getAudio(clip.audioId);
  let m = 0; if (buf) { const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i])); }
  store.setTransport({ recSource: 'midi' });
  return { added: p.tracks.length - before, kind: t.kind, len: clip?.length, dur: buf?.duration, peak: m };
});
check('audio recording captures real engine output to a new audio track', audio.added === 1 && audio.kind === 'audio' && audio.peak > 0.05 && Math.abs(audio.dur - 2.0) < 0.05, JSON.stringify(audio));

// 10. Audio clip plays back
const ap = await ev(async () => {
  const { engine, store, studio, useStudio } = window.__ps;
  const p = useStudio.getState().project;
  const at = p.tracks[p.tracks.length - 1];
  store.mutate((d) => { d.tracks.forEach((t) => { t.mute = t.id !== at.id; }); });
  engine.locate(0); studio.play();
  const pk = await window.__peak(at.id, 1200);
  studio.stop();
  store.mutate((d) => { d.tracks.forEach((t) => { t.mute = false; }); });
  return pk;
});
check('recorded audio clip plays back', ap > 0.05, String(ap));

// 11. Export WAV contains the composition
const exp = await ev(async () => {
  const { useStudio, exporter } = window.__ps;
  const st = useStudio.getState();
  const p = st.project;
  const buf = await exporter.renderProject(p, st.userPresets, { from: p.loop.start, to: p.loop.end, repeats: 2 });
  const a = exporter.analyse(buf);
  const wav = exporter.encodeWav(buf);
  const ab = await wav.arrayBuffer();
  const c = new OfflineAudioContext(2, 10, 44100);
  const dec = await c.decodeAudioData(ab.slice(0));
  // check both halves (each loop pass) are non-silent
  const d = dec.getChannelData(0);
  const half = Math.floor(44100 * 2);
  let m1 = 0, m2 = 0; for (let i = 0; i < half; i++) m1 = Math.max(m1, Math.abs(d[i])); for (let i = half; i < half * 2 && i < d.length; i++) m2 = Math.max(m2, Math.abs(d[i]));
  return { ...a, bytes: ab.byteLength, decodedSec: dec.duration, m1, m2 };
});
check('WAV export renders full composition and decodes', exp.decodedSec > 4 && exp.m1 > 0.05 && exp.m2 > 0.05 && exp.peakDb < 0.01, JSON.stringify(exp));

// 12. MIDI export
const mid = await ev(async () => {
  const { useStudio, exporter } = window.__ps;
  const b = exporter.exportMidi(useStudio.getState().project);
  const u = new Uint8Array(await b.arrayBuffer());
  return { size: u.length, head: String.fromCharCode(...u.slice(0, 4)) };
});
check('MIDI export produces a valid SMF', mid.head === 'MThd' && mid.size > 50, JSON.stringify(mid));

// 13. Undo / redo
const ur = await ev(() => {
  const { store, useStudio } = window.__ps;
  const n0 = useStudio.getState().project.tracks.length;
  store.mutate((d) => { d.tracks.pop(); });
  const n1 = useStudio.getState().project.tracks.length;
  store.undo();
  const n2 = useStudio.getState().project.tracks.length;
  store.redo();
  const n3 = useStudio.getState().project.tracks.length;
  store.undo();
  return [n0, n1, n2, n3];
});
check('undo/redo', ur[0] - 1 === ur[1] && ur[2] === ur[0] && ur[3] === ur[1], JSON.stringify(ur));

// 14. Persistence across reload
const snap = await ev(async () => {
  const { store, useStudio } = window.__ps;
  store.mutate((d) => { d.name = 'Persist Test'; d.bpm = 123; });
  await store.saveNow();
  const p = useStudio.getState().project;
  return { id: p.id, notes: p.tracks.map((t) => t.clips.map((c) => (c.type === 'midi' ? c.notes.length : c.type)).join('|')).join(';'), tracks: p.tracks.length };
});
await page.reload();
await sleep(900);
await page.click('.power');
await sleep(1500);
const after = await ev(async () => {
  const { useStudio } = window.__ps;
  const p = useStudio.getState().project;
  const at = p.tracks.find((t) => t.kind === 'audio');
  const { getAudio } = await import('/src/engine/audioStore.ts');
  await new Promise((r) => setTimeout(r, 500));
  const buf = at && at.clips[0] && getAudio(at.clips[0].audioId);
  return { id: p.id, name: p.name, bpm: p.bpm, notes: p.tracks.map((t) => t.clips.map((c) => (c.type === 'midi' ? c.notes.length : c.type)).join('|')).join(';'), tracks: p.tracks.length, audioLoaded: !!buf };
});
check('project survives reload (MIDI, tracks, tempo, audio)', after.id === snap.id && after.name === 'Persist Test' && after.bpm === 123 && after.notes === snap.notes && after.audioLoaded, JSON.stringify({ snap, after }));

check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
await browser.close();
process.exit(failed.length ? 1 : 0);
