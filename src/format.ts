import MarkdownIt from "markdown-it";
import DOMPurify from "dompurify";

const markdown = new MarkdownIt({ html: false, breaks: true });

export function safeHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ["p", "br", "strong", "b", "em", "i", "del", "s", "u", "ul", "ol",
      "li", "blockquote", "a", "code", "pre", "h1", "h2", "h3", "h4", "h5", "h6", "hr"],
    ALLOWED_ATTR: ["href", "title", "start", "class"],
    ALLOWED_URI_REGEXP: /^https?:\/\//i,
    ADD_FORBID_CONTENTS: ["mx-reply"],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
}

export function format(text: string): string {
  return safeHtml(markdown.render(text));
}
