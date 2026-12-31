import { avatarArt, avatarPicker } from "./avatars.js";
import { mountAddressSettings } from "./address-settings.js";
import { mountAccountOrders } from "./orders.js";
import { bindRecent, recentSection } from "./reference-pages.js";
import { animateEntrance, api, displayDate, esc, forget, pagination, stored, toast } from "./common.js";
import { icon } from "./icons.js";
import { confirmAction } from "./ui-dialog.js";

export function loginLink(destination = location.hash) {
  return `#login?return=${encodeURIComponent(destination)}`;
}

export function browserFavorites() {
  const data = stored("xunwei-favorites", []);
  return Array.isArray(data) ? data.filter(id => typeof id === "string") : [];
}

function bindPasswordDialog(root) {
  const trigger = root.querySelector("[data-change-password]");
  const dialog = root.querySelector("#password-dialog");
  const form = dialog.querySelector("form");
  const submit = form.querySelector("[type=submit]");
  const cancel = form.querySelector("[data-cancel-password]");
  const status = form.querySelector("[role=status]");
  trigger.addEventListener("click", () => dialog.showModal());
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => {
    if (submit.disabled) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    form.reset();
    status.textContent = "";
    if (trigger.isConnected) trigger.focus({ preventScroll: true });
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const { currentPassword, newPassword, repeatPassword } = Object.fromEntries(new FormData(form));
    if (newPassword !== repeatPassword) {
      status.textContent = "两次输入的新密码不一致。";
      form.elements.repeatPassword.focus();
      return;
    }
    submit.disabled = cancel.disabled = true;
    status.textContent = "";
    try {
      await api("/api/change-password", { currentPassword, newPassword });
      if (dialog.isConnected) dialog.close();
      toast("密码已修改，其他设备已退出登录。");
    } catch (error) {
      status.textContent = error.message;
    } finally {
      submit.disabled = cancel.disabled = false;
    }
  });
}

function bindNicknameDialog(root, user, saved) {
  const trigger = root.querySelector("[data-change-nickname]");
  const dialog = root.querySelector("#nickname-dialog");
  const form = dialog.querySelector("form");
  const submit = form.querySelector("[type=submit]");
  const status = form.querySelector("[role=status]");
  let current = user.nickname ?? "";
  trigger.addEventListener("click", () => {
    form.elements.nickname.value = current;
    status.textContent = "";
    dialog.showModal();
  });
  form.querySelector("[data-close-nickname]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => trigger.focus({ preventScroll: true }));
  form.addEventListener("submit", async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      const result = await api("/api/nickname", { nickname: form.elements.nickname.value });
      current = result.user.nickname;
      if (dialog.isConnected && saved(result)) {
        const name = current || result.user.username;
        const nameEl = root.querySelector("[data-account-name]");
        if (nameEl) nameEl.textContent = name;
        const nickHint = root.querySelector("[data-settings-nickname]");
        if (nickHint) nickHint.textContent = current ? `当前昵称：${current}` : "未设置（默认显示登录用户名）";
        const avatarEl = root.querySelector(".account-avatar");
        if (avatarEl) avatarEl.innerHTML = avatarArt(result.user.avatarId, name);
        dialog.close();
        toast("昵称已保存");
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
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

export function mountAccount(main, user, view, params, onProfile, ctx) {
  if (user || view === "account") {
    const { catalog, favorites, card, refreshCatalog } = ctx;
    const savedDishes = catalog.dishes.filter(item => favorites.has(item.id));
    const savedCustoms = (catalog.customs ?? []).filter(item => favorites.has(item.id));
    const canImport = user && (stored("xunwei-player") || browserFavorites().length);
    const name = user?.nickname || user?.username;
    const initial = avatarArt(user?.avatarId, name) || icon("user", { size: 26 });

    main.innerHTML = `<div class="wrap page account-home fieldguide ref-journal">
      <section class="folio-cover" aria-labelledby="folio-title">
        <div class="folio-cover-copy">
          <div class="ref-journal-byline"><span class="account-avatar" aria-hidden="true">${initial}</span><div>
            <h1 id="folio-title" data-account-name>${name ? esc(name) : "我的寻味手记"}</h1>
            <p>${user ? (user.role === "admin" ? "平台管理员" : "非遗寻味人") : "登录后每天可为喜爱的美食投 10 票"}</p>
          </div></div>
          <div class="folio-cover-links">${user
            ? `<a class="folio-settings-btn" href="#settings">${icon("settings", { size: 16 })}<span>设置</span></a>`
            : `<a class="folio-pill" data-account-sign-in href="#login">登录 / 注册</a><a class="folio-settings-btn" href="#settings">${icon("settings", { size: 16 })}<span>设置</span></a>`}
          </div>
        </div>
        <span class="dragon-left" data-dragon="heart" aria-hidden="true"></span>
        <span class="dragon-right" data-dragon="fairy" aria-hidden="true"></span>
      </section>
      <div class="expo-profile-strip" role="group" aria-label="寻味手记快捷入口">
        <button type="button" data-expo-account="orders">${icon("shoppingBag",{size:21})}<strong>我的订单</strong><span data-orders-shortcut>查看购买订单</span></button>
        <button type="button" data-expo-account="support">${icon("heart",{size:21})}<strong>我的支持</strong><span data-support-shortcut>家乡美食</span></button>
        <button type="button" data-expo-account="recent">${icon("list",{size:21})}<strong>足迹</strong><span>最近浏览</span></button>
        <a href="#cards?tab=market">${icon("sparkles",{size:21})}<strong>积分</strong><span>${user ? "查看明细" : "登录可累积"}</span></a>
      </div>
      <div class="museum-account-grid">
      <aside class="museum-profile-menu" aria-labelledby="museum-profile-title">
        <h2 id="museum-profile-title">我的足迹</h2>
        <div class="account-tablist" role="group" aria-label="个人主页内容切换">
          <button type="button" class="account-tab" aria-pressed="true" data-account-tab="all">${icon("book",{size:19})}<span>概览</span></button>
          <button type="button" class="account-tab" aria-pressed="false" data-account-tab="orders">${icon("shoppingBag",{size:19})}<span>订单</span></button>
          <button type="button" class="account-tab" aria-pressed="false" data-account-tab="recent">${icon("list",{size:19})}<span>浏览记录</span></button>
          <button type="button" class="account-tab" aria-pressed="false" data-account-tab="support">${icon("heart",{size:19})}<span>我的支持</span></button>
          ${user ? `<button type="button" class="account-tab" aria-pressed="false" data-account-tab="reviews">${icon("star",{size:19})}<span>评价</span></button>` : ""}
          <button type="button" class="account-tab" aria-pressed="false" data-account-tab="history">${icon("flame",{size:19})}<span>练习</span></button>
          <a class="account-tab hall-cards-shortcut" href="#cards?tab=collection&owned=1">${icon("grid",{size:19})}<span>我的卡牌</span></a>
        </div>
        <dl class="museum-account-stats" aria-label="个人数据概览">
          <div><dt>购买订单</dt><dd data-stat-orders>—</dd></div>
          <div><dt>累计支持</dt><dd data-support-total>—</dd></div>
          ${user ? '<div><dt>评分与评论</dt><dd data-stat-reviews>—</dd></div>' : ""}
          <div><dt>烹饪练习</dt><dd data-stat-history>—</dd></div>
        </dl>
      </aside>
      <div class="museum-profile-content">
      ${canImport ? `<section class="panel account-import-banner">
        <div>
          <h2>发现本机游客记录</h2>
          <p class="small muted">可以把当前浏览器的游客收藏与练习成绩合并到账号「${esc(user.username)}」。</p>
          <p class="small form-message" data-import-status role="status"></p>
        </div>
        <button class="button primary" type="button" data-import-browser>一键导入账号</button>
      </section>` : ""}

      <section class="panel account-section" data-section="orders" aria-labelledby="account-orders-title">
        <div class="account-section-head">
          <h2 id="account-orders-title">我的订单</h2>
          <div class="order-section-links">
            <a class="text-link" href="#settings?section=addresses">${icon("mapPin", { size: 14 })} 收货地址</a>
            <a class="text-link" href="#shop">好物市集 ${icon("chevronRight", { size: 14 })}</a>
          </div>
        </div>
        <div id="account-orders"></div>
      </section>

      <section class="panel account-section" data-section="support" aria-labelledby="account-support-title">
        <div class="account-section-head">
          <h2 id="account-support-title">我的支持</h2>
          <a class="text-link" href="#support">家乡美食支持榜 ${icon("chevronRight", { size: 14 })}</a>
        </div>
        <div data-support-home></div>
        <div data-support-history></div>
        ${savedCustoms.length ? `<details class="past-saves"><summary>已转到节日专题的收藏（${savedCustoms.length}）</summary>
          ${savedCustoms.map(item => `<p><a class="text-link" href="#dish/${esc(item.id)}">${esc(item.name)}</a></p>`).join("")}
        </details>` : ""}
        ${savedDishes.length ? `<details class="past-saves"><summary>以前收藏的档案（${savedDishes.length}）</summary>
          <div data-account-favorites><div class="grid">${savedDishes.map(item => card(item)).join("")}</div></div>
        </details>` : ""}
      </section>
      ${recentSection(user,catalog)}

      ${user ? `<section class="panel account-section" data-section="reviews" aria-labelledby="account-rev-title">
        <div class="account-section-head">
          <div>
            <h2 id="account-rev-title">我的评分与评论</h2>
          </div>
          <span class="dragon-mini" data-dragon="stamp" aria-hidden="true"></span>
        </div>
        <div id="account-reviews" role="status"><p class="small muted">正在加载我的评分与评论…</p></div>
      </section>` : ""}

      <section class="panel account-section" data-section="history" aria-labelledby="account-his-title">
        <div class="account-section-head">
          <div>
            <h2 id="account-his-title">烹饪工坊练习记录</h2>
          </div>
          <a class="text-link" href="#kitchen">去厨房练习 ${icon("chevronRight", { size: 14 })}</a>
        </div>
        <div id="account-history" role="status"><p class="small muted">正在加载练习记录…</p></div>
      </section>
      <p class="small form-message" data-account-status role="status"></p>
      </div></div>
    </div>`;

    const ordersHost = main.querySelector("#account-orders");
    const reviewsHost = main.querySelector("#account-reviews");
    const historyHost = main.querySelector("#account-history");
    const statOrders = main.querySelector("[data-stat-orders]");
    const ordersShortcut = main.querySelector("[data-orders-shortcut]");
    const ordersTabBtn = main.querySelector('[data-account-tab="orders"]');
    const statReviews = main.querySelector("[data-stat-reviews]");
    const statHistory = main.querySelector("[data-stat-history]");
    const reviewsTabBtn = main.querySelector('[data-account-tab="reviews"]');
    const historyTabBtn = main.querySelector('[data-account-tab="history"]');

    const byIdMap = new Map((catalog.dishes ?? []).map(d => [d.id, d]));
    mountAccountOrders(ordersHost, user, byIdMap, {
      onCountChange: total => {
        if (statOrders?.isConnected) statOrders.textContent = String(total);
        if (ordersShortcut?.isConnected) ordersShortcut.textContent = total ? `共 ${total} 笔订单` : "查看购买订单";
        if (ordersTabBtn?.isConnected) ordersTabBtn.querySelector("span").textContent = total ? `订单 (${total})` : "订单";
      },
    });

    const tablist = main.querySelector(".account-tablist");
    main.querySelector(".expo-profile-strip").addEventListener("click", event => {
      const key = event.target.closest("[data-expo-account]")?.dataset.expoAccount;
      if (!key) return;
      tablist.querySelector(`[data-account-tab="${key}"]`)?.click();
      main.querySelector(`.account-section[data-section="${key}"] h2`)?.scrollIntoView({block:"start"});
    });
    const signInLink = main.querySelector("[data-account-sign-in]");
    function applyTab(tab, animate = false) {
      const poses = { orders: "lantern", recent: "book", reviews: "letter", history: "wok", support: "heart" };
      main.querySelector(".dragon-left").dataset.dragon = poses[tab] || "heart";
      for (const button of tablist.querySelectorAll("[data-account-tab]")) {
        button.setAttribute("aria-pressed", String(button.dataset.accountTab === tab));
      }
      for (const section of main.querySelectorAll(".account-section")) {
        const wasHidden = section.hidden;
        section.hidden = tab !== "all" && section.dataset.section !== tab;
        if (animate && wasHidden && !section.hidden) animateEntrance(section);
      }
      if (view === "account") {
        const address = tab === "all" ? "#account" : `#account?tab=${tab}`;
        history.replaceState(null, "", address);
        if (signInLink) signInLink.href = loginLink(address);
      }
    }

    bindRecent(main,user,catalog);
    const tabs = [...tablist.querySelectorAll("[data-account-tab]")];
    const tab = params.get("tab") === "favorites" ? "support" : params.get("tab");
    const selectedTab = tabs.find(button => button.dataset.accountTab === tab);
    applyTab(selectedTab?.dataset.accountTab ?? "all");
    tablist.addEventListener("click", event => {
      const btn = event.target.closest("[data-account-tab]");
      if (btn) applyTab(btn.dataset.accountTab, true);
    });

    const importBtn = main.querySelector("[data-import-browser]");
    importBtn?.addEventListener("click", async () => {
      importBtn.disabled = true;
      const status = main.querySelector("[data-import-status]");
      try {
        const request = api("/api/import-browser", { favorites: browserFavorites() });
        const sourcePlayer = stored("xunwei-player");
        const imported = await request;
        if (stored("xunwei-player") === sourcePlayer) {
          forget("xunwei-player");
          forget("xunwei-favorites");
        }
        if (!onProfile({ user, favorites: imported.favorites }, user.id)) return;
        toast(`已导入 ${imported.added} 项收藏、${imported.attempts} 条练习记录`);
        if (importBtn.isConnected) {
          const current = new URLSearchParams(location.hash.split("?")[1]);
          mountAccount(main, user, view, current, onProfile, { ...ctx, favorites: new Set(imported.favorites) });
          main.dispatchEvent(new Event("support-refresh"));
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
        reviewsTabBtn.querySelector("span").textContent = `评价 (${rows.length})`;
        if (!rows.length) {
          reviewsHost.innerHTML = '<p class="muted account-empty">还没有评价。下次读档案或进厨房时，可以记下一点自己的感受。</p>';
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

    reviewsHost?.addEventListener("click", async event => {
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
        const data = user || stored("xunwei-player") ? await api(`/api/history?page=${pageNumber}`) : { rows: [] };
        if (!historyHost.isConnected) return;
        const rows = data.rows ?? [];
        const totalLabel = data.more ? `${rows.length}+` : String(rows.length);
        if (pageNumber === 1) {
          statHistory.textContent = totalLabel;
          historyTabBtn.querySelector("span").textContent = `练习 (${totalLabel})`;
        }
        historyHost.innerHTML = rows.length ? `<ul class="history">${rows.map(row => `<li>
          ${catalog && Object.hasOwn(catalog.recipes, row.dish)
            ? `<a class="text-link" href="#cook/${esc(row.dish)}">${esc(row.name)}</a>`
            : `<span>${esc(row.name)}</span>`}
          <span class="history-score"><strong>${row.total} 分</strong>${row.mode === "exploration" ? ' <span class="tag">自由探索</span>' : ""}</span>
          <time datetime="${esc(row.time)}">${esc(displayDate(row.time))}</time>
        </li>`).join("")}</ul>${pagination(data)}` : '<p class="muted account-empty">你的第一道菜还没开火。完成一次厨房练习，成绩就会出现在这里。</p>';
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

    if (user) loadMyReviews();
    loadHistory(1);
    return;
  }

  const registering = view === "register";
  const title = registering ? "注册账号" : "登录";
  const requestedReturn = params.get("return");
  const destination = requestedReturn === "#saved" ? "#account?tab=support" : requestedReturn;
  const accountReturn = /^#(?:(?:dish|cook|buy)\/[A-Za-z0-9_-]+|place\/[^?#\s]{1,120}|places(?:\?(?:region|q)=[^&#\s]{1,120})?|contribute(?:\?(?:new=1|(?:dish|draft)=[A-Za-z0-9_-]+))?|atlas|kitchen|map|admin|fun|guess|home|shop|checkout(?:\?from=cart)?|settings(?:\?section=addresses)?|account(?:\?tab=(?:orders|recent|favorites|reviews|history))?)$/;
  const cardsReturn = /^#cards(?:\?(?:tab=(?:draw|collection|trail|battle|market|rank)(?:&card=[A-Za-z0-9_-]+(?:%3[Aa]|:)[BAS])?(?:&invite=[A-Za-z0-9_-]{32})?(?:&owned=1)?(?:&q=[^&#]{1,960})?|invite=[A-Za-z0-9_-]{32}))?$/;
  const shopReturn = /^#cook\/[A-Za-z0-9_-]+\?mode=business$/;
  const supportReturn = /^#(?:support(?:\?dish=[A-Za-z0-9_-]+)?|account\?tab=support)$/;
  const safeReturn = accountReturn.test(destination) || cardsReturn.test(destination) || shopReturn.test(destination) || supportReturn.test(destination)
    ? destination : "#account";
  const alternate = registering ? loginLink(safeReturn) : `#register?return=${encodeURIComponent(safeReturn)}`;
  main.innerHTML = `<div class="account-page fieldguide folio-auth">
    <div class="museum-auth-layout">
    <aside class="museum-auth-cover" aria-label="寻味展馆">
      <p class="museum-brow">寻味展馆 / 手艺</p><p class="museum-auth-line">从一味，识一方。</p>
      <img src="/assets/paper-room-auth.webp" width="768" height="512" alt="" decoding="async">
    </aside>
    <section class="folio-sheet" aria-labelledby="folio-auth-title">
      <div class="folio-mast"><span>寻味非遗</span><span lang="en">FIELD NOTES</span></div>
      <header class="folio-auth-head">
        <p class="folio-kicker">${registering ? "注册账号" : "账号登录"}</p>
        <h1 id="folio-auth-title">${registering ? "初次见面。" : "欢迎回来。"}</h1>
        <p>${registering ? "开一本自己的寻味手记。" : "接着写你的寻味手记。"}</p>
      </header>
      <div class="folio-auth-art" aria-hidden="true">
        <span class="folio-peek folio-chibi" data-dragon="welcome"></span>
        <span class="folio-peek folio-fairy" data-dragon="fairy"></span>
      </div>
      <form class="site-form folio-credentials">
        <div><label>用户名<input class="input" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required maxlength="32"
          ${registering ? 'minlength="3" pattern="[A-Za-z0-9_]{3,32}" aria-describedby="username-hint"' : ""}></label>
          ${registering ? '<p class="folio-hint" id="username-hint">3–32 位英文字母、数字或下划线。</p>' : ""}
        </div>
        <div><div class="password-field">
          <label>密码<input class="input" id="account-password" type="password" name="password" autocomplete="${registering ? "new-password" : "current-password"}"
            required maxlength="128" ${registering ? 'minlength="10" aria-describedby="password-hint"' : ""}></label>
          <button class="password-toggle" type="button" aria-controls="account-password">${icon("eye", { size: 17 })}<span>显示密码</span></button>
        </div>
        ${registering ? '<p class="folio-hint" id="password-hint">10–128 个字符。</p>' : ""}</div>
        <p class="small form-message" role="status" aria-live="polite"></p>
        ${registering ? avatarPicker() : ""}
        <button class="folio-pill folio-submit" type="submit">${title} ${icon("arrowRight", { size: 17 })}</button>
        <p class="folio-switch">${registering ? "已有账号？" : "还没有账号？"}<a href="${esc(alternate)}">${registering ? "去登录" : "创建账号"}</a></p>
      </form>
      <div class="folio-imprint" aria-hidden="true"><i></i> 从一味，识一方 <i></i></div>
    </section>
    </div>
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

export function mountSettings(main, user, onProfile, params) {
  const name = user?.nickname || user?.username;
  const initial = avatarArt(user?.avatarId, name) || icon("user", { size: 24 });
  const headerMenu = document.querySelector("#appearance-menu");
  const curTheme = headerMenu?.querySelector("[name=appearance]:checked")?.value || "system";
  const curScale = headerMenu?.querySelector("[name=text-scale]:checked")?.value || "default";
  const curMotion = headerMenu?.querySelector("[name=background-motion]")?.checked ?? true;

  main.innerHTML = `<div class="wrap page settings-page fieldguide">
    <a class="text-link settings-back" href="#account">${icon("chevronLeft", { size: 15 })} 返回我的主页</a>
    <header class="settings-head">
      <div>
        <p class="folio-kicker">寻味手记 / 偏好与安全</p>
        <h1>设置</h1>
        <p class="muted">管理账号资料、用户收货地址、密码安全、界面外观与使用统计说明。</p>
      </div>
    </header>

    <section class="panel settings-card" aria-labelledby="settings-account-title">
      <h2 id="settings-account-title">${icon("user", { size: 18 })} 账号设置</h2>
      ${user ? `<div class="settings-profile-row">
        <span class="account-avatar" aria-hidden="true">${initial}</span>
        <div class="settings-profile-meta">
          <strong data-account-name>${esc(name)}</strong>
          <span>@${esc(user.username)} · ${user.role === "admin" ? "平台管理员" : "非遗寻味人"}</span>
        </div>
      </div>
      <div class="settings-list">
        <div class="settings-row">
          <div><strong>头像</strong><small>更换站内预设古风与非遗主题头像</small></div>
          <button class="button" type="button" data-change-avatar aria-haspopup="dialog">更换头像</button>
        </div>
        <div class="settings-row">
          <div><strong>显示昵称</strong><small data-settings-nickname>${user.nickname ? `当前昵称：${esc(user.nickname)}` : "未设置（默认显示登录用户名）"}</small></div>
          <button class="button" type="button" data-change-nickname aria-haspopup="dialog">修改昵称</button>
        </div>
        <div class="settings-row">
          <div><strong>登录密码</strong><small>10–128 个字符，保存后其他设备需要重新登录</small></div>
          <button class="button" type="button" data-change-password aria-haspopup="dialog">修改密码</button>
        </div>
        ${user.role === "admin" ? `<div class="settings-row">
          <div><strong>管理员后台</strong><small>进入运营统计、档案与内容审核工作台</small></div>
          <a class="button" href="#admin">${icon("shieldCheck", { size: 16 })} 进入后台</a>
        </div>` : ""}
      </div>` : `<div class="settings-row">
        <div><strong>尚未登录账号</strong><small>登录后可更换头像、修改昵称与密码，并同步打榜、订单与收货地址。</small></div>
        <a class="button primary" href="${esc(loginLink("#settings"))}">登录 / 注册</a>
      </div>`}
    </section>

    <section class="panel settings-card settings-address-card" id="settings-addresses" aria-labelledby="settings-address-title"></section>

    <section class="panel settings-card" aria-labelledby="settings-display-title">
      <h2 id="settings-display-title">${icon("sliders", { size: 18 })} 外观与显示</h2>
      <div class="settings-list">
        <div class="settings-row">
          <div><strong>主题外观</strong><small>支持跟随系统或手动切换浅色、深色模式</small></div>
          <div class="settings-segmented" role="radiogroup" aria-label="主题外观">
            <label><input type="radio" name="settings-appearance" value="system"${curTheme === "system" ? " checked" : ""}><span>跟随系统</span></label>
            <label><input type="radio" name="settings-appearance" value="light"${curTheme === "light" ? " checked" : ""}><span>浅色</span></label>
            <label><input type="radio" name="settings-appearance" value="dark"${curTheme === "dark" ? " checked" : ""}><span>深色</span></label>
          </div>
        </div>
        <div class="settings-row">
          <div><strong>页面字号</strong><small>调整全站正文与标签的阅读字号</small></div>
          <div class="settings-segmented" role="radiogroup" aria-label="页面字号">
            <label><input type="radio" name="settings-text-scale" value="default"${curScale === "default" ? " checked" : ""}><span>标准</span></label>
            <label><input type="radio" name="settings-text-scale" value="large"${curScale === "large" ? " checked" : ""}><span>较大</span></label>
            <label><input type="radio" name="settings-text-scale" value="xlarge"${curScale === "xlarge" ? " checked" : ""}><span>大号</span></label>
          </div>
        </div>
        <div class="settings-row">
          <div><strong>背景微动效</strong><small>控制吉祥物呼吸、漂浮与过渡微动效</small></div>
          <label class="settings-switch">
            <input type="checkbox" role="switch" name="settings-motion"${curMotion ? " checked" : ""} aria-label="开启背景微动效">
          </label>
        </div>
      </div>
    </section>

    <section class="panel settings-card" aria-labelledby="settings-privacy-title">
      <h2 id="settings-privacy-title">${icon("shieldCheck", { size: 18 })} 使用统计说明</h2>
      <p class="small muted settings-privacy-copy">为了解哪些功能好用，站内统计游客和登录用户的页面分区、常用操作次数和页面打开时长（包括后台仍可上报的标签页），不采集聊天、搜索或表单内容。游客用本站 30 天匿名 Cookie 去重，使用记录保留最近 90 天，管理员只看汇总。启用浏览器的全局隐私控制（GPC）或「请勿跟踪」后，本浏览器不会上报使用数据。</p>
    </section>

    ${user ? `<div class="settings-logout-wrap">
      <button class="button destructive-subtle settings-logout-btn" type="button" data-logout>退出登录</button>
      <p class="small form-message" data-settings-status role="status"></p>
    </div>` : ""}

    ${user ? `<dialog id="password-dialog" class="action-dialog" aria-labelledby="change-password-title" aria-describedby="change-password-note">
      <span class="dragon-float" data-dragon="shy" aria-hidden="true"></span>
      <h2 id="change-password-title">修改密码</h2>
      <p id="change-password-note">新密码需为 10–128 个字符。保存后，其他设备需要重新登录。</p>
      <form class="site-form">
        <label>当前密码<input class="input" type="password" name="currentPassword" autocomplete="current-password" required maxlength="128" autofocus></label>
        <label>新密码<input class="input" type="password" name="newPassword" autocomplete="new-password" required minlength="10" maxlength="128"></label>
        <label>确认新密码<input class="input" type="password" name="repeatPassword" autocomplete="new-password" required minlength="10" maxlength="128"></label>
        <p class="small form-message" role="status"></p>
        <div class="actions">
          <button class="button" type="button" data-cancel-password>取消</button>
          <button class="button primary" type="submit">保存新密码</button>
        </div>
      </form>
    </dialog>
    <dialog id="avatar-dialog" class="action-dialog" aria-labelledby="avatar-title">
      <span class="dragon-float" data-dragon="welcome" aria-hidden="true"></span>
      <h2 id="avatar-title">更换头像</h2>
      <form class="site-form">
        ${avatarPicker(user.avatarId)}
        <p class="small form-message" role="status"></p>
        <div class="avatar-edit-actions"><button class="button" type="button" data-close-avatar>取消</button>
          <button class="button primary" type="submit">保存头像</button></div>
      </form>
    </dialog>
    <dialog id="nickname-dialog" class="action-dialog" aria-labelledby="nickname-title">
      <span class="dragon-float" data-dragon="stamp" aria-hidden="true"></span>
      <h2 id="nickname-title">修改显示昵称</h2>
      <p>昵称最多 24 个字符，会显示在评论、PK 和排行榜。留空时显示登录用户名。</p>
      <form class="site-form">
        <label>显示昵称<input class="input" name="nickname" maxlength="48" autocomplete="nickname" autofocus></label>
        <p class="small form-message" role="status"></p>
        <div class="actions"><button class="button" type="button" data-close-nickname>取消</button>
          <button class="button primary" type="submit">保存昵称</button></div>
      </form>
    </dialog>` : ""}
  </div>`;

  mountAddressSettings(main.querySelector("#settings-addresses"), user, {
    highlight: params?.get("section") === "addresses",
  });

  // Sync appearance controls bidirectionally with #appearance-menu in header
  const syncFromHeader = ({ detail } = {}) => {
    const t = detail?.theme ?? headerMenu?.querySelector("[name=appearance]:checked")?.value ?? "system";
    const s = detail?.textScale ?? headerMenu?.querySelector("[name=text-scale]:checked")?.value ?? "default";
    const m = detail?.animated ?? headerMenu?.querySelector("[name=background-motion]")?.checked ?? true;
    for (const r of main.querySelectorAll("[name=settings-appearance]")) r.checked = r.value === t;
    for (const r of main.querySelectorAll("[name=settings-text-scale]")) r.checked = r.value === s;
    const sw = main.querySelector("[name=settings-motion]");
    if (sw) sw.checked = Boolean(m);
  };
  main.addEventListener("change", event => {
    const target = event.target;
    if (!headerMenu) return;
    if (target.name === "settings-appearance") {
      const radio = headerMenu.querySelector(`[name=appearance][value="${target.value}"]`);
      if (radio) { radio.checked = true; radio.dispatchEvent(new Event("change", { bubbles: true })); }
    } else if (target.name === "settings-text-scale") {
      const radio = headerMenu.querySelector(`[name=text-scale][value="${target.value}"]`);
      if (radio) { radio.checked = true; radio.dispatchEvent(new Event("change", { bubbles: true })); }
    } else if (target.name === "settings-motion") {
      const box = headerMenu.querySelector("[name=background-motion]");
      if (box) { box.checked = target.checked; box.dispatchEvent(new Event("change", { bubbles: true })); }
    }
  });
  window.addEventListener("xunwei-appearance-change", syncFromHeader);

  if (user) {
    const avatarTrigger = main.querySelector("[data-change-avatar]");
    const avatarDialog = main.querySelector("#avatar-dialog");
    const avatarForm = avatarDialog.querySelector("form");
    const avatarStatus = avatarForm.querySelector("[role=status]");
    const avatarSubmit = avatarForm.querySelector("[type=submit]");
    const avatarCancel = avatarForm.querySelector("[data-close-avatar]");
    avatarTrigger.addEventListener("click", () => {
      avatarForm.elements.avatarId.value = user.avatarId ?? "";
      avatarStatus.textContent = "";
      avatarDialog.showModal();
    });
    avatarCancel.addEventListener("click", () => avatarDialog.close());
    avatarDialog.addEventListener("cancel", event => {
      if (avatarSubmit.disabled) event.preventDefault();
    });
    avatarDialog.addEventListener("close", () => avatarTrigger.focus({ preventScroll: true }));
    avatarForm.addEventListener("submit", async event => {
      event.preventDefault();
      const avatarId = avatarForm.elements.avatarId.value;
      avatarSubmit.disabled = avatarCancel.disabled = true;
      avatarStatus.textContent = "";
      try {
        const result = await api("/api/avatar", { avatarId });
        if (!onProfile(result, user.id)) return;
        user = result.user;
        if (!avatarDialog.isConnected) return;
        main.querySelector(".account-avatar").innerHTML = avatarArt(user.avatarId, user.nickname || user.username);
        avatarDialog.close();
        toast("头像已保存");
      } catch (error) {
        avatarStatus.textContent = error.message;
      } finally {
        avatarSubmit.disabled = avatarCancel.disabled = false;
      }
    });
    bindPasswordDialog(main);
    bindNicknameDialog(main, user, result => {
      if (!onProfile(result, user.id)) return false;
      user = result.user;
      return true;
    });

    const logoutBtn = main.querySelector("[data-logout]");
    const settingsStatus = main.querySelector("[data-settings-status]");
    logoutBtn?.addEventListener("click", async () => {
      logoutBtn.disabled = true;
      try {
        await api("/api/logout", {});
        if (!onProfile({ user: null, favorites: [] }, user.id)) return;
        location.hash = "#home";
        toast("已退出登录");
      } catch (error) {
        if (settingsStatus?.isConnected) settingsStatus.textContent = error.message;
      } finally {
        logoutBtn.disabled = false;
      }
    });
  }

  return () => window.removeEventListener("xunwei-appearance-change", syncFromHeader);
}
