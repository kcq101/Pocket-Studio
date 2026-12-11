// Studio controller: wires the project store to the audio engine, and owns
// transport + recording behaviour (MIDI capture, loop overdub, audio capture).

import { engine } from './engine/engine';
import { getCtx, resume } from './engine/context';
import { putAudio } from './engine/audioStore';
import { useStudio, mutate, setTransport, toast, loadIntoStore, saveNow, S } from './state/store';
import { listUserPresets, loadProject, getLastProjectId, saveProject } from './state/db';
import { newProject, newTrack, uid, BAR } from './state/defaults';
import type { DrumClip, MidiClip, Project, Note } from './state/types';
import { TICKS_PER_16TH } from './state/types';
import { haptic } from './ui/haptics';
import { barTicks } from './engine/events';

// ------------------------------------------------------------------ boot
let audioReady = false;

export async function bootProject() {
  const last = await getLastProjectId().catch(() => undefined);
  const p = last ? await loadProject(last).catch(() => undefined) : undefined;
  if (p) loadIntoStore(migrate(p));
  else {
    const np = newProject('My First Song');
    loadIntoStore(np);
    await saveProject(np).catch(() => undefined);
  }
  const ups = await listUserPresets().catch(() => []);
  useStudio.setState({ userPresets: ups });
}

export function migrate(p: Project): Project {
  return { ...p, localPresets: p.localPresets ?? {}, sections: p.sections ?? [], key: p.key ?? { root: 0, scale: 'minor' } };
}

export async function unlockAudio(): Promise<boolean> {
  getCtx();
  const ok = await resume();
  if (!audioReady) {
    audioReady = true;
    engine.init();
    engine.setUserPresets(S().userPresets);
    engine.sync(S().project);
    useStudio.subscribe((s, prev) => {
      if (s.userPresets !== prev.userPresets) engine.setUserPresets(s.userPresets);
      if (s.project !== prev.project || s.userPresets !== prev.userPresets) engine.sync(s.project);
      if (s.transport.metronome !== prev.transport.metronome) engine.metronome = s.transport.metronome;
    });
    engine.metronome = S().transport.metronome;
    engine.onStop(() => setTransport({ playing: false, countingIn: false }));
    engine.onLoop(onLoopWrap);
    try {
      await engine.ctx.audioWorklet.addModule((import.meta.env.BASE_URL || '/') + 'worklets/recorder.js');
      workletReady = true;
    } catch (e) {
      console.warn('AudioWorklet unavailable; audio recording disabled', e);
    }
  }
  return ok;
}

export const isAudioReady = () => audioReady;
let workletReady = false;

// ------------------------------------------------------------------ transport
export function play() {
  if (!audioReady) return;
  void resume();
  if (engine.playing) return;
  engine.play(engine.position);
  setTransport({ playing: true });
  haptic('button');
}

export function stop() {
  if (!audioReady) return;
  if (S().transport.recording) stopRecording();
  engine.stop();
  setTransport({ playing: false, countingIn: false });
  haptic('button');
}

export function togglePlay() {
  if (engine.playing) stop();
  else play();
}

export function rewind() {
  const l = S().project.loop;
  engine.locate(l.on ? l.start : 0);
  haptic('button');
}

export function locate(tick: number) {
  engine.locate(Math.max(0, Math.round(tick)));
}

export function toggleLoop() {
  mutate((d) => {
    d.loop.on = !d.loop.on;
  }, { history: false });
  haptic('button');
}

// ------------------------------------------------------------------ recording
interface PendingNote {
  pitch: number;
  vel: number;
  tick: number;
  pass: number;
}

interface RecSession {
  trackId: string;
  kind: 'midi' | 'drum' | 'audio';
  startTick: number;
  clipId: string | null;
  pending: Map<number, PendingNote>;
  recordedIds: Set<string>;
  loop: boolean;
  // audio
  node?: AudioWorkletNode;
  chunksL: Float32Array[];
  chunksR: Float32Array[];
  audioStartTime?: number;
  audioSource?: AudioNode;
  micStream?: MediaStream;
  micNode?: MediaStreamAudioSourceNode;
}

let rec: RecSession | null = null;

export function toggleRecord() {
  if (S().transport.recording) {
    stopRecording();
    return;
  }
  void startRecording();
}

async function startRecording() {
  if (!audioReady) return;
  const st = S();
  const trk = st.project.tracks.find((t) => t.id === st.ui.selectedTrackId);
  if (!trk) {
    toast('Select a track to record on');
    return;
  }
  const source = st.transport.recSource;
  if (source === 'audio') {
    if (!workletReady) {
      toast('Audio recording is not supported in this browser');
      return;
    }
    await startAudioRecording();
    return;
  }
  if (trk.kind === 'audio') {
    toast('Audio tracks record audio: switch REC to AUDIO');
    return;
  }
  // Snapshot for one-step undo of the whole take
  useStudio.setState((s) => ({ past: [...s.past.slice(-79), s.project], future: [] }));
  const loop = st.project.loop;
  const countBars = st.transport.countIn && !engine.playing ? 1 : 0;
  const from = engine.playing ? engine.inputTick().tick : engine.position;
  rec = {
    trackId: trk.id, kind: trk.kind === 'drum' ? 'drum' : 'midi', startTick: from, clipId: null, pending: new Map(), recordedIds: new Set(),
    loop: loop.on, chunksL: [], chunksR: [],
  };
  if (trk.kind === 'instrument' && !st.transport.overdub && loop.on) {
    // Replace mode: clear the loop region of the target clip before recording.
    const clip = findOrCreateMidiClip(trk.id, loop.start, false);
    if (clip) mutate((d) => {
      const c = d.tracks.find((t) => t.id === trk.id)?.clips.find((x) => x.id === clip) as MidiClip | undefined;
      if (c) c.notes = c.notes.filter((n) => c.start + n.start < loop.start || c.start + n.start >= loop.end);
    }, { history: false });
  }
  setTransport({ recording: true, countingIn: countBars > 0 });
  haptic('record');
  if (!engine.playing) {
    engine.play(from, countBars);
    setTransport({ playing: true });
    if (countBars) {
      const ms = countBars * barTicks(st.project) * engine.secondsPerTick * 1000 + 60;
      setTimeout(() => setTransport({ countingIn: false }), ms);
    }
  }
}

export function stopRecording() {
  if (!rec) {
    setTransport({ recording: false });
    return;
  }
  const r = rec;
  if (r.kind === 'audio') {
    finishAudioRecording(engine.ctx.currentTime);
    return;
  }
  // close any held notes at the current position
  const now = engine.inputTick();
  for (const [pitch, pn] of r.pending) commitNote(r, pitch, pn, now.tick, now.pass);
  r.pending.clear();
  if (!S().transport.overdub && !r.loop && r.clipId) {
    // Replace mode (linear): drop old notes inside the recorded span
    const endTick = now.tick;
    mutate((d) => {
      const c = d.tracks.find((t) => t.id === r.trackId)?.clips.find((x) => x.id === r.clipId) as MidiClip | undefined;
      if (c) c.notes = c.notes.filter((n) => r.recordedIds.has(n.id) || c.start + n.start < r.startTick || c.start + n.start >= endTick);
    }, { history: false });
  }
  if (r.clipId && !r.loop) {
    // Round the clip length up to whole bars
    mutate((d) => {
      const c = d.tracks.find((t) => t.id === r.trackId)?.clips.find((x) => x.id === r.clipId);
      if (c) c.length = Math.max(BAR, Math.ceil(c.length / BAR) * BAR);
    }, { history: false });
  }
  rec = null;
  setTransport({ recording: false, countingIn: false });
  haptic('record');
  void saveNow();
}

function onLoopWrap(_pass: number, time: number) {
  if (rec && rec.kind === 'audio' && rec.loop) {
    // Loop audio recording captures exactly one pass of the loop region.
    finishAudioRecording(time);
  }
}

function findOrCreateMidiClip(trackId: string, tick: number, create = true): string | null {
  const p = S().project;
  const t = p.tracks.find((x) => x.id === trackId);
  if (!t) return null;
  const hit = t.clips.find((c) => c.type === 'midi' && tick >= c.start && tick < c.start + c.length);
  if (hit) return hit.id;
  if (!create) return null;
  const loop = p.loop;
  const id = uid('clp_');
  let start: number;
  let length: number;
  if (loop.on && tick >= loop.start && tick < loop.end) {
    start = loop.start;
    length = loop.end - loop.start;
  } else {
    start = Math.floor(tick / BAR) * BAR;
    length = BAR;
  }
  // avoid overlapping a following clip
  const next = t.clips.filter((c) => c.start > start).sort((a, b) => a.start - b.start)[0];
  if (next) length = Math.min(length, next.start - start);
  mutate((d) => {
    d.tracks.find((x) => x.id === trackId)!.clips.push({ id, type: 'midi', start, length: Math.max(TICKS_PER_16TH, length), notes: [], name: t.name });
  }, { history: false });
  return id;
}

function quantizeTick(t: number) {
  const q = S().transport.quantizeRec;
  return q ? Math.round(t / q) * q : t;
}

function commitNote(r: RecSession, pitch: number, pn: PendingNote, endTick: number, endPass: number) {
  const p = S().project;
  const loopLen = p.loop.end - p.loop.start;
  let dur = endTick - pn.tick + (r.loop ? (endPass - pn.pass) * loopLen : 0);
  dur = Math.max(6, r.loop ? Math.min(dur, loopLen) : dur);
  const startTick = quantizeTick(pn.tick);
  if (startTick < 0) return;
  const clipId = findOrCreateMidiClip(r.trackId, Math.min(startTick, r.loop ? p.loop.end - 1 : startTick));
  if (!clipId) return;
  r.clipId = clipId;
  const nid = uid('n_');
  r.recordedIds.add(nid);
  mutate((d) => {
    const c = d.tracks.find((t) => t.id === r.trackId)?.clips.find((x) => x.id === clipId) as MidiClip | undefined;
    if (!c) return;
    let rel = startTick - c.start;
    if (r.loop && rel >= c.length) rel = rel % c.length;
    if (!r.loop && rel + dur > c.length) c.length = rel + dur;
    c.notes.push({ id: nid, pitch, start: Math.max(0, rel), dur: Math.round(dur), vel: pn.vel } as Note);
  }, { history: false });
}

// Live performance entry points (used by keyboard, arpeggiator, pads, MIDI in)
export function noteOn(trackId: string, pitch: number, vel: number) {
  if (!audioReady) return;
  engine.liveNoteOn(trackId, pitch, vel);
  if (rec && rec.kind === 'midi' && rec.trackId === trackId && engine.playing && !S().transport.countingIn) {
    const it = engine.inputTick();
    if (it.tick >= rec.startTick - TICKS_PER_16TH || rec.loop) rec.pending.set(pitch, { pitch, vel, tick: it.tick, pass: it.pass });
  }
}

export function noteOff(trackId: string, pitch: number) {
  if (!audioReady) return;
  engine.liveNoteOff(trackId, pitch);
  if (rec && rec.kind === 'midi' && rec.trackId === trackId) {
    const pn = rec.pending.get(pitch);
    if (pn) {
      rec.pending.delete(pitch);
      const it = engine.inputTick();
      commitNote(rec, pitch, pn, it.tick, it.pass);
    }
  }
}

export function padHit(trackId: string, pad: number, vel: number) {
  if (!audioReady) return;
  engine.livePad(trackId, pad, vel);
  if (rec && rec.kind === 'drum' && rec.trackId === trackId && engine.playing && !S().transport.countingIn) {
    recordDrumHit(trackId, pad, vel);
  }
}

function recordDrumHit(trackId: string, pad: number, vel: number) {
  const p = S().project;
  const it = engine.inputTick();
  const tr = p.tracks.find((t) => t.id === trackId);
  if (!tr) return;
  const tick = it.tick;
  // Quantise to the nearest 16th step and write into the pattern playing there.
  const clip = tr.clips.find((c) => c.type === 'drum' && tick >= c.start - TICKS_PER_16TH / 2 && tick < c.start + c.length) as DrumClip | undefined;
  if (!clip) {
    toast('No drum clip here: add one in the Arranger');
    return;
  }
  const pats = clip.chain.map((id) => p.patterns.find((x) => x.id === id)).filter(Boolean) as Project['patterns'];
  if (!pats.length) return;
  const cycle = pats.reduce((a, x) => a + x.length * TICKS_PER_16TH, 0);
  let rel = Math.round((tick - clip.start) / TICKS_PER_16TH) * TICKS_PER_16TH;
  rel = ((rel % cycle) + cycle) % cycle;
  let acc = 0;
  for (const pat of pats) {
    const len = pat.length * TICKS_PER_16TH;
    if (rel < acc + len) {
      const step = Math.round((rel - acc) / TICKS_PER_16TH) % pat.length;
      mutate((d) => {
        const dp = d.patterns.find((x) => x.id === pat.id);
        if (dp) dp.rows[pad][step] = { on: true, vel: Math.max(0.2, vel) };
      }, { history: false });
      return;
    }
    acc += len;
  }
}

// ------------------------------------------------------------------ audio recording
async function startAudioRecording() {
  const st = S();
  const ctx = engine.ctx;
  const input = st.transport.recSource === 'audio' ? audioInputMode : 'master';
  let source: AudioNode;
  let micStream: MediaStream | undefined;
  let micNode: MediaStreamAudioSourceNode | undefined;
  const sel = st.project.tracks.find((t) => t.id === st.ui.selectedTrackId);
  if (input === 'mic') {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch {
      toast('Microphone permission denied');
      return;
    }
    micNode = ctx.createMediaStreamSource(micStream);
    source = micNode;
  } else if (input === 'track' && sel && sel.kind !== 'audio') {
    const inst = engine.instrumentFor(sel.id);
    source = inst ? inst.output : engine.graph.strip(sel.id).input;
  } else {
    source = engine.graph.tap;
  }
  const node = new AudioWorkletNode(ctx, 'ps-recorder', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit' });
  source.connect(node);
  useStudio.setState((s) => ({ past: [...s.past.slice(-79), s.project], future: [] }));
  const loop = st.project.loop;
  const countBars = st.transport.countIn && !engine.playing ? 1 : 0;
  const from = engine.playing ? engine.inputTick().tick : engine.position;
  rec = {
    trackId: sel?.id ?? '', kind: 'audio', startTick: from, clipId: null, pending: new Map(), recordedIds: new Set(), loop: loop.on && from < loop.end,
    node, chunksL: [], chunksR: [], audioSource: source, micStream, micNode,
  };
  const r = rec;
  node.port.onmessage = (e) => {
    r.chunksL.push(e.data.l);
    r.chunksR.push(e.data.r);
    if (e.data.done) void assembleAudio(r);
  };
  setTransport({ recording: true, countingIn: countBars > 0 });
  haptic('record');
  if (!engine.playing) {
    engine.play(from, countBars);
    setTransport({ playing: true });
    const lead = countBars * barTicks(st.project) * engine.secondsPerTick;
    const startAt = ctx.currentTime + 0.06 + lead;
    r.audioStartTime = startAt;
    r.startTick = from;
    node.port.postMessage({ cmd: 'start', at: startAt });
    if (countBars) setTimeout(() => setTransport({ countingIn: false }), lead * 1000 + 60);
  } else {
    const t = ctx.currentTime + 0.02;
    r.audioStartTime = t;
    r.startTick = engine.tickAt(t).tick;
    node.port.postMessage({ cmd: 'start', at: t });
  }
}

export type AudioInputMode = 'master' | 'track' | 'mic';
let audioInputMode: AudioInputMode = 'track';
export function setAudioInputMode(m: AudioInputMode) {
  audioInputMode = m;
}
export function getAudioInputMode() {
  return audioInputMode;
}

function finishAudioRecording(atTime: number) {
  if (!rec || rec.kind !== 'audio' || !rec.node) return;
  rec.node.port.postMessage({ cmd: 'stop', at: Math.max(atTime, (rec.audioStartTime ?? 0) + 0.05) });
  setTransport({ recording: false, countingIn: false });
  haptic('record');
  rec = null;
}

async function assembleAudio(r: RecSession) {
  try {
    r.audioSource?.disconnect(r.node!);
  } catch {
    /* */
  }
  r.node?.disconnect();
  r.micStream?.getTracks().forEach((t) => t.stop());
  const total = r.chunksL.reduce((a, c) => a + c.length, 0);
  if (total < 512) {
    toast('Recording too short');
    return;
  }
  const ctx = engine.ctx;
  const buf = ctx.createBuffer(2, total, ctx.sampleRate);
  let o = 0;
  const L = buf.getChannelData(0);
  const R = buf.getChannelData(1);
  r.chunksL.forEach((c, i) => {
    L.set(c, o);
    R.set(r.chunksR[i], o);
    o += c.length;
  });
  let peak = 0;
  for (let i = 0; i < total; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const audioId = uid('aud_');
  await putAudio(audioId, buf);
  const lengthTicks = Math.round(buf.duration / engine.secondsPerTick);
  const p = S().project;
  // Put the take on a new audio track (keeps the source instrument intact).
  const idx = p.tracks.length;
  const src = p.tracks.find((t) => t.id === r.trackId);
  const name = audioInputMode === 'mic' ? 'Mic Take' : audioInputMode === 'master' ? 'Resample' : `${src?.name ?? 'Audio'} Print`;
  const tr = newTrack('audio', idx, { name });
  tr.clips.push({ id: uid('clp_'), type: 'audio', start: Math.max(0, Math.round(r.startTick)), length: lengthTicks, audioId, offset: 0, gain: 1, name });
  mutate((d) => {
    d.tracks.push(tr);
  }, { history: false });
  if (audioInputMode === 'track' && src && src.kind !== 'audio') {
    // Mute the source so the printed audio isn't doubled.
    mutate((d) => {
      const s = d.tracks.find((t) => t.id === src.id);
      if (s) s.mute = true;
    }, { history: false });
    toast(`Printed to ${name} (source muted) · peak ${(20 * Math.log10(peak || 1e-9)).toFixed(1)} dB`);
  } else toast(`Recorded ${buf.duration.toFixed(1)}s · peak ${(20 * Math.log10(peak || 1e-9)).toFixed(1)} dB`);
  void saveNow();
}

/** Record a note that was scheduled at a precise audio time (arpeggiator output). */
export function recordScheduledNote(trackId: string, pitch: number, vel: number, time: number, durSec: number) {
  if (!rec || rec.kind !== 'midi' || rec.trackId !== trackId || !engine.playing || S().transport.countingIn) return;
  const r = engine.tickAt(time);
  let t = r.tick;
  const loop = S().project.loop;
  if (rec.loop && loop.on && t >= loop.end) t = loop.start + ((t - loop.start) % (loop.end - loop.start));
  commitNote(rec, pitch, { pitch, vel, tick: t, pass: r.pass }, t + durSec / engine.secondsPerTick, r.pass);
}
