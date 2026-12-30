// Local playback only. Turns the level down shortly before a peak instead of bending the waveform, so boosted voices stay clean.
class KoalaCallLimiter extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.ceiling = options.processorOptions.ceiling;
    this.length = Math.max(2, Math.round(0.005 * sampleRate));
    this.release = 1 - Math.exp(-1 / (0.2 * sampleRate));
    this.delay = [];
    this.gains = new Float32Array(this.length).fill(1);
    // Monotonic deque storing (sampleIndex, gain) for O(1) amortized sliding-window minimum.
    this.dequeIdx = new Int32Array(this.length + 2);
    this.dequeVal = new Float32Array(this.length + 2);
    this.dequeHead = 0;
    this.dequeTail = 0;
    this.dequeCap = this.dequeIdx.length;
    this.sampleCounter = 0;
    this.sum = this.length;
    this.gain = 1;
    this.position = 0;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    const { length, delay, gains, dequeIdx, dequeVal, dequeCap } = this;
    while (delay.length < output.length) delay.push(new Float32Array(length));
    let head = this.dequeHead;
    let tail = this.dequeTail;
    let sample = this.sampleCounter;
    for (let frame = 0; frame < output[0].length; frame++) {
      let peak = 0;
      for (const channel of input) peak = Math.max(peak, Math.abs(channel[frame]));
      const wanted = peak > this.ceiling ? this.ceiling / peak : 1;
      const at = this.position;
      const next = (at + 1) % length;
      // Pop expired front elements outside the sliding window.
      while (head !== tail && sample - dequeIdx[head] >= length) {
        head = (head + 1) % dequeCap;
      }
      // Maintain non-decreasing values in the deque.
      while (head !== tail) {
        const back = (tail - 1 + dequeCap) % dequeCap;
        if (dequeVal[back] >= wanted) tail = back;
        else break;
      }
      dequeIdx[tail] = sample;
      dequeVal[tail] = wanted;
      tail = (tail + 1) % dequeCap;
      const lowest = dequeVal[head];
      this.gain = Math.min(lowest, this.gain + (1 - this.gain) * this.release);
      this.sum += this.gain - gains[at];
      gains[at] = this.gain;
      // The mean over the window reaches the wanted gain exactly when the delayed peak leaves.
      const applied = this.sum / length;
      for (let channel = 0; channel < output.length; channel++) {
        delay[channel][at] = (input[channel] ?? input[0])?.[frame] ?? 0;
        output[channel][frame] = delay[channel][next] * applied;
      }
      this.position = next;
      sample += 1;
    }
    this.dequeHead = head;
    this.dequeTail = tail;
    this.sampleCounter = sample;
    // Recomputed once per block without allocating, so rounding never adds up during a long call.
    let s = 0;
    for (let i = 0; i < length; i++) s += gains[i];
    this.sum = s;
    return true;
  }
}

registerProcessor("koala-call-limiter", KoalaCallLimiter);
