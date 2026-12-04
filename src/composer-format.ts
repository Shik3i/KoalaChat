/**
 * Formatting toolbar of the composer (redesign task 5). Every button writes the existing Markdown
 * syntax (src/format.ts) around the selection; nothing new reaches the wire format.
 */

export type FormatKind = "bold" | "italic" | "strike" | "spoiler" | "code" | "codeblock" | "list" | "quote" | "link";

const wraps: Partial<Record<FormatKind, string>> = { bold: "**", italic: "*", strike: "~~", spoiler: "||", code: "`" };

export type FormatResult = { text: string; start: number; end: number };

/** Applies one format to text with the selection [start, end); returns the new text and selection. */
export function applyFormat(text: string, start: number, end: number, kind: FormatKind): FormatResult {
  const inner = text.slice(start, end);
  const wrap = wraps[kind];
  if (wrap) {
    // Toggle off when the selection is already wrapped.
    if (inner.length >= wrap.length * 2 && inner.startsWith(wrap) && inner.endsWith(wrap)) {
      const plain = inner.slice(wrap.length, -wrap.length);
      return { text: text.slice(0, start) + plain + text.slice(end), start, end: start + plain.length };
    }
    if (text.slice(start - wrap.length, start) === wrap && text.slice(end, end + wrap.length) === wrap) {
      return { text: text.slice(0, start - wrap.length) + inner + text.slice(end + wrap.length), start: start - wrap.length, end: end - wrap.length };
    }
    const next = text.slice(0, start) + wrap + inner + wrap + text.slice(end);
    return { text: next, start: start + wrap.length, end: end + wrap.length };
  }
  if (kind === "codeblock") {
    const before = start > 0 && text[start - 1] !== "\n" ? "\n" : "";
    const after = end < text.length && text[end] !== "\n" ? "\n" : "";
    const open = before + "```\n";
    const next = text.slice(0, start) + open + inner + "\n```" + after + text.slice(end);
    return { text: next, start: start + open.length, end: start + open.length + inner.length };
  }
  if (kind === "list" || kind === "quote") {
    const prefix = kind === "list" ? "- " : "> ";
    const lineStart = text.lastIndexOf("\n", start - 1) + 1;
    const block = text.slice(lineStart, end);
    const lines = block.split("\n");
    const all = lines.every((line) => line.startsWith(prefix));
    const changed = lines.map((line) => all ? line.slice(prefix.length) : prefix + line).join("\n");
    const next = text.slice(0, lineStart) + changed + text.slice(end);
    const shift = all ? -prefix.length : prefix.length;
    return { text: next, start: Math.max(lineStart, start + shift), end: lineStart + changed.length };
  }
  // Link: the selection becomes the label, the URL placeholder is selected for typing.
  const label = inner || "Link";
  const url = /^https?:\/\/\S+$/u.test(inner) ? inner : "https://";
  const next = text.slice(0, start) + `[${label}](${url})` + text.slice(end);
  const urlStart = start + label.length + 3;
  return { text: next, start: urlStart, end: urlStart + url.length };
}

/** Wires the toolbar buttons ([data-format]) to the textarea. Turns Markdown on when formatting. */
export function bindFormatBar(bar: HTMLElement, input: HTMLTextAreaElement, markdown: HTMLInputElement) {
  bar.addEventListener("mousedown", (event) => {
    // Keep the textarea focus and selection while clicking a button.
    if ((event.target as HTMLElement).closest("button")) event.preventDefault();
  });
  bar.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-format]");
    if (!button || input.readOnly || input.disabled) return;
    format(button.dataset.format as FormatKind);
  });
  // Arrow keys move between the buttons (one tab stop for the whole toolbar).
  bar.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const buttons = Array.from(bar.querySelectorAll<HTMLButtonElement>("button[data-format]"));
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    const next = buttons[(index + (event.key === "ArrowRight" ? 1 : buttons.length - 1)) % buttons.length];
    for (const button of buttons) button.tabIndex = button === next ? 0 : -1;
    next.focus();
  });

  function format(kind: FormatKind) {
    const result = applyFormat(input.value, input.selectionStart, input.selectionEnd, kind);
    input.focus();
    input.setRangeText(result.text, 0, input.value.length, "preserve");
    input.setSelectionRange(result.start, result.end);
    if (!markdown.checked && !markdown.disabled) {
      markdown.checked = true;
      markdown.dispatchEvent(new Event("change"));
    }
    input.dispatchEvent(new Event("input"));
  }
  return { format };
}
