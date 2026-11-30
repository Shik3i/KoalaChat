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
    } else if (data.attrName === "start" && node.tagName !== "OL") {
      data.keepAttr = false;
    }
  });
}

export function safeHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      "p", "br", "strong", "b", "em", "i", "del", "s", "u", "ul", "ol", "li",
      "blockquote", "a", "code", "pre", "h1", "h2", "h3", "h4", "h5", "h6", "hr",
      "table", "thead", "tbody", "tr", "th", "td", "span",
    ],
    ALLOWED_ATTR: ["href", "title", "start", "class", "data-mx-spoiler"],
    ALLOWED_URI_REGEXP: /^https?:\/\//i,
    ADD_FORBID_CONTENTS: ["mx-reply"],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
}

export function format(text: string): string {
  return safeHtml(markdown.render(text));
}
