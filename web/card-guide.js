const stepCount = 5;
const destinations = [
  ["draw", "抽卡", "先开三张卡，凑齐第一套出战卡组。"],
  ["battle", "PK 对战", "打开对战页去装配三张卡。"],
  ["battle", "PK 对战", "打开对战页，用你的卡组匹配一场。"],
  ["market", "卡牌回收", "进入卡牌回收，出售一张卡换取积分。"],
  ["rank", "排行榜", "进入排行榜查看本周 PK 战绩。"],
];

export function cardGuidePrompt({ guide, tab, dialog, root, panel, syncing, drawn, deckReady, packBusy, battleBusy }) {
  if (!guide || guide.step >= stepCount) return null;
  const { step } = guide;
  function prompt(title, description, target, index = step) {
    return { title, description, target, index };
  }
  if (dialog.open) {
    const reveal = dialog.querySelector("[data-reveal]");
    if (reveal) return reveal.disabled
      ? prompt("正在开包", "等卡面翻开，就能看到抽到了哪张卡。", null, 0)
      : prompt("撕开卡包", "点高亮按钮翻开卡牌。", reveal, 0);
    const title = dialog.querySelector("h2").textContent;
    const battle = title === "PK 结果";
    const result = title === "开包结果";
    return prompt(battle ? "查看对战结果" : result ? "收下这张卡" : "返回卡牌页面",
      battle ? "看完比分后，点右上角关闭，接下来去回收卡牌。" :
        result && drawn >= 3 ? "三张卡已经集齐。关闭窗口，接下来装配卡组。" :
          result ? "看完卡面后，点右上角关闭，继续收集卡牌。" : "关闭窗口后可以接着操作。",
      dialog.querySelector('button[aria-label="关闭"]:enabled'), battle ? 2 : result ? 0 : step);
  }
  if (syncing) return prompt("正在切换", "下一步准备好后会继续高亮。");
  const retryTab = panel.querySelector("[data-tab-retry]");
  if (retryTab) return prompt("重试加载", "加载恢复后可以继续操作。", retryTab);
  const needsCards = (step === 1 || step === 2) && drawn < 3;
  const [destination, label, instruction] = destinations[needsCards ? 0 : step];
  const nav = where => root.querySelector('.taste-tabs [data-taste-tab="' + where + '"]');
  if (tab !== destination) return prompt("打开「" + label + "」", instruction, nav(destination));

  if (step === 0 || needsCards) {
    if (packBusy) return prompt("正在准备卡包", "稍候就能撕开卡包。");
    const draw = panel.querySelector('[data-open-pack="1"]:not([data-pack-kind]):enabled');
    if (draw) return prompt("点击「单抽」", "已收集 " + drawn + " / 3 张不同的卡。用普通卡包继续抽卡。", draw);
    const daily = panel.querySelector("[data-claim-card-daily]:enabled");
    return daily ? prompt("先签到补充积分", "领取每日积分后，就可以继续开启普通卡包。", daily) :
      prompt("需要补充抽卡次数或积分", "可以稍后继续。通过评价、分享或签到补充机会后，再来抽卡。");
  }
  if (step === 1 || step === 2) {
    if (battleBusy) return prompt("正在匹配对手", "匹配结束后会显示比分。");
    const best = panel.querySelector("[data-best-deck]");
    if (!deckReady && best) return prompt("一键装配卡组", "把三张战力最高的卡放进出战卡位。", best);
    if (!deckReady) return prompt("先集齐三张卡", "再抽几张卡，凑齐一套出战卡组。", nav("draw"));
    return step === 1
      ? prompt("确认出战卡组", "确认后进入对战步骤。", panel.querySelector('[data-guide-action="deck"]:enabled'))
      : prompt("点击「开始匹配」", "用这三张卡的总战力挑战对手。", panel.querySelector("[data-start-battle]:enabled"));
  }
  if (step === 3) {
    const sale = panel.querySelector("[data-inventory-sell]:enabled");
    if (sale) return prompt("出售一张卡", "点高亮的出售按钮，积分会立即到账。", sale);
    return prompt("等待可出售的卡牌", "出售完成后会进入下一步。若所有卡都在守擂，可稍后继续。");
  }
  if (step === 4) {
    const retry = panel.querySelector("[data-rank-retry]");
    if (retry) return prompt("重新加载排行榜", "榜单加载失败，点重试可以继续。", retry);
    const collection = panel.querySelector("[data-rank-view=collection]");
    if (!panel.querySelector("[data-rank-loaded]")) return prompt("正在加载排行榜", "稍后可以查看本周战绩和收藏排名。");
    return collection?.getAttribute("aria-pressed") === "true"
      ? prompt("指引完成", "抽卡、装配、PK 和出售都完成了。", panel.querySelector('[data-guide-action="finish"]:enabled'))
      : prompt("切换到「收藏排行」", "眼前是本周 PK 战绩。点这里查看收藏排名。", collection);
  }
  return null;
}

export function mountCardGuide(root, dialog, read, onAction) {
  const events = new AbortController();
  const { signal } = events;
  const layer = document.createElement("div");
  layer.className = "taste-tour";
  layer.hidden = true;
  const popover = typeof layer.showPopover === "function";
  if (popover) layer.setAttribute("popover", "manual");
  layer.innerHTML = `<div class="taste-tour-mask top" aria-hidden="true"></div>
    <div class="taste-tour-mask left" aria-hidden="true"></div>
    <div class="taste-tour-mask right" aria-hidden="true"></div>
    <div class="taste-tour-mask bottom" aria-hidden="true"></div>
    <div class="taste-tour-ring" aria-hidden="true"></div>
    <section class="taste-tour-card" role="region" aria-labelledby="taste-tour-title">
      <span class="dragon-float" data-dragon="foil" aria-hidden="true"></span>
      <p class="taste-tour-progress"></p>
      <h2 id="taste-tour-title" aria-live="polite"></h2>
      <p class="taste-tour-description"></p>
      <div class="taste-tour-actions">
        <button class="text-link" type="button" data-tour-action="pause">稍后继续</button>
        <button class="text-link" type="button" data-tour-action="skip">跳过指引</button>
      </div>
    </section>`;
  const card = layer.querySelector(".taste-tour-card");
  const heading = card.querySelector("h2");
  const progress = layer.querySelector(".taste-tour-progress");
  const description = layer.querySelector(".taste-tour-description");
  const controls = [...card.querySelectorAll("button")];
  const viewport = window.visualViewport;
  let target;
  let frame;
  let active = false;
  let lastPrompt = "";
  let descriptionAdded = false;

  function releaseTarget() {
    if (target && descriptionAdded) {
      const ids = (target.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(id => id && id !== heading.id);
      if (ids.length) target.setAttribute("aria-describedby", ids.join(" "));
      else target.removeAttribute("aria-describedby");
    }
    target = undefined;
    descriptionAdded = false;
  }

  function position() {
    frame = undefined;
    if (!active) return;
    const vx = viewport?.offsetLeft ?? 0;
    const vy = viewport?.offsetTop ?? 0;
    const width = viewport?.width ?? window.innerWidth;
    const height = viewport?.height ?? window.innerHeight;
    const right = vx + width;
    const bottom = vy + height;
    const rect = target?.getBoundingClientRect();
    const gap = 11;
    const padding = 6;
    const hit = rect && rect.width && rect.height && rect.bottom > vy && rect.top < bottom && rect.right > vx && rect.left < right;
    const left = hit ? Math.max(vx, rect.left - padding) : 0;
    const top = hit ? Math.max(vy, rect.top - padding) : window.innerHeight;
    const endX = hit ? Math.min(right, rect.right + padding) : 0;
    const endY = hit ? Math.min(bottom, rect.bottom + padding) : window.innerHeight;
    for (const [property, value] of Object.entries({ x: left, y: top, w: endX - left, h: endY - top })) {
      layer.style.setProperty("--tour-" + property, value + "px");
    }
    layer.classList.toggle("taste-tour-has-target", Boolean(hit));
    card.style.width = Math.min(340, width - gap * 2) + "px";
    card.style.maxHeight = Math.max(1, height - gap * 2) + "px";
    const maxX = right - card.offsetWidth - gap;
    const centerX = hit ? (left + endX - card.offsetWidth) / 2 : (vx + right - card.offsetWidth) / 2;
    card.style.left = Math.max(vx + gap, Math.min(centerX, maxX)) + "px";
    if (!hit) {
      card.style.top = Math.max(vy + gap, (vy + bottom - card.offsetHeight) / 2) + "px";
      return;
    }
    const above = Math.max(0, top - vy - gap * 2);
    const below = Math.max(0, bottom - endY - gap * 2);
    const placeBelow = below >= card.offsetHeight || (above < card.offsetHeight && below >= above);
    card.style.maxHeight = Math.max(1, placeBelow ? below : above) + "px";
    card.style.top = (placeBelow ? endY + gap : top - card.offsetHeight - gap) + "px";
  }

  function schedulePosition() {
    if (active && frame === undefined) frame = requestAnimationFrame(position);
  }

  function hide() {
    active = false;
    if (popover && layer.matches(":popover-open")) layer.hidePopover();
    layer.hidden = true;
    releaseTarget();
    lastPrompt = "";
  }

  function refresh() {
    const next = read();
    if (!next || !root.isConnected) {
      hide();
      return false;
    }
    const anchor = next.target?.isConnected && !next.target.disabled ? next.target : undefined;
    const key = [next.index, next.title, next.description].join("|");
    const changed = anchor !== target || key !== lastPrompt;
    if (anchor !== target) {
      releaseTarget();
      target = anchor;
      if (target) {
        const ids = (target.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
        descriptionAdded = !ids.includes(heading.id);
        if (descriptionAdded) target.setAttribute("aria-describedby", [...ids, heading.id].join(" "));
      }
    }
    const parent = dialog.open ? dialog : root;
    if (layer.parentElement !== parent) parent.append(layer);
    layer.hidden = false;
    if (popover && !layer.matches(":popover-open")) layer.showPopover();
    active = true;
    if (changed) {
      lastPrompt = key;
      progress.textContent = "新手指引 " + (next.index + 1) + " / " + stepCount;
      heading.textContent = next.title;
      description.textContent = next.description;
      if (target) {
        const rect = target.getBoundingClientRect();
        const height = viewport?.height ?? innerHeight;
        if (rect.top < 76 || rect.bottom > height - 50) target.scrollIntoView({ block: "center", behavior: "instant" });
      }
      position();
      (target ?? controls[0]).focus({ preventScroll: true });
      setTimeout(schedulePosition, 260);
    }
    return true;
  }

  layer.addEventListener("click", event => {
    const action = event.target.closest("[data-tour-action]")?.dataset.tourAction;
    if (action) onAction(action);
  }, { signal });
  layer.addEventListener("wheel", event => {
    if (event.target.classList.contains("taste-tour-mask")) event.preventDefault();
  }, { passive: false, signal });
  document.addEventListener("keydown", event => {
    if (!active) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onAction("pause");
    } else if (event.key === "Tab") {
      const tabs = target && !target.disabled && target.isConnected ? [target, ...controls] : controls;
      const current = tabs.indexOf(document.activeElement);
      const index = current < 0 ? (event.shiftKey ? tabs.length - 1 : 0)
        : (current + (event.shiftKey ? -1 : 1) + tabs.length) % tabs.length;
      event.preventDefault();
      tabs[index].focus({ preventScroll: true });
    }
  }, { signal, capture: true });
  document.addEventListener("focusin", event => {
    if (!active || layer.contains(event.target) || event.target === target) return;
    const next = target?.isConnected && !target.disabled && (!dialog.open || dialog.contains(target)) ? target : controls[0];
    next.focus({ preventScroll: true });
  }, { signal, capture: true });
  const observer = new MutationObserver(records => {
    if (records.some(record => !layer.contains(record.target))) refresh();
  });
  observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled", "open", "aria-pressed", "data-rank-loaded"] });
  window.addEventListener("scroll", schedulePosition, { signal, capture: true, passive: true });
  window.addEventListener("resize", schedulePosition, { signal, passive: true });
  viewport?.addEventListener("resize", schedulePosition, { signal, passive: true });
  viewport?.addEventListener("scroll", schedulePosition, { signal, passive: true });

  return {
    refresh,
    dispose() {
      hide();
      observer.disconnect();
      events.abort();
      cancelAnimationFrame(frame);
      layer.remove();
    },
  };
}
