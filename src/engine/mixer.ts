// Mixer graph: per-track channel strips, send effects (reverb, delay) and the
// master bus. Constructed against any BaseAudioContext so the offline WAV
// export uses the very same signal path as live playback.

import type { MasterSettings, Project, Track } from '../state/types';
import { clamp, faderGain, driveCurve } from './shared';

function makeIR(ctx: BaseAudioContext, seconds: number, damp: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(sr * seconds));
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    const pre = Math.floor(sr * 0.012);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      // one-pole lowpass that closes over time = high-frequency damping
      const a = 0.15 + 0.8 * (1 - damp) * (1 - t);
      lp = lp + a * ((Math.random() * 2 - 1) - lp);
      const decay = Math.pow(1 - t, 2.2 + damp * 1.5);
      d[i] = i < pre ? 0 : lp * decay * (i < pre * 2 ? (i - pre) / pre : 1);
    }
    // a few early reflections
    for (let k = 0; k < 6; k++) {
      const idx = pre + Math.floor(sr * (0.004 + Math.random() * 0.03));
      if (idx < len) d[idx] += (Math.random() - 0.3) * 0.6;
    }
  }
  return buf;
}

const irCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
function getIR(ctx: BaseAudioContext, size: number, damp: number) {
  let m = irCache.get(ctx);
  if (!m) irCache.set(ctx, (m = new Map()));
  const key = `${size.toFixed(2)}:${damp.toFixed(2)}`;
  let b = m.get(key);
  if (!b) m.set(key, (b = makeIR(ctx, 0.6 + size * 4.4, damp)));
  return b;
}

const DELAY_BEATS: Record<MasterSettings['delay']['time'], number> = {
  '1/16': 0.25, '1/8': 0.5, '1/8d': 0.75, '1/4': 1, '1/4d': 1.5,
};

export class Strip {
  readonly input: GainNode;
  private low: BiquadFilterNode;
  private mid: BiquadFilterNode;
  private high: BiquadFilterNode;
  private filt: BiquadFilterNode;
  private drive: WaveShaperNode;
  private driveIn: GainNode;
  private comp: DynamicsCompressorNode;
  private compMakeup: GainNode;
  private pan: StereoPannerNode;
  private fader: GainNode;
  private muteGain: GainNode;
  readonly meterL: AnalyserNode;
  readonly meterR: AnalyserNode;
  readonly out: GainNode;
  readonly revSend: GainNode;
  readonly delSend: GainNode;
  private lastDrive = -1;
  private ctx: BaseAudioContext;

  constructor(ctx: BaseAudioContext, bus: AudioNode, rev: AudioNode, del: AudioNode, metering: boolean) {
    this.ctx = ctx;
    const c = ctx;
    this.input = c.createGain();
    this.driveIn = c.createGain();
    this.drive = c.createWaveShaper();
    this.low = c.createBiquadFilter();
    this.low.type = 'lowshelf';
    this.low.frequency.value = 180;
    this.mid = c.createBiquadFilter();
    this.mid.type = 'peaking';
    this.mid.frequency.value = 1200;
    this.mid.Q.value = 0.8;
    this.high = c.createBiquadFilter();
    this.high.type = 'highshelf';
    this.high.frequency.value = 5000;
    this.filt = c.createBiquadFilter();
    this.filt.type = 'allpass';
    this.comp = c.createDynamicsCompressor();
    this.compMakeup = c.createGain();
    this.pan = c.createStereoPanner();
    this.fader = c.createGain();
    this.muteGain = c.createGain();
    this.out = c.createGain();
    this.input.connect(this.driveIn).connect(this.drive).connect(this.low).connect(this.mid).connect(this.high)
      .connect(this.filt).connect(this.comp).connect(this.compMakeup).connect(this.pan).connect(this.fader)
      .connect(this.muteGain).connect(this.out);
    this.out.connect(bus);
    this.revSend = c.createGain();
    this.delSend = c.createGain();
    this.muteGain.connect(this.revSend).connect(rev);
    this.muteGain.connect(this.delSend).connect(del);
    const split = c.createChannelSplitter(2);
    this.meterL = c.createAnalyser();
    this.meterR = c.createAnalyser();
    this.meterL.fftSize = this.meterR.fftSize = 256;
    if (metering) {
      this.out.connect(split);
      split.connect(this.meterL, 0);
      split.connect(this.meterR, 1);
    }
  }

  apply(t: Track, audible: boolean, now: number) {
    const tc = 0.015;
    this.fader.gain.setTargetAtTime(faderGain(t.volume), now, tc);
    this.pan.pan.setTargetAtTime(clamp(t.pan, -1, 1), now, tc);
    this.muteGain.gain.setTargetAtTime(audible ? 1 : 0, now, 0.008);
    this.revSend.gain.setTargetAtTime(t.sends.reverb, now, tc);
    this.delSend.gain.setTargetAtTime(t.sends.delay, now, tc);
    this.low.gain.setTargetAtTime(t.fx.eq.low, now, tc);
    this.mid.gain.setTargetAtTime(t.fx.eq.mid, now, tc);
    this.high.gain.setTargetAtTime(t.fx.eq.high, now, tc);
    const f = t.fx.filter;
    if (Math.abs(f) < 0.02) {
      this.filt.type = 'allpass';
      this.filt.frequency.setTargetAtTime(1000, now, tc);
    } else if (f < 0) {
      this.filt.type = 'lowpass';
      this.filt.Q.value = 1.2;
      this.filt.frequency.setTargetAtTime(20000 * Math.pow(2, f * 9), now, tc);
    } else {
      this.filt.type = 'highpass';
      this.filt.Q.value = 1.2;
      this.filt.frequency.setTargetAtTime(20 * Math.pow(2, f * 9), now, tc);
    }
    const cmp = t.fx.comp;
    this.comp.threshold.setTargetAtTime(-cmp * 30, now, tc);
    this.comp.ratio.setTargetAtTime(1 + cmp * 7, now, tc);
    this.comp.knee.value = 8;
    this.comp.attack.value = 0.006;
    this.comp.release.value = 0.15;
    this.compMakeup.gain.setTargetAtTime(1 + cmp * 1.2, now, tc);
    if (this.lastDrive !== t.fx.drive) {
      this.lastDrive = t.fx.drive;
      if (t.fx.drive > 0.01) {
        this.drive.curve = driveCurve(this.ctx, t.fx.drive);
        this.driveIn.gain.setTargetAtTime(1 + t.fx.drive * 2, now, tc);
      } else {
        this.drive.curve = null;
        this.driveIn.gain.setTargetAtTime(1, now, tc);
      }
    }
  }

  dispose() {
    this.out.disconnect();
    this.revSend.disconnect();
    this.delSend.disconnect();
  }
}

export class MixerGraph {
  readonly ctx: BaseAudioContext;
  readonly masterIn: GainNode;
  readonly reverbIn: GainNode;
  readonly delayIn: GainNode;
  readonly masterOut: GainNode;
  readonly meterL: AnalyserNode;
  readonly meterR: AnalyserNode;
  /** Post-master tap for resampling/recording */
  readonly tap: GainNode;
  private convolver: ConvolverNode;
  private revReturn: GainNode;
  private delayL: DelayNode;
  private delayR: DelayNode;
  private delayFb: GainNode;
  private delayTone: BiquadFilterNode;
  private delReturn: GainNode;
  private mLow: BiquadFilterNode;
  private mMid: BiquadFilterNode;
  private mHigh: BiquadFilterNode;
  private mComp: DynamicsCompressorNode;
  private limiter: DynamicsCompressorNode;
  private mGain: GainNode;
  readonly strips = new Map<string, Strip>();
  private irKey = '';
  private metering: boolean;

  constructor(ctx: BaseAudioContext, destination: AudioNode, metering = true) {
    this.ctx = ctx;
    this.metering = metering;
    const c = ctx;
    this.masterIn = c.createGain();
    this.reverbIn = c.createGain();
    this.delayIn = c.createGain();
    this.masterOut = c.createGain();
    this.tap = c.createGain();

    // Reverb
    this.convolver = c.createConvolver();
    this.revReturn = c.createGain();
    const revHp = c.createBiquadFilter();
    revHp.type = 'highpass';
    revHp.frequency.value = 150;
    this.reverbIn.connect(revHp).connect(this.convolver).connect(this.revReturn).connect(this.masterIn);

    // Stereo ping-pong delay
    this.delayL = c.createDelay(3);
    this.delayR = c.createDelay(3);
    this.delayFb = c.createGain();
    this.delayTone = c.createBiquadFilter();
    this.delayTone.type = 'lowpass';
    this.delReturn = c.createGain();
    const merger = c.createChannelMerger(2);
    const inMono = c.createGain();
    inMono.channelCount = 1;
    inMono.channelCountMode = 'explicit';
    this.delayIn.connect(inMono).connect(this.delayTone).connect(this.delayL);
    this.delayL.connect(this.delayR);
    this.delayR.connect(this.delayFb).connect(this.delayTone);
    this.delayL.connect(merger, 0, 0);
    this.delayR.connect(merger, 0, 1);
    merger.connect(this.delReturn).connect(this.masterIn);

    // Master chain: EQ -> glue compressor -> limiter -> gain
    this.mLow = c.createBiquadFilter();
    this.mLow.type = 'lowshelf';
    this.mLow.frequency.value = 120;
    this.mMid = c.createBiquadFilter();
    this.mMid.type = 'peaking';
    this.mMid.frequency.value = 1500;
    this.mMid.Q.value = 0.7;
    this.mHigh = c.createBiquadFilter();
    this.mHigh.type = 'highshelf';
    this.mHigh.frequency.value = 6000;
    this.mComp = c.createDynamicsCompressor();
    this.limiter = c.createDynamicsCompressor();
    this.limiter.threshold.value = -1.5;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.08;
    this.mGain = c.createGain();
    this.masterIn.connect(this.mLow).connect(this.mMid).connect(this.mHigh).connect(this.mComp).connect(this.mGain)
      .connect(this.limiter).connect(this.masterOut);
    this.masterOut.connect(destination);
    this.masterOut.connect(this.tap);

    const split = c.createChannelSplitter(2);
    this.meterL = c.createAnalyser();
    this.meterR = c.createAnalyser();
    this.meterL.fftSize = this.meterR.fftSize = 512;
    if (metering) {
      this.masterOut.connect(split);
      split.connect(this.meterL, 0);
      split.connect(this.meterR, 1);
    }
  }

  strip(trackId: string): Strip {
    let s = this.strips.get(trackId);
    if (!s) {
      s = new Strip(this.ctx, this.masterIn, this.reverbIn, this.delayIn, this.metering);
      this.strips.set(trackId, s);
    }
    return s;
  }

  sync(p: Project) {
    const now = this.ctx.currentTime;
    const ids = new Set(p.tracks.map((t) => t.id));
    for (const [id, s] of this.strips) {
      if (!ids.has(id)) {
        s.dispose();
        this.strips.delete(id);
      }
    }
    const anySolo = p.tracks.some((t) => t.solo);
    for (const t of p.tracks) {
      const audible = anySolo ? t.solo : !t.mute;
      this.strip(t.id).apply(t, audible, now);
    }
    this.applyMaster(p.master, p.bpm, now);
  }

  applyMaster(m: MasterSettings, bpm: number, now: number) {
    const tc = 0.02;
    this.mGain.gain.setTargetAtTime(faderGain(m.volume), now, tc);
    this.mLow.gain.setTargetAtTime(m.eq.low, now, tc);
    this.mMid.gain.setTargetAtTime(m.eq.mid, now, tc);
    this.mHigh.gain.setTargetAtTime(m.eq.high, now, tc);
    this.mComp.threshold.setTargetAtTime(-6 - m.comp * 24, now, tc);
    this.mComp.ratio.setTargetAtTime(1.5 + m.comp * 4, now, tc);
    this.mComp.attack.value = 0.01;
    this.mComp.release.value = 0.2;
    const key = `${m.reverb.size.toFixed(2)}:${m.reverb.damp.toFixed(2)}`;
    if (key !== this.irKey) {
      this.irKey = key;
      this.convolver.buffer = getIR(this.ctx, m.reverb.size, m.reverb.damp);
    }
    this.revReturn.gain.setTargetAtTime(m.reverb.level, now, tc);
    const dt = (60 / bpm) * DELAY_BEATS[m.delay.time];
    this.delayL.delayTime.setTargetAtTime(Math.min(dt, 2.9), now, 0.05);
    this.delayR.delayTime.setTargetAtTime(Math.min(dt, 2.9), now, 0.05);
    this.delayFb.gain.setTargetAtTime(clamp(m.delay.feedback, 0, 0.92), now, tc);
    this.delayTone.frequency.setTargetAtTime(800 + m.delay.tone * 9000, now, tc);
    this.delReturn.gain.setTargetAtTime(m.delay.level, now, tc);
  }
}

/** Peak level 0..1 of an analyser (time-domain). */
const tmp = new Float32Array(512);
export function peakOf(a: AnalyserNode): number {
  const n = a.fftSize;
  const buf = n <= tmp.length ? tmp.subarray(0, n) : new Float32Array(n);
  a.getFloatTimeDomainData(buf);
  let p = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.abs(buf[i]);
    if (v > p) p = v;
  }
  return p;
}
