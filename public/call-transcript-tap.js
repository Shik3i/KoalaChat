// F-46: hands the samples of one call track to the page in blocks of about 85 ms. Runs in the AudioWorklet scope.
// Every block carries the audio frame of its first sample, so the page keeps one time base across pauses.
// While paused nothing is kept; on pause and on request ({ flush }) the part-filled block goes out first.
class KoalaTranscriptTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(4096);
    this.filled = 0;
    this.start = 0;
    this.paused = false;
    this.port.onmessage = (event) => {
      const data = event.data || {};
      if (typeof data.paused === "boolean") {
        if (data.paused && !this.paused) {
          this.send();
          this.port.postMessage({ gap: true });
        }
        this.paused = data.paused;
      }
      if (typeof data.flush === "number") {
        this.paused = true;
        this.send();
        this.port.postMessage({ flushed: data.flush });
      }
    };
  }

  send() {
    if (!this.filled) return;
    const samples = this.filled === this.buffer.length ? this.buffer : this.buffer.slice(0, this.filled);
    this.port.postMessage({ frame: this.start, samples }, [samples.buffer]);
    this.buffer = new Float32Array(4096);
    this.filled = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    // A quantum without input (muted or ended track) breaks the block; the page sees the jump in frames.
    if (this.filled && (!channel || currentFrame !== this.start + this.filled)) this.send();
    if (channel && !this.paused) {
      let offset = 0;
      while (offset < channel.length) {
        if (!this.filled) this.start = currentFrame + offset;
        const take = Math.min(channel.length - offset, this.buffer.length - this.filled);
        this.buffer.set(channel.subarray(offset, offset + take), this.filled);
        this.filled += take;
        offset += take;
        if (this.filled === this.buffer.length) this.send();
      }
    }
    return true;
  }
}

registerProcessor("koala-transcript-tap", KoalaTranscriptTap);
