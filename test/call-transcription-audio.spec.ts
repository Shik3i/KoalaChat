import { _electron, expect, test } from "@playwright/test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "vite";

/**
 * F-46: the real Web Audio path in Chromium: AudioWorklet tap per track, downsampling, VAD and the session queue.
 * Two synthetic tracks stand for the own microphone and one remote participant; a fake Whisper answers per section.
 */
test("Call transcriber taps each track separately and turns speech into speaker lines", async () => {
  test.setTimeout(120_000);
  const work = await mkdtemp(join(tmpdir(), "koala-transcriber-"));
  try {
    await writeFile(join(work, "entry.ts"), `
      import { CallTranscriber, TranscriptSession } from ${JSON.stringify(resolve("src/call-transcription.ts"))};
      import { parseTranscript } from ${JSON.stringify(resolve("src/call-transcript-doc.ts"))};
      Object.assign(window, { CallTranscriber, TranscriptSession, parseTranscript });
    `);
    await build({
      configFile: false, logLevel: "silent", root: work,
      build: { outDir: join(work, "out"), emptyOutDir: true, lib: { entry: join(work, "entry.ts"), formats: ["iife"], name: "koala", fileName: () => "bundle.js" } },
    });
    const files: Record<string, [string, string]> = {
      "/": ["text/html", "<!doctype html><meta charset=utf-8><script src=bundle.js></script>"],
      "/bundle.js": ["text/javascript", await readFile(join(work, "out", "bundle.js"), "utf8")],
      "/call-transcript-tap.js": ["text/javascript", await readFile(resolve("public/call-transcript-tap.js"), "utf8")],
    };
    const server = createServer((request, response) => {
      const file = files[new URL(request.url!, "http://x").pathname];
      if (!file) { response.writeHead(404).end(); return; }
      response.writeHead(200, { "content-type": file[0] }).end(file[1]);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const port = (server.address() as { port: number }).port;
    const profile = await mkdtemp(join(tmpdir(), "koala-transcriber-profile-"));
    const app = await _electron.launch({
      args: ["--autoplay-policy=no-user-gesture-required", resolve("test/helpers/web-harness.cjs")],
      env: { ...process.env, KOALA_WEB_PROFILE: profile, KOALA_WEB_TEST_URL: `http://127.0.0.1:${port}/` },
    });
    try {
      const page = await app.firstWindow();
      await page.waitForFunction(() => "CallTranscriber" in window);
      const result = await page.evaluate(async () => {
        type Any = any;
        const w = window as Any;
        const files = new Map<string, string>();
        const audio = new Map<string, Uint8Array>();
        const platform = {
          writeTranscript: async (name: string, text: string) => { files.set(name, text); return name; },
          readTranscript: async (name: string) => files.get(name)!,
          spoolTranscriptAudio: async (session: string, seq: number, wav: Uint8Array) => { audio.set(`${session}/${seq}`, wav); },
          spoolTranscriptMeta: async () => {},
          transcribeSpooled: async (session: string, seq: number) => {
            const wav = audio.get(`${session}/${seq}`)!;
            const seconds = (wav.byteLength - 44) / 32_000;
            return `1\n00:00:00,000 --> 00:00:01,000\nAbschnitt von ${seconds.toFixed(1)} s\n`;
          },
          dropTranscriptSpool: async () => {},
        };
        const session = await w.TranscriptSession.start(platform, { room: "Justus", roomId: "!r:x", language: "de", participants: ["Ich"] });
        // Two "speakers": a tone that talks for 1.5 s and pauses, and a silent remote track that never reaches Whisper.
        const context = new AudioContext();
        await context.resume();
        const voice = (frequency: number, gain: number) => {
          const oscillator = new OscillatorNode(context, { frequency });
          const level = new GainNode(context, { gain: 0 });
          const target = new MediaStreamAudioDestinationNode(context);
          oscillator.connect(level).connect(target);
          oscillator.start();
          return { track: target.stream.getAudioTracks()[0], level: level.gain, gain };
        };
        const me = voice(220, 0.4);
        const justus = voice(330, 0.4);
        const silent = voice(440, 0);
        const errors: string[] = [];
        const transcriber = new w.CallTranscriber(session, "Ich", (message: string) => errors.push(message));
        await transcriber.sync({ own: me.track, remote: [{ track: justus.track, speaker: "Justus" }, { track: silent.track, speaker: "Stumm" }] });
        const talk = async (who: { level: AudioParam; gain: number }, ms: number) => {
          who.level.setValueAtTime(who.gain, context.currentTime);
          await new Promise((r) => setTimeout(r, ms));
          who.level.setValueAtTime(0, context.currentTime);
        };
        await new Promise((r) => setTimeout(r, 500));
        await talk(me, 1_500);
        await new Promise((r) => setTimeout(r, 1_300));
        await talk(justus, 2_000);
        await new Promise((r) => setTimeout(r, 300));
        // Pause: what is said now is not heard.
        transcriber.setPaused(true);
        await talk(me, 1_500);
        transcriber.setPaused(false);
        await new Promise((r) => setTimeout(r, 1_200));
        session.mark();
        // Hang-up while Justus still talks: the running section is flushed, not lost.
        justus.level.setValueAtTime(justus.gain, context.currentTime);
        await new Promise((r) => setTimeout(r, 1_200));
        transcriber.stop();
        session.finish();
        const file = await session.done;
        const parsed = w.parseTranscript(files.get(file));
        return { errors, file, participants: parsed.meta.participants, recording: parsed.meta.recording,
          lines: parsed.entries.map((entry: Any) => entry.marker ? "[!]" : `${entry.speaker}: ${entry.text}`) };
      });
      expect(result.errors).toEqual([]);
      expect(result.recording).toBe(false);
      expect(result.participants).toEqual(["Ich", "Justus", "Stumm"]);
      const spoken = result.lines.filter((line: string) => line !== "[!]");
      expect(spoken.map((line: string) => line.split(":")[0])).toEqual(["Ich", "Justus", "Justus"]);
      // Each section carries its lead-in and a short tail, not the silence around it.
      const seconds = spoken.map((line: string) => Number(/von ([\d.]+) s/u.exec(line)![1]));
      expect(seconds[0]).toBeGreaterThan(1.3);
      expect(seconds[0]).toBeLessThan(2.4);
      expect(seconds[1]).toBeGreaterThan(1.8);
      expect(seconds[1]).toBeLessThan(2.9);
      expect(seconds[2]).toBeGreaterThan(0.6);
      expect(result.lines).toContain("[!]");
    } finally {
      await app.close();
      server.close();
      await rm(profile, { recursive: true, force: true });
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
