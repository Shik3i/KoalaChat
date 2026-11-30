import { expect, test } from "@playwright/test";
import { splitLongMessage } from "../src/message-split";

const encoder = new TextEncoder();

test("splitLongMessage splits oversized multi-paragraph text cleanly within UTF-8 byte limits", () => {
  const paragraph = "Absatz mit Umlauten äöüß und Inhalt. ".repeat(25);
  const text = Array.from({ length: 65 }, (_, index) => `[${index}] ${paragraph}`).join("\n\n");
  expect(encoder.encode(text).byteLength).toBeGreaterThan(42_000);

  const parts = splitLongMessage(text, 12_000);
  expect(parts.length).toBeGreaterThan(3);
  for (const part of parts) {
    expect(encoder.encode(part).byteLength).toBeLessThanOrEqual(12_000);
  }
  expect(parts.join("\n\n")).toBe(text);
});

test("splitLongMessage closes and reopens fenced code blocks across splits", () => {
  const code = "```ts\n" + "const value = 42;\n".repeat(300) + "```";
  const parts = splitLongMessage(code, 2_000);
  expect(parts.length).toBeGreaterThan(2);
  for (const part of parts) {
    expect(encoder.encode(part).byteLength).toBeLessThanOrEqual(2_000);
    expect(part.startsWith("```ts\n")).toBe(true);
    expect(part.endsWith("\n```")).toBe(true);
  }
});
