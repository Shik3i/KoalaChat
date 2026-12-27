import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import { harness } from "./helpers/audio-harness";

/**
 * Real Web Audio graphs in Chromium with a 375 Hz tone. A pure tone satisfies x[n+1] = 2·cos(w)·x[n] - x[n-1],
 * so every click or dropout shows up as a rest that does not fit.
 */
const helpers = `
  export const frequency = 375;
  export const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const recorder = "registerProcessor('test-recorder', class extends AudioWorkletProcessor { process(inputs) {" +
    "this.port.postMessage((inputs[0][0] ?? new Float32Array(128)).slice()); return true; } })";
  export async function record(context: AudioContext, connect: (node: AudioNode) => void) {
    await context.audioWorklet.addModule(URL.createObjectURL(new Blob([recorder], { type: "text/javascript" })));
    const node = new AudioWorkletNode(context, "test-recorder");
    let blocks: Float32Array[] = [];
    node.port.onmessage = ({ data }) => blocks.push(data);
    connect(node);
    return async (ms: number, during?: () => void) => {
      blocks = [];
      await wait(ms / 2);
      during?.();
      await wait(ms / 2);
      const samples = new Float32Array(blocks.length * 128);
      blocks.forEach((block, index) => samples.set(block, index * 128));
      return samples;
    };
  }
  export function tone() {
    const context = new AudioContext({ sampleRate: 48_000 });
    const oscillator = context.createOscillator();
    oscillator.frequency.value = frequency;
    const level = context.createGain();
    const destination = context.createMediaStreamDestination();
    oscillator.connect(level).connect(destination);
    oscillator.start();
    return { context, level: level.gain, stream: destination.stream, track: destination.stream.getAudioTracks()[0] };
  }
  export function worstClick(samples: Float32Array, rate: number) {
    const factor = 2 * Math.cos(2 * Math.PI * frequency / rate);
    let worst = 0;
    for (let i = 1; i < samples.length - 1; i++) worst = Math.max(worst, Math.abs(samples[i + 1] - factor * samples[i] + samples[i - 1]));
    return worst;
  }
  export function harmonics(samples: Float32Array, rate: number) {
    const part = (order: number) => {
      let cosine = 0, sine = 0;
      const length = Math.floor(samples.length / rate * frequency) * rate / frequency;
      for (let i = 0; i < length; i++) {
        const phase = 2 * Math.PI * frequency * order * i / rate;
        cosine += samples[i] * Math.cos(phase);
        sine += samples[i] * Math.sin(phase);
      }
      return Math.hypot(cosine, sine);
    };
    let sum = 0;
    for (let order = 2; order < 12; order++) sum += part(order) ** 2;
    return Math.sqrt(sum) / part(1);
  }
  export const decibels = (samples: Float32Array) =>
    10 * Math.log10(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length + 1e-12);
`;

test("Boosted call playback stays free of distortion, and changes during a call do not click", async () => {
  test.setTimeout(60_000);
  await harness(`${helpers}
    import { syncCallPlayback, stopAmplifier } from ${JSON.stringify(resolve("src/call-amplifier.ts"))};
    Object.assign(window, { run: async () => {
      let speakers: { context: AudioContext; node: AudioNode } | undefined;
      const connect = AudioNode.prototype.connect as (...args: unknown[]) => AudioNode;
      AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
        if (args[0] === this.context.destination) speakers = { context: this.context as AudioContext, node: this };
        return connect.apply(this, args);
      } as never;
      const source = tone();
      source.level.value = 0.5;
      let managed = false;
      const set = (options = {}, voice = [source.track]) => syncCallPlayback(source.stream, voice,
        { factor: 1, deviceId: "", compression: false, clarity: false, ...options }, (value) => { managed = value; });
      set();
      while (!managed) await wait(20);
      const { context, node } = speakers!;
      const take = await record(context, (target) => node.connect(target));
      const distortion: number[] = [], peaks: number[] = [], clicks: Record<string, number> = {};
      for (const [level, factor] of [[0.5, 1], [0.9, 1], [0.5, 3], [0.9, 3]]) {
        source.level.value = level;
        set({ factor });
        await wait(400);
        const samples = await take(400);
        distortion.push(harmonics(samples, context.sampleRate));
        peaks.push(samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0));
      }
      source.level.value = 0.5;
      set();
      await wait(400);
      const change = async (name: string, action: () => void) => { clicks[name] = worstClick(await take(400, action), context.sampleRate); };
      await change("reconnecting", () => set({}, []));
      await change("reconnected", () => set());
      await change("clarity", () => set({ clarity: true }));
      await change("compression", () => set({ compression: true }));
      await change("both off", () => set());
      await change("volume", () => set({ factor: 0.4 }));
      stopAmplifier();
      return { distortion, peaks, clicks };
    } });
  `, async (page) => {
    await page.waitForFunction(() => "run" in window);
    const result = await page.evaluate(() => (window as any).run());
    for (const value of result.distortion) expect(value).toBeLessThan(0.01);
    for (const peak of result.peaks) expect(peak).toBeLessThanOrEqual(0.93);
    for (const [name, value] of Object.entries(result.clicks)) expect(value, name).toBeLessThan(0.005);
  });
});

test("Noise gate quiets pauses, leaves speech unchanged and releases the microphone", async () => {
  test.setTimeout(60_000);
  await harness(`${helpers}
    import { gateMicrophone, setNoiseGateThreshold } from ${JSON.stringify(resolve("src/noise-gate.ts"))};
    Object.assign(window, { run: async () => {
      const source = tone();
      const quiet = 0.001, speech = 0.14;
      source.level.value = quiet;
      const gated = await gateMicrophone(source.stream, -50);
      const track = gated.getAudioTracks()[0];
      const take = await record(source.context, (node) => source.context.createMediaStreamSource(gated).connect(node));
      const input = await record(source.context, (node) => source.context.createMediaStreamSource(source.stream).connect(node));
      const measure = async () => { const [a, b] = await Promise.all([input(400), take(400)]); return decibels(b) - decibels(a); };
      await wait(600);
      const pause = await measure();
      source.level.value = speech;
      await wait(300);
      const talking = await measure();
      source.level.value = quiet;
      await wait(1000);
      const after = await measure();
      setNoiseGateThreshold(-70);
      await wait(300);
      const lowered = await measure();
      track.stop();
      const released = source.track.readyState;

      const other = tone();
      const second = (await gateMicrophone(other.stream, -50)).getAudioTracks()[0];
      let ended = 0;
      second.addEventListener("ended", () => ended++);
      other.track.dispatchEvent(new Event("ended"));

      const load = AudioWorklet.prototype.addModule;
      AudioWorklet.prototype.addModule = async () => { throw new Error("blocked"); };
      const plain = tone().stream;
      const fallback = await gateMicrophone(plain, -50) === plain;
      AudioWorklet.prototype.addModule = load;
      return { pause, talking, after, lowered, released, ended, secondState: second.readyState, fallback };
    } });
  `, async (page) => {
    await page.waitForFunction(() => "run" in window);
    const result = await page.evaluate(() => (window as any).run());
    expect(result.pause).toBeLessThan(-30);
    expect(Math.abs(result.talking)).toBeLessThan(0.5);
    expect(result.after).toBeLessThan(-30);
    expect(Math.abs(result.lowered)).toBeLessThan(0.5);
    expect(result).toMatchObject({ released: "ended", ended: 1, secondState: "ended", fallback: true });
  });
});
