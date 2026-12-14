import { analytics } from "./analytics.js";
import { announceCardActivity, api, esc, forget, store, stored } from "./common.js";
import { loginLink } from "./account.js";
import { icon } from "./icons.js";
import { foodSprite, recipeDishSprite, toolSprite } from "./kitchen-sprites.js";
import { stepProduct } from "./kitchen-art.js";
import { usesHeat } from "./workshop-tools.js";
import { advance, customers, isDone, nextOrder, openDay, operate, panPhase } from "./shop-day.js";

const dayNames = ["初开张", "熟客来", "赶早集", "满堂客", "灯市夜"];
const paths = {
  sound: '<path d="M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8M19 5q7 7 0 14"/>',
  mute: '<path d="M3 9h4l5-5v16l-5-5H3zM16 9l6 6m0-6-6 6"/>',
  pot: '<path d="M3 11h18M4 11l1 6q0 3 3 3h8q3 0 3-3l1-6M5 8q7-7 14 0M12 5V3M2 14h2m16 0h2"/>',
  staff: '<path d="M3 21v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2M16 5a4 4 0 0 1 0 7m2 3q4 1 4 6"/><circle cx="9.5" cy="7.5" r="4"/>',
  trophy: '<path d="M6 3h12v5c0 10-12 10-12 0zM6 5H2q0 7 6 7m10-7h4q0 7-6 7M12 16v5m-5 0h10"/>',
  pause: '<path stroke-width="4" d="M8 5v14M16 5v14"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  return: '<path d="M4 10a8 8 0 1 1 1 7M4 4v6h6"/>',
};

function symbol(name, size = 21) {
  if (!paths[name]) return icon(name, { size });
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true">${paths[name]}</svg>`;
}

const coin = '<i class="stall-coin" aria-hidden="true"></i>';
const steam = '<span class="cook-steam" aria-hidden="true"><i></i><i></i><i></i></span>';
const thief = `<svg viewBox="0 0 72 62" width="54" aria-hidden="true">
  <path fill="#292533" stroke="#fff1bd" stroke-width="2" d="M10 56V31Q10 7 35 7T62 31V56Z"/>
  <path fill="#43394a" d="M12 32Q2 29 1 19q10-1 14 8Q15 12 7 12Z"/>
  <rect x="14" y="26" width="44" height="15" rx="7" fill="#ffdc93"/>
  <path stroke="#32242b" stroke-width="4" stroke-linecap="round" d="M23 30l6 4m14 0 6-4"/>
  <path fill="#ea4934" d="M11 48q23 8 50-3v7q-27 10-50 3Z"/>
</svg>`;

function shopMenu(id, title, recipe, recipes, byId) {
  const items = [];
  for (const key of new Set([id, "mapo", "luosifen", "book-355", "duck", "shaxian", ...Object.keys(recipes)])) {
    const dish = key === id ? recipe : recipes[key];
    if (!dish) continue;
    const name = (key === id ? title : dish.label || byId.get(dish.dishId || key)?.name)?.replace(/练习$/, "");
    if (!name || items.some(item => item.name === name)) continue;
    const step = dish.workshop.find(usesHeat) || dish.workshop.find(s => s.action !== "put") || dish.workshop[0];
    const ingredient = /小笼|汤包/.test(name) ? "南翔小笼包生坯" : dish.amounts[0]?.name || step.ingredients[0];
    const method = { boil: "煮制", simmer: "炖煮", flip: "翻炒", fry: "煎炸", steam: "蒸制", bake: "烤制" };
    const last = dish.workshop.at(-1);
    const cooked = stepProduct(key, dish.workshop.length - 2, dish)[0];
    const finish = { pour: "淋汁", wrap: "包裹", cut: "切配", mix: "拌匀", brush: "刷酱", filter: "过滤" };
    items.push({
      finish: finish[last.action] || "收尾", cooked: foodSprite(cooked ?? ingredient),
      name, art: recipeDishSprite(key, name, dish), material: foodSprite(ingredient),
      tool: toolSprite(step.tool), action: method[step.action] || "加工",
    });
    if (items.length === 3) return items;
  }
  // The public catalogue can be curated down to fewer than three workshops.
  for (const [name, ingredient, tool] of [["锅包肉", "猪里脊肉", "wok"], ["潮州蚝烙", "鲜蚝", "skillet"], ["葱油面", "碱水面", "stockpot"]]) {
    if (items.some(item => item.name === name)) continue;
    items.push({ name, material: foodSprite(ingredient), finish: "收尾", cooked: foodSprite(ingredient), art: recipeDishSprite("", name, {}), tool: toolSprite(tool), action: "烹饪" });
    if (items.length === 3) return items;
  }
}

function clock(ms) {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function setText(node, value) {
  if (node.textContent !== String(value)) node.textContent = value;
}

function swap(node, key, html) {
  if (node.dataset.view === key) return;
  node.dataset.view = key;
  node.innerHTML = html();
}

export function mountBusinessKitchen(stage, dishId, recipe, { user, title, recipes, byId }) {
  const scope = new AbortController();
  const { signal } = scope;
  const player = stage.closest(".cook-player");
  const menu = shopMenu(dishId, title, recipe, recipes, byId);
  const saveKey = `xunwei-shop:${user?.id ?? "guest"}:${dishId}`;
  const q = selector => stage.querySelector(selector);
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches ||
    document.documentElement.dataset.backgroundMotion === "off";
  let shop, day, origin, dragging, audio, noticeTimer, messageUntil = 0;
  let sound = stored("xunwei-shop-sound", true);
  let busy = false, running = false, page = "", lastSave = 0;
  let retry;
  stage.classList.add("biz-kitchen");
  stage.innerHTML = `<div class="stall">
    <div class="stall-body">
      <div class="stall-head">
        <button data-do="exit" aria-label="退出厨房">${symbol("chevronLeft", 24)}</button>
        <div class="stall-wallet" aria-label="店铺金币">${coin}<b data-wallet>0</b></div>
        <div class="stall-time"></div>
        <button data-do="sound"></button>
        <button data-do="expand" aria-label="切换全屏" ${document.fullscreenEnabled ? "" : "hidden"}>${symbol("expand",19)}</button>
      </div>
      <div class="stall-scene"><span class="stall-loading" role="status">小店备料中…</span></div>
      <nav class="stall-nav" aria-label="店铺管理"></nav>
    </div>
    <div class="stall-toast" role="status" hidden></div>
    <div class="stall-layer" hidden><section role="dialog" aria-modal="true" aria-labelledby="stall-title" class="stall-sheet"></section></div>
  </div>`;
  const root = q(".stall"), scene = q(".stall-scene"), bar = q(".stall-nav");
  const layer = q(".stall-layer"), sheet = q(".stall-sheet"), toast = q(".stall-toast");
  const wallet = q("[data-wallet]"), timer = q(".stall-time");
  const button = name => q(`[data-do="${name}"]`);

  function updateSound() {
    button("sound").innerHTML = symbol(sound ? "sound" : "mute");
    button("sound").setAttribute("aria-label", sound ? "关闭音效" : "开启音效");
  }

  function chime(hz = 520, finish = 730) {
    if (!sound || !window.AudioContext) return;
    try {
      audio ??= new AudioContext();
      if (audio.state === "suspended") audio.resume().catch(() => {});
      const tone = audio.createOscillator(), volume = audio.createGain(), at = audio.currentTime;
      tone.frequency.setValueAtTime(hz, at);
      tone.frequency.exponentialRampToValueAtTime(finish, at + .09);
      volume.gain.setValueAtTime(.045, at);
      volume.gain.exponentialRampToValueAtTime(.0001, at + .18);
      tone.connect(volume).connect(audio.destination);
      tone.start(at);
      tone.stop(at + .2);
    } catch { /* Visual feedback still works without Web Audio. */ }
  }

  function notice(text) {
    clearTimeout(noticeTimer);
    toast.textContent = text;
    toast.hidden = false;
    noticeTimer = setTimeout(() => { toast.hidden = true; }, 1750);
  }

  function save() {
    if (!day) return;
    store(saveKey, { id: shop.revision, events: day.events, elapsed: day.now });
    lastSave = day.now;
  }

  function pause() {
    if (!running) return;
    running = false;
    advance(day, performance.now() - origin);
    save();
    cancelDrag();
  }

  function resume() {
    closeSheet();
    origin = performance.now() - day.now;
    running = true;
    tick();
  }

  function closeSheet() {
    page = "";
    layer.hidden = true;
    q(".stall-body").inert = false;
    sheet.replaceChildren();
  }

  function showSheet(name, heading, html, locked = false) {
    pause();
    toast.hidden = true;
    page = name;
    layer.hidden = false;
    q(".stall-body").inert = true;
    sheet.innerHTML = `<header><h3 id="stall-title">${heading}</h3>
      ${locked ? "" : `<button data-do="back" aria-label="关闭">${symbol("close", 24)}</button>`}
      </header>${html}`;
    sheet.scrollTop = 0;
    sheet.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
  }

  function goBack() {
    if (page === "error") return;
    if (day && page !== "pause") pauseSheet();
    else if (day) resume();
    else closeSheet();
  }

  function pauseSheet() {
    showSheet("pause", "营业暂停", `<p>第 ${shop.day} 天 · 已收 ${day.revenue} 金币 · 剩余 ${clock(day.plan.duration - day.now)}</p>
      <button class="stall-primary" data-do="resume">继续营业</button>
      <button class="stall-option" data-do="help">玩法说明</button>
      <button class="stall-option" data-do="stop">提前打烊</button>
      <button class="stall-option" data-do="exit">保存并退出</button>`);
  }

  function help() {
    showSheet("help", "小馆手记", `<ol class="stall-guide">
      <li><b>看客单，点料篮</b>每道菜对应一篮食材。先做耐心条快变红的那单，空篮再点一下就能补满。</li>
      <li><b>备料、烹饪、收尾</b>取料后等备料条走完，点灶台烹饪，完成后再点一次收尾。做好点空盘装盘。</li>
      <li><b>成品区可以提前存菜</b>点空格放下成品，点有菜的格子取回或交换。也可以把菜从盘子拖到空格，或直接拖给客人。</li>
      <li><b>点客人，或把菜拖给他</b>送错会流失这位客人。菜可以留给下一位，也可以回收补回一份食材。</li>
      <li><b>点柜台金币收钱</b>看到小偷就点他或赶紧收钱，打烊时未收的金币会丢失。</li>
      <li><b>每天打烊后升级</b>每天同时完成出餐和实收目标才能晋级。第五天还需买齐自动灶台、快火炉芯和自动装盘机。未通关可保留金币和设备重试。</li>
      </ol><p>登录后，日结实收可兑换寻味积分，每天最多 120 分。每道招牌菜单独存档。</p>`);
  }

  function upgrades(kind) {
    const staff = kind === "staff";
    const canBuy = shop.phase === "prep";
    const rows = Object.entries(shop.upgrades).filter(([key]) => ["cashier", "restock", "chef"].includes(key) === staff);
    showSheet(kind, staff ? "招募伙计" : "小店升级", `<p class="stall-balance">${coin} ${shop.coins + (day?.revenue || 0)} 金币 · ${canBuy ? "升级后立即生效" : "开门前可购买"}</p>
      <div class="stall-upgrades">${rows.map(([key, node]) => {
        const owned = shop.owned.includes(key);
        const requires = node.requires && !shop.owned.includes(node.requires);
        const locked = owned || requires || !canBuy || shop.coins < node.price;
        const face = staff ? `<span class="counter-guest-art" style="--guest-x:${key === "cashier" ? "100%" : key === "chef" ? "66.6667%" : "33.3333%"}"></span>` :
          toolSprite(({ start:"wok", fast:"claypot", pack:"plate", bin:"basket", tea:"cup", set:"steamer",
            rack:"rack", knife:"noodleKnife", seat:"tray", lock:"tin", dessert:"tart" })[key]);
        return `<div class="stall-upgrade">${face}<span><b>${esc(node.name)}</b>
          <small>${esc(node.effect)}</small>${requires ? `<em>需要先买${esc(shop.upgrades[node.requires].name)}</em>` : shop.plan.missing.includes(key) ? "<em>通关设备</em>" : ""}</span>
          <button data-do="buy" data-key="${key}" ${locked ? "disabled" : ""} aria-label="${esc(node.name)} ${node.price} 金币">
          ${owned ? symbol("check") + "已购" : coin + node.price}</button></div>`;
      }).join("")}</div>`);
  }

  async function board() {
    showSheet("board", "本周营业榜", '<p>按单日实收金币排名，每位掌柜取最高纪录。</p><div data-board>正在加载…</div>');
    const output = q("[data-board]");
    try {
      const { rows } = await api("/api/kitchen/leaderboard?mode=shop");
      output.innerHTML = rows.length ? `<ol class="stall-rank">${rows.map(row =>
        `<li><span>${esc(row.name)}<small>${esc(row.dish)} · ${row.sold} 单</small></span><b>${coin}${row.revenue}</b></li>`).join("")}</ol>` : "本周还没有营业记录。";
    } catch (error) { output.textContent = error.message; }
  }

  function nav() {
    const options = [["pot","设备"],["staff","伙计"],["trophy","营业榜"],day ? ["pause","暂停"] : ["book","玩法"]];
    bar.innerHTML = options.map(([key, label]) =>
      `<button data-do="${key}">${symbol(key, 22)}<span>${label}</span></button>`).join("");
  }

  function landing() {
    const { plan, receipt, coins, day: number } = shop;
    const won = receipt?.passed && number === 5;
    const affordable = Object.entries(shop.upgrades).filter(([key, node]) => !shop.owned.includes(key) &&
      (!node.requires || shop.owned.includes(node.requires)) && node.price <= coins);
    const goal = receipt ? receipt.goal : plan.target;
    const missingCore = number === 5 && plan.missing.length > 0;
    const points = receipt?.revenue && !receipt.credited ? "今日积分已达上限" : "寻味积分 +" + (receipt?.credited || 0);
    const sign = receipt ? won ? "五日圆满" : "今日打烊" : "寻味小馆";
    let action = "开门营业";
    if (receipt) action = receipt.passed ? "筹备第 " + (number + 1) + " 天" : "保留收益 · 重试第 " + number + " 天";
    if (won) action = "新一轮 · 从头经营";
    const result = receipt && `<div class="stall-result">
      <div><span>实收金币</span><strong>${coin}${receipt.revenue}</strong></div>
      <b>${missingCore ? "还差 " + plan.missing.length + " 件设备" : (receipt.passed ? "达成目标" : "未达目标") + " · " + goal + " 金 / " + plan.quota + " 单"}</b></div>
      <div class="stall-stats">${[["完成",receipt.sold],["流失",receipt.lost],["未收",receipt.unclaimed],["被偷",receipt.stolen]].map(([key, value]) =>
        `<div><small>${key}</small><b>${value}</b></div>`).join("")}</div>
      <p>累计实收 ${shop.total} 金币 · ${user ? points : "游客试营业"}</p>`;
    let tip = shop.owned.length ? "已启用 " + shop.owned.length + " 项升级" : "点料篮取料，做好菜交给客人，别忘了收钱";
    if (number >= 4 && plan.missing.length) tip = "通关还需 " + plan.missing.length + " 件设备";
    const suggested = plan.missing.find(key => shop.upgrades[key].price <= coins) || affordable[0]?.[0];
    if (suggested) tip = affordable.length + " 项可升级 · " + shop.upgrades[suggested].name;
    if (missingCore) tip = "通关还需 " + plan.missing.length + " 件设备 · 查看";
    const section = ["restock", "cashier", "chef"].includes(suggested) && !missingCore ? "staff" : "pot";
    const prep = `<div class="stall-stats">
      <div><small>目标金币</small><b>${coin}${goal}</b></div>
      <div><small>目标单数 / 客流</small><b>${plan.quota} / ${plan.count}</b></div>
      <div><small>营业时长</small><b>3 <em>分钟</em></b></div>
      </div>${suggested || missingCore ? `<button class="stall-suggest" data-do="${section}">${esc(tip)} ${symbol("chevronRight", 16)}</button>` :
        `<p>${esc(tip)}</p>`}`;
    scene.innerHTML = `<section class="stall-front">
      <div class="stall-sign">
        <i data-dragon="${won ? "trophy" : receipt ? "abacus" : "lantern"}" aria-hidden="true"></i>
        <h2>${sign}</h2><span>第 ${number} 天 · ${dayNames[number - 1]}</span></div>
      <div class="stall-specials">${[1,0,2].map(i =>
        `<div><div class="stall-dish">${menu[i].art}${steam}</div><span>${esc(menu[i].name)}</span></div>`).join("")}</div>
      <div class="stall-paper">
        <div class="stall-days" aria-label="第 ${number} 天，共 5 天">${dayNames.map((_, i) =>
          `<i class="${i < number ? "lit" : ""}"></i>`).join("")}</div>
        ${result || prep}
        <button data-do="${receipt ? "next" : "start"}" class="stall-primary">${action}${symbol("arrowRight",20)}</button>
        ${user ? "" : `<a class="stall-login" href="${esc(loginLink("#cook/" + dishId + "?mode=business"))}">游客存档 · 登录赚积分、上周榜</a>`}
      </div></section>`;
  }

  function service() {
    timer.innerHTML = `<span>第 ${shop.day} 天</span> <b></b>`;
    scene.innerHTML = `<div class="stall-goal"><span data-earned></span><span class="stall-track"><i></i></span><span data-count></span></div>
      <div class="stall-guests"></div>
      <div class="stall-work">
        <output class="stall-hint" aria-live="polite"></output>
        <button data-do="guard" class="stall-guard" hidden>${thief}<span>赶走小偷</span></button>
        <div class="stall-stations">
          <button data-do="pan" class="stall-pan"></button>
          <button data-do="tray" class="stall-tray"></button>
          <button data-do="cash" class="stall-cash"></button>
        </div>
        <div class="stall-foods">${menu.map((item, i) =>
          `<button data-do="pick" data-key="${i}">
            <span class="stall-basket">${toolSprite("mixbowl")}${item.material}<b></b></span>
            <span class="stall-tag">${esc(item.name)}</span>
          </button>`).join("")}</div>
        <div class="stall-counter">
          ${day.shelf.length ? `<div class="stall-shelf" role="group" aria-label="成品区"><b>成品区</b>
            ${day.shelf.map((_, i) => `<button data-do="shelve" data-key="${i}"></button>`).join("")}</div>` : ""}
          <button data-do="clear" class="stall-recycle">${symbol("return", 16)} 回收</button>
        </div>
      </div>`;
    paint();
  }

  function hint(waiting, next) {
    if (day.threat !== null && day.now >= day.threat) return "小偷来了！快收钱或点他赶走";
    if (waiting.some(o => o.item === day.tray || day.shelf.includes(o.item))) return "点亮起的客人上菜，也可以把成品拖给他";
    if (day.pan !== null) {
      const { action } = panPhase(day);
      const dish = menu[day.pan];
      if (action === "cook") return "点左侧灶台开始" + dish.action;
      if (action === "season") return "再点灶台，完成" + dish.finish;
      if (action === "pack" && day.tray === null) return "做好了！点中间的盘子装盘";
      if (!day.pending && day.tray === null) return dish.name + (action === "preparing" ? " · 正在备料" : " · 制作中");
    }
    if (day.tray !== null && day.shelf.includes(null)) return "点成品区空格存菜，腾出盘子";
    if (day.tray !== null && !day.pending) return "暂时没人点这道菜，可回收或换菜";
    if (day.pending) return "点右侧金币收款，打烊时未收的会丢失";
    if (!waiting.length) return next ? "可以先备菜，点门口的客单提前招客" : "今日客单已完成";
    const target = waiting[0].item;
    return day.stock[target] ? "点下方的「" + menu[target].name + "」料篮取料" : "点空料篮，补充" + menu[target].name + "食材";
  }

  function paintGuests(waiting, next) {
    const host = q(".stall-guests");
    // Keep each customer under the same fingertip while adjacent orders change.
    const ids = new Set(waiting.map(o => String(o.id)));
    for (const el of host.querySelectorAll("[data-do=serve]")) {
      if (!ids.has(el.dataset.key)) el.remove();
    }
    for (const order of waiting) {
      let el = host.querySelector(`[data-key="${order.id}"][data-do=serve]`);
      if (!el) {
        button("invite")?.remove();
        const face = (shop.day + order.id * 3 - 1) % 8;
        el = document.createElement("button");
        el.dataset.do = "serve";
        el.dataset.key = order.id;
        el.style.gridColumn = [2, 1, 3][order.slot];
        el.setAttribute("aria-label", "交付" + menu[order.item].name + "，" + day.plan.prices[order.item] + "金币");
        el.innerHTML = `<span class="stall-ticket"><span class="stall-order-art">${menu[order.item].art}</span>
          <span>${esc(menu[order.item].name)}</span><b>${coin}${day.plan.prices[order.item]}</b>
          <span class="stall-track"><i></i></span></span>
          <span class="counter-guest-art" style="--guest-x:${(face % 4) * 100 / 3}%;--guest-y:${face < 4 ? 0 : 100}%"></span>`;
        host.append(el);
      }
      const ratio = 1 - (day.now - order.at) / order.patience;
      el.querySelector(".stall-track i").style.transform = `scaleX(${ratio})`;
      el.dataset.mood = ratio < .24 ? "rush" : ratio < .52 ? "wait" : "happy";
      el.classList.toggle("match", day.tray === order.item || day.shelf.includes(order.item));
    }
    if (!waiting.length && next) {
      if (!button("invite")) host.innerHTML = `<button class="stall-invite" data-do="invite" data-key="${next.id}">
        <span class="stall-order-art">${menu[next.item].art}</span>
        <span>下一单 · ${esc(menu[next.item].name)}<small></small></span>${symbol("chevronRight")}</button>`;
      setText(host.querySelector("small"), Math.ceil((next.at - day.now) / 1000) + " 秒后到店 · 提前招客");
    }
  }

  function paint() {
    const { now, pan, tray, pending, revenue, plan } = day;
    const waiting = customers(day).sort((a,b) => a.at + a.patience - b.at - b.patience);
    const next = nextOrder(day);
    setText(wallet, shop.coins + revenue);
    setText(timer.querySelector("b"), clock(plan.duration - now));
    setText(q("[data-earned]"), `实收 ${revenue} / ${plan.target}`);
    q(".stall-goal i").style.transform = `scaleX(${Math.min(1, revenue / plan.target)})`;
    setText(q("[data-count]"), plan.quota ? `已售 ${day.sold} / ${plan.quota} 单` : `已售 ${day.sold} 单`);
    paintGuests(waiting, next);
    if (now >= messageUntil) setText(q(".stall-hint"), hint(waiting, next));
    const { action, until, duration } = panPhase(day);
    const dish = menu[pan ?? waiting[0]?.item ?? next?.item ?? 0];
    const labels = { empty: "灶台", preparing: "备料中", cook: "点按" + dish.action, cooking: dish.action + "中",
      season: "点按" + dish.finish, finishing: dish.finish + "中", pack: "已做好" };
    const cooked = action === "finishing" || action === "season";
    const hot = action === "cooking";
    const done = action === "pack";
    swap(button("pan"), [pan, dish.name, action].join("/"), () =>
      `<span class="stall-tool ${hot ? "hot" : ""}">${done ? dish.art : dish.tool}
        ${pan === null || done ? "" : cooked ? dish.cooked : dish.material}${steam}</span>
        <span class="stall-tag">${labels[action]}</span>
        ${until ? '<span class="stall-track"><i></i></span>' : ""}`);
    if (until) {
      button("pan").querySelector(".stall-track i").style.transform = `scaleX(${1 - (until - now) / duration})`;
    }
    for (const slot of scene.querySelectorAll("[data-do=shelve]")) {
      const item = day.shelf[slot.dataset.key];
      swap(slot, String(item), () => item === null ? "+" : menu[item].art);
      slot.setAttribute("aria-label", "成品区第" + (Number(slot.dataset.key) + 1) + "格，" +
        (item === null ? "空位，点击存放" : menu[item].name + "，点击取回或交换"));
      slot.classList.toggle("needed", item !== null && waiting.some(order => order.item === item));
    }
    swap(button("tray"), String(tray), () =>
      `<span class="stall-tool">${tray === null ? toolSprite("plate") : menu[tray].art}</span>
      <span class="stall-tag">${tray === null ? "装盘" : esc(menu[tray].name)}</span>`);
    button("tray").classList.toggle("stall-ready", tray !== null || done);
    button("pan").classList.toggle("stall-ready", action === "cook" || action === "season");
    swap(button("cash"), String(pending), () => `<span class="stall-money">${toolSprite("tray")}${pending ? coin.repeat(3) : coin}</span>
      <span class="stall-tag">${pending ? "收 " + pending : shop.owned.includes("cashier") ? "自动收银" : "收钱"}</span>`);
    button("cash").classList.toggle("has-money", pending > 0);
    button("guard").hidden = day.threat === null || now < day.threat;
    if (!button("guard").hidden) setText(button("guard").querySelector("span"), "点这里赶走小偷 · " + Math.ceil((day.threat + 4000 - now) / 1000) + " 秒");
    button("clear").disabled = tray === null && pan === null;
    for (const el of q(".stall-foods").children) {
      const i = Number(el.dataset.key);
      const empty = day.stock[i] === 0;
      setText(el.querySelector("b"), empty ? "补货" : day.stock[i]);
      el.classList.toggle("empty", empty);
      el.classList.toggle("needed", pan === null && tray !== i && !day.shelf.includes(i) && waiting.some(o => o.item === i));
      const label = (empty ? "补货" : "取料") + menu[i].name + "，余" + day.stock[i] + "份";
      if (el.getAttribute("aria-label") !== label) el.setAttribute("aria-label", label);
    }
  }


  function tick() {
    if (!running) return;
    const prevLost = day.lost, prevStolen = day.stolen;
    const wasReady = day.ready !== null && day.now < day.ready;
    const safe = day.threat === null || day.now < day.threat;
    advance(day, performance.now() - origin);
    if (day.stolen > prevStolen) notice("小偷偷走了 " + (day.stolen - prevStolen) + " 金币");
    if (day.lost > prevLost) notice("等得太久，客人离开了");
    if (safe && day.threat !== null && day.now >= day.threat) {
      messageUntil = 0;
      chime(370, 140);
    } else if (wasReady && (day.ready === null || day.now >= day.ready)) chime(700, 1050);
    if (isDone(day)) {
      finish();
      return;
    }
    if (day.now - lastSave >= 1000) save();
    paint();
  }

  function finish() {
    pause();
    closeSheet();
    notice("正在结算…");
    sync("finish", { events: day.events, elapsed: day.now });
  }

  async function sync(action, fields = {}) {
    if (busy || signal.aborted) return;
    busy = true;
    const revision = shop?.revision;
    root.setAttribute("aria-busy", "true");
    try {
      const result = await api("/api/kitchen/shop", { dish: dishId, action, revision, ...fields });
      if (action === "finish" && result.receipt?.credited) announceCardActivity(user?.id);
      if (signal.aborted) return;
      shop = result;
      const previousPage = page;
      closeSheet();
      toast.hidden = true;
      day = null;
      timer.replaceChildren();
      root.dataset.phase = shop.phase;
      root.dataset.day = shop.day;
      setText(wallet, shop.coins);
      if (shop.phase === "service") {
        day = openDay(shop, stored(saveKey, null));
        lastSave = day.now;
        messageUntil = 0;
        service();
        if (action === "start") {
          analytics.action("shop_start", user);
          resume();
        } else if (isDone(day)) {
          // A prior settlement may have been interrupted by closing the tab.
          queueMicrotask(finish);
        } else pauseSheet();
      } else {
        forget(saveKey);
        landing();
        if (action === "buy") {
          upgrades(previousPage);
          notice("已启用" + shop.upgrades[fields.upgrade].name);
          chime(630, 1320);
        }
        if (action === "finish") chime(440, 1100);
      }
      nav();
    } catch (error) {
      if (signal.aborted) return;
      toast.hidden = true;
      retry = error.status && error.status < 500 ? () => sync("view") : () => sync(action, fields);
      showSheet("error", "小店同步", `<p>${esc(error.status ? error.message : "连接中断，进度已留在本机。")}</p>
        <button class="stall-primary" data-do="retry">重新载入</button>
        <button class="stall-option" data-do="exit">退出厨房</button>`, true);
    } finally {
      busy = false;
      root.removeAttribute("aria-busy");
    }
  }

  function fly(html, source, target) {
    if (reduced() || !source || !target) return;
    const start = source.getBoundingClientRect(), end = target.getBoundingClientRect();
    const sprite = document.createElement("span");
    sprite.className = "stall-flight";
    sprite.innerHTML = html;
    root.append(sprite);
    const at = rect => `translate(${rect.x + rect.width / 2}px,${rect.y + rect.height / 2}px)`;
    sprite.animate([{ transform: at(start) }, { transform: at(end) + " scale(.65)" }],
      { duration: 260, easing: "cubic-bezier(.18,.65,.26,1)" }).onfinish = () => sprite.remove();
  }

  function play(action, key, el, sourceSlot) {
    if (!running) return;
    tick();
    if (!running) return;
    if (action === "pick" && !day.stock[key]) action = "fill";
    if (action === "pan") {
      const phase = panPhase(day).action;
      action = phase === "pack" || phase === "season" ? phase : "cook";
    }
    if (action === "tray") {
      if (day.tray !== null) {
        const guest = [...scene.querySelectorAll("[data-do=serve]")].find(node => day.orders[node.dataset.key].item === day.tray);
        if (!guest) return notice("还没人点这道菜，可以留着或回收");
        return play("serve", Number(guest.dataset.key), guest);
      }
      action = "pack";
    }
    let source = button("tray");
    if (action === "serve") {
      const order = day.orders[key];
      if (!order || order.done) return notice("这位客人已经离开了");
      const slot = sourceSlot ?? (order.item === day.tray ? -1 : day.shelf.indexOf(order.item));
      if (slot >= 0) {
        if (day.events.length >= 2047) return notice("本轮操作已满，请在暂停菜单打烊");
        const error = operate(day, "shelve", slot);
        if (error) return notice(error);
        source = q(`[data-do=shelve][data-key="${slot}"]`);
      }
    }
    const { pan, tray, sold, pending } = day;
    const error = operate(day, action, key);
    if (error) {
      notice(error);
      chime(275, 170);
      return;
    }
    save();
    toast.hidden = true;
    messageUntil = 0;
    if (action === "pick") fly(menu[key].material, el, button("pan"));
    if (action === "shelve") {
      if (tray !== null) fly(menu[tray].art, button("tray"), el);
      else fly(menu[day.tray].art, el, button("tray"));
    }
    if (action === "pack") fly(menu[pan].art, button("pan"), button("tray"));
    if (action === "cash") {
      fly(coin, el, wallet);
      notice("已收 " + pending + " 金币");
    }
    if (action === "serve") {
      if (day.sold > sold) {
        fly(menu[tray].art, source, el);
        fly(coin, el, shop.owned.includes("cashier") ? wallet : button("cash"));
        messageUntil = day.now + 1100;
        setText(q(".stall-hint"), day.pending ? "客人付款了，点右侧金币收钱" : "已自动收款 +" + day.plan.prices[tray]);
      } else notice("送错了，客人离开了。菜还在盘里");
    }
    if (action === "guard") notice("小偷被赶跑了");
    if (action === "clear") notice("已回收食材");
    if (action === "fill") notice("料篮已补满");
    if (action === "cash" || day.sold > sold) chime(760, 1280);
    else chime(380, 510);
    paint();
    if (isDone(day)) finish();
  }

  function handle(event) {
    const el = event.target.closest("[data-do]");
    if (!el || el.disabled || busy || (event.detail && performance.now() < swallowClick)) return;
    const action = el.dataset.do;
    switch (action) {
      case "exit": pause(); player.close(); break;
      case "expand": player.querySelector("[data-cook-fullscreen]").click(); break;
      case "sound": sound = !sound; store("xunwei-shop-sound", sound); updateSound(); chime(); break;
      case "book": case "help": help(); break;
      case "pot": case "staff": upgrades(action); break;
      case "trophy": board(); break;
      case "buy": sync("buy", { upgrade: el.dataset.key }); break;
      case "start": chime(); sync("start"); break;
      case "next": sync("next"); break;
      case "back": goBack(); break;
      case "pause": pauseSheet(); break;
      case "resume": resume(); break;
      case "stop":
        showSheet("stop", "现在打烊？", `<p>实收 ${day.revenue} 金币。柜台还有 ${day.pending} 金币，打烊后将清零，等待中的顾客会离开。</p>
          <button data-do="finish" class="stall-primary">确认结算</button>
          <button class="stall-option" data-do="resume">继续营业</button>`);
        break;
      case "finish": finish(); break;
      case "retry": retry(); break;
      default: play(action, Number(el.dataset.key || 0), el);
    }
  }

  let swallowClick = 0;
  function cancelDrag() {
    dragging?.ghost?.remove();
    dragging?.target?.classList.remove("drop-here");
    dragging = null;
  }

  function onDown(event) {
    swallowClick = 0;
    if (!running || !event.isPrimary || event.button !== 0) return;
    const el = event.target.closest("[data-do=pick],[data-do=pan],[data-do=tray],[data-do=shelve]");
    if (!el) return;
    const from = el.dataset.do;
    const key = Number(el.dataset.key || 0);
    if (from === "tray" && day.tray === null || from === "pan" && day.pan === null) return;
    if (from === "pick" && !day.stock[key]) return;
    if (from === "shelve" && day.shelf[key] === null) return;
    el.setPointerCapture(event.pointerId);
    dragging = { from, el, key, pointer: event.pointerId, x: event.clientX, y: event.clientY };
  }

  function onMove(event) {
    const drag = dragging;
    if (!drag || event.pointerId !== drag.pointer) return;
    const { clientX: x, clientY: y } = event;
    if (!drag.ghost && Math.hypot(x - drag.x, y - drag.y) < 8) return;
    if (!drag.ghost) {
      drag.ghost = document.createElement("span");
      drag.ghost.className = "stall-flight";
      drag.ghost.innerHTML = drag.from === "pick" ? menu[drag.key].material :
        menu[drag.from === "shelve" ? day.shelf[drag.key] : drag.from === "tray" ? day.tray : day.pan]?.art || "";
      root.append(drag.ghost);
    }
    drag.ghost.style.transform = `translate(${x}px,${y - 22}px)`;
    drag.target?.classList.remove("drop-here");
    const target = document.elementFromPoint(x,y)?.closest("[data-do]");
    const allowed = { pick: ["pan"], pan: ["tray", "clear"], tray: ["serve", "shelve", "clear"], shelve: ["serve", "tray"] };
    drag.target = allowed[drag.from].includes(target?.dataset.do) ? target : null;
    drag.target?.classList.add("drop-here");
  }

  function onUp(event) {
    if (event.pointerId !== dragging?.pointer) return;
    onMove(event);
    const { ghost, target, from, key, el } = dragging;
    cancelDrag();
    if (!ghost) return;
    swallowClick = performance.now() + 350;
    if (!target) return;
    if (from === "pick") play("pick", key, el);
    else if (from === "shelve" && target.dataset.do === "tray") play("shelve", key, el);
    else if (target.dataset.do === "serve") play("serve", Number(target.dataset.key), target, from === "shelve" ? key : -1);
    else if (from === "pan" && target.dataset.do === "clear" && day.tray !== null) notice("先处理已经装盘的菜");
    else if (from === "pan" && target.dataset.do === "tray") play("pack", 0, el);
    else play(target.dataset.do, Number(target.dataset.key || 0), target);
  }

  stage.addEventListener("pointerdown", onDown, { signal });
  stage.addEventListener("pointermove", onMove, { signal });
  stage.addEventListener("pointerup", onUp, { signal });
  stage.addEventListener("pointercancel", cancelDrag, { signal });
  stage.addEventListener("click", handle, { signal });
  layer.addEventListener("click", e => { if (e.target === layer && !busy) goBack(); }, { signal });
  player.addEventListener("cancel", event => {
    if (running || page || busy) {
      event.preventDefault();
      if (!busy) running ? pauseSheet() : goBack();
    }
  }, { signal });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && running) pauseSheet();
  }, { signal });
  window.addEventListener("pagehide", pause, { signal });
  window.addEventListener("pageshow", () => {
    if (day && !running && !page && !busy) pauseSheet();
  }, { signal });
  updateSound();
  sync("view");
  const loop = setInterval(tick, 80);
  return () => {
    pause();
    scope.abort();
    clearInterval(loop);
    clearTimeout(noticeTimer);
    audio?.close().catch(() => {});
    stage.classList.remove("biz-kitchen");
  };
}
