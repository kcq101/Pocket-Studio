// Per-context shared resources (noise buffer, pulse wave, curves).

interface Shared {
  noise: AudioBuffer;
  pulse: PeriodicWave;
  driveCurves: Map<number, Float32Array<ArrayBuffer>>;
}

const cache = new WeakMap<BaseAudioContext, Shared>();

export function shared(ctx: BaseAudioContext): Shared {
  let s = cache.get(ctx);
  if (s) return s;
  const len = ctx.sampleRate * 2;
  const noise = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  // 25% pulse wave via Fourier series
  const N = 64;
  const real = new Float32Array(N);
  const imag = new Float32Array(N);
  const duty = 0.25;
  for (let n = 1; n < N; n++) {
    real[n] = (2 / (n * Math.PI)) * Math.sin(n * Math.PI * duty) * Math.cos(n * Math.PI * duty);
    imag[n] = (2 / (n * Math.PI)) * Math.sin(n * Math.PI * duty) * Math.sin(n * Math.PI * duty);
  }
  const pulse = ctx.createPeriodicWave(real, imag);
  s = { noise, pulse, driveCurves: new Map() };
  cache.set(ctx, s);
  return s;
}

/** Soft-clip waveshaper curve, quantised amount so curves are reused. */
export function driveCurve(ctx: BaseAudioContext, amount: number): Float32Array<ArrayBuffer> {
  const key = Math.round(amount * 20);
  const s = shared(ctx);
  let c = s.driveCurves.get(key);
  if (c) return c;
  const k = 1 + key * 1.5;
  const n = 1024;
  c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(k * x) / Math.tanh(k);
  }
  s.driveCurves.set(key, c);
  return c;
}

export const midiToFreq = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Equal-power-ish fader taper: 0..1.2 fader -> gain */
export function faderGain(v: number) {
  if (v <= 0) return 0;
  // ~ -60dB at bottom, 0dB at 1.0, +3.5dB at 1.2
  const db = v >= 1 ? (v - 1) * 17.5 : 40 * Math.log10(v);
  return Math.pow(10, db / 20);
}
