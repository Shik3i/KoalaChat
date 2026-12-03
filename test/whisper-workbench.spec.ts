import { expect, test } from "@playwright/test";
import type { Platform } from "../src/platform";
import { bindWhisperTools } from "../src/whisper-tools";

test("Whisper sends the chosen language and drops late transcripts when reset", async () => {
  const elements = new Map<string, Record<string, unknown>>();
  const get = (id: string) => {
    if (!elements.has(id)) elements.set(id, { value: "", removeAttribute() {} });
    return elements.get(id)!;
  };
  const globals = {
    document: Object.getOwnPropertyDescriptor(globalThis, "document"),
    OfflineAudioContext: Object.getOwnPropertyDescriptor(globalThis, "OfflineAudioContext"),
  };
  Object.defineProperty(globalThis, "document", { configurable: true, value: { getElementById: get } });
  Object.defineProperty(globalThis, "OfflineAudioContext", { configurable: true, value: class {
    async decodeAudioData() {
      return { length: 1, duration: 0.1, numberOfChannels: 1, getChannelData: () => Float32Array.of(0.5) };
    }
  } });
  const result = Promise.withResolvers<string>();
  const received = Promise.withResolvers<string>();
  const ready = Promise.withResolvers<boolean>();
  let cancelled = 0;
  let runs = 0;
  const sampleSrt = "1\n00:00:00,000 --> 00:00:01,250\nText with timestamps\n";
  const downloads: Array<[string, string]> = [];
  try {
    const reset = bindWhisperTools({
      whisperStatus: async () => ({ installed: true, enabled: true, supported: true, size: 1024 }),
      transcribeWhisper: async (bytes: Uint8Array, language: string, format: string) => {
        expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe("RIFF");
        expect(format).toBe("srt");
        received.resolve(language);
        return runs++ === 0 ? result.promise : sampleSrt;
      },
      cancelWhisper: async () => { cancelled++; },
      download: async (name: string, content: Uint8Array) => {
        downloads.push([name, new TextDecoder().decode(content)]);
      },
    } as unknown as Platform, ready.resolve);
    expect(await ready.promise).toBe(true);
    get("whisper-file").files = [new File(["fixture"], "voice.wav")];
    get("whisper-language").value = "de";
    const pending = (get("whisper-start").onclick as () => Promise<void>)();
    expect(await received.promise).toBe("de");
    reset?.();
    result.resolve("Private transcript");
    await pending;
    expect(cancelled).toBe(1);
    expect(get("whisper-output").value).toBe("");
    expect(get("whisper-copy").disabled).toBe(true);
    expect(get("whisper-export").disabled).toBe(true);
    expect(get("whisper-export-srt").disabled).toBe(true);
    get("whisper-file").files = [new File(["fixture"], "voice.wav")];
    await (get("whisper-start").onclick as () => Promise<void>)();
    expect(get("whisper-output").value).toBe("Text with timestamps");
    (get("whisper-export-srt").onclick as () => void)();
    expect(downloads).toEqual([["transcript.srt", sampleSrt]]);
    (get("whisper-output").oninput as () => void)();
    expect(get("whisper-export-srt").disabled).toBe(true);
  } finally {
    for (const [key, descriptor] of Object.entries(globals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
