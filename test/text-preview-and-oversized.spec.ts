import { expect, test } from "@playwright/test";
import { looksLikeMarkdown } from "../src/text-preview";

test("looksLikeMarkdown detects Markdown files and Markdown content inside .txt attachments", () => {
  expect(looksLikeMarkdown("notes.md", "plain text")).toBe(true);
  expect(looksLikeMarkdown("README.MARKDOWN", "short")).toBe(true);
  expect(looksLikeMarkdown("Nachricht.txt", "# Audit\n\n**Wichtig:** Prüfe `main.ts`.\n\n---\n- Punkt 1\n- Punkt 2")).toBe(true);
  expect(looksLikeMarkdown("Nachricht.txt", "| A | B |\n| --- | --- |\n| 1 | 2 |")).toBe(true);
  expect(looksLikeMarkdown("Nachricht.txt", "```ts\nconst x = 1;\n```")).toBe(true);
});

test("looksLikeMarkdown keeps ordinary plain text and raw logs in verbatim view", () => {
  expect(looksLikeMarkdown("Nachricht.txt", "Hallo Bob, das ist ein ganz normaler langer Text ohne Formatierung.")).toBe(false);
  expect(looksLikeMarkdown("Nachricht.txt", "Zeile 1\nZeile 2\n    eingerueckter Code\n    return 42;")).toBe(false);
  expect(looksLikeMarkdown("Nachricht.txt", "")).toBe(false);
});
