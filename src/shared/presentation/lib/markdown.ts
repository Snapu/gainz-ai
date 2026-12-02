import DOMPurify from "dompurify";
import { marked } from "marked";

// Links (`<a>`) and GFM task checkboxes (`<input>`) are intentionally omitted so
// ALLOWED_ATTR can stay empty and rendered previews contain no interactive elements.
const ALLOWED_MARKDOWN_TAGS = [
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "strong",
  "em",
  "del",
  "br",
  "hr",
  "ul",
  "ol",
  "li",
  "code",
  "pre",
  "blockquote",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
];

/** Renders GFM markdown (headings, rules, lists, code, tables, etc.) to sanitized HTML. */
export function renderMarkdown(text: string): string {
  if (!text) return "";
  const rawHtml = marked.parse(text, {
    breaks: true,
    gfm: true,
    async: false,
  });
  return DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS: ALLOWED_MARKDOWN_TAGS,
    ALLOWED_ATTR: [],
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
  });
}
