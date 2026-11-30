const encoder = new TextEncoder();

function byteLength(value: string): number {
  return encoder.encode(value).byteLength;
}

function activeFence(lines: string[]): string | undefined {
  let fence: string | undefined;
  for (const line of lines) {
    const match = /^\s*(`{3,}|~{3,})(.*)$/u.exec(line);
    if (!match) continue;
    if (!fence) {
      fence = match[1] + match[2];
    } else if (match[1][0] === fence[0] && match[1].length >= (/^(`+|~+)/u.exec(fence)?.[1].length ?? 3) &&
        !match[2].trim()) {
      fence = undefined;
    }
  }
  return fence;
}

function hardSplitUtf8(text: string, maxBytes: number): string[] {
  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  for (const char of text) {
    const size = byteLength(char);
    if (bytes + size > maxBytes && current) {
      parts.push(current);
      current = char;
      bytes = size;
    } else {
      current += char;
      bytes += size;
    }
  }
  if (current) parts.push(current);
  return parts;
}

/** Split oversized text cleanly along paragraph, line, or space boundaries within UTF-8 byte limits. */
export function splitLongMessage(text: string, maxBytes = 32_000): string[] {
  if (byteLength(text) <= maxBytes) return [text];
  const chunks: string[] = [];
  let rest = text;
  let reopenFence: string | undefined;

  while (rest) {
    const prefix = reopenFence ? reopenFence + "\n" : "";
    const reserve = reopenFence ? byteLength("\n" + (/^(`+|~+)/u.exec(reopenFence)?.[1] ?? "```")) : 12;
    const budget = Math.max(256, maxBytes - byteLength(prefix) - reserve);
    if (byteLength(rest) <= budget) {
      chunks.push(prefix + rest);
      break;
    }
    let slice = "";
    let bytes = 0;
    let lastParagraph = -1;
    let lastLine = -1;
    let lastSpace = -1;
    for (const char of rest) {
      const size = byteLength(char);
      if (bytes + size > budget) break;
      slice += char;
      bytes += size;
      if (char === "\n") {
        lastLine = slice.length;
        if (slice.endsWith("\n\n")) lastParagraph = slice.length;
      } else if (char === " " || char === "\t") {
        lastSpace = slice.length;
      }
    }
    const minSplit = Math.floor(slice.length * 0.35);
    const cut = lastParagraph > minSplit ? lastParagraph :
      lastLine > minSplit ? lastLine :
      lastSpace > minSplit ? lastSpace : slice.length;
    let part = rest.slice(0, cut);
    if (!part) {
      const forced = hardSplitUtf8(rest, budget);
      part = forced[0];
    }
    const nextRest = rest.slice(part.length);
    const trimmedEnd = part.replace(/\n+$/u, "");
    const body = trimmedEnd || part;
    const fenceAfter = activeFence((prefix + body).split("\n"));
    const closeMarker = fenceAfter ? "\n" + (/^(`+|~+)/u.exec(fenceAfter)?.[1] ?? "```") : "";
    chunks.push(prefix + body + closeMarker);
    reopenFence = fenceAfter;
    rest = nextRest.replace(/^\n+/u, "");
  }
  return chunks;
}
