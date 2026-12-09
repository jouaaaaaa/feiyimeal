import { announceCardActivity, api, esc } from "./common.js";
import { loginLink } from "./account.js";
import { foodSprite, recipeDishSprite, toolSprite } from "./kitchen-sprites.js";
import { stationNames } from "./workshop-tools.js";
import { counterShelf, practiceTicket, ticketPlate, ticketPrice } from "./business-orders.js";

const verbs = {
  bake: "烤制", boil: "煮制", brush: "刷匀", cut: "切配", dry: "摊晾", filter: "滤出",
  flip: "翻动", fry: "煎炸", grind: "研磨", knead: "揉制", mix: "拌匀", pound: "捶打",
  pour: "淋入", press: "压制", pull: "拉伸", put: "装入", roll: "擀开", shake: "抖散",
  simmer: "熬煮", steam: "蒸制", wrap: "包好",
};

export function mountBusinessKitchen(stage, dishId, recipe, { user, title } = {}) {
  title = title || recipe.label || "本店招牌";
  const events = new AbortController();
  const { signal } = events;
  const art = recipeDishSprite(dishId, title, recipe);
  const ticket = () => shift?.orders[shift.sold];
  const remaining = () => shift ? Math.max(0, Math.ceil((deadline - performance.now()) / 1000)) : 0;
  const live = () => Boolean(ticket() && (demo || remaining() > 0));
  let shift, deadline = 0, busy = false, demo = false, cooked = false, lastLive = false;
  const selected = new Set();
  stage.classList.add("biz-kitchen");
  stage.innerHTML = `<div class="biz-shell">
    <header class="biz-rail"><div class="biz-sign"><span>寻味食肆</span><strong>营业中</strong></div>
      <div class="biz-meters" hidden><span data-biz-clock></span><span data-biz-sales></span></div>
      <button type="button" class="biz-rank" data-biz-rank>本周营业榜</button></header>
    <div class="biz-board">
      <aside class="biz-ticket" aria-label="客人订单">
        <div class="biz-ticket-top"><span class="biz-guest counter-guest-art" aria-hidden="true"></span>
          <div><small data-biz-number></small><h3>${esc(title)}</h3></div></div>
        <div class="biz-order"></div>
      </aside>
      <section class="biz-station" aria-label="操作台">
        <div class="biz-step"></div><div class="biz-shelf"></div>
        <div class="biz-do"><button type="button" class="button primary" data-biz-go></button>
          ${user ? "" : `<a class="text-link" href="${esc(loginLink())}">登录正式营业</a>`}</div>
      </section>
    </div><div class="biz-status" role="status" aria-live="polite"></div>
    <dialog class="action-dialog biz-leaderboard" aria-labelledby="biz-board-title"><form method="dialog"><h3 id="biz-board-title">本周营业榜</h3><button class="button">关闭</button></form><div data-biz-rows></div></dialog>
  </div>`;
  const q = s => stage.querySelector(s);
  const btn = q("[data-biz-go]");
  const orderHost = q(".biz-order"), station = q(".biz-step"), shelf = q(".biz-shelf");
  const note = q(".biz-status"), rank = q("dialog"), tab = q("[data-biz-rank]");
  const sign = q(".biz-sign strong"), meters = q(".biz-meters"), clock = q("[data-biz-clock]");
  const num = q("[data-biz-number]"), guest = q(".biz-guest");
  const say = message => { note.textContent = message; };

  function paint() {
    const o = ticket(), active = live(), sold = shift?.sold || 0;
    lastLive = active;
    stage.dataset.state = !active ? shift ? "closed" : "idle" : cooked ? "ready" : "prep";
    sign.textContent = demo ? "试营业" : active ? "营业中" : shift ? "已打烊" : "待开张";
    meters.hidden = !shift;
    clock.textContent = demo ? "试玩 · 不计时" : !active ? "本轮结束" : `剩余 ${remaining()} 秒`;
    q("[data-biz-sales]").textContent = demo ? "不记积分" : `已售 ${sold} 份 · 营业额 ${shift?.revenue || 0}`;
    const k = sold % 8;
    guest.style.setProperty("--guest-x", (k % 4) * 100 / 3 + "%");
    guest.style.setProperty("--guest-y", k < 4 ? "0%" : "100%");
    if (!active) {
      num.textContent = shift ? "本轮小票" : "今日招牌";
      orderHost.innerHTML = `<div class="biz-menu-art">${art}</div>`;
      station.innerHTML = `<small>营业柜台</small><h3>${shift ? (demo ? "试玩完成" : "本轮收工") : "招呼第一位客人"}</h3>
        <p>${shift ? (demo ? "这一单只作练习，不记积分或排名。" : `本轮卖出 ${sold} 份，营业额 ${shift.revenue}。`) :
          (user ? "一轮 90 秒，最多接 6 单。" : "先试一单，不限时、不记分。")}</p>`;
      shelf.innerHTML = '<div class="biz-how">① 看单选料　② 点按制作　③ 递给客人</div>';
      btn.textContent = user ? shift ? "再开一轮" : "开门营业" : shift ? "再试一单" : "试玩一单";
      btn.disabled = busy;
      return;
    }
    const verb = verbs[o.action] || "制作";
    const tool = stationNames[o.tool] || "操作台";
    num.textContent = `${demo ? "试玩" : "客单"} ${sold + 1} / ${shift.orders.length}`;
    orderHost.innerHTML = `<p class="biz-order-label">客人要这些</p><ul>${o.ingredients.map(name =>
      `<li>${foodSprite(name)}<span>${esc(name)}</span></li>`).join("")}</ul>
      <p class="biz-ticket-price">${esc(tool)} · ${esc(verb)}${!demo ? ` · 满额 ${o.price}` : ""}</p>`;
    if (!cooked) {
      station.innerHTML = '<small>第一步 · 备料</small><h3>照客单点选食材</h3>';
      const options = counterShelf(o, recipe, sold);
      shelf.innerHTML = options.map((name, i) => `<button class="biz-food" type="button" data-biz-pick="${i}"
          aria-pressed="${selected.has(name)}">${foodSprite(name)}<span>${esc(name)}</span></button>`).join("");
      btn.textContent = `用${tool}${verb}`;
      btn.disabled = busy || !selected.size;
    } else {
      station.innerHTML = `<small>最后一步 · 出餐</small><h3>${usesWarm(o) ? "做好了，趁热递给客人" : "做好了，递给客人"}</h3>`;
      shelf.innerHTML = `<div class="biz-finished">${toolSprite(o.tool)}<div><strong>${esc(verb)}完成</strong>
        <span>${[...selected].map(esc).join("、")}</span></div></div>`;
      btn.textContent = busy ? "正在出餐…" : "递给客人";
      btn.disabled = busy;
    }
  }
  function usesWarm(o) { return ["simmer","bake","boil","steam","fry"].includes(o.action); }

  function resetOrder() { selected.clear(); cooked = false; }
  async function start() {
    if (busy || live()) return;
    busy = true; btn.disabled = true;
    try {
      if (user) {
        const fresh = await api("/api/kitchen/start", {dish: dishId});
        if (signal.aborted) return;
        shift = fresh;
        deadline = performance.now() + fresh.remaining * 1000;
      } else {
        const order = practiceTicket(recipe);
        if (!order) throw Error("这道菜暂无可试做的客单。");
        demo = true;
        shift = {sold:0, revenue:0, orders:[order]};
      }
      resetOrder();
      say(demo ? "试玩不会扣分或增加积分。" : "开门啦！点对食材可拿满额；少放会折价。");
    } catch (error) { if (!signal.aborted) say(error.message); }
    finally { busy = false; if (!signal.aborted) { paint(); if (live()) shelf.querySelector("button")?.focus({preventScroll:true}); } }
  }
  async function sell() {
    if (busy || !live() || !cooked) return;
    const order = ticket(), plate = ticketPlate(order, selected, cooked);
    if (!plate.length) return;
    busy = true; paint();
    try {
      if (demo) {
        shift.sold = 1;
        say("客人收到啦！登录后可以正式营业。");
      } else {
        const result = await api("/api/kitchen/sell", {shift: shift.id, ticket: shift.sold, plate});
        announceCardActivity(user.id);
        if (signal.aborted) return;
        shift = result.shift;
        deadline = Math.min(deadline, performance.now() + shift.remaining * 1000);
        const full = result.price < order.price ? "折价成交" : "满额成交";
        say(`${full} ${result.price} · ${result.credited ? "积分 +" + result.credited : "今日可兑积分已达上限"}。${live() ? "下一位客人到了。" : ""}`);
      }
      resetOrder();
    } catch (error) { if (!signal.aborted) say(error.message); }
    finally {
      busy = false;
      if (!signal.aborted) { paint(); (shelf.querySelector("button") || btn).focus({preventScroll:true}); }
    }
  }
  async function board() {
    if (!rank.open) rank.showModal();
    const output = q("[data-biz-rows]");
    output.textContent = "正在加载…";
    try {
      const { rows } = await api("/api/kitchen/leaderboard");
      if (signal.aborted) return;
      output.innerHTML = '<p>按本周单轮最高营业额排名。</p>' + (rows.length ?
        `<ol>${rows.map(row=>`<li><strong>${esc(row.name)}</strong> · ${row.sold} 份 · 营业额 ${row.revenue}</li>`).join("")}</ol>` : '<p>本周暂无记录。</p>');
    } catch (e) { if (!signal.aborted) output.textContent = e.message; }
  }
  tab.addEventListener("click", board, {signal});
  stage.addEventListener("click", event => {
    const pick = event.target.closest("[data-biz-pick]");
    if (busy || !pick || cooked || !live()) return;
    const order = ticket(), name = counterShelf(order, recipe, shift.sold)[Number(pick.dataset.bizPick)];
    if (!name) return;
    if (!order.ingredients.includes(name)) { say("客单没有「" + name + "」，再看看左边的小票。"); return; }
    if (selected.has(name)) selected.delete(name); else selected.add(name);
    pick.setAttribute("aria-pressed", String(selected.has(name)));
    btn.disabled = !selected.size;
    say(selected.size === order.ingredients.length ? "材料齐了，可以制作。" :
      selected.size ? `已选 ${selected.size} / ${order.ingredients.length} 样，少放会折价。` : "照客单选料。");
  }, {signal});
  btn.addEventListener("click", () => {
    if (busy) return;
    if (!live()) { if (lastLive) { paint(); say("本轮时间已到。"); return; } return start(); }
    if (cooked) return sell();
    if (!selected.size) return;
    cooked = true;
    const price = ticketPrice(ticket(), selected);
    say(demo ? "做好了，点出餐就能交单。" : `预计营业额 ${price}，交单后结算。`);
    paint();
  }, {signal});
  const timer = setInterval(() => {
    if (!lastLive || demo) return;
    if (!live()) { paint(); if (!busy) say("打烊了，已售订单保留，本单不再接收。"); }
    else clock.textContent = `剩余 ${remaining()} 秒`;
  }, 250);
  paint(); say("选料、制作、出餐。无需拖拽、换锅或调火。");
  return () => { events.abort(); clearInterval(timer); if (rank.open) rank.close(); stage.classList.remove("biz-kitchen"); delete stage.dataset.state; };
}
