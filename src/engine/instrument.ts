// Hybrid polyphonic instrument: subtractive/FM synthesis voices built from
// native Web Audio nodes (which run on the audio thread), plus a multisample
// voice for acoustic instruments. Works on AudioContext and OfflineAudioContext.

import type { Envelope, InstrumentPreset, OscSettings, SynthParams } from '../state/types';
import { shared, driveCurve, midiToFreq, clamp } from './shared';
import { getZones, loadSet, nearestZone } from './sampleLibrary';
import { settings } from './settings';

interface Voice {
  pitch: number;
  vel: number;
  start: number;
  releasedAt: number | null;
  endAt: number;
  tag: string;
  sources: AudioScheduledSourceNode[];
  amp: GainNode;
  filter?: BiquadFilterNode;
  pitchParams: AudioParam[]; // detune params for bend/vibrato
  freqParams: AudioParam[]; // frequency params (mono glide)
  freqMul: number[];
  nodes: AudioNode[];
  sustained: boolean;
  peak: number;
  ampEnv: Envelope;
  filterBase?: number;
  filterEnvAmt?: number;
  filterEnv?: Envelope;
}

/** Analytic ADSR value at time t (relative to note start) for a given peak. */
function envValue(env: Envelope, peak: number, dt: number): number {
  if (dt <= 0) return 0;
  if (dt < env.a) return peak * (dt / Math.max(env.a, 1e-4));
  const td = dt - env.a;
  const tau = Math.max(env.d, 0.001) / 3;
  const s = env.s * peak;
  return s + (peak - s) * Math.exp(-td / tau);
}

function applyEnv(param: AudioParam, env: Envelope, t: number, base: number, peak: number) {
  param.cancelScheduledValues(t);
  param.setValueAtTime(base, t);
  const a = Math.max(env.a, 0.001);
  param.linearRampToValueAtTime(base + peak, t + a);
  param.setTargetAtTime(base + peak * env.s, t + a, Math.max(env.d, 0.001) / 3);
}

let voiceSeq = 0;

export class Instrument {
  readonly ctx: BaseAudioContext;
  readonly output: GainNode;
  preset!: InstrumentPreset;
  private voices: Voice[] = [];
  private bend: ConstantSourceNode;
  private lfo: OscillatorNode;
  private lfoPitch: GainNode;
  private lfoFilter: GainNode;
  private lfoAmp: GainNode;
  private trem: GainNode;
  private panner: StereoPannerNode;
  private lfoPan: GainNode;
  private voiceBus: GainNode;
  private chorusWet: GainNode;
  private chorusLfo: OscillatorNode;
  private mod = 0;
  private sustain = false;
  private monoStack: number[] = [];
  private bendSemis = 0;
  maxVoices = 16;
  /** Overrides the device polyphony setting (offline export). */
  polyLimit: number | null = null;

  constructor(ctx: BaseAudioContext, preset: InstrumentPreset) {
    this.ctx = ctx;
    this.output = ctx.createGain();
    this.voiceBus = ctx.createGain();
    this.trem = ctx.createGain();
    this.panner = ctx.createStereoPanner();
    this.voiceBus.connect(this.trem).connect(this.panner).connect(this.output);

    // Pitch bend source in cents, routed to every voice's detune params.
    this.bend = ctx.createConstantSource();
    this.bend.offset.value = 0;
    this.bend.start();

    this.lfo = ctx.createOscillator();
    this.lfoPitch = ctx.createGain();
    this.lfoFilter = ctx.createGain();
    this.lfoAmp = ctx.createGain();
    this.lfoPan = ctx.createGain();
    this.lfo.connect(this.lfoPitch);
    this.lfo.connect(this.lfoFilter);
    this.lfo.connect(this.lfoAmp).connect(this.trem.gain);
    this.lfo.connect(this.lfoPan).connect(this.panner.pan);
    this.lfo.start();

    // Stereo chorus: two modulated short delays, hard-panned.
    this.chorusWet = ctx.createGain();
    this.chorusLfo = ctx.createOscillator();
    this.chorusLfo.frequency.value = 0.6;
    this.chorusLfo.start();
    const merger = ctx.createChannelMerger(2);
    [0.007, 0.011].forEach((base, i) => {
      const d = ctx.createDelay(0.05);
      d.delayTime.value = base;
      const depth = ctx.createGain();
      depth.gain.value = i === 0 ? 0.0022 : -0.0026;
      this.chorusLfo.connect(depth).connect(d.delayTime);
      this.voiceBus.connect(d);
      d.connect(merger, 0, i);
    });
    merger.connect(this.chorusWet).connect(this.output);
    this.setPreset(preset);
  }

  setPreset(p: InstrumentPreset) {
    this.preset = p;
    const s = p.synth;
    const now = this.ctx.currentTime;
    this.lfo.type = s.lfo.wave;
    this.lfo.frequency.setValueAtTime(s.lfo.rate, now);
    this.output.gain.setValueAtTime(s.volume * (p.engine === 'sample' ? p.sample?.volume ?? 1 : 1), now);
    this.chorusWet.gain.setValueAtTime(s.chorus * 0.8, now);
    this.applyLfoDepths(now);
    if (p.engine === 'sample' && p.sample && !getZones(p.sample.set)) {
      void loadSet(p.sample.set, this.ctx).catch(() => undefined);
    }
  }

  async ready() {
    if (this.preset.engine === 'sample' && this.preset.sample) await loadSet(this.preset.sample.set, this.ctx);
  }

  private applyLfoDepths(t: number) {
    const l = this.preset.synth.lfo;
    const d = l.depth;
    const pitchCents = (l.target === 'pitch' ? d * 100 : 0) + this.mod * 45;
    const filterCents = l.target === 'filter' ? d * 2400 : 0;
    this.lfoPitch.gain.setTargetAtTime(pitchCents, t, 0.02);
    this.lfoFilter.gain.setTargetAtTime(filterCents, t, 0.02);
    const amp = l.target === 'amp' ? d * 0.5 : 0;
    this.trem.gain.setTargetAtTime(1 - amp, t, 0.02);
    this.lfoAmp.gain.setTargetAtTime(amp, t, 0.02);
    this.lfoPan.gain.setTargetAtTime(l.target === 'pan' ? d : 0, t, 0.02);
  }

  /** Pitch bend in -1..1 */
  setBend(v: number, t = this.ctx.currentTime) {
    this.bendSemis = v * this.preset.synth.pitchBendRange;
    this.bend.offset.setTargetAtTime(this.bendSemis * 100, t, 0.01);
  }

  /** Mod wheel 0..1 (adds vibrato depth) */
  setMod(v: number, t = this.ctx.currentTime) {
    this.mod = v;
    this.applyLfoDepths(t);
  }

  setSustain(on: boolean, t = this.ctx.currentTime) {
    this.sustain = on;
    if (!on) {
      for (const v of this.voices) {
        if (v.sustained && v.releasedAt === null) this.releaseVoice(v, t);
      }
    }
  }

  get activeVoiceCount() {
    const now = this.ctx.currentTime;
    return this.voices.filter((v) => v.endAt > now).length;
  }

  noteOn(pitch: number, vel: number, t = this.ctx.currentTime, tag = 'live'): void {
    this.gc(t);
    const s = this.preset.synth;
    if (s.mono && this.preset.engine === 'synth') {
      this.monoNoteOn(pitch, vel, t, tag);
      return;
    }
    // Steal oldest voice when exceeding polyphony.
    const limit = this.polyLimit ?? Math.min(this.maxVoices, settings.maxPolyphony);
    const live = this.voices.filter((v) => v.endAt > t);
    if (live.length >= limit) {
      const victim = live.find((v) => v.releasedAt !== null) ?? live[0];
      this.killVoice(victim, t);
    }
    const v = this.preset.engine === 'sample' ? this.makeSampleVoice(pitch, vel, t, tag) : this.makeSynthVoice(pitch, vel, t, tag);
    if (v) this.voices.push(v);
  }

  noteOff(pitch: number, t = this.ctx.currentTime, tag = 'live'): void {
    const s = this.preset.synth;
    if (s.mono && this.preset.engine === 'synth') {
      this.monoNoteOff(pitch, t, tag);
      return;
    }
    for (const v of this.voices) {
      if (v.pitch === pitch && v.tag === tag && v.releasedAt === null && !v.sustained) {
        if (this.sustain && tag === 'live') v.sustained = true;
        else this.releaseVoice(v, t);
      }
    }
  }

  /** Immediately silence everything (transport stop). */
  allNotesOff(t = this.ctx.currentTime, hard = false) {
    this.monoStack = [];
    for (const v of this.voices) {
      if (hard) this.killVoice(v, t);
      else if (v.releasedAt === null || v.releasedAt > t) this.releaseVoice(v, t, true);
    }
  }

  /** Release voices of a tag that are scheduled in the future (e.g. sequencer stop). */
  cancelTag(tag: string, t = this.ctx.currentTime) {
    for (const v of this.voices) {
      if (v.tag !== tag) continue;
      if (v.start > t) this.killVoice(v, t);
      else if (v.releasedAt === null || v.releasedAt > t) this.releaseVoice(v, t, true);
    }
  }

  dispose() {
    this.allNotesOff(this.ctx.currentTime, true);
    try {
      this.lfo.stop();
      this.bend.stop();
      this.chorusLfo.stop();
    } catch {
      /* already stopped */
    }
    this.output.disconnect();
  }

  // ---------------------------------------------------------------- internals

  private gc(t: number) {
    if (this.voices.length > 64) this.voices = this.voices.filter((v) => v.endAt > t - 0.1);
    else this.voices = this.voices.filter((v) => v.endAt > t - 0.5);
  }

  private velGain(vel: number, sens: number) {
    return 1 - sens + sens * Math.pow(clamp(vel, 0, 1), 1.4);
  }

  private makeSynthVoice(pitch: number, vel: number, t: number, tag: string): Voice {
    const ctx = this.ctx;
    const s = this.preset.synth;
    const freq = midiToFreq(pitch);
    const mix = ctx.createGain();
    mix.gain.value = 0.32;
    const sources: AudioScheduledSourceNode[] = [];
    const pitchParams: AudioParam[] = [];
    const freqParams: AudioParam[] = [];
    const freqMul: number[] = [];
    const nodes: AudioNode[] = [mix];
    const carriers: OscillatorNode[] = [];

    const addOsc = (o: OscSettings, isCarrier: boolean) => {
      if (!o.on || o.level <= 0) return;
      if (o.wave === 'noise') {
        const n = ctx.createBufferSource();
        n.buffer = shared(ctx).noise;
        n.loop = true;
        const g = ctx.createGain();
        g.gain.value = o.level;
        n.connect(g).connect(mix);
        n.start(t, Math.random() * 1.5);
        sources.push(n);
        nodes.push(g);
        return;
      }
      const uni = Math.max(1, Math.min(5, Math.round(o.unison)));
      const lvl = o.level / Math.sqrt(uni);
      const mul = Math.pow(2, o.octave + o.semi / 12);
      for (let i = 0; i < uni; i++) {
        const osc = ctx.createOscillator();
        if (o.wave === 'pulse') osc.setPeriodicWave(shared(ctx).pulse);
        else osc.type = o.wave;
        osc.frequency.value = freq * mul;
        const spread = uni > 1 ? (i / (uni - 1) - 0.5) * o.spread * 2 : 0;
        osc.detune.value = o.detune + spread;
        this.bend.connect(osc.detune);
        this.lfoPitch.connect(osc.detune);
        const g = ctx.createGain();
        g.gain.value = lvl;
        osc.connect(g).connect(mix);
        osc.start(t);
        sources.push(osc);
        nodes.push(g);
        pitchParams.push(osc.detune);
        freqParams.push(osc.frequency);
        freqMul.push(mul);
        if (isCarrier) carriers.push(osc);
      }
    };
    addOsc(s.osc1, true);
    addOsc(s.osc2, false);
    if (s.sub > 0) {
      const sub = ctx.createOscillator();
      sub.type = 'square';
      sub.frequency.value = freq / 2;
      this.bend.connect(sub.detune);
      this.lfoPitch.connect(sub.detune);
      const g = ctx.createGain();
      g.gain.value = s.sub * 0.6;
      sub.connect(g).connect(mix);
      sub.start(t);
      sources.push(sub);
      nodes.push(g);
      freqParams.push(sub.frequency);
      freqMul.push(0.5);
    }
    if (s.noise > 0) {
      const n = ctx.createBufferSource();
      n.buffer = shared(ctx).noise;
      n.loop = true;
      const g = ctx.createGain();
      g.gain.value = s.noise;
      n.connect(g).connect(mix);
      n.start(t, Math.random() * 1.5);
      sources.push(n);
      nodes.push(g);
    }
    if (s.fm.on && s.fm.index > 0 && carriers.length) {
      const m = ctx.createOscillator();
      m.type = 'sine';
      m.frequency.value = freq * s.fm.ratio;
      this.bend.connect(m.detune);
      const mg = ctx.createGain();
      const idx = s.fm.index * freq * (0.4 + 0.6 * vel);
      mg.gain.setValueAtTime(idx, t);
      mg.gain.setTargetAtTime(idx * 0.12, t + 0.002, Math.max(0.005, s.fm.decay) / 2);
      m.connect(mg);
      carriers.forEach((c) => mg.connect(c.frequency));
      m.start(t);
      sources.push(m);
      nodes.push(mg);
      freqParams.push(m.frequency);
      freqMul.push(s.fm.ratio);
    }

    let last: AudioNode = mix;
    if (s.filter.drive > 0.01) {
      const sh = ctx.createWaveShaper();
      sh.curve = driveCurve(ctx, s.filter.drive);
      const pre = ctx.createGain();
      pre.gain.value = 1 + s.filter.drive * 3;
      mix.connect(pre).connect(sh);
      last = sh;
      nodes.push(pre, sh);
    }
    const filter = ctx.createBiquadFilter();
    filter.type = s.filter.type;
    const kt = Math.pow(2, ((pitch - 60) / 12) * s.filter.keyTrack);
    const base = clamp(s.filter.cutoff * kt * (0.75 + 0.25 * vel + 0.25 * vel * s.filter.envAmt), 20, 20000);
    filter.frequency.value = base;
    filter.Q.value = s.filter.res;
    const envCents = s.filter.envAmt * 4800 * (0.6 + 0.4 * vel);
    if (envCents > 0) applyEnv(filter.detune, s.filterEnv, t, 0, envCents);
    this.lfoFilter.connect(filter.detune);
    last.connect(filter);

    const amp = ctx.createGain();
    const peak = this.velGain(vel, s.velSens);
    applyEnv(amp.gain, s.ampEnv, t, 0, peak);
    filter.connect(amp).connect(this.voiceBus);
    nodes.push(filter, amp);

    // Hard stop if sustain level is 0 and decay finishes (percussive voices)
    const natural = s.ampEnv.s < 0.001 ? t + s.ampEnv.a + s.ampEnv.d * 2.5 + 0.1 : Infinity;
    const v: Voice = {
      pitch, vel, start: t, releasedAt: null, endAt: natural, tag, sources, amp, filter, pitchParams, freqParams, freqMul, nodes,
      sustained: false, peak, ampEnv: s.ampEnv, filterBase: base, filterEnvAmt: envCents, filterEnv: s.filterEnv,
    };
    if (natural !== Infinity) sources.forEach((src) => src.stop(natural));
    this.scheduleCleanup(v);
    return v;
  }

  private makeSampleVoice(pitch: number, vel: number, t: number, tag: string): Voice | null {
    const sp = this.preset.sample!;
    const zones = getZones(sp.set);
    if (!zones) {
      void loadSet(sp.set, this.ctx).catch(() => undefined);
      return null;
    }
    const ctx = this.ctx;
    const z = nearestZone(zones, pitch);
    const src = ctx.createBufferSource();
    src.buffer = z.buffer;
    src.playbackRate.value = Math.pow(2, (pitch - z.pitch) / 12);
    src.detune.value = sp.detune ? (Math.random() - 0.5) * 2 * sp.detune : 0;
    this.bend.connect(src.detune);
    this.lfoPitch.connect(src.detune);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    // Velocity-dependent brightness emulates the missing velocity layers.
    const bright = 0.18 + 0.82 * Math.pow(vel, 1.2);
    filter.frequency.value = clamp(sp.tone * bright * Math.pow(2, (pitch - 60) / 36), 200, 20000);
    filter.Q.value = 0.5;
    this.lfoFilter.connect(filter.detune);
    const amp = ctx.createGain();
    const peak = this.velGain(vel, sp.velSens) * 1.1;
    const env: Envelope = { a: sp.attack, d: 1, s: 1, r: sp.release };
    applyEnv(amp.gain, env, t, 0, peak);
    src.connect(filter).connect(amp).connect(this.voiceBus);
    src.start(t);
    const nodes: AudioNode[] = [filter, amp];
    const sources: AudioScheduledSourceNode[] = [src];
    if (sp.hammer > 0) {
      const n = ctx.createBufferSource();
      n.buffer = shared(ctx).noise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = clamp(midiToFreq(pitch) * 3, 300, 6000);
      bp.Q.value = 2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(sp.hammer * 0.4 * vel, t);
      g.gain.setTargetAtTime(0, t + 0.002, 0.012);
      n.connect(bp).connect(g).connect(amp);
      n.start(t, Math.random());
      n.stop(t + 0.12);
      nodes.push(bp, g);
    }
    const natural = t + z.buffer.duration / src.playbackRate.value + 0.05;
    src.stop(natural);
    const v: Voice = {
      pitch, vel, start: t, releasedAt: null, endAt: natural, tag, sources, amp, filter, pitchParams: [src.detune],
      freqParams: [], freqMul: [], nodes, sustained: false, peak, ampEnv: env,
    };
    this.scheduleCleanup(v);
    return v;
  }

  private releaseVoice(v: Voice, t: number, quick = false) {
    if (v.releasedAt !== null && v.releasedAt <= t) return;
    const r = quick ? Math.min(v.ampEnv.r, 0.08) : Math.max(v.ampEnv.r, 0.005);
    const t0 = Math.max(t, v.start);
    const cur = envValue(v.ampEnv, v.peak, t0 - v.start);
    v.amp.gain.cancelScheduledValues(t0);
    v.amp.gain.setValueAtTime(cur, t0);
    v.amp.gain.setTargetAtTime(0, t0, r / 4);
    if (v.filter && v.filterEnvAmt && v.filterEnv) {
      const fc = envValue(v.filterEnv, v.filterEnvAmt, t0 - v.start);
      v.filter.detune.cancelScheduledValues(t0);
      v.filter.detune.setValueAtTime(fc, t0);
      v.filter.detune.setTargetAtTime(0, t0, Math.max(v.filterEnv.r, 0.01) / 4);
    }
    const end = t0 + r * 1.3 + 0.03;
    if (end < v.endAt) {
      v.sources.forEach((s) => {
        try {
          s.stop(end);
        } catch {
          /* ignore */
        }
      });
      v.endAt = end;
    }
    v.releasedAt = t0;
  }

  private killVoice(v: Voice, t: number) {
    const t0 = Math.max(t, this.ctx.currentTime);
    v.amp.gain.cancelScheduledValues(t0);
    v.amp.gain.setValueAtTime(v.start >= t0 ? 0 : envValue(v.ampEnv, v.peak, t0 - v.start), t0);
    v.amp.gain.linearRampToValueAtTime(0, t0 + 0.012);
    v.sources.forEach((s) => {
      try {
        s.stop(t0 + 0.015);
      } catch {
        /* not started yet */
      }
    });
    v.endAt = t0 + 0.015;
    v.releasedAt = t0;
  }

  private scheduleCleanup(v: Voice) {
    const first = v.sources[0];
    if (!first) return;
    first.onended = () => {
      for (const n of v.nodes) n.disconnect();
      v.sources.forEach((s) => s.disconnect());
      v.endAt = 0;
    };
  }

  // Mono/legato handling with glide.
  private monoNoteOn(pitch: number, vel: number, t: number, tag: string) {
    const s = this.preset.synth;
    this.monoStack = this.monoStack.filter((p) => p !== pitch);
    this.monoStack.push(pitch);
    const cur = this.voices.find((v) => v.tag === tag && v.releasedAt === null && v.endAt > t);
    if (cur && s.glide >= 0) {
      const f = midiToFreq(pitch);
      const tc = Math.max(s.glide, 0.003) / 3;
      cur.freqParams.forEach((p, i) => p.setTargetAtTime(f * cur.freqMul[i], t, tc));
      cur.pitch = pitch;
      return;
    }
    const others = this.voices.filter((v) => v.tag === tag && v.releasedAt === null);
    others.forEach((v) => this.releaseVoice(v, t, true));
    const v = this.makeSynthVoice(pitch, vel, t, tag);
    this.voices.push(v);
  }

  private monoNoteOff(pitch: number, t: number, tag: string) {
    this.monoStack = this.monoStack.filter((p) => p !== pitch);
    const cur = this.voices.find((v) => v.tag === tag && v.releasedAt === null && v.endAt > t);
    if (!cur) return;
    if (this.monoStack.length && tag === 'live') {
      const back = this.monoStack[this.monoStack.length - 1];
      const f = midiToFreq(back);
      const tc = Math.max(this.preset.synth.glide, 0.003) / 3;
      cur.freqParams.forEach((p, i) => p.setTargetAtTime(f * cur.freqMul[i], t, tc));
      cur.pitch = back;
      return;
    }
    if (cur.pitch !== pitch) return;
    if (this.sustain && tag === 'live') cur.sustained = true;
    else this.releaseVoice(cur, t);
  }
}

export function newVoiceId() {
  return ++voiceSeq;
}

export type { SynthParams };
