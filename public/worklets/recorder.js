// Pocket Studio capture worklet: sample-accurate start/stop at context frames,
// streams stereo PCM back to the main thread in ~85ms chunks.
class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.startFrame = -1;
    this.stopFrame = -1;
    this.active = false;
    this.bufL = new Float32Array(4096);
    this.bufR = new Float32Array(4096);
    this.fill = 0;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.cmd === 'start') {
        this.startFrame = Math.round(m.at * sampleRate);
        this.stopFrame = -1;
        this.active = true;
        this.fill = 0;
      } else if (m.cmd === 'stop') {
        this.stopFrame = Math.round(m.at * sampleRate);
      }
    };
  }
  flush(done) {
    if (this.fill > 0 || done) {
      const l = this.bufL.slice(0, this.fill);
      const r = this.bufR.slice(0, this.fill);
      this.port.postMessage({ l, r, done: !!done }, [l.buffer, r.buffer]);
      this.fill = 0;
    }
  }
  process(inputs) {
    if (!this.active) return true;
    const input = inputs[0];
    const n = 128;
    const L = input && input[0];
    const R = input && (input[1] || input[0]);
    for (let i = 0; i < n; i++) {
      const f = currentFrame + i;
      if (f < this.startFrame) continue;
      if (this.stopFrame >= 0 && f >= this.stopFrame) {
        this.flush(true);
        this.active = false;
        return true;
      }
      this.bufL[this.fill] = L ? L[i] : 0;
      this.bufR[this.fill] = R ? R[i] : 0;
      this.fill++;
      if (this.fill === this.bufL.length) this.flush(false);
    }
    return true;
  }
}
registerProcessor('ps-recorder', RecorderProcessor);
