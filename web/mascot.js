/* ==========================================================================
   寻味非遗 · 吉祥物「小龙女」交互模块（新增文件，不改动站点原有代码）
   - 双形态：软萌小龙女 <-> 云游仙子（变身闪光 + 交叉淡化）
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
    idle: [
      "趣味非遗里能玩烹饪工坊哦~",
      "风味卡牌：选三张，来对战！",
      "收藏喜欢的档案，到我的主页看~",
      "非遗美食，是时间留下的味道。",
    ],
  };

  const STORE_KEY = "xw-mascot";
  const MORPH_MS = 640;

  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const reducedMotion = W.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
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

  function start() {
    /* ---------- 状态 ---------- */
    let state = { form: "chibi", min: W.matchMedia?.("(max-width: 720px)")?.matches ?? false, pos: null };
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
      if (saved.form === "fairy" || saved.form === "chibi") state.form = saved.form;
      if (typeof saved.min === "boolean") state.min = saved.min;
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
      if (key !== state.form) wrap.hidden = true;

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
    if (state.min) root.classList.add("is-min");
    root.setAttribute("role", "region");
    root.setAttribute("aria-label", "寻味非遗吉祥物小龙女");

    const stage = el("div", "xw-stage", root);
    const sprite = el("button", "xw-sprite", stage);
    sprite.type = "button";
    sprite.setAttribute("aria-label", "戳一戳小龙女");

    const forms = el("div", "xw-forms", sprite);
    const floatBox = el("div", "xw-float", forms);
    const formEls = { chibi: buildForm("chibi"), fairy: buildForm("fairy") };
    floatBox.append(formEls.chibi, formEls.fairy);

    el("div", "xw-flash", floatBox).setAttribute("aria-hidden", "true");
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
    mkBtn("transform", "变身", "在两种形态间切换");
    mkBtn("greet", "打招呼", "挥手问好");
    mkBtn("treat", "请吃点心", "捧出蒸笼点心");
    mkBtn("min", "收起", "收起吉祥物");

    const minBtn = el("button", "xw-min", root);
    minBtn.type = "button";
    minBtn.setAttribute("aria-label", "展开吉祥物");
    minBtn.title = "点我展开~";
    const minImg = el("img", "", minBtn);
    minImg.src = FORMS.chibi.src;
    minImg.alt = "";

    D.body.appendChild(root);

    /* ---------- 逻辑 ---------- */
    let busy = false;
    let bubbleTimer = 0;
    let blinkTimer = 0;
    let idleTimer = 0;

    function say(text, ms = 2800) {
      bubble.textContent = text;
      bubble.classList.add("is-show");
      clearTimeout(bubbleTimer);
      bubbleTimer = setTimeout(() => bubble.classList.remove("is-show"), ms);
    }

    function act(cls, dur) {
      if (busy) return;
      busy = true;
      sprite.classList.add(cls);
      setTimeout(() => {
        sprite.classList.remove(cls);
        busy = false;
      }, dur);
    }

    function blink() {
      sprite.classList.add("is-blink");
      setTimeout(() => sprite.classList.remove("is-blink"), 170);
    }

    function scheduleBlink() {
      clearTimeout(blinkTimer);
      if (reducedMotion || D.hidden) return;
      blinkTimer = setTimeout(() => {
        blink();
        if (Math.random() < 0.22) setTimeout(blink, 300); // 偶尔连眨两下
        scheduleBlink();
      }, 2400 + Math.random() * 4200);
    }

    function sparkles(count = 9) {
      if (reducedMotion) return;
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

    function transform() {
      if (busy) return;
      busy = true;
      const oldKey = state.form;
      const newKey = oldKey === "chibi" ? "fairy" : "chibi";
      const oldEl = formEls[oldKey];
      const newEl = formEls[newKey];

      sprite.classList.add("is-morphing");
      oldEl.classList.add("is-out");
      newEl.hidden = false;
      newEl.classList.add("is-in");

      setTimeout(() => {
        oldEl.hidden = true;
        sprite.classList.remove("is-morphing");
        oldEl.classList.remove("is-out");
        newEl.classList.remove("is-in");
        busy = false;
      }, MORPH_MS);

      state.form = newKey;
      save();
      sparkles(13);
      say(pick(newKey === "fairy" ? LINES.morphFairy : LINES.morphChibi));
    }

    function greet() {
      act("is-waving", 1750);
      say(pick(LINES.greet));
      sparkles(5);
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

    function scheduleIdle() {
      clearTimeout(idleTimer);
      if (reducedMotion) return;
      idleTimer = setTimeout(() => {
        if (!D.hidden && !busy) {
          const roll = Math.random();
          if (roll < 0.4) blink();
          else if (roll < 0.7) greet();
          else say(pick(LINES.idle));
        }
        scheduleIdle();
      }, 9000 + Math.random() * 9000);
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
    bar.addEventListener("click", (e) => {
      const name = e.target.closest("[data-act]")?.dataset.act;
      if (name === "transform") transform();
      else if (name === "greet") greet();
      else if (name === "treat") treat();
      else if (name === "min") {
        state.min = true;
        save();
        root.classList.add("is-min");
        minBtn.focus({ preventScroll: true });
      }
    });

    minBtn.addEventListener("click", () => {
      state.min = false; save();
      root.classList.remove("is-min");
      sprite.focus({ preventScroll: true });
      greet();
    });

    sprite.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); poke(); }
    });

    D.addEventListener("visibilitychange", () => {
      if (D.hidden) { clearTimeout(blinkTimer); clearTimeout(idleTimer); }
      else { scheduleBlink(); scheduleIdle(); }
    });

    W.addEventListener("resize", () => { if (state.pos) place(state.pos.x, state.pos.y); });

    /* ---------- 立绘加载失败则安静退出 ---------- */
    for (const img of root.querySelectorAll(".xw-img, .xw-min img")) {
      img.addEventListener("error", () => {
        console.warn("[mascot] 立绘加载失败：", img.src);
        root.remove();
      }, { once: true });
    }

    /* ---------- 调试钩子 ---------- */
    if (hash.includes("xw-dark")) D.documentElement.dataset.theme = "dark";
    if (hash.includes("xw-blink")) setTimeout(blink, 60);
    if (hash.includes("xw-wave")) setTimeout(greet, 60);
    if (hash.includes("xw-treat")) setTimeout(treat, 60);
    if (hash.includes("xw-hop")) setTimeout(hop, 60);
    if (hash.includes("xw-say")) setTimeout(() => say("欢迎来到寻味非遗~", 60000), 60);
    if (hash.includes("xw-morph")) setTimeout(transform, 60);

    /* ---------- 启动 ---------- */
    scheduleBlink();
    scheduleIdle();
    if (!reducedMotion && !hash.includes("xw-still")) {
      setTimeout(() => say("我是寻味非遗的小龙女，戳戳我试试~", 3600), 900);
    }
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
