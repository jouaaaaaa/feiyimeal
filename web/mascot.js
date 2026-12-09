import { analytics } from "./analytics.js";
/* ==========================================================================
   寻味非遗 · 吉祥物「小龙女」交互模块
   - 双形态：软萌小龙女 <-> 云游仙子（离屏解码、单立绘切换）
   - 待机：呼吸浮动、随机眨眼、偶尔自己玩
   - 动作：打招呼 / 请吃点心（蒸笼冒热气）/ 开心跳 / 戳一戳
   - 支持：深浅主题、减少动态效果、移动端（避开底部导航）、可拖拽、可收起
   调试钩子：URL 加 #xw-blink / #xw-fairy / #xw-wave / #xw-treat / #xw-hop / #xw-dark / #xw-say
   ========================================================================== */

(() => {
  const W = window, D = document;

  /* ---------- 立绘与眼部数据（坐标为各立绘内的百分比，实测校准） ---------- */
  const FORMS = {
    chibi: {
      name: "软萌小龙女",
      src: "/assets/mascot-chibi.webp",
      portrait: "/assets/mascot-life-welcome.png",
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
      portrait: "/assets/mascot-life-fairy.png",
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

  const STORE_KEY = "xw-mascot";
  // A first-time visitor meets the local guide for each chapter. A hand-picked
  // form always wins, including choices saved by older versions of the site.
  const CHAPTERS = {
    home: ["chibi", "先看今天的风味，再去地图里找它的家乡。"],
    map: ["fairy", "想从哪座城出发？点地图上的味道，咱们一起串条路线。"],
    atlas: ["fairy", "按地区或技艺翻一翻，喜欢的档案可以收藏。"],
    dish: ["fairy", "先看看它从哪里来，再翻翻手艺人是怎么做的。"],
    contribute: ["fairy", "发现家乡的味道了？把线索和出处一起记下来吧。"],
    coverage: ["fairy", "这里可以核对各地档案的收录范围。"],
    fun: ["chibi", "猜菜、下厨还是翻卡册？今天换你掌勺。"],
    kitchen: ["chibi", "想试一道新菜，还是开张迎客？我在灶边等你。"],
    cook: ["chibi", "先认一认这道菜的食材和用具，再动手。"],
    guess: ["chibi", "先看地名，再看食材。我先不剧透！"],
    cards: ["chibi", "看看卡面上是哪道菜，再选三张搭个队。"],
    account: ["fairy", "翻翻自己的收藏，下一趟寻味也许就从这里开始。"],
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

  /* ---------- 小龙女寻味手记：同源 API，记录仅留在当前页面 ---------- */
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
    const portrait = node("img", "xw-chat-face");
    portrait.alt = "";
    const heading = node("div", "xw-chat-heading");
    const title = node("h2", "", "小龙女");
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
    const prompts = node("div", "xw-chat-prompts");
    for (const [kind, label, question] of [
      ["规划路线", "从柳州出发，逛吃两天", "我想从柳州出发，在广西用两天尝几种非遗美食。可以按天规划路线，并列出对应档案吗？"],
      ["了解技艺", "螺蛳粉的酸香从哪来？", "柳州螺蛳粉的酸香来自什么？请结合档案讲讲它的制作技艺。"],
    ]) {
      const prompt = button("xw-chat-prompt", "");
      prompt.append(node("small", "", kind), node("span", "", label));
      prompt.addEventListener("click", () => { input.value = question; updateSend(); input.focus(); });
      prompts.append(prompt);
    }
    intro.append(prompts);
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
    input.setAttribute("aria-label", "向小龙女提问");
    input.setAttribute("aria-describedby", "xw-chat-notice");
    input.placeholder = "输入目的地、菜名或你的问题…";
    const send = button("xw-chat-send", "发送");
    send.type = "submit";
    const note = node("p", "xw-chat-note", "启用 AI 时，提问会发送给配置的服务；路线等问题可能联网检索。请勿输入密码或联系方式。交通与营业以当地公告为准。");
    note.id = "xw-chat-notice";
    row.append(input, send);
    composer.append(row, note);
    dialog.append(header, scroll, composer);
    D.body.append(dialog);

    let history = [];
    let pending = null;
    let lastRetry = null;
    let unread = null;
    function updateSend() { send.disabled = Boolean(pending) || !input.value.trim(); }
    function scrollEnd() { scroll.scrollTop = scroll.scrollHeight; }
    function reveal(n) {
      if (dialog.open) scroll.scrollTop += n.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 8;
      else unread = n;
    }
    function addTurn(role, text) {
      const turn = node("div", "xw-chat-turn " + (role === "user" ? "xw-chat-user" : "xw-chat-guide"));
      turn.append(node("small", "xw-chat-by", role === "user" ? "你" : "小龙女"),
        node("p", "xw-chat-text", text));
      log.append(turn);
      return turn;
    }
    function addSources(turn, items) {
      if (!Array.isArray(items)) return;
      const list = node("ul", "xw-chat-sources"), seen = new Set();
      for (const item of items) {
        // Only local, published archive slugs are linkable; provider text is never HTML.
        if (typeof item?.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/.test(item.id) || seen.has(item.id) || typeof item.name !== "string" || !item.name.trim()) continue;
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

    function addShops(turn, shops, sources, status) {
      const group = node("ul", "xw-chat-shops");
      if (Array.isArray(shops) && Array.isArray(sources)) for (const shop of shops.slice(0, 8)) {
        if (!Number.isInteger(shop?.day) || shop.day < 1 || !Number.isInteger(shop.sourceIndex) ||
            typeof shop.name !== "string" || typeof shop.area !== "string" || typeof shop.note !== "string") continue;
        const proof = sources[shop.sourceIndex - 1], url = sourceUrl(proof);
        if (!url) continue;
        const li = node("li", "xw-chat-shop");
        const link = node("a", "", "核对店铺来源");
        link.href = url.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.setAttribute("aria-label", `核对${shop.name}的来源`);
        li.append(node("small", "", `第${shop.day}天 · ${shop.area}`),
          node("strong", "", shop.name), node("p", "", shop.note), link);
        group.append(li);
      }
      if (group.childElementCount) {
        turn.append(node("div", "xw-chat-sources-title", "代表性店铺"), group,
          node("small", "xw-chat-store-note", "店铺仅供寻味参考，不代表非遗认定。出发前请核实分店、地址和营业时间。"));
      } else if (status === "unverified") {
        turn.append(node("p", "xw-chat-store-note", "本次没有核实到合适的店铺，先看路线和档案。"));
      }
    }

    function addWebSources(turn, items) {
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
      turn.append(node("div", "xw-chat-sources-title", "联网来源"), list);
      return true;
    }

    async function ask(message, retry = false) {
      if (pending || !message) return;
      if (lastRetry) { lastRetry.remove(); lastRetry = null; }
      intro.hidden = true;
      clear.hidden = false;
      if (!retry) {
        addTurn("user", message);
        input.value = "";
      }
      const waiting = node("p", "xw-chat-wait", "小龙女正在翻阅档案…");
      log.append(waiting);
      const controller = new AbortController();
      pending = controller;
      updateSend();
      scrollEnd();
      const timeout = setTimeout(() => controller.abort(), 60000);
      let latest = null;
      try {
        const response = await fetch("/api/heritage-assistant", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message, history }), signal: controller.signal,
          cache: "no-store", redirect: "error",
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(typeof data?.error === "string" && data.error.trim() ? data.error :
            response.status === 429 ? "提问有点频繁，请稍后再试。" : "服务暂时不可用，请稍后再试。");
        }
        if (typeof data?.answer !== "string" || !data.answer.trim()) throw new Error("暂未收到回答，请再试一次。");
        if (pending !== controller) return;
        const turn = addTurn("assistant", data.answer);
        if (data.mode === "archive") turn.querySelector(".xw-chat-by").textContent = "小龙女 · 仅检索站内档案";
        addShops(turn, data.shops, data.webSources, data.shopsStatus);
        addSources(turn, data.sources);
        if (addWebSources(turn, data.webSources)) {
          turn.querySelector(".xw-chat-by").textContent = Array.isArray(data.sources) && data.sources.length
            ? "小龙女 · 站内档案与联网来源" : "小龙女 · 联网来源";
        }
        latest = turn;
        history = [...history, {role: "user", content: message},
          {role: "assistant", content: Array.from(data.answer).slice(0, 1600).join("")}].slice(-6);
      } catch (error) {
        if (pending !== controller) return;
        const reason = controller.signal.aborted ? "这次等待较久，没有收到回答。" :
          error instanceof TypeError ? "暂时连不上小龙女，请检查网络后重试。" : error.message;
        const failed = node("div", "xw-chat-failed");
        const again = button("xw-chat-retry", "重新发送");
        again.addEventListener("click", () => ask(message, true));
        failed.append(node("span", "", reason), again);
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
    composer.addEventListener("submit", e => { e.preventDefault(); ask(input.value.trim()); });
    close.addEventListener("click", () => dialog.close());
    clear.addEventListener("click", () => {
      const old = pending;
      pending = null;
      old?.abort();
      history = [];
      lastRetry = null;
      unread = null;
      log.replaceChildren();
      input.value = "";
      intro.hidden = false;
      clear.hidden = true;
      updateSend();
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
        portrait.src = current.portrait;
        sizeToViewport();
        W.visualViewport?.addEventListener("resize", sizeToViewport);
        W.visualViewport?.addEventListener("scroll", sizeToViewport);
        trigger.setAttribute("aria-expanded", "true");
        // Don't automatically open a soft keyboard over the welcome panel.
        close.autofocus = W.matchMedia("(pointer: coarse)").matches;
        input.autofocus = !close.autofocus;
        dialog.showModal();
        analytics.assistant(true);
        if (unread) { reveal(unread); unread = null; }
      },
      isOpen: () => dialog.open,
    };
  }

  function start() {
    /* ---------- 状态 ---------- */
    const state = { form: CHAPTERS[chapter()]?.[0] || "chibi", autoForm: true, min: false, pos: null };
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
      if ((saved.form === "fairy" || saved.form === "chibi") && saved.autoForm !== true) {
        state.form = saved.form;
        state.autoForm = false;
      }
      if (saved.min === true) state.min = true;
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
    root.setAttribute("aria-label", "寻味非遗吉祥物小龙女");

    const stage = el("div", "xw-stage", root);
    const sprite = el("button", "xw-sprite", stage);
    sprite.type = "button";
    sprite.setAttribute("aria-label", "戳一戳小龙女");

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
    const chatButton = mkBtn("chat", "问小龙女", "查非遗档案，规划美食路线");
    const assistant = createAssistant(chatButton, () => state.form);
    const transformButton = mkBtn("transform", "变身", "在两种形态间切换");
    const greetButton = mkBtn("greet", "打招呼", "挥手问好");
    mkBtn("treat", "请吃点心", "捧出蒸笼点心");
    mkBtn("min", "收起", "收起吉祥物");

    const minBtn = el("button", "xw-min", root);
    minBtn.type = "button";
    minBtn.setAttribute("aria-label", "展开吉祥物");
    minBtn.title = "点我展开~";
    const minImg = el("img", "", minBtn);
    minImg.src = FORMS[state.form].src;
    minImg.alt = "";

    D.body.appendChild(root);

    /* ---------- 逻辑 ---------- */
    let busy = false;
    let expandedHere = false, activeChapter = chapter();
    let wanted = state.form, generation = 0;
    const prepared = new Map();
    let bubbleTimer = 0;
    let blinkTimer = 0;
    let idleTimer = 0;

    function say(text, ms = 2800) {
      if (assistant.isOpen() || root.classList.contains("is-min") || chapter() === "admin") return;
      bubble.textContent = text;
      bubble.classList.add("is-show");
      clearTimeout(bubbleTimer);
      bubbleTimer = setTimeout(() => bubble.classList.remove("is-show"), ms);
    }

    function act(cls, dur) {
      if (busy || !motionAllowed()) return;
      busy = true;
      sprite.classList.add(cls);
      setTimeout(() => {
        sprite.classList.remove(cls);
        busy = false;
      }, dur);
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
      if (!canIdle()) stopMorphEffect();
      scheduleBlink(); scheduleIdle();
    }
    function compact() {
      const accountScene = ["login", "register", "account"].includes(activeChapter);
      root.classList.toggle("is-min", state.min || (accountScene && !expandedHere));
    }
    function syncChapter() {
      const next = chapter();
      if (next !== activeChapter) {
        expandedHere = false;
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

    /* ---------- 拖拽（顺带区分“戳一戳”） ---------- */
    let startX = 0, startY = 0, baseX = 0, baseY = 0, moved = false, dragging = false;

    function place(x, y) {
      const rect = root.getBoundingClientRect();
      const maxX = W.innerWidth - rect.width;
      const maxY = D.documentElement.clientHeight - rect.height;
      state.pos = {
        x: Math.min(Math.max(4, x), Math.max(4, maxX - 4)),
        y: Math.min(Math.max(4, y), Math.max(4, maxY - 4)),
      };
      root.style.left = state.pos.x + "px";
      root.style.top = state.pos.y + "px";
      root.style.right = "auto";
      root.style.bottom = "auto";
    }

    if (state.pos) place(state.pos.x, state.pos.y);

    sprite.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      dragging = true; moved = false;
      startX = e.clientX; startY = e.clientY;
      const rect = root.getBoundingClientRect();
      baseX = rect.left; baseY = rect.top;
      sprite.setPointerCapture(e.pointerId);
    });

    sprite.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX, dy = e.clientY - startY;
      if (!moved && Math.hypot(dx, dy) > 8) moved = true;
      if (moved) place(baseX + dx, baseY + dy);
    });

    sprite.addEventListener("pointerup", () => {
      dragging = false;
      if (moved) { save(); return; }
      poke();
    });
    sprite.addEventListener("pointercancel", () => { dragging = false; });

    /* ---------- 事件 ---------- */
    D.getElementById("main")?.addEventListener("click", e => {
      if (e.target.closest("button[data-open-heritage-chat]")) assistant.open();
    });
    bar.addEventListener("click", (e) => {
      const name = e.target.closest("[data-act]")?.dataset.act;
      if (name === "chat") assistant.open();
      else if (name === "transform") transform();
      else if (name === "greet") greet();
      else if (name === "treat") treat();
      else if (name === "min") {
        state.min = true; save(); compact(); syncMotion();
        minBtn.focus({preventScroll: true});
      }
    });

    minBtn.addEventListener("click", () => {
      state.min = false; expandedHere = true; save(); compact(); syncMotion();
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
