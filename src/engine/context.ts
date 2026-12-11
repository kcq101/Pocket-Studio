// AudioContext lifecycle: creation on first user gesture, resume after
// Android background suspension, and device-change recovery.

type Listener = (state: AudioContextState | 'interrupted') => void;

let ctx: AudioContext | null = null;
const listeners = new Set<Listener>();

export function getCtx(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    ctx.addEventListener('statechange', () => emit());
    // Android Chrome suspends audio when the tab is hidden; resume on return.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void resume();
    });
    // Output device changes (Bluetooth headphones etc.)
    const md = navigator.mediaDevices as MediaDevices | undefined;
    md?.addEventListener?.('devicechange', () => void resume());
  }
  return ctx;
}

export function hasCtx() {
  return ctx !== null;
}

export async function resume() {
  const c = getCtx();
  if (c.state !== 'running') {
    try {
      await c.resume();
    } catch {
      /* resume requires a gesture; UI will show the unlock overlay */
    }
  }
  emit();
  return c.state === 'running';
}

function emit() {
  const s = ctx ? ctx.state : 'suspended';
  listeners.forEach((l) => l(s));
}

export function onCtxState(l: Listener) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** Best-effort output latency in seconds (used to align visuals and recording). */
export function outputLatency(): number {
  const c = ctx;
  if (!c) return 0;
  const ol = (c as AudioContext & { outputLatency?: number }).outputLatency;
  return (ol && isFinite(ol) ? ol : 0) + c.baseLatency;
}
