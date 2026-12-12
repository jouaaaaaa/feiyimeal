import { api, esc, animateFeedback, toast } from "./common.js";
import { icon } from "./icons.js";
import { dishIllustration, dishShareArtwork } from "./dish-images.js";
import { loginLink } from "./account.js";
import { openSharePoster } from "./share.js";

// The atlas and the map also create cards after their initial render.
let snapshot;
let totals = new Map();
let owner;
const place = item => [...new Set([item.province, item.city].filter(Boolean))].join(" · ");
const boardPath = id => id ? `support?dish=${encodeURIComponent(id)}` : "support";
const number = n => n.toLocaleString("zh-CN");

export function supportButton(item, kind = "inline") {
  const limit = snapshot?.dailyLimit ?? 10;
  const remaining = snapshot?.remaining ?? (snapshot?.used ? 0 : limit);
  const todayCount = snapshot?.todayVotes?.[item.id] ?? (snapshot?.votedFor === item.id ? 1 : 0);
  const voted = todayCount > 0;
  const exhausted = Boolean(snapshot?.used) || remaining <= 0;
  const label = voted ? (todayCount > 1 ? `已投 ${todayCount}` : "已支持") : "支持";
  const votes = totals.get(item.id)?.votes;
  const count = votes != null && kind !== "row" ? `<span>${number(votes)} 票</span>` : "";
  const title = exhausted
    ? (voted ? `今日已为这道美食投出 ${todayCount} 票，今日 ${limit} 票已用完` : `今日 ${limit} 次打榜机会已用完，明天再来`)
    : (voted
      ? `今日已支持 ${todayCount} 票（还剩 ${remaining} 票），可继续投票或支持其他美食`
      : `支持${item.name}，每个账号每天可投 ${limit} 票，可投给不同美食`);
  return `<button type="button" class="support-vote support-${kind}${voted ? " is-voted" : ""}"
    data-support="${esc(item.id)}" data-kind="${kind}" title="${esc(title)}"
    aria-label="${label}${esc(item.name)}${votes != null ? `，累计 ${votes} 票` : ""}" ${exhausted ? "disabled" : ""}>
    ${icon(voted ? "heartFill" : "heart", {size: 15})}${label}${count}</button>`;
}

function shareButton(id = "", label = "", name = "") {
  const title = id ? `邀请好友为${name || "这道美食"}打榜` : "分享榜单";
  return `<button type="button" class="rally-share${!label ? " icon-only" : ""}"
    data-share-support="${esc(id)}" title="${esc(title)}" aria-label="${esc(label || title)}">
    ${icon("share", {size: 17})}${label}</button>`;
}

export function supportBoard() {
  return `<section class="wrap support-page" aria-labelledby="support-title">
    <a class="text-link" href="#atlas">${icon("chevronLeft", {size: 15})} 美食图谱</a>
    <header class="rally-hero">
      <span class="dragon-banner" data-dragon="heart" aria-hidden="true"></span>
      <p class="rally-kicker">寻味非遗　/　人气榜</p>
      <h1 id="support-title">家乡美食支持榜</h1>
      <p>每人每天可投 10 票，可投给不同的家乡风味，邀好友一起打榜。</p>
      <div class="rally-actions">${shareButton("", "分享榜单")}<span data-support-status role="status">正在读取榜单…</span></div>
    </header>
    <div data-rally-invite></div>
    <div data-support-home></div>
    <section class="rally-list" aria-labelledby="national-ranking">
      <header><div><h2 id="national-ranking">全国总榜</h2>
        <p><span data-rally-count></span><button type="button" class="rally-link" data-retry-support>刷新榜单</button></p></div>
        <div data-rally-filters></div>
      </header>
      <div data-rally-results></div>
    </section>
  </section>`;
}

function poster(trigger, id, byId) {
  const item = byId.get(id);
  const rows = snapshot.rows.filter(row => byId.has(row.dish) && row.dish !== id);
  if (item) rows.unshift(totals.get(id));
  const featured = rows.slice(0, 4);
  openSharePoster({
    kind: `家乡美食支持榜　/　${snapshot.day}`,
    title: item ? "为家乡美食打榜" : "家乡美食支持榜",
    meta: item ? `请为「${item.name}」投出支持票` : "哪几道最能代表你的家乡？",
    summary: item ? "扫码直达这道美食，一起把家乡的味道送上榜。每个账号每天可投 10 票，可投给不同美食。" :
      "扫码查看全国总榜，为你喜爱的家乡风味打榜。每个账号每天可投 10 票，可投给不同美食。",
    ranking: featured.map(row => {
      const dish = byId.get(row.dish);
      return { ...row, name: dish.name, place: place(dish), featured: row.dish === id };
    }),
    target: boardPath(id), scanLabel: "扫码参与打榜",
    pictures: featured.map(row => dishShareArtwork(byId.get(row.dish))),
  }, trigger);
}

function thumb(item) {
  return `<span class="rally-thumb" aria-hidden="true">${dishIllustration(item)}</span>`;
}

function dishLink(item, subtitle = place(item), votes) {
  return `<a class="rally-dish" href="#dish/${esc(item.id)}">${thumb(item)}
    <span><strong>${esc(item.name)}</strong><small>${esc(subtitle)}</small></span>
    ${votes != null ? `<span class="rally-tally">${number(votes)}<small>票</small></span>` : ""}</a>`;
}

function rankInfo(id) {
  const row = totals.get(id);
  return row?.rank ? `全国第 ${row.rank} 名 · ${number(row.votes)} 票` : "0 票 · 暂未上榜";
}

function bindButton(id) {
  return id === snapshot.hometown ?
    `<button type="button" class="rally-link" data-pick-home>${icon("check", {size: 15})}已绑定家乡美食</button>` :
    `<button type="button" class="rally-link" data-bind-home="${esc(id)}">${icon("mapPin", {size: 15})}${snapshot.hometown ? "换绑为家乡美食" : "绑定为家乡美食"}</button>`;
}

function spotlight(item, invite) {
  return `<div class="rally-home${invite ? " rally-invite" : ""}">
    <div class="rally-focus"><p class="rally-kicker">${invite ? "邀你一起打榜" : "我的家乡美食"}</p>
      ${dishLink(item, `${place(item)} · ${rankInfo(item.id)}`)}</div>
    <div class="rally-actions">${supportButton(item, "row")}${shareButton(item.id, "邀请好友")}
      ${invite ? bindButton(item.id) : '<button type="button" data-pick-home class="rally-link">管理绑定</button>'}
    </div>
  </div>`;
}

function homeMarkup(byId) {
  const home = byId.get(snapshot.hometown);
  if (home) return spotlight(home, false);
  return `<div class="rally-home rally-empty">
    ${icon("mapPin", {size: 23})}<div><strong>我的家乡美食</strong>
    <small>绑定后可快捷投票，不消耗今日票数。</small></div>
    <button type="button" data-pick-home class="rally-share">绑定家乡美食</button></div>`;
}

function detailMarkup(item, status) {
  return `<div class="rally-meta"><a href="#support">家乡美食支持榜 ${icon("chevronRight", {size: 14})}</a>
      <strong>${rankInfo(item.id)}</strong></div>
    <div class="rally-actions">${supportButton(item, "row")}${shareButton(item.id, "邀请打榜")}${bindButton(item.id)}</div>
    <small>${esc(status)}</small>`;
}

function rankingRow(item, {rank, votes}) {
  return `<div class="rally-row">
    <span class="rally-rank${rank && rank <= 3 ? " rally-lead" : ""}" aria-label="${rank ? `全国第 ${rank} 名` : "暂未上榜"}">${rank ?? "—"}</span>
    ${dishLink(item, place(item), votes)}
    ${supportButton(item, "row")}${shareButton(item.id, "", item.name)}</div>`;
}

function filters(byId) {
  const places = [...new Set(Array.from(byId.values(), dish => dish.province).filter(Boolean))];
  return `<label>${icon("search", {size: 17})}<input type="search" aria-label="搜索美食或城市" placeholder="搜索美食或城市"></label>
    <select aria-label="选择地区"><option value="">全部地区</option>
    ${places.sort((a, b) => a.localeCompare(b, "zh-CN")).map(p => `<option>${esc(p)}</option>`).join("")}</select>`;
}

function renderRows(root, byId, count, picking = false) {
  const search = root.querySelector("[data-rally-filters] input").value.trim().toLowerCase();
  const province = root.querySelector("[data-rally-filters] select").value;
  const rows = snapshot.rows.filter(row => {
    const dish = byId.get(row.dish);
    return dish && (!province || dish.province === province) &&
      (!search || [dish.name, dish.city, dish.province].some(value => value?.toLowerCase().includes(search)));
  });
  if (!picking) {
    root.querySelector("[data-rally-count]").textContent =
      `${number(rows.length)} 项档案 · 按累计票数排名，同票并列`;
  }
  root.querySelector("[data-rally-results]").innerHTML = rows.length ? rows.slice(0, count).map(row => {
    const dish = byId.get(row.dish);
    if (!picking) return rankingRow(dish, row);
    const bound = snapshot.hometown === dish.id;
    return `<button type="button" data-bind-home="${esc(dish.id)}" class="rally-choice" ${bound ? "disabled" : ""}>
      ${thumb(dish)}<span><strong>${esc(dish.name)}</strong><small>${esc(place(dish))}</small></span>
      ${bound ? "已绑定" : "绑定"}</button>`;
  }).join("") + (rows.length > count ? '<button type="button" class="rally-more" data-rally-more>显示更多</button>' : "") :
    '<p class="rally-message">没有找到匹配的美食，试试其他名称或地区。</p>';
}

function openPicker(main, byId) {
  const dialog = document.createElement("dialog");
  dialog.className = "rally-picker";
  dialog.setAttribute("aria-labelledby", "rally-picker-title");
  const current = byId.get(snapshot.hometown);
  dialog.innerHTML = `<header><h2 id="rally-picker-title">${current ? "管理家乡美食" : "绑定家乡美食"}</h2>
      <span class="dragon-mini" data-dragon="heart" aria-hidden="true"></span>
      <form method="dialog"><button type="submit" class="rally-link" aria-label="关闭">${icon("close")}</button></form></header>
    ${current ? `<div class="rally-current"><span>当前绑定 · ${esc(current.name)}</span>
      <button type="button" class="rally-link" data-bind-home="">解除绑定</button></div>` : ""}
    <p>每个账号可绑定一道美食，随时可换，不影响每日投票。</p>
    <div data-rally-filters>${filters(byId)}</div><div data-rally-results></div>`;
  main.append(dialog);
  let count = 16;
  const list = dialog.querySelector("[data-rally-results]");
  function filter() {
    count = 16;
    list.scrollTop = 0;
    renderRows(dialog, byId, count, true);
  }
  dialog.addEventListener("input", filter);
  dialog.addEventListener("click", event => {
    if (event.target.closest("[data-rally-more]")) renderRows(dialog, byId, count += 16, true);
  });
  dialog.addEventListener("close", () => dialog.remove(), {once: true});
  filter();
  dialog.showModal();
  dialog.querySelector("input").focus();
}

export function mountSupport(main, route, user, byId, params) {
  if (!["atlas", "dish", "support", "map", "kitchen"].includes(route) && !main.querySelector("[data-support-home]")) return;
  const controller = new AbortController();
  const { signal } = controller;
  const list = main.querySelector(".rally-list");
  const detail = main.querySelector("[data-support-detail]");
  const home = main.querySelector("[data-support-home]");
  const invited = list && params.get("dish");
  let generation = 0;
  let saving = false;
  let midnight;
  let shown = 30;
  const find = selector => main.querySelector(selector);

  function repaintButtons() {
    for (const button of main.querySelectorAll("[data-support]:is(.support-inline, .support-card)")) {
      const dish = byId.get(button.dataset.support);
      if (dish) button.outerHTML = supportButton(dish, button.dataset.kind);
    }
  }

  if (owner !== user?.id) {
    snapshot = undefined;
    totals.clear();
    owner = user?.id;
    repaintButtons();
  }
  if (list) {
    list.querySelector("[data-rally-filters]").innerHTML = filters(byId);
    list.addEventListener("input", () => {
      shown = 30;
      if (snapshot) renderRows(list, byId, shown);
    }, {signal});
  }

  function paint(data) {
    snapshot = data;
    totals = new Map(data.rows.map(row => [row.dish, row]));
    const limit = data.dailyLimit ?? 10;
    const usedCount = data.usedCount ?? (data.used ? 1 : 0);
    const remaining = data.remaining ?? Math.max(0, limit - usedCount);
    const todayDishes = (data.votedToday || []).map(id => byId.get(id)).filter(Boolean);
    const status = !user
      ? `登录后每天可投 ${limit} 票（可投给不同美食） · 北京时间零点更新`
      : remaining <= 0
        ? `今日 ${limit} 次打榜机会已全部投完${todayDishes.length ? `（已支持 ${todayDishes.length} 道美食）` : ""}，明天零点再来`
        : usedCount > 0
          ? `今日已投 ${usedCount} / ${limit} 票，还剩 ${remaining} 票（可继续投给不同美食）`
          : `今日剩余 ${remaining} / ${limit} 票 · 可投给不同美食 · 北京时间零点更新`;
    const note = find("[data-support-status]");
    if (note) note.textContent = status;
    repaintButtons();
    if (detail) {
      const item = byId.get(detail.dataset.supportDetail);
      detail.innerHTML = totals.has(item.id) ? detailMarkup(item, status) : "该档案暂不参与打榜";
    }
    if (list) {
      find(".rally-hero [data-dragon]").dataset.dragon = usedCount > 0 ? "hop" : "heart";
      const invite = find("[data-rally-invite]");
      invite.innerHTML = !invited || invited === data.hometown ? "" :
        totals.has(invited) && byId.has(invited) ? spotlight(byId.get(invited), true) :
          '<p class="rally-message">这道美食暂未公开，可以看看其他档案。</p>';
      renderRows(list, byId, shown);
    }
    const homeSection = find("[data-support-home]");
    if (homeSection) {
      const alreadyOffered = !data.hometown && invited && totals.has(invited) && byId.has(invited);
      homeSection.innerHTML = alreadyOffered ? "" : homeMarkup(byId);
    }
    const history = find("[data-support-history]");
    if (history) {
      const total = data.history.reduce((sum, entry) => sum + entry.votes, 0);
      find("[data-support-total]").textContent = number(total) + " 票";
      find("[data-support-shortcut]").textContent = !user ? "登录后投票" : remaining <= 0 ? `今日 ${limit} 票已投完` : `今日剩余 ${remaining} / ${limit} 票`;
      history.innerHTML = `<div class="rally-meta"><strong>支持记录</strong><small>${esc(status)}</small></div>` +
        (data.history.length ? data.history.filter(row => byId.has(row.dish)).map(row =>
          `<div class="rally-history">${dishLink(byId.get(row.dish), `上次支持 · ${row.latest}`)}
            <span>${number(row.votes)} 票</span>${shareButton(row.dish, "", byId.get(row.dish).name)}</div>`).join("") :
          '<p class="rally-message">还没有支持记录。<a href="#support">去为家乡风味打榜</a></p>');
    }
    clearTimeout(midnight);
    midnight = setTimeout(refresh, data.resetIn * 1000);
  }

  async function refresh(manual = false) {
    if (saving || signal.aborted) return;
    const request = ++generation;
    try {
      const data = await api("/api/support");
      if (!signal.aborted && request === generation) {
        paint(data);
        if (manual === true) toast("已更新支持数据");
      }
    } catch (error) {
      if (signal.aborted || request !== generation) return;
      const notice = find("[data-support-status]") ?? detail ?? find("[data-support-home]");
      if (notice) notice.innerHTML = `支持信息加载失败 <button type="button" class="rally-link" data-retry-support>重试</button>`;
      if (error.status === 401) toast(error.message);
      clearTimeout(midnight);
      midnight = setTimeout(refresh, 60000);
    }
  }

  async function submit(binding, id, button) {
    if (saving) return;
    if (!user) {
      location.hash = loginLink("#" + boardPath(id));
      return;
    }
    saving = true;
    generation++;
    button.disabled = true;
    let retry = false;
    try {
      const data = await api(binding ? "/api/support/hometown" : "/api/support", {dish: id || null});
      try { localStorage.setItem("xunwei-support-change", String(Date.now())); } catch { /* storage is optional */ }
      if (signal.aborted) {
        main.dispatchEvent(new Event("support-refresh"));
        return;
      }
      paint(data);
      const remaining = data.remaining ?? 0;
      const limit = data.dailyLimit ?? 10;
      toast(binding
        ? (id ? "已绑定家乡美食，今日票数不变" : "已解除绑定")
        : remaining > 0
          ? `已为「${byId.get(id).name}」投出 1 票，今日还剩 ${remaining} / ${limit} 票`
          : `已为「${byId.get(id).name}」投出今日第 ${limit} 票，今日票数已用完`);
      animateFeedback(binding ? home ?? detail : find(".is-voted") ?? detail);
    } catch (error) {
      if (!signal.aborted) {
        toast(error.message);
        button.disabled = false;
        retry = true;
      }
    } finally {
      saving = false;
      if (retry) refresh();
    }
  }

  main.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    const data = button.dataset;
    if ("retrySupport" in data) refresh(true);
    if ("support" in data) submit(false, data.support, button);
    if ("bindHome" in data) {
      button.closest("dialog")?.close();
      submit(true, data.bindHome, button);
    }
    if ("pickHome" in data) {
      if (!user) location.hash = loginLink("#support");
      else openPicker(main, byId);
    }
    if ("rallyMore" in data && list?.contains(button)) renderRows(list, byId, shown += 30);
    if ("shareSupport" in data) {
      if (snapshot) poster(button, data.shareSupport, byId);
      else toast("正在获取榜单，请稍后再试");
    }
  }, {signal});

  main.addEventListener("support-refresh", refresh, {signal});
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  }, {signal});
  window.addEventListener("storage", event => {
    if (event.key === "xunwei-support-change") refresh();
  }, {signal});
  refresh();
  return () => {
    controller.abort();
    clearTimeout(midnight);
    find(".rally-picker")?.remove();
  };
}
