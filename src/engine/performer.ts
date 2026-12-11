// Performance layer between touch input and the instrument: chord memory,
// scale lock, and a tempo-synced arpeggiator that follows the shared clock.

import { S } from '../state/store';
import { engine } from './engine';
import { expandChord, snapToScale } from './theory';
import { noteOn, noteOff, recordScheduledNote, isAudioReady } from '../studio';
import { createTimer } from './timer';
import { PPQ } from '../state/types';

const RATE_TICKS: Record<string, number> = { '1/8': PPQ / 2, '1/16': PPQ / 4, '1/8t': PPQ / 3, '1/32': PPQ / 8 };

interface Held {
  base: number;
  pitches: number[];
  vel: number;
  trackId: string;
}

class Performer {
  private held = new Map<number | string, Held>();
  private arpPool: { pitch: number; vel: number; order: number }[] = [];
  private arpIndex = 0;
  private arpNextTime = 0;
  private arpTrack = '';
  private orderSeq = 0;
  private latched = false;
  private timer = createTimer(() => this.arpTick());
  private arpRunning = false;
  /** listeners for UI key lighting (pitches currently sounding by the performer) */
  private listeners = new Set<(pitches: Set<number>) => void>();

  private sounding(): Set<number> {
    const s = new Set<number>();
    for (const h of this.held.values()) h.pitches.forEach((p) => s.add(p));
    return s;
  }

  onChange(l: (p: Set<number>) => void) {
    this.listeners.add(l);
    return () => { this.listeners.delete(l); };
  }

  private emit() {
    const s = this.sounding();
    this.listeners.forEach((l) => l(s));
  }

  press(id: number | string, pitch: number, vel: number) {
    if (!isAudioReady()) return;
    const st = S();
    const trackId = st.ui.selectedTrackId;
    const kb = st.kb;
    const key = st.project.key;
    let base = pitch;
    if (kb.scaleLock) base = snapToScale(pitch, key.root, key.scale);
    const pitches = expandChord(base, kb.chord, key.root, key.scale).filter((p) => p >= 0 && p <= 127);
    this.release(id);
    this.held.set(id, { base, pitches, vel, trackId });
    if (kb.arp.on) {
      if (this.latched && kb.arp.latch && this.liveCount() === 1) {
        this.arpPool = [];
      }
      for (const p of pitches) this.arpPool.push({ pitch: p, vel, order: this.orderSeq++ });
      this.latched = kb.arp.latch;
      this.startArp(trackId);
    } else {
      pitches.forEach((p) => noteOn(trackId, p, vel));
    }
    this.emit();
  }

  private liveCount() {
    return this.held.size;
  }

  release(id: number | string) {
    const h = this.held.get(id);
    if (!h) return;
    this.held.delete(id);
    const kb = S().kb;
    if (kb.arp.on) {
      if (!kb.arp.latch) {
        for (const p of h.pitches) {
          const i = this.arpPool.findIndex((x) => x.pitch === p);
          if (i >= 0) this.arpPool.splice(i, 1);
        }
        if (!this.arpPool.length) this.stopArp();
      }
    } else {
      // don't release a pitch still held by another finger
      const still = this.sounding();
      h.pitches.forEach((p) => {
        if (!still.has(p)) noteOff(h.trackId, p);
      });
    }
    this.emit();
  }

  releaseAll() {
    for (const id of [...this.held.keys()]) this.release(id);
    this.arpPool = [];
    this.stopArp();
  }

  setArpEnabled(on: boolean) {
    if (!on) {
      this.arpPool = [];
      this.stopArp();
    }
  }

  private startArp(trackId: string) {
    this.arpTrack = trackId;
    if (this.arpRunning) return;
    this.arpRunning = true;
    this.arpIndex = 0;
    const ctx = engine.ctx;
    const stepT = RATE_TICKS[S().kb.arp.rate] ?? PPQ / 4;
    if (engine.playing) {
      // align to the shared clock grid
      const now = ctx.currentTime + 0.01;
      const { tick } = engine.tickAt(now);
      const next = Math.ceil(tick / stepT) * stepT;
      this.arpNextTime = now + (next - tick) * engine.secondsPerTick;
    } else this.arpNextTime = ctx.currentTime + 0.005;
    this.timer.start();
    this.arpTick();
  }

  private stopArp() {
    this.arpRunning = false;
    this.timer.stop();
    this.latched = false;
  }

  private order(): number[] {
    const kb = S().kb;
    const base = [...this.arpPool];
    const sorted = kb.arp.mode === 'order' ? base.sort((a, b) => a.order - b.order) : base.sort((a, b) => a.pitch - b.pitch);
    const out: number[] = [];
    for (let o = 0; o < Math.max(1, kb.arp.octaves); o++) sorted.forEach((x) => out.push(x.pitch + 12 * o));
    return out;
  }

  private arpTick() {
    if (!this.arpRunning || !this.arpPool.length) return;
    const ctx = engine.ctx;
    const kb = S().kb;
    const stepT = RATE_TICKS[kb.arp.rate] ?? PPQ / 4;
    const stepSec = stepT * engine.secondsPerTick;
    const horizon = ctx.currentTime + 0.08;
    const inst = engine.instrumentFor(this.arpTrack);
    let guard = 0;
    while (this.arpNextTime < horizon && guard++ < 8) {
      const seq = this.order();
      if (!seq.length) break;
      let pitch: number;
      if (kb.arp.mode === 'random') pitch = seq[Math.floor(Math.random() * seq.length)];
      else if (kb.arp.mode === 'down') pitch = seq[seq.length - 1 - (this.arpIndex % seq.length)];
      else if (kb.arp.mode === 'updown') {
        const n = seq.length;
        const cyc = Math.max(1, 2 * n - 2);
        const i = this.arpIndex % cyc;
        pitch = seq[i < n ? i : cyc - i];
      } else pitch = seq[this.arpIndex % seq.length];
      this.arpIndex++;
      const vel = this.arpPool[0]?.vel ?? 0.8;
      const t = Math.max(this.arpNextTime, ctx.currentTime);
      const dur = stepSec * kb.arp.gate;
      if (inst) {
        inst.noteOn(pitch, vel, t, 'arp');
        inst.noteOff(pitch, t + dur, 'arp');
      }
      recordScheduledNote(this.arpTrack, pitch, vel, t, dur);
      this.arpNextTime += stepSec;
    }
  }
}

export const performer = new Performer();
