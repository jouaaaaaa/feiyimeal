import { announceCardActivity, api, esc } from "./common.js";
import { loginLink } from "./account.js";
import { foodSprite, recipeDishSprite } from "./kitchen-sprites.js";
import { stationNames } from "./workshop-tools.js";

export function mountKitchenShop(host, { dishId, title, recipe, user, methods, onStart, onPaid, onStation, onUpdate, readPlate }) {
  const events = new AbortController();
  const { signal } = events;
  let shift;
  let deadline = 0;
  let busy = false;
  let selling = false;
  let wasOpen = false;
  const current = () => shift?.orders[shift.sold];
  const remaining = () => Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
  const open = () => Boolean(current()) && remaining() > 0;

  host.innerHTML = `<div class="shop-top"><div><h3>营业柜台</h3><p class="small">90 秒内按订单出餐，营业收入可兑换为寻味积分。</p></div>
    <button class="button" type="button" data-shop="rank">营业排行榜</button></div>
    <div class="shop-metrics" data-shop-metrics hidden>
      <span>剩余 <strong data-shop-time>90</strong> 秒</span><span>营业额 <strong data-shop-revenue>0</strong></span>
      <span>已售 <strong data-shop-sold>0</strong> 份</span>
    </div>
    <div data-shop-order></div>
    <div class="shop-actions">
      <button type="button" class="button primary" data-shop="start">开始营业</button>
      ${user ? "" : `<a class="button primary" href="${esc(loginLink())}">登录开店</a>`}
      <a class="text-link" href="#cards">使用积分抽卡</a>
    </div>
    <p class="small" data-shop-message role="status">每天最多兑换 120 积分。营业额完整计入排行。</p>
    <dialog class="action-dialog shop-board" aria-labelledby="shop-board-heading">
      <div class="shop-top"><h2 id="shop-board-heading">本周营业排行榜</h2>
        <span class="dragon-mini" data-dragon="trophy" aria-hidden="true"></span>
        <form method="dialog"><button class="button" type="submit">关闭</button></form></div>
      <div data-shop-board></div>
    </dialog>`;
  const query = selector => host.querySelector(selector);
  const control = name => query(`[data-shop="${name}"]`);
  const orderHost = query("[data-shop-order]");
  const status = query("[data-shop-message]");
  const board = query("dialog");

  function plateSummary(order) {
    const portions = readPlate();
    const done = action => order.action === "put" || order.action === action;
    const matched = order.ingredients.map(name =>
      portions.find(([food, action]) => food === name && done(action)) ??
      portions.find(([food]) => food === name)).filter(Boolean);
    const prepared = matched.filter(([, action]) => done(action)).length;
    const missing = order.ingredients.length - matched.length;
    const unprepared = matched.length - prepared;
    const price = portions.length ? Math.max(1, Math.floor(order.price * (matched.length + prepared) / (2 * order.ingredients.length))) : 0;
    return { price, missing, unprepared, plate: matched.length ? matched : portions.slice(0, 1) };
  }

  function canSell() {
    return !busy && open() && readPlate().length > 0;
  }

  function updatePlate() {
    if (open()) {
      const hint = orderHost.querySelector("[data-plate-status]");
      const { price, missing, unprepared } = plateSummary(current());
      const deductions = [missing ? `缺 ${missing} 样` : "", unprepared ? `${unprepared} 样待处理` : ""].filter(Boolean);
      const message = price ? `预计成交 ${price} 积分 · ${deductions.join(" · ") || "已做完"}` : "装盘后可以出售，没做完会折价。";
      if (hint && hint.textContent !== message) hint.textContent = message;
    }
    onUpdate();
  }

  function render() {
    query("[data-shop-metrics]").hidden = !shift;
    query("[data-shop-time]").textContent = remaining();
    query("[data-shop-revenue]").textContent = shift?.revenue ?? 0;
    query("[data-shop-sold]").textContent = shift?.sold ?? 0;
    control("start").hidden = !user || open();
    control("start").disabled = busy;
    control("start").textContent = shift ? "开启下一轮" : "开始营业";
    wasOpen = open();
    const order = current();
    orderHost.innerHTML = open() ? `<article class="shop-order">
      <div class="shop-dish-art">${recipeDishSprite(dishId, title, recipe)}</div>
      <div><h4>订单 ${shift.sold + 1} · ${esc(title)}</h4>
        <p class="small">${order.action === "put" ? "直接装盘" : `在${esc(stationNames[order.tool])}完成「${esc(methods[order.action])}」`} · 满额 ${order.price} 积分</p>
        <div class="shop-order-food">${order.ingredients.map(name => `<span>${foodSprite(name)}${esc(name)}</span>`).join("")}</div>
        <p class="small" data-plate-status aria-live="polite"></p>
      </div>
    </article>` : "";
    updatePlate();
  }

  async function showBoard() {
    const output = query("[data-shop-board]");
    if (!board.open) board.showModal();
    output.textContent = "正在加载…";
    try {
      const { seconds, rows } = await api("/api/kitchen/leaderboard");
      output.innerHTML = `<p class="small">按每位玩家一轮 ${seconds} 秒营业的最高产值排名。</p>
        ${rows.length ? `<ol class="shop-ranking">${rows.map(row => `<li><div><strong>${esc(row.name)}</strong>
          <small>${esc(row.dish)} · 已售 ${row.sold} 份</small></div><strong>${row.revenue}</strong></li>`).join("")}</ol>`
        : "<p>本周暂无营业记录。</p>"}`;
    } catch (error) {
      output.textContent = error.message;
    }
  }

  async function transact(action) {
    if (busy || (action === "sell" && !canSell())) return;
    busy = true;
    selling = action === "sell";
    if (selling) updatePlate();
    else control("start").disabled = true;
    try {
      if (action === "start") {
        shift = await api("/api/kitchen/start", { dish: dishId });
        if (signal.aborted) return;
        deadline = performance.now() + shift.remaining * 1000;
        onStart();
        status.textContent = "营业开始，做好后把整盘拖给顾客。";
        onStation(current());
      } else {
        const order = current();
        const { plate } = plateSummary(order);
        const result = await api("/api/kitchen/sell", { shift: shift.id, ticket: shift.sold, plate });
        announceCardActivity(user.id);
        if (signal.aborted) return;
        shift = result.shift;
        deadline = Math.min(deadline, performance.now() + shift.remaining * 1000);
        onPaid();
        if (open()) onStation(current());
        const reward = result.credited ? `积分 +${result.credited}，余额 ${shift.balance}` : "今日积分兑换额度已满";
        const price = result.price < order.price ? `折价售出 ${result.price}（满额 ${order.price}）` : `售出 ${result.price}`;
        status.textContent = `${price} · ${reward}。`;
      }
    } catch (error) {
      if (!signal.aborted) status.textContent = error.message;
    } finally {
      busy = false;
      selling = false;
      if (!signal.aborted) render();
    }
  }

  host.addEventListener("click", event => {
    const action = event.target.closest("[data-shop]")?.dataset.shop;
    if (action === "rank") return showBoard();
    if (action === "start" && user) return transact("start");
  }, { signal });

  const timer = setInterval(() => {
    if (!wasOpen) return;
    query("[data-shop-time]").textContent = remaining();
    if (!open()) {
      render();
      status.textContent = `营业结束，本轮营业额 ${shift.revenue}。`;
    }
  }, 150);
  render();
  return {
    updatePlate, canSell, isSelling: () => selling,
    deliver() {
      if (busy) return;
      if (!open()) status.textContent = "先开门营业，顾客才会下单。";
      else if (!readPlate().length) status.textContent = "先把食材装盘，再交给顾客。";
      else return transact("sell");
    },
    dispose() {
      events.abort();
      clearInterval(timer);
      if (board.open) board.close();
    },
  };
}
