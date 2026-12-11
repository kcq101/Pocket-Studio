// Scheduler heartbeat. A Web Worker timer keeps ticking when the main thread
// is busy or the tab is throttled, which plain setInterval does not.

const WORKER_SRC = `
let id = null;
onmessage = (e) => {
  if (e.data === 'start') { if (id === null) id = setInterval(() => postMessage(0), 20); }
  else if (e.data === 'stop') { clearInterval(id); id = null; }
};`;

export function createTimer(cb: () => void) {
  let worker: Worker | null = null;
  let fallback: ReturnType<typeof setInterval> | null = null;
  try {
    const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
    worker = new Worker(url);
    worker.onmessage = () => cb();
  } catch {
    worker = null;
  }
  return {
    start() {
      if (worker) worker.postMessage('start');
      else if (!fallback) fallback = setInterval(cb, 20);
    },
    stop() {
      if (worker) worker.postMessage('stop');
      if (fallback) clearInterval(fallback);
      fallback = null;
    },
  };
}
