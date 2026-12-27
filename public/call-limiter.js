// Local playback only. Turns the level down shortly before a peak instead of bending the waveform, so boosted voices stay clean.
class KoalaCallLimiter extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.ceiling = options.processorOptions.ceiling;
    this.length = Math.max(2, Math.round(0.005 * sampleRate));
    this.release = 1 - Math.exp(-1 / (0.2 * sampleRate));
    this.delay = [];
    this.wanted = new Float32Array(this.length).fill(1);
    this.gains = new Float32Array(this.length).fill(1);
    this.sum = this.length;
    this.gain = 1;
    this.lowest = 1;
    this.lowestAt = 0;
    this.position = 0;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    const { length, delay, wanted, gains } = this;
    while (delay.length < output.length) delay.push(new Float32Array(length));
    for (let frame = 0; frame < output[0].length; frame++) {
      let peak = 0;
      for (const channel of input) peak = Math.max(peak, Math.abs(channel[frame]));
      const at = this.position;
      const next = (at + 1) % length;
      wanted[at] = peak > this.ceiling ? this.ceiling / peak : 1;
      if (wanted[at] <= this.lowest) {
        this.lowest = wanted[at];
        this.lowestAt = at;
      } else if (this.lowestAt === at) {
        // The lowest gain just left the window: look for the next one.
        this.lowest = 1;
        for (let index = 0; index < length; index++) {
          if (wanted[index] <= this.lowest) { this.lowest = wanted[index]; this.lowestAt = index; }
        }
      }
      this.gain = Math.min(this.lowest, this.gain + (1 - this.gain) * this.release);
      this.sum += this.gain - gains[at];
      gains[at] = this.gain;
      // The mean over the window reaches the wanted gain exactly when the delayed peak leaves.
      const applied = this.sum / length;
      for (let channel = 0; channel < output.length; channel++) {
        delay[channel][at] = (input[channel] ?? input[0])?.[frame] ?? 0;
        output[channel][frame] = delay[channel][next] * applied;
      }
      this.position = next;
    }
    // Recomputed once per block, so rounding never adds up during a long call.
    this.sum = gains.reduce((sum, value) => sum + value, 0);
    return true;
  }
}

registerProcessor("koala-call-limiter", KoalaCallLimiter);
