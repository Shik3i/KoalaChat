// Local playback only. Smooth attenuation above -16 dBFS, with unity gain below the threshold.
class KoalaCallSpeechCompressor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.gain = 1;
    this.attack = Math.exp(-1 / (0.012 * sampleRate));
    this.release = Math.exp(-1 / (0.18 * sampleRate));
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    const frames = output[0].length;
    let power = 0;
    for (const channel of input) {
      for (const sample of channel) power += sample * sample;
    }
    const rms = Math.sqrt(power / Math.max(1, input.length * frames));
    const target = rms > 0.15849 ? (rms / 0.15849) ** (1 / 1.8 - 1) : 1;
    const blend = target < this.gain ? this.attack : this.release;
    for (let frame = 0; frame < frames; frame++) {
      this.gain = target + (this.gain - target) * blend;
      for (let channel = 0; channel < output.length; channel++) {
        output[channel][frame] = (input[channel]?.[frame] ?? 0) * this.gain;
      }
    }
    return true;
  }
}

registerProcessor("koala-call-speech-compressor", KoalaCallSpeechCompressor);
