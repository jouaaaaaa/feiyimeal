import { analytics } from "./analytics.js";
import { announceCardActivity, api, esc } from "./common.js";
import { loginLink } from "./account.js";
import { foodSprite, recipeDishSprite, toolSprite } from "./kitchen-sprites.js";
import { stationNames, usesHeat } from "./workshop-tools.js";
import { counterShelf, practiceTicket, techniquePuzzle, ticketPlate, ticketPrice, updateOrderStreak } from "./business-orders.js";

const actionCopy = {
  bake: { label: "烤制", cta: "入炉烤制", busy: "炉火烘烤中…", boost: "翻烤上色" },
  boil: { label: "煮制", cta: "下锅煮制", busy: "滚水煮制中…", boost: "搅动加火" },
  brush: { label: "刷匀", cta: "刷匀酱料", busy: "细刷入味中…", boost: "再刷一层" },
  cut: { label: "切配", cta: "切配备料", busy: "利落切配中…", boost: "快刀切好" },
  dry: { label: "摊晾", cta: "摊晾收水", busy: "摊晾舒展中…", boost: "抖散摊匀" },
  filter: { label: "滤出", cta: "细筛滤出", busy: "过滤提纯中…", boost: "轻摇滤净" },
  flip: { label: "翻炒", cta: "颠锅翻炒", busy: "猛火翻炒中…", boost: "颠锅翻炒" },
  fry: { label: "煎炸", cta: "热油煎炸", busy: "滋滋煎炸中…", boost: "翻面炸酥" },
  grind: { label: "研磨", cta: "细细研磨", busy: "石磨研磨中…", boost: "加快研磨" },
  knead: { label: "揉制", cta: "揉匀起劲", busy: "用力揉面中…", boost: "加力揉匀" },
  mix: { label: "拌匀", cta: "拌匀调味", busy: "翻拌入味中…", boost: "多拌几下" },
  pound: { label: "捶打", cta: "捶打起香", busy: "节奏捶打中…", boost: "再捶一下" },
  pour: { label: "淋入", cta: "淋入汤汁", busy: "淋汁入味中…", boost: "浇匀汤汁" },
  press: { label: "压制", cta: "压制定型", busy: "压模成形中…", boost: "压实定型" },
  pull: { label: "拉伸", cta: "拉伸成形", busy: "拉出筋道中…", boost: "拉得更匀" },
  put: { label: "装盘", cta: "装碗组合", busy: "摆盘组合中…", boost: "快速装好" },
  roll: { label: "擀开", cta: "擀开面皮", busy: "均匀擀开中…", boost: "再擀几下" },
  shake: { label: "抖散", cta: "抖散翻香", busy: "抖散散发香气…", boost: "轻抖散香" },
  simmer: { label: "熬煮", cta: "文火熬煮", busy: "慢火熬香中…", boost: "添火熬浓" },
  steam: { label: "蒸制", cta: "上笼蒸制", busy: "热气腾腾蒸制…", boost: "旺火催蒸" },
  wrap: { label: "包好", cta: "巧手包裹", busy: "细致包制中…", boost: "捏紧收口" },
};

const guestLines = [
  "老板，来一份现做的！",
  "听说这道手艺很地道，来一份！",
  "刚出锅的最香，麻烦做一份~",
  "好馋这口老味道，拜托啦！",
  "路过闻着太香了，给我来一碗！",
  "要地道做法哦，辛苦掌柜！",
];

const happyLines = [
  "香喷喷的，太地道了！",
  "火候刚刚好，下次还来！",
  "正是这个老味道，满分！",
  "手艺真稳，吃得太满足啦！",
];

const flameSvg = '<svg class="biz-ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.4 3.2c.4 2.7-1.7 4.4-2.8 6-.9 1.3-1.2 2.9-.7 4.4-1.2-.5-2-1.8-2.1-3.2-1.5 1.3-2.3 3.3-2.1 5.4.4 3.1 3.2 5.4 7.3 5.4 4.2 0 7.3-3 7.3-6.8 0-4.4-3-8.1-6.8-11.2z"/></svg>';
const craftSvg = '<svg class="biz-ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v3m0 12v3M3 12h3m12 0h3M6.3 6.3l2.1 2.1m7.2 7.2 2.1 2.1m0-11.4-2.1 2.1M8.4 15.6l-2.1 2.1"/></svg>';
const bellSvg = '<svg class="biz-ico" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 18h18M5 18a7 7 0 0 1 14 0M12 7V5m-2 0h4"/></svg>';

function metaOf(action) {
  return actionCopy[action] || { label: "制作", cta: "开始制作", busy: "精心制作中…", boost: "加快制作" };
}

function setGuestFace(el, index) {
  const k = ((index % 8) + 8) % 8;
  el.style.setProperty("--guest-x", (k % 4) * 100 / 3 + "%");
  el.style.setProperty("--guest-y", k < 4 ? "0%" : "100%");
}

export function mountBusinessKitchen(stage, dishId, recipe, { user, title } = {}) {
  title = title || recipe.label || "本店招牌";
  const events = new AbortController();
  const { signal } = events;
  const art = recipeDishSprite(dishId, title, recipe);
  const ticket = () => shift?.orders[shift.sold];
  const remaining = () => shift ? Math.max(0, Math.ceil((deadline - performance.now()) / 1000)) : 0;
  const live = () => Boolean(ticket() && (demo || remaining() > 0));
  const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches ||
    document.documentElement.dataset.backgroundMotion === "off";

  let shift, deadline = 0, shiftTotal = 90, busy = false, demo = false;
  let cooking = false, cooked = false, perfectCook = false, lastLive = false;
  let cookProgress = 0, cookLast = 0, cookFrame = 0;
  let missedTechnique = false;
  let streak = { current: 0, best: 0 };
  let popTimer = 0, guestBubble = "", lastPopup = "";
  const selected = new Set();

  stage.classList.add("biz-kitchen");
  stage.innerHTML = `<div class="biz-shell">
    <header class="biz-rail">
      <div class="biz-sign"><span>寻味食肆</span><em>${esc(title)}</em><strong data-biz-badge>待开张</strong></div>
      <div class="biz-meters" hidden>
        <div class="biz-clock-chip" data-biz-clock-wrap>
          <span data-biz-clock></span>
          <i class="biz-clock-bar" aria-hidden="true"><b data-biz-clock-fill></b></i>
        </div>
        <span class="biz-sales-chip" data-biz-sales></span>
        <span class="biz-streak" data-biz-streak hidden></span>
      </div>
      <button type="button" class="biz-rank" data-biz-rank>本周营业榜</button>
    </header>

    <section class="biz-service-deck" aria-label="出餐窗口与客单">
      <div class="biz-window-stage">
        <div class="biz-queue" aria-hidden="true">
          <span class="biz-waiter counter-guest-art" data-biz-waiter="1"></span>
          <span class="biz-waiter counter-guest-art" data-biz-waiter="2"></span>
        </div>
        <button type="button" class="biz-customer-slot" data-biz-window aria-label="客人出餐窗口">
          <span class="biz-speech" data-biz-speech hidden></span>
          <span class="biz-guest counter-guest-art" data-biz-guest aria-hidden="true"></span>
          <span class="biz-popup" data-biz-popup hidden></span>
          <span class="biz-window-sill">出餐窗口</span>
        </button>
      </div>
      <aside class="biz-ticket-clip" aria-label="当前客人小票">
        <span class="biz-clip-metal" aria-hidden="true"></span>
        <div class="biz-ticket-head">
          <small data-biz-number>今日招牌</small>
          <span class="biz-ticket-price-tag" data-biz-price></span>
        </div>
        <div class="biz-order" data-biz-order></div>
      </aside>
    </section>

    <section class="biz-counter-deck" aria-label="料理操作台">
      <ol class="biz-steps-bar" aria-label="制作步骤">
        <li data-biz-step="1"><i>1</i><span>选料入锅</span></li>
        <li data-biz-step="2"><i>2</i><span>按方烹饪</span></li>
        <li data-biz-step="3"><i>3</i><span>端给客人</span></li>
      </ol>
      <div class="biz-stations" data-biz-stations>
        <section class="biz-zone biz-pantry-zone" aria-label="第一步：选食材">
          <header class="biz-zone-head"><span>① 食材备料台</span><small data-biz-pantry-count></small></header>
          <div class="biz-shelf" data-biz-shelf></div>
        </section>
        <section class="biz-zone biz-cook-zone" aria-label="第二步：烹饪工位">
          <header class="biz-zone-head"><span data-biz-tool-name>② 料理工位</span><small data-biz-cook-hint></small></header>
          <div class="biz-cook-stage" data-biz-cook-stage>
            <button type="button" class="biz-pot-surface" data-biz-pot aria-label="料理用具">
              <span class="biz-burner" aria-hidden="true"></span>
              <span class="biz-tool-art" data-biz-tool-art></span>
              <span class="biz-pot-foods" data-biz-pot-foods></span>
              <span class="biz-steam" aria-hidden="true"><i></i><i></i><i></i></span>
            </button>
            <div class="biz-gauge" data-biz-gauge hidden>
              <div class="biz-gauge-track" aria-hidden="true">
                <span class="biz-gauge-sweet"></span>
                <span class="biz-gauge-fill" data-biz-gauge-fill></span>
              </div>
              <div class="biz-gauge-row">
                <small data-biz-gauge-label>火候渐起…</small>
                <button type="button" class="biz-boost-btn" data-biz-boost></button>
              </div>
            </div>
            <div class="biz-techniques" role="group" aria-label="选择制作方式" data-biz-techniques hidden></div>
          </div>
        </section>
        <section class="biz-zone biz-serve-zone" aria-label="第三步：装盘出餐">
          <header class="biz-zone-head"><span>③ 成品出餐台</span><small data-biz-serve-hint></small></header>
          <div class="biz-tray-area" data-biz-tray-area>
            <button type="button" class="biz-tray" data-biz-tray disabled>
              <span class="biz-tray-art" data-biz-tray-art></span>
              <span class="biz-tray-aroma" aria-hidden="true"><i></i><i></i></span>
              <span class="biz-tray-tag" data-biz-tray-tag>待出锅装盘</span>
            </button>
            <button type="button" class="button primary biz-serve-btn" data-biz-go hidden></button>
          </div>
        </section>
      </div>
      <div class="biz-lobby" data-biz-lobby hidden>
        <div class="biz-lobby-plate">${art}</div>
        <div class="biz-lobby-copy">
          <small data-biz-lobby-kicker>寻味食肆 · 快捷经营</small>
          <h3 data-biz-lobby-title>准备开张啦</h3>
          <p data-biz-lobby-desc></p>
          <div class="biz-lobby-flow" aria-hidden="true">
            <span><b>①</b> 点选小票食材</span>
            <span><b>②</b> 下锅烹饪出锅</span>
            <span><b>③</b> 端给客人收银</span>
          </div>
          <div class="biz-lobby-actions">
            <button type="button" class="button primary biz-start-btn" data-biz-start></button>
            ${user ? "" : `<a class="text-link" href="${esc(loginLink())}">登录正式营业（赚积分冲榜）</a>`}
          </div>
        </div>
      </div>
    </section>

    <div class="biz-status" role="status" aria-live="polite" data-biz-status></div>
    <dialog class="action-dialog biz-leaderboard" aria-labelledby="biz-board-title">
      <form method="dialog"><h3 id="biz-board-title">本周营业榜</h3><button class="button">关闭</button></form>
      <div data-biz-rows></div>
    </dialog>
  </div>`;

  const q = s => stage.querySelector(s);
  const badge = q("[data-biz-badge]"), meters = q(".biz-meters");
  const clock = q("[data-biz-clock]"), clockWrap = q("[data-biz-clock-wrap]"), clockFill = q("[data-biz-clock-fill]");
  const salesEl = q("[data-biz-sales]"), combo = q("[data-biz-streak]");
  const guest = q("[data-biz-guest]"), waiter1 = q('[data-biz-waiter="1"]'), waiter2 = q('[data-biz-waiter="2"]');
  const speech = q("[data-biz-speech]"), popup = q("[data-biz-popup]"), windowBtn = q("[data-biz-window]");
  const num = q("[data-biz-number]"), priceTag = q("[data-biz-price]"), orderHost = q("[data-biz-order]");
  const stationsEl = q("[data-biz-stations]"), lobbyEl = q("[data-biz-lobby]");
  const pantryCount = q("[data-biz-pantry-count]"), shelf = q("[data-biz-shelf]");
  const toolName = q("[data-biz-tool-name]"), cookHint = q("[data-biz-cook-hint]");
  const potBtn = q("[data-biz-pot]"), toolArt = q("[data-biz-tool-art]"), potFoods = q("[data-biz-pot-foods]");
  const gauge = q("[data-biz-gauge]"), gaugeFill = q("[data-biz-gauge-fill]"), gaugeLabel = q("[data-biz-gauge-label]"), boostBtn = q("[data-biz-boost]");
  const techniques = q("[data-biz-techniques]");
  const serveHint = q("[data-biz-serve-hint]"), trayBtn = q("[data-biz-tray]"), trayArt = q("[data-biz-tray-art]"), trayTag = q("[data-biz-tray-tag]");
  const serveBtn = q("[data-biz-go]"), startBtn = q("[data-biz-start]");
  const note = q("[data-biz-status]"), rank = q("dialog"), tab = q("[data-biz-rank]");
  const stepItems = [...stage.querySelectorAll("[data-biz-step]")];

  const say = message => { note.textContent = message; };

  function stopCookingLoop() {
    if (cookFrame) { cancelAnimationFrame(cookFrame); cookFrame = 0; }
  }

  function showPopup(text, bubble) {
    clearTimeout(popTimer);
    lastPopup = text;
    if (bubble) guestBubble = bubble;
    popup.textContent = text;
    popup.hidden = !text;
    popup.classList.remove("is-pop");
    void popup.offsetWidth;
    if (text) popup.classList.add("is-pop");
    if (guestBubble) { speech.textContent = guestBubble; speech.hidden = false; }
    popTimer = setTimeout(() => { popup.hidden = true; lastPopup = ""; }, 1600);
  }

  function flashWrong(el) {
    if (!el) return;
    el.classList.remove("is-wrong");
    void el.offsetWidth;
    el.classList.add("is-wrong");
    setTimeout(() => el.classList.remove("is-wrong"), 420);
  }

  function bouncePot() {
    potBtn.classList.remove("is-toss");
    void potBtn.offsetWidth;
    potBtn.classList.add("is-toss");
  }

  function updateClockUI() {
    if (!shift) return;
    const sec = remaining();
    clock.textContent = demo ? "试玩 · 不限时" : !live() ? "本轮结束" : `${sec} 秒`;
    const pct = demo ? 100 : Math.max(0, Math.min(100, (sec / Math.max(1, shiftTotal)) * 100));
    clockFill.style.width = `${pct}%`;
    clockWrap.classList.toggle("is-urgent", !demo && live() && sec <= 15);
  }

  function updateGaugeUI() {
    const o = ticket();
    if (!o || !cooking) return;
    const pct = Math.min(100, Math.round(cookProgress * 100));
    gaugeFill.style.width = `${pct}%`;
    const inSweet = cookProgress >= 0.66;
    gauge.classList.toggle("is-sweet", inSweet);
    const meta = metaOf(o.action);
    gaugeLabel.textContent = inSweet ? "火候绝佳！点按钮趁热起锅" : meta.busy;
    boostBtn.textContent = inSweet ? "✨ 趁热起锅" : meta.boost;
  }

  function finishCooking(earlyPerfect = false) {
    stopCookingLoop();
    const o = ticket();
    if (!o || !live()) return;
    cooking = false;
    cooked = true;
    perfectCook = earlyPerfect;
    cookProgress = 1;
    const price = ticketPrice(o, selected);
    say(earlyPerfect
      ? (demo ? "完美火候！成品已装盘，点击「端给客人」出餐！" : `完美火候！成品已装盘，预计营业额 ${price}，点击「端给客人」出餐！`)
      : (demo ? "做好装盘啦！点击「端给客人」交给顾客。" : `做好装盘啦！预计营业额 ${price}，端给客人即可收银。`));
    paint();
    serveBtn.focus({ preventScroll: true });
  }

  function startCooking() {
    const o = ticket();
    if (!o || cooking || cooked || !live()) return;
    cooking = true;
    cooked = false;
    perfectCook = false;
    cookProgress = 0;
    cookLast = performance.now();
    const duration = reducedMotion() ? 450 : 1850;
    say(`${metaOf(o.action).busy} 可以连点灶台加速，亮金区直接起锅！`);
    paint();
    boostBtn.focus({ preventScroll: true });

    function tick(now) {
      if (!cooking || signal.aborted || !live()) { stopCookingLoop(); return; }
      const dt = Math.min(100, Math.max(0, now - cookLast));
      cookLast = now;
      cookProgress = Math.min(1, cookProgress + dt / duration);
      updateGaugeUI();
      if (cookProgress >= 1) {
        finishCooking(false);
        return;
      }
      cookFrame = requestAnimationFrame(tick);
    }
    cookFrame = requestAnimationFrame(tick);
  }

  function paintPotContents(o) {
    const chosen = [...selected];
    potFoods.innerHTML = chosen.length
      ? chosen.map((name, i) => `<span class="biz-pot-item" style="--i:${i}" title="${esc(name)}">${foodSprite(name)}</span>`).join("")
      : `<span class="biz-pot-empty">点左侧食材放入${esc(stationNames[o.tool] || "用具")}</span>`;
  }

  function paintTicketChecklist(o, puzzle) {
    const meta = metaOf(o.action);
    const tool = stationNames[o.tool] || "料理台";
    orderHost.innerHTML = `<ul class="biz-checklist">${o.ingredients.map(name => {
      const done = selected.has(name);
      return `<li class="${done ? "is-done" : ""}">${foodSprite(name)}<span>${esc(name)}</span><i aria-hidden="true">${done ? "✓" : ""}</i></li>`;
    }).join("")}</ul>
    <div class="biz-ticket-foot">
      <span class="biz-ticket-tool">${toolSprite(o.tool)}<span>${esc(tool)}</span></span>
      <span class="biz-ticket-clue">${esc(puzzle.clue || meta.cta)}</span>
    </div>`;
  }

  function paintSteps(phase) {
    const activeStep = phase === "ready" ? 3 : phase === "cooking" ? 2 : (selected.size > 0 ? 2 : 1);
    stepItems.forEach((el, idx) => {
      const n = idx + 1;
      el.classList.toggle("is-active", n === activeStep && (phase === "prep" || phase === "cooking" || phase === "ready"));
      el.classList.toggle("is-done", (n === 1 && (selected.size > 0 || cooking || cooked)) || (n === 2 && cooked));
    });
  }

  function paint() {
    const o = ticket(), active = live(), sold = shift?.sold || 0;
    lastLive = active;
    const phase = !active ? (shift ? "closed" : "idle") : cooked ? "ready" : cooking ? "cooking" : "prep";
    stage.dataset.state = phase;
    stage.dataset.heat = o && usesHeat(o) ? "hot" : "craft";

    badge.textContent = demo ? "试营业" : active ? "营业中" : shift ? "已打烊" : "待开张";
    meters.hidden = !shift;
    updateClockUI();
    salesEl.textContent = demo ? "游客试玩" : `已售 ${sold}/${shift?.orders?.length || 6} · 营业额 ${shift?.revenue || 0}`;
    combo.hidden = demo || !shift || !streak.current;
    combo.textContent = `好评连单 ×${streak.current}`;

    setGuestFace(guest, sold);
    setGuestFace(waiter1, sold + 1);
    setGuestFace(waiter2, sold + 2);
    waiter1.hidden = !active || sold + 1 >= shift.orders.length;
    waiter2.hidden = !active || sold + 2 >= shift.orders.length;

    stationsEl.hidden = !active;
    lobbyEl.hidden = active;
    windowBtn.disabled = !active || !cooked || busy;

    if (!active) {
      stopCookingLoop();
      paintSteps(phase);
      speech.hidden = true;
      num.textContent = shift ? "本轮结算小票" : "今日招牌菜";
      priceTag.textContent = user ? "90 秒 · 6 单" : "免登录试玩";
      orderHost.innerHTML = `<div class="biz-ticket-summary">
        <strong>${esc(title)}</strong>
        <p>${shift ? (demo ? "本单试玩完成！登录后可赚积分、冲本周营业榜。" : `已售 ${sold} 份 · 营业额 ${shift.revenue} · 最高连单 ×${streak.best}`) : "照小票选料、按做法烹饪，成品装盘即售卖。"}</p>
      </div>`;
      q("[data-biz-lobby-kicker]").textContent = shift ? (demo ? "试营业小票" : "打烊结算") : "寻味食肆 · 经营工坊";
      q("[data-biz-lobby-title]").textContent = shift ? (demo ? "第一单顺利出餐！" : `本轮收工 · 营业额 ${shift.revenue}`) : `欢迎光临「${title}」小馆`;
      q("[data-biz-lobby-desc]").textContent = shift
        ? (demo ? "手感很顺吧？登录账号就能开启 90 秒 6 单正式营业，营业额可兑寻味积分。" : `共服务 ${sold} 位客人，最高好评连单 ×${streak.best}。`)
        : (user ? "每轮 90 秒、最多接待 6 位客人。食材放齐、一次选对做法，就能连拿好评！" : "先来试做 1 单熟悉灶台，不限时，做完立即可看成品出餐！");
      startBtn.textContent = user ? (shift ? "再开一轮营业" : "开门营业") : (shift ? "再试一单" : "试玩一单");
      startBtn.disabled = busy;
      return;
    }

    const meta = metaOf(o.action);
    const tool = stationNames[o.tool] || "料理台";
    const puzzle = techniquePuzzle(o, recipe, sold);
    const allPicked = selected.size >= o.ingredients.length;

    paintSteps(phase);
    num.textContent = `${demo ? "试玩单" : "客单"} #${sold + 1} / ${shift.orders.length}`;
    priceTag.textContent = demo ? "试玩练习" : `满额 ${o.price} 分`;
    paintTicketChecklist(o, puzzle);

    if (!lastPopup) {
      speech.textContent = cooked
        ? "哇，闻着真香，快端上来吧！"
        : cooking ? "好期待这口现做的美味…" : guestLines[sold % guestLines.length];
      speech.hidden = false;
    }

    // Left Zone: Pantry
    pantryCount.textContent = `${selected.size} / ${o.ingredients.length} 样`;
    const options = counterShelf(o, recipe, sold);
    shelf.innerHTML = options.map((name, i) => {
      const picked = selected.has(name);
      return `<button class="biz-food" type="button" data-biz-pick="${i}" aria-pressed="${picked}" ${cooking || cooked || busy ? "disabled" : ""}>
        ${foodSprite(name)}<span>${esc(name)}</span>
      </button>`;
    }).join("");

    // Center Zone: Cooking Station
    toolName.textContent = `② ${tool}`;
    cookHint.textContent = cooked ? `${meta.label}完成` : cooking ? (usesHeat(o) ? "开火制作中" : "手工制作中") : (allPicked ? "材料已齐，选做法！" : "先点左侧食材入锅");
    toolArt.innerHTML = toolSprite(o.tool);
    paintPotContents(o);
    potBtn.disabled = !cooking;

    techniques.hidden = cooking || cooked;
    gauge.hidden = !cooking;
    if (!cooking && !cooked) {
      techniques.innerHTML = puzzle.choices.map(action => {
        const m = metaOf(action);
        const icon = usesHeat({ action, tool: o.tool }) ? flameSvg : craftSvg;
        return `<button class="button biz-technique" type="button" data-biz-technique="${esc(action)}"
          ${busy || !selected.size ? "disabled" : ""}>${icon}<span>${esc(m.cta)}</span></button>`;
      }).join("");
    } else if (cooking) {
      updateGaugeUI();
    }

    // Right Zone: Serving Tray
    serveHint.textContent = cooked ? (perfectCook ? "✨ 完美火候" : "成品已装盘") : "等待出锅";
    trayBtn.disabled = !cooked || busy;
    trayBtn.classList.toggle("is-ready", cooked);
    trayArt.innerHTML = cooked ? art : `<span class="biz-tray-empty">${toolSprite("plate")}</span>`;
    trayTag.textContent = cooked ? (busy ? "正在端给客人…" : `${title} · 趁热出餐`) : "做好自动装盘";
    serveBtn.hidden = !cooked;
    serveBtn.disabled = busy;
    serveBtn.innerHTML = `${bellSvg}<span>${busy ? "正在收银…" : `端给客人${demo ? "" : ` (+${ticketPrice(o, selected)})`}`}</span>`;
  }

  function resetOrder() {
    stopCookingLoop();
    selected.clear();
    cooking = false;
    cooked = false;
    perfectCook = false;
    cookProgress = 0;
    missedTechnique = false;
  }

  async function start() {
    if (busy || live()) return;
    busy = true;
    startBtn.disabled = true;
    try {
      if (user) {
        const fresh = await api("/api/kitchen/start", { dish: dishId });
        if (signal.aborted) return;
        shift = fresh;
        shiftTotal = Math.max(1, fresh.remaining || 90);
        deadline = performance.now() + fresh.remaining * 1000;
      } else {
        const order = practiceTicket(recipe);
        if (!order) throw Error("这道菜暂无可试做的客单。");
        demo = true;
        shift = { sold: 0, revenue: 0, orders: [order] };
      }
      analytics.action("shop_start", user);
      resetOrder();
      streak = { current: 0, best: 0 };
      guestBubble = "";
      say("第一位客人来啦！点左侧食材入锅，再点中间做法按钮即可开做。");
    } catch (error) {
      if (!signal.aborted) say(error.message);
    } finally {
      busy = false;
      if (!signal.aborted) {
        paint();
        if (live()) shelf.querySelector("button")?.focus({ preventScroll: true });
      }
    }
  }

  async function sell() {
    if (busy || !live() || !cooked) return;
    const order = ticket(), plate = ticketPlate(order, selected, cooked);
    if (!plate.length) return;
    busy = true;
    trayBtn.classList.add("is-serving");
    serveBtn.disabled = true;
    try {
      if (demo) {
        shift.sold = 1;
        showPopup("完成试玩！", happyLines[0]);
        say("客人吃得很开心！登录后可以正式开店赚积分。");
      } else {
        const result = await api("/api/kitchen/sell", { shift: shift.id, ticket: shift.sold, plate });
        announceCardActivity(user.id);
        if (signal.aborted) return;
        shift = result.shift;
        deadline = Math.min(deadline, performance.now() + shift.remaining * 1000);
        const fullPrice = result.price >= order.price;
        streak = updateOrderStreak(streak, { fullPrice, firstTry: !missedTechnique });
        const praise = happyLines[shift.sold % happyLines.length];
        showPopup(`${fullPrice ? "完美 +" : "成交 +"}${result.price}${streak.current > 1 ? ` · 连单×${streak.current}` : ""}`, fullPrice ? praise : "味道不错，下次料放齐更香哦！");
        say(`${fullPrice ? "满额成交" : "折价成交"} ${result.price} · ${result.credited ? `积分 +${result.credited}` : "今日可兑积分已达上限"}。${live() ? "下一位客人到窗前啦！" : "本轮营业圆满收工！"}`);
      }
      resetOrder();
    } catch (error) {
      if (!signal.aborted) say(error.message);
    } finally {
      busy = false;
      trayBtn.classList.remove("is-serving");
      if (!signal.aborted) {
        paint();
        (shelf.querySelector("button") || startBtn).focus({ preventScroll: true });
      }
    }
  }

  async function board() {
    if (!rank.open) rank.showModal();
    const output = q("[data-biz-rows]");
    output.textContent = "正在加载…";
    try {
      const { rows } = await api("/api/kitchen/leaderboard");
      if (signal.aborted) return;
      output.innerHTML = "<p>按本周单轮最高营业额排名。</p>" + (rows.length
        ? `<ol>${rows.map(row => `<li><strong>${esc(row.name)}</strong> · ${row.sold} 份 · 营业额 ${row.revenue}</li>`).join("")}</ol>`
        : "<p>本周暂无记录。</p>");
    } catch (e) {
      if (!signal.aborted) output.textContent = e.message;
    }
  }

  function boostCooking() {
    if (!cooking || !live()) return;
    if (cookProgress >= 0.66) {
      finishCooking(true);
      return;
    }
    cookProgress = Math.min(0.95, cookProgress + 0.24);
    bouncePot();
    updateGaugeUI();
    if (cookProgress >= 0.66) {
      say("火候正旺！现在点击「✨ 趁热起锅」就能完美出锅！");
    }
  }

  tab.addEventListener("click", board, { signal });
  startBtn.addEventListener("click", () => {
    if (busy) return;
    if (!live()) start();
  }, { signal });
  serveBtn.addEventListener("click", sell, { signal });
  trayBtn.addEventListener("click", sell, { signal });
  windowBtn.addEventListener("click", sell, { signal });
  potBtn.addEventListener("click", boostCooking, { signal });
  boostBtn.addEventListener("click", boostCooking, { signal });

  stage.addEventListener("click", event => {
    const pick = event.target.closest("[data-biz-pick]");
    if (busy || !pick || cooking || cooked || !live()) return;
    const order = ticket(), name = counterShelf(order, recipe, shift.sold)[Number(pick.dataset.bizPick)];
    if (!name) return;
    if (!order.ingredients.includes(name)) {
      flashWrong(pick);
      say(`小票上没有「${name}」，照上方小票选食材哦。`);
      return;
    }
    if (selected.has(name)) selected.delete(name);
    else selected.add(name);
    bouncePot();
    paint();
    say(selected.size === order.ingredients.length
      ? "材料放齐啦！点击中间的制作按钮开始烹饪！"
      : selected.size ? `已放入 ${selected.size} / ${order.ingredients.length} 样食材，放齐拿满额。` : "照上方小票点选食材入锅。");
  }, { signal });

  techniques.addEventListener("click", event => {
    const choice = event.target.closest("[data-biz-technique]");
    if (!choice || busy || cooking || cooked || !live() || !selected.size) return;
    if (choice.dataset.bizTechnique !== ticket().action) {
      missedTechnique = true;
      flashWrong(choice);
      say("换一种做法试试！看看小票底部的手艺提示，食材还在锅里。");
      return;
    }
    startCooking();
  }, { signal });

  const timer = setInterval(() => {
    if (!lastLive || demo) return;
    if (!live()) {
      stopCookingLoop();
      paint();
      if (!busy) say("打烊啦！已售订单已结算，可以再开一轮。");
    } else {
      updateClockUI();
    }
  }, 250);

  paint();
  say("点击「试玩一单」或「开门营业」，体验一选料、二烹饪、三出餐的古风食肆！");
  return () => {
    events.abort();
    clearInterval(timer);
    clearTimeout(popTimer);
    stopCookingLoop();
    if (rank.open) rank.close();
    stage.classList.remove("biz-kitchen");
    delete stage.dataset.state;
    delete stage.dataset.heat;
  };
}
