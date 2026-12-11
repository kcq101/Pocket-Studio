// Drum voice player: triggers rendered drum samples with per-pad pitch,
// start/end, decay, pan, sends, velocity response and choke groups.

import type { PadSettings } from '../state/types';
import { getDrumBuffer, renderDrum } from './drumSynth';
import { clamp } from './shared';

interface Hit {
  src: AudioBufferSourceNode;
  gain: GainNode;
  start: number;
  end: number;
  group: number;
}

export class DrumMachine {
  private hits: Hit[] = [];
  private ctx: BaseAudioContext;
  private out: AudioNode;
  private rev: AudioNode;
  private del: AudioNode;
  constructor(ctx: BaseAudioContext, out: AudioNode, rev: AudioNode, del: AudioNode) {
    this.ctx = ctx;
    this.out = out;
    this.rev = rev;
    this.del = del;
  }

  preload(pads: PadSettings[]) {
    return Promise.all(pads.map((p) => renderDrum(p.sound).catch(() => null)));
  }

  trigger(pad: PadSettings, vel: number, t: number) {
    const buf = getDrumBuffer(pad.sound);
    if (!buf) {
      void renderDrum(pad.sound);
      return;
    }
    const ctx = this.ctx;
    t = Math.max(t, (ctx as AudioContext).currentTime ?? 0);
    this.hits = this.hits.filter((h) => h.end > t - 0.05);
    if (pad.chokeGroup) {
      for (const h of this.hits) {
        if (h.group === pad.chokeGroup && h.end > t) {
          h.gain.gain.cancelScheduledValues(t);
          h.gain.gain.setTargetAtTime(0, t, 0.006);
          try {
            h.src.stop(t + 0.04);
          } catch {
            /* */
          }
          h.end = t + 0.04;
        }
      }
    }
    const rate = Math.pow(2, pad.pitch / 12);
    const startSec = clamp(pad.start, 0, 0.99) * buf.duration;
    const endSec = Math.max(startSec + 0.005, clamp(pad.end, 0.01, 1) * buf.duration);
    const playDur = (endSec - startSec) / rate;
    const decayLen = Math.max(0.01, playDur * clamp(pad.decay, 0.02, 1));
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    const v = 1 - pad.velSens + pad.velSens * Math.pow(clamp(vel, 0, 1), 1.3);
    const peak = pad.volume * v;
    g.gain.setValueAtTime(peak, t);
    if (pad.decay < 0.999) {
      g.gain.setValueAtTime(peak, t + decayLen * 0.4);
      g.gain.linearRampToValueAtTime(0, t + decayLen);
    } else {
      g.gain.setValueAtTime(peak, t + playDur - 0.006);
      g.gain.linearRampToValueAtTime(0, t + playDur);
    }
    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(pad.pan, -1, 1);
    src.connect(g).connect(pan).connect(this.out);
    if (pad.reverb > 0) {
      const s = ctx.createGain();
      s.gain.value = pad.reverb;
      pan.connect(s).connect(this.rev);
    }
    if (pad.delay > 0) {
      const s = ctx.createGain();
      s.gain.value = pad.delay;
      pan.connect(s).connect(this.del);
    }
    const end = t + Math.min(playDur, decayLen) + 0.01;
    src.start(t, startSec);
    src.stop(end);
    src.onended = () => {
      src.disconnect();
      g.disconnect();
      pan.disconnect();
    };
    this.hits.push({ src, gain: g, start: t, end, group: pad.chokeGroup });
  }

  stopAll(t: number) {
    for (const h of this.hits) {
      if (h.start > t) {
        try {
          h.src.stop(t);
        } catch {
          /* */
        }
      }
    }
    this.hits = this.hits.filter((h) => h.start <= t);
  }
}
