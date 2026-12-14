import { esc, formatBytes, toast, uploadFile } from "./common.js";
import { icon } from "./icons.js";
import {
  extractHeadings, highlightCode, htmlToMarkdown, markdownToHtml,
  renderLatexHtml, safeUrl, syncFootnotes,
} from "./rich-render.js";

const CODE_LANGS = [
  ["text", "纯文本"], ["markdown", "Markdown"], ["html", "HTML"], ["css", "CSS"],
  ["javascript", "JavaScript"], ["python", "Python"], ["json", "JSON"], ["sql", "SQL"], ["bash", "Bash"],
];

const FORMULA_SYMBOLS = [
  ["\\frac{a}{b}", "a/b"], ["\\sqrt{x}", "√x"], ["x^{n}", "xⁿ"], ["x_{i}", "xᵢ"],
  ["\\sum_{i=1}^{n}", "∑"], ["\\int_{a}^{b}", "∫"], ["\\lim_{x \\to 0}", "lim"],
  ["\\alpha", "α"], ["\\beta", "β"], ["\\gamma", "γ"], ["\\delta", "δ"], ["\\theta", "θ"],
  ["\\lambda", "λ"], ["\\pi", "π"], ["\\sigma", "σ"], ["\\omega", "ω"], ["\\Delta", "Δ"],
  ["\\pm", "±"], ["\\times", "×"], ["\\div", "÷"], ["\\neq", "≠"], ["\\leq", "≤"],
  ["\\geq", "≥"], ["\\approx", "≈"], ["\\infty", "∞"], ["\\to", "→"], ["\\partial", "∂"],
];

const SHORTCUTS = [
  ["加粗", "Ctrl + B", "选中文字行内加粗"],
  ["斜体", "Ctrl + I", "选中文字斜体"],
  ["一级标题 (H1)", "Ctrl + Alt + 1 / Ctrl + Shift + 1", "或行首输入 # + 空格"],
  ["二级标题 (H2)", "Ctrl + Alt + 2 / Ctrl + Shift + 2", "或行首输入 ## + 空格"],
  ["无序列表", "Ctrl + L", "或行首输入 - + 空格"],
  ["有序列表", "Ctrl + Shift + L", "或行首输入 1. + 空格"],
  ["引用", "Ctrl + Shift + U", "或行首输入 > + 空格"],
  ["分割线", "Ctrl + Alt + S", "或输入 --- 后回车"],
  ["公式编辑 (LaTeX)", "Ctrl + Shift + E / Ctrl + Alt + E", "支持行内与行间公式"],
  ["撤销 / 恢复", "Ctrl + Z / Ctrl + Y", "支持工具栏插入内容回退"],
  ["快捷键帮助", "Shift + / (?)", "在非输入框区域按 ? 唤起"],
];

function openSimpleModal(title, bodyHtml, { wide = false, submitText = "插入", onMount, validate } = {}) {
  return new Promise(resolve => {
    const dialog = document.createElement("dialog");
    dialog.className = `re-dialog${wide ? " is-wide" : ""}`;
    dialog.innerHTML = `<form>
      <header class="re-dialog-head"><h3>${esc(title)}</h3>
        <button type="button" class="icon-button" data-re-cancel aria-label="关闭">${icon("close", { size: 16 })}</button>
      </header>
      <div class="re-dialog-body">${bodyHtml}<p class="small form-message" data-re-err role="status"></p></div>
      <footer class="re-dialog-foot">
        ${submitText ? `<button type="button" class="button" data-re-cancel>取消</button>
          <button type="submit" class="button primary">${esc(submitText)}</button>` :
          '<button type="button" class="button primary" data-re-cancel>关闭</button>'}
      </footer>
    </form>`;
    document.body.append(dialog);
    const form = dialog.querySelector("form");
    const err = dialog.querySelector("[data-re-err]");
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(value);
    };
    dialog.addEventListener("click", event => {
      if (event.target === dialog || event.target.closest("[data-re-cancel]")) finish(null);
    });
    dialog.addEventListener("cancel", event => { event.preventDefault(); finish(null); });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      err.textContent = "";
      try {
        const result = validate ? await validate(form, err) : Object.fromEntries(new FormData(form));
        if (result !== undefined) finish(result);
      } catch (error) {
        err.textContent = error.message;
      }
    });
    dialog.showModal();
    onMount?.(dialog, form, finish);
    form.querySelector("input, textarea, select")?.focus({ preventScroll: true });
  });
}

function openShortcutsHelp() {
  openSimpleModal("编辑器快捷键速查", `<table class="re-shortcut-table">
    <thead><tr><th>功能</th><th>快捷键</th><th>说明</th></tr></thead>
    <tbody>${SHORTCUTS.map(([name, key, note]) =>
      `<tr><td><strong>${esc(name)}</strong></td><td>${key.split(" / ").map(k => `<kbd>${esc(k)}</kbd>`).join(" / ")}</td><td class="muted">${esc(note)}</td></tr>`
    ).join("")}</tbody></table>
    <p class="small muted">Markdown 即时快捷输入：行首输入 <code># </code>、<code>## </code>、<code>&gt; </code>、<code>- </code>、<code>1. </code> 或 <code>---</code>、<code>\`\`\`</code> 自动转为对应格式；行内支持 <code>**粗体**</code>、<code>*斜体*</code>、<code>\`代码\`</code>。</p>`,
  { wide: true, submitText: "" });
}

async function openImageStudio(imgUrl, tile) {
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = async () => {
      if (tile) {
        const [, columns, rows, x, y] = tile.map(Number);
        const cell = document.createElement("canvas");
        cell.width = img.naturalWidth / columns;
        cell.height = img.naturalHeight / rows;
        cell.getContext("2d").drawImage(img, x * cell.width, y * cell.height, cell.width, cell.height,
          0, 0, cell.width, cell.height);
        tile = null;
        img.src = cell.toDataURL();
        return;
      }
      let crop = { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
      let dragging = null;
      const annotations = [];
      const result = await openSimpleModal("编辑图片（裁剪与文字标注）", `
        <div class="re-img-stage"><canvas data-studio-canvas></canvas></div>
        <div class="re-img-controls">
          <label>裁剪比例<select class="input" name="ratio">
            <option value="free">原图 / 自由框选</option>
            <option value="16:9">16 : 9 横幅</option>
            <option value="4:3">4 : 3 档案标准</option>
            <option value="1:1">1 : 1 方形</option>
          </select></label>
          <label>添加文字标注<input class="input" name="labelText" maxlength="40" placeholder="输入说明文字后点添加"></label>
          <label>标注颜色<input class="input" name="labelColor" type="color" value="#b03024"></label>
          <div class="actions">
            <button type="button" class="button" data-add-label>添加文字</button>
            <button type="button" class="button" data-reset-img>还原</button>
          </div>
        </div>
        <p class="small muted">提示：在图片上按住鼠标拖动可框选裁剪区域；添加文字后点击“应用并上传”保存新图。</p>
      `, {
        wide: true,
        submitText: "应用并上传",
        onMount(dialog, form) {
          const canvas = dialog.querySelector("[data-studio-canvas]");
          const ctx = canvas.getContext("2d");
          const scale = Math.min(1, 760 / img.naturalWidth, 420 / img.naturalHeight);
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          const draw = () => {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            for (const note of annotations) {
              ctx.font = `700 ${Math.max(14, Math.round(canvas.width * 0.036))}px "Noto Sans SC", sans-serif`;
              const pad = 6;
              const tw = ctx.measureText(note.text).width;
              ctx.fillStyle = "rgba(20,18,17,0.68)";
              ctx.fillRect(note.x - pad, note.y - 22, tw + pad * 2, 30);
              ctx.fillStyle = note.color;
              ctx.fillText(note.text, note.x, note.y);
            }
            const sx = crop.x * scale, sy = crop.y * scale, sw = crop.w * scale, sh = crop.h * scale;
            if (crop.x > 0 || crop.y > 0 || crop.w < img.naturalWidth || crop.h < img.naturalHeight) {
              ctx.fillStyle = "rgba(0,0,0,0.42)";
              ctx.fillRect(0, 0, canvas.width, sy);
              ctx.fillRect(0, sy + sh, canvas.width, canvas.height - (sy + sh));
              ctx.fillRect(0, sy, sx, sh);
              ctx.fillRect(sx + sw, sy, canvas.width - (sx + sw), sh);
              ctx.strokeStyle = "#fff";
              ctx.lineWidth = 2;
              ctx.strokeRect(sx, sy, sw, sh);
            }
          };
          draw();
          const toNatural = event => {
            const rect = canvas.getBoundingClientRect();
            return {
              x: Math.max(0, Math.min(img.naturalWidth, (event.clientX - rect.left) / rect.width * img.naturalWidth)),
              y: Math.max(0, Math.min(img.naturalHeight, (event.clientY - rect.top) / rect.height * img.naturalHeight)),
            };
          };
          canvas.addEventListener("pointerdown", event => {
            dragging = toNatural(event);
            canvas.setPointerCapture(event.pointerId);
          });
          canvas.addEventListener("pointermove", event => {
            if (!dragging) return;
            const cur = toNatural(event);
            const x = Math.min(dragging.x, cur.x);
            const y = Math.min(dragging.y, cur.y);
            const w = Math.max(40, Math.abs(cur.x - dragging.x));
            const h = Math.max(40, Math.abs(cur.y - dragging.y));
            crop = { x, y, w: Math.min(w, img.naturalWidth - x), h: Math.min(h, img.naturalHeight - y) };
            draw();
          });
          canvas.addEventListener("pointerup", () => { dragging = null; });
          form.elements.ratio.addEventListener("change", event => {
            const val = event.target.value;
            if (val === "free") {
              crop = { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
            } else {
              const [rw, rh] = val.split(":").map(Number);
              const target = rw / rh;
              let w = img.naturalWidth, h = img.naturalHeight;
              if (w / h > target) w = Math.round(h * target);
              else h = Math.round(w / target);
              crop = { x: Math.round((img.naturalWidth - w) / 2), y: Math.round((img.naturalHeight - h) / 2), w, h };
            }
            draw();
          });
          dialog.querySelector("[data-add-label]").addEventListener("click", () => {
            const text = form.elements.labelText.value.trim();
            if (!text) return;
            annotations.push({
              text,
              color: form.elements.labelColor.value || "#ffffff",
              x: 24,
              y: Math.min(canvas.height - 20, 44 + annotations.length * 38),
            });
            form.elements.labelText.value = "";
            draw();
          });
          dialog.querySelector("[data-reset-img]").addEventListener("click", () => {
            crop = { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
            annotations.length = 0;
            form.elements.ratio.value = "free";
            draw();
          });
        },
        async validate() {
          const out = document.createElement("canvas");
          const maxEdge = 1600;
          const s = Math.min(1, maxEdge / Math.max(crop.w, crop.h));
          out.width = Math.max(1, Math.round(crop.w * s));
          out.height = Math.max(1, Math.round(crop.h * s));
          const octx = out.getContext("2d");
          octx.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, out.width, out.height);
          const previewScale = Math.min(1, 760 / img.naturalWidth, 420 / img.naturalHeight);
          for (const note of annotations) {
            const nx = (note.x / previewScale - crop.x) * s;
            const ny = (note.y / previewScale - crop.y) * s;
            const fontSize = Math.max(18, Math.round(out.width * 0.036));
            octx.font = `700 ${fontSize}px "Noto Sans SC", sans-serif`;
            const tw = octx.measureText(note.text).width;
            octx.fillStyle = "rgba(20,18,17,0.68)";
            octx.fillRect(nx - 8, ny - fontSize, tw + 16, fontSize + 12);
            octx.fillStyle = note.color;
            octx.fillText(note.text, nx, ny);
          }
          const blob = await new Promise(res => out.toBlob(res, "image/jpeg", 0.9));
          if (!blob) throw new Error("无法导出编辑后的图片");
          const file = new File([blob], "edited-photo.jpg", { type: "image/jpeg" });
          return await uploadFile(file, { scope: "image" });
        },
      });
      resolve(result);
    };
    img.onerror = () => { toast("该图片跨域受限，无法在编辑器内裁剪"); resolve(null); };
    img.src = imgUrl;
  });
}

export function mountRichEditor(host, {
  initialHtml = "",
  initialToc = false,
  placeholder = "在此撰写非遗技艺详述、工艺故事与图文资料… 支持直接输入 Markdown 快捷语法（如 # 标题、**粗体**、> 引用、- 列表），也可粘贴或拖拽图片。",
  onVideoPicked = null,
  onChange = null,
} = {}) {
  let mode = "wysiwyg";
  let tocEnabled = Boolean(initialToc);
  let savedRange = null;
  let selectedFigure = null;
  let selectedCell = null;
  const history = [];
  let historyIndex = -1;
  let historyTimer = 0;

  host.innerHTML = `<div class="re-shell" data-rich-editor>
    <div class="re-toolbar" role="toolbar" aria-label="富文本编辑工具栏">
      <div class="re-tool-group">
        <button type="button" class="re-btn" data-cmd="undo" title="撤销 (Ctrl+Z)" aria-label="撤销">${icon("undo", { size: 15 })}</button>
        <button type="button" class="re-btn" data-cmd="redo" title="恢复 (Ctrl+Y)" aria-label="恢复">${icon("redo", { size: 15 })}</button>
      </div>
      <div class="re-tool-group">
        <select class="re-select" data-block-select aria-label="标题级别" title="标题级别">
          <option value="P">正文</option>
          <option value="H1">一级标题 H1</option>
          <option value="H2">二级标题 H2</option>
        </select>
        <button type="button" class="re-btn" data-cmd="bold" title="加粗 (Ctrl+B)"><strong>B</strong></button>
        <button type="button" class="re-btn" data-cmd="italic" title="斜体 (Ctrl+I)"><em>I</em></button>
        <button type="button" class="re-btn" data-cmd="inlineCode" title="行内代码"><code>&lt;/&gt;</code></button>
        <button type="button" class="re-btn" data-cmd="clear" title="清除格式" aria-label="清除格式">${icon("eraser", { size: 15 })}</button>
      </div>
      <div class="re-tool-group">
        <button type="button" class="re-btn" data-cmd="ul" title="无序列表 (Ctrl+L)">${icon("list", { size: 15 })}<span>列表</span></button>
        <button type="button" class="re-btn" data-cmd="ol" title="有序列表 (Ctrl+Shift+L)">1. 列表</button>
        <button type="button" class="re-btn" data-cmd="quote" title="引用 (Ctrl+Shift+U)">“引用”</button>
        <button type="button" class="re-btn" data-cmd="hr" title="分割线 (Ctrl+Alt+S)">—</button>
      </div>
      <div class="re-tool-group">
        <button type="button" class="re-btn" data-insert="image" title="上传或插入图片（支持一次多选最多 9 张）">${icon("image", { size: 15 })}<span>图片</span></button>
        <button type="button" class="re-btn" data-insert="link" title="插入纯文本链接或链接卡片">${icon("link", { size: 15 })}<span>链接</span></button>
        <button type="button" class="re-btn" data-insert="video" title="上传视频或填入视频地址">${icon("video", { size: 15 })}<span>视频</span></button>
        <button type="button" class="re-btn" data-insert="code" title="插入代码块">${icon("code", { size: 15 })}<span>代码</span></button>
        <button type="button" class="re-btn" data-insert="table" title="插入表格（斑马纹）">${icon("table", { size: 15 })}<span>表格</span></button>
        <button type="button" class="re-btn" data-insert="attachment" title="上传并插入附件">${icon("paperclip", { size: 15 })}<span>附件</span></button>
      </div>
      <div class="re-tool-group">
        <button type="button" class="re-btn" data-insert="formula" title="插入 LaTeX 公式 (Ctrl+Shift+E)">∑ 公式</button>
        <button type="button" class="re-btn" data-insert="footnote" title="插入自动编号注释/脚注">注</button>
        <button type="button" class="re-btn" data-cmd="toc" aria-pressed="${tocEnabled}" title="根据 H1/H2 自动生成目录">目录</button>
      </div>
      <div class="re-tool-group">
        <button type="button" class="re-btn" data-insert="import" title="导入 .md / .txt / .docx 文档">${icon("fileText", { size: 15 })}<span>导入</span></button>
        <button type="button" class="re-btn" data-cmd="markdown" aria-pressed="false" title="切换 Markdown 源码模式">MD</button>
      </div>
    </div>
    <div class="re-upload-bar" data-upload-bar hidden>
      <span data-upload-label>正在上传…</span>
      <progress max="100" value="0" data-upload-progress></progress>
    </div>
    <div class="re-upload-bar" data-upload-error hidden role="alert" style="background:#fff3f2;color:#96261d;border-bottom:1px solid #e9a7a1"></div>
    <div class="re-workspace${tocEnabled ? " has-toc" : ""}" data-workspace>
      <aside class="re-toc-pane" data-toc-pane ${tocEnabled ? "" : "hidden"}>
        <p class="re-toc-title">实时目录 (H1 / H2)</p>
        <div data-toc-list><p class="small muted">添加 H1 或 H2 标题后自动生成。</p></div>
      </aside>
      <div class="re-canvas-wrap" data-canvas-wrap>
        <div class="re-canvas" contenteditable="true" spellcheck="false" data-canvas data-placeholder="${esc(placeholder)}"></div>
        <textarea class="re-markdown-source" data-md-source hidden placeholder="Markdown 源码模式… 支持标题、列表、表格、代码块及 $$公式$$"></textarea>
        <div class="re-float-bar" data-float-bar hidden></div>
      </div>
    </div>
    <div class="re-statusbar">
      <div class="re-status-meta">
        <span data-word-count>0 字</span>
        <span data-heading-count>0 个标题</span>
        <span data-fn-count>0 条注释</span>
      </div>
      <div class="re-status-actions">
        <span class="small muted">支持拖拽/粘贴图片与 Markdown 快捷输入</span>
        <button type="button" class="re-status-link" data-shortcuts-help>${icon("keyboard", { size: 14 })} 快捷键 (Shift + /)</button>
      </div>
    </div>
    <input type="file" hidden multiple accept="image/jpeg,image/png,image/webp,image/gif" data-file-image>
    <input type="file" hidden accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.md,.csv,.zip,audio/*,video/*" data-file-attach>
    <input type="file" hidden accept=".md,.markdown,.txt,.docx" data-file-import>
    <input type="file" hidden accept="video/mp4,video/webm,video/ogg,video/quicktime,audio/mpeg,audio/wav,.mp4,.webm,.ogg,.mov,.mp3,.m3u8" data-file-video>
  </div>`;

  const shell = host.querySelector("[data-rich-editor]");
  const toolbar = shell.querySelector(".re-toolbar");
  const uploadBar = shell.querySelector("[data-upload-bar]");
  const uploadLabel = shell.querySelector("[data-upload-label]");
  const uploadProgress = shell.querySelector("[data-upload-progress]");
  const uploadErrorEl = shell.querySelector("[data-upload-error]");
  const workspace = shell.querySelector("[data-workspace]");
  const tocPane = shell.querySelector("[data-toc-pane]");
  const tocList = shell.querySelector("[data-toc-list]");
  const canvasWrap = shell.querySelector("[data-canvas-wrap]");
  const canvas = shell.querySelector("[data-canvas]");
  const mdSource = shell.querySelector("[data-md-source]");
  const floatBar = shell.querySelector("[data-float-bar]");
  const blockSelect = shell.querySelector("[data-block-select]");
  const wordCountEl = shell.querySelector("[data-word-count]");
  const headingCountEl = shell.querySelector("[data-heading-count]");
  const fnCountEl = shell.querySelector("[data-fn-count]");
  const fileImage = shell.querySelector("[data-file-image]");
  const fileAttach = shell.querySelector("[data-file-attach]");
  const fileImport = shell.querySelector("[data-file-import]");
  const fileVideo = shell.querySelector("[data-file-video]");

  function hideFloatBar() {
    floatBar.hidden = true;
    floatBar.innerHTML = "";
    if (selectedFigure) {
      selectedFigure.classList.remove("is-selected");
      selectedFigure = null;
    }
    selectedCell = null;
  }

  function hydrateCanvasNodes() {
    for (const el of canvas.querySelectorAll("[data-latex]")) {
      el.setAttribute("contenteditable", "false");
      const isBlock = el.getAttribute("data-display") === "block" || el.classList.contains("re-formula-block");
      el.innerHTML = renderLatexHtml(el.getAttribute("data-latex") || "", isBlock);
    }
    for (const el of canvas.querySelectorAll("[data-card], [data-attachment], [data-video]")) {
      el.setAttribute("contenteditable", "false");
    }
    for (const sup of canvas.querySelectorAll("sup[data-footnote]")) {
      sup.setAttribute("contenteditable", "false");
    }
  }

  function snapshot(immediate = false) {
    const commit = () => {
      const html = cleanCanvasHtml();
      if (history[historyIndex] === html) return;
      history.splice(historyIndex + 1);
      history.push(html);
      if (history.length > 60) history.shift();
      historyIndex = history.length - 1;
      updateUndoButtons();
    };
    clearTimeout(historyTimer);
    if (immediate) commit();
    else historyTimer = setTimeout(commit, 320);
  }

  function updateUndoButtons() {
    const u = toolbar.querySelector('[data-cmd="undo"]');
    const r = toolbar.querySelector('[data-cmd="redo"]');
    if (u) u.disabled = mode !== "wysiwyg" || historyIndex <= 0;
    if (r) r.disabled = mode !== "wysiwyg" || historyIndex >= history.length - 1;
  }

  function cleanCanvasHtml() {
    const clone = canvas.cloneNode(true);
    clone.querySelectorAll("[data-footnotes]").forEach(el => el.remove());
    clone.querySelectorAll(".is-selected").forEach(el => el.classList.remove("is-selected"));
    clone.querySelectorAll("[contenteditable]").forEach(el => el.removeAttribute("contenteditable"));
    return clone.innerHTML.trim();
  }

  function updateMeta() {
    const sourceText = mode === "markdown" ? mdSource.value : (canvas.innerText || "");
    const chars = sourceText.replace(/\s+/g, "").length;
    const minutes = Math.max(1, Math.ceil(chars / 350));
    wordCountEl.textContent = chars ? `${chars} 字 · 约 ${minutes} 分钟阅读` : "0 字";
    canvas.classList.toggle("is-empty", !chars && !canvas.querySelector("img, video, table, hr, [data-latex], [data-attachment], [data-card]"));

    const headings = extractHeadings(canvas);
    headingCountEl.textContent = `${headings.length} 个标题`;
    if (tocEnabled) {
      tocList.innerHTML = headings.length ? `<ol>${headings.map(h =>
        `<li class="re-toc-l${h.level}"><button type="button" data-re-toc="${esc(h.id)}">${esc(h.text)}</button></li>`
      ).join("")}</ol>` : '<p class="small muted">添加 H1 或 H2 标题后自动生成。</p>';
    }
    const fns = syncFootnotes(canvas, { interactive: false });
    fnCountEl.textContent = `${fns.length} 条注释`;
    onChange?.();
  }

  function saveSelection() {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && canvas.contains(sel.anchorNode)) {
      savedRange = sel.getRangeAt(0).cloneRange();
    }
  }

  function restoreSelection() {
    canvas.focus({ preventScroll: true });
    if (savedRange && canvas.contains(savedRange.startContainer)) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(savedRange);
    }
  }

  function currentBlock() {
    const sel = window.getSelection();
    let node = sel?.anchorNode;
    if (!node || !canvas.contains(node)) return null;
    if (node.nodeType === Node.TEXT_NODE) node = node.parentElement;
    while (node && node.parentElement !== canvas) {
      if (["P", "H1", "H2", "H3", "BLOCKQUOTE", "PRE", "LI", "DIV"].includes(node.tagName)) break;
      node = node.parentElement;
    }
    return node && node !== canvas ? node : null;
  }

  function insertHtmlAtCursor(html) {
    restoreSelection();
    const sel = window.getSelection();
    let range;
    if (sel && sel.rangeCount && canvas.contains(sel.anchorNode)) {
      range = sel.getRangeAt(0);
    } else {
      range = document.createRange();
      range.selectNodeContents(canvas);
      range.collapse(false);
    }
    range.deleteContents();
    const frag = range.createContextualFragment(html);
    const last = frag.lastChild;
    range.insertNode(frag);
    if (last) {
      range.setStartAfter(last);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    hydrateCanvasNodes();
    updateMeta();
    snapshot(true);
  }

  function insertBlockElement(html) {
    insertHtmlAtCursor(`${html}<p><br></p>`);
  }

  function toggleHeading(tag) {
    restoreSelection();
    const block = currentBlock();
    const target = block && block.tagName === tag ? "P" : tag;
    document.execCommand("formatBlock", false, `<${target}>`);
    syncToolbarState();
    updateMeta();
    snapshot(true);
  }

  function toggleQuote() {
    restoreSelection();
    const block = currentBlock();
    if (block?.closest("blockquote")) {
      document.execCommand("formatBlock", false, "<P>");
    } else {
      document.execCommand("formatBlock", false, "<BLOCKQUOTE>");
    }
    syncToolbarState();
    updateMeta();
    snapshot(true);
  }

  function toggleInlineCode() {
    restoreSelection();
    const sel = window.getSelection();
    const text = sel?.toString() || "";
    if (!text) {
      insertHtmlAtCursor("<code>代码</code>&nbsp;");
      return;
    }
    if (sel.anchorNode?.parentElement?.tagName === "CODE") {
      const codeEl = sel.anchorNode.parentElement;
      codeEl.replaceWith(document.createTextNode(codeEl.textContent));
    } else {
      insertHtmlAtCursor(`<code>${esc(text)}</code>`);
    }
    updateMeta();
    snapshot(true);
  }

  function clearFormatting() {
    restoreSelection();
    document.execCommand("removeFormat");
    document.execCommand("formatBlock", false, "<P>");
    updateMeta();
    snapshot(true);
  }

  function syncToolbarState() {
    if (mode !== "wysiwyg") return;
    const block = currentBlock();
    const tag = block?.tagName;
    blockSelect.value = tag === "H1" || tag === "H2" ? tag : "P";
    const setPressed = (cmd, active) => toolbar.querySelector(`[data-cmd="${cmd}"]`)?.setAttribute("aria-pressed", String(Boolean(active)));
    try {
      setPressed("bold", document.queryCommandState("bold"));
      setPressed("italic", document.queryCommandState("italic"));
      setPressed("ul", document.queryCommandState("insertUnorderedList"));
      setPressed("ol", document.queryCommandState("insertOrderedList"));
    } catch { /* ignore */ }
    setPressed("quote", Boolean(block?.closest("blockquote")));
  }

  // Instant Markdown shortcut typing inside WYSIWYG
  function tryMarkdownShortcuts() {
    const sel = window.getSelection();
    if (!sel || !sel.isCollapsed || !sel.anchorNode || sel.anchorNode.nodeType !== Node.TEXT_NODE) return;
    const textNode = sel.anchorNode;
    if (textNode.parentElement?.closest("pre, code")) return;
    const offset = sel.anchorOffset;
    const before = textNode.textContent.slice(0, offset);
    const block = currentBlock();

    // Block-level line-start triggers when user types a space
    const blockText = block ? block.textContent : textNode.textContent;
    if (before.endsWith(" ") && blockText.startsWith(before)) {
      const prefix = before.trimEnd();
      const applyBlockPrefix = action => {
        textNode.textContent = textNode.textContent.slice(offset);
        const r = document.createRange();
        r.setStart(textNode, 0);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        action();
      };
      if (prefix === "#") return applyBlockPrefix(() => toggleHeading("H1"));
      if (prefix === "##") return applyBlockPrefix(() => toggleHeading("H2"));
      if (prefix === ">") return applyBlockPrefix(() => toggleQuote());
      if (prefix === "-" || prefix === "*") return applyBlockPrefix(() => { document.execCommand("insertUnorderedList"); updateMeta(); snapshot(true); });
      if (prefix === "1.") return applyBlockPrefix(() => { document.execCommand("insertOrderedList"); updateMeta(); snapshot(true); });
    }

    // Inline Markdown shortcuts: **bold**, *italic*, `code`
    const patterns = [
      { re: /\*\*([^*\n]+)\*\*$/, wrap: t => `<strong>${esc(t)}</strong>` },
      { re: /(?<!\*)\*([^*\n]+)\*$/, wrap: t => `<em>${esc(t)}</em>` },
      { re: /`([^`\n]+)`$/, wrap: t => `<code>${esc(t)}</code>` },
    ];
    for (const { re, wrap } of patterns) {
      const m = re.exec(before);
      if (m) {
        const range = document.createRange();
        range.setStart(textNode, offset - m[0].length);
        range.setEnd(textNode, offset);
        sel.removeAllRanges();
        sel.addRange(range);
        insertHtmlAtCursor(`${wrap(m[1])}\u200B`);
        return;
      }
    }
  }

  function showUploadError(msg) {
    if (uploadErrorEl) {
      uploadErrorEl.textContent = msg;
      uploadErrorEl.hidden = !msg;
    }
    if (msg) toast(msg);
  }

  async function withUploadProgress(label, work) {
    showUploadError("");
    uploadBar.hidden = false;
    uploadLabel.textContent = label;
    uploadProgress.value = 1;
    try {
      return await work((pct, info) => {
        uploadProgress.value = pct;
        if (info?.text) uploadLabel.textContent = `${label} · ${info.text}`;
      });
    } catch (error) {
      showUploadError(`上传失败：${error.message}`);
      throw error;
    } finally {
      uploadBar.hidden = true;
      uploadProgress.value = 0;
    }
  }

  async function uploadAndInsertImages(files) {
    const batch = [...files].slice(0, 9);
    if (!batch.length) return;
    if (files.length > 9) toast("一次最多上传 9 张图片，已选取前 9 张");
    for (let i = 0; i < batch.length; i++) {
      const file = batch[i];
      try {
        const saved = await withUploadProgress(`图片 (${i + 1}/${batch.length}) ${file.name}`, onProg =>
          uploadFile(file, { scope: "image", onProgress: onProg })
        );
        insertBlockElement(`<figure class="re-figure" data-size="large"><img src="${esc(saved.url)}" alt="${esc(saved.filename)}" loading="lazy"><figcaption>${esc(saved.filename.replace(/\.[^.]+$/, ""))}</figcaption></figure>`);
      } catch {
        // Error banner & toast already shown by withUploadProgress.
      }
    }
  }

  async function uploadAndInsertAttachment(file) {
    if (!file) return;
    try {
      const saved = await withUploadProgress(`附件 ${file.name}`, onProg =>
        uploadFile(file, { onProgress: onProg })
      );
      const sizeText = formatBytes(saved.size);
      insertBlockElement(`<div class="re-attachment-card" data-attachment="1" data-file-url="${esc(saved.url)}" data-file-name="${esc(saved.filename)}" data-file-size="${esc(sizeText)}" data-file-type="${esc(saved.ext)}" contenteditable="false">
        <a href="${esc(saved.url)}" download="${esc(saved.filename)}">
          <span class="re-card-body"><span class="re-card-title">${esc(saved.filename)}</span>
          <span class="re-card-meta">附件 · ${esc(saved.ext.toUpperCase())} · ${esc(sizeText)}</span></span>
          <span class="re-card-badge">下载附件</span>
        </a></div>`);
      toast("附件已插入正文");
    } catch {
      // Error banner & toast already shown by withUploadProgress.
    }
  }

  async function openFormulaDialog(existingEl = null) {
    const initialLatex = existingEl?.getAttribute("data-latex") || "";
    const initialDisplay = existingEl?.getAttribute("data-display") === "block" ? "block" : "inline";
    const result = await openSimpleModal("公式编辑器 (LaTeX)", `
      <div class="re-symbol-grid" data-symbol-pad>${FORMULA_SYMBOLS.map(([tex, label]) =>
        `<button type="button" class="re-symbol-btn" data-tex="${esc(tex)}" title="${esc(tex)}">${esc(label)}</button>`
      ).join("")}</div>
      <label>显示方式<select class="input" name="display">
        <option value="inline" ${initialDisplay === "inline" ? "selected" : ""}>行内公式 ($...$)</option>
        <option value="block" ${initialDisplay === "block" ? "selected" : ""}>行间居中公式 ($$...$$)</option>
      </select></label>
      <label>LaTeX 代码<textarea class="input" name="latex" rows="3" placeholder="例如：\\frac{a+b}{2} 或 E = mc^2" spellcheck="false">${esc(initialLatex)}</textarea></label>
      <div class="re-formula-preview" data-formula-preview>${renderLatexHtml(initialLatex || "E = mc^2", initialDisplay === "block")}</div>
    `, {
      submitText: existingEl ? "更新公式" : "插入公式",
      onMount(dialog, form) {
        const preview = dialog.querySelector("[data-formula-preview]");
        const sync = () => {
          preview.innerHTML = renderLatexHtml(form.elements.latex.value, form.elements.display.value === "block");
        };
        form.elements.latex.addEventListener("input", sync);
        form.elements.display.addEventListener("change", sync);
        dialog.querySelector("[data-symbol-pad]").addEventListener("click", event => {
          const btn = event.target.closest("[data-tex]");
          if (!btn) return;
          const area = form.elements.latex;
          const s = area.selectionStart ?? area.value.length;
          const e = area.selectionEnd ?? area.value.length;
          area.value = area.value.slice(0, s) + btn.dataset.tex + area.value.slice(e);
          area.selectionStart = area.selectionEnd = s + btn.dataset.tex.length;
          area.focus();
          sync();
        });
      },
      validate(form) {
        const latex = form.elements.latex.value.trim();
        if (!latex) throw new Error("请输入 LaTeX 公式代码");
        return { latex, display: form.elements.display.value };
      },
    });
    if (!result) return;
    if (existingEl) {
      existingEl.setAttribute("data-latex", result.latex);
      existingEl.setAttribute("data-display", result.display);
      existingEl.className = result.display === "block" ? "re-formula-block" : "re-formula";
      existingEl.innerHTML = renderLatexHtml(result.latex, result.display === "block");
      updateMeta();
      snapshot(true);
    } else if (result.display === "block") {
      insertBlockElement(`<div class="re-formula-block" data-latex="${esc(result.latex)}" data-display="block" contenteditable="false">${renderLatexHtml(result.latex, true)}</div>`);
    } else {
      insertHtmlAtCursor(`<span class="re-formula" data-latex="${esc(result.latex)}" data-display="inline" contenteditable="false">${renderLatexHtml(result.latex, false)}</span>&nbsp;`);
    }
  }

  async function openLinkDialog() {
    const selectedText = window.getSelection()?.toString()?.trim() || "";
    const result = await openSimpleModal("插入链接", `
      <label>呈现方式<select class="input" name="style">
        <option value="text">纯文本链接</option>
        <option value="card">链接卡片（带标题与摘要）</option>
      </select></label>
      <label>链接地址<input class="input" name="url" type="url" placeholder="https://" required></label>
      <label>显示标题<input class="input" name="title" maxlength="160" value="${esc(selectedText)}" placeholder="例如：中国非物质文化遗产网项目介绍"></label>
      <label>卡片摘要（卡片模式选填）<input class="input" name="desc" maxlength="240" placeholder="简要说明链接内容"></label>
    `, {
      submitText: "插入链接",
      validate(form) {
        const url = safeUrl(form.elements.url.value);
        if (!url) throw new Error("请输入有效的 http:// 或 https:// 链接");
        const title = form.elements.title.value.trim() || url;
        return { style: form.elements.style.value, url, title, desc: form.elements.desc.value.trim() };
      },
    });
    if (!result) return;
    if (result.style === "card") {
      let hostLabel = result.url;
      try { hostLabel = new URL(result.url).host; } catch { /* local */ }
      const desc = result.desc || hostLabel;
      insertBlockElement(`<div class="re-link-card" data-card="1" data-card-url="${esc(result.url)}" data-card-title="${esc(result.title)}" data-card-desc="${esc(desc)}" contenteditable="false">
        <a href="${esc(result.url)}" target="_blank" rel="noopener noreferrer">
          <span class="re-card-body"><span class="re-card-title">${esc(result.title)}</span>
          <span class="re-card-meta">${esc(desc)}</span></span>
          <span class="re-card-badge">打开链接 ↗</span>
        </a></div>`);
    } else {
      insertHtmlAtCursor(`<a href="${esc(result.url)}" target="_blank" rel="noopener noreferrer">${esc(result.title)}</a>&nbsp;`);
    }
  }

  async function openVideoDialog() {
    let uploadedUrl = "";
    const result = await openSimpleModal("插入视频 / 关联弹幕播放器", `
      <label>视频播放地址<input class="input" name="url" placeholder="粘贴 mp4 / webm / m3u8 / flv 链接，或点击下方上传视频"></label>
      <div class="actions">
        <button type="button" class="button" data-pick-video>${icon("upload", { size: 15 })} 上传本地视频文件</button>
        <span class="small muted" data-video-hint>支持 MP4、WebM、OGG、MOV、MP3</span>
      </div>
      <label>视频标题（选填）<input class="input" name="title" maxlength="160" placeholder="例如：非遗传承人现场制作记录"></label>
      <label>插入方式<select class="input" name="target">
        ${onVideoPicked ? '<option value="player">设为档案「视频播放地址」（启用弹幕播放器）</option>' : ""}
        <option value="inline">嵌入图文正文内部</option>
      </select></label>
    `, {
      submitText: "确认",
      onMount(dialog, form) {
        const hint = dialog.querySelector("[data-video-hint]");
        dialog.querySelector("[data-pick-video]").addEventListener("click", () => {
          fileVideo.onchange = async () => {
            const f = fileVideo.files?.[0];
            fileVideo.value = "";
            if (!f) return;
            hint.className = "small muted";
            hint.textContent = `正在上传视频：${f.name} (${formatBytes(f.size)})…`;
            try {
              const saved = await withUploadProgress(`视频 ${f.name}`, onProg =>
                uploadFile(f, {
                  scope: "video",
                  onProgress: (pct, info) => {
                    onProg(pct, info);
                    hint.textContent = info?.text || `上传中 ${pct}%`;
                  },
                })
              );
              uploadedUrl = saved.url;
              form.elements.url.value = saved.url;
              if (!form.elements.title.value) form.elements.title.value = saved.filename.replace(/\.[^.]+$/, "");
              hint.textContent = `已上传：${saved.filename} (${formatBytes(saved.size)})`;
            } catch (error) {
              hint.className = "small form-message";
              hint.textContent = `上传失败：${error.message}`;
            }
          };
          fileVideo.click();
        });
      },
      validate(form) {
        const url = safeUrl(form.elements.url.value || uploadedUrl);
        if (!url) throw new Error("请填写有效的视频地址或先上传视频文件");
        return { url, title: form.elements.title.value.trim(), target: form.elements.target.value };
      },
    });
    if (!result) return;
    if (result.target === "player" && onVideoPicked) {
      onVideoPicked(result.url, result.title);
      toast("已填入档案「视频播放地址」，保存后将启用弹幕播放器");
    } else {
      insertBlockElement(`<div class="re-video-block" data-video="1" data-video-url="${esc(result.url)}" data-video-title="${esc(result.title)}" contenteditable="false">
        <video src="${esc(result.url)}" controls preload="metadata" playsinline></video>
        ${result.title ? `<div class="re-video-caption">${esc(result.title)}</div>` : ""}</div>`);
    }
  }

  async function openCodeDialog() {
    const result = await openSimpleModal("插入代码块", `
      <label>语言<select class="input" name="lang">${CODE_LANGS.map(([k, label]) => `<option value="${k}">${label}</option>`).join("")}</select></label>
      <label>代码内容<textarea class="input" name="code" rows="6" spellcheck="false" placeholder="粘贴或输入代码…"></textarea></label>
    `, {
      submitText: "插入代码块",
      validate(form) {
        const code = form.elements.code.value;
        if (!code.trim()) throw new Error("请输入代码内容");
        return { lang: form.elements.lang.value, code };
      },
    });
    if (!result) return;
    insertBlockElement(`<pre class="re-code" data-lang="${esc(result.lang)}"><code data-lang="${esc(result.lang)}">${highlightCode(result.code, result.lang)}</code></pre>`);
  }

  async function openTableDialog() {
    const result = await openSimpleModal("插入表格（斑马纹）", `
      <div class="admin-fields">
        <label>行数（含表头）<input class="input" type="number" name="rows" min="2" max="20" value="4" required></label>
        <label>列数<input class="input" type="number" name="cols" min="2" max="10" value="3" required></label>
      </div>
      <p class="small muted">插入后点击任意单元格可随时增删行与列。</p>
    `, {
      submitText: "插入表格",
      validate(form) {
        const rows = Math.max(2, Math.min(20, Number(form.elements.rows.value) || 4));
        const cols = Math.max(2, Math.min(10, Number(form.elements.cols.value) || 3));
        return { rows, cols };
      },
    });
    if (!result) return;
    const head = `<thead><tr>${Array.from({ length: result.cols }, (_, c) => `<th>列标题 ${c + 1}</th>`).join("")}</tr></thead>`;
    const body = `<tbody>${Array.from({ length: result.rows - 1 }, () =>
      `<tr>${Array.from({ length: result.cols }, () => "<td></td>").join("")}</tr>`
    ).join("")}</tbody>`;
    insertBlockElement(`<table class="re-table">${head}${body}</table>`);
  }

  async function openFootnoteDialog(existingSup = null) {
    const result = await openSimpleModal(existingSup ? "编辑注释 / 脚注" : "插入注释 / 脚注", `
      <label>注释内容<textarea class="input" name="note" rows="3" maxlength="400" placeholder="填写文献出处、地方方言解释或补充说明…">${esc(existingSup?.getAttribute("data-fn-note") || "")}</textarea></label>
      <p class="small muted">脚注序号会自动根据在正文中的出现顺序计算与顺延，无需手动编号。</p>
    `, {
      submitText: existingSup ? "更新注释" : "插入注释",
      validate(form) {
        const note = form.elements.note.value.trim();
        if (!note) throw new Error("请填写注释内容");
        return { note };
      },
    });
    if (!result) return;
    if (existingSup) {
      existingSup.setAttribute("data-fn-note", result.note);
      updateMeta();
      snapshot(true);
    } else {
      insertHtmlAtCursor(`<sup class="re-fn-ref" data-footnote="1" data-fn-note="${esc(result.note)}" contenteditable="false">[?]</sup>&nbsp;`);
    }
  }

  function showFigureFloatBar(fig) {
    hideFloatBar();
    selectedFigure = fig;
    fig.classList.add("is-selected");
    const size = fig.getAttribute("data-size") || "large";
    floatBar.innerHTML = `
      <button type="button" data-fig-size="small" class="${size === "small" ? "is-active" : ""}">小图</button>
      <button type="button" data-fig-size="medium" class="${size === "medium" ? "is-active" : ""}">中图</button>
      <button type="button" data-fig-size="large" class="${size === "large" ? "is-active" : ""}">大图</button>
      <button type="button" data-fig-caption>注释</button>
      <button type="button" data-fig-studio>裁剪/标注</button>
      <button type="button" data-fig-delete class="is-danger">删除</button>`;
    const box = fig.getBoundingClientRect();
    const wrapBox = canvasWrap.getBoundingClientRect();
    floatBar.style.top = `${Math.max(6, box.top - wrapBox.top + 6)}px`;
    floatBar.style.left = `${Math.max(8, Math.min(wrapBox.width - 280, box.left - wrapBox.left))}px`;
    floatBar.hidden = false;
  }

  function showTableFloatBar(cell) {
    hideFloatBar();
    selectedCell = cell;
    floatBar.innerHTML = `
      <button type="button" data-tbl="row-above">+上方行</button>
      <button type="button" data-tbl="row-below">+下方行</button>
      <button type="button" data-tbl="col-left">+左列</button>
      <button type="button" data-tbl="col-right">+右列</button>
      <button type="button" data-tbl="del-row" class="is-danger">删行</button>
      <button type="button" data-tbl="del-col" class="is-danger">删列</button>
      <button type="button" data-tbl="del-table" class="is-danger">删表</button>`;
    const table = cell.closest("table");
    const box = table.getBoundingClientRect();
    const wrapBox = canvasWrap.getBoundingClientRect();
    floatBar.style.top = `${Math.max(6, box.top - wrapBox.top - 36)}px`;
    floatBar.style.left = `${Math.max(8, box.left - wrapBox.left)}px`;
    floatBar.hidden = false;
  }

  // Toolbar click handlers
  toolbar.addEventListener("mousedown", event => {
    if (event.target.closest("button")) event.preventDefault();
  });

  blockSelect.addEventListener("change", () => {
    if (mode !== "wysiwyg") return;
    restoreSelection();
    document.execCommand("formatBlock", false, `<${blockSelect.value}>`);
    updateMeta();
    snapshot(true);
  });

  toolbar.addEventListener("click", async event => {
    const cmdBtn = event.target.closest("[data-cmd]");
    if (cmdBtn) {
      const cmd = cmdBtn.dataset.cmd;
      if (cmd === "toc") {
        tocEnabled = !tocEnabled;
        cmdBtn.setAttribute("aria-pressed", String(tocEnabled));
        workspace.classList.toggle("has-toc", tocEnabled);
        tocPane.hidden = !tocEnabled;
        updateMeta();
        return;
      }
      if (cmd === "markdown") {
        hideFloatBar();
        if (mode === "wysiwyg") {
          mdSource.value = htmlToMarkdown(cleanCanvasHtml());
          canvas.hidden = true;
          mdSource.hidden = false;
          mode = "markdown";
          cmdBtn.setAttribute("aria-pressed", "true");
          mdSource.focus();
        } else {
          canvas.innerHTML = markdownToHtml(mdSource.value);
          hydrateCanvasNodes();
          mdSource.hidden = true;
          canvas.hidden = false;
          mode = "wysiwyg";
          cmdBtn.setAttribute("aria-pressed", "false");
          updateMeta();
          snapshot(true);
          canvas.focus();
        }
        updateUndoButtons();
        return;
      }
      if (mode !== "wysiwyg") { toast("请先切回所见即所得模式使用排版按钮"); return; }
      if (cmd === "undo" && historyIndex > 0) {
        historyIndex--;
        canvas.innerHTML = history[historyIndex];
        hydrateCanvasNodes();
        updateMeta();
        updateUndoButtons();
      } else if (cmd === "redo" && historyIndex < history.length - 1) {
        historyIndex++;
        canvas.innerHTML = history[historyIndex];
        hydrateCanvasNodes();
        updateMeta();
        updateUndoButtons();
      } else if (cmd === "bold") {
        restoreSelection();
        document.execCommand("bold");
        syncToolbarState();
        snapshot(true);
      } else if (cmd === "italic") {
        restoreSelection();
        document.execCommand("italic");
        syncToolbarState();
        snapshot(true);
      } else if (cmd === "inlineCode") {
        toggleInlineCode();
      } else if (cmd === "clear") {
        clearFormatting();
      } else if (cmd === "ul") {
        restoreSelection();
        document.execCommand("insertUnorderedList");
        syncToolbarState();
        snapshot(true);
      } else if (cmd === "ol") {
        restoreSelection();
        document.execCommand("insertOrderedList");
        syncToolbarState();
        snapshot(true);
      } else if (cmd === "quote") {
        toggleQuote();
      } else if (cmd === "hr") {
        insertBlockElement("<hr>");
      }
      return;
    }

    const insBtn = event.target.closest("[data-insert]");
    if (!insBtn) return;
    const kind = insBtn.dataset.insert;
    if (mode !== "wysiwyg" && kind !== "import") {
      toast("请先切回所见即所得模式插入媒体元素");
      return;
    }
    saveSelection();
    if (kind === "image") fileImage.click();
    else if (kind === "attachment") fileAttach.click();
    else if (kind === "import") fileImport.click();
    else if (kind === "link") await openLinkDialog();
    else if (kind === "video") await openVideoDialog();
    else if (kind === "code") await openCodeDialog();
    else if (kind === "table") await openTableDialog();
    else if (kind === "formula") await openFormulaDialog();
    else if (kind === "footnote") await openFootnoteDialog();
  });

  // File pickers
  fileImage.addEventListener("change", async () => {
    const files = [...(fileImage.files || [])];
    fileImage.value = "";
    await uploadAndInsertImages(files);
  });

  fileAttach.addEventListener("change", async () => {
    const file = fileAttach.files?.[0];
    fileAttach.value = "";
    await uploadAndInsertAttachment(file);
  });

  fileImport.addEventListener("change", async () => {
    const file = fileImport.files?.[0];
    fileImport.value = "";
    if (!file) return;
    try {
      let md = "";
      if (/\.docx$/i.test(file.name)) {
        const res = await withUploadProgress(`正在解析文档：${file.name}`, pct =>
          uploadFile(file, { endpoint: "/api/import-document", onProgress: pct })
        );
        md = res.markdown || "";
      } else {
        md = await file.text();
      }
      if (!md.trim()) { toast("文档内容为空"); return; }
      if (mode === "markdown") {
        mdSource.value = mdSource.value ? `${mdSource.value}\n\n${md}` : md;
        updateMeta();
      } else {
        const html = markdownToHtml(md);
        if (canvas.innerText.trim()) insertHtmlAtCursor(html);
        else {
          canvas.innerHTML = html;
          hydrateCanvasNodes();
          updateMeta();
          snapshot(true);
        }
      }
      toast(`已导入文档：${file.name}`);
    } catch (error) {
      toast(error.message);
    }
  });

  // Float bar actions (image + table)
  floatBar.addEventListener("click", async event => {
    const btn = event.target.closest("button");
    if (!btn) return;
    if (selectedFigure) {
      const fig = selectedFigure;
      if (btn.dataset.figSize) {
        fig.setAttribute("data-size", btn.dataset.figSize);
        showFigureFloatBar(fig);
        snapshot(true);
      } else if (btn.hasAttribute("data-fig-caption")) {
        const existing = fig.querySelector("figcaption")?.textContent || "";
        const res = await openSimpleModal("图片注释", `<label>注释文字<input class="input" name="cap" maxlength="160" value="${esc(existing)}" placeholder="输入图片说明文字"></label>`, { submitText: "保存注释" });
        if (res) {
          let capEl = fig.querySelector("figcaption");
          if (res.cap.trim()) {
            if (!capEl) { capEl = document.createElement("figcaption"); fig.append(capEl); }
            capEl.textContent = res.cap.trim();
          } else capEl?.remove();
          snapshot(true);
        }
      } else if (btn.hasAttribute("data-fig-studio")) {
        const imgEl = fig.querySelector("img");
        if (!imgEl) return;
        const wrapper = imgEl.closest(".re-tile");
        const crop = wrapper?.className.match(/re-grid-([34])-([24]) re-x-([0-3]) re-y-([0-3])/);
        const saved = await openImageStudio(imgEl.src, crop);
        if (saved?.url) {
          if (crop) wrapper.replaceWith(imgEl);
          imgEl.src = saved.url;
          toast("已更新编辑后的图片");
          snapshot(true);
        }
      } else if (btn.hasAttribute("data-fig-delete")) {
        fig.remove();
        hideFloatBar();
        updateMeta();
        snapshot(true);
      }
      return;
    }
    if (selectedCell) {
      const cell = selectedCell;
      const tr = cell.closest("tr");
      const table = cell.closest("table");
      const colIdx = [...tr.children].indexOf(cell);
      const act = btn.dataset.tbl;
      if (act === "row-above" || act === "row-below") {
        const isHead = tr.parentElement.tagName === "THEAD";
        const newRow = document.createElement("tr");
        const tag = isHead && act === "row-above" ? "th" : "td";
        for (let i = 0; i < tr.children.length; i++) newRow.append(document.createElement(tag));
        if (isHead && act === "row-below") {
          const tbody = table.querySelector("tbody") || table.appendChild(document.createElement("tbody"));
          tbody.prepend(newRow);
        } else if (act === "row-above") tr.before(newRow);
        else tr.after(newRow);
      } else if (act === "col-left" || act === "col-right") {
        for (const row of table.querySelectorAll("tr")) {
          const ref = row.children[colIdx] || row.lastElementChild;
          const el = document.createElement(row.parentElement.tagName === "THEAD" ? "th" : "td");
          if (act === "col-left") ref.before(el);
          else ref.after(el);
        }
      } else if (act === "del-row") {
        if (table.querySelectorAll("tr").length <= 1) table.remove();
        else tr.remove();
        hideFloatBar();
      } else if (act === "del-col") {
        if (tr.children.length <= 1) table.remove();
        else for (const row of table.querySelectorAll("tr")) row.children[colIdx]?.remove();
        hideFloatBar();
      } else if (act === "del-table") {
        table.remove();
        hideFloatBar();
      }
      updateMeta();
      snapshot(true);
    }
  });

  // Canvas interactions
  canvas.addEventListener("input", () => {
    tryMarkdownShortcuts();
    updateMeta();
    snapshot(false);
  });

  canvas.addEventListener("keyup", () => { saveSelection(); syncToolbarState(); });
  canvas.addEventListener("mouseup", () => { saveSelection(); syncToolbarState(); });

  canvas.addEventListener("click", event => {
    const fig = event.target.closest("figure.re-figure");
    if (fig) { showFigureFloatBar(fig); return; }
    const cell = event.target.closest("td, th");
    if (cell && canvas.contains(cell)) { showTableFloatBar(cell); return; }
    const sup = event.target.closest("sup[data-footnote]");
    if (sup) { openFootnoteDialog(sup); return; }
    hideFloatBar();
  });

  canvas.addEventListener("dblclick", event => {
    const formula = event.target.closest("[data-latex]");
    if (formula) { event.preventDefault(); openFormulaDialog(formula); }
  });

  // Drag & drop / Paste images directly into editor
  canvas.addEventListener("paste", async event => {
    const files = [...(event.clipboardData?.files || [])].filter(f => f.type.startsWith("image/"));
    if (files.length) {
      event.preventDefault();
      saveSelection();
      await uploadAndInsertImages(files);
    }
  });
  canvas.addEventListener("dragover", event => {
    if (event.dataTransfer?.types?.includes("Files")) event.preventDefault();
  });
  canvas.addEventListener("drop", async event => {
    const files = [...(event.dataTransfer?.files || [])];
    if (!files.length) return;
    event.preventDefault();
    const imgs = files.filter(f => f.type.startsWith("image/"));
    const others = files.filter(f => !f.type.startsWith("image/"));
    if (imgs.length) await uploadAndInsertImages(imgs);
    for (const file of others) await uploadAndInsertAttachment(file);
  });

  // Keyboard shortcuts (Zhihu reference table)
  canvas.addEventListener("keydown", event => {
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();

    // Enter triggers for --- and ```
    if (event.key === "Enter" && !mod && !event.shiftKey) {
      const block = currentBlock();
      const raw = block?.textContent?.trim() || "";
      if (/^(?:---+|\*\*\*+)$/.test(raw)) {
        event.preventDefault();
        block.remove();
        insertBlockElement("<hr>");
        return;
      }
      const fence = /^```([A-Za-z0-9_-]*)$/.exec(raw);
      if (fence) {
        event.preventDefault();
        const lang = fence[1] || "text";
        block.remove();
        insertBlockElement(`<pre class="re-code" data-lang="${esc(lang)}"><code data-lang="${esc(lang)}">// 在此输入代码</code></pre>`);
        return;
      }
    }

    if (!mod) return;
    if (key === "z" && !event.shiftKey) {
      if (historyIndex > 0) {
        event.preventDefault();
        historyIndex--;
        canvas.innerHTML = history[historyIndex];
        hydrateCanvasNodes();
        updateMeta();
        updateUndoButtons();
      }
    } else if (key === "y" || (key === "z" && event.shiftKey)) {
      if (historyIndex < history.length - 1) {
        event.preventDefault();
        historyIndex++;
        canvas.innerHTML = history[historyIndex];
        hydrateCanvasNodes();
        updateMeta();
        updateUndoButtons();
      }
    } else if (key === "b" && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      document.execCommand("bold");
      syncToolbarState();
      snapshot(true);
    } else if (key === "i" && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      document.execCommand("italic");
      syncToolbarState();
      snapshot(true);
    } else if ((event.altKey || event.shiftKey) && (event.code === "Digit1" || key === "1" || key === "!")) {
      event.preventDefault();
      toggleHeading("H1");
    } else if ((event.altKey || event.shiftKey) && (event.code === "Digit2" || key === "2" || key === "@")) {
      event.preventDefault();
      toggleHeading("H2");
    } else if (key === "l" && !event.altKey) {
      event.preventDefault();
      document.execCommand(event.shiftKey ? "insertOrderedList" : "insertUnorderedList");
      syncToolbarState();
      snapshot(true);
    } else if (key === "u" && event.shiftKey) {
      event.preventDefault();
      toggleQuote();
    } else if (key === "s" && event.altKey) {
      event.preventDefault();
      insertBlockElement("<hr>");
    } else if (key === "e" && (event.shiftKey || event.altKey)) {
      event.preventDefault();
      saveSelection();
      openFormulaDialog();
    }
  });

  // TOC click jump inside editor
  tocPane.addEventListener("click", event => {
    const btn = event.target.closest("[data-re-toc]");
    if (!btn) return;
    const target = canvas.querySelector(`#${CSS.escape(btn.dataset.reToc)}`);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
  });

  // Markdown textarea live count
  mdSource.addEventListener("input", () => updateMeta());

  // Shortcuts help button & Shift+/ global listener outside inputs
  shell.querySelector("[data-shortcuts-help]").addEventListener("click", openShortcutsHelp);
  const onDocKeydown = event => {
    if (!shell.isConnected) return;
    const active = document.activeElement;
    const inEditable = active && (active.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName));
    if (!inEditable && event.key === "?" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      openShortcutsHelp();
    }
  };
  document.addEventListener("keydown", onDocKeydown);

  // Initialize content
  canvas.innerHTML = initialHtml || "";
  hydrateCanvasNodes();
  updateMeta();
  snapshot(true);

  return {
    getValue() {
      const html = mode === "markdown" ? markdownToHtml(mdSource.value) : cleanCanvasHtml();
      const plain = (mode === "markdown" ? mdSource.value : canvas.innerText || "").trim();
      return { html, tocEnabled, plainText: plain };
    },
    setValue(html, toc = tocEnabled) {
      tocEnabled = Boolean(toc);
      workspace.classList.toggle("has-toc", tocEnabled);
      tocPane.hidden = !tocEnabled;
      toolbar.querySelector('[data-cmd="toc"]')?.setAttribute("aria-pressed", String(tocEnabled));
      if (mode === "markdown") {
        mdSource.value = htmlToMarkdown(html || "");
      } else {
        canvas.innerHTML = html || "";
        hydrateCanvasNodes();
      }
      updateMeta();
      snapshot(true);
    },
    insertMarkdown(md) {
      const html = markdownToHtml(md);
      if (mode === "markdown") {
        mdSource.value = mdSource.value ? `${mdSource.value}\n\n${md}` : md;
      } else {
        canvas.innerHTML = canvas.innerHTML.trim() ? `${cleanCanvasHtml()}\n${html}` : html;
        hydrateCanvasNodes();
      }
      updateMeta();
      snapshot(true);
    },
    destroy() {
      clearTimeout(historyTimer);
      document.removeEventListener("keydown", onDocKeydown);
    },
  };
}
