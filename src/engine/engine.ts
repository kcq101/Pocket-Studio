// The live audio engine. Owns the AudioContext graph, one sound source per
// track, and the single shared musical clock (lookahead scheduler). React
// never drives timing: the UI only reads positions and sends commands.

import type { InstrumentPreset, Project, Track } from '../state/types';
import { PPQ } from '../state/types';
import { getCtx, outputLatency } from './context';
import { MixerGraph } from './mixer';
import { Instrument } from './instrument';
import { DrumMachine } from './drumMachine';
import { FACTORY_BY_ID } from './presets';
import { activeAudioAt, barTicks, collectEvents, type MusicEvent } from './events';
import { ensureAudio, getAudio } from './audioStore';
import { settings } from './settings';
import { createTimer } from './timer';

export function resolvePreset(id: string, p: Project, user: InstrumentPreset[] = []): InstrumentPreset {
  return p.localPresets?.[id] ?? FACTORY_BY_ID[id] ?? user.find((u) => u.id === id) ?? FACTORY_BY_ID.grand;
}

interface TrackSource {
  kind: Track['kind'];
  inst?: Instrument;
  drums?: DrumMachine;
  presetRef?: InstrumentPreset;
  audio: AudioBufferSourceNode[];
}

interface Anchor {
  time: number;
  tick: number;
  pass: number;
}

export type ScheduleListener = (e: MusicEvent, time: number) => void;

class Engine {
  ctx!: AudioContext;
  graph!: MixerGraph;
  private sources = new Map<string, TrackSource>();
  private project!: Project;
  private userPresets: InstrumentPreset[] = [];
  private started = false;

  // ---- clock state
  playing = false;
  private spt = 60 / (120 * PPQ); // seconds per tick
  private anchors: Anchor[] = [];
  private nextTick = 0;
  private nextTime = 0;
  private pass = 0;
  private countInUntil = -Infinity; // tick before which only the metronome plays
  private timer = createTimer(() => this.schedule());
  metronome = false;
  private metroBus!: GainNode;
  /** Loop passes completed (for loop recording) */
  get loopPass() {
    return this.pass;
  }
  private stopListeners = new Set<() => void>();
  private eventListeners = new Set<(e: MusicEvent, time: number) => void>();

  /** Observe scheduled events (UI uses this to flash pads in time). */
  onEvent(l: (e: MusicEvent, time: number) => void) {
    this.eventListeners.add(l);
    return () => { this.eventListeners.delete(l); };
  }
  private loopListeners = new Set<(pass: number, time: number) => void>();

  init() {
    if (this.started) return;
    this.started = true;
    this.ctx = getCtx();
    this.graph = new MixerGraph(this.ctx, this.ctx.destination, true);
    this.metroBus = this.ctx.createGain();
    this.metroBus.gain.value = 0.5;
    this.metroBus.connect(this.ctx.destination);
  }

  get ready() {
    return this.started;
  }

  setUserPresets(u: InstrumentPreset[]) {
    this.userPresets = u;
  }

  /** Reconcile audio objects with the project model. Cheap; call on every change. */
  sync(p: Project) {
    this.project = p;
    if (!this.started) return;
    const newSpt = 60 / (p.bpm * PPQ);
    if (Math.abs(newSpt - this.spt) > 1e-12) this.retempo(newSpt);
    const ids = new Set(p.tracks.map((t) => t.id));
    for (const [id, s] of this.sources) {
      if (!ids.has(id)) {
        s.inst?.dispose();
        s.audio.forEach((a) => a.stop());
        this.sources.delete(id);
      }
    }
    for (const t of p.tracks) {
      const strip = this.graph.strip(t.id);
      let s = this.sources.get(t.id);
      if (s && s.kind !== t.kind) {
        s.inst?.dispose();
        this.sources.delete(t.id);
        s = undefined;
      }
      if (!s) {
        s = { kind: t.kind, audio: [] };
        if (t.kind === 'instrument') {
          const preset = resolvePreset(t.instrumentId, p, this.userPresets);
          s.inst = new Instrument(this.ctx, preset);
          s.inst.output.connect(strip.input);
          s.presetRef = preset;
        } else if (t.kind === 'drum') {
          s.drums = new DrumMachine(this.ctx, strip.input, this.graph.reverbIn, this.graph.delayIn);
          void s.drums.preload(t.pads);
        }
        this.sources.set(t.id, s);
      } else if (s.inst) {
        const preset = resolvePreset(t.instrumentId, p, this.userPresets);
        if (preset !== s.presetRef) {
          s.presetRef = preset;
          s.inst.setPreset(preset);
        }
      } else if (s.drums) {
        void s.drums.preload(t.pads);
      }
      if (t.kind === 'audio') {
        for (const c of t.clips) if (c.type === 'audio') void ensureAudio(c.audioId, this.ctx);
      }
    }
    this.graph.sync(p);
  }

  instrumentFor(trackId: string) {
    return this.sources.get(trackId)?.inst;
  }

  // -------------------------------------------------------------- clock math
  get secondsPerTick() {
    return this.spt;
  }

  secondsPerTickFor(bpm: number) {
    return 60 / (bpm * PPQ);
  }

  /** Musical tick at an AudioContext time (handles loop jumps). */
  tickAt(time: number): { tick: number; pass: number } {
    if (!this.playing || !this.anchors.length) return { tick: this.nextTick, pass: this.pass };
    let a = this.anchors[0];
    for (const x of this.anchors) if (x.time <= time) a = x;
    return { tick: a.tick + (time - a.time) / this.spt, pass: a.pass };
  }

  /** Tick currently heard (compensating output latency) for UI display. */
  displayTick(): number {
    if (!this.playing) return this.nextTick;
    const t = this.ctx.currentTime - outputLatency();
    const r = this.tickAt(t);
    return r.tick;
  }

  /** Tick at "now" from the performer's perspective (for recording live input). */
  inputTick(): { tick: number; pass: number; time: number } {
    const time = this.ctx.currentTime;
    // The performer reacts to what they hear, which is delayed by output latency.
    const r = this.tickAt(time - outputLatency());
    return { ...r, time };
  }

  get countingIn() {
    return this.playing && this.displayTick() < this.countInUntil;
  }

  locate(tick: number) {
    if (this.playing) {
      this.stop();
      this.play(tick);
    } else this.nextTick = Math.max(0, tick);
  }

  get position() {
    return this.nextTick;
  }

  play(fromTick = this.nextTick, countInBars = 0) {
    if (!this.started) this.init();
    if (this.playing) return;
    const p = this.project;
    this.spt = 60 / (p.bpm * PPQ);
    this.playing = true;
    this.pass = 0;
    const start = this.ctx.currentTime + 0.06;
    const pre = countInBars * barTicks(p);
    this.countInUntil = pre > 0 ? fromTick : -Infinity;
    this.nextTick = fromTick - pre;
    this.nextTime = start;
    this.anchors = [{ time: start, tick: this.nextTick, pass: 0 }];
    if (pre <= 0) this.startAudioClipsAt(fromTick, start);
    this.timer.start();
    this.schedule();
  }

  stop() {
    if (!this.playing) {
      const l = this.project.loop;
      this.nextTick = l.on && this.nextTick !== l.start ? l.start : 0;
      this.stopListeners.forEach((fn) => fn());
      return;
    }
    this.playing = false;
    this.timer.stop();
    const now = this.ctx.currentTime;
    const here = this.tickAt(now).tick;
    for (const s of this.sources.values()) {
      s.inst?.cancelTag('seq', now);
      s.drums?.stopAll(now);
      s.audio.forEach((a) => {
        try {
          a.stop(now + 0.01);
        } catch {
          /* */
        }
      });
      s.audio = [];
    }
    this.nextTick = Math.max(0, here < this.countInUntil ? this.countInUntil : here);
    this.countInUntil = -Infinity;
    this.stopListeners.forEach((l) => l());
  }

  onStop(l: () => void) {
    this.stopListeners.add(l);
    return () => { this.stopListeners.delete(l); };
  }

  onLoop(l: (pass: number, time: number) => void) {
    this.loopListeners.add(l);
    return () => { this.loopListeners.delete(l); };
  }

  private retempo(newSpt: number) {
    if (this.playing) {
      // Re-anchor at the scheduling frontier so already-scheduled events stay valid.
      this.anchors.push({ time: this.nextTime, tick: this.nextTick, pass: this.pass });
    }
    this.spt = newSpt;
  }

  private schedule() {
    if (!this.playing) return;
    const p = this.project;
    const horizon = this.ctx.currentTime + settings.lookahead;
    let guard = 0;
    while (this.nextTime < horizon && guard++ < 32) {
      const loop = p.loop;
      const inCountIn = this.nextTick < this.countInUntil;
      let endTick = this.nextTick + (horizon - this.nextTime) / this.spt;
      let wrap = false;
      if (inCountIn && endTick > this.countInUntil) {
        endTick = this.countInUntil;
      } else if (!inCountIn && loop.on && loop.end > loop.start && this.nextTick < loop.end && endTick >= loop.end) {
        endTick = loop.end;
        wrap = true;
      }
      this.scheduleRange(this.nextTick, endTick, inCountIn);
      const endTime = this.nextTime + (endTick - this.nextTick) * this.spt;
      if (inCountIn && endTick >= this.countInUntil) {
        this.startAudioClipsAt(this.countInUntil, endTime);
      }
      if (wrap) {
        this.pass++;
        this.nextTick = loop.start;
        this.nextTime = endTime;
        this.anchors.push({ time: endTime, tick: loop.start, pass: this.pass });
        this.startAudioClipsAt(loop.start, endTime);
        const pass = this.pass;
        this.loopListeners.forEach((l) => l(pass, endTime));
      } else {
        this.nextTick = endTick;
        this.nextTime = endTime;
      }
    }
    // prune anchors older than 2s
    const cutoff = this.ctx.currentTime - 2;
    while (this.anchors.length > 1 && this.anchors[1].time < cutoff) this.anchors.shift();
  }

  private timeOfTick(tick: number) {
    return this.nextTime + (tick - this.nextTick) * this.spt;
  }

  private scheduleRange(from: number, to: number, countInOnly: boolean) {
    const p = this.project;
    if (this.metronome || countInOnly) this.scheduleClicks(from, to);
    if (countInOnly) return;
    const evs = collectEvents(p, from, to);
    for (const e of evs) {
      const time = this.timeOfTick(e.tick);
      this.fire(e, time);
      if (this.eventListeners.size) this.eventListeners.forEach((l) => l(e, time));
    }
  }

  private fire(e: MusicEvent, time: number) {
    const s = this.sources.get(e.trackId);
    if (!s) return;
    const t = this.project.tracks.find((x) => x.id === e.trackId);
    if (!t) return;
    if (e.kind === 'note' && s.inst) {
      s.inst.noteOn(e.pitch, e.vel, time, 'seq');
      let durTicks = e.dur;
      const loop = this.project.loop;
      if (loop.on && e.tick < loop.end) durTicks = Math.min(durTicks, loop.end - e.tick);
      s.inst.noteOff(e.pitch, time + Math.max(0.01, durTicks * this.spt), 'seq');
    } else if (e.kind === 'drum' && s.drums) {
      const pad = t.pads[e.pad];
      if (pad) s.drums.trigger(pad, e.vel, time);
    } else if (e.kind === 'audio') {
      this.playAudioClip(s, e, time);
    }
  }

  private playAudioClip(s: TrackSource, e: Extract<MusicEvent, { kind: 'audio' }>, time: number) {
    const buf = getAudio(e.clip.audioId);
    if (!buf) return;
    const strip = this.graph.strip(e.trackId);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.value = e.clip.gain;
    src.connect(g).connect(strip.input);
    const offset = e.clip.offset + e.offsetTicks * this.spt;
    let dur = (e.clip.length - e.offsetTicks) * this.spt;
    const loop = this.project.loop;
    if (loop.on && e.tick < loop.end) dur = Math.min(dur, (loop.end - e.tick) * this.spt);
    if (offset >= buf.duration || dur <= 0) return;
    const when = Math.max(time, this.ctx.currentTime);
    // tiny fades avoid clicks at clip edges
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(e.clip.gain, when + 0.004);
    g.gain.setValueAtTime(e.clip.gain, when + Math.max(0.005, dur - 0.006));
    g.gain.linearRampToValueAtTime(0, when + dur);
    src.start(when, offset + (when - time), dur);
    s.audio.push(src);
    src.onended = () => {
      s.audio = s.audio.filter((x) => x !== src);
      src.disconnect();
      g.disconnect();
    };
  }

  private startAudioClipsAt(tick: number, time: number) {
    for (const e of activeAudioAt(this.project, tick, this.spt)) {
      const s = this.sources.get(e.trackId);
      if (s) this.playAudioClip(s, e as Extract<MusicEvent, { kind: 'audio' }>, time);
    }
  }

  private scheduleClicks(from: number, to: number) {
    const p = this.project;
    const beat = (PPQ * 4) / p.timeSig[1];
    const bar = barTicks(p);
    let b = Math.ceil(from / beat) * beat;
    for (; b < to; b += beat) {
      const time = this.timeOfTick(b);
      const down = ((b % bar) + bar) % bar === 0;
      this.click(time, down);
    }
  }

  private click(time: number, accent: boolean) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.value = accent ? 1760 : 1175;
    const g = c.createGain();
    g.gain.setValueAtTime(0, time);
    g.gain.linearRampToValueAtTime(accent ? 0.9 : 0.55, time + 0.001);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
    o.connect(g).connect(this.metroBus);
    o.start(time);
    o.stop(time + 0.06);
    o.onended = () => {
      o.disconnect();
      g.disconnect();
    };
  }

  // ------------------------------------------------------------- live input
  liveNoteOn(trackId: string, pitch: number, vel: number) {
    const s = this.sources.get(trackId);
    s?.inst?.noteOn(pitch, vel, this.ctx.currentTime, 'live');
  }

  liveNoteOff(trackId: string, pitch: number) {
    const s = this.sources.get(trackId);
    s?.inst?.noteOff(pitch, this.ctx.currentTime, 'live');
  }

  livePad(trackId: string, pad: number, vel: number) {
    const s = this.sources.get(trackId);
    const t = this.project.tracks.find((x) => x.id === trackId);
    if (s?.drums && t?.pads[pad]) s.drums.trigger(t.pads[pad], vel, this.ctx.currentTime);
  }

  /** Audition a drum pad config that isn't committed yet (pad editor) */
  previewPad(trackId: string, padIdx: number) {
    this.livePad(trackId, padIdx, 0.9);
  }

  allLiveOff(trackId: string) {
    this.sources.get(trackId)?.inst?.allNotesOff(this.ctx.currentTime);
  }
}

export const engine = new Engine();
