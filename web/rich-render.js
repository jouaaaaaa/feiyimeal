import { esc } from "./common.js";

const GREEK = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε",
  zeta: "ζ", eta: "η", theta: "θ", iota: "ι", kappa: "κ", lambda: "λ",
  mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ",
  upsilon: "υ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
  Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
};

const SYMBOLS = {
  pm: "±", mp: "∓", times: "×", div: "÷", cdot: "·", ast: "∗", star: "⋆",
  neq: "≠", ne: "≠", leq: "≤", le: "≤", geq: "≥", ge: "≥", approx: "≈",
  equiv: "≡", sim: "∼", propto: "∝", infty: "∞", partial: "∂", nabla: "∇",
  sum: "∑", prod: "∏", int: "∫", iint: "∬", oint: "∮",
  in: "∈", notin: "∉", subset: "⊂", supset: "⊃", subseteq: "⊆", supseteq: "⊇",
  cup: "∪", cap: "∩", emptyset: "∅", forall: "∀", exists: "∃", neg: "¬",
  land: "∧", lor: "∨", to: "→", rightarrow: "→", leftarrow: "←", leftrightarrow: "↔",
  Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔", mapsto: "↦",
  ldots: "…", cdots: "⋯", vdots: "⋮", ddots: "⋱", degree: "°", angle: "∠",
  perp: "⊥", parallel: "∥", therefore: "∴", because: "∵",
};

function readGroup(src, idx) {
  while (idx < src.length && src[idx] === " ") idx++;
  if (idx >= src.length) return ["", idx];
  if (src[idx] === "{") {
    let depth = 0;
    let start = idx + 1;
    for (let i = idx; i < src.length; i++) {
      if (src[i] === "\\" && i + 1 < src.length) { i++; continue; }
      if (src[i] === "{") depth++;
      else if (src[i] === "}") {
        depth--;
        if (depth === 0) return [src.slice(start, i), i + 1];
      }
    }
    return [src.slice(start), src.length];
  }
  if (src[idx] === "\\") {
    const m = /^\\[A-Za-z]+/.exec(src.slice(idx));
    if (m) return [m[0], idx + m[0].length];
    return [src.slice(idx, idx + 2), idx + 2];
  }
  return [src[idx], idx + 1];
}

function parseLatexExpr(src) {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\") {
      if (src[i + 1] === "\\") {
        out += "<br>";
        i += 2;
        continue;
      }
      if ("{},%_&#$ ".includes(src[i + 1] || "")) {
        out += src[i + 1] === " " ? "&nbsp;" : esc(src[i + 1]);
        i += 2;
        continue;
      }
      const cmdMatch = /^\\([A-Za-z]+)/.exec(src.slice(i));
      if (!cmdMatch) {
        out += esc(ch);
        i++;
        continue;
      }
      const cmd = cmdMatch[1];
      i += cmdMatch[0].length;
      if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac") {
        const [num, n1] = readGroup(src, i);
        const [den, n2] = readGroup(src, n1);
        i = n2;
        out += `<span class="re-math-frac"><span class="re-math-num">${parseLatexExpr(num)}</span><span class="re-math-den">${parseLatexExpr(den)}</span></span>`;
      } else if (cmd === "sqrt") {
        let rootIdx = "";
        if (src[i] === "[") {
          const close = src.indexOf("]", i);
          if (close > i) {
            rootIdx = `<sup class="re-math-root-idx">${parseLatexExpr(src.slice(i + 1, close))}</sup>`;
            i = close + 1;
          }
        }
        const [rad, next] = readGroup(src, i);
        i = next;
        out += `<span class="re-math-sqrt">${rootIdx}<span class="re-math-rad">√</span><span class="re-math-radicand">${parseLatexExpr(rad)}</span></span>`;
      } else if (cmd === "text" || cmd === "mathrm" || cmd === "operatorname") {
        const [txt, next] = readGroup(src, i);
        i = next;
        out += `<span class="re-math-roman">${esc(txt)}</span>`;
      } else if (cmd === "mathbf" || cmd === "boldsymbol" || cmd === "mathbb") {
        const [txt, next] = readGroup(src, i);
        i = next;
        out += `<strong class="re-math-bold">${parseLatexExpr(txt)}</strong>`;
      } else if (cmd === "overline" || cmd === "bar") {
        const [txt, next] = readGroup(src, i);
        i = next;
        out += `<span class="re-math-over">${parseLatexExpr(txt)}</span>`;
      } else if (cmd === "vec" || cmd === "hat") {
        const [txt, next] = readGroup(src, i);
        i = next;
        out += `<span class="re-math-accent">${parseLatexExpr(txt)}${cmd === "vec" ? "⃗" : "̂"}</span>`;
      } else if (cmd === "left" || cmd === "right") {
        const delim = src[i] || "";
        i += delim ? 1 : 0;
        if (delim && delim !== ".") out += `<span class="re-math-delim">${esc(delim)}</span>`;
      } else if (cmd === "quad") {
        out += "&emsp;";
      } else if (cmd === "qquad") {
        out += "&emsp;&emsp;";
      } else if (cmd === "lim" || cmd === "sin" || cmd === "cos" || cmd === "tan" || cmd === "log" || cmd === "ln" || cmd === "exp" || cmd === "max" || cmd === "min") {
        out += `<span class="re-math-fn">${cmd}</span>`;
      } else if (GREEK[cmd]) {
        out += `<span class="re-math-sym">${GREEK[cmd]}</span>`;
      } else if (SYMBOLS[cmd]) {
        const big = ["sum", "prod", "int", "iint", "oint"].includes(cmd);
        out += `<span class="${big ? "re-math-bigop" : "re-math-sym"}">${SYMBOLS[cmd]}</span>`;
      } else {
        out += `<span class="re-math-fn">${esc(cmd)}</span>`;
      }
    } else if (ch === "^" || ch === "_") {
      const tag = ch === "^" ? "sup" : "sub";
      const [body, next] = readGroup(src, i + 1);
      i = next;
      out += `<${tag}>${parseLatexExpr(body)}</${tag}>`;
    } else if (ch === "{") {
      const [body, next] = readGroup(src, i);
      i = next;
      out += parseLatexExpr(body);
    } else if (ch === "}") {
      i++;
    } else if (/[A-Za-z]/.test(ch)) {
      out += `<i>${esc(ch)}</i>`;
      i++;
    } else if ("+-=<>".includes(ch)) {
      out += `<span class="re-math-op">${esc(ch)}</span>`;
      i++;
    } else {
      out += esc(ch);
      i++;
    }
  }
  return out;
}

export function renderLatexHtml(latex, displayMode = false) {
  const clean = String(latex ?? "").trim();
  if (!clean) return '<span class="re-math-empty">空公式</span>';
  const rendered = parseLatexExpr(clean);
  return `<span class="re-math-rendered${displayMode ? " is-block" : ""}">${rendered}</span>`;
}

const CODE_KEYWORDS = {
  javascript: /\b(?:const|let|var|function|return|if|else|for|while|switch|case|break|continue|async|await|import|export|from|default|class|new|try|catch|finally|throw|true|false|null|undefined|typeof|in|of)\b/g,
  python: /\b(?:def|class|return|if|elif|else|for|while|in|not|and|or|import|from|as|try|except|finally|raise|with|yield|lambda|pass|break|continue|True|False|None|async|await)\b/g,
  sql: /\b(?:SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|INDEX|JOIN|LEFT|RIGHT|ON|ORDER|BY|GROUP|LIMIT|OFFSET|AS|AND|OR|NOT|NULL|PRIMARY|KEY|INTEGER|TEXT|REAL)\b/gi,
  css: /\b(?:display|grid|flex|position|color|background|border|margin|padding|width|height|font|content|transition|transform|animation|var|calc|clamp)\b/g,
  bash: /\b(?:if|then|else|fi|for|do|done|echo|cd|ls|cp|mv|rm|mkdir|curl|python3|git|sudo|export)\b/g,
};

export function highlightCode(code, lang = "") {
  const raw = String(code ?? "");
  const key = String(lang || "").toLowerCase().replace(/^js$/, "javascript").replace(/^py$/, "python").replace(/^sh$/, "bash");
  if (!key || key === "text" || key === "plaintext") return esc(raw);
  const tokens = [];
  const encodeIdx = n => String(n).replace(/\d/g, d => String.fromCharCode(0xE100 + Number(d)));
  const decodeIdx = s => Number([...s].map(c => c.charCodeAt(0) - 0xE100).join(""));
  const hold = (cls, text) => {
    const id = `\uE001${encodeIdx(tokens.length)}\uE002`;
    tokens.push(`<span class="re-tok-${cls}">${esc(text)}</span>`);
    return id;
  };
  const restore = str => str.replace(/\uE001([\uE100-\uE109]+)\uE002/g, (_, code) => tokens[decodeIdx(code)]);
  let s = raw;
  // Comments & strings first
  if (key === "python" || key === "bash") {
    s = s.replace(/#[^\n]*/g, m => hold("comment", m));
  } else if (key === "sql") {
    s = s.replace(/--[^\n]*/g, m => hold("comment", m));
  } else if (key === "html" || key === "xml") {
    s = s.replace(/<!--[\s\S]*?-->/g, m => hold("comment", m));
    s = s.replace(/<\/?[A-Za-z][A-Za-z0-9-]*(?:\s+[^>]*)?>/g, m => hold("tag", m));
    return restore(esc(s));
  } else {
    s = s.replace(/\/\*[\s\S]*?\*\//g, m => hold("comment", m));
    s = s.replace(/\/\/[^\n]*/g, m => hold("comment", m));
  }
  s = s.replace(/(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)/g, m => hold("string", m));
  s = esc(s);
  if (CODE_KEYWORDS[key]) {
    s = s.replace(CODE_KEYWORDS[key], m => `<span class="re-tok-kw">${m}</span>`);
  }
  s = s.replace(/\b\d+(?:\.\d+)?\b/g, m => `<span class="re-tok-num">${m}</span>`);
  return restore(s);
}

export function safeUrl(value, { allowHash = false } = {}) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (allowHash && /^#[A-Za-z0-9_.:-]{1,120}$/.test(raw)) return raw;
  if (/^\/(?:api\/uploads|api\/archive-photos|assets)\/[^\s\\]+$/.test(raw) && !raw.includes("..")) return raw;
  try {
    const u = new URL(raw);
    if ((u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password) return u.href;
  } catch { /* invalid */ }
  return "";
}

function inlineMarkdown(text, fnDefs) {
  let s = esc(text);
  // Inline code first (protect content)
  const slots = [];
  const stash = html => {
    const id = `\u0003${slots.length}\u0004`;
    slots.push(html);
    return id;
  };
  s = s.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${code}</code>`));
  // Inline LaTeX $...$
  s = s.replace(/\$([^\s$][^$\n]*?[^\s$]|\S)\$/g, (_, expr) => {
    const unesc = expr.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    return stash(`<span class="re-formula" data-latex="${esc(unesc)}" data-display="inline">${renderLatexHtml(unesc, false)}</span>`);
  });
  // Footnote references [^id]
  s = s.replace(/\[\^([^\]]+)\]/g, (_, key) => {
    const note = fnDefs.get(key) || key;
    return stash(`<sup class="re-fn-ref" data-footnote="1" data-fn-note="${esc(note)}">[?]</sup>`);
  });
  // Images ![alt](url)
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (_, alt, url, title) => {
    const href = safeUrl(url.replace(/&amp;/g, "&"));
    if (!href) return esc(alt);
    return stash(`<figure class="re-figure" data-size="large"><img src="${esc(href)}" alt="${alt}" loading="lazy">${alt || title ? `<figcaption>${title || alt}</figcaption>` : ""}</figure>`);
  });
  // Links [label](url)
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    const href = safeUrl(url.replace(/&amp;/g, "&"), { allowHash: true });
    if (!href) return label;
    const ext = href.startsWith("http") ? ' target="_blank" rel="noopener noreferrer"' : "";
    return stash(`<a href="${esc(href)}"${ext}>${label}</a>`);
  });
  // Bold + Italic
  s = s.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  return s.replace(/\u0003(\d+)\u0004/g, (_, idx) => slots[Number(idx)]);
}

export function markdownToHtml(md) {
  const source = String(md ?? "").replace(/\r\n?/g, "\n");
  const lines = source.split("\n");
  const fnDefs = new Map();
  const bodyLines = [];
  for (const line of lines) {
    const fn = /^\[\^([^\]]+)\]:\s*(.+)$/.exec(line.trim());
    if (fn) fnDefs.set(fn[1], fn[2].trim());
    else bodyLines.push(line);
  }
  const out = [];
  let i = 0;
  while (i < bodyLines.length) {
    const line = bodyLines[i];
    const trimmed = line.trim();
    if (!trimmed) { i++; continue; }

    // Fenced code block
    const fence = /^```([A-Za-z0-9_-]*)\s*$/.exec(trimmed);
    if (fence) {
      const lang = fence[1] || "text";
      const buf = [];
      i++;
      while (i < bodyLines.length && !/^```\s*$/.test(bodyLines[i].trim())) {
        buf.push(bodyLines[i]);
        i++;
      }
      if (i < bodyLines.length) i++;
      out.push(`<pre class="re-code" data-lang="${esc(lang)}"><code data-lang="${esc(lang)}">${esc(buf.join("\n"))}</code></pre>`);
      continue;
    }

    // Block formula $$...$$
    if (trimmed.startsWith("$$")) {
      let expr = "";
      if (trimmed.length > 4 && trimmed.endsWith("$$")) {
        expr = trimmed.slice(2, -2).trim();
        i++;
      } else {
        const buf = [trimmed.slice(2)];
        i++;
        while (i < bodyLines.length) {
          const cur = bodyLines[i];
          if (cur.trim().endsWith("$$")) {
            buf.push(cur.trim().slice(0, -2));
            i++;
            break;
          }
          buf.push(cur);
          i++;
        }
        expr = buf.join("\n").trim();
      }
      out.push(`<div class="re-formula-block" data-latex="${esc(expr)}" data-display="block">${renderLatexHtml(expr, true)}</div>`);
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      out.push("<hr>");
      i++;
      continue;
    }

    // Headings
    const heading = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (heading) {
      const level = Math.min(2, heading[1].length);
      out.push(`<h${level}>${inlineMarkdown(heading[2].trim(), fnDefs)}</h${level}>`);
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const q = [];
      while (i < bodyLines.length && bodyLines[i].trim().startsWith(">")) {
        q.push(bodyLines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      out.push(`<blockquote>${q.map(row => inlineMarkdown(row, fnDefs)).join("<br>")}</blockquote>`);
      continue;
    }

    // Markdown table
    if (trimmed.includes("|") && i + 1 < bodyLines.length && /^\|?[\s:-]+\|[\s|:-]*$/.test(bodyLines[i + 1].trim())) {
      const splitCells = row => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim());
      const headers = splitCells(bodyLines[i]);
      i += 2;
      const rows = [];
      while (i < bodyLines.length && bodyLines[i].trim().includes("|")) {
        rows.push(splitCells(bodyLines[i]));
        i++;
      }
      const headHtml = `<thead><tr>${headers.map(h => `<th>${inlineMarkdown(h, fnDefs)}</th>`).join("")}</tr></thead>`;
      const bodyHtml = rows.length ? `<tbody>${rows.map(r => `<tr>${headers.map((_, ci) => `<td>${inlineMarkdown(r[ci] ?? "", fnDefs)}</td>`).join("")}</tr>`).join("")}</tbody>` : "";
      out.push(`<table class="re-table">${headHtml}${bodyHtml}</table>`);
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (i < bodyLines.length && /^[-*+]\s+/.test(bodyLines[i].trim())) {
        items.push(`<li>${inlineMarkdown(bodyLines[i].trim().replace(/^[-*+]\s+/, ""), fnDefs)}</li>`);
        i++;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < bodyLines.length && /^\d+\.\s+/.test(bodyLines[i].trim())) {
        items.push(`<li>${inlineMarkdown(bodyLines[i].trim().replace(/^\d+\.\s+/, ""), fnDefs)}</li>`);
        i++;
      }
      out.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Standalone image line
    const imgOnly = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(trimmed);
    if (imgOnly) {
      const href = safeUrl(imgOnly[2]);
      if (href) {
        const tile = href.match(/#tile=(4-4|3-4|3-2)-([0-3])-([0-3])$/);
        const crop = tile ? `re-tile re-grid-${tile[1]} re-x-${tile[2]} re-y-${tile[3]}` : "";
        const img = `<img src="${esc(tile ? href.slice(0, tile.index) : href)}" alt="${esc(imgOnly[1])}" loading="lazy">`;
        const caption = imgOnly[1] ? `<figcaption>${esc(imgOnly[1])}</figcaption>` : "";
        out.push(crop ? `<figure class="re-figure re-archive-figure" data-size="medium"><span class="${crop}">${img}</span>${caption}</figure>`
          : `<figure class="re-figure" data-size="large">${img}${caption}</figure>`);
        i++;
        continue;
      }
    }

    // Paragraph (join contiguous non-special lines)
    const para = [];
    while (
      i < bodyLines.length &&
      bodyLines[i].trim() &&
      !/^(?:#{1,3}\s|>|[-*+]\s|\d+\.\s|```|\$\$|---+$|\*\*\*+$)/.test(bodyLines[i].trim())
    ) {
      para.push(inlineMarkdown(bodyLines[i].trim(), fnDefs));
      i++;
    }
    out.push(`<p>${para.join("<br>")}</p>`);
  }
  return out.join("\n");
}

export function htmlToMarkdown(html) {
  const host = document.createElement("div");
  host.innerHTML = html || "";
  const footnotes = [];

  function walkInline(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const tag = node.tagName.toLowerCase();
    if (tag === "br") return "\n";
    if (node.hasAttribute("data-latex")) {
      const expr = node.getAttribute("data-latex") || "";
      return node.getAttribute("data-display") === "block" ? `\n$$\n${expr}\n$$\n` : `$${expr}$`;
    }
    if (node.hasAttribute("data-footnote")) {
      const note = node.getAttribute("data-fn-note") || "";
      footnotes.push(note);
      return `[^${footnotes.length}]`;
    }
    const inner = [...node.childNodes].map(walkInline).join("");
    if (tag === "strong" || tag === "b") return inner.trim() ? `**${inner}**` : "";
    if (tag === "em" || tag === "i") return inner.trim() ? `*${inner}*` : "";
    if (tag === "del" || tag === "s") return inner.trim() ? `~~${inner}~~` : "";
    if (tag === "code") return `\`${node.textContent}\``;
    if (tag === "a") {
      const href = node.getAttribute("href") || "";
      return href ? `[${inner || href}](${href})` : inner;
    }
    if (tag === "img") {
      const src = node.getAttribute("src") || "";
      const alt = node.getAttribute("alt") || "";
      return src ? `![${alt}](${src})` : "";
    }
    return inner;
  }

  function walkBlock(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent.trim();
      return t ? t : "";
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const tag = node.tagName.toLowerCase();
    if (node.hasAttribute("data-footnotes") || node.hasAttribute("data-toc")) return "";
    if (node.hasAttribute("data-latex") && node.getAttribute("data-display") === "block") {
      return `$$\n${node.getAttribute("data-latex") || ""}\n$$`;
    }
    if (node.hasAttribute("data-card")) {
      const title = node.getAttribute("data-card-title") || node.textContent.trim();
      const url = node.getAttribute("data-card-url") || node.querySelector("a")?.getAttribute("href") || "";
      return url ? `[${title}](${url})` : title;
    }
    if (node.hasAttribute("data-attachment")) {
      const name = node.getAttribute("data-file-name") || "附件";
      const url = node.getAttribute("data-file-url") || node.querySelector("a")?.getAttribute("href") || "";
      return url ? `[附件：${name}](${url})` : name;
    }
    if (node.hasAttribute("data-video")) {
      const url = node.getAttribute("data-video-url") || node.querySelector("video")?.getAttribute("src") || "";
      const title = node.getAttribute("data-video-title") || "视频";
      return url ? `[视频：${title}](${url})` : "";
    }
    if (tag === "h1") return `# ${walkInline(node).trim()}`;
    if (tag === "h2") return `## ${walkInline(node).trim()}`;
    if (tag === "h3") return `### ${walkInline(node).trim()}`;
    if (tag === "hr") return "---";
    if (tag === "blockquote") {
      return walkInline(node).split("\n").map(l => `> ${l}`).join("\n");
    }
    if (tag === "pre") {
      const lang = node.getAttribute("data-lang") || node.querySelector("code")?.getAttribute("data-lang") || "";
      return `\`\`\`${lang}\n${node.textContent.replace(/\n$/, "")}\n\`\`\``;
    }
    if (tag === "ul") {
      return [...node.children].filter(c => c.tagName === "LI").map(li => `- ${walkInline(li).trim()}`).join("\n");
    }
    if (tag === "ol") {
      return [...node.children].filter(c => c.tagName === "LI").map((li, i) => `${i + 1}. ${walkInline(li).trim()}`).join("\n");
    }
    if (tag === "figure") {
      const img = node.querySelector("img");
      const cap = node.querySelector("figcaption")?.textContent.trim() || img?.getAttribute("alt") || "";
      if (img) {
        // Keep the atlas crop when switching between the rich editor and Markdown.
        const tile = img.closest(".re-tile")?.className.match(/re-grid-(\d-\d) re-x-(\d) re-y-(\d)/);
        const crop = tile ? `#tile=${tile.slice(1).join("-")}` : "";
        return `![${cap}](${img.getAttribute("src") || ""}${crop})`;
      }
      return walkInline(node).trim();
    }
    if (tag === "table") {
      const rows = [...node.querySelectorAll("tr")].map(tr =>
        [...tr.children].map(cell => walkInline(cell).replace(/\s+/g, " ").replace(/\|/g, "\\|").trim())
      ).filter(r => r.length);
      if (!rows.length) return "";
      const cols = Math.max(...rows.map(r => r.length));
      const pad = r => [...r, ...Array(cols - r.length).fill("")];
      const head = pad(rows[0]);
      const rest = rows.slice(1).map(pad);
      return [
        `| ${head.join(" | ")} |`,
        `| ${Array(cols).fill("---").join(" | ")} |`,
        ...rest.map(r => `| ${r.join(" | ")} |`),
      ].join("\n");
    }
    if (tag === "p" || tag === "div") {
      const text = walkInline(node).trim();
      return text;
    }
    return [...node.childNodes].map(walkBlock).filter(Boolean).join("\n\n");
  }

  const blocks = [...host.childNodes].map(walkBlock).filter(Boolean);
  if (footnotes.length) {
    blocks.push(footnotes.map((note, idx) => `[^${idx + 1}]: ${note}`).join("\n"));
  }
  return blocks.join("\n\n").trim();
}

export function extractHeadings(container) {
  return [...container.querySelectorAll("h1, h2")].map((el, index) => {
    const id = `re-h-${index + 1}`;
    el.id = id;
    return { id, level: el.tagName === "H1" ? 1 : 2, text: el.textContent.trim() || `小节 ${index + 1}` };
  });
}

export function syncFootnotes(container, { interactive = true } = {}) {
  container.querySelectorAll("[data-footnotes]").forEach(el => el.remove());
  const refs = [...container.querySelectorAll("sup[data-footnote]")];
  if (!refs.length) return [];
  const items = [];
  refs.forEach((sup, idx) => {
    const num = idx + 1;
    const note = sup.getAttribute("data-fn-note") || "";
    const refId = `re-fnref-${num}`;
    const noteId = `re-fn-${num}`;
    sup.id = refId;
    sup.setAttribute("data-fn-id", String(num));
    sup.title = note;
    if (interactive) {
      sup.innerHTML = `<a href="#${noteId}" data-fn-ref="${noteId}">[${num}]</a>`;
    } else {
      sup.textContent = `[${num}]`;
    }
    items.push({ num, refId, noteId, note });
  });
  const section = document.createElement("section");
  section.className = "re-footnotes";
  section.setAttribute("data-footnotes", "1");
  section.setAttribute("contenteditable", "false");
  section.innerHTML = `<h3 class="re-footnotes-title">注释与参考</h3><ol>${items.map(item =>
    `<li id="${item.noteId}"><span>${esc(item.note)}</span>${interactive ? ` <a class="re-fn-back" href="#${item.refId}" data-fn-back="${item.refId}" aria-label="返回正文位置 ${item.num}">↩</a>` : ""}</li>`
  ).join("")}</ol>`;
  container.append(section);
  return items;
}

export function enhanceRichArticle(host, html, { showToc = false } = {}) {
  host.innerHTML = "";
  if (!html) return;
  const wrapper = document.createElement("div");
  wrapper.className = "re-article-shell";

  const article = document.createElement("div");
  article.className = "re-article";
  article.innerHTML = html;

  // Strip any unexpected dangerous nodes client-side as defense in depth
  article.querySelectorAll("script, style, iframe, object, embed, form").forEach(el => el.remove());
  for (const el of article.querySelectorAll("*")) {
    for (const attr of [...el.attributes]) {
      if (attr.name.toLowerCase().startsWith("on")) el.removeAttribute(attr.name);
      if ((attr.name === "href" || attr.name === "src") && !safeUrl(attr.value, { allowHash: attr.name === "href" })) {
        el.removeAttribute(attr.name);
      }
    }
  }

  // Hydrate LaTeX formulas
  for (const el of article.querySelectorAll("[data-latex]")) {
    const expr = el.getAttribute("data-latex") || "";
    const isBlock = el.getAttribute("data-display") === "block" || el.classList.contains("re-formula-block");
    el.innerHTML = renderLatexHtml(expr, isBlock);
  }

  // Hydrate code syntax highlighting + language badge
  for (const pre of article.querySelectorAll("pre")) {
    pre.classList.add("re-code");
    const code = pre.querySelector("code") || pre;
    const lang = pre.getAttribute("data-lang") || code.getAttribute("data-lang") || "text";
    pre.setAttribute("data-lang", lang);
    const plain = code.textContent;
    code.innerHTML = highlightCode(plain, lang);
  }

  // Ensure tables have zebra class and horizontal scroll wrapper
  for (const table of article.querySelectorAll("table")) {
    table.classList.add("re-table");
    if (!table.parentElement?.classList.contains("re-table-wrap")) {
      const wrap = document.createElement("div");
      wrap.className = "re-table-wrap";
      table.before(wrap);
      wrap.append(table);
    }
  }

  // Number & render footnotes
  syncFootnotes(article, { interactive: true });

  // Build TOC if enabled or >= 2 headings when showToc is true
  const headings = extractHeadings(article);
  if (showToc && headings.length) {
    const toc = document.createElement("nav");
    toc.className = "re-toc";
    toc.setAttribute("aria-label", "文章目录");
    toc.innerHTML = `<p class="re-toc-title">内容目录</p><ol>${headings.map(h =>
      `<li class="re-toc-l${h.level}"><button type="button" data-toc-jump="${esc(h.id)}">${esc(h.text)}</button></li>`
    ).join("")}</ol>`;
    toc.addEventListener("click", event => {
      const btn = event.target.closest("[data-toc-jump]");
      if (!btn) return;
      const target = article.querySelector(`#${CSS.escape(btn.dataset.tocJump)}`);
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    wrapper.classList.add("has-toc");
    wrapper.append(toc);
  }

  article.addEventListener("click", event => {
    const fnLink = event.target.closest("[data-fn-ref], [data-fn-back]");
    if (fnLink) {
      event.preventDefault();
      const targetId = fnLink.dataset.fnRef || fnLink.dataset.fnBack;
      const target = article.querySelector(`#${CSS.escape(targetId)}`);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.classList.add("is-flash");
        setTimeout(() => target.classList.remove("is-flash"), 1400);
      }
    }
  });

  wrapper.append(article);
  host.append(wrapper);
}
