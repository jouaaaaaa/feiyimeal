import assert from "node:assert/strict";

// Minimal DOM-free tests for rich-render.js pure helpers
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

const { renderLatexHtml, highlightCode, markdownToHtml, safeUrl } = await import("../web/rich-render.js");

const cropped = markdownToHtml("![南昌瓦罐煨汤](/assets/heritage-plate-76.webp#tile=4-4-2-1)");
assert.match(cropped, /re-grid-4-4 re-x-2 re-y-1/);
assert.match(cropped, /src="\/assets\/heritage-plate-76.webp"/);
assert.doesNotMatch(cropped, /#tile=/);

// 1. LaTeX rendering
const frac = renderLatexHtml("\\frac{a+b}{2} + \\sqrt{x} + \\alpha", true);
assert.match(frac, /re-math-frac/);
assert.match(frac, /re-math-sqrt/);
assert.match(frac, /α/);
assert.doesNotMatch(renderLatexHtml("<script>alert(1)</script>"), /<script>/);

// 2. Code syntax highlighting
const jsHi = highlightCode('const x = 42; // 注释\nreturn "非遗";', "javascript");
assert.match(jsHi, /re-tok-kw/);
assert.match(jsHi, /re-tok-num/);
assert.match(jsHi, /re-tok-comment/);
assert.match(jsHi, /re-tok-string/);

// 3. Markdown to HTML (headings, bold, table, code, formula, footnote)
const md = [
  "# 一级标题",
  "## 二级标题",
  "包含**加粗**、*斜体*、`行内代码`、$E=mc^2$ 和注释[^1]。",
  "",
  "> 引用文字",
  "",
  "| 工序 | 时间 |",
  "| --- | --- |",
  "| 炒青 | 15分钟 |",
  "",
  "$$",
  "\\sum_{i=1}^{n} x_i",
  "$$",
  "",
  "[^1]: 地方非遗志载",
].join("\n");
const html = markdownToHtml(md);
assert.match(html, /<h1>一级标题<\/h1>/);
assert.match(html, /<h2>二级标题<\/h2>/);
assert.match(html, /<strong>加粗<\/strong>/);
assert.match(html, /<em>斜体<\/em>/);
assert.match(html, /<code>行内代码<\/code>/);
assert.match(html, /data-latex="E=mc\^2"/);
assert.match(html, /data-fn-note="地方非遗志载"/);
assert.match(html, /<table class="re-table">/);
assert.match(html, /re-formula-block/);

// 4. URL safety
assert.equal(safeUrl("https://example.com/a.mp4"), "https://example.com/a.mp4");
assert.equal(safeUrl("/api/uploads/abc.mp4"), "/api/uploads/abc.mp4");
assert.equal(safeUrl("javascript:alert(1)"), "");
assert.equal(safeUrl("/api/uploads/../secret"), "");

console.log("test_rich_render.mjs: OK");
