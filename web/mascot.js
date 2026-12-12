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

  /* ---------- 台词 ---------- */
  const LINES = {
    greet: [
      "欢迎来到寻味非遗~",
      "嗨~今天想吃点什么呀？",
      "从一味，识一方。跟我来！",
      "美食地图上有好多非遗味道哦~",
      "你觉得我的犄角可爱吗？",
    ],
    treat: [
      "刚出炉的非遗点心，趁热~",
      "小心烫，先吹一吹~",
      "一笼点心，一段老手艺的故事。",
      "虾饺、烧卖、豆沙包，先吃哪个？",
      "手艺人的心意，都在蒸笼里啦~",
    ],
    poke: [
      "嘿嘿，被你抓到了~",
      "再戳我就要害羞啦！",
      "想让我表演就点下面的按钮呀~",
      "嘻嘻，好痒~",
    ],
    hop: ["看我的弹跳~", "龙跃云津！"],
    morphFairy: ["变身！云游仙子，登场~", "仙气模式，启动✦"],
    morphChibi: ["变回软萌形态啦~", "小小只的我也很能干的！"],
  };

  /* ---------- 台词语音映射（/assets/voice/ 下的克隆音色片段；键=气泡原文，值=音频文件） ---------- */
  const VOICE = {
    "欢迎来到寻味非遗~": "greet-0.mp3",
    "嗨~今天想吃点什么呀？": "greet-1.mp3",
    "从一味，识一方。跟我来！": "greet-2.mp3",
    "美食地图上有好多非遗味道哦~": "greet-3.mp3",
    "你觉得我的犄角可爱吗？": "greet-4.mp3",
    "刚出炉的非遗点心，趁热~": "treat-0.mp3",
    "小心烫，先吹一吹~": "treat-1.mp3",
    "一笼点心，一段老手艺的故事。": "treat-2.mp3",
    "虾饺、烧卖、豆沙包，先吃哪个？": "treat-3.mp3",
    "手艺人的心意，都在蒸笼里啦~": "treat-4.mp3",
    "嘿嘿，被你抓到了~": "poke-0.mp3",
    "再戳我就要害羞啦！": "poke-1.mp3",
    "想让我表演就点下面的按钮呀~": "poke-2.mp3",
    "嘻嘻，好痒~": "poke-3.mp3",
    "看我的弹跳~": "hop-0.mp3",
    "龙跃云津！": "hop-1.mp3",
    "变身！云游仙子，登场~": "morphFairy-0.mp3",
    "仙气模式，启动✦": "morphFairy-1.mp3",
    "变回软萌形态啦~": "morphChibi-0.mp3",
    "小小只的我也很能干的！": "morphChibi-1.mp3",
    "先看今天的风味，再去地图里找它的家乡。": "chapter-home.mp3",
    "想从哪座城出发？点地图上的味道，咱们一起串条路线。": "chapter-map.mp3",
    "今天的一票，想留给哪道家乡美食？": "chapter-atlas.mp3",
    "分享家乡美食的海报，邀朋友一起为它打榜。": "chapter-support.mp3",
    "先看看它从哪里来，再翻翻手艺人是怎么做的。": "chapter-dish.mp3",
    "发现家乡的味道了？把线索和出处一起记下来吧。": "chapter-contribute.mp3",
    "这里可以核对各地档案的收录范围。": "chapter-coverage.mp3",
    "猜菜、下厨还是翻卡册？今天换你掌勺。": "chapter-fun.mp3",
    "想试一道新菜，还是开张迎客？我在灶边等你。": "chapter-kitchen.mp3",
    "先认一认这道菜的食材和用具，再动手。": "chapter-cook.mp3",
    "先看地名，再看食材。我先不剧透！": "chapter-guess.mp3",
    "看看卡面上是哪道菜，再选三张搭个队。": "chapter-cards.mp3",
    "绑定家乡美食，看看它今天排在第几名。": "chapter-account.mp3",
    "欢迎回来。登录后就能继续翻自己的寻味手记。": "chapter-login.mp3",
    "很高兴认识你！给自己的寻味手记起个名字吧。": "chapter-register.mp3",
    "看笼笼转一圈！": "spin.mp3",
    "张开手，跑起来喽！": "runGo.mp3",
    "笼笼跑累啦，待会儿再试试。": "runTired.mp3",
    "这套装扮还没准备好，再试一次吧。": "morphFail.mp3",
    "动作已暂停，笼笼在这里陪你。": "motionOff.mp3",
  };

  const STORE_KEY = "xw-mascot";
  // A first-time visitor meets the local guide for each chapter. A hand-picked
  // form always wins, including choices saved by older versions of the site.
  const CHAPTERS = {
    home: ["chibi", "先看今天的风味，再去地图里找它的家乡。"],
    map: ["fairy", "想从哪座城出发？点地图上的味道，咱们一起串条路线。"],
    atlas: ["fairy", "今天的一票，想留给哪道家乡美食？"],
    support: ["chibi", "分享家乡美食的海报，邀朋友一起为它打榜。"],
    dish: ["fairy", "先看看它从哪里来，再翻翻手艺人是怎么做的。"],
    contribute: ["fairy", "发现家乡的味道了？把线索和出处一起记下来吧。"],
    coverage: ["fairy", "这里可以核对各地档案的收录范围。"],
    fun: ["chibi", "猜菜、下厨还是翻卡册？今天换你掌勺。"],
    kitchen: ["chibi", "想试一道新菜，还是开张迎客？我在灶边等你。"],
    cook: ["chibi", "先认一认这道菜的食材和用具，再动手。"],
    guess: ["chibi", "先看地名，再看食材。我先不剧透！"],
    cards: ["chibi", "看看卡面上是哪道菜，再选三张搭个队。"],
    account: ["fairy", "绑定家乡美食，看看它今天排在第几名。"],
    login: ["chibi", "欢迎回来。登录后就能继续翻自己的寻味手记。"],
    register: ["chibi", "很高兴认识你！给自己的寻味手记起个名字吧。"],
  };
  function chapter() {
    const view = W.location.hash.slice(1).split(/[/?]/, 1)[0];
    if (view === "saved") return "account";
    if (view === "cards" && new URLSearchParams(W.location.hash.split("?")[1]).get("tab") === "trail") return "guess";
    return Object.hasOwn(CHAPTERS, view) || view === "admin" ? view : "home";
  }
  const chapterLine = () => CHAPTERS[chapter()]?.[1] || pick(LINES.greet);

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

  /* ---------- 笼笼寻味手记：同源 API，记录仅留在当前页面 ---------- */
  function createAssistant(trigger, getForm) {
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
    const clear = button("xw-chat-clear", "清空对话");
    clear.hidden = true;
    const close = button("xw-chat-close", "×");
    close.setAttribute("aria-label", "关闭对话");
    header.append(portrait, heading, clear, close);

    const scroll = node("div", "xw-chat-scroll");
    const intro = node("section", "xw-chat-intro");
    intro.append(node("h3", "", "今天想去哪里寻味？"),
      node("p", "", "告诉我你从哪儿出发、有几天时间，或者说一道你想了解的美食。我会从站内非遗档案里帮你找线索。"));
    const promptBar = node("div", "xw-chat-prompt-bar");
    const promptTag = node("small", "xw-chat-prompt-tag", "站内灵感提问");
    const refreshPromptsBtn = button("xw-chat-refresh", "换一批");
    promptBar.append(promptTag, refreshPromptsBtn);
    const prompts = node("div", "xw-chat-prompts");
    intro.append(promptBar, prompts);

    let promptItems = [];
    let promptLoading = false;
    let promptGen = 0;

    function renderPromptCards(list, source = "catalog") {
      prompts.replaceChildren();
      promptItems = Array.isArray(list) ? list : [];
      promptTag.textContent = source === "ai" ? "AI 结合站内内容随机推荐" : "站内非遗随机提问";
      for (const item of promptItems.slice(0, 2)) {
        if (!item?.label || !item?.question) continue;
        const prompt = button("xw-chat-prompt", "");
        prompt.append(node("small", "", item.kind || "寻味推荐"), node("span", "", item.label));
        prompt.addEventListener("click", () => { input.value = item.question; updateSend(); input.focus(); });
        prompts.append(prompt);
      }
    }

    async function loadWelcomePrompts({ refresh = false } = {}) {
      if (promptLoading && !refresh) return;
      const ticket = ++promptGen;
      promptLoading = true;
      refreshPromptsBtn.disabled = true;
      refreshPromptsBtn.textContent = "生成中…";
      if (!promptItems.length) {
        prompts.innerHTML = '<div class="xw-chat-prompt-loading">笼笼正在翻阅站内档案为你出题…</div>';
      }
      try {
        const qs = new URLSearchParams();
        if (refresh) qs.set("refresh", "1");
        for (const it of promptItems) {
          if (it?.label) qs.append("exclude", it.label);
        }
        const res = await fetch(`/api/heritage-assistant/prompts${qs.toString() ? `?${qs}` : ""}`, {
          cache: "no-store",
          signal: AbortSignal.timeout(10000),
        });
        const data = await res.json().catch(() => null);
        if (ticket !== promptGen) return;
        if (res.ok && Array.isArray(data?.prompts) && data.prompts.length) {
          renderPromptCards(data.prompts, data.source);
        } else if (!promptItems.length) {
          renderPromptCards([
            { kind: "探索图谱", label: "看看站内有哪些非遗美食？", question: "请结合站内公开档案，随机介绍几道有代表性的非遗美食。" },
            { kind: "了解技艺", label: "非遗传统美食讲究什么手艺？", question: "站内非遗美食档案里有哪些代表性的传统制作技艺？" },
          ], "catalog");
        }
      } catch {
        if (ticket === promptGen && !promptItems.length) {
          renderPromptCards([
            { kind: "探索图谱", label: "看看站内有哪些非遗美食？", question: "请结合站内公开档案，随机介绍几道有代表性的非遗美食。" },
            { kind: "了解技艺", label: "非遗传统美食讲究什么手艺？", question: "站内非遗美食档案里有哪些代表性的传统制作技艺？" },
          ], "catalog");
        }
      } finally {
        if (ticket === promptGen) {
          promptLoading = false;
          refreshPromptsBtn.disabled = false;
          refreshPromptsBtn.textContent = "换一批";
        }
      }
    }
    refreshPromptsBtn.addEventListener("click", () => loadWelcomePrompts({ refresh: true }));
    const log = node("div", "xw-chat-log");
    log.setAttribute("role", "log");
    log.setAttribute("aria-label", "对话记录");
    log.setAttribute("aria-live", "polite");
    log.setAttribute("aria-relevant", "additions");
    scroll.tabIndex = 0;
    scroll.setAttribute("role", "region");
    scroll.setAttribute("aria-label", "寻味对话内容");
    scroll.append(intro, log);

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
    dialog.append(header, scroll, composer);
    D.body.append(dialog);

    let history = [];
    let pending = null;
    let lastRetry = null;
    let unread = null;
    let attachment = null, fileLoading = false, fileGeneration = 0;
    let imageRequest = false;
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
      if (!Array.isArray(sources) || index < 1 || index > (external ? 8 : sources.length)) return null;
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
      if (Array.isArray(shops)) for (const shop of shops.slice(0, 8)) {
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
      for (const [index, item] of items.slice(0, 8).entries()) {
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

    async function ask(message, retry = false, photo = null) {
      if (pending || (!message && !photo)) return;
      if (lastRetry) { lastRetry.remove(); lastRetry = null; }
      intro.hidden = true;
      clear.hidden = false;
      if (!retry) {
        addTurn("user", photo ? "已选择菜品照片" + (message ? "\n" + message : "") : message);
        input.value = "";
      }
      const waiting = node("p", "xw-chat-wait", photo ? "笼笼正在辨认菜品，查找相关档案…" : "笼笼正在查找资料和档案…");
      log.append(waiting);
      const controller = new AbortController();
      pending = controller;
      imageRequest = Boolean(photo);
      updateSend();
      scrollEnd();
      const timeout = setTimeout(() => controller.abort(), 60000);
      let latest = null;
      try {
        const body = photo ? {image: await readData(photo.blob), question: message} : { message, history };
        if (controller.signal.aborted) return;
        const response = await fetch(photo ? "/api/heritage-image" : "/api/heritage-assistant", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body), signal: controller.signal,
          cache: "no-store", redirect: "error",
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(typeof data?.error === "string" && data.error.trim() ? data.error :
            response.status === 429 ? "提问有点频繁，请稍后再试。" : "服务暂时不可用，请稍后再试。");
        }
        if (typeof data?.answer !== "string" || !data.answer.trim()) throw new Error("暂未收到回答，请再试一次。");
        if (pending !== controller) return;
        const turn = addTurn("assistant", data.answer, data.sources, data.webSources);
        if (data.mode === "vision") {
          turn.querySelector(".xw-chat-by").textContent = "笼笼 · 图片识别与档案比对";
          releasePhoto();
        }
        if (data.mode === "archive") turn.querySelector(".xw-chat-by").textContent = "笼笼 · 仅检索站内档案";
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
        const searchNote = searchNotes.get(data.webStatus);
        if (searchNote) turn.querySelector(".xw-chat-by").after(node("p", "xw-chat-store-note", searchNote));
        addShops(turn, data.shops, data.webSources, data.shopsStatus, data.shopsMissingDays, data.landmarkSources);
        addSources(turn, data.sources);
        if (addWebSources(turn, data.webSources, data.mode === "archive") && data.mode !== "archive") {
          turn.querySelector(".xw-chat-by").textContent = Array.isArray(data.sources) && data.sources.length
            ? "笼笼 · 站内档案与联网来源" : "笼笼 · 联网来源";
        }
        latest = turn;
        history = [...history, {role: "user", content: message || "请识别我上传的菜品照片。"},
          {role: "assistant", content: Array.from(data.answer).slice(0, 1600).join("")}].slice(-6);
      } catch (error) {
        if (pending !== controller) return;
        const reason = controller.signal.aborted ? "这次等待较久，没有收到回答。" :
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
        // Follow new answers from their start, not the end of a long itinerary.
        // Don't take someone away from earlier messages they scrolled up to read.
        const follow = !dialog.open || waiting.getBoundingClientRect().top <= scroll.getBoundingClientRect().bottom + 50;
        clearTimeout(timeout);
        waiting.remove();
        if (pending === controller) {
          pending = null;
          imageRequest = false;
          updateSend();
          if (follow && latest) reveal(latest);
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
    clear.addEventListener("click", () => {
      const old = pending;
      pending = null;
      imageRequest = false;
      old?.abort();
      history = [];
      lastRetry = null;
      unread = null;
      log.replaceChildren();
      input.value = "";
      releasePhoto();
      intro.hidden = false;
      clear.hidden = true;
      updateSend();
      loadWelcomePrompts();
      input.focus();
    });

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
        dialog.showModal();
        analytics.assistant(true);
        if (!intro.hidden) loadWelcomePrompts();
        if (unread) { reveal(unread); unread = null; }
      },
      isOpen: () => dialog.open,
    };
  }

  function start() {
    /* ---------- 状态 ---------- */
    const state = { form: CHAPTERS[chapter()]?.[0] || "chibi", autoForm: true, min: !hash.startsWith("#xw-"), pos: null, voice: true };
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
    const assistant = createAssistant(chatButton, () => state.form);
    const transformButton = mkBtn("transform", "变身", "在两种形态间切换");
    const greetButton = mkBtn("greet", "打招呼", "挥手问好");
    mkBtn("treat", "请吃点心", "捧出蒸笼点心");
    mkBtn("spin", "转圈圈", "让笼笼开心转一圈");
    mkBtn("run", "跑一跑", "让笼笼张开手跑几步");
    const voiceButton = mkBtn("voice", state.voice ? "🔊" : "🔇", state.voice ? "关闭笼笼的语音" : "开启笼笼的语音");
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

    /* ---------- 语音：say 时按台词播放克隆音色片段；被浏览器拦截/文件缺失则静默降级 ---------- */
    let currentVoice = null;
    function playVoice(text) {
      if (!state.voice) return;
      const file = VOICE[text];
      if (!file) return;
      try {
        const audio = new Audio(`/assets/voice/${file}`);
        audio.volume = 0.85;
        currentVoice?.pause();
        currentVoice = audio;
        audio.play().catch(() => { if (currentVoice === audio) currentVoice = null; });
        audio.addEventListener("ended", () => { if (currentVoice === audio) currentVoice = null; }, {once: true});
      } catch { /* 无音频支持的环境 */ }
    }

    function say(text, ms = 2800) {
      if (assistant.isOpen() || root.classList.contains("is-min") || chapter() === "admin") return;
      bubble.textContent = text;
      bubble.classList.add("is-show");
      playVoice(text);
      clearTimeout(bubbleTimer);
      bubbleTimer = setTimeout(() => bubble.classList.remove("is-show"), ms);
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
        if (announce) say(pick(key === "fairy" ? LINES.morphFairy : LINES.morphChibi));
      } catch {
        if (generation !== request) return;
        wanted = state.form;
        if (announce) say("这套装扮还没准备好，再试一次吧。");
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
      say(pick(LINES.treat));
    }

    function hop() {
      act("is-hop", 1000);
      say(pick(LINES.hop), 2000);
    }

    function spin() {
      if (!motionAllowed()) return say("动作已暂停，笼笼在这里陪你。");
      endAction();
      if (act("is-spinning", 1080)) {
        say("看笼笼转一圈！");
        sparkles(6);
      }
    }

    function runTogether() {
      if (!motionAllowed()) return say("动作已暂停，笼笼在这里陪你。");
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
        say("张开手，跑起来喽！");
      };
      const fail = () => {
        if (token !== runToken) return;
        endAction();
        say("笼笼跑累啦，待会儿再试试。");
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
      if (roll < 0.2) return blink();
      if (roll < 0.5) return greet();
      if (roll < 0.75) return treat();
      say(pick(LINES.poke));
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
      root.classList.toggle("is-min", state.min);
    }
    function syncChapter() {
      const next = chapter();
      if (next !== activeChapter) {
        endAction();
        state.min = true;
        clearTimeout(bubbleTimer);
        bubble.classList.remove("is-show");
      }
      activeChapter = next;
      compact();
      greetButton.title = CHAPTERS[activeChapter]?.[1] || "挥手问好";
      if (state.autoForm && CHAPTERS[activeChapter] && !hash.includes("xw-fairy")) switchForm(CHAPTERS[activeChapter][0]);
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
      if (e.target.closest("button[data-open-heritage-chat]")) { endAction(); assistant.open(); }
    });
    bar.addEventListener("click", (e) => {
      const name = e.target.closest("[data-act]")?.dataset.act;
      if (name === "chat") { endAction(); assistant.open(); }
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
        if (!state.voice) { currentVoice?.pause(); currentVoice = null; }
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

    D.addEventListener("visibilitychange", syncMotion);
    motionQuery.addEventListener("change", syncMotion);

    new MutationObserver(syncMotion).observe(D.documentElement, {attributes: true, attributeFilter: ["data-background-motion"]});
    W.addEventListener("hashchange", syncChapter);
    W.addEventListener("resize", () => { if (state.pos) place(state.pos.x, state.pos.y); });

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
    if (hash.includes("xw-say")) setTimeout(() => say("欢迎来到寻味非遗~", 60000), 60);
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
