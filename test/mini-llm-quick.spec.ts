import { expect, test } from "@playwright/test";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { sanitizeQuickOutput } from "../src/llm";

const nodeRequire = createRequire(import.meta.url);
const { completeLlmQuick, probeLlmEndpoint, secureLlmBaseUrl } = nodeRequire("../dist-main/llm.cjs") as typeof import("../desktop/llm.cts");

test("completeLlmQuick sends exact maxTokens, disables thinking, enforces JSON mode, and strips think tags", async () => {
  let received: Record<string, unknown> | undefined;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    received = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      choices: [{ message: { content: '<think>reasoning</think>{"ok":true}' } }],
    }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}/v1`;
  try {
    const quick = await completeLlmQuick({
      baseUrl,
      apiKey: "test-key",
      model: "mini-test",
      messages: [{ role: "user", content: "ping" }],
      temperature: 0,
      maxTokens: 4,
      jsonObject: true,
      disableThinking: true,
      signal: AbortSignal.timeout(3_000),
    });
    expect(quick.text).toBe('{"ok":true}');
    expect(received?.max_tokens).toBe(4);
    expect(received?.stream).toBe(false);
    expect(received?.response_format).toEqual({ type: "json_object" });
    expect(received?.reasoning_effort).toBe("none");
    expect(received?.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(received?.think).toBe(false);

    const probe = await probeLlmEndpoint({ baseUrl, apiKey: "test-key", model: "mini-test" });
    expect(probe.ok).toBe(true);
    expect(probe.local).toBe(true);
    expect(probe.jsonOk).toBe(true);
    expect(probe.fastEnough).toBe(true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("completeLlmQuick refuses redirects and insecure remote HTTP endpoints", async () => {
  const server = createServer((_req, res) => {
    res.writeHead(302, { location: "http://127.0.0.1:9999/secret" });
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  try {
    await expect(completeLlmQuick({
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      apiKey: "",
      model: "mini",
      messages: [{ role: "user", content: "hi" }],
      temperature: 0,
      maxTokens: 4,
      signal: AbortSignal.timeout(3_000),
    })).rejects.toThrow();
    expect(() => secureLlmBaseUrl("http://example.com/v1")).toThrow();
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("sanitizeQuickOutput removes chatty preambles, think blocks, and wrapping quotes", () => {
  expect(sanitizeQuickOutput('<think>x</think>Hier ist deine Version: "Bin gleich da!"')).toBe("Bin gleich da!");
  expect(sanitizeQuickOutput("Sure: 'See you at 3.'")).toBe("See you at 3.");
  expect(sanitizeQuickOutput("„Passt mir gut!“")).toBe("Passt mir gut!");
  expect(sanitizeQuickOutput("Einfach sauber")).toBe("Einfach sauber");
});
