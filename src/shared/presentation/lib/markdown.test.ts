import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown";

describe("renderMarkdown", () => {
  it("returns empty string for empty input", () => {
    expect(renderMarkdown("")).toBe("");
  });

  it("renders headings h1 through h6", () => {
    const md = [
      "# Heading 1",
      "## Heading 2",
      "### Heading 3",
      "#### Heading 4",
      "##### Heading 5",
      "###### Heading 6",
    ].join("\n\n");

    const result = renderMarkdown(md);
    expect(result).toContain("<h1>Heading 1</h1>");
    expect(result).toContain("<h2>Heading 2</h2>");
    expect(result).toContain("<h3>Heading 3</h3>");
    expect(result).toContain("<h4>Heading 4</h4>");
    expect(result).toContain("<h5>Heading 5</h5>");
    expect(result).toContain("<h6>Heading 6</h6>");
  });

  it("renders horizontal rules", () => {
    const result = renderMarkdown("Above\n\n---\n\nBelow");
    expect(result).toContain("<p>Above</p>");
    expect(result).toContain("<hr>");
    expect(result).toContain("<p>Below</p>");
  });

  it("renders bold, italic, strikethrough, and line breaks", () => {
    const result = renderMarkdown("**bold** *italic* ~~old~~\nnext line\n\nnew paragraph");
    expect(result).toContain("<strong>bold</strong>");
    expect(result).toContain("<em>italic</em>");
    expect(result).toContain("<del>old</del>");
    expect(result).toContain("<br>");
    expect(result).toContain("<p>new paragraph</p>");
  });

  it("renders ordered and unordered lists including asterisk bullets with bold labels", () => {
    const result = renderMarkdown(
      "- Item A\n- Item B\n\n* **Bench Press**: 3 sets\n* **Incline Press**: 3 sets\n\n1. First\n2. Second",
    );
    expect(result).toContain("<ul>");
    expect(result).toContain("<li>Item A</li>");
    expect(result).toContain("<li>Item B</li>");
    expect(result).toContain("<li><strong>Bench Press</strong>: 3 sets</li>");
    expect(result).toContain("<li><strong>Incline Press</strong>: 3 sets</li>");
    expect(result).toContain("<ol>");
    expect(result).toContain("<li>First</li>");
    expect(result).toContain("<li>Second</li>");
  });

  it("renders inline code, fenced code blocks, and blockquotes", () => {
    const md = [
      "Use `RPE 8` today.",
      "",
      "> Focus on controlled eccentrics.",
      "",
      "```",
      "3x8 @ 80kg",
      "```",
    ].join("\n");

    const result = renderMarkdown(md);
    expect(result).toContain("<code>RPE 8</code>");
    expect(result).toContain("<blockquote>");
    expect(result).toContain("Focus on controlled eccentrics.");
    expect(result).toContain("<pre><code>3x8 @ 80kg");
  });

  it("renders GFM tables", () => {
    const md = ["| Day | Focus |", "| --- | --- |", "| Mon | Squat |"].join("\n");
    const result = renderMarkdown(md);
    expect(result).toContain("<table>");
    expect(result).toContain("<thead>");
    expect(result).toContain("<tbody>");
    expect(result).toContain("<th>Day</th>");
    expect(result).toContain("<td>Squat</td>");
  });

  it("strips scripts, event handlers, javascript: links, data, aria, and style attributes", () => {
    const dirty = [
      "Push **hard** today!",
      '<script>alert("xss")</script>',
      '<img src=x onerror="alert(1)">',
      '<p data-test="1" aria-label="spoof" style="position:fixed" onclick="alert(2)">Safe paragraph</p>',
      "[click](javascript:alert(3))",
    ].join("\n\n");

    const sanitized = renderMarkdown(dirty);
    expect(sanitized).toContain("<strong>hard</strong>");
    expect(sanitized).toContain("<p>Safe paragraph</p>");
    expect(sanitized).not.toContain("<script");
    expect(sanitized).not.toContain("<img");
    expect(sanitized).not.toContain("onerror");
    expect(sanitized).not.toContain("onclick");
    expect(sanitized).not.toContain("javascript:");
    expect(sanitized).not.toContain("data-test");
    expect(sanitized).not.toContain("aria-label");
    expect(sanitized).not.toContain("style=");
  });
});
