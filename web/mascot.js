import { guideCatalog } from "./app.js";
import { dishIllustration } from "./dish-images.js";
import VOICE from "./mascot-voice.js";
import { analytics } from "./analytics.js";
/* ==========================================================================
   寻味非遗 · 吉祥物「笼笼」交互模块
   - 双形态：软萌形态 <-> 云游仙子（离屏解码、单立绘切换）
   - 待机：呼吸浮动、随机眨眼、偶尔自己玩
   - 动作：打招呼 / 请吃点心（蒸笼冒热气）/ 开心跳 / 戳一戳
   - 支持：深浅主题、减少动态效果、移动端（避开底部导航）、可拖拽、可收起
   调试钩子：URL 加 #xw-blink / #xw-fairy / #xw-wave / #xw-treat / #xw-hop / #xw-dark / #xw-say
   ========================================================================== */

// The guide's small Markdown subset. Model text is always a text node, never HTML.
function appendGuideAnswer(parent, text, cite) {
  const doc = parent.ownerDocument;
  const inline = (element, value) => {
    const tokens = /\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\[([1-9]\d{0,2})\]|〔网([1-9]\d{0,2})〕/g;
    let cursor = 0;
    for (const match of value.matchAll(tokens)) {
      if (cursor < match.index) element.append(value.slice(cursor, match.index));
      const [literal, bold, italic, archive, web] = match;
      if (bold || italic) {
        const tag = doc.createElement(bold ? "strong" : "em");
        inline(tag, bold || italic);
        element.append(tag);
      } else {
        element.append(cite(Boolean(web), Number(archive || web), literal) || literal);
      }
      cursor = match.index + literal.length;
    }
    if (cursor < value.length) element.append(value.slice(cursor));
  };

  let paragraph, list, listKind;
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) {
      paragraph = list = listKind = null;
      continue;
    }
    const heading = /^(#{1,6})[ \t]+(.+)$/.exec(line);
    if (heading) {
      paragraph = list = listKind = null;
      // The dialog already has its own title. Don't produce duplicate h1s.
      const title = doc.createElement(heading[1].length < 3 ? "h3" : "h4");
      inline(title, heading[2].replace(/[ \t]+#+$/, ""));
      parent.append(title);
      continue;
    }
    const item = /^(?:([-+*•])|([1-9]\d{0,2})[.)、])[ \t]+(.+)$/.exec(line);
    if (item) {
      paragraph = null;
      const kind = item[2] ? "ol" : "ul";
      if (kind !== listKind) {
        listKind = kind;
        list = doc.createElement(kind);
        if (item[2]) list.start = Number(item[2]);
        parent.append(list);
      }
      const li = doc.createElement("li");
      if (item[2]) li.value = Number(item[2]);
      inline(li, item[3]);
      list.append(li);
      continue;
    }
    list = listKind = null;
    if (!paragraph) {
      paragraph = doc.createElement("p");
      parent.append(paragraph);
    } else {
      paragraph.append(doc.createElement("br"));
    }
    inline(paragraph, line);
  }
}

(() => {
  const W = window, D = document;

  /* ---------- 立绘与眼部数据（坐标为各立绘内的百分比，实测校准） ---------- */
  const FORMS = {
    chibi: {
      name: "软萌形态",
      src: "/assets/mascot-chibi.webp",
      portrait: "welcome",
      steam: { left: "27%", top: "43%" }, // 蒸笼口（热气起点）
      eyes: {
        skin: "#fddcd4",
        lids: [
          { left: 31.2, top: 26.0, width: 9.6, height: 6.6 },
          { left: 46.0, top: 26.0, width: 9.6, height: 6.6 },
        ],
      },
    },
    fairy: {
      name: "云游仙子",
      src: "/assets/mascot-fairy.webp",
      portrait: "fairy",
      steam: { left: "29%", top: "38%" },
      eyes: {
        skin: "#fdeeea",
        lids: [
          { left: 39.2, top: 17.6, width: 5.0, height: 3.0 },
          { left: 44.9, top: 17.2, width: 5.2, height: 2.9 },
        ],
      },
    },
  };

  const STORE_KEY = "xw-mascot";
  // A first-time visitor meets the local guide for each chapter. A hand-picked
  // form always wins, including choices saved by older versions of the site.
  const CHAPTERS = {
    home: "chibi",
    map: "fairy",
    atlas: "fairy",
    support: "chibi",
    dish: "fairy",
    contribute: "fairy",
    coverage: "fairy",
    fun: "chibi",
    kitchen: "chibi",
    cook: "chibi",
    guess: "chibi",
    cards: "chibi",
    account: "fairy",
    login: "chibi",
    register: "chibi",
  };
  function chapter() {
    const view = W.location.hash.slice(1).split(/[/?]/, 1)[0];
    if (view === "saved") return "account";
    if (view === "cards" && new URLSearchParams(W.location.hash.split("?")[1]).get("tab") === "trail") return "guess";
    return Object.hasOwn(CHAPTERS, view) || view === "admin" ? view : "home";
  }
  const chapterLine = () => "chapter-" + chapter();
  const randomLine = group => pick(Object.keys(VOICE).filter(key => key.startsWith(group + "-")));

  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const motionQuery = W.matchMedia("(prefers-reduced-motion: reduce)");
  const motionAllowed = () => !motionQuery.matches && D.documentElement.dataset.backgroundMotion !== "off";
  const hash = D.location.hash || "";

  /* ---------- 注入样式（动态 link 是异步的，等它就绪再渲染） ---------- */
  function injectStyles() {
    if (D.querySelector('link[href$="mascot.css"]')) return null;
    const link = D.createElement("link");
    link.rel = "stylesheet";
    link.href = "/mascot.css";
    D.head.appendChild(link);
    return link;
  }

  /* ---------- 笼笼寻味手记：同源 API，支持历史对话查看与管理 ---------- */
  function chatPlayerId() {
    const KEY = "xunwei-player";
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(parsed)) {
          return parsed;
        }
      }
    } catch { /* ignore */ }
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
    const id = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
    try { localStorage.setItem(KEY, JSON.stringify(id)); } catch { /* ignore */ }
    return id;
  }

  function formatChatTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const diff = (Date.now() - d.getTime()) / 1000;
    if (diff >= 0 && diff < 60) return "刚刚";
    if (diff >= 60 && diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
    try {
      return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d);
    } catch { return iso.slice(0, 16).replace("T", " "); }
  }

  function createAssistant(trigger, getForm, onNavigate) {
    const node = (tag, cls, text) => {
      const n = D.createElement(tag);
      if (cls) n.className = cls;
      if (text) n.textContent = text;
      return n;
    };
    const button = (cls, label) => {
      const b = node("button", cls, label);
      b.type = "button";
      return b;
    };

    const dialog = node("dialog", "xw-chat");
    dialog.id = "xw-assistant";
    dialog.setAttribute("aria-labelledby", "xw-assistant-title");
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-controls", dialog.id);
    trigger.setAttribute("aria-expanded", "false");

    const header = node("header", "xw-chat-head");
    const portrait = node("span", "xw-chat-face");
    portrait.setAttribute("aria-hidden", "true");
    const heading = node("div", "xw-chat-heading");
    const title = node("h2", "", "笼笼");
    title.id = "xw-assistant-title";
    heading.append(node("small", "", "寻味手记 · 非遗美食向导"), title);
    const historyBtn = button("xw-chat-history-btn", "历史记录");
    historyBtn.setAttribute("aria-pressed", "false");
    const clear = button("xw-chat-clear", "新对话");
    clear.hidden = true;
    const close = button("xw-chat-close", "×");
    close.setAttribute("aria-label", "关闭对话");
    header.append(portrait, heading, historyBtn, clear, close);

    const scroll = node("div", "xw-chat-scroll");
    const intro = node("section", "xw-chat-intro");
    intro.append(node("h3", "", "今天想去哪里寻味？"),
      node("p", "", "告诉我想去的地方和时间，我可以查节日、找美食，也能陪你学做菜。"));
    const prompts = node("div", "xw-chat-prompts");
    for (const [dish, kind, label, question] of [
      ["gx-450200-1", "规划路线", "从柳州出发，逛吃两天", "我想从柳州出发，在广西用两天尝几种非遗美食。可以按天规划路线，并按天列出对应档案和有来源的代表性店铺或品牌吗？"],
      ["mapo", "跟着做", "麻婆豆腐怎么做？", "麻婆豆腐怎么做？请分步骤讲解，并列出要准备的食材。"],
      ["guilin", "比一比", "螺蛳粉和桂林米粉", "柳州螺蛳粉和桂林米粉的制作技艺与风味有什么区别？"],
      ["luosifen", "了解风味", "螺蛳粉的酸香从哪来？", "柳州螺蛳粉的酸香来自什么？请结合档案讲讲它的制作技艺。"],
    ]) {
      const prompt = button("xw-chat-prompt", "");
      prompt.dataset.dish = dish;
      prompt.append(node("small", "", kind), node("span", "", label));
      prompt.addEventListener("click", () => { input.value = question; updateSend(); input.focus(); });
      prompts.append(prompt);
    }
    const suggestions = node("div", "xw-chat-suggestions");
    for (const [label, question] of [
      ["近期节日", "最近有哪些地方特色节日？"],
      ["查白歌节吃什么", "贵州兴义查白歌节在哪里、哪天过、吃什么？"],
      ["全国档案分布", "全国收录的美食档案各级分布"],
      ["四川风味图鉴", "四川有哪些非遗美食值得一尝？"],
    ]) {
      const suggest = button("xw-chat-suggest", label);
      suggest.addEventListener("click", () => { input.value = question; updateSend(); input.focus(); });
      suggestions.append(suggest);
    }
    intro.append(prompts, suggestions);
    const log = node("div", "xw-chat-log");
    log.setAttribute("role", "log");
    log.setAttribute("aria-label", "对话记录");
    log.setAttribute("aria-live", "polite");
    log.setAttribute("aria-relevant", "additions");
    scroll.tabIndex = 0;
    scroll.setAttribute("role", "region");
    scroll.setAttribute("aria-label", "寻味对话内容");
    scroll.append(intro, log);

    /* ---------- 历史对话查看与管理面板 ---------- */
    const historyPanel = node("section", "xw-chat-history-panel");
    historyPanel.hidden = true;
    historyPanel.setAttribute("aria-label", "历史对话记录");
    const histHead = node("div", "xw-chat-hist-head");
    const histTitle = node("strong", "", "历史对话记录");
    const histActs = node("div", "xw-chat-hist-acts");
    const histNewBtn = button("xw-chat-hist-btn is-primary", "新建对话");
    const histClearBtn = button("xw-chat-hist-btn", "清空全部");
    const histBackBtn = button("xw-chat-hist-btn", "返回");
    histActs.append(histNewBtn, histClearBtn, histBackBtn);
    histHead.append(histTitle, histActs);

    const histConfirm = node("div", "xw-chat-hist-confirm");
    histConfirm.hidden = true;
    const histConfirmText = node("span", "", "确认清空全部历史对话记录？");
    const histConfirmOk = button("xw-chat-hist-btn is-danger", "确认清空");
    const histConfirmCancel = button("xw-chat-hist-btn", "取消");
    histConfirm.append(histConfirmText, histConfirmOk, histConfirmCancel);

    const histSearchWrap = node("form", "xw-chat-hist-search");
    const histSearchInput = node("input", "xw-chat-hist-input");
    histSearchInput.type = "search";
    histSearchInput.maxLength = 80;
    histSearchInput.placeholder = "搜索历史对话标题或内容…";
    histSearchInput.setAttribute("aria-label", "搜索历史对话");
    const histSearchBtn = button("xw-chat-hist-btn", "搜索");
    histSearchBtn.type = "submit";
    histSearchWrap.append(histSearchInput, histSearchBtn);

    const histStatus = node("p", "xw-chat-hist-status");
    histStatus.setAttribute("role", "status");
    const histList = node("div", "xw-chat-hist-list");
    const histMoreBtn = button("xw-chat-hist-more", "加载更多");
    histMoreBtn.hidden = true;
    historyPanel.append(histHead, histConfirm, histSearchWrap, histStatus, histList, histMoreBtn);

    const composer = node("form", "xw-chat-compose");
    const row = node("div", "xw-chat-row");
    const input = node("textarea", "xw-chat-input");
    input.rows = 2;
    input.maxLength = 1000;
    input.setAttribute("aria-label", "向笼笼提问");
    input.setAttribute("aria-describedby", "xw-chat-notice");
    input.placeholder = "输入目的地、菜名或你的问题…";
    const send = button("xw-chat-send", "发送");
    send.type = "submit";
    const note = node("p", "xw-chat-note", "笼笼是一款AI工具，其回答未必正确无误。");
    note.id = "xw-chat-notice";
    const tools = node("div", "xw-chat-attach");
    const addPhoto = button("xw-chat-file-btn", "");
    addPhoto.setAttribute("aria-label", "上传菜品照片");
    addPhoto.innerHTML = '<svg aria-hidden="true" focusable="false" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.2-9.19a4 4 0 0 1 5.65 5.66l-9.2 9.19a2 2 0 0 1-2.82-2.83l8.49-8.48"/></svg>';
    addPhoto.title = "JPG、PNG 或 WebP，单张最多 16 MB";
    const photoInput = node("input", "");
    photoInput.type = "file";
    photoInput.accept = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";
    photoInput.hidden = true;
    const selected = node("div", "xw-chat-attachment");
    selected.hidden = true;
    const thumb = node("img", "");
    thumb.alt = "";
    const fileName = node("span", "xw-chat-file-name");
    const removePhoto = button("xw-chat-file-remove", "移除");
    removePhoto.setAttribute("aria-label", "移除菜品照片");
    selected.append(thumb, fileName, removePhoto);
    const fileStatus = node("p", "xw-chat-file-status");
    fileStatus.setAttribute("role", "status");
    tools.append(photoInput, selected, fileStatus);
    row.append(addPhoto, input, send);
    composer.append(tools, row, note);
    dialog.append(header, scroll, historyPanel, composer);
    D.body.append(dialog);

    let history = [];
    let activeSessionId = null;
    let sessionList = [];
    let sessionTotal = 0;
    let sessionPage = 1;
    let sessionMore = false;
    let sessionQuery = "";
    let historyOpen = false;
    let pending = null;
    let lastRetry = null;
    let unread = null;
    let attachment = null, fileLoading = false, fileGeneration = 0;
    let imageRequest = false;
    const chatHeaders = (json = false) => {
      const h = { "X-Player": chatPlayerId() };
      if (json) h["Content-Type"] = "application/json";
      return h;
    };
    function updateHistoryBadge() {
      historyBtn.textContent = sessionTotal > 0 ? `历史 (${sessionTotal > 99 ? "99+" : sessionTotal})` : "历史记录";
      histTitle.textContent = sessionTotal > 0 ? `历史对话记录（${sessionTotal}）` : "历史对话记录";
      histClearBtn.hidden = sessionTotal <= 0;
    }
    function updateSend() {
      const photo = Boolean(attachment);
      send.disabled = Boolean(pending) || fileLoading || (!photo && !input.value.trim());
      send.textContent = photo ? "识别图片" : "发送";
      addPhoto.disabled = Boolean(pending) || fileLoading;
      removePhoto.disabled = Boolean(pending);
    }
    function releasePhoto() {
      ++fileGeneration;
      fileLoading = false;
      if (attachment) W.URL.revokeObjectURL(attachment.url);
      attachment = null;
      thumb.removeAttribute("src");
      fileName.textContent = "";
      photoInput.value = "";
      selected.hidden = true;
      fileStatus.textContent = "";
      updateSend();
    }
    function readData(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error("读不到这张照片，请重新选择。"));
        reader.readAsDataURL(file);
      });
    }
    async function photoType(file) {
      const h = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      const ascii = (a,b)=>String.fromCharCode(...h.slice(a,b));
      if (h[0] === 255 && h[1] === 216 && h[2] === 255) return "image/jpeg";
      if (h[0] === 137 && ascii(1,4) === "PNG" && h[4]===13 && h[5]===10 && h[6]===26 && h[7]===10) return "image/png";
      if (ascii(0,4)==="RIFF" && ascii(8,12)==="WEBP") return "image/webp";
      throw new Error("请选择 JPG、PNG 或 WebP 菜品照片。");
    }
    function asJpeg(canvas, quality) {
      return new Promise(resolve=>canvas.toBlob(resolve, "image/jpeg", quality));
    }
    async function preparePhoto(file) {
      if (!file.size || file.size > 16*1024*1024) throw new Error("请选择不超过 16 MB 的有效照片。");
      const kind = await photoType(file);
      const source = W.URL.createObjectURL(new Blob([file], {type:kind}));
      try {
        const img = new Image();
        img.src = source;
        try { await img.decode(); } catch { throw new Error("这张图片打不开，请换一张。"); }
        if (!img.width || !img.height || img.naturalWidth * img.naturalHeight > 50e6)
          throw new Error("照片像素过大，请缩小后再试。");
        const canvas = D.createElement("canvas");
        const ctx = canvas.getContext("2d", {alpha:false});
        if (!ctx) throw new Error("浏览器暂不支持处理这张照片。");
        for (const [limit, quality] of [[1400,.84],[1120,.76],[864,.67],[672,.58]]) {
          const scale = Math.min(1, limit/Math.max(img.naturalWidth,img.naturalHeight));
          canvas.width = Math.max(1,Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1,Math.round(img.naturalHeight * scale));
          ctx.fillStyle = "#fff";
          ctx.fillRect(0,0,canvas.width,canvas.height);
          ctx.drawImage(img,0,0,canvas.width,canvas.height);
          const blob = await asJpeg(canvas,quality);
          if (blob?.type==="image/jpeg" && blob.size && blob.size<=700*1024) return blob;
        }
        throw new Error("自动压缩后图片仍太大，请先裁剪再试。");
      } finally { W.URL.revokeObjectURL(source); }
    }
    addPhoto.addEventListener("click", () => photoInput.click());
    removePhoto.addEventListener("click", () => { releasePhoto(); addPhoto.focus(); });
    photoInput.addEventListener("change", async () => {
      const file = photoInput.files?.[0];
      if (!file || pending) return;
      releasePhoto();
      const ticket = ++fileGeneration;
      fileLoading = true;
      updateSend();
      fileStatus.textContent = "正在本机准备照片…";
      try {
        const blob = await preparePhoto(file);
        if (ticket !== fileGeneration) return;
        attachment = {blob, url: W.URL.createObjectURL(blob)};
        thumb.src = attachment.url;
        fileName.textContent = Array.from(file.name).slice(0, 80).join("");
        selected.hidden = false;
        fileStatus.textContent = "点击「识别图片」才会把照片发送给 DeepSeek。";
      } catch (error) {
        if (ticket === fileGeneration) fileStatus.textContent = error.message;
      } finally {
        if (ticket === fileGeneration) { fileLoading = false; updateSend(); }
      }
    });
    function scrollEnd() { scroll.scrollTop = scroll.scrollHeight; }
    function reveal(n) {
      if (dialog.open) scroll.scrollTop += n.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 8;
      else unread = n;
    }
    function addTurn(role, text, archiveSources, webSources) {
      const turn = node("div", "xw-chat-turn " + (role === "user" ? "xw-chat-user" : "xw-chat-guide"));
      turn.append(node("small", "xw-chat-by", role === "user" ? "你" : "笼笼"));
      if (role === "assistant") {
        const message = node("div", "xw-chat-text xw-chat-answer");
        appendGuideAnswer(message, text, (external, index, label) =>
          citationLink(external, index, label, external ? webSources : archiveSources));
        turn.append(message);
      } else {
        turn.append(node("p", "xw-chat-text", text));
      }
      log.append(turn);
      return turn;
    }
    function archiveItem(item) {
      return typeof item?.id === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/.test(item.id) &&
        typeof item.name === "string" && item.name.trim();
    }

    function citationLink(external, index, label, sources) {
      if (!Array.isArray(sources) || index < 1 || index > (external ? 12 : sources.length)) return null;
      const item = sources[index - 1];
      const url = external ? sourceUrl(item) : null;
      if (external ? !url || typeof item.title !== "string" || !item.title.trim() : !archiveItem(item)) return null;
      const link = node("a", "xw-chat-cite", label);
      if (external) {
        link.href = url.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.setAttribute("aria-label", `网页来源 ${index}：${item.title.slice(0, 170)}`);
      } else {
        link.href = "#dish/" + encodeURIComponent(item.id);
        link.addEventListener("click", () => dialog.close());
        link.setAttribute("aria-label", `档案 ${index}：${item.name}`);
      }
      return link;
    }

    function addSources(turn, items) {
      if (!Array.isArray(items)) return;
      const list = node("ul", "xw-chat-sources"), seen = new Set();
      for (const item of items) {
        // Only local, published archive slugs are linkable; provider text is never HTML.
        if (!archiveItem(item) || seen.has(item.id)) continue;
        seen.add(item.id);
        const link = node("a", "", item.name);
        link.href = "#dish/" + encodeURIComponent(item.id);
        link.addEventListener("click", () => dialog.close());
        const meta = [...new Set([item.province, item.city, item.level].filter(v => typeof v === "string" && v.trim()))];
        const li = node("li");
        li.append(link);
        if (meta.length) li.append(node("small", "", meta.join(" · ")));
        list.append(li);
      }
      if (list.childElementCount) turn.append(node("div", "xw-chat-sources-title", "查阅相关档案"), list);
    }

    function sourceUrl(item) {
      if (typeof item?.url !== "string") return null;
      try {
        const url = new URL(item.url);
        return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url : null;
      } catch { return null; }
    }

    function addShops(turn, shops, sources, status, missingDays, landmarks) {
      const group = node("ul", "xw-chat-shops");
      if (Array.isArray(shops)) for (const shop of shops.slice(0, 10)) {
        if (!Number.isInteger(shop?.day) || shop.day < 1 || !Number.isInteger(shop.sourceIndex) ||
            typeof shop.name !== "string" || typeof shop.area !== "string" || typeof shop.note !== "string") continue;
        const candidates = shop.sourceKind === "landmark" ? landmarks : sources;
        const proof = Array.isArray(candidates) && candidates[shop.sourceIndex - 1], url = sourceUrl(proof);
        if (!url) continue;
        const li = node("li", "xw-chat-shop");
        const link = node("a", "", shop.sourceKind === "landmark" ? "已有公开来源（非本次搜索）" : "核对联网来源");
        link.href = url.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.setAttribute("aria-label", `核对${shop.name}的来源`);
        li.append(node("small", "", `第${shop.day}天 · ${shop.area}`),
          node("strong", "", shop.name), node("p", "", shop.note), link);
        li.style.setProperty("--xw-stagger", String(group.childElementCount));
        group.append(li);
      }
      if (group.childElementCount) {
        turn.append(node("div", "xw-chat-sources-title", "路线上的代表性店铺与品牌"), group,
          node("small", "xw-chat-store-note", "店铺仅供寻味参考，不代表非遗认定。出发前请核实分店、地址和营业时间。"));
      } else if (status === "unverified") {
        turn.append(node("p", "xw-chat-store-note", "本次没有核实到合适的店铺，先看路线和档案。"));
      }
      if (group.childElementCount && Array.isArray(missingDays)) {
        const days = missingDays.filter(day => Number.isInteger(day) && day > 0).slice(0,8);
        if (days.length) turn.append(node("p", "xw-chat-store-note", "暂未核实第 " + days.join("、") + " 天的店铺或品牌。"));
      }
    }

    function addWebSources(turn, items, curated = false) {
      if (!Array.isArray(items)) return false;
      const list = node("ul", "xw-chat-sources xw-chat-web-sources"), seen = new Set();
      for (const [index, item] of items.slice(0, 12).entries()) {
        if (typeof item?.url !== "string" || typeof item?.title !== "string" || !item.title.trim()) continue;
        const url = sourceUrl(item);
        if (!url || seen.has(url.href)) continue;
        seen.add(url.href);
        const li = node("li", "");
        const link = node("a", "", `网${index + 1} · ${item.title.slice(0, 170)}`);
        link.href = url.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        li.append(link, node("small", "", url.hostname));
        list.append(li);
      }
      if (!list.childElementCount) return false;
      turn.append(node("div", "xw-chat-sources-title", curated ? "店铺与品牌来源" : "联网与推荐来源"), list);
      return true;
    }

    const searchNotes = new Map([
      ["disabled", "未联网：后台未配置 DeepSeek，以下为站内档案。"],
      ["unconfigured", "未联网：后台未配置 DeepSeek，以下为站内档案。"],
      ["unsupported", "未联网：当前 API 地址或模型不支持 DeepSeek 联网搜索。"],
      ["privacy", "未联网：为保护隐私，这轮没有搜索。请去掉个人信息后重试。"],
      ["not_called", "未联网：已提供搜索工具，但 DeepSeek 这轮没有调用。"],
      ["no_sources", "已搜索，但没有返回可用的网页资料。"],
      ["search_failed", "本轮未能取得 DeepSeek 联网结果，可能是请求失败或超时。"],
      ["model_failed", "已联网检索，但 DeepSeek 未返回有效答案。以下根据站内档案回答。"],
      ["model_truncated", "已联网检索，但模型回复被截断。以下根据站内档案回答。"],
      ["no_verified_answer", "已联网检索，但答案未能对应到来源。以下根据站内档案回答。"],
    ]);

    let renderer;
    async function loadViews() {
      renderer ??= import("./guide-view.js").catch(() => null);
      const catalog = await guideCatalog();
      for (const prompt of prompts.children) {
        const dish = catalog?.byId.get(prompt.dataset.dish);
        if (dish && !prompt.querySelector(".dish-art")) {
          const picture = node("div", "xw-prompt-art");
          picture.setAttribute("aria-hidden", "true");
          picture.innerHTML = dishIllustration(dish);
          prompt.prepend(picture);
        }
      }
      return renderer;
    }

    // Keep the same controls (including checked items) from the first SSE view
    // through the verified answer. A fallback response may change the layout.
    async function showView(turn, data) {
      const previous = turn.querySelector(".xg-view");
      const sources = Array.isArray(data.sources) ? data.sources : [];
      if (!sources.length && !data.layout) {
        delete turn.viewKey;
        previous?.remove();
        return;
      }
      const key = JSON.stringify([data.layout, sources.map(item => item?.id), data.days, data.chartArea, data.festivals]);
      if (turn.viewKey === key) return;
      turn.viewKey = key;
      const [module, catalog] = await Promise.all([renderer || loadViews(), guideCatalog()]);
      if (!module || !turn.isConnected || turn.viewKey !== key) return;
      try {
        const view = module.renderGuideView({ ...data, sources }, catalog, () => {
          dialog.close();
          onNavigate();
        }, question => {
          if (pending || attachment) return;
          input.value = question;
          updateSend();
          input.focus();
        });
        previous?.remove();
        if (view) {
          view.addEventListener("focusin", () => { turn.usingView = true; });
          turn.querySelector(".xw-chat-answer").before(view);
        }
      } catch {
        previous?.remove(); // Text, citations and native archive links remain usable.
      }
    }

    function finalizeAssistantTurn(turn, data, { onVision, thoughtEl } = {}) {
      turn.classList.remove("is-streaming");
      const by = turn.querySelector(".xw-chat-by");
      let message = turn.querySelector(".xw-chat-answer");
      if (!message) {
        message = node("div", "xw-chat-text xw-chat-answer");
        turn.append(message);
      }
      message.classList.remove("is-streaming");
      message.hidden = false;
      message.replaceChildren();
      appendGuideAnswer(message, data.answer || data.content || "", (external, index, label) =>
        citationLink(external, index, label, external ? data.webSources : data.sources));
      if (by) by.textContent = "笼笼";
      if (data.mode === "vision") {
        if (by) by.textContent = "笼笼 · 图片识别与档案比对";
        if (onVision) onVision();
      }
      if (data.mode === "archive" && by) by.textContent = data.festivals?.length ? "笼笼 · 站内节令食历" : "笼笼 · 仅检索站内档案";
      const searchNote = searchNotes.get(data.webStatus);
      if (searchNote && by) {
        const anchor = thoughtEl && thoughtEl.parentElement === turn ? thoughtEl : by;
        anchor.after(node("p", "xw-chat-store-note", searchNote));
      }
      showView(turn, data);
      addShops(turn, data.shops, data.webSources, data.shopsStatus, data.shopsMissingDays, data.landmarkSources);
      addSources(turn, data.sources);
      if (addWebSources(turn, data.webSources, data.mode === "archive") && data.mode !== "archive" && by) {
        by.textContent = Array.isArray(data.sources) && data.sources.length
          ? "笼笼 · 站内档案与联网来源" : "笼笼 · 联网来源";
      }
      return turn;
    }

    function renderAssistantTurn(data, { onVision } = {}) {
      const turn = addTurn("assistant", data.answer || data.content || "", data.sources, data.webSources);
      return finalizeAssistantTurn(turn, data, { onVision });
    }

    function resetConversation({ focusInput = true } = {}) {
      const old = pending;
      pending = null;
      imageRequest = false;
      old?.abort();
      portrait.classList.remove("is-thinking");
      history = [];
      activeSessionId = null;
      lastRetry = null;
      unread = null;
      log.replaceChildren();
      input.value = "";
      releasePhoto();
      intro.hidden = false;
      clear.hidden = true;
      setHistoryOpen(false);
      updateSend();
      if (focusInput && dialog.open) input.focus();
    }

    function setHistoryOpen(open) {
      historyOpen = Boolean(open);
      historyPanel.hidden = !historyOpen;
      scroll.hidden = historyOpen;
      composer.hidden = historyOpen;
      historyBtn.setAttribute("aria-pressed", String(historyOpen));
      histConfirm.hidden = true;
      if (historyOpen) {
        loadSessions({ reset: true });
      }
    }

    function modeTagText(mode) {
      if (mode === "ai") return "AI 深度回答";
      if (mode === "vision") return "看图识菜";
      if (mode === "archive") return "站内档案";
      return "";
    }

    function renderSessionList() {
      histList.replaceChildren();
      histMoreBtn.hidden = !sessionMore;
      if (!sessionList.length) {
        histList.append(node("p", "xw-chat-hist-empty",
          sessionQuery ? "没有找到匹配的历史对话。" : "还没有保存的历史对话，向笼笼提问后会自动记录在这里。"));
        return;
      }
      for (const item of sessionList) {
        const card = node("article", "xw-chat-session-item" + (item.id === activeSessionId ? " is-active" : ""));
        const main = button("xw-chat-session-main", "");
        const top = node("div", "xw-chat-session-top");
        const titleEl = node("strong", "xw-chat-session-title", item.title || "未命名对话");
        const metaParts = [`${item.turnCount || 0} 轮`, formatChatTime(item.updatedAt)].filter(Boolean);
        const modeTxt = modeTagText(item.lastMode);
        if (modeTxt) metaParts.push(modeTxt);
        top.append(titleEl, node("small", "xw-chat-session-meta", metaParts.join(" · ")));
        main.append(top);
        if (item.lastPreview) main.append(node("p", "xw-chat-session-preview", item.lastPreview));
        main.addEventListener("click", () => openSavedSession(item.id));

        const ops = node("div", "xw-chat-session-ops");
        const renameBtn = button("xw-chat-session-op", "重命名");
        const delBtn = button("xw-chat-session-op is-danger", "删除");

        renameBtn.addEventListener("click", () => {
          ops.hidden = true;
          main.hidden = true;
          const form = node("form", "xw-chat-session-rename");
          const inp = node("input", "xw-chat-hist-input");
          inp.type = "text";
          inp.maxLength = 60;
          inp.value = item.title || "";
          inp.setAttribute("aria-label", "修改对话标题");
          const saveBtn = button("xw-chat-hist-btn is-primary", "保存");
          saveBtn.type = "submit";
          const cancelBtn = button("xw-chat-hist-btn", "取消");
          form.append(inp, saveBtn, cancelBtn);
          card.append(form);
          inp.focus();
          inp.select();
          const closeRename = () => { form.remove(); main.hidden = false; ops.hidden = false; };
          cancelBtn.addEventListener("click", closeRename);
          form.addEventListener("submit", async e => {
            e.preventDefault();
            const nextTitle = inp.value.trim();
            if (!nextTitle) { histStatus.textContent = "请输入对话标题。"; return; }
            saveBtn.disabled = true;
            try {
              const res = await fetch(`/api/heritage-assistant/sessions/${encodeURIComponent(item.id)}`, {
                method: "POST", headers: chatHeaders(true),
                body: JSON.stringify({ action: "rename", title: nextTitle }),
                cache: "no-store",
              });
              const data = await res.json().catch(() => null);
              if (!res.ok) throw new Error(data?.error || "重命名失败");
              item.title = data?.session?.title || nextTitle;
              histStatus.textContent = "";
              renderSessionList();
            } catch (err) {
              histStatus.textContent = err.message;
              saveBtn.disabled = false;
            }
          });
        });

        let armed = false;
        delBtn.addEventListener("click", async () => {
          if (!armed) {
            armed = true;
            delBtn.textContent = "确认删除";
            setTimeout(() => { if (armed && delBtn.isConnected) { armed = false; delBtn.textContent = "删除"; } }, 3500);
            return;
          }
          delBtn.disabled = true;
          try {
            const res = await fetch(`/api/heritage-assistant/sessions/${encodeURIComponent(item.id)}`, {
              method: "POST", headers: chatHeaders(true),
              body: JSON.stringify({ action: "delete" }),
              cache: "no-store",
            });
            const data = await res.json().catch(() => null);
            if (!res.ok) throw new Error(data?.error || "删除失败");
            sessionList = sessionList.filter(s => s.id !== item.id);
            sessionTotal = Math.max(0, sessionTotal - 1);
            if (activeSessionId === item.id) {
              activeSessionId = null;
              history = [];
              log.replaceChildren();
              intro.hidden = false;
              clear.hidden = true;
            }
            updateHistoryBadge();
            renderSessionList();
          } catch (err) {
            histStatus.textContent = err.message;
            delBtn.disabled = false;
          }
        });

        ops.append(renameBtn, delBtn);
        card.append(main, ops);
        histList.append(card);
      }
    }

    async function loadSessions({ reset = true, silent = false } = {}) {
      if (!silent) histStatus.textContent = "正在加载历史对话…";
      const page = reset ? 1 : sessionPage + 1;
      try {
        const qs = new URLSearchParams({ page: String(page) });
        if (sessionQuery) qs.set("q", sessionQuery);
        const res = await fetch(`/api/heritage-assistant/sessions?${qs}`, {
          headers: chatHeaders(false), cache: "no-store",
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "暂时无法读取历史记录");
        const rows = Array.isArray(data?.rows) ? data.rows : [];
        sessionPage = page;
        sessionMore = Boolean(data?.more);
        if (!sessionQuery) sessionTotal = Number(data?.total ?? rows.length);
        sessionList = reset ? rows : [...sessionList, ...rows];
        updateHistoryBadge();
        if (!silent) {
          histStatus.textContent = "";
          renderSessionList();
        }
      } catch (err) {
        if (!silent) histStatus.textContent = err.message;
      }
    }

    async function openSavedSession(sessionId) {
      if (pending) return;
      histStatus.textContent = "正在打开对话记录…";
      try {
        const res = await fetch(`/api/heritage-assistant/sessions/${encodeURIComponent(sessionId)}`, {
          headers: chatHeaders(false), cache: "no-store",
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "无法打开该历史对话");
        activeSessionId = data.session.id;
        log.replaceChildren();
        lastRetry = null;
        unread = null;
        const rebuilt = [];
        for (const msg of (data.messages || [])) {
          if (msg.role === "user") {
            addTurn("user", msg.content || "");
            rebuilt.push({ role: "user", content: Array.from(msg.content || "").slice(0, 1000).join("") });
          } else if (msg.role === "assistant") {
            renderAssistantTurn(msg);
            rebuilt.push({ role: "assistant", content: Array.from(msg.content || "").slice(0, 1600).join("") });
          }
        }
        history = rebuilt.slice(-6);
        intro.hidden = log.childElementCount > 0;
        clear.hidden = log.childElementCount === 0;
        histStatus.textContent = "";
        setHistoryOpen(false);
        await loadViews();
        if (activeSessionId !== sessionId) return;
        if (log.lastElementChild?.querySelector(".xg-view")) reveal(log.lastElementChild);
        else scrollEnd();
        if (!W.matchMedia("(pointer: coarse)").matches) input.focus({ preventScroll: true });
      } catch (err) {
        histStatus.textContent = err.message;
      }
    }

    historyBtn.addEventListener("click", () => setHistoryOpen(!historyOpen));
    histBackBtn.addEventListener("click", () => setHistoryOpen(false));
    histNewBtn.addEventListener("click", () => resetConversation({ focusInput: true }));
    histClearBtn.addEventListener("click", () => { histConfirm.hidden = false; });
    histConfirmCancel.addEventListener("click", () => { histConfirm.hidden = true; });
    histConfirmOk.addEventListener("click", async () => {
      histConfirmOk.disabled = true;
      try {
        const res = await fetch("/api/heritage-assistant/sessions/clear", {
          method: "POST", headers: chatHeaders(true), body: "{}", cache: "no-store",
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "清空失败");
        sessionList = [];
        sessionTotal = 0;
        sessionMore = false;
        activeSessionId = null;
        history = [];
        log.replaceChildren();
        intro.hidden = false;
        clear.hidden = true;
        histConfirm.hidden = true;
        updateHistoryBadge();
        renderSessionList();
      } catch (err) {
        histStatus.textContent = err.message;
      } finally {
        histConfirmOk.disabled = false;
      }
    });
    histSearchWrap.addEventListener("submit", e => {
      e.preventDefault();
      sessionQuery = histSearchInput.value.trim();
      loadSessions({ reset: true });
    });
    histSearchInput.addEventListener("search", () => {
      if (!histSearchInput.value.trim() && sessionQuery) {
        sessionQuery = "";
        loadSessions({ reset: true });
      }
    });
    histMoreBtn.addEventListener("click", () => loadSessions({ reset: false }));

    function nearBottom() {
      return !dialog.open || (scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight) < 88;
    }

    function createLiveTurn(initialStatus) {
      const turn = node("div", "xw-chat-turn xw-chat-guide is-streaming");
      const by = node("small", "xw-chat-by", "笼笼 · 正在准备");
      const stage = node("div", "xw-chat-stage");
      const stageRow = node("div", "xw-chat-stage-row");
      const dots = node("span", "xw-chat-dots");
      dots.setAttribute("aria-hidden", "true");
      dots.append(D.createElement("i"), D.createElement("i"), D.createElement("i"));
      const stageText = node("span", "xw-chat-stage-text", initialStatus);
      const timerEl = node("small", "xw-chat-stage-timer", "0.0s");
      stageRow.append(dots, stageText, timerEl);
      const shimmer = node("div", "xw-chat-shimmer");
      shimmer.setAttribute("aria-hidden", "true");
      stage.append(stageRow, shimmer);

      const thought = node("details", "xw-chat-thought");
      thought.hidden = true;
      thought.open = true;
      const thoughtSum = node("summary", "xw-chat-thought-sum");
      const thoughtTitle = node("span", "", "深度思考中");
      const thoughtTime = node("small", "xw-chat-thought-time", "");
      thoughtSum.append(thoughtTitle, thoughtTime);
      const thoughtBody = node("div", "xw-chat-thought-body");
      thought.append(thoughtSum, thoughtBody);

      const message = node("div", "xw-chat-text xw-chat-answer is-streaming");
      message.hidden = true;
      const caret = node("span", "xw-chat-caret");
      caret.setAttribute("aria-hidden", "true");

      turn.append(by, stage, thought, message);
      log.append(turn);

      const startedAt = performance.now();
      let thoughtStart = 0;
      let thoughtSeconds = 0;
      let userToggledThought = false;
      thoughtSum.addEventListener("click", () => { userToggledThought = true; });
      const tick = setInterval(() => {
        const sec = ((performance.now() - startedAt) / 1000).toFixed(1);
        timerEl.textContent = `${sec}s`;
        if (thoughtStart && !thoughtSeconds) {
          thoughtTime.textContent = `${((performance.now() - thoughtStart) / 1000).toFixed(1)}s`;
        }
      }, 200);

      let streamText = "";
      let thoughtText = "";
      let rafId = 0;
      let dirty = false;

      function paintStream() {
        rafId = 0;
        if (!dirty) return;
        dirty = false;
        const stick = nearBottom();
        message.hidden = false;
        message.replaceChildren();
        appendGuideAnswer(message, streamText, () => null);
        const tail = message.lastElementChild;
        if (tail && /^(P|LI|H3|H4)$/.test(tail.tagName)) tail.append(caret);
        else message.append(caret);
        if (stick && dialog.open && !turn.usingView) scrollEnd();
      }

      return {
        turn,
        thought,
        setStatus(text, stageKey) {
          if (text) stageText.textContent = text;
          if (stageKey === "web") by.textContent = "笼笼 · 联网检索中";
          else if (stageKey === "thinking") by.textContent = "笼笼 · 深度思考中";
          else if (stageKey === "answer") by.textContent = "笼笼 · 正在回复";
          else if (stageKey === "shops") by.textContent = "笼笼 · 整理标志性店铺";
        },
        appendReasoning(delta) {
          if (!delta) return;
          if (!thoughtStart) {
            thoughtStart = performance.now();
            thought.hidden = false;
            by.textContent = "笼笼 · 深度思考中";
          }
          thoughtText += delta;
          thoughtBody.textContent = thoughtText;
          thoughtBody.scrollTop = thoughtBody.scrollHeight;
          if (nearBottom() && dialog.open) scrollEnd();
        },
        appendContent(delta) {
          if (!delta) return;
          if (thoughtStart && !thoughtSeconds) {
            thoughtSeconds = (performance.now() - thoughtStart) / 1000;
            thoughtTitle.textContent = "深度思考过程";
            thoughtTime.textContent = `用时 ${thoughtSeconds.toFixed(1)}s`;
            if (!userToggledThought) thought.open = false;
          }
          streamText += delta;
          dirty = true;
          if (!rafId) rafId = W.requestAnimationFrame(paintStream);
        },
        hasStreamed() { return streamText.length > 0; },
        async typewriter(fullText, signal) {
          if (!fullText || !motionAllowed()) return;
          const chars = Array.from(fullText);
          if (chars.length < 4) return;
          const totalMs = Math.min(820, Math.max(240, chars.length * 4));
          const begin = performance.now();
          stageText.textContent = "正在展开站内档案…";
          await new Promise(resolve => {
            function frame(now) {
              if (signal.aborted) { resolve(); return; }
              const ratio = Math.min(1, (now - begin) / totalMs);
              const count = Math.max(1, Math.floor(chars.length * ratio));
              streamText = chars.slice(0, count).join("");
              dirty = true;
              paintStream();
              if (ratio < 1) W.requestAnimationFrame(frame);
              else resolve();
            }
            W.requestAnimationFrame(frame);
          });
        },
        cleanup(removeTurn = false) {
          clearInterval(tick);
          if (rafId) { W.cancelAnimationFrame(rafId); rafId = 0; }
          caret.remove();
          stage.remove();
          if (thoughtStart && !thoughtSeconds) {
            thoughtSeconds = (performance.now() - thoughtStart) / 1000;
            thoughtTitle.textContent = "深度思考过程";
            thoughtTime.textContent = `用时 ${thoughtSeconds.toFixed(1)}s`;
          }
          if (!thoughtText) thought.remove();
          else if (!userToggledThought) thought.open = false;
          if (removeTurn) turn.remove();
        },
      };
    }

    async function readAssistantStream(response, live, signal) {
      const ctype = (response.headers.get("content-type") || "").toLowerCase();
      if (!ctype.includes("text/event-stream") || !response.body?.getReader) {
        return await response.json().catch(() => null);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      let finalData = null;
      let streamError = null;
      const processBlock = block => {
        const lines = block.split(/\r?\n/);
        const dataLines = [];
        for (const line of lines) {
          if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
        }
        if (!dataLines.length) return;
        let evt;
        try { evt = JSON.parse(dataLines.join("\n")); } catch { return; }
        if (!evt || typeof evt !== "object") return;
        if (evt.type === "status") live.setStatus(evt.text, evt.stage);
        else if (evt.type === "reasoning") live.appendReasoning(evt.delta);
        else if (evt.type === "view") showView(live.turn, evt);
        else if (evt.type === "delta") live.appendContent(evt.text);
        else if (evt.type === "done") finalData = evt.data;
        else if (evt.type === "error") streamError = evt.error || "服务暂时不可用，请稍后再试。";
      };
      try {
        while (!signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop() || "";
          for (const block of blocks) processBlock(block);
        }
        buffer += decoder.decode();
        if (buffer.trim()) processBlock(buffer);
      } finally {
        try { reader.releaseLock(); } catch { /* ignore */ }
      }
      if (streamError) throw new Error(streamError);
      return finalData;
    }

    async function ask(message, retry = false, photo = null) {
      if (pending || (!message && !photo)) return;
      if (historyOpen) setHistoryOpen(false);
      if (lastRetry) { lastRetry.remove(); lastRetry = null; }
      intro.hidden = true;
      clear.hidden = false;
      if (!retry) {
        addTurn("user", photo ? "已选择菜品照片" + (message ? "\n" + message : "") : message);
        input.value = "";
      }
      const live = createLiveTurn(photo ? "笼笼正在辨认菜品，查找相关档案…" : "笼笼正在翻阅站内非遗档案…");
      const controller = new AbortController();
      pending = controller;
      imageRequest = Boolean(photo);
      portrait.classList.add("is-thinking");
      updateSend();
      scrollEnd();
      const timeout = setTimeout(() => controller.abort(), 180000);
      let latest = null;
      let succeeded = false;
      try {
        const body = photo
          ? { image: await readData(photo.blob), question: message, ...(activeSessionId ? { sessionId: activeSessionId } : {}) }
          : { message, history, ...(activeSessionId ? { sessionId: activeSessionId } : {}) };
        if (controller.signal.aborted) return;
        const response = await fetch(photo ? "/api/heritage-image" : "/api/heritage-assistant/stream", {
          method: "POST", headers: chatHeaders(true),
          body: JSON.stringify(body), signal: controller.signal,
          cache: "no-store", redirect: "error",
        });
        if (!response.ok) {
          const errData = await response.json().catch(() => null);
          throw new Error(typeof errData?.error === "string" && errData.error.trim() ? errData.error :
            response.status === 429 ? "提问有点频繁，请稍后再试。" : "服务暂时不可用，请稍后再试。");
        }
        const data = photo
          ? await response.json().catch(() => null)
          : await readAssistantStream(response, live, controller.signal);
        if (typeof data?.answer !== "string" || !data.answer.trim()) throw new Error("暂未收到回答，请再试一次。");
        if (pending !== controller) return;
        if (!live.hasStreamed()) {
          showView(live.turn, data);
          await live.typewriter(data.answer, controller.signal);
          if (pending !== controller) return;
        }
        if (typeof data.sessionId === "string" && data.sessionId) {
          const isNew = activeSessionId !== data.sessionId;
          activeSessionId = data.sessionId;
          if (isNew) {
            sessionTotal += 1;
            updateHistoryBadge();
          }
        }
        live.cleanup(false);
        const turn = finalizeAssistantTurn(live.turn, data, {
          onVision: releasePhoto,
          thoughtEl: live.thought.isConnected ? live.thought : null,
        });
        succeeded = true;
        latest = turn;
        history = [...history, {role: "user", content: message || "请识别我上传的菜品照片。"},
          {role: "assistant", content: Array.from(data.answer).slice(0, 1600).join("")}].slice(-6);
      } catch (error) {
        if (pending !== controller) return;
        live.cleanup(true);
        const reason = controller.signal.aborted ? "这次深度思考耗时较久，暂未收到回答。" :
          error instanceof TypeError ? "暂时连不上笼笼，请检查网络后重试。" : error.message;
        const failed = node("div", "xw-chat-failed");
        const again = button("xw-chat-retry", "重新发送");
        again.addEventListener("click", () => ask(message, true, photo));
        failed.append(node("span", "", reason));
        if (!photo) failed.append(again);
        else {
          failed.append(node("small", "", "照片未识别成功。可重新选择或点「识别图片」再试。"));
          if (!input.value) input.value = message;
        }
        log.append(failed);
        lastRetry = failed;
        latest = failed;
      } finally {
        clearTimeout(timeout);
        if (!succeeded && live.turn.isConnected) live.cleanup(true);
        if (pending === controller) {
          pending = null;
          imageRequest = false;
          portrait.classList.remove("is-thinking");
          updateSend();
          if (latest && !latest.usingView && nearBottom()) reveal(latest);
        }
      }
    }

    input.addEventListener("input", updateSend);
    input.addEventListener("keydown", e => {
      // 中文输入法的确认键不能触发送出。
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && !W.matchMedia("(pointer: coarse)").matches) {
        e.preventDefault();
        if (!send.disabled) composer.requestSubmit();
      }
    });
    composer.addEventListener("submit", e => { e.preventDefault(); if (!send.disabled) ask(input.value.trim(), false, attachment); });
    close.addEventListener("click", () => dialog.close());
    clear.addEventListener("click", () => resetConversation({ focusInput: true }));

    // 在软键盘挤占一半屏幕时，仍让输入框和发送键留在可见区域。
    function sizeToViewport() {
      const v = W.visualViewport;
      if (!v) return;
      dialog.style.setProperty("--xw-view-height", v.height + "px");
      dialog.style.setProperty("--xw-keyboard", Math.max(0, W.innerHeight - v.height - v.offsetTop) + "px");
    }
    dialog.addEventListener("close", () => {
      if (imageRequest) pending?.abort();
      releasePhoto();
      analytics.assistant(false);
      trigger.setAttribute("aria-expanded", "false");
      W.visualViewport?.removeEventListener("resize", sizeToViewport);
      W.visualViewport?.removeEventListener("scroll", sizeToViewport);
    });
    updateSend();
    return {
      open() {
        if (dialog.open) return;
        const current = FORMS[getForm()];
        // Account artwork is requested only when the reader opens the guide.
        portrait.dataset.dragon = current.portrait;
        sizeToViewport();
        W.visualViewport?.addEventListener("resize", sizeToViewport);
        W.visualViewport?.addEventListener("scroll", sizeToViewport);
        trigger.setAttribute("aria-expanded", "true");
        // Don't automatically open a soft keyboard over the welcome panel.
        close.autofocus = W.matchMedia("(pointer: coarse)").matches;
        input.autofocus = !close.autofocus;
        loadViews();
        dialog.showModal();
        analytics.assistant(true);
        loadSessions({ reset: true, silent: !historyOpen });
        if (unread) { reveal(unread); unread = null; }
      },
      isOpen: () => dialog.open,
    };
  }

  function start() {
    /* ---------- 状态 ---------- */
    const state = { form: CHAPTERS[chapter()] || "chibi", autoForm: true, min: !hash.startsWith("#xw-"), pos: null, voice: true };
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
      if ((saved.form === "fairy" || saved.form === "chibi") && saved.autoForm !== true) {
        state.form = saved.form;
        state.autoForm = false;
      }
      if (saved.min === true) state.min = true;
      if (saved.voice === false) state.voice = false;
      if (saved.pos && Number.isFinite(saved.pos.x) && Number.isFinite(saved.pos.y)) state.pos = saved.pos;
    } catch { /* 忽略损坏的本地存储 */ }
    if (hash.includes("xw-fairy")) state.form = "fairy";

    const save = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { /* 隐私模式等 */ } };

    /* ---------- 构建节点 ---------- */
    function el(tag, cls, parent) {
      const node = D.createElement(tag);
      if (cls) node.className = cls;
      if (parent) parent.appendChild(node);
      return node;
    }

    function buildForm(key) {
      const def = FORMS[key];
      const wrap = el("div", "xw-form");
      wrap.dataset.form = key;

      const img = el("img", "xw-img", wrap);
      img.src = def.src;
      img.alt = "";
      img.draggable = false;

      // 眨眼眼皮
      for (const eye of def.eyes.lids) {
        const lid = el("span", "xw-lid", wrap);
        lid.style.cssText =
          `left:${eye.left}%;top:${eye.top}%;width:${eye.width}%;height:${eye.height}%;` +
          `background:${def.eyes.skin};--xw-lash-w:${key === "fairy" ? "1.3px" : "2px"};`;
      }

      // 蒸笼热气
      const steam = el("div", "xw-steam", wrap);
      steam.style.left = def.steam.left;
      steam.style.top = def.steam.top;
      steam.append(D.createElement("i"), D.createElement("i"), D.createElement("i"));

      return wrap;
    }

    const root = el("div", "xw-mascot");
    root.setAttribute("role", "region");
    root.setAttribute("aria-label", "寻味非遗吉祥物笼笼");

    const stage = el("div", "xw-stage", root);
    const sprite = el("button", "xw-sprite", stage);
    sprite.type = "button";
    sprite.setAttribute("aria-label", "戳一戳笼笼");

    const forms = el("div", "xw-forms", sprite);
    const floatBox = el("div", "xw-float", forms);
    // The stage owns exactly ONE character. Never mount a loading or fading
    // second character: with slow images or rapid taps that can reveal both.
    const halo = el("span", "xw-halo", floatBox);
    halo.setAttribute("aria-hidden", "true");
    const bodySlot = el("div", "xw-body", floatBox);
    bodySlot.append(buildForm(state.form));
    el("div", "xw-shadow", stage).setAttribute("aria-hidden", "true");

    const bubble = el("div", "xw-bubble", stage);
    bubble.setAttribute("role", "status");
    bubble.setAttribute("aria-live", "polite");

    const bar = el("div", "xw-bar", root);
    const mkBtn = (act, label, title) => {
      const b = el("button", "", bar);
      b.type = "button";
      b.dataset.act = act;
      b.textContent = label;
      b.title = title;
      return b;
    };
    const chatButton = mkBtn("chat", "问笼笼", "查非遗档案，规划美食路线");
    const assistant = createAssistant(chatButton, () => state.form, () => {
      state.min = true;
      compact();
      syncMotion();
    });
    const transformButton = mkBtn("transform", "变身", "在两种形态间切换");
    const greetButton = mkBtn("greet", "打招呼", "挥手问好");
    mkBtn("treat", "请吃点心", "捧出蒸笼点心");
    mkBtn("spin", "转圈圈", "让笼笼开心转一圈");
    mkBtn("run", "跑一跑", "让笼笼张开手跑几步");
    const voiceButton = mkBtn("voice", state.voice ? "🔊" : "🔇", state.voice ? "关闭笼笼的语音" : "开启笼笼的语音");
    voiceButton.setAttribute("aria-label", "笼笼语音");
    voiceButton.setAttribute("aria-pressed", String(state.voice));
    mkBtn("min", "收起", "收起吉祥物");

    const minBtn = el("button", "xw-min", root);
    minBtn.type = "button";
    minBtn.setAttribute("aria-label", "展开吉祥物");
    minBtn.title = "轻点展开，按住可拖动；也可用方向键移动";
    const minImg = el("img", "", minBtn);
    minImg.src = FORMS[state.form].src;
    minImg.alt = "";

    D.body.appendChild(root);

    /* ---------- 逻辑 ---------- */
    let busy = false, actTimer = 0, runToken = 0, restoreRun = null;
    let activeChapter = chapter();
    let wanted = state.form, generation = 0;
    const prepared = new Map();
    let bubbleTimer = 0;
    let blinkTimer = 0;
    let idleTimer = 0;

    // Only an explicit interaction speaks. A failed play still leaves the caption readable.
    let currentVoice = null;
    function stopVoice() {
      currentVoice?.pause();
      currentVoice = null;
    }
    function dismissSpeech() {
      stopVoice();
      clearTimeout(bubbleTimer);
      bubble.classList.remove("is-show");
    }

    function say(key, ms = 2800) {
      if (D.hidden || assistant.isOpen() || state.min || chapter() === "admin") return;
      const [text, revision] = VOICE[key];
      dismissSpeech();
      bubble.textContent = text;
      bubble.classList.add("is-show");
      function hideAfter(delay) {
        clearTimeout(bubbleTimer);
        bubbleTimer = setTimeout(() => bubble.classList.remove("is-show"), Math.max(ms, delay));
      }
      hideAfter(text.length * 210);
      if (!state.voice || !W.Audio) return;
      const audio = new Audio(`/assets/voice/${key}.mp3?v=${revision.slice(0, 12)}`);
      currentVoice = audio;
      audio.volume = 0.85;
      audio.onplaying = () => {
        if (currentVoice === audio && Number.isFinite(audio.duration)) {
          hideAfter((audio.duration - audio.currentTime) * 1000 + 250);
        }
      };
      const finish = () => { if (currentVoice === audio) currentVoice = null; };
      audio.onended = audio.onerror = finish;
      audio.play().catch(finish);
    }

    /* ---------- 语音预加载：页面打开即逐条拉取台词音频，之后每次播放零延迟 ---------- */
    const voicePool = [];
    function preloadVoicePool() {
      if (!W.Audio || !state.voice || voicePool.length) return;
      const keys = Object.keys(VOICE);
      let i = 0;
      (function next() {
        if (i >= keys.length) return;
        const key = keys[i++];
        const audio = new Audio(`/assets/voice/${key}.mp3?v=${VOICE[key][1].slice(0, 12)}`);
        audio.preload = "auto";
        audio.load();
        voicePool.push(audio);
        setTimeout(next, 150); // 逐条错峰，避免一次并发拉 41 个文件
      })();
    }

    function endAction() {
      clearTimeout(actTimer);
      ++runToken;
      restoreRun?.();
      restoreRun = null;
      sprite.classList.remove("is-waving", "is-treat", "is-hop", "is-spinning", "is-running");
      busy = false;
    }

    function act(cls, dur) {
      if (busy || !canIdle()) return false;
      busy = true;
      sprite.classList.add(cls);
      actTimer = setTimeout(endAction, dur);
      return true;
    }

    function blink() {
      if (!canIdle()) return;
      sprite.classList.add("is-blink");
      setTimeout(() => sprite.classList.remove("is-blink"), 170);
    }

    function scheduleBlink() {
      clearTimeout(blinkTimer);
      if (!canIdle()) return;
      blinkTimer = setTimeout(() => {
        blink();
        if (Math.random() < 0.22) setTimeout(blink, 300); // 偶尔连眨两下
        scheduleBlink();
      }, 2400 + Math.random() * 4200);
    }

    function sparkles(count = 9) {
      if (!motionAllowed()) return;
      for (let i = 0; i < count; i++) {
        const s = el("span", "xw-spark", floatBox);
        s.textContent = pick(["✦", "✧", "⋆", "❋"]);
        s.style.left = 15 + Math.random() * 70 + "%";
        s.style.top = 8 + Math.random() * 45 + "%";
        s.style.color = pick(["#f0b95e", "#e78a55", "#8fae8b", "#d98a7e"]);
        s.style.setProperty("--dx", (Math.random() * 46 - 23) + "px");
        s.style.setProperty("--dy", -20 - Math.random() * 30 + "px");
        setTimeout(() => s.remove(), 900);
      }
    }

    function reflectForm() {
      const name = FORMS[state.form].name;
      const nextName = FORMS[state.form === "chibi" ? "fairy" : "chibi"].name;
      sprite.setAttribute("aria-label", `戳一戳${name}`);
      minBtn.setAttribute("aria-label", `展开吉祥物：${name}`);
      transformButton.title = `切换为${nextName}`;
      if (minImg.getAttribute("src") !== FORMS[state.form].src) minImg.src = FORMS[state.form].src;
    }

    function prepareForm(key) {
      if (!prepared.has(key)) {
        const wrap = buildForm(key);
        const image = wrap.querySelector("img");
        const ready = image.decode ? image.decode() : new Promise((resolve, reject) => {
          if (image.complete) return image.naturalWidth ? resolve() : reject();
          image.onload = resolve;
          image.onerror = reject;
        });
        prepared.set(key, ready.then(() => wrap).catch(error => {
          prepared.delete(key); // A temporary asset failure must be retryable.
          throw error;
        }));
      }
      return prepared.get(key);
    }

    let movement, glow;
    function stopMorphEffect() { movement?.cancel(); glow?.cancel(); }
    function animateArrival() {
      stopMorphEffect();
      if (!motionAllowed() || !bodySlot.animate || root.classList.contains("is-min")) return;
      // Never fade or squash the actual drawing. The small lift and expanding
      // ring are decoration, not the source of truth for the selected form.
      movement = bodySlot.animate([
        {transform: "translateY(2px) scale(.97)"}, {transform: "translateY(-3px) scale(1.015)", offset: .46},
        {transform: "none"},
      ], {duration: 360, easing: "ease-out"});
      glow = halo.animate([
        {opacity: 0, transform: "scale(.78)"}, {opacity: .7, offset: .25}, {opacity: 0, transform: "scale(1.1)"},
      ], {duration: 420, easing: "ease-out"});
    }

    async function switchForm(key, announce = false) {
      endAction();
      const request = ++generation;
      wanted = key;
      if (key === state.form && !bodySlot.querySelector(".xw-form.is-unavailable")) return;
      try {
        const ready = await prepareForm(key);
        if (generation !== request) return;
        bodySlot.replaceChildren(ready); // One synchronous paint transaction.
        state.form = key;
        save();
        reflectForm();
        animateArrival();
        if (announce) say(randomLine(key === "fairy" ? "morphFairy" : "morphChibi"));
      } catch {
        if (generation !== request) return;
        wanted = state.form;
        if (announce) say("morphFail");
      }
    }

    function transform() {
      state.autoForm = false;
      save();
      switchForm(wanted === "chibi" ? "fairy" : "chibi", true);
    }

    function greet() {
      act("is-waving", 1750);
      say(chapterLine());
      sparkles(4);
    }

    function treat() {
      act("is-treat", 1850);
      say(randomLine("treat"));
    }

    function hop() {
      act("is-hop", 1000);
      say(randomLine("hop"), 2000);
    }

    function spin() {
      if (!motionAllowed()) return say("motionOff");
      endAction();
      if (act("is-spinning", 1080)) {
        say("spin");
        sparkles(6);
      }
    }

    function runTogether() {
      if (!motionAllowed()) return say("motionOff");
      if (!canIdle()) return;
      endAction();
      const token = runToken;
      const still = bodySlot.firstElementChild;
      const moving = el("div", "xw-form xw-run-form");
      const gif = el("img", "xw-img", moving);
      gif.alt = "";
      gif.draggable = false;
      busy = true;
      actTimer = setTimeout(endAction, 5000);
      const show = () => {
        if (token !== runToken || !canIdle() || bodySlot.firstElementChild !== still) return;
        clearTimeout(actTimer);
        // Paint using the same slot as the current form, never a second visible figure.
        restoreRun = () => { if (bodySlot.firstElementChild === moving) bodySlot.replaceChildren(still); };
        bodySlot.replaceChildren(moving);
        sprite.classList.add("is-running");
        actTimer = setTimeout(endAction, 2100);
        say("runGo");
      };
      const fail = () => {
        if (token !== runToken) return;
        endAction();
        say("runTired");
      };
      gif.src = "/assets/mascot/longlong-run.gif";
      if (gif.decode) gif.decode().then(show, fail);
      else if (gif.complete) gif.naturalWidth ? show() : fail();
      else {
        gif.addEventListener("load", show, {once: true});
        gif.addEventListener("error", fail, {once: true});
      }
    }

    function poke() {
      if (busy) return;
      const roll = Math.random();
      if (roll < 0.15) return blink();
      if (roll < 0.3) return hop();
      if (roll < 0.5) return say(randomLine("greet"));
      if (roll < 0.75) return treat();
      say(randomLine("poke"));
    }

    function canIdle() {
      return motionAllowed() && !D.hidden && activeChapter !== "admin" && !root.classList.contains("is-min");
    }
    function scheduleIdle() {
      clearTimeout(idleTimer);
      if (!canIdle()) return;
      idleTimer = setTimeout(() => {
        // Idle motion is silent. A page change must not announce unsolicited
        // dialogue to screen readers or cover the content with a speech bubble.
        if (canIdle() && !busy && !assistant.isOpen()) act("is-waving", 1750);
        scheduleIdle();
      }, 17000 + Math.random() * 9000);
    }
    function syncMotion() {
      if (!canIdle()) { stopMorphEffect(); endAction(); }
      scheduleBlink(); scheduleIdle();
    }
    // Each page has its own illustration. Keep the interactive guide available on demand.
    function compact() {
      if (state.min) dismissSpeech();
      root.classList.toggle("is-min", state.min);
    }
    function syncChapter() {
      const next = chapter();
      if (next !== activeChapter) {
        endAction();
        state.min = true;
      }
      activeChapter = next;
      compact();
      greetButton.title = VOICE[chapterLine()]?.[0] || "挥手问好";
      if (state.autoForm && CHAPTERS[activeChapter] && !hash.includes("xw-fairy")) switchForm(CHAPTERS[activeChapter]);
      syncMotion();
      if (state.pos) place(state.pos.x, state.pos.y);
    }

    /* ---------- 圆形与完整立绘共用拖拽，拖完不触发展开或戳一戳 ---------- */
    function place(x, y) {
      const rect = root.getBoundingClientRect();
      const nav = D.querySelector(".nav");
      const bottom = nav && W.getComputedStyle(nav).position === "fixed" && nav.getClientRects().length
        ? Math.min(D.documentElement.clientHeight, nav.getBoundingClientRect().top)
        : D.documentElement.clientHeight;
      const maxX = W.innerWidth - rect.width;
      const maxY = bottom - rect.height;
      state.pos = {
        x: Math.min(Math.max(4, x), Math.max(4, maxX - 4)),
        y: Math.min(Math.max(4, y), Math.max(4, maxY - 4)),
      };
      root.style.left = state.pos.x + "px";
      root.style.top = state.pos.y + "px";
      root.style.right = "auto";
      root.style.bottom = "auto";
    }

    function bindDrag(button) {
      let pointer = null, suppress = false;
      button.addEventListener("pointerdown", e => {
        if (pointer || !e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
        const rect = root.getBoundingClientRect();
        pointer = {id:e.pointerId, x:e.clientX, y:e.clientY, left:rect.left, top:rect.top, moved:false};
        suppress = false;
        button.setPointerCapture(e.pointerId);
      });
      button.addEventListener("pointermove", e => {
        if (pointer?.id !== e.pointerId) return;
        const dx = e.clientX - pointer.x, dy = e.clientY - pointer.y;
        if (!pointer.moved && Math.hypot(dx,dy) < 8) return;
        pointer.moved = true;
        root.classList.add("is-dragging");
        place(pointer.left + dx, pointer.top + dy);
      });
      function finish(e) {
        if (pointer?.id !== e.pointerId) return;
        if (pointer.moved) { suppress = true; save(); }
        pointer = null;
        root.classList.remove("is-dragging");
      }
      button.addEventListener("pointerup", finish);
      button.addEventListener("pointercancel", finish);
      button.addEventListener("lostpointercapture", finish);
      button.addEventListener("click", e => {
        if (!suppress || e.detail === 0) return; // Keyboard activation must still work.
        suppress = false;
        e.preventDefault();
        e.stopImmediatePropagation();
      }, true);
      button.addEventListener("keydown", e => {
        const d = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
        if (!d) return;
        e.preventDefault();
        const rect = root.getBoundingClientRect(), step = e.shiftKey ? 42 : 14;
        place(rect.left + step*d[0],rect.top + step*d[1]); save();
      });
    }
    bindDrag(sprite);
    bindDrag(minBtn);
    sprite.addEventListener("click",poke);

    /* ---------- 事件 ---------- */
    D.getElementById("main")?.addEventListener("click", e => {
      if (e.target.closest("button[data-open-heritage-chat]")) { endAction(); dismissSpeech(); assistant.open(); }
    });
    bar.addEventListener("click", (e) => {
      const name = e.target.closest("[data-act]")?.dataset.act;
      if (name === "chat") { endAction(); dismissSpeech(); assistant.open(); }
      else if (name === "transform") transform();
      else if (name === "greet") greet();
      else if (name === "treat") treat();
      else if (name === "spin") spin();
      else if (name === "run") runTogether();
      else if (name === "voice") {
        state.voice = !state.voice; save();
        voiceButton.textContent = state.voice ? "🔊" : "🔇";
        voiceButton.title = state.voice ? "关闭笼笼的语音" : "开启笼笼的语音";
        voiceButton.setAttribute("aria-pressed", String(state.voice));
        if (state.voice) say("voiceOn");
        else stopVoice();
      }
      else if (name === "min") {
        state.min = true; save(); compact(); syncMotion();
        minBtn.focus({preventScroll: true});
      }
    });

    minBtn.addEventListener("click", () => {
      state.min = false; save(); compact(); syncMotion();
      if (state.pos) place(state.pos.x, state.pos.y);
      sprite.focus({preventScroll: true});
      greet();
    });

    sprite.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); poke(); }
    });

    D.addEventListener("visibilitychange", () => {
      if (D.hidden) dismissSpeech();
      syncMotion();
    });
    motionQuery.addEventListener("change", syncMotion);

    new MutationObserver(syncMotion).observe(D.documentElement, {attributes: true, attributeFilter: ["data-background-motion"]});
    W.addEventListener("hashchange", syncChapter);
    W.addEventListener("resize", () => { if (state.pos) place(state.pos.x, state.pos.y); });

    // 打开页面即开始预载（下载音频不需要用户手势，只有限制播放；关着语音的用户不浪费流量）
    preloadVoicePool();

    // Even a failed first image leaves a compact, usable guide and chat. A
    // failure while switching never affects the already painted character.
    function initialFailure() {
      const current = bodySlot.firstElementChild;
      if (!current || current !== initial) return;
      current.classList.add("is-unavailable");
      switchForm(state.form === "chibi" ? "fairy" : "chibi");
    }
    const initial = bodySlot.firstElementChild, firstImage = initial.querySelector("img");

    /* ---------- 调试钩子 ---------- */
    if (hash.includes("xw-dark")) D.documentElement.dataset.theme = "dark";
    if (hash.includes("xw-blink")) setTimeout(blink, 60);
    if (hash.includes("xw-wave")) setTimeout(greet, 60);
    if (hash.includes("xw-treat")) setTimeout(treat, 60);
    if (hash.includes("xw-hop")) setTimeout(hop, 60);
    if (hash.includes("xw-say")) setTimeout(() => say("greet-0", 60000), 60);
    if (hash.includes("xw-morph")) setTimeout(transform, 60);

    /* ---------- 启动 ---------- */
    reflectForm();
    syncChapter();
    if (firstImage.complete && !firstImage.naturalWidth) initialFailure();
    else firstImage.addEventListener("error", initialFailure, {once: true});
  }

  /* ---------- 样式就绪后渲染（防止无样式闪烁） ---------- */
  let started = false;
  const run = () => { if (!started) { started = true; start(); } };
  const link = injectStyles();
  if (link) {
    if (link.sheet) run();
    else {
      link.addEventListener("load", run, { once: true });
      link.addEventListener("error", run, { once: true });
      setTimeout(run, 1500); // 双保险
    }
  } else {
    run();
  }
})();
