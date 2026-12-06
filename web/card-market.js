import { loginLink } from "./account.js";
import { api, displayDate, esc, toast } from "./common.js";

const stockPageSize = 12;
const grades = ["B", "A", "S"];

export function mountCardBuyback(host, { cards, cardButton, profile: initialProfile, economy, initialOrders, initialSort = "grade", charge, onProfile, readProfile }) {
  host.innerHTML = `<section class="panel taste-section taste-buyback">
    <div class="taste-section-head"><div><h2>卡牌回收</h2><p class="small muted">出售后寻味积分立即到账。</p></div>
      ${initialProfile ? '<div class="taste-buyback-value"><span class="small muted">可出售估值</span><strong data-buyback-value></strong></div>' : ""}</div>
    <dl class="taste-buyback-prices" aria-label="每张卡牌回收价">${Object.entries(economy.buyback).map(([grade, price]) => `<div>
      <dt class="grade-${grade.toLowerCase()}">${grade}</dt><dd><strong>${price}</strong> 积分</dd>
    </div>`).join("")}</dl>
    ${initialProfile ? `<div class="taste-buyback-tools"><h3 tabindex="-1" data-stock-title>我的卡牌</h3>
      <div class="actions"><button class="button" type="button" data-sale-order="duplicates">出售重复卡</button>
      <button class="button primary" type="button" data-sale-order="tier-b">出售全部 B 级</button></div>
    </div>
    <div class="taste-stock-controls">
      <div class="taste-stock-grades" data-stock-grades role="group" aria-label="筛选卡牌等级"></div>
      <label class="taste-stock-sort"><span>排序</span><select class="input" data-stock-sort>
        <option value="grade">等级高到低</option><option value="power-high">战力高到低</option><option value="power-low">战力低到高</option>
      </select></label>
    </div>
    <details class="taste-more-sales">
      <summary>搜索库存与按数量出售</summary>
      <label class="taste-stock-search">搜索库存<input class="input" data-stock-search type="search" placeholder="输入卡牌名称"></label>
      <div class="taste-quick-sale" role="group" aria-label="按数量出售">
        <label>出售数量<input class="input" data-sale-amount type="number" min="1" step="1" value="1" inputmode="numeric"></label>
        <button class="button" type="button" data-sale-order="power">出售低战力卡</button>
        <button class="button" type="button" data-sale-order="grade">出售低等级卡</button>
      </div>
    </details>
    <p class="small form-message" role="status" data-sale-status></p>
    <div data-stock-list></div>` : `<a class="button primary" href="${esc(loginLink())}">登录后出售</a>`}
  </section>
  ${initialProfile ? '<section class="panel taste-section"><h2>近期交易</h2><div data-sale-orders aria-live="polite"></div></section>' : ""}`;

  if (!initialProfile) return;
  const amount = host.querySelector("[data-sale-amount]");
  const search = host.querySelector("[data-stock-search]");
  const sort = host.querySelector("[data-stock-sort]");
  sort.value = initialSort;
  const stockList = host.querySelector("[data-stock-list]");
  const stockGrades = host.querySelector("[data-stock-grades]");
  const status = host.querySelector("[data-sale-status]");
  const orders = host.querySelector("[data-sale-orders]");
  const shortcuts = [...host.querySelectorAll("[data-sale-order]")];
  const estimate = host.querySelector("[data-buyback-value]");
  let profile = initialProfile;
  let selling = false;
  let version = 0;
  let limit = stockPageSize;
  let grade = "";

  function saleable(id) {
    return Math.max(0, (profile.owned[id] ?? 0) - Number(profile.defense.includes(id)));
  }

  function renderStock() {
    const owned = Object.keys(profile.owned).map(id => cards.get(id)).filter(Boolean);
    const copies = { B: 0, A: 0, S: 0 };
    let total = 0;
    let duplicates = 0;
    let base = 0;
    let value = 0;
    for (const card of owned) {
      const count = profile.owned[card.id];
      const available = saleable(card.id);
      copies[card.grade] += count;
      total += available;
      duplicates += Math.max(0, count - 1);
      if (card.grade === "B") base += available;
      value += available * economy.buyback[card.grade];
    }
    estimate.textContent = `${value.toLocaleString("zh-CN")} 积分`;
    const quantity = amount.valueAsNumber;
    const validQuantity = Number.isInteger(quantity) && quantity > 0;
    amount.max = Math.max(1, total);
    amount.disabled = selling || !total;
    for (const control of shortcuts) {
      const mode = control.dataset.saleOrder;
      const groupCount = mode === "duplicates" ? duplicates : mode === "tier-b" ? base : quantity;
      control.dataset.quantity = groupCount;
      control.disabled = selling || !Number.isInteger(groupCount) || groupCount < 1 || groupCount > total;
      if (mode === "duplicates" || mode === "tier-b") {
        control.textContent = `${mode === "duplicates" ? "出售重复卡" : "出售全部 B 级"} (${groupCount})`;
      }
    }
    const count = owned.reduce((sum, card) => sum + profile.owned[card.id], 0);
    stockGrades.innerHTML = `<button class="button" type="button" data-stock-grade aria-pressed="${grade === ""}">全部 ${count}</button>
      ${[...grades].reverse().map(item => `<button class="button grade-${item.toLowerCase()}" type="button"
        data-stock-grade="${item}" aria-pressed="${grade === item}">${item} ${copies[item]}</button>`).join("")}`;
    const needle = search.value.trim().toLowerCase();
    const visible = owned.filter(card => (!grade || card.grade === grade) && card.name.toLowerCase().includes(needle));
    if (sort.value === "power-low") visible.sort((a, b) => a.power - b.power);
    else if (sort.value === "power-high") visible.sort((a, b) => b.power - a.power);
    else visible.sort((a, b) => grades.indexOf(b.grade) - grades.indexOf(a.grade) || a.name.localeCompare(b.name, "zh-CN"));

    stockList.innerHTML = visible.length ? `<div class="taste-grid taste-sale-grid">${visible.slice(0, limit).map(card => {
      const available = saleable(card.id);
      const units = validQuantity ? Math.min(available, quantity) : 0;
      const price = units * economy.buyback[card.grade];
      const label = !available ? "守擂中" : units === 1 ? `出售 ${price} 积分` : units ? `出售 ${units} 张 · ${price} 积分` : "出售";
      return `<article class="taste-sale-tile">${cardButton(card.id)}
        <button class="button ${available ? "primary" : ""}" type="button" data-inventory-sell="${esc(card.id)}"
          data-quantity="${units}" ${selling || !units ? "disabled" : ""}>${label}</button>
      </article>`;
    }).join("")}</div>${visible.length > limit ? '<button class="button" type="button" data-stock-more>显示更多</button>' : ""}` :
      `<p class="taste-empty muted">${owned.length ? "没有符合筛选条件的卡牌。" : "库存还没有卡牌。"}</p>`;
  }

  function showOrders(rows) {
    orders.innerHTML = rows.length ? `<ul class="taste-trades">${rows.map(row => `<li>
      <span class="taste-market-card"><strong>${row.items.length === 1 ?
        esc(cards.get(row.items[0].card)?.name ?? "档案已下架") : esc(row.items.map(item =>
          `${cards.get(item.card)?.name ?? "档案已下架"} ×${item.quantity}`).join("、"))}</strong>
        ${row.items.length === 1 ? `×${row.quantity}` : ""}</span>
      <span class="small muted">${row.kind === "buyback" ? "出售" : row.points > 0 ? "旧市场出售" : "旧市场购入"} ·
        <time datetime="${esc(row.created_at)}">${esc(displayDate(row.created_at))}</time></span>
      <strong>${row.points > 0 ? "+" : "−"}${Math.abs(row.points)} 积分</strong>
    </li>`).join("")}</ul>` : '<p class="taste-empty muted">还没有交易记录。</p>';
  }

  async function loadOrders(showLoading = true) {
    const loading = ++version;
    if (showLoading) orders.innerHTML = '<p class="small muted" role="status">正在加载交易记录…</p>';
    try {
      const { orders: rows } = await api("/api/cards/market");
      if (host.isConnected && loading === version) showOrders(rows);
    } catch (error) {
      if (!showLoading || !host.isConnected || loading !== version) return;
      orders.innerHTML = `<p class="form-message">${esc(error.message)}</p><button class="button" type="button">重试</button>`;
      orders.querySelector("button").addEventListener("click", () => loadOrders());
    }
  }

  async function sellCards(body, source) {
    if (selling) return;
    selling = true;
    status.textContent = "正在出售…";
    renderStock();
    try {
      const result = await charge("sell", body);
      onProfile(result.profile);
      if (!host.isConnected) return;
      profile = result.profile;
      version++;
      status.textContent = `已出售 ${body.quantity} 张，寻味积分 +${result.earned}`;
      showOrders(result.orders);
      toast(status.textContent);
    } catch (error) {
      if (!host.isConnected) return;
      status.textContent = error.message;
      toast(error.message);
      if (error.status === 409) {
        try {
          profile = await readProfile();
          if (host.isConnected) {
            onProfile();
            loadOrders(false);
          }
        } catch {
          // Keep the sale error visible if the account could not be refreshed.
        }
      }
    } finally {
      selling = false;
      if (host.isConnected) {
        renderStock();
        const remaining = body.card &&
          stockList.querySelector(`[data-inventory-sell="${CSS.escape(body.card)}"]:enabled`);
        if (source.isConnected && !source.disabled) source.focus({ preventScroll: true });
        else (remaining || host.querySelector("[data-stock-title]")).focus({ preventScroll: true });
      }
    }
  }

  for (const filter of [search, sort]) filter.addEventListener("input", () => {
    limit = stockPageSize;
    renderStock();
  });
  amount.addEventListener("input", renderStock);
  host.addEventListener("click", event => {
    const control = event.target.closest("button");
    if (!control || control.disabled) return;
    if (control.dataset.saleOrder) {
      sellCards({ order: control.dataset.saleOrder, quantity: Number(control.dataset.quantity) }, control);
    } else if (control.dataset.inventorySell) {
      sellCards({ card: control.dataset.inventorySell, quantity: Number(control.dataset.quantity) }, control);
    } else if ("stockGrade" in control.dataset) {
      grade = control.dataset.stockGrade;
      limit = stockPageSize;
      renderStock();
      stockGrades.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    } else if (control.hasAttribute("data-stock-more")) {
      const firstNew = limit;
      limit += stockPageSize;
      renderStock();
      stockList.querySelectorAll("[data-taste-card]")[firstNew]?.focus({ preventScroll: true });
    }
  });
  renderStock();
  if (initialOrders) showOrders(initialOrders);
  else loadOrders();
  return latest => {
    if (selling || !host.isConnected) return;
    profile = latest;
    renderStock();
    loadOrders(false);
  };
}


export function mountCardLeaderboard(host, initialBoard, withGuide = false) {
  host.innerHTML = `<section class="panel taste-section">
    <div class="taste-section-head"><div><h2>排行榜</h2><p class="small muted">查看本周 PK 战绩和卡牌收藏进度。</p></div></div>
    <div class="taste-battle-modes" role="group" aria-label="排行类型">
      <button class="button" type="button" data-rank-view="battle" aria-pressed="true">本周 PK</button>
      <button class="button" type="button" data-rank-view="collection" aria-pressed="false">收藏排行</button>
    </div>
    <div data-rank-results aria-live="polite"></div>
    ${withGuide ? '<div class="taste-guide-finish"><button class="button primary" type="button" data-guide-action="finish" hidden>完成指引</button></div>' : ""}
  </section>`;
  const results = host.querySelector("[data-rank-results]");
  let mode = "battle";
  let data = initialBoard;
  let loading = false;

  function render() {
    if (!data) return;
    results.setAttribute("data-rank-loaded", "");
    const pk = mode === "battle";
    const rows = data[mode];
    const description = pk ?
      `本周从 ${data.week} 开始。人机和真人对局均计入，按胜场排序，胜场相同时败场少的排在前面。` :
      "按不同卡牌的数量排名。数量相同时，S 级卡更多的玩家排在前面。";
    results.innerHTML = `<p class="small muted">${esc(description)}</p>
      ${rows.length ? `<ol class="taste-ranking">${rows.map((row, index) => `<li>
        <span class="taste-rank-number">${index + 1}</span><span><strong>${esc(row.username)}</strong>
        ${pk ? "" : `<small>${row.rare} 张 S 级</small>`}</span>
        <strong>${pk ? `赢 ${row.wins} · 败 ${row.losses}` : `${row.score} 张`}</strong></li>`).join("")}</ol>` :
        '<p class="taste-empty muted">榜单暂无记录。</p>'}`;
  }

  async function load(showLoading = true) {
    if (loading) return;
    loading = true;
    if (showLoading) results.innerHTML = '<p class="small muted" role="status">正在加载排行…</p>';
    try {
      const latest = await api("/api/cards/leaderboard");
      if (host.isConnected && (showLoading || JSON.stringify(data) !== JSON.stringify(latest))) {
        data = latest;
        render();
      }
    } catch (error) {
      if (showLoading && host.isConnected) results.innerHTML = `<p class="form-message" role="status">${esc(error.message)}</p>
        <button class="button" type="button" data-rank-retry>重试</button>`;
    } finally {
      loading = false;
    }
  }

  host.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-rank-retry")) {
      load();
      return;
    }
    if (!button.dataset.rankView) return;
    mode = button.dataset.rankView;
    for (const control of host.querySelectorAll("[data-rank-view]")) {
      control.setAttribute("aria-pressed", String(control === button));
    }
    render();
  });
  if (data) render();
  else load();
  return () => load(false);
}
