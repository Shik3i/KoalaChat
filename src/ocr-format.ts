/**
 * Cleans and structures raw Tesseract OCR text into readable Markdown (#86).
 * Preserves headings, bullet/numbered lists, key-value pairs, simple whitespace tables,
 * and collapses broken OCR line-wrap noise without inventing content.
 */

export function formatOcrToMarkdown(raw: string): string {
  const normalized = raw.replace(/\r\n?/gu, "\n").replace(/[ \t]+\n/gu, "\n").trim();
  if (!normalized) return "";

  const blocks = normalized.split(/\n{2,}/u);
  const formatted: string[] = [];

  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;

    // Single short title-like line (no trailing sentence punctuation).
    if (lines.length === 1 && lines[0].length <= 64 && !/[.,;:!?]$/u.test(lines[0]) && /^[A-ZÄÖÜ0-9]/u.test(lines[0])) {
      if (blocks.length > 1) {
        formatted.push(`### ${lines[0]}`);
        continue;
      }
    }

    // Bullet / dash / asterisk lists
    if (lines.every((l) => /^(?:[-*•·▪]|\d+[.)])\s+/u.test(l))) {
      formatted.push(lines.map((l) => l.replace(/^[-*•·▪]\s+/u, "- ")).join("\n"));
      continue;
    }

    // Simple aligned tabular rows (2+ columns separated by 2+ spaces or tabs)
    const rows = lines.map((l) => l.split(/\t+|\s{2,}/u).map((c) => c.trim()).filter(Boolean));
    if (lines.length >= 2 && rows.every((r) => r.length >= 2 && r.length === rows[0].length)) {
      const [head, ...body] = rows;
      const sep = head.map(() => "---");
      formatted.push([
        `| ${head.join(" | ")} |`,
        `| ${sep.join(" | ")} |`,
        ...body.map((r) => `| ${r.join(" | ")} |`),
      ].join("\n"));
      continue;
    }

    // Key-value lines (e.g. "Datum: 30.12.2026")
    if (lines.length >= 2 && lines.every((l) => /^[^:]{2,28}:\s+.+/u.test(l))) {
      formatted.push(lines.map((l) => {
        const idx = l.indexOf(":");
        return `- **${l.slice(0, idx).trim()}:** ${l.slice(idx + 1).trim()}`;
      }).join("\n"));
      continue;
    }

    // Normal paragraph: rejoin hyphenated wraps and soft single newlines.
    let paragraph = "";
    for (const line of lines) {
      if (!paragraph) paragraph = line;
      else if (paragraph.endsWith("-") && /^[a-zäöüß]/u.test(line)) paragraph = paragraph.slice(0, -1) + line;
      else paragraph += " " + line;
    }
    formatted.push(paragraph);
  }

  return formatted.join("\n\n");
}
