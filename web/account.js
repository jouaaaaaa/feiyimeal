import { api, displayDate, esc, forget, pagination, store, stored, toast } from "./common.js";
import { icon } from "./icons.js";
import { mountLiquidTabs } from "./liquid-glass.js";
import { confirmAction } from "./ui-dialog.js";

export function loginLink(destination = location.hash) {
  return `#login?return=${encodeURIComponent(destination)}`;
}

function browserFavorites() {
  const data = stored("xunwei-favorites", []);
  return Array.isArray(data) ? data.filter(id => typeof id === "string") : [];
}

async function fetchUserReviews(catalog) {
  try {
    const data = await api("/api/my-reviews");
    return data.rows ?? [];
  } catch (error) {
    if (error.status !== 404 || !catalog?.ratings) throw error;
    // Fallback when running against an older backend process without /api/my-reviews.
    const targets = [
      ...Object.keys(catalog.ratings.dish ?? {}).map(id => ["dish", id]),
      ...Object.keys(catalog.ratings.workshop ?? {}).map(id => ["workshop", id]),
    ];
    const results = [];
    for (let i = 0; i < targets.length; i += 8) {
      const batch = await Promise.all(targets.slice(i, i + 8).map(async ([kind, item]) => {
        try {
          const data = await api(`/api/reviews/${kind}/${item}?page=1`);
          if (!data.own) return null;
          const recipe = kind === "workshop" ? catalog.recipes[item] : null;
          const dish = catalog.dishes.find(d => d.id === (recipe?.dishId ?? item));
          return {
            kind,
            item,
            name: recipe?.label ?? dish?.name ?? item,
            rating: data.own.rating,
            comment: data.own.comment ?? "",
            updated_at: null,
          };
        } catch {
          return null;
        }
      }));
      results.push(...batch.filter(Boolean));
    }
    return results;
  }
}

function reviewStars(rating) {
  if (!rating) return '<span class="tag">仅评论</span>';
  const filled = Array.from({ length: rating }, () => icon("starFill", { size: 14 })).join("");
  return `<span class="account-stars" aria-label="${rating} 星">${filled}<strong>${rating}.0</strong></span>`;
}

export function mountAccount(main, user, view, params, onProfile, ctx = {}) {
  if (user) {
    const { catalog, favorites = new Set(), byId, card, refreshCatalog } = ctx;
    const savedDishes = catalog ? catalog.dishes.filter(item => favorites.has(item.id)) : [];
    const canImport = Boolean(stored("xunwei-player") || browserFavorites().length);
    const initial = esc((user.username || "U").slice(0, 1).toUpperCase());
    let activeTab = "all";

    main.innerHTML = `<div class="wrap page account-home">
      <section class="panel account-hero">
        <div class="account-identity">
          <div class="account-avatar" aria-hidden="true">${initial}</div>
          <div>
            <div class="meta">
              <span class="tag">${user.role === "admin" ? "平台管理员" : "非遗寻味人"}</span>
            </div>
            <h1>${esc(user.username)}</h1>
            <p class="subtitle">管理你的饮食非遗收藏、评分评论与烹饪工坊成绩。</p>
          </div>
        </div>
        <div class="actions account-hero-actions">
          ${user.role === "admin" ? `<a class="button tinted" href="#admin">${icon("shieldCheck", { size: 16 })}管理员后台</a>` : ""}
          <button class="button" type="button" data-logout>退出登录</button>
        </div>
      </section>

      <div class="account-stats" aria-label="个人数据概览">
        <div class="panel account-stat-card">
          <span class="account-stat-label">${icon("heart", { size: 16 })}收藏档案</span>
          <strong data-stat-favs>${savedDishes.length}</strong>
        </div>
        <div class="panel account-stat-card">
          <span class="account-stat-label">${icon("star", { size: 16 })}评分与评论</span>
          <strong data-stat-reviews>—</strong>
        </div>
        <div class="panel account-stat-card">
          <span class="account-stat-label">${icon("flame", { size: 16 })}烹饪练习</span>
          <strong data-stat-history>—</strong>
        </div>
      </div>

      ${canImport ? `<section class="panel account-import-banner">
        <div>
          <h2>发现本机游客记录</h2>
          <p class="small muted">可以把当前浏览器的游客收藏与练习成绩合并到账号「${esc(user.username)}」。</p>
          <p class="small form-message" data-import-status role="status"></p>
        </div>
        <button class="button primary" type="button" data-import-browser>一键导入账号</button>
      </section>` : ""}

      <div class="account-tabs-wrap">
        <div class="account-tablist" role="tablist" aria-label="个人主页内容切换">
          <button type="button" class="account-tab" role="tab" aria-selected="true" data-account-tab="all">全部</button>
          <button type="button" class="account-tab" role="tab" aria-selected="false" data-account-tab="favorites">收藏 (${savedDishes.length})</button>
          <button type="button" class="account-tab" role="tab" aria-selected="false" data-account-tab="reviews">评价</button>
          <button type="button" class="account-tab" role="tab" aria-selected="false" data-account-tab="history">练习</button>
        </div>
      </div>

      <section class="panel account-section" data-section="favorites" aria-labelledby="account-fav-title">
        <div class="account-section-head">
          <div>
            <h2 id="account-fav-title">收藏的非遗档案</h2>
            <p class="small muted">点击心形可快速移出收藏，或直接进入档案与 3D 厨房。</p>
          </div>
          <a class="text-link" href="#atlas">探索更多档案 ${icon("chevronRight", { size: 14 })}</a>
        </div>
        <div data-account-favorites>
          ${savedDishes.length && card
            ? `<div class="grid">${savedDishes.map(item => card(item)).join("")}</div>`
            : '<p class="muted account-empty">还没有收藏任何饮食档案。<a class="text-link" href="#atlas">前往美食图谱浏览</a></p>'}
        </div>
      </section>

      <section class="panel account-section" data-section="reviews" aria-labelledby="account-rev-title">
        <div class="account-section-head">
          <div>
            <h2 id="account-rev-title">我的评分与评论</h2>
            <p class="small muted">你在美食图谱和烹饪工坊发表过的评价会同步汇总在这里。</p>
          </div>
        </div>
        <div id="account-reviews" role="status"><p class="small muted">正在加载我的评分与评论…</p></div>
      </section>

      <section class="panel account-section" data-section="history" aria-labelledby="account-his-title">
        <div class="account-section-head">
          <div>
            <h2 id="account-his-title">烹饪工坊练习记录</h2>
            <p class="small muted">涵盖「自由探索」评分与历史练习成绩。</p>
          </div>
          <a class="text-link" href="#kitchen">去厨房练习 ${icon("chevronRight", { size: 14 })}</a>
        </div>
        <div id="account-history" role="status"><p class="small muted">正在加载练习记录…</p></div>
      </section>
      <p class="small form-message" data-account-status role="status"></p>
    </div>`;

    const logoutBtn = main.querySelector("[data-logout]");
    const accountStatus = main.querySelector("[data-account-status]");
    const reviewsHost = main.querySelector("#account-reviews");
    const historyHost = main.querySelector("#account-history");
    const statReviews = main.querySelector("[data-stat-reviews]");
    const statHistory = main.querySelector("[data-stat-history]");
    const reviewsTabBtn = main.querySelector('[data-account-tab="reviews"]');
    const historyTabBtn = main.querySelector('[data-account-tab="history"]');

    const tablist = main.querySelector(".account-tablist");
    const TAB_KEYS = ["all", "favorites", "reviews", "history"];
    const TAB_ICONS = { all: "all", favorites: "favorites", reviews: "reviews", history: "history" };

    function readTabItems() {
      return TAB_KEYS.map(key => {
        const btn = tablist.querySelector(`[data-account-tab="${key}"]`);
        return { icon: TAB_ICONS[key], label: btn ? btn.textContent.trim() : key };
      });
    }

    let accountGlass = null;
    function applyTab(tab, fromGlass = false) {
      activeTab = tab;
      for (const btn of main.querySelectorAll("[data-account-tab]")) {
        btn.setAttribute("aria-selected", String(btn.dataset.accountTab === tab));
      }
      for (const sec of main.querySelectorAll(".account-section")) {
        sec.hidden = tab !== "all" && sec.dataset.section !== tab;
      }
      if (!fromGlass) accountGlass?.setIndex(Math.max(0, TAB_KEYS.indexOf(tab)));
    }

    function syncGlassTabLabels() {
      accountGlass?.setTabs(readTabItems(), Math.max(0, TAB_KEYS.indexOf(activeTab)));
    }

    accountGlass = mountLiquidTabs(tablist, {
      surface: "panel",
      scope: "route",
      ariaLabel: "个人主页内容切换",
      activeIndex: Math.max(0, TAB_KEYS.indexOf(activeTab)),
      tabs: readTabItems(),
      onChange(idx) {
        applyTab(TAB_KEYS[idx] ?? "all", true);
      },
    });

    tablist.addEventListener("lg-labels-sync", syncGlassTabLabels);
    tablist.addEventListener("click", event => {
      const btn = event.target.closest("[data-account-tab]");
      if (btn) applyTab(btn.dataset.accountTab);
    });

    logoutBtn.addEventListener("click", async () => {
      logoutBtn.disabled = true;
      try {
        await api("/api/logout", {});
        onProfile({ user: null, favorites: [] });
        location.hash = "#map";
        toast("已退出登录");
      } catch (error) {
        if (accountStatus.isConnected) accountStatus.textContent = error.message;
      } finally {
        logoutBtn.disabled = false;
      }
    });

    const importBtn = main.querySelector("[data-import-browser]");
    importBtn?.addEventListener("click", async () => {
      const member = user.id;
      importBtn.disabled = true;
      const status = main.querySelector("[data-import-status]");
      try {
        const imported = await api("/api/import-browser", { favorites: browserFavorites() });
        if (user?.id !== member) return;
        forget("xunwei-player");
        forget("xunwei-favorites");
        onProfile({ user, favorites: imported.favorites });
        toast(`已导入 ${imported.added} 项收藏、${imported.attempts} 条练习记录`);
        if (main.isConnected) {
          accountGlass?.destroy();
          mountAccount(main, user, view, params, onProfile, { ...ctx, favorites: new Set(imported.favorites) });
        }
      } catch (error) {
        if (status?.isConnected) status.textContent = error.message;
      } finally {
        importBtn.disabled = false;
      }
    });

    async function loadMyReviews() {
      try {
        const rows = await fetchUserReviews(catalog);
        if (!reviewsHost.isConnected) return;
        statReviews.textContent = String(rows.length);
        reviewsTabBtn.textContent = `评价 (${rows.length})`;
        syncGlassTabLabels();
        if (!rows.length) {
          reviewsHost.innerHTML = '<p class="muted account-empty">还没有发表过评分或评论。可在美食图谱或烹饪工坊写下体验。</p>';
          return;
        }
        reviewsHost.innerHTML = `<ul class="account-review-list">${rows.map(row => {
          const href = row.kind === "workshop" ? `#cook/${esc(row.item)}` : `#dish/${esc(row.item)}`;
          const kindLabel = row.kind === "workshop" ? "烹饪工坊" : "美食图谱";
          return `<li class="account-review-item">
            <div class="account-review-top">
              <div class="account-review-title">
                <a class="text-link" href="${href}">${esc(row.name)}</a>
                <span class="tag">${kindLabel}</span>
                ${reviewStars(row.rating)}
              </div>
              <div class="actions">
                ${row.updated_at ? `<time class="small muted" datetime="${esc(row.updated_at)}">${esc(displayDate(row.updated_at))}</time>` : ""}
                <a class="button" href="${href}">修改</a>
                <button class="button destructive-subtle" type="button"
                  data-remove-review-kind="${esc(row.kind)}"
                  data-remove-review-item="${esc(row.item)}"
                  data-remove-review-name="${esc(row.name)}">删除</button>
              </div>
            </div>
            ${row.comment ? `<p class="account-review-comment">${esc(row.comment)}</p>` : '<p class="small muted">（仅评分，未附文字评论）</p>'}
          </li>`;
        }).join("")}</ul>`;
      } catch (error) {
        if (reviewsHost.isConnected) {
          statReviews.textContent = "—";
          reviewsHost.innerHTML = `<p class="small form-message">${esc(error.message)}</p>`;
        }
      }
    }

    reviewsHost.addEventListener("click", async event => {
      const btn = event.target.closest("[data-remove-review-item]");
      if (!btn) return;
      const { removeReviewKind: kind, removeReviewItem: item, removeReviewName: name } = btn.dataset;
      if (!await confirmAction({
        title: `删除对「${name}」的评价？`,
        message: "这条评分与评论将从该条目移除且无法恢复。",
        action: "删除评价",
        trigger: btn,
      })) return;
      btn.disabled = true;
      try {
        const result = await api(`/api/reviews/${kind}/${item}`, { rating: null, comment: "" });
        if (catalog?.ratings?.[kind]) catalog.ratings[kind][item] = result.summary;
        if (refreshCatalog) await refreshCatalog();
        toast("评价已删除");
        loadMyReviews();
      } catch (error) {
        toast(error.message);
      } finally {
        if (btn.isConnected) btn.disabled = false;
      }
    });

    async function loadHistory(pageNumber = 1) {
      historyHost.setAttribute("aria-busy", "true");
      try {
        const data = await api(`/api/history?page=${pageNumber}`);
        if (!historyHost.isConnected) return;
        const rows = data.rows ?? [];
        const totalLabel = data.more ? `${rows.length}+` : String(rows.length);
        if (pageNumber === 1) {
          statHistory.textContent = totalLabel;
          historyTabBtn.textContent = `练习 (${totalLabel})`;
          syncGlassTabLabels();
        }
        historyHost.innerHTML = rows.length ? `<ul class="history">${rows.map(row => `<li>
          ${catalog && Object.hasOwn(catalog.recipes, row.dish)
            ? `<a class="text-link" href="#cook/${esc(row.dish)}">${esc(row.name)}</a>`
            : `<span>${esc(row.name)}</span>`}
          <span class="history-score"><strong>${row.total} 分</strong>${row.mode === "exploration" ? ' <span class="tag">自由探索</span>' : ""}</span>
          <time datetime="${esc(row.time)}">${esc(displayDate(row.time))}</time>
        </li>`).join("")}</ul>${pagination(data)}` : '<p class="muted account-empty">还没有练习记录。<a class="text-link" href="#kitchen">前往烹饪工坊一试身手</a></p>';
      } catch (error) {
        if (historyHost.isConnected) {
          statHistory.textContent = "—";
          historyHost.innerHTML = `<p class="small form-message">${esc(error.message)}</p>`;
        }
      } finally {
        historyHost.removeAttribute("aria-busy");
      }
    }

    historyHost.addEventListener("click", event => {
      const btn = event.target.closest("[data-page]");
      if (btn) loadHistory(Number(btn.dataset.page));
    });

    loadMyReviews();
    loadHistory(1);
    return;
  }

  const registering = view === "register";
  const title = registering ? "注册账号" : "登录";
  const destination = params.get("return");
  const safeReturn = /^#(?:(?:dish|cook)\/[a-z0-9-]+|saved|atlas|kitchen|map|admin|account)$/.test(destination) ? destination : "#account";
  const alternate = registering ? loginLink(safeReturn) : `#register?return=${encodeURIComponent(safeReturn)}`;
  main.innerHTML = `<div class="wrap page account-page">
    <div class="page-head"><h1>${title}</h1><p class="subtitle">收藏、评分评论与练习记录随账号同步。</p></div>
    <section class="panel account-panel">
      <form class="site-form">
        <label>用户名<input class="input" name="username" autocomplete="username" required maxlength="32"
          ${registering ? 'minlength="3" pattern="[A-Za-z0-9_]{3,32}"' : ""}></label>
        ${registering ? '<p class="small muted">用户名使用 3–32 位英文字母、数字或下划线。</p>' : ""}
        <div class="password-field">
          <label>密码<input class="input" id="account-password" type="password" name="password" autocomplete="${registering ? "new-password" : "current-password"}"
            required maxlength="128" ${registering ? 'minlength="10" aria-describedby="password-hint"' : ""}></label>
          <button class="password-toggle" type="button" aria-controls="account-password">${icon("eye", { size: 15 })}<span>显示密码</span></button>
        </div>
        ${registering ? '<p class="small muted" id="password-hint">密码至少 10 个字符。</p>' : ""}
        <div class="actions">
          <button class="button primary" type="submit">${title}</button>
          <a class="text-link" href="${esc(alternate)}">${registering ? "已有账号？去登录" : "没有账号？去注册"}</a>
        </div>
        <p class="small form-message" role="status"></p>
      </form>
    </section>
  </div>`;
  const form = main.querySelector("form");
  const submit = form.querySelector("[type=submit]");
  const passwordToggle = form.querySelector(".password-toggle");
  passwordToggle.addEventListener("click", () => {
    const password = form.elements.password;
    const showing = password.type === "password";
    password.type = showing ? "text" : "password";
    passwordToggle.innerHTML = `${icon(showing ? "eyeOff" : "eye", { size: 15 })}<span>${showing ? "隐藏密码" : "显示密码"}</span>`;
  });
  const status = form.querySelector("[role=status]");
  form.addEventListener("submit", async event => {
    event.preventDefault();
    submit.disabled = true;
    status.textContent = "";
    try {
      const fields = Object.fromEntries(new FormData(form));
      const profile = await api(registering ? "/api/register" : "/api/login", fields);
      onProfile(profile);
      if (form.isConnected) location.hash = safeReturn;
      toast(registering ? "账号已创建" : "已登录");
    } catch (error) {
      if (status.isConnected) status.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
}
