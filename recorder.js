// Turns microphone sound into 30 ms blocks of 16 kHz mono.
class Recorder extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / 16000; this.out = new Float32Array(480); this.n = 0; this.sum = 0; this.count = 0; this.pos = 0; }
  process([input]) {
    const x = input[0]; if (!x) return true;
    for (const v of x) {
      this.sum += v; this.count++; this.pos++;
      if (this.pos >= this.step) {
        this.pos -= this.step; this.out[this.n++] = this.sum / this.count; this.sum = this.count = 0;
        if (this.n === 480) { this.port.postMessage(this.out); this.out = new Float32Array(480); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor('recorder', Recorder);
