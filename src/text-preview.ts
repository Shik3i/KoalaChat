/**
 * Heuristic check whether a text attachment should open in Markdown reader mode by default.
 * Always true for `.md` / `.markdown` files; for `.txt` files requires at least two Markdown signals
 * so ordinary plain text or code dumps stay verbatim.
 */
export function looksLikeMarkdown(fileName: string, text: string): boolean {
  if (/\.(?:md|markdown|mdown)$/iu.test(fileName.trim())) return true;
  if (!text || text.length < 12) return false;
  const sample = text.slice(0, 16_000);
  let signals = 0;
  if (/^#{1,6}\s+\S/m.test(sample)) signals += 2;
  if (/```[\s\S]*?```/.test(sample) || /^```/m.test(sample)) signals += 2;
  if (/\*\*[^*\n]{2,80}\*\*/.test(sample)) signals++;
  if (/`[^`\n]{1,60}`/.test(sample)) signals++;
  if (/^\|.+\|\s*\n\|[\s:|-]+\|/m.test(sample)) signals += 2;
  if (/^(?:---|\*\*\*)\s*$/m.test(sample)) signals++;
  if (/^(?:[-*+]|\d+\.)\s+\S/m.test(sample)) signals++;
  return signals >= 2;
}
