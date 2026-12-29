// Turns the own microphone down while nobody speaks. A short delay lets it open before the first syllable.
const range = 10 ** (-60 / 20);
const hysteresis = 10 ** (-6 / 10);

class KoalaNoiseGate extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.setThreshold(options.processorOptions.threshold);
    this.port.onmessage = ({ data }) => this.setThreshold(data);
    this.delay = new Float32Array(Math.max(1, Math.round(0.006 * sampleRate)));
    this.position = 0;
    this.average = 1 - Math.exp(-1 / (0.01 * sampleRate));
    this.attack = 1 - Math.exp(-1 / (0.0015 * sampleRate));
    this.release = 1 - Math.exp(-1 / (0.08 * sampleRate));
    this.holdFrames = Math.round(0.3 * sampleRate);
    this.report = Boolean(options.processorOptions.report);
    this.reportFrames = Math.round(0.05 * sampleRate);
    // 100 Hz high-pass for the level only: rumble and mains hum must not open the gate.
    const omega = 2 * Math.PI * 100 / sampleRate;
    const alpha = Math.sin(omega) * Math.SQRT1_2;
    const scale = 1 + alpha;
    this.b0 = (1 + Math.cos(omega)) / 2 / scale;
    this.a1 = -2 * Math.cos(omega) / scale;
    this.a2 = (1 - alpha) / scale;
    this.z1 = this.z2 = 0;
    this.power = 0;
    this.hold = 0;
    this.gain = range;
    this.untilReport = 0;
  }

  setThreshold(decibels) {
    if (typeof decibels !== "number" || !Number.isFinite(decibels)) return;
    this.open = 10 ** (decibels / 10);
    this.close = this.open * hysteresis;
  }

  process(inputs, outputs) {
    const input = inputs[0]?.[0];
    const output = outputs[0]?.[0];
    if (!output) return true;
    for (let frame = 0; frame < output.length; frame++) {
      const sample = input?.[frame] ?? 0;
      const filtered = this.b0 * sample + this.z1;
      this.z1 = -2 * this.b0 * sample - this.a1 * filtered + this.z2;
      this.z2 = this.b0 * sample - this.a2 * filtered;
      this.power += (filtered * filtered - this.power) * this.average;
      if (this.power >= this.open || (this.hold > 0 && this.power >= this.close)) this.hold = this.holdFrames;
      else if (this.hold > 0) this.hold--;
      const target = this.hold > 0 ? 1 : range;
      this.gain += (target - this.gain) * (target > this.gain ? this.attack : this.release);
      output[frame] = this.delay[this.position] * this.gain;
      this.delay[this.position] = sample;
      this.position = (this.position + 1) % this.delay.length;
    }
    if (this.report) {
      this.untilReport -= output.length;
      if (this.untilReport <= 0) {
        this.untilReport = this.reportFrames;
        this.port.postMessage({ level: 10 * Math.log10(Math.max(this.power, 1e-12)), open: this.hold > 0 });
      }
    }
    return true;
  }
}

registerProcessor("koala-noise-gate", KoalaNoiseGate);
