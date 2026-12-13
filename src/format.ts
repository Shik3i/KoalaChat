import MarkdownIt from "markdown-it";
import DOMPurify from "dompurify";

const markdown = new MarkdownIt({ html: false, breaks: true, linkify: true });

const inlineText = (markdown.inline.ruler as unknown as {
  __rules__: Array<{ name: string; fn: (state: unknown, silent: boolean) => boolean }>;
}).__rules__.find((rule) => rule.name === "text")?.fn;

if (inlineText) {
  markdown.inline.ruler.at("text", (state, silent) => {
    // Stop markdown-it's greedy text scan at `||` so inline spoilers match anywhere in a line.
    const doublePipe = state.src.indexOf("||", state.pos);
    if (doublePipe < 0 || doublePipe >= state.posMax) return inlineText(state, silent);
    if (doublePipe === state.pos) return false;
    const savedMax = state.posMax;
    state.posMax = doublePipe;
    try {
      return inlineText(state, silent);
    } finally {
      state.posMax = savedMax;
    }
  });
}

markdown.inline.ruler.before("emphasis", "spoiler", (state, silent) => {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x7c || state.src.charCodeAt(start + 1) !== 0x7c) return false;
  const close = state.src.indexOf("||", start + 2);
  if (close < 0 || close === start + 2) return false;
  if (silent) return true;
  const open = state.push("spoiler_open", "span", 1);
  open.attrSet("data-mx-spoiler", "");
  const oldMax = state.posMax;
  state.pos = start + 2;
  state.posMax = close;
  state.md.inline.tokenize(state);
  state.pos = close + 2;
  state.posMax = oldMax;
  state.push("spoiler_close", "span", -1);
  return true;
});

if (typeof DOMPurify.addHook === "function") {
  DOMPurify.addHook("uponSanitizeAttribute", (node, data) => {
    if (data.attrName === "class") {
      const valid = node.tagName === "CODE" && data.attrValue.trim().split(/\s+/u)
        .every((name) => /^language-[a-z0-9_+-]+$/i.test(name));
      if (!valid) data.keepAttr = false;
    } else if (data.attrName === "data-mx-spoiler") {
      if (node.tagName === "SPAN") data.attrValue = "";
      else data.keepAttr = false;
    } else if (data.attrName === "src") {
      if (node.tagName !== "IMG" || !data.attrValue.startsWith("mxc://")) data.keepAttr = false;
    } else if (data.attrName === "href") {
      if (!/^https?:\/\//iu.test(data.attrValue)) data.keepAttr = false;
    } else if (data.attrName === "data-mx-color" || data.attrName === "data-mx-bg-color" || data.attrName === "color") {
      if (!/^#[0-9a-f]{6}$/iu.test(data.attrValue)) data.keepAttr = false;
    } else if (data.attrName === "data-mx-maths") {
      if (!["SPAN", "DIV"].includes(node.tagName) || data.attrValue.length > 2_000) data.keepAttr = false;
    } else if (data.attrName === "start" && node.tagName !== "OL") {
      data.keepAttr = false;
    }
  });
}

const basicTags = [
  "p", "br", "strong", "b", "em", "i", "del", "s", "u", "ul", "ol", "li",
  "blockquote", "a", "code", "pre", "h1", "h2", "h3", "h4", "h5", "h6", "hr",
  "table", "thead", "tbody", "tr", "th", "td", "span",
];

/**
 * The further tags and attributes the Matrix specification recommends for `org.matrix.custom.html`.
 * Colours are restricted to #rrggbb, images to mxc:// (returned inert as `data-mxc`, see `richFragment`).
 */
export function richFragment(html: string): DocumentFragment {
  const clean = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [...basicTags, "details", "summary", "div", "sup", "sub", "caption", "font", "img"],
    ALLOWED_ATTR: ["href", "title", "start", "class", "data-mx-spoiler", "data-mx-color", "data-mx-bg-color",
      "data-mx-maths", "color", "src", "alt", "open"],
    ALLOWED_URI_REGEXP: /^(?:https?|mxc):\/\//iu,
    ADD_FORBID_CONTENTS: ["mx-reply"],
    // TeX is not a URL; without this DOMPurify tests it against ALLOWED_URI_REGEXP and drops it.
    ADD_URI_SAFE_ATTR: ["data-mx-maths"],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
  // A template's content is inert, so nothing loads before the images are neutralised.
  const template = document.createElement("template");
  template.innerHTML = clean;
  for (const image of template.content.querySelectorAll<HTMLImageElement>("img[src]")) {
    const src = image.getAttribute("src");
    image.removeAttribute("src");
    if (src) image.setAttribute("data-mxc", src);
  }
  for (const node of template.content.querySelectorAll<HTMLElement>("[data-mx-color], font[color]")) {
    node.style.color = node.getAttribute("data-mx-color") ?? node.getAttribute("color") ?? "";
  }
  for (const node of template.content.querySelectorAll<HTMLElement>("[data-mx-bg-color]")) {
    node.style.backgroundColor = node.getAttribute("data-mx-bg-color") ?? "";
  }
  return template.content;
}

export function safeHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: basicTags,
    ALLOWED_ATTR: ["href", "title", "start", "class", "data-mx-spoiler", "data-mx-maths"],
    ALLOWED_URI_REGEXP: /^https?:\/\//i,
    ADD_FORBID_CONTENTS: ["mx-reply"],
    // TeX is not a URL; without this DOMPurify tests it against ALLOWED_URI_REGEXP and drops it.
    ADD_URI_SAFE_ATTR: ["data-mx-maths"],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
}

export function format(text: string): string {
  return safeHtml(markdown.render(text));
}

const blockTags = new Set(["P", "DIV", "LI", "PRE", "BLOCKQUOTE", "TR", "H1", "H2", "H3", "H4", "H5", "H6", "HR", "TABLE", "UL", "OL", "DETAILS", "SUMMARY"]);

/** The text a formatted message shows, with line breaks between blocks (for "Copy" next to "Copy source"). */
export function htmlToPlainText(html: string): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) { parts.push(node.textContent ?? ""); return; }
    if (!(node instanceof Element)) return;
    if (node.tagName === "BR") { parts.push("\n"); return; }
    const maths = node.getAttribute("data-mx-maths");
    if (maths) { parts.push(maths); return; }
    if (node.tagName === "LI") parts.push("• ");
    for (const child of node.childNodes) walk(child);
    if (blockTags.has(node.tagName)) parts.push("\n");
  };
  for (const child of richFragment(html).childNodes) walk(child);
  return parts.join("").replace(/[ \t]+\n/gu, "\n").replace(/\n{3,}/gu, "\n\n").trim();
}

const urlPattern = /https?:\/\/[^\s<>"'`|]+/giu;
const closingPairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

function trimTrailingUrlPunctuation(raw: string): string {
  let end = raw.length;
  while (end > 0) {
    const ch = raw[end - 1];
    if (/[.,;:!?]/u.test(ch)) {
      end--;
      continue;
    }
    const open = closingPairs[ch];
    if (open) {
      const slice = raw.slice(0, end);
      let opens = 0;
      let closes = 0;
      for (const c of slice) {
        if (c === open) opens++;
        else if (c === ch) closes++;
      }
      if (closes > opens) {
        end--;
        continue;
      }
    }
    break;
  }
  return raw.slice(0, end);
}

/** Converts http/https URLs in plain text into safe anchor elements using DOM APIs only. */
export function linkifyText(text: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  let lastIndex = 0;
  urlPattern.lastIndex = 0;
  for (const match of text.matchAll(urlPattern)) {
    const start = match.index ?? 0;
    const raw = match[0];
    const candidate = trimTrailingUrlPunctuation(raw);
    let validHref: string | undefined;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") validHref = parsed.href;
    } catch {
      validHref = undefined;
    }
    if (!validHref) continue;
    if (start > lastIndex) fragment.append(document.createTextNode(text.slice(lastIndex, start)));
    const anchor = document.createElement("a");
    anchor.href = validHref;
    anchor.rel = "noopener noreferrer";
    anchor.textContent = candidate;
    fragment.append(anchor);
    lastIndex = start + candidate.length;
  }
  if (lastIndex < text.length) fragment.append(document.createTextNode(text.slice(lastIndex)));
  return fragment;
}
