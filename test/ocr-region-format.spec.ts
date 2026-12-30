import { expect, test } from "@playwright/test";
import { isValidCrop, normalizeCropRect, scaleCropToImage } from "../src/ocr-region";
import { formatOcrToMarkdown } from "../src/ocr-format";

test("OCR region geometry normalizes reverse drags, clamps bounds and scales HiDPI coordinates", () => {
  const rect = normalizeCropRect(250, 200, -10, 50, 400, 300);
  expect(rect).toEqual({ x: 0, y: 50, width: 250, height: 150 });
  expect(isValidCrop(rect)).toBe(true);
  expect(isValidCrop({ x: 0, y: 0, width: 4, height: 20 })).toBe(false);

  const scaled = scaleCropToImage({ x: 100, y: 50, width: 200, height: 100 }, 400, 200, 1600, 800);
  expect(scaled).toEqual({ x: 400, y: 200, width: 800, height: 400 });
});

test("formatOcrToMarkdown detects headings, lists, key-value pairs, tables and hyphen wraps", () => {
  const input = [
    "Rechnung 2026",
    "",
    "Datum: 30.12.2026\nBetrag: 42,00 EUR",
    "",
    "• Apfel\n• Birne",
    "",
    "Item  Qty  Price\nTea   2    4.00\nCake  1    5.50",
    "",
    "Das ist ein lan-\nger Satz über zwei Zeilen.",
  ].join("\n");
  const md = formatOcrToMarkdown(input);
  expect(md).toContain("### Rechnung 2026");
  expect(md).toContain("- **Datum:** 30.12.2026");
  expect(md).toContain("- Apfel\n- Birne");
  expect(md).toContain("| Item | Qty | Price |\n| --- | --- | --- |\n| Tea | 2 | 4.00 |");
  expect(md).toContain("Das ist ein langer Satz über zwei Zeilen.");
});
