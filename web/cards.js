import { dragonReaction } from "./dragon-guide.js";
import { analytics } from "./analytics.js";
import { loginLink } from "./account.js";
import { animateEntrance, announceCardActivity, api, displayDate, esc, openCardActivityChannel, toast, uuid } from "./common.js";
import { dishIllustration, dishShareArtwork } from "./dish-images.js";
import { icon } from "./icons.js";
import { mountCardBuyback, mountCardLeaderboard } from "./card-market.js";
import { cardGuidePrompt, mountCardGuide } from "./card-guide.js";
import { openSharePoster } from "./share.js";

const tabs = [
  ["draw", "抽卡"], ["collection", "卡牌图鉴"], ["battle", "PK 对战"], ["market", "卡牌回收"], ["rank", "排行榜"],
];
const outcomes = { win: "获胜", loss: "落败", tie: "平局" };
const pageSize = 24;
const pendingRequests = new Map();
const loadingView = '<div class="taste-loader" role="status"><span class="taste-loader-ring" aria-hidden="true"></span><span>加载中…</span></div>';

async function charge(user, action, body) {
  const key = `${user.id}:${action}`;
  const signature = JSON.stringify(action === "draw" ? { count: body.count, pack: body.pack } : body);
  const previous = pendingRequests.get(key);
  const requestId = previous?.signature === signature ? previous.requestId : uuid();
  pendingRequests.set(key, { signature, requestId });
  try {
    const result = await api(`/api/cards/${action}`, { ...body, requestId });
    pendingRequests.delete(key);
    return result;
  } catch (error) {
    if (error.status && error.status < 500) pendingRequests.delete(key);
    throw error;
  }
}

function face(card, quantity) {
  return `<span class="taste-card grade-${card.grade.toLowerCase()}">
    <span class="taste-card-art">${card.dish ? dishIllustration(card.dish) : '<span class="taste-card-seal" aria-hidden="true">味</span>'}
      <span class="taste-card-grade" aria-label="${card.grade} 级">${card.grade}</span>
    </span>
    <span class="taste-card-copy"><strong>${esc(card.name)}</strong>
      <span class="taste-card-meta"><span>${esc(card.dish?.province ?? "档案已下架")}</span><span>战力 <b>${card.power}</b></span></span>
      ${quantity ? `<span class="taste-card-quantity">已拥有 ×${quantity}</span>` : ""}
    </span>
  </span>`;
}

function pack() {
  return `<span class="taste-pack" aria-hidden="true"><span class="taste-pack-rim"></span>
    <span class="taste-pack-orbit"></span>
    <img src="/assets/logo.svg?v=3" alt="" width="88" height="88">
    <span class="taste-pack-title">寻味非遗</span><span class="taste-pack-label">风味卡包</span>
  </span>`;
}

export function mountCards(main, user, params, dishes, customs) {
  main.innerHTML = `<div class="wrap page taste-page">
    <header class="taste-heading">
      <span class="dragon-banner" data-dragon="foil" aria-hidden="true"></span>
      <div><h1>风味卡牌</h1><p class="subtitle">从饮食非遗档案中集卡，再用你的卡组来一场战力对决。</p>
      <div class="actions taste-heading-actions">
        <a class="button primary" data-card-sign-in hidden>登录集卡</a>
        <button class="text-link taste-guide-entry" type="button" data-guide-action="start" hidden>玩法指引</button>
        <button class="button" type="button" data-share-cards="${tabs.some(([id]) => id === params.get("tab")) ? esc(params.get("tab")) : "draw"}">${icon("share", { size: 16 })} 分享风味卡牌</button>
      </div></div>
      <div class="taste-wallet" data-wallet aria-label="我的卡牌账户" hidden></div>
    </header>
    <nav class="taste-tabs" aria-label="风味卡牌导航">${tabs.map(([id, label]) =>
      `<a href="#cards?tab=${id}" data-taste-tab="${id}">${label}</a>`).join("")}</nav>
    <p class="taste-invitation panel" data-invitation role="status" hidden></p>
    <section data-taste-panel aria-busy="true">${loadingView}</section>
    <dialog class="taste-dialog" aria-labelledby="taste-dialog-title">
      <div class="taste-dialog-head"><h2 id="taste-dialog-title" tabindex="-1"></h2>
        <span class="dragon-mini" data-dragon="foil" aria-hidden="true"></span>
        <form method="dialog"><button type="submit" class="icon-button" aria-label="关闭">${icon("close", { size: 19 })}</button></form>
      </div><div data-taste-dialog-content></div>
    </dialog>
  </div>`;
  const root = main.firstElementChild;
  const panel = root.querySelector("[data-taste-panel]");
  const dialog = root.querySelector("dialog");
  const dialogTitle = dialog.querySelector("h2");
  const dialogContent = dialog.querySelector("[data-taste-dialog-content]");
  const dialogClose = dialog.querySelector("button");
  const invitation = root.querySelector("[data-invitation]");
  const guideEntry = root.querySelector('[data-guide-action="start"]');
  const wallet = root.querySelector("[data-wallet]");
  const guestSignIn = root.querySelector("[data-card-sign-in]");
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let tab = tabs.some(([id]) => id === params.get("tab")) ? params.get("tab") : "draw";
  const poses = { draw: "foil", collection: "book", battle: "hop", market: "abacus", rank: "trophy" };
  const guide = root.querySelector(".taste-heading [data-dragon]");
  guide.dataset.dragon = poses[tab];
  let trigger;
  let data;
  let cards;
  let profile;
  let renderedProfile;
  let selected = [];
  let deckEdited = false;
  let collectionPage = 1;
  let latestDate = "";
  let latestOnly = params.get("latest") === "1" && !params.has("dish") && !params.has("card");
  let exactDish = dishes.get(params.get("dish"));
  let filter = { term: (exactDish?.name ?? params.get("q") ?? "").slice(0, 80), grade: "", owned: params.get("owned") === "1" };
  let battlePending = false;
  let resultPending = false;
  let deckPending = false;
  let checkingPackFor = -1;
  let tabSyncing = false;
  let tabRevision = 0;
  let panelTransition;
  let profileRevision = 0;
  let profileRead = 0;
  let pendingWrite = Promise.resolve();
  let refreshing = false;
  let refreshAgain = false;
  let refreshMarket;
  let refreshRank;
  let status = "";
  let deckStatus = "";
  let guidePending = false;
  let sharedPreview = false;
  // Progress may exist from an older automatic tour. Show it only on an explicit start/resume.
  let guidePaused = true;
  const tour = mountCardGuide(root, dialog, () => guidePaused || sharedPreview ? null : cardGuidePrompt({
    guide: profile?.guide, tab, dialog, root, panel, syncing: tabSyncing,
    drawn: profile ? Object.keys(profile.owned).length : 0,
    deckReady: selected.length === data?.deckSize,
    packBusy: checkingPackFor === tabRevision, battleBusy: battlePending,
  }), guideAction);

  function openDialog(title, html, from) {
    trigger = from;
    dialogTitle.textContent = title;
    dialogContent.innerHTML = html;
    const portrait = dialog.querySelector(".taste-dialog-head [data-dragon]");
    portrait.hidden = Boolean(dialogContent.querySelector(".dragon-reaction"));
    portrait.dataset.dragon = tab === "battle" ? "trophy" : "foil";
    if (!dialog.open) dialog.showModal();
    if (!tour.refresh()) dialogTitle.focus({ preventScroll: true });
  }
  dialog.addEventListener("close", () => {
    sharedPreview = false;
    if (!tour.refresh() && trigger?.isConnected) trigger.focus({ preventScroll: true });
    refreshVisibleCards();
  });
  dialog.addEventListener("cancel", event => { if (resultPending) event.preventDefault(); });

  function applyProfile(latest) {
    if (latest?.guide?.step === 2 && profile?.guide?.step !== 2) {
      selected = latest.guide.deck;
    }
    profile = latest;
    profileRevision++;
    selected = selected.filter(id => latest?.owned[id]);
  }

  async function syncProfile() {
    await pendingWrite;
    if (!root.isConnected) return;
    const request = ++profileRead;
    const version = profileRevision;
    const { profile: latest } = await api("/api/cards/profile");
    if (root.isConnected && request === profileRead && version === profileRevision) {
      applyProfile(latest);
      return true;
    }
    return false;
  }

  function writeProfile(action, body) {
    const operation = pendingWrite.then(async () => {
      const result = ["daily", "deck", "guide"].includes(action)
        ? await api(`/api/cards/${action}`, body)
        : await charge(user, action, body);
      if (root.isConnected) applyProfile(result.profile);
      announceCardActivity(user.id);
      return result;
    });
    // A rejected action must not prevent subsequent account updates.
    pendingWrite = operation.catch(() => {});
    return operation;
  }

  async function syncAfterConflict(error) {
    if (error.status !== 409 && error.status !== 403) return false;
    try {
      return await syncProfile();
    } catch {
      return false;
    }
  }

  function refreshWallet() {
    wallet.hidden = !profile;
    guestSignIn.hidden = Boolean(profile);
    if (!profile) {
      guestSignIn.href = loginLink();
      return;
    }
    guestSignIn.removeAttribute("href");
    if (!wallet.querySelector("[data-wallet-draws]")) {
      wallet.innerHTML = `<span><strong data-wallet-draws></strong>抽卡次数</span>
        <a href="#cards?tab=collection&owned=1" data-owned-link><strong data-wallet-owned></strong>库存卡牌</a>
        <a href="#cards?tab=market" data-taste-tab="market"><strong data-wallet-points></strong>寻味积分</a>`;
    }
    for (const [field, value] of [
      ["draws", profile.wallet.draws],
      ["owned", Object.keys(profile.owned).length],
      ["points", profile.points],
    ]) {
      const output = wallet.querySelector(`[data-wallet-${field}]`);
      if (output.textContent !== String(value)) output.textContent = value;
    }
  }

  function cardButton(id) {
    const card = cards.get(id);
    return card ? `<button class="taste-card-button" type="button" data-taste-card="${esc(id)}" aria-haspopup="dialog"
      aria-label="${esc(card.name)}，${card.grade} 级，战力 ${card.power}">
      ${face(card, profile?.owned[id])}</button>` : "";
  }

  function cardShareButton(id) {
    const card = cards.get(id);
    return card ? `<button class="button taste-card-share" type="button" data-share-card="${esc(id)}"
      aria-label="分享${esc(card.name)} ${esc(card.grade)} 级卡牌">${icon("share", { size: 14 })}<span>分享卡牌</span></button>` : "";
  }

  function shareableCard(id) {
    return `<div class="taste-shareable-card">${cardButton(id)}${cardShareButton(id)}</div>`;
  }

  function signIn() {
    return `<a class="button primary" href="${esc(loginLink())}">登录 / 注册</a>`;
  }

  function ordinaryCost(count) {
    const tickets = Math.min(profile.wallet.draws, count);
    return { tickets, points: (count - tickets) * data.economy.drawCost };
  }

  function drawBudgetNote() {
    const { tickets, points } = ordinaryCost(data.economy.bundleSize);
    return `本次十连需 ${tickets} 次抽卡机会和 ${points} 积分。`;
  }

  function recentDraws() {
    return `<section class="panel taste-section" data-recent-draws>
      <div class="taste-section-head"><h2>最近抽卡</h2>${profile.draws.length ? '<a class="text-link" href="#cards?tab=collection&owned=1" data-owned-link>查看我的卡牌</a>' : ""}</div>
      ${profile.draws.length ? `<ol class="taste-history">${profile.draws.map((draw, index) => `<li>
        <button class="taste-history-row" type="button" data-draw-history="${index}"><span>${draw.pack === "select" ? "精选包 · " : ""}${draw.cards.map(id => esc(cards.get(id)?.name ?? "未知卡牌")).join("、")}</span>
        <time datetime="${esc(draw.createdAt)}">${esc(displayDate(draw.createdAt))}</time></button></li>`).join("")}</ol>` :
        '<p class="muted">开启第一包后，卡牌会出现在这里。</p>'}
    </section>`;
  }

  function drawPage() {
    const odds = data.tiers.map(({ grade, chance }) =>
      `<span class="taste-odds-item"><b class="grade-${grade.toLowerCase()}">${grade}</b>${chance}%</span>`).join("");
    const { drawCost, bundleSize } = data.economy;
    return `<section class="taste-draw" aria-labelledby="taste-draw-title">
      <div class="taste-draw-copy">
        <h2 id="taste-draw-title">打开一包<br>山河风味。</h2>
        <p>${data.projects.length} 个饮食非遗项目，每项 B / A / S 三种卡面，共 ${(data.projects.length * data.tiers.length).toLocaleString("zh-CN")} 张卡。每张卡拥有独立战力。</p>
        <div class="taste-odds" aria-label="单张稀有度概率">${odds}</div>
        <div class="actions taste-draw-actions">${profile ?
          `<button class="button" type="button" data-open-pack="1" ${ordinaryCost(1).points > profile.points ? "disabled" : ""}>单抽</button>
           <button class="button primary" type="button" data-open-pack="${bundleSize}"
             ${ordinaryCost(bundleSize).points > profile.points ? "disabled" : ""}>十连抽</button>`
          : signIn()}</div>
        <p class="taste-draw-note">普通卡包每张 ${drawCost} 积分，优先抵扣抽卡次数。</p>
        <p class="taste-draw-note" data-draw-budget-note>${profile ? drawBudgetNote() :
          `登录即有 ${data.starter.draws} 次抽卡和 ${data.economy.starter} 寻味积分。`}</p>
      </div>
      <div class="taste-pack-stage">${pack()}</div>
    </section>
    <div class="taste-economy-grid">
      <section class="panel taste-section taste-economy-offer">
        <div><h2>风味精选包</h2><p>每包 1 张，只含 A、S 级卡。A 级 ${data.economy.selectTiers[0].chance}%，S 级 ${data.economy.selectTiers[1].chance}%。</p></div>
        ${profile ? `<button class="button primary" type="button" data-open-pack="1" data-pack-kind="select" ${profile.points < data.economy.selectCost ? "disabled" : ""}>
          ${data.economy.selectCost} 积分开包</button>` : signIn()}
      </section>
      <section class="panel taste-section taste-economy-offer">
        <div><h2 tabindex="-1">每日签到</h2><p>领取 ${data.economy.daily} 寻味积分和 1 次抽卡。每天北京时间 0 点刷新。</p></div>
        ${profile ? `<button class="button" type="button" data-claim-card-daily ${profile.dailyClaimed ? "disabled" : ""}>${profile.dailyClaimed ? "今日已签到" : "签到领奖"}</button>` : signIn()}
      </section>
    </div>
    <section class="panel taste-section" aria-labelledby="taste-earn">
      <div class="taste-section-head"><div><h2 id="taste-earn">获取抽卡次数</h2><p class="small muted">每次达成可获得 1 次抽卡。</p></div></div>
      <div class="taste-earn-grid">
        <div><h3>赢下一场 PK</h3><p>战胜玩家或人机即可获得抽卡次数。</p>
          <a class="text-link" href="#cards?tab=battle" data-taste-tab="battle">去匹配对手 ${icon("chevronRight", { size: 14 })}</a></div>
        <div><h3>发表评价</h3><p>在图谱或工坊首次发表评分或评论，每天最多领取 ${data.reviewLimit} 次。</p>
          <a class="text-link" href="#atlas">去美食图谱 ${icon("chevronRight", { size: 14 })}</a></div>
        <div><h3>分享集卡馆</h3><p>另一位登录用户打开你的分享链接后到账，每天最多领取 1 次。</p>
          ${profile ? `<div class="actions"><button class="button" type="button" data-share-cards>分享集卡馆</button>
            <button class="button" type="button" data-refresh-cards>刷新次数</button></div>` :
            `<a class="text-link" href="${esc(loginLink())}">登录后分享</a>`}</div>
      </div>
    </section>
    ${profile ? recentDraws() : ""}`;
  }

  function results() {
    const needle = filter.term.trim().toLowerCase();
    const all = [...cards.values()].filter(card => (card.available || profile?.owned[card.id]) &&
      (!latestOnly || card.dish?.archiveDate === latestDate) &&
      (!filter.grade || filter.grade === card.grade) && (!filter.owned || profile?.owned[card.id]) &&
      (exactDish ? card.dish?.id === exactDish.id : !needle ||
        [card.name, card.dish?.province, card.dish?.city, card.dish?.category, card.dish?.registry?.title,
          ...(card.dish?.ingredients ?? []), ...(card.dish?.techniques ?? []),
          ...(card.dish?.searchTerms ?? [])].join(" ").toLowerCase().includes(needle)));
    const pages = Math.max(1, Math.ceil(all.length / pageSize));
    collectionPage = Math.max(1, Math.min(collectionPage, pages));
    const shown = all.slice((collectionPage - 1) * pageSize, collectionPage * pageSize);
    const owned = profile ? all.filter(card => profile.owned[card.id]).length : 0;
    panel.querySelector("[data-card-results]").innerHTML = `<p class="small muted" role="status">${latestOnly ? esc(latestDate) + " 收录 · " : ""}共 ${all.length} 张卡牌${profile ? " · 已收集 " + owned + " 种" : ""}</p>
      ${shown.length ? `<div class="taste-grid">${shown.map(card => profile?.owned[card.id] ? shareableCard(card.id) : cardButton(card.id)).join("")}</div>` :
        '<p class="panel taste-empty">没有符合条件的卡牌。</p>'}
      ${pages > 1 ? `<nav class="actions taste-pagination" aria-label="图鉴分页">
        <button class="button" type="button" data-card-page="${collectionPage - 1}" ${collectionPage === 1 ? "disabled" : ""}>上一页</button>
        <span class="small muted">${collectionPage} / ${pages}</span>
        <button class="button" type="button" data-card-page="${collectionPage + 1}" ${collectionPage === pages ? "disabled" : ""}>下一页</button>
      </nav>` : ""}`;
  }

  function collectionPageView() {
    return `<div class="taste-section-head"><div><h2 tabindex="-1" data-collection-title>卡牌图鉴</h2><p class="small muted">按名称、地区或等级找卡，点击卡面查看详情。</p></div></div>
    <div class="taste-filters">
      <label>搜索卡牌<input class="input" type="search" data-card-search maxlength="80" value="${esc(filter.term)}" placeholder="菜名、节日、食材或地区"></label>
      <label>卡牌等级<select class="input" data-card-grade>
        <option value="">全部等级</option>${data.tiers.map(({ grade }) =>
          `<option value="${grade}" ${filter.grade === grade ? "selected" : ""}>${grade} 级</option>`).join("")}
      </select></label>
      ${latestDate ? `<label>收录范围<select class="input" data-card-batch>
        <option value="all">全部档案</option><option value="latest" ${latestOnly ? "selected" : ""}>最新一批</option>
      </select></label>` : ""}
      ${profile ? `<label class="taste-owned-toggle"><input type="checkbox" data-card-owned ${filter.owned ? "checked" : ""}>仅看已拥有</label>` : ""}
    </div><div data-card-results></div>`;
  }

  function totals(ids) {
    return ids.reduce((sum, id) => sum + (cards.get(id)?.power ?? 0), 0);
  }

  function strongestDeck() {
    return Object.keys(profile.owned).filter(id => cards.has(id))
      .sort((a, b) => cards.get(b).power - cards.get(a).power).slice(0, data.deckSize);
  }

  function battlePage() {
    if (!profile) return `<section class="panel taste-section taste-empty"><h2>PK 对战</h2>
      <p>双方各出 ${data.deckSize} 张不同的卡牌，战力总和高的一方获胜。登录后可出战或发布守擂卡组。</p>${signIn()}</section>`;
    const owned = Object.keys(profile.owned).filter(id => cards.has(id));
    if (profile.guide?.step !== 1 && !deckEdited && !selected.length && owned.length >= data.deckSize) selected = strongestDeck();
    const choices = owned.filter(id => !selected.includes(id)).sort((a, b) => cards.get(b).power - cards.get(a).power);
    const ready = selected.length === data.deckSize;
    const defense = profile.defense.length > 0;
    return `<section class="panel taste-section taste-match" aria-labelledby="taste-fight-title">
      <div class="taste-match-copy"><h2 id="taste-fight-title">匹配对手</h2>
        <p class="small muted">随机匹配实力接近的真人或人机对手。三张卡的战力总和决定胜负。</p>
        <p class="small muted">${ready ? "每次获胜得 1 次抽卡，PK 不限次数。" : `选满 ${data.deckSize} 张卡即可开始匹配。`}</p>
      </div>
      <div class="actions taste-match-actions"><button class="button primary" type="button" data-start-battle
        ${ready && !battlePending ? "" : "disabled"}>${battlePending ? "匹配中…" : "开始匹配"}</button>
        <a class="text-link" href="#cards?tab=rank" data-taste-tab="rank">查看排行</a>
        <button class="button" type="button" data-share-cards="battle">${icon("share", { size: 16 })} 分享 PK 玩法</button>
      </div>
      <p class="small form-message ${battlePending ? "taste-matching" : ""}" data-battle-status role="status">${battlePending ? "正在匹配实力接近的对手…" : esc(status)}</p>
    </section>
    <div class="taste-arena">
      <section class="panel taste-section taste-deck" aria-labelledby="taste-deck-title">
        <div class="taste-section-head"><div><h2 id="taste-deck-title">出战卡组</h2>
          <p class="small muted">已选 ${selected.length} / ${data.deckSize} 张</p></div>
          <output class="taste-deck-total"><span class="small muted">总战力</span>
            <strong class="taste-total">${totals(selected)}</strong></output></div>
        <div class="taste-slots">${Array.from({ length: data.deckSize }, (_, index) => selected[index] ?
          `<div class="taste-slot">${cardButton(selected[index])}
            <button type="button" class="button taste-remove" data-remove-card="${index}">移出</button></div>` :
          '<div class="taste-slot taste-slot-empty"><span aria-hidden="true">+</span><span>空卡位</span></div>').join("")}</div>
        ${owned.length >= data.deckSize ? `<div class="taste-deck-controls">
          <label>添加卡牌<select class="input" data-deck-option ${ready ? "disabled" : ""}><option value="">从已拥有的卡牌中选择</option>
            ${choices.map(id => {
              const card = cards.get(id);
              return `<option value="${esc(id)}">${esc(card.name)} · ${card.grade} · ${card.power}</option>`;
            }).join("")}
          </select></label>
          <button class="button" type="button" data-best-deck>一键选最强</button>
          ${profile.guide?.step === 1 ? `<button class="button primary" type="button" data-guide-action="deck"
            ${ready ? "" : "disabled"}>确认出战卡组</button>` : ""}
        </div>` : `<p class="muted">集齐 ${data.deckSize} 张不同的卡牌即可出战。<a class="text-link" href="#cards?tab=draw" data-taste-tab="draw">去抽卡</a></p>`}
      </section>
      <section class="panel taste-section taste-guard" aria-labelledby="taste-guard-title">
          <h2 id="taste-guard-title">守擂设置</h2><p class="small muted">${defense ?
            `已发布 · ${profile.defense.map(id => esc(cards.get(id)?.name ?? "未知卡牌")).join("、")} · 总战力 ${totals(profile.defense)}` :
            "发布当前出战卡组后，其他玩家可以匹配到这组卡。离线也能守擂。"}</p>
          <div class="actions"><button class="button" type="button" data-defense="publish" ${ready && !deckPending ? "" : "disabled"}>${defense ? "更新守擂卡组" : "发布守擂卡组"}</button>
          ${defense ? `<button class="button" type="button" data-defense="remove" ${deckPending ? "disabled" : ""}>取消守擂</button>` : ""}</div>
          <p class="small form-message" data-guard-status role="status">${esc(deckStatus)}</p>
      </section>
    </div>
    <section class="panel taste-section"><div class="taste-section-head"><h2>最近对战</h2></div>
      ${profile.battles.length ? `<ol class="taste-history">${profile.battles.map((result, index) => `<li>
        <button class="taste-history-row" type="button" data-battle-history="${index}">
          <span><b class="taste-outcome ${result.result}">${outcomes[result.result]}</b> 对阵 ${esc(result.opponent.name)}</span>
          <span>${result.player.total} : ${result.opponent.total}</span><time datetime="${esc(result.createdAt)}">${esc(displayDate(result.createdAt))}</time>
        </button></li>`).join("")}</ol>` : '<p class="muted">完成一场 PK 后，这里会出现比分和出战卡组。</p>'}
    </section>`;
  }

  function showPanel(preloaded) {
    root.querySelector(".taste-heading-actions [data-share-cards]").dataset.shareCards = tab;
    for (const link of root.querySelectorAll(".taste-tabs a")) {
      if (link.dataset.tasteTab === tab) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    if (!data || tabSyncing) return;
    renderedProfile = profile;
    refreshMarket = undefined;
    refreshRank = undefined;
    refreshWallet();
    panel.removeAttribute("aria-busy");
    panel.style.removeProperty("min-height");
    if (tab === "market" || tab === "rank") {
      const host = document.createElement("div");
      host.className = "taste-module";
      panel.replaceChildren(host);
      if (tab === "rank") refreshRank = mountCardLeaderboard(host, preloaded, Boolean(profile));
      else refreshMarket = mountCardBuyback(host, {
        cards, cardButton: shareableCard, profile, economy: data.economy, initialOrders: preloaded?.orders,
        initialSort: profile?.guide?.step === 3 && !guidePaused ? "power-low" : "grade",
        charge: writeProfile,
        async readProfile() {
          await syncProfile();
          return profile;
        },
        onProfile() {
          if (!root.isConnected) return;
          if (tab === "market" && panel.contains(host)) {
            renderedProfile = profile;
            refreshWallet();
            renderGuide();
          }
          else showPanel();
        },
      });
    } else {
      panel.innerHTML = tab === "draw" ? drawPage() : tab === "collection" ? collectionPageView() : battlePage();
      if (tab === "collection") results();
    }
    renderGuide();
  }

  function renderGuide() {
    const active = !guidePaused && profile?.guide?.step < 5;
    guideEntry.hidden = !profile || active;
    guideEntry.textContent = profile?.guide?.step < 5 ? "继续玩法指引" : "玩法指引";
    const finish = panel.querySelector('[data-guide-action="finish"]');
    if (finish) finish.hidden = !active || profile?.guide?.step !== 4;
    const deck = panel.querySelector('[data-guide-action="deck"]');
    if (deck) deck.hidden = !active || profile?.guide?.step !== 1;
    tour.refresh();
  }

  async function guideAction(action, button) {
    if (!profile || guidePending) return;
    if (action === "pause") {
      guidePaused = true;
      renderGuide();
      (dialog.open ? dialogClose : guideEntry).focus({ preventScroll: true });
      return;
    }
    if (action === "start" && profile.guide?.step < 5) {
      guidePaused = false;
      renderGuide();
      return;
    }
    guidePending = true;
    if (button) button.disabled = true;
    try {
      await writeProfile("guide", { action, ...(action === "deck" ? { cards: selected } : {}) });
      if (!root.isConnected) return;
      if (action === "start") {
        guidePaused = false;
        if (!tabSyncing) showPanel();
      }
      if (action === "finish") toast("玩法指引已完成");
    } catch (error) {
      if (root.isConnected) toast(error.message);
    } finally {
      guidePending = false;
      if (button?.isConnected) button.disabled = false;
      if (root.isConnected) {
        renderGuide();
        if ((action === "finish" || action === "skip") && !guideEntry.hidden && !dialog.open) guideEntry.focus({ preventScroll: true });
      }
    }
  }

  async function refreshVisibleCards() {
    if (!root.isConnected || !data || tabSyncing || panel.querySelector("[data-tab-retry]") || document.visibilityState !== "visible" ||
        resultPending || battlePending || deckPending || dialog.open || checkingPackFor === tabRevision) return;
    if (refreshing) {
      refreshAgain = true;
      return;
    }
    if (!user && tab !== "rank") return;
    refreshing = true;
    const visit = tabRevision;
    const previous = renderedProfile;
    try {
      const updated = user && await syncProfile();
      if (!root.isConnected || visit !== tabRevision || tabSyncing || dialog.open ||
          checkingPackFor === tabRevision) return;
      if (tab === "rank") refreshRank?.();
      if (!updated || !profile || !previous) return;
      const ownedChanged = JSON.stringify(previous.owned) !== JSON.stringify(profile.owned);
      const defenseChanged = JSON.stringify(previous.defense) !== JSON.stringify(profile.defense);
      const budgetChanged = previous.points !== profile.points || previous.wallet.draws !== profile.wallet.draws;
      if (ownedChanged || budgetChanged) refreshWallet();
      if (tab === "draw") {
        if (budgetChanged && checkingPackFor !== tabRevision) {
          for (const button of panel.querySelectorAll("[data-open-pack]")) {
            const required = button.dataset.packKind === "select" ? data.economy.selectCost :
              ordinaryCost(Number(button.dataset.openPack)).points;
            button.disabled = required > profile.points;
          }
          panel.querySelector("[data-draw-budget-note]").textContent = drawBudgetNote();
        }
        if (previous.dailyClaimed !== profile.dailyClaimed) {
          const daily = panel.querySelector("[data-claim-card-daily]");
          daily.disabled = profile.dailyClaimed;
          daily.textContent = profile.dailyClaimed ? "今日已签到" : "签到领奖";
        }
        if (JSON.stringify(previous.draws) !== JSON.stringify(profile.draws)) {
          panel.querySelector("[data-recent-draws]").outerHTML = recentDraws();
        }
      } else if (tab === "collection" && ownedChanged) {
        results();
      } else if (tab === "market" && (ownedChanged || defenseChanged || previous.points !== profile.points)) {
        refreshMarket?.(profile);
      } else if (tab === "battle" && (ownedChanged || defenseChanged ||
          JSON.stringify(previous.battles) !== JSON.stringify(profile.battles))) {
        showPanel();
      }
      renderedProfile = profile;
      renderGuide();
    } catch {
      // The next visible refresh can recover without discarding the current view.
    } finally {
      refreshing = false;
      if (refreshAgain) {
        refreshAgain = false;
        refreshVisibleCards();
      }
    }
  }

  async function selectTab(next, owned = false) {
    if (!data) return;
    const visit = ++tabRevision;
    tabSyncing = true;
    tab = next;
    guide.dataset.dragon = poses[tab];
    if (tab === "collection") {
      filter.owned = owned && Boolean(profile);
      collectionPage = 1;
    }
    const invite = user ? null : params.get("invite");
    const query = new URLSearchParams({ tab });
    if (invite) query.set("invite", invite);
    else invitation.hidden = true;
    if (tab === "collection" && filter.owned) query.set("owned", "1");
    if (tab === "collection" && latestOnly) query.set("latest", "1");
    if (tab === "collection" && exactDish) query.set("dish", exactDish.id);
    else if (tab === "collection" && filter.term.trim()) query.set("q", filter.term.trim());
    history.replaceState(null, "", `#cards?${query}`);
    panelTransition?.cancel();
    panel.setAttribute("aria-busy", "true");
    panel.style.minHeight = `${panel.offsetHeight}px`;
    panel.innerHTML = loadingView;
    refreshMarket = undefined;
    refreshRank = undefined;
    showPanel();
    try {
      await pendingWrite;
      if (!root.isConnected || visit !== tabRevision) return;
      const sectionRequest = next === "rank" ? api("/api/cards/leaderboard") :
        next === "market" && user ? api("/api/cards/market") : undefined;
      const [, preloaded] = await Promise.all([user ? syncProfile() : undefined, sectionRequest]);
      if (!root.isConnected || visit !== tabRevision) return;
      tabSyncing = false;
      showPanel(preloaded);
      panelTransition = animateEntrance(panel, { opacity: .6 });
    } catch (error) {
      if (!root.isConnected || visit !== tabRevision) return;
      tabSyncing = false;
      panel.removeAttribute("aria-busy");
      panel.style.removeProperty("min-height");
      panel.innerHTML = `<div class="panel taste-empty" role="status"><p>${esc(error.message)}</p>
        <button class="button" type="button" data-tab-retry>重试</button></div>`;
      panel.querySelector("button").addEventListener("click", () => selectTab(next, owned));
    }
  }

  function drawResult(ids, { fresh = false } = {}) {
    // Keep the server's draw order. Space out small packs; the last of ten
    // starts after 1.26 s and the buttons stay usable throughout.
    const step = Math.min(460, Math.floor(1260 / Math.max(1, ids.length - 1)));
    return `${fresh && ids.length ? dragonReaction("foil", "笼笼：开出 " + ids.length + " 张风味卡。认光泽，也可以认卡面字母。") : ""}
      <div class="taste-reveal${ids.length > 3 ? " taste-reveal-batch" : ""}${fresh ? " is-fresh" : ""}" aria-label="卡牌揭晓">
        ${ids.map((id, index) => {
          const grade = cards.get(id)?.grade;
          const delay = fresh ? ` style="--reveal-delay:${index * step}ms"` : "";
          return `<div class="taste-foil-slot" data-foil-grade="${["B", "A", "S"].includes(grade) ? grade : ""}"${delay}>
            ${cardButton(id)}${cardShareButton(id)}
          </div>`;
        }).join("")}</div>
      ${ids.length > 1 ? `<div class="actions taste-share-draw"><button class="button" type="button" data-share-pack="${esc(ids.join(","))}">
        ${icon("share", { size: 16 })} 分享整次开包</button></div>` : ""}`;
  }

  function showCardDetail(card, from) {
    const price = data.economy?.buyback?.[card.grade];
    const owned = profile?.owned[card.id] ?? 0;
    const canSell = price && owned > (profile?.defense.includes(card.id) ? 1 : 0);
    const ownership = owned ? `已拥有 ${owned} 张` : card.available ? "可从风味卡包抽取" : "已停止发放";
    const variants = card.dish ? data.tiers.map(({ grade }) => cards.get(`${card.dish.id}:${grade}`)) : [];
    const grades = variants.map(variant => {
      const quantity = profile?.owned[variant.id] ?? 0;
      return `<button type="button" class="grade-${variant.grade.toLowerCase()}" data-taste-card="${esc(variant.id)}"
        aria-pressed="${variant.id === card.id}"><strong>${variant.grade} 级</strong> · ${variant.power}
        ${profile ? `<small>${quantity ? "已拥有 ×" + quantity : "未收集"}</small>` : ""}</button>`;
    }).join("");
    openDialog(card.name, `<div class="taste-detail-card">${face(card, owned)}</div>
      ${grades ? `<div class="taste-variants" role="group" aria-label="切换同款卡牌等级与战力">${grades}</div>` : ""}
      ${card.dish?.summary ? `<p class="taste-flavor small">${esc(card.dish.summary)}</p>` : ""}
      ${card.dish?.related ? `<p class="small muted">关联示例 · ${esc(card.dish.registry?.title || card.dish.title)}</p>` : ""}
      <div class="taste-detail-links"><p>${ownership}</p>
      ${card.dish?.verified === "待核实" ? '<p class="small muted">非遗认定待核实</p>' : ""}
      ${card.dish?.category === "饮食习俗" ? `<a class="text-link" href="#dish/${esc(card.dish.id)}">纪念卡 · 查看节日专题</a>` :
        card.dish ? `<a class="text-link" href="#dish/${esc(card.dish.id)}">查看非遗档案 ${icon("chevronRight", { size: 14 })}</a>
        <a class="text-link" href="#map/${esc(card.dish.id)}">地图定位 ${icon("chevronRight", { size: 14 })}</a>` : ""}
      ${params.get("invite") && !user ? `<a class="text-link" href="${esc(loginLink())}">登录支持分享者</a>` : ""}</div>
      <div class="actions taste-share-draw">${cardShareButton(card.id)}</div>
      ${canSell ? `<div class="taste-detail-sale"><span class="small muted">1 张 · +${price} 积分</span>
        <button class="button" type="button" data-sell-card="${esc(card.id)}">出售</button></div>` : ""}`, from);
  }

  function redrawCardDetail(id) {
    const previouslyFocused = trigger?.dataset.tasteCard;
    showPanel();
    const from = (previouslyFocused && panel.querySelector(`[data-taste-card="${CSS.escape(previouslyFocused)}"]`)) ||
      root.querySelector(`.taste-tabs [data-taste-tab="${tab}"]`);
    showCardDetail(cards.get(id), from);
  }

  async function sellFromDetail(button) {
    if (resultPending) return;
    resultPending = true;
    button.disabled = true;
    dialogClose.disabled = true;
    const id = button.dataset.sellCard;
    try {
      const result = await writeProfile("sell", { card: id, quantity: 1 });
      if (!root.isConnected) return;
      redrawCardDetail(id);
      toast(`已出售 1 张，寻味积分 +${result.earned}`);
    } catch (error) {
      if (await syncAfterConflict(error) && root.isConnected && dialog.open) redrawCardDetail(id);
      if (root.isConnected) toast(error.message);
    } finally {
      resultPending = false;
      dialogClose.disabled = false;
      button.disabled = false;
    }
  }

  function battleResult(result, repeat = false) {
    const details = [
      result.mode === "cpu" ? "人机对战" : "真人对战",
      result.result === "win" && result.winDraws ? `抽卡 +${result.winDraws}` : "",
      result.points ? `寻味积分 +${result.points}` : "",
    ].filter(Boolean);
    return `<p class="taste-result-score ${result.result}"><strong>${outcomes[result.result]}</strong>
      <span>${result.player.total} : ${result.opponent.total}</span></p>
      <p class="taste-result-credit small muted">${details.join(" · ")}</p>
      <div class="taste-result-lineups">${[result.player, result.opponent].map(side => `<section>
        <h3>${esc(side.name)}</h3>
        <ul>${side.cards.map(id => {
          const card = cards.get(id);
          return card ? `<li><b class="grade-${card.grade.toLowerCase()}">${card.grade}</b><span>${esc(card.name)}</span><strong>${card.power}</strong></li>` : "";
        }).join("")}</ul>
      </section>`).join("")}</div>
      ${repeat ? `<div class="taste-result-repeat">
        <button type="button" class="button primary" data-repeat-battle ${selected.length === data.deckSize ? "" : "disabled"}>再玩一局</button>
        <p class="small form-message" role="status" data-repeat-status>${selected.length === data.deckSize ? "" : "请选择三张卡牌后继续。"}</p>
      </div>` : ""}`;
  }

  async function openPack(count, button, kind) {
    const visit = tabRevision;
    if (checkingPackFor === visit || resultPending) return;
    checkingPackFor = visit;
    button.disabled = true;
    try {
      await syncProfile();
    } catch (error) {
      if (root.isConnected && visit === tabRevision) toast(error.message);
      return;
    } finally {
      if (checkingPackFor === visit) checkingPackFor = -1;
      button.disabled = false;
    }
    if (!root.isConnected || visit !== tabRevision) return;
    const special = kind === "select";
    const cost = special ? { tickets: 0, points: data.economy.selectCost } : ordinaryCost(count);
    showPanel();
    if (cost.points > profile.points) {
      toast("寻味积分不足");
      return;
    }
    const from = special ? panel.querySelector('[data-pack-kind="select"]') :
      panel.querySelector(`[data-open-pack="${count}"]:not([data-pack-kind])`);
    const payment = [cost.tickets ? `${cost.tickets} 次抽卡机会` : "", cost.points ? `${cost.points} 寻味积分` : ""]
      .filter(Boolean).join(" + ");
    openDialog(special ? "开启风味精选包" : count === 1 ? "开启风味卡包" : "开启十连风味卡包",
      `<div class="taste-opening"><div class="taste-swipe-pack">${pack()}</div>
       <p>消耗 ${payment}</p>
       <button class="button primary" type="button" data-reveal="${count}" data-pack-kind="${kind}" data-draw-budget="${cost.points}">撕开卡包</button>
       <p class="small muted">也可以左右滑动卡包</p><p class="small form-message" role="status"></p></div>`, from);
    const swipe = dialogContent.querySelector(".taste-swipe-pack");
    const opener = dialogContent.querySelector("[data-reveal]");
    let start;
    swipe.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0 || resultPending) return;
      start = event.clientX;
      swipe.setPointerCapture(event.pointerId);
    });
    swipe.addEventListener("pointercancel", () => { start = undefined; });
    swipe.addEventListener("pointerup", event => {
      if (start !== undefined && Math.abs(event.clientX - start) > 46) reveal(count, opener, kind);
      start = undefined;
    });
  }

  function animatePackTear() {
    const opening = dialogContent.querySelector(".taste-opening");
    if (!opening || motion.matches || document.documentElement.dataset.backgroundMotion === "off") return Promise.resolve();
    const cardPack = opening.querySelector(".taste-pack");
    if (!cardPack?.animate) return Promise.resolve();
    opening.classList.add("is-tearing");
    const animation = cardPack.animate([
      {transform:"rotate(-5deg) scale(.98)",opacity:1},
      {transform:"rotate(3deg) scale(1.05)",opacity:1,offset:.38},
      {transform:"rotate(4deg) scale(1.12)",opacity:0},
    ],{duration:400,easing:"cubic-bezier(.25,.78,.3,1)",fill:"forwards"});
    return animation.finished.catch(()=>{});
  }

  async function reveal(count, opener, kind) {
    if (resultPending) return;
    resultPending = true;
    opener.disabled = true;
    dialogClose.disabled = true;
    const message = dialogContent.querySelector("[role=status]");
    message.textContent = "正在打开卡包…";
    try {
      const result = await writeProfile("draw", { count, pack: kind, maxPoints: Number(opener.dataset.drawBudget) });
      if (!root.isConnected) return;
      analytics.action("cards_draw", user);
      await animatePackTear();
      if (!root.isConnected) return;
      showPanel();
      const repeat = kind === "select" ? '[data-open-pack][data-pack-kind="select"]' : `[data-open-pack="${count}"]:not([data-pack-kind])`;
      openDialog("开包结果", drawResult(result.cards, { fresh: true }), panel.querySelector(`${repeat}:enabled`) ??
        root.querySelector('[data-taste-tab="collection"]'));
    } catch (error) {
      message.textContent = error.message;
      if (error.status === 409 && root.isConnected) {
        try {
          await syncProfile();
          if (root.isConnected) {
            dialog.close();
            showPanel();
            toast(error.message);
          }
        } catch {
          // Keep the original error and the open-pack controls available for retry.
        }
      }
    } finally {
      resultPending = false;
      opener.disabled = false;
      dialogClose.disabled = false;
    }
  }

  async function fight(from) {
    if (battlePending || !profile || tab !== "battle" || selected.length !== data.deckSize) return;
    battlePending = true;
    const repeatMessage = from.hasAttribute("data-repeat-battle") ? dialogContent.querySelector("[data-repeat-status]") : null;
    from.disabled = true;
    from.textContent = "匹配中…";
    panel.querySelector("[data-start-battle]").disabled = true;
    const message = panel.querySelector("[data-battle-status]");
    message.classList.add("taste-matching");
    message.textContent = "正在匹配实力接近的对手…";
    if (repeatMessage) repeatMessage.textContent = message.textContent;
    status = "";
    try {
      const result = await writeProfile("battle", { cards: [...selected] });
      if (!root.isConnected) return;
      if (tab !== "battle" || tabSyncing) {
        if (tab === "draw" && !dialog.open) showPanel();
        else refreshWallet();
        toast("PK 已完成，可在最近对战查看结果");
        return;
      }
      battlePending = false;
      showPanel();
      openDialog("PK 结果", battleResult(result.battle, true), panel.querySelector("[data-start-battle]:enabled"));
    } catch (error) {
      status = error.message;
      if (await syncAfterConflict(error) && root.isConnected && tab === "battle" && !tabSyncing) showPanel();
      if (repeatMessage?.isConnected) repeatMessage.textContent = status;
    } finally {
      battlePending = false;
      if (repeatMessage?.isConnected) {
        from.textContent = "再玩一局";
        from.disabled = selected.length !== data.deckSize;
      }
      if (root.isConnected && tab === "battle" && !tabSyncing) {
        const control = panel.querySelector("[data-start-battle]");
        control.textContent = "开始匹配";
        control.disabled = selected.length !== data.deckSize;
        const message = panel.querySelector("[data-battle-status]");
        message.classList.remove("taste-matching");
        message.textContent = status;
      }
    }
  }

  async function defense(publish) {
    if (deckPending) return;
    deckPending = true;
    panel.querySelectorAll("[data-defense]").forEach(button => { button.disabled = true; });
    try {
      await writeProfile("deck", { cards: publish ? [...selected] : [] });
      deckStatus = publish ? "守擂卡组已发布" : "已取消守擂";
      if (root.isConnected) toast(deckStatus);
    } catch (error) {
      deckStatus = error.message;
      await syncAfterConflict(error);
    } finally {
      deckPending = false;
      if (root.isConnected && tab === "battle") {
        showPanel();
        panel.querySelector('[data-defense="publish"]:enabled')?.focus({ preventScroll: true });
      }
    }
  }

  function cardDestination(card) {
    const query = new URLSearchParams({ tab: "collection" });
    if (card?.available) query.set("card", card.id);
    return `cards?${query}`;
  }

  function shareCard(card, from) {
    if (!card) return;
    const picture = dishShareArtwork(card.dish);
    openSharePoster({
      kind: `风味卡牌 · ${card.grade} 级`, title: card.name, grade: card.grade,
      meta: [`战力 ${card.power}`, card.dish?.province, card.dish?.city].filter(Boolean).join(" · "),
      summary: card.dish?.summary || "在风味卡牌图鉴中查看各地非遗美食。",
      pictures: picture ? [picture] : [], target: cardDestination(card), invite: Boolean(user),
      scanLabel: card.available ? "扫码查看这张卡" : "扫码查看卡牌图鉴",
    }, from);
  }

  function sharePack(ids, from) {
    const drawn = ids.map(id => cards.get(id)).filter(Boolean);
    if (!drawn.length) return;
    const showcase = [...drawn].sort((a, b) => b.power - a.power).find(card => card.available);
    openSharePoster({
      kind: "风味卡牌 · 抽卡分享", title: "风味开包结果", meta: `本次抽到 ${drawn.length} 张卡牌`,
      summary: ["S", "A", "B"].map(grade => `${grade} 级 ${drawn.filter(card => card.grade === grade).length} 张`).join(" · "),
      batch: drawn.map(card => ({ grade: card.grade, name: card.name, artwork: dishShareArtwork(card.dish) })),
      target: cardDestination(showcase), invite: Boolean(user),
      scanLabel: showcase ? "扫码查看精选卡牌" : "扫码查看卡牌图鉴",
    }, from);
  }

  function shareGame(from) {
    const section = tabs.some(([key]) => key === from.dataset.shareCards) ? from.dataset.shareCards : "draw";
    const battle = section === "battle";
    openSharePoster({
      kind: "趣味非遗 · 玩法", title: battle ? "风味卡牌 PK 对战" : "风味卡牌",
      meta: battle ? "三张卡牌 · 实力匹配" : "抽卡 · 装配 · PK",
      summary: battle ? "选三张卡牌出战，匹配实力相近的玩家或人机。获胜可获得抽卡机会。" :
        "抽取各地非遗美食卡牌，配成卡组，匹配对手来一场风味对战。",
      pictures: ["luosifen", "mapo", "longjing"].map(id => dishShareArtwork(dishes.get(id))).filter(Boolean),
      target: `cards?tab=${section}`, invite: Boolean(user), scanLabel: "扫码进入玩法",
    }, from);
  }

  async function visitInvite() {
    const token = params.get("invite");
    if (!token) return;
    invitation.hidden = false;
    if (!user) {
      invitation.innerHTML = `这是一份风味卡牌分享。<a class="text-link" href="${esc(loginLink())}">登录后打开</a>，可以为分享者增加 1 次抽卡。`;
      return;
    }
    try {
      const result = await api("/api/cards/accept-share", { token });
      invitation.textContent = result.rewarded ? "已为分享人增加 1 次抽卡。" : "已打开风味卡牌分享。";
    } catch (error) {
      invitation.textContent = error.message;
    }
  }

  async function claimDaily(button) {
    button.disabled = true;
    try {
      const result = await writeProfile("daily", {});
      if (!root.isConnected) return;
      showPanel();
      panel.querySelector("[data-claim-card-daily]")?.parentElement.querySelector("h2")?.focus({ preventScroll: true });
      toast(result.claimed ? `签到成功 · 积分 +${data.economy.daily}，抽卡 +1` : "今天已经签到");
    } catch (error) {
      if (root.isConnected) toast(error.message);
      button.disabled = false;
    }
  }

  async function refreshProfile(button) {
    button.disabled = true;
    try {
      await syncProfile();
      if (!root.isConnected) return;
      showPanel();
      panel.querySelector("[data-refresh-cards]")?.focus({ preventScroll: true });
      toast("抽卡次数已刷新");
    } catch (error) {
      if (root.isConnected) toast(error.message);
    } finally {
      button.disabled = false;
    }
  }

  root.addEventListener("click", event => {
    const button = event.target.closest("button, a");
    if (!button) return;
    const dataset = button.dataset;
    if (dataset.guideAction) {
      guideAction(dataset.guideAction, button);
    } else if (dataset.tasteTab || "ownedLink" in dataset) {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !data) return;
      event.preventDefault();
      const next = dataset.tasteTab ?? "collection";
      selectTab(next, "ownedLink" in dataset);
      if (!button.isConnected) root.querySelector(`.taste-tabs [data-taste-tab="${next}"]`)?.focus({ preventScroll: true });
    } else if (dataset.openPack) {
      openPack(Number(dataset.openPack), button, dataset.packKind ?? "standard");
    } else if (dataset.reveal) {
      reveal(Number(dataset.reveal), button, dataset.packKind);
    } else if ("claimCardDaily" in dataset) {
      claimDaily(button);
    } else if (dataset.tasteCard) {
      const card = cards.get(dataset.tasteCard);
      const switching = button.closest(".taste-variants");
      if (switching && resultPending) return;
      showCardDetail(card, dialog.open ? trigger : button);
      if (switching) dialog.querySelector('.taste-variants [aria-pressed="true"]')?.focus({ preventScroll: true });
    } else if (dataset.sellCard) {
      sellFromDetail(button);
    } else if (dataset.cardPage) {
      collectionPage = Number(dataset.cardPage);
      results();
      panel.querySelector("[data-collection-title]").focus();
    } else if ("shareCards" in dataset) {
      shareGame(button);
    } else if (dataset.shareCard) {
      shareCard(cards.get(dataset.shareCard), button);
    } else if (dataset.sharePack) {
      sharePack(dataset.sharePack.split(","), button);
    } else if ("refreshCards" in dataset) {
      refreshProfile(button);
    } else if (dataset.drawHistory !== undefined) {
      openDialog("抽卡记录", drawResult(profile.draws[dataset.drawHistory].cards), button);
    } else if (dataset.battleHistory !== undefined) {
      openDialog("PK 记录", battleResult(profile.battles[dataset.battleHistory]), button);
    } else if (dataset.removeCard !== undefined) {
      deckEdited = true;
      selected.splice(Number(dataset.removeCard), 1);
      showPanel();
      panel.querySelector("[data-deck-option]")?.focus();
    } else if ("bestDeck" in dataset) {
      deckEdited = true;
      selected = strongestDeck();
      showPanel();
      if (!tour.refresh()) panel.querySelector("[data-best-deck]")?.focus();
    } else if ("startBattle" in dataset || "repeatBattle" in dataset) {
      fight(button);
    } else if (dataset.defense) {
      defense(dataset.defense === "publish");
    }
  });

  root.addEventListener("input", event => {
    if (!event.target.matches("[data-card-search]")) return;
    exactDish = undefined;
    filter.term = event.target.value;
    collectionPage = 1;
    results();
  });
  root.addEventListener("change", event => {
    const target = event.target;
    if (target.matches("[data-card-grade], [data-card-owned], [data-card-batch]")) {
      if (target.matches("[data-card-grade]")) filter.grade = target.value;
      else if (target.matches("[data-card-batch]")) latestOnly = target.value === "latest";
      else filter.owned = target.checked;
      collectionPage = 1;
      results();
    } else if (target.matches("[data-deck-option]") && target.value) {
      deckEdited = true;
      selected.push(target.value);
      showPanel();
      if (!tour.refresh()) (panel.querySelector("[data-deck-option]:enabled") ?? panel.querySelector("[data-best-deck]"))?.focus();
    }
  });

  async function load() {
    panel.setAttribute("aria-busy", "true");
    panel.innerHTML = loadingView;
    try {
      const snapshot = await api("/api/cards");
      if (!root.isConnected) return;
      const legacy = Object.entries(snapshot.legacyPowers ?? {}).map(([id, powers]) => ({id, powers, available:false, legacy:true}));
      cards = new Map([...snapshot.projects, ...legacy].flatMap(project => snapshot.tiers.map(({ grade }) => {
        const id = `${project.id}:${grade}`;
        const dish = project.available ? dishes.get(project.id) : project.legacy ? customs.get(project.id) : undefined;
        return [id, { id, dish, name: dish?.name ?? "已下架档案", grade, power: project.powers[grade], available: project.available }];
      })));
      data = snapshot;
      for (const project of snapshot.projects) {
        const date = project.available && dishes.get(project.id)?.archiveDate;
        if (date && date > latestDate) latestDate = date;
      }
      if (!latestDate) latestOnly = false;
      applyProfile(snapshot.profile);
      if (!profile) filter.owned = false;
      const draft = profile?.guide?.step === 2 ? profile.guide.deck : profile?.defense;
      selected = draft?.every(id => cards.has(id) && profile.owned[id]) ? [...draft] : [];
      const shared = cards.get(params.get("card"));
      if (tab === "collection" && shared?.available) {
        exactDish = shared.dish;
        filter = { term: shared.name, grade: "", owned: false };
      }
      showPanel();
      if (tab === "collection" && shared?.available) {
        sharedPreview = true;
        showCardDetail(shared, panel.querySelector(`[data-taste-card="${CSS.escape(shared.id)}"]`));
      }
      visitInvite();
    } catch (error) {
      if (!root.isConnected) return;
      panel.removeAttribute("aria-busy");
      panel.innerHTML = `<div class="panel taste-empty" role="status"><p>${esc(error.message)}</p>
        <button class="button" type="button">重新加载</button></div>`;
      panel.querySelector("button").addEventListener("click", load);
    }
  }

  const listeners = new AbortController();
  const activity = user ? openCardActivityChannel() : null;
  activity?.addEventListener("message", event => {
    if (event.data === user.id) refreshVisibleCards();
  });
  window.addEventListener("focus", refreshVisibleCards, { signal: listeners.signal });
  document.addEventListener("visibilitychange", refreshVisibleCards, { signal: listeners.signal });
  const timer = setInterval(refreshVisibleCards, 8000);
  showPanel();
  load();
  return () => {
    listeners.abort();
    tour.dispose();
    panelTransition?.cancel();
    activity?.close();
    clearInterval(timer);
  };
}
