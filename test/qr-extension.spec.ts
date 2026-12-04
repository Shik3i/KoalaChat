import { expect, test } from "@playwright/test";
import { classifyQr, qrFits, qrPayloadFor } from "../src/extensions/qr-code/qr";

// Logic of the QR example extension (src/extensions/qr-code). The full round trip – create a code from a
// message, copy it as an image, read it back from the clipboard – runs in test/llm-collab-and-ux.spec.ts.

test("QR helpers pick the first link, respect the size limit and recognise verification codes", () => {
  expect(qrPayloadFor("Schau mal https://example.org/a?b=1, cool")).toBe("https://example.org/a?b=1");
  expect(qrPayloadFor("  nur Text  ")).toBe("nur Text");
  expect(qrFits("x".repeat(1_800))).toBe(true);
  expect(qrFits("ä".repeat(901))).toBe(false);
  expect(qrFits("")).toBe(false);
  expect(classifyQr("https://koala.chat", new TextEncoder().encode("https://koala.chat"))).toBe("link");
  expect(classifyQr("hallo", new TextEncoder().encode("hallo"))).toBe("text");
  expect(classifyQr("MATRIX\u0002", new Uint8Array([77, 65, 84, 82, 73, 88, 2, 0]))).toBe("matrix-verification");
});
