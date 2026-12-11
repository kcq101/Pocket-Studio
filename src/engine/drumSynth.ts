// Original drum sample generation. Every drum sound in Pocket Studio is
// synthesised from scratch at load time (OfflineAudioContext) into an
// AudioBuffer and then played back as a sample, so pads support sample
// start/end, pitch and decay exactly like a sampler.

type Gen = (c: OfflineAudioContext, out: AudioNode) => void;

const SR = 44100;

function noiseBuf(c: BaseAudioContext, dur: number) {
  const len = Math.ceil(dur * c.sampleRate);
  const b = c.createBuffer(1, len, c.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

function noise(c: OfflineAudioContext, dur: number) {
  const n = c.createBufferSource();
  n.buffer = noiseBuf(c, dur);
  n.start(0);
  return n;
}

function env(c: OfflineAudioContext, peak: number, decay: number, attack = 0.0008, hold = 0) {
  const g = c.createGain();
  g.gain.setValueAtTime(0, 0);
  g.gain.linearRampToValueAtTime(peak, attack);
  if (hold) g.gain.setValueAtTime(peak, attack + hold);
  g.gain.setTargetAtTime(0, attack + hold, decay / 4);
  return g;
}

function filt(c: OfflineAudioContext, type: BiquadFilterType, f: number, q = 0.7) {
  const b = c.createBiquadFilter();
  b.type = type;
  b.frequency.value = f;
  b.Q.value = q;
  return b;
}

function shaper(c: OfflineAudioContext, k: number) {
  const s = c.createWaveShaper();
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(k * x) / Math.tanh(k);
  }
  s.curve = curve;
  return s;
}

function osc(c: OfflineAudioContext, type: OscillatorType, f: number) {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.value = f;
  o.start(0);
  return o;
}

// ------------------------------------------------------------------ voices

interface KickP { f0: number; f1: number; sweep: number; decay: number; click?: number; drive?: number; noise?: number; tone?: number }
const kick = (p: KickP): Gen => (c, out) => {
  const o = osc(c, 'sine', p.f0);
  o.frequency.setValueAtTime(p.f0, 0);
  o.frequency.exponentialRampToValueAtTime(p.f1, p.sweep);
  const g = env(c, 1, p.decay, 0.001, p.decay * 0.15);
  let node: AudioNode = o.connect(g);
  if (p.drive) node = node.connect(shaper(c, p.drive));
  if (p.tone) node = node.connect(filt(c, 'lowpass', p.tone));
  node.connect(out);
  if (p.click) {
    const n = noise(c, 0.02);
    n.connect(filt(c, 'highpass', 1500)).connect(env(c, p.click, 0.006)).connect(out);
    const t = osc(c, 'triangle', 1600);
    t.frequency.exponentialRampToValueAtTime(300, 0.01);
    t.connect(env(c, p.click * 0.5, 0.008)).connect(out);
  }
  if (p.noise) {
    noise(c, p.decay).connect(filt(c, 'lowpass', 400)).connect(env(c, p.noise, p.decay * 0.4)).connect(out);
  }
};

interface SnareP { tone: number; tone2?: number; toneDecay: number; noiseDecay: number; hp: number; lp?: number; noiseLvl?: number; snap?: number; drive?: number }
const snare = (p: SnareP): Gen => (c, out) => {
  const bus = c.createGain();
  [p.tone, p.tone2 ?? p.tone * 1.48].forEach((f, i) => {
    const o = osc(c, 'triangle', f * 1.3);
    o.frequency.exponentialRampToValueAtTime(f, 0.02);
    o.connect(env(c, i ? 0.35 : 0.6, p.toneDecay)).connect(bus);
  });
  let n: AudioNode = noise(c, p.noiseDecay * 2).connect(filt(c, 'highpass', p.hp));
  if (p.lp) n = n.connect(filt(c, 'lowpass', p.lp));
  n.connect(env(c, p.noiseLvl ?? 0.8, p.noiseDecay)).connect(bus);
  if (p.snap) noise(c, 0.02).connect(filt(c, 'bandpass', 4000, 1)).connect(env(c, p.snap, 0.01)).connect(bus);
  if (p.drive) bus.connect(shaper(c, p.drive)).connect(out);
  else bus.connect(out);
};

interface ClapP { decay: number; f: number; q?: number; bursts?: number; spread?: number; lvl?: number }
const clap = (p: ClapP): Gen => (c, out) => {
  const n = noise(c, p.decay * 3 + 0.1);
  const bp = filt(c, 'bandpass', p.f, p.q ?? 1.2);
  const g = c.createGain();
  g.gain.setValueAtTime(0, 0);
  const bursts = p.bursts ?? 3;
  const sp = p.spread ?? 0.011;
  for (let i = 0; i < bursts; i++) {
    const t = i * sp;
    g.gain.setValueAtTime(p.lvl ?? 1, t);
    g.gain.setTargetAtTime(0.05, t + 0.001, 0.003);
  }
  const t = bursts * sp;
  g.gain.setValueAtTime(p.lvl ?? 1, t);
  g.gain.setTargetAtTime(0, t, p.decay / 4);
  n.connect(bp).connect(g).connect(out);
};

interface HatP { decay: number; hp: number; metal?: number; noiseLvl?: number; base?: number; bp?: number }
const METAL = [1, 1.342, 1.2312, 1.6532, 1.9523, 2.1523];
const hat = (p: HatP): Gen => (c, out) => {
  const bus = c.createGain();
  const base = p.base ?? 205;
  if (p.metal ?? 1) {
    const m = c.createGain();
    m.gain.value = (p.metal ?? 1) * 0.25;
    METAL.forEach((r) => osc(c, 'square', base * r * 1.0).connect(m));
    m.connect(filt(c, 'bandpass', p.bp ?? 10000, 0.8)).connect(bus);
  }
  if (p.noiseLvl) noise(c, p.decay * 3).connect(filt(c, 'bandpass', p.bp ?? 9000, 0.6)).connect(gainN(c, p.noiseLvl)).connect(bus);
  bus.connect(filt(c, 'highpass', p.hp)).connect(env(c, 1, p.decay, 0.0005)).connect(out);
};

function gainN(c: BaseAudioContext, v: number) {
  const g = c.createGain();
  g.gain.value = v;
  return g;
}

interface TomP { f: number; decay: number; sweep?: number; noise?: number; harm?: number; drive?: number }
const tom = (p: TomP): Gen => (c, out) => {
  const o = osc(c, 'sine', p.f * (p.sweep ?? 1.6));
  o.frequency.exponentialRampToValueAtTime(p.f, 0.05);
  let node: AudioNode = o.connect(env(c, 0.95, p.decay));
  if (p.drive) node = node.connect(shaper(c, p.drive));
  node.connect(out);
  if (p.harm) {
    const o2 = osc(c, 'sine', p.f * 2.3);
    o2.frequency.exponentialRampToValueAtTime(p.f * 1.58, 0.05);
    o2.connect(env(c, p.harm, p.decay * 0.6)).connect(out);
  }
  if (p.noise) noise(c, 0.2).connect(filt(c, 'bandpass', p.f * 4, 1)).connect(env(c, p.noise, 0.05)).connect(out);
};

const cowbell = (f = 540, decay = 0.35): Gen => (c, out) => {
  const m = c.createGain();
  m.gain.value = 0.4;
  osc(c, 'square', f).connect(m);
  osc(c, 'square', f * 1.48).connect(m);
  m.connect(filt(c, 'bandpass', f * 1.9, 2.5)).connect(env(c, 1, decay, 0.0005, 0.01)).connect(out);
};

const rim = (f = 1700, decay = 0.04): Gen => (c, out) => {
  osc(c, 'triangle', f).connect(filt(c, 'highpass', 600)).connect(env(c, 1, decay)).connect(out);
  noise(c, 0.03).connect(filt(c, 'bandpass', 3500, 2)).connect(env(c, 0.5, 0.012)).connect(out);
};

const clave = (f = 2500, decay = 0.08): Gen => (c, out) => {
  osc(c, 'sine', f).connect(env(c, 1, decay)).connect(out);
};

interface CymP { decay: number; hp: number; base?: number; noise?: number; bell?: number }
const cymbal = (p: CymP): Gen => (c, out) => {
  const bus = c.createGain();
  const m = c.createGain();
  m.gain.value = 0.22;
  METAL.forEach((r) => osc(c, 'square', (p.base ?? 300) * r).connect(m));
  m.connect(filt(c, 'bandpass', 7500, 0.5)).connect(bus);
  noise(c, p.decay * 3).connect(filt(c, 'highpass', 5000)).connect(gainN(c, p.noise ?? 0.6)).connect(bus);
  if (p.bell) {
    const b = osc(c, 'sine', 2400);
    b.connect(env(c, p.bell, p.decay * 0.5)).connect(out);
    osc(c, 'sine', 3550).connect(env(c, p.bell * 0.5, p.decay * 0.4)).connect(out);
  }
  bus.connect(filt(c, 'highpass', p.hp)).connect(env(c, 0.9, p.decay, 0.002)).connect(out);
};

const conga = (f: number, decay = 0.25, slap = 0.2): Gen => (c, out) => {
  const o = osc(c, 'sine', f * 1.25);
  o.frequency.exponentialRampToValueAtTime(f, 0.02);
  o.connect(env(c, 1, decay)).connect(out);
  noise(c, 0.05).connect(filt(c, 'bandpass', f * 5, 1.5)).connect(env(c, slap, 0.015)).connect(out);
};

const shaker = (decay = 0.08, hp = 6000, att = 0.02): Gen => (c, out) => {
  const g = c.createGain();
  g.gain.setValueAtTime(0, 0);
  g.gain.linearRampToValueAtTime(0.8, att);
  g.gain.setTargetAtTime(0, att, decay / 4);
  noise(c, decay * 3 + att).connect(filt(c, 'highpass', hp)).connect(g).connect(out);
};

const tamb = (): Gen => (c, out) => {
  const bus = c.createGain();
  [5200, 7100, 8800, 10300].forEach((f) => osc(c, 'square', f).connect(gainN(c, 0.12)).connect(bus));
  noise(c, 0.4).connect(gainN(c, 0.5)).connect(bus);
  bus.connect(filt(c, 'highpass', 6000)).connect(env(c, 1, 0.18, 0.001)).connect(out);
};

interface FmP { f: number; ratio: number; index: number; decay: number; idxDecay?: number; lp?: number }
const fmHit = (p: FmP): Gen => (c, out) => {
  const car = osc(c, 'sine', p.f);
  const mod = osc(c, 'sine', p.f * p.ratio);
  const mg = c.createGain();
  mg.gain.setValueAtTime(p.f * p.index, 0);
  mg.gain.setTargetAtTime(0, 0.001, (p.idxDecay ?? p.decay * 0.5) / 4);
  mod.connect(mg).connect(car.frequency);
  let n: AudioNode = car.connect(env(c, 0.9, p.decay));
  if (p.lp) n = n.connect(filt(c, 'lowpass', p.lp));
  n.connect(out);
};

const zap = (f0 = 3000, f1 = 80, decay = 0.15): Gen => (c, out) => {
  const o = osc(c, 'sawtooth', f0);
  o.frequency.exponentialRampToValueAtTime(f1, decay);
  o.connect(filt(c, 'lowpass', 5000)).connect(env(c, 0.6, decay)).connect(out);
};

const bass808 = (f: number, decay: number, drive = 1.5): Gen => (c, out) => {
  const o = osc(c, 'sine', f * 2.2);
  o.frequency.setValueAtTime(f * 2.2, 0);
  o.frequency.exponentialRampToValueAtTime(f, 0.06);
  o.connect(env(c, 0.9, decay, 0.001, 0.1)).connect(shaper(c, drive)).connect(filt(c, 'lowpass', 3000)).connect(out);
};

const metalClang = (f: number, decay: number, ratios = [1, 2.76, 5.4, 8.93]): Gen => (c, out) => {
  ratios.forEach((r, i) => {
    const o = osc(c, 'sine', f * r);
    o.connect(env(c, 0.5 / (i + 1), decay / (1 + i * 0.4))).connect(out);
  });
  noise(c, 0.05).connect(filt(c, 'highpass', 3000)).connect(env(c, 0.4, 0.02)).connect(out);
};

const crushNoise = (decay: number, f: number): Gen => (c, out) => {
  // Sample-and-hold style stepped noise (bit-crushed character)
  const len = Math.ceil((decay * 3 + 0.05) * c.sampleRate);
  const b = c.createBuffer(1, len, c.sampleRate);
  const d = b.getChannelData(0);
  const hold = Math.max(1, Math.round(c.sampleRate / f));
  let v = 0;
  for (let i = 0; i < len; i++) {
    if (i % hold === 0) v = Math.round((Math.random() * 2 - 1) * 4) / 4;
    d[i] = v;
  }
  const s = c.createBufferSource();
  s.buffer = b;
  s.start(0);
  s.connect(env(c, 0.7, decay)).connect(out);
};

const scrape = (decay = 0.5): Gen => (c, out) => {
  const n = noise(c, decay * 3);
  const bp = filt(c, 'bandpass', 800, 6);
  bp.frequency.setValueAtTime(400, 0);
  bp.frequency.exponentialRampToValueAtTime(5000, decay);
  n.connect(bp).connect(env(c, 1.6, decay, 0.03)).connect(out);
};

const reverseSwell = (decay = 0.6): Gen => (c, out) => {
  const n = noise(c, decay + 0.05);
  const g = c.createGain();
  g.gain.setValueAtTime(0, 0);
  g.gain.exponentialRampToValueAtTime(0.01, 0.01);
  g.gain.exponentialRampToValueAtTime(0.8, decay);
  g.gain.linearRampToValueAtTime(0, decay + 0.02);
  const lp = filt(c, 'lowpass', 400, 3);
  lp.frequency.exponentialRampToValueAtTime(9000, decay);
  n.connect(lp).connect(g).connect(out);
};

const blip = (f: number, decay = 0.08, type: OscillatorType = 'square'): Gen => (c, out) => {
  osc(c, type, f).connect(filt(c, 'lowpass', 6000)).connect(env(c, 0.45, decay)).connect(out);
};

const vocalChop = (f: number, formant: number): Gen => (c, out) => {
  const o = osc(c, 'sawtooth', f);
  const bus = c.createGain();
  [formant, formant * 1.9, formant * 3.1].forEach((ff, i) => o.connect(filt(c, 'bandpass', ff, 8)).connect(gainN(c, 1 / (i + 1))).connect(bus));
  bus.connect(env(c, 2.2, 0.18, 0.01, 0.08)).connect(out);
};

// ---------------------------------------------------------------- library

export interface DrumSoundDef {
  id: string;
  name: string;
  dur: number;
  gen: Gen;
  gain?: number;
}

const S = (id: string, name: string, dur: number, gen: Gen, gain = 1): DrumSoundDef => ({ id, name, dur, gen, gain });

export const DRUM_SOUNDS: DrumSoundDef[] = [
  // Classic analog (TR-style circuits re-imagined)
  S('analog.kick', 'Kick', 0.9, kick({ f0: 160, f1: 48, sweep: 0.08, decay: 0.55, click: 0.25 })),
  S('analog.kick2', 'Kick Long', 1.6, kick({ f0: 140, f1: 44, sweep: 0.1, decay: 1.2, click: 0.15 })),
  S('analog.snare', 'Snare', 0.5, snare({ tone: 185, toneDecay: 0.12, noiseDecay: 0.18, hp: 1800, snap: 0.3 })),
  S('analog.clap', 'Clap', 0.6, clap({ decay: 0.22, f: 1100 })),
  S('analog.ch', 'Closed Hat', 0.25, hat({ decay: 0.05, hp: 7000 })),
  S('analog.oh', 'Open Hat', 0.9, hat({ decay: 0.4, hp: 7000 })),
  S('analog.lt', 'Low Tom', 0.8, tom({ f: 95, decay: 0.45, noise: 0.1 })),
  S('analog.mt', 'Mid Tom', 0.7, tom({ f: 140, decay: 0.38, noise: 0.1 })),
  S('analog.ht', 'Hi Tom', 0.6, tom({ f: 200, decay: 0.3, noise: 0.1 })),
  S('analog.rim', 'Rimshot', 0.15, rim()),
  S('analog.cb', 'Cowbell', 0.6, cowbell()),
  S('analog.cym', 'Cymbal', 2.2, cymbal({ decay: 1.6, hp: 5000 })),
  S('analog.clave', 'Clave', 0.2, clave()),
  S('analog.conga', 'Conga', 0.5, conga(320, 0.25)),
  S('analog.maracas', 'Maracas', 0.12, shaker(0.04, 7000, 0.005)),
  S('analog.zap', 'Zap', 0.25, zap()),

  // Vintage hip-hop (gritty, dusty, sampled-from-vinyl character)
  S('hiphop.kick', 'Dusty Kick', 0.6, kick({ f0: 120, f1: 52, sweep: 0.05, decay: 0.35, click: 0.4, drive: 2.2, tone: 2500, noise: 0.15 })),
  S('hiphop.kick2', 'Boom Kick', 1.0, kick({ f0: 110, f1: 45, sweep: 0.07, decay: 0.7, click: 0.2, drive: 1.6, tone: 1800 })),
  S('hiphop.snare', 'Crack Snare', 0.45, snare({ tone: 210, toneDecay: 0.09, noiseDecay: 0.2, hp: 900, lp: 7000, snap: 0.4, drive: 2.5 })),
  S('hiphop.snare2', 'Fat Snare', 0.55, snare({ tone: 170, toneDecay: 0.14, noiseDecay: 0.28, hp: 600, lp: 5000, noiseLvl: 1, drive: 1.8 })),
  S('hiphop.ch', 'Tight Hat', 0.2, hat({ decay: 0.04, hp: 6000, metal: 0.5, noiseLvl: 0.6 })),
  S('hiphop.oh', 'Loose Hat', 0.6, hat({ decay: 0.25, hp: 5500, metal: 0.5, noiseLvl: 0.6 })),
  S('hiphop.rim', 'Side Stick', 0.15, rim(1400, 0.05)),
  S('hiphop.clap', 'Room Clap', 0.6, clap({ decay: 0.3, f: 1300, spread: 0.014 })),
  S('hiphop.shaker', 'Shaker', 0.2, shaker(0.07, 5000, 0.02)),
  S('hiphop.tamb', 'Tambourine', 0.5, tamb()),
  S('hiphop.tom', 'Break Tom', 0.5, tom({ f: 120, decay: 0.3, noise: 0.2, drive: 2 })),
  S('hiphop.perc', 'Knock', 0.3, fmHit({ f: 180, ratio: 1.4, index: 2, decay: 0.15 })),
  S('hiphop.vox', 'Vox Chop Hey', 0.4, vocalChop(180, 700)),
  S('hiphop.vox2', 'Vox Chop Oh', 0.4, vocalChop(150, 450)),
  S('hiphop.scratch', 'Scratch', 0.35, scrape(0.2)),
  S('hiphop.crash', 'Dirty Crash', 2.0, cymbal({ decay: 1.3, hp: 3500, noise: 0.8 })),

  // Acoustic kit (physically-inspired modal synthesis)
  S('acoustic.kick', 'Kick', 0.7, kick({ f0: 95, f1: 55, sweep: 0.04, decay: 0.3, click: 0.6, noise: 0.25, tone: 3500 })),
  S('acoustic.snare', 'Snare', 0.6, snare({ tone: 220, tone2: 340, toneDecay: 0.1, noiseDecay: 0.25, hp: 1200, lp: 9000, noiseLvl: 0.9, snap: 0.6 })),
  S('acoustic.snare2', 'Snare Ghost', 0.4, snare({ tone: 230, toneDecay: 0.06, noiseDecay: 0.12, hp: 1500, lp: 8000, noiseLvl: 0.5, snap: 0.2 })),
  S('acoustic.stick', 'Cross Stick', 0.15, rim(1900, 0.035)),
  S('acoustic.ch', 'Hat Closed', 0.25, hat({ decay: 0.06, hp: 6500, metal: 0.3, noiseLvl: 0.9, base: 330 })),
  S('acoustic.ph', 'Hat Pedal', 0.25, hat({ decay: 0.08, hp: 4500, metal: 0.3, noiseLvl: 0.7, base: 330, bp: 7000 })),
  S('acoustic.oh', 'Hat Open', 1.0, hat({ decay: 0.5, hp: 6000, metal: 0.3, noiseLvl: 0.9, base: 330 })),
  S('acoustic.ft', 'Floor Tom', 1.0, tom({ f: 82, decay: 0.6, harm: 0.3, noise: 0.25, sweep: 1.2 })),
  S('acoustic.lt', 'Low Tom', 0.8, tom({ f: 110, decay: 0.5, harm: 0.3, noise: 0.25, sweep: 1.2 })),
  S('acoustic.ht', 'High Tom', 0.7, tom({ f: 160, decay: 0.4, harm: 0.3, noise: 0.25, sweep: 1.2 })),
  S('acoustic.crash', 'Crash', 2.8, cymbal({ decay: 2.2, hp: 4000, noise: 0.9, base: 380 })),
  S('acoustic.ride', 'Ride', 2.2, cymbal({ decay: 1.6, hp: 6000, noise: 0.3, base: 420, bell: 0.15 })),
  S('acoustic.bell', 'Ride Bell', 1.5, cymbal({ decay: 1.0, hp: 2000, noise: 0.15, base: 500, bell: 0.6 })),
  S('acoustic.splash', 'Splash', 1.2, cymbal({ decay: 0.7, hp: 6000, noise: 1 })),
  S('acoustic.cb', 'Cowbell', 0.5, cowbell(587, 0.25)),
  S('acoustic.tamb', 'Tambourine', 0.5, tamb()),

  // Electronic dance
  S('edm.kick', 'Punch Kick', 0.6, kick({ f0: 200, f1: 50, sweep: 0.05, decay: 0.38, click: 0.5, drive: 1.5 })),
  S('edm.kick2', 'Big Room Kick', 0.9, kick({ f0: 220, f1: 46, sweep: 0.09, decay: 0.6, click: 0.4, drive: 3, tone: 6000 })),
  S('edm.snare', 'Snare', 0.5, snare({ tone: 200, toneDecay: 0.1, noiseDecay: 0.22, hp: 2500, snap: 0.5, drive: 1.5 })),
  S('edm.clap', 'Stack Clap', 0.6, clap({ decay: 0.25, f: 1500, bursts: 4, spread: 0.009 })),
  S('edm.ch', 'Hat', 0.2, hat({ decay: 0.045, hp: 9000, metal: 0.7, noiseLvl: 0.4 })),
  S('edm.oh', 'Open Hat', 0.6, hat({ decay: 0.22, hp: 8500, metal: 0.7, noiseLvl: 0.5 })),
  S('edm.ride', 'Ride', 1.4, cymbal({ decay: 0.9, hp: 7000, noise: 0.4, bell: 0.1 })),
  S('edm.crash', 'Crash', 2.5, cymbal({ decay: 2, hp: 5000, noise: 1 })),
  S('edm.snareroll', 'Roll Snare', 0.2, snare({ tone: 240, toneDecay: 0.04, noiseDecay: 0.07, hp: 2500 })),
  S('edm.riser', 'Riser', 1.2, reverseSwell(1.1)),
  S('edm.zap', 'Laser', 0.3, zap(4500, 200, 0.2)),
  S('edm.tom', 'Synth Tom', 0.5, tom({ f: 150, decay: 0.3, sweep: 2.5 })),
  S('edm.perc', 'Pluck Perc', 0.3, fmHit({ f: 440, ratio: 3, index: 3, decay: 0.15 })),
  S('edm.blip', 'Blip', 0.15, blip(1320, 0.06)),
  S('edm.sub', 'Sub Drop', 1.5, bass808(41, 1.2, 1.2)),
  S('edm.noise', 'White Burst', 0.6, shaker(0.35, 1500, 0.003)),

  // House
  S('house.kick', 'House Kick', 0.6, kick({ f0: 170, f1: 52, sweep: 0.06, decay: 0.42, click: 0.3, drive: 1.2 })),
  S('house.kick2', 'Deep Kick', 0.9, kick({ f0: 120, f1: 45, sweep: 0.07, decay: 0.6, click: 0.15, tone: 1200 })),
  S('house.clap', 'Clap', 0.6, clap({ decay: 0.28, f: 1200 })),
  S('house.snare', 'Snare', 0.4, snare({ tone: 190, toneDecay: 0.08, noiseDecay: 0.16, hp: 2000 })),
  S('house.ch', 'Closed Hat', 0.2, hat({ decay: 0.04, hp: 8000 })),
  S('house.oh', 'Open Hat', 0.6, hat({ decay: 0.18, hp: 8000 })),
  S('house.ride', 'Ride', 1.4, cymbal({ decay: 1.0, hp: 6000, noise: 0.25, bell: 0.2, base: 360 })),
  S('house.shaker', 'Shaker', 0.2, shaker(0.06, 6500, 0.03)),
  S('house.tamb', 'Tambourine', 0.5, tamb()),
  S('house.rim', 'Rim', 0.15, rim(1600, 0.04)),
  S('house.conga', 'Conga Hi', 0.4, conga(380, 0.2)),
  S('house.conga2', 'Conga Lo', 0.5, conga(260, 0.28)),
  S('house.bongo', 'Bongo', 0.3, conga(520, 0.14, 0.3)),
  S('house.cb', 'Cowbell', 0.4, cowbell(560, 0.2)),
  S('house.stab', 'Chord Stab', 0.5, fmHit({ f: 262, ratio: 1.5, index: 1.2, decay: 0.3, lp: 3000 })),
  S('house.vox', 'Vox Yeah', 0.4, vocalChop(200, 800)),

  // Trap
  S('trap.808', '808 Long', 2.5, bass808(43.65, 1.8, 2)),
  S('trap.808b', '808 Short', 1.0, bass808(43.65, 0.6, 2.5)),
  S('trap.kick', 'Kick', 0.5, kick({ f0: 220, f1: 55, sweep: 0.04, decay: 0.25, click: 0.6, drive: 2 })),
  S('trap.snare', 'Snare', 0.5, snare({ tone: 230, toneDecay: 0.08, noiseDecay: 0.22, hp: 2800, snap: 0.5, drive: 1.5 })),
  S('trap.clap', 'Clap', 0.5, clap({ decay: 0.2, f: 1600, bursts: 3, spread: 0.008 })),
  S('trap.ch', 'Hat', 0.15, hat({ decay: 0.03, hp: 9000, metal: 0.8, noiseLvl: 0.3 })),
  S('trap.ch2', 'Hat Soft', 0.15, hat({ decay: 0.025, hp: 10000, metal: 0.5, noiseLvl: 0.2 })),
  S('trap.oh', 'Open Hat', 0.6, hat({ decay: 0.2, hp: 8500, metal: 0.8, noiseLvl: 0.3 })),
  S('trap.rim', 'Rim', 0.12, rim(2000, 0.03)),
  S('trap.perc', 'Perc', 0.25, fmHit({ f: 600, ratio: 2.4, index: 2, decay: 0.1 })),
  S('trap.perc2', 'Wood Perc', 0.2, clave(1100, 0.06)),
  S('trap.crash', 'Crash', 2.0, cymbal({ decay: 1.5, hp: 5000, noise: 1 })),
  S('trap.vox', 'Vox Uh', 0.4, vocalChop(130, 500)),
  S('trap.riser', 'Reverse', 0.9, reverseSwell(0.8)),
  S('trap.snap', 'Snap', 0.2, clap({ decay: 0.06, f: 2500, bursts: 1, q: 2 })),
  S('trap.tom', 'Tom', 0.5, tom({ f: 130, decay: 0.35, sweep: 2 })),

  // Industrial
  S('ind.kick', 'Hammer Kick', 0.7, kick({ f0: 180, f1: 45, sweep: 0.05, decay: 0.45, click: 0.8, drive: 6, noise: 0.4 })),
  S('ind.snare', 'Steel Snare', 0.5, snare({ tone: 260, toneDecay: 0.1, noiseDecay: 0.2, hp: 1200, noiseLvl: 1, drive: 5 })),
  S('ind.clang', 'Pipe Clang', 1.5, metalClang(420, 1.0)),
  S('ind.anvil', 'Anvil', 1.2, metalClang(880, 0.8, [1, 2.4, 4.1, 6.7])),
  S('ind.sheet', 'Sheet Metal', 1.8, metalClang(180, 1.4, [1, 1.47, 2.09, 2.56, 3.39])),
  S('ind.hat', 'Grind Hat', 0.3, hat({ decay: 0.07, hp: 5000, metal: 1, noiseLvl: 1, base: 260 })),
  S('ind.oh', 'Steam Hiss', 0.8, shaker(0.5, 3000, 0.01)),
  S('ind.crush', 'Crusher', 0.5, crushNoise(0.25, 2400)),
  S('ind.crush2', 'Bit Noise', 0.3, crushNoise(0.12, 700)),
  S('ind.tom', 'Drum Can', 0.6, tom({ f: 110, decay: 0.35, sweep: 1.3, noise: 0.5, drive: 4 })),
  S('ind.fm', 'Metal FM', 0.8, fmHit({ f: 220, ratio: 3.73, index: 8, decay: 0.5 })),
  S('ind.chain', 'Chain', 0.6, crushNoise(0.3, 5000)),
  S('ind.scrape', 'Scrape', 0.9, scrape(0.6)),
  S('ind.zap', 'Arc Zap', 0.4, zap(6000, 40, 0.3)),
  S('ind.stomp', 'Stomp', 0.6, kick({ f0: 90, f1: 38, sweep: 0.08, decay: 0.4, noise: 0.8, tone: 900 })),
  S('ind.clap', 'Factory Clap', 0.7, clap({ decay: 0.35, f: 900, bursts: 5, spread: 0.015 })),

  // Experimental
  S('exp.blip', 'Blip Hi', 0.15, blip(1760, 0.05, 'sine')),
  S('exp.blip2', 'Blip Lo', 0.2, blip(220, 0.1)),
  S('exp.fm1', 'FM Bell Hit', 1.2, fmHit({ f: 660, ratio: 1.41, index: 6, decay: 0.9, idxDecay: 0.2 })),
  S('exp.fm2', 'FM Gong', 2.5, fmHit({ f: 110, ratio: 2.71, index: 7, decay: 2, idxDecay: 1.2 })),
  S('exp.drop', 'Water Drop', 0.3, (c, out) => {
    const o = osc(c, 'sine', 600);
    o.frequency.exponentialRampToValueAtTime(1800, 0.06);
    o.connect(env(c, 0.8, 0.08)).connect(out);
  }),
  S('exp.glitch', 'Glitch', 0.3, crushNoise(0.1, 11000)),
  S('exp.zap', 'Ray', 0.5, zap(200, 3000, 0.25)),
  S('exp.swell', 'Swell', 1.0, reverseSwell(0.9)),
  S('exp.wood', 'Woodblock', 0.15, clave(1800, 0.04)),
  S('exp.kalimba', 'Tine', 1.0, fmHit({ f: 880, ratio: 5.2, index: 1.2, decay: 0.7, idxDecay: 0.02 })),
  S('exp.kick', 'Sine Thump', 0.7, kick({ f0: 400, f1: 40, sweep: 0.15, decay: 0.45 })),
  S('exp.snare', 'Tone Snare', 0.4, snare({ tone: 330, toneDecay: 0.18, noiseDecay: 0.08, hp: 4000, noiseLvl: 0.4 })),
  S('exp.hat', 'Tick', 0.1, hat({ decay: 0.015, hp: 11000 })),
  S('exp.vox', 'Formant Eh', 0.4, vocalChop(240, 600)),
  S('exp.bubble', 'Bubble', 0.4, (c, out) => {
    const o = osc(c, 'sine', 300);
    const l = osc(c, 'square', 28);
    const lg = gainN(c, 220);
    l.connect(lg).connect(o.frequency);
    o.connect(env(c, 0.7, 0.3)).connect(out);
  }),
  S('exp.static', 'Static', 0.6, shaker(0.3, 400, 0.002)),
];

export const DRUM_SOUND_BY_ID: Record<string, DrumSoundDef> = Object.fromEntries(DRUM_SOUNDS.map((s) => [s.id, s]));

export interface DrumKit {
  id: string;
  name: string;
  short: string;
  sounds: string[]; // 16 ids, pad order bottom-left -> top-right
}

const kitFrom = (prefix: string, name: string, short: string): DrumKit => ({
  id: prefix,
  name,
  short,
  sounds: DRUM_SOUNDS.filter((s) => s.id.startsWith(prefix + '.')).map((s) => s.id).slice(0, 16),
});

export const DRUM_KITS: DrumKit[] = [
  kitFrom('analog', 'Classic Analog', 'ANLG'),
  kitFrom('hiphop', 'Vintage Hip-Hop', 'HHOP'),
  kitFrom('acoustic', 'Acoustic Studio', 'ACST'),
  kitFrom('edm', 'Electronic Dance', 'EDM'),
  kitFrom('house', 'Deep House', 'HOUS'),
  kitFrom('trap', 'Trap', 'TRAP'),
  kitFrom('ind', 'Industrial', 'INDL'),
  kitFrom('exp', 'Experimental', 'EXPR'),
];

export const KIT_BY_ID: Record<string, DrumKit> = Object.fromEntries(DRUM_KITS.map((k) => [k.id, k]));

// ------------------------------------------------------------- rendering

const buffers = new Map<string, AudioBuffer>();
const pending = new Map<string, Promise<AudioBuffer>>();

export function getDrumBuffer(id: string) {
  return buffers.get(id);
}

export function renderDrum(id: string): Promise<AudioBuffer> {
  const have = buffers.get(id);
  if (have) return Promise.resolve(have);
  const p0 = pending.get(id);
  if (p0) return p0;
  const def = DRUM_SOUND_BY_ID[id];
  if (!def) return Promise.reject(new Error('unknown drum ' + id));
  const c = new OfflineAudioContext(1, Math.ceil(def.dur * SR), SR);
  const out = c.createGain();
  out.connect(c.destination);
  def.gen(c, out);
  const p = c.startRendering().then((buf) => {
    normalize(buf, 0.89 * (def.gain !== 1 && def.gain !== undefined ? def.gain : autoGain(def.name)));
    fadeTail(buf);
    buffers.set(id, buf);
    pending.delete(id);
    return buf;
  });
  pending.set(id, p);
  return p;
}

export function renderKit(kitId: string) {
  const kit = KIT_BY_ID[kitId];
  return Promise.all((kit?.sounds ?? []).map(renderDrum));
}

function autoGain(name: string) {
  if (/hat|shaker|maracas|tamb|tick|static|hiss|chain/i.test(name)) return 0.5;
  if (/ride|cym|crash|splash|bell/i.test(name)) return 0.55;
  if (/blip|zap|laser|ray|glitch|bit|riser|reverse|swell|burst/i.test(name)) return 0.6;
  return 1;
}

function normalize(buf: AudioBuffer, target: number) {
  const d = buf.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  if (peak > 0) {
    const g = target / peak;
    for (let i = 0; i < d.length; i++) d[i] *= g;
  }
}

function fadeTail(buf: AudioBuffer) {
  const d = buf.getChannelData(0);
  const n = Math.min(d.length, Math.floor(buf.sampleRate * 0.01));
  for (let i = 0; i < n; i++) d[d.length - 1 - i] *= i / n;
}
