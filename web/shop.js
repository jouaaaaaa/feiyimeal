import { animateFeedback, esc, toast } from "./common.js";
import { icon } from "./icons.js";
import { openAddressDialog } from "./address-settings.js";
import { openOrderDetailDialog } from "./orders.js";
import {
  addToCart,
  cartCount,
  claimCoupon,
  claimedCoupons,
  clearCart,
  fetchAllProducts,
  fetchProductDetail,
  fetchRecommendations,
  formatAddressFull,
  formatAddressRegion,
  formatMoney,
  formatSales,
  getCart,
  getPendingCheckout,
  loadAddresses,
  maskPhone,
  PLATFORM_COUPONS,
  priceHtml,
  productArtwork,
  removeFromCart,
  setCartQuantity,
  setPendingCheckout,
  submitOrder,
} from "./shop-data.js";

const HOT_KEYWORDS = ["螺蛳粉", "西湖龙井", "北京烤鸭", "宣威火腿", "周村烧饼", "广式月饼", "茉莉花茶", "麻婆豆腐"];
const FAVORITE_GOODS_KEY = "xunwei-shop-favs-v1";

function loadFavGoods() {
  try {
    const raw = JSON.parse(localStorage.getItem(FAVORITE_GOODS_KEY) || "[]");
    return new Set(Array.isArray(raw) ? raw : []);
  } catch {
    return new Set();
  }
}

function toggleFavGood(productId) {
  const favs = loadFavGoods();
  const next = !favs.has(productId);
  if (next) favs.add(productId);
  else favs.delete(productId);
  try { localStorage.setItem(FAVORITE_GOODS_KEY, JSON.stringify([...favs])); } catch { /* ignore */ }
  return next;
}

function placeHref(province, city = "") {
  if (!province) return "#places";
  const p = encodeURIComponent(province);
  if (!city || city === province) return `#place/${p}`;
  return `#place/${p}/${encodeURIComponent(city)}`;
}

function tbProductCard(product, byId, { compact = false } = {}) {
  const firstCoupon = product.coupons?.[0];
  return `
    <article class="tb-card${compact ? " is-compact" : ""}" data-product-card="${esc(product.id)}">
      <div class="tb-card-media-wrap">
        <a class="tb-card-media" href="#buy/${esc(product.id)}">
          ${productArtwork(product, byId)}
          ${product.recommendReason ? `<span class="tb-card-reason">${esc(product.recommendReason)}</span>` : ""}
        </a>
        <a class="tb-card-origin" href="${placeHref(product.province, product.city)}" title="查看${esc(product.province)}·${esc(product.city)}地方介绍">
          ${icon("mapPin", { size: 12 })} ${esc(product.province)} · ${esc(product.city)}
        </a>
      </div>
      <div class="tb-card-body">
        <h3 class="tb-card-title">
          <a href="#buy/${esc(product.id)}">
            <span class="tb-prefix-badge">${esc(product.shopBadge || "非遗严选")}</span>${esc(product.title)}
          </a>
        </h3>
        <div class="tb-card-tags">
          ${firstCoupon ? `<span class="tb-tag-promo">${esc(firstCoupon.label)}</span>` : ""}
          ${(product.tags || []).slice(0, 2).map(t => `<span class="tb-tag-soft">${esc(t)}</span>`).join("")}
        </div>
        <div class="tb-card-price-row">
          ${priceHtml(product.price)}
          <del class="tb-orig-price">¥${formatMoney(product.originalPrice)}</del>
          <span class="tb-sales">${esc(formatSales(product.monthlySales))}人付款</span>
        </div>
        <div class="tb-card-foot">
          <span class="tb-card-shop">${esc(product.shopName)}</span>
          <a class="tb-card-buy-link" href="#buy/${esc(product.id)}">去购买</a>
        </div>
      </div>
    </article>
  `;
}

export function openCartDrawer(user, byId) {
  const dialog = document.createElement("dialog");
  dialog.className = "action-dialog tb-cart-dialog";
  dialog.setAttribute("aria-labelledby", "tb-cart-title");

  function renderCart() {
    const items = getCart();
    const totalQty = cartCount(items);
    const totalAmount = items.reduce((sum, it) => sum + (Number(it.price) || 0) * (Number(it.quantity) || 1), 0);

    dialog.innerHTML = `
      <header class="tb-cart-head">
        <div>
          <h2 id="tb-cart-title">${icon("shoppingCart", { size: 19 })} 购物车 <span>(${totalQty})</span></h2>
          <p class="small muted">寻味非遗好物满额享跨店立减与全国包邮</p>
        </div>
        <button type="button" class="icon-button" data-close-cart aria-label="关闭购物车">${icon("close", { size: 18 })}</button>
      </header>
      <div class="tb-cart-body">
        ${items.length ? `
          <ul class="tb-cart-list">
            ${items.map(it => `
              <li class="tb-cart-item" data-cart-prod="${esc(it.productId)}" data-cart-sku="${esc(it.skuId)}">
                <a class="tb-cart-thumb" href="#buy/${esc(it.productId)}" data-close-cart>${productArtwork(it, byId)}</a>
                <div class="tb-cart-info">
                  <a class="tb-cart-name" href="#buy/${esc(it.productId)}" data-close-cart>${esc(it.title)}</a>
                  <p class="tb-cart-sku">${esc(it.skuName)}</p>
                  <div class="tb-cart-row-bottom">
                    ${priceHtml(it.price)}
                    <div class="tb-qty-stepper is-sm">
                      <button type="button" data-cart-dec aria-label="减少数量">−</button>
                      <span aria-label="数量">${it.quantity}</span>
                      <button type="button" data-cart-inc aria-label="增加数量">+</button>
                    </div>
                  </div>
                </div>
                <button type="button" class="icon-button tb-cart-del" data-cart-remove aria-label="移出购物车">${icon("trash", { size: 15 })}</button>
              </li>
            `).join("")}
          </ul>
        ` : `
          <div class="tb-cart-empty">
            <div class="order-empty-icon" aria-hidden="true">${icon("shoppingCart", { size: 30 })}</div>
            <strong>购物车还是空的</strong>
            <p class="small muted">挑几样地道非遗好物加入购物车吧！</p>
            <a class="button primary tb-btn-orange" href="#shop" data-close-cart>逛逛好物市集</a>
          </div>
        `}
      </div>
      ${items.length ? `
        <footer class="tb-cart-foot">
          <div class="tb-cart-total">
            <span class="small muted">合计（不含优惠）：</span>
            ${priceHtml(totalAmount, { large: true })}
          </div>
          <button type="button" class="tb-cta-buy" data-cart-checkout>去结算 (${totalQty})</button>
        </footer>
      ` : ""}
    `;
  }

  dialog.addEventListener("click", event => {
    if (event.target.closest("[data-close-cart]")) {
      dialog.close();
      return;
    }
    const row = event.target.closest("[data-cart-prod]");
    if (row) {
      const { cartProd: pid, cartSku: sid } = row.dataset;
      const current = getCart().find(i => i.productId === pid && i.skuId === sid);
      if (event.target.closest("[data-cart-dec]") && current) {
        setCartQuantity(pid, sid, current.quantity - 1);
        renderCart();
        return;
      }
      if (event.target.closest("[data-cart-inc]") && current) {
        setCartQuantity(pid, sid, current.quantity + 1);
        renderCart();
        return;
      }
      if (event.target.closest("[data-cart-remove]")) {
        removeFromCart(pid, sid);
        renderCart();
        return;
      }
    }
    if (event.target.closest("[data-cart-checkout]")) {
      const items = getCart();
      if (!items.length) return;
      setPendingCheckout(items, { fromCart: true });
      dialog.close();
      location.hash = "#checkout?from=cart";
    }
  });

  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  renderCart();
  dialog.showModal();
}

function openAddressPickerDialog(user, addresses, selectedId, { onPick, onUpdated }) {
  const dialog = document.createElement("dialog");
  dialog.className = "action-dialog tb-addr-picker";
  dialog.setAttribute("aria-labelledby", "tb-addr-picker-title");

  let currentList = [...addresses];

  function render() {
    dialog.innerHTML = `
      <header class="addr-dialog-head">
        <div>
          <h2 id="tb-addr-picker-title">选择收货地址</h2>
          <p class="small muted">地址与「设置 → 用户地址设置」实时同步</p>
        </div>
        <button type="button" class="icon-button" data-close-picker aria-label="关闭">${icon("close", { size: 18 })}</button>
      </header>
      <div class="tb-picker-list">
        ${currentList.length ? currentList.map(addr => `
          <button type="button" class="tb-picker-item${addr.id === selectedId ? " is-selected" : ""}" data-pick-addr="${esc(addr.id)}">
            <div class="tb-picker-check" aria-hidden="true">${addr.id === selectedId ? icon("check", { size: 15 }) : ""}</div>
            <div class="tb-picker-copy">
              <div class="addr-card-top">
                <strong>${esc(addr.recipient)}</strong>
                <span>${esc(maskPhone(addr.phone))}</span>
                ${addr.isDefault ? '<span class="addr-badge-default">默认</span>' : ""}
                ${addr.tag ? `<span class="addr-badge-tag">${esc(addr.tag)}</span>` : ""}
              </div>
              <p>${esc(formatAddressFull(addr))}</p>
            </div>
          </button>
        `).join("") : '<p class="small muted tb-picker-empty">还没有保存任何收货地址，点击下方立即新增。</p>'}
      </div>
      <footer class="actions tb-picker-foot">
        <a class="button" href="#settings?section=addresses" data-close-picker>${icon("settings", { size: 15 })} 前往地址设置</a>
        <button type="button" class="button primary tb-btn-orange" data-picker-add>${icon("plus", { size: 15 })} 新增收货地址</button>
      </footer>
    `;
  }

  dialog.addEventListener("click", event => {
    if (event.target.closest("[data-close-picker]")) {
      dialog.close();
      return;
    }
    const pick = event.target.closest("[data-pick-addr]");
    if (pick) {
      const id = Number(pick.dataset.pickAddr);
      const chosen = currentList.find(a => a.id === id);
      if (chosen) onPick?.(chosen);
      dialog.close();
      return;
    }
    if (event.target.closest("[data-picker-add]")) {
      openAddressDialog({
        user,
        onSaved: res => {
          currentList = res.addresses;
          onUpdated?.(res.addresses, res.address);
          if (res.address) {
            onPick?.(res.address);
            dialog.close();
          } else {
            render();
          }
        },
      });
    }
  });

  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  render();
  dialog.showModal();
}

// ============================================================================
// 1. 好物市集 & 商品购买推荐页 (#shop)
// ============================================================================
export function mountShop(main, user, params, ctx) {
  const { byId } = ctx;
  let activeCategory = params.get("category") || "";
  let activeProvince = params.get("province") || "";
  let activeSort = params.get("sort") || "recommend";
  let searchQuery = params.get("q") || "";
  let allProducts = [];
  let categories = [];
  let provinces = [];

  main.innerHTML = `
    <div class="wrap page tb-shop-page">
      <section class="tb-shop-hero" aria-labelledby="tb-shop-title">
        <div class="tb-shop-hero-top">
          <div>
            <p class="tb-shop-kicker">${icon("store", { size: 15 })} 寻味好物市集 · 产地直发</p>
            <h1 id="tb-shop-title">非遗好物购买推荐</h1>
            <p class="tb-shop-sub">严选全国国家级与地方非遗风味特产，品味档案里的地道中国味。</p>
          </div>
          <div class="tb-shop-hero-links">
            <a class="tb-pill-link" href="#account?tab=orders">${icon("packageBox", { size: 16 })} <span>我的订单</span></a>
            <a class="tb-pill-link" href="#settings?section=addresses">${icon("mapPin", { size: 16 })} <span>收货地址</span></a>
            <button type="button" class="tb-pill-link is-cart" data-open-cart>
              ${icon("shoppingCart", { size: 16 })} <span>购物车</span>
              <em class="tb-cart-badge" data-cart-badge>${cartCount()}</em>
            </button>
          </div>
        </div>
        <form class="tb-search-bar" data-tb-search role="search">
          <div class="tb-search-box">
            <span class="tb-search-tag">非遗严选</span>
            <input type="search" name="q" value="${esc(searchQuery)}" maxlength="60"
              aria-label="搜索非遗商品" placeholder="搜螺蛳粉、西湖龙井、烤鸭、宣威火腿…">
            <button type="submit" class="tb-search-btn">搜索好物</button>
          </div>
          <div class="tb-hot-words" aria-label="热门搜索">
            <span>热搜：</span>
            ${HOT_KEYWORDS.map(w => `<button type="button" data-hot-word="${esc(w)}">${esc(w)}</button>`).join("")}
          </div>
        </form>
      </section>

      <section class="tb-rec-banner" aria-labelledby="tb-rec-title">
        <header class="tb-section-head">
          <div>
            <h2 id="tb-rec-title">${icon("sparkles", { size: 19 })} 猜你喜欢 · 为你推荐</h2>
            <p class="small muted">结合你的寻味浏览足迹、家乡美食与口碑热销智能推荐</p>
          </div>
          <button type="button" class="text-link" data-refresh-recs>换一批推荐</button>
        </header>
        <div class="tb-card-grid tb-rec-grid" data-shop-recs>
          <p class="small muted">正在生成个性化好物推荐…</p>
        </div>
      </section>

      <section class="tb-catalog-section" aria-labelledby="tb-catalog-title">
        <div class="tb-filter-bar">
          <div class="tb-cat-tabs" role="tablist" aria-label="商品分类" data-cat-tabs>
            <button type="button" role="tab" class="tb-cat-tab" data-cat="" aria-selected="true">全部好物</button>
          </div>
          <div class="tb-sort-controls">
            <div class="tb-sort-pills" role="group" aria-label="排序方式" data-sort-pills>
              <button type="button" data-sort="recommend" aria-pressed="${activeSort === "recommend"}">综合推荐</button>
              <button type="button" data-sort="sales" aria-pressed="${activeSort === "sales"}">销量优先</button>
              <button type="button" data-sort="price_asc" aria-pressed="${activeSort === "price_asc"}">价格 ↑</button>
              <button type="button" data-sort="price_desc" aria-pressed="${activeSort === "price_desc"}">价格 ↓</button>
              <button type="button" data-sort="rating" aria-pressed="${activeSort === "rating"}">口碑好评</button>
            </div>
            <select class="input tb-prov-select" data-prov-select aria-label="按产地省份筛选">
              <option value="">全部产地</option>
            </select>
          </div>
        </div>
        <div class="tb-catalog-meta">
          <h2 id="tb-catalog-title" class="sr-only">全部非遗商品列表</h2>
          <p class="small muted" data-shop-count role="status">正在加载好物列表…</p>
          <button type="button" class="text-link" data-clear-shop-filters hidden>清除筛选</button>
        </div>
        <div class="tb-card-grid" data-shop-grid></div>
      </section>
    </div>
  `;

  const recHost = main.querySelector("[data-shop-recs]");
  const gridHost = main.querySelector("[data-shop-grid]");
  const catTabs = main.querySelector("[data-cat-tabs]");
  const provSelect = main.querySelector("[data-prov-select]");
  const countEl = main.querySelector("[data-shop-count]");
  const clearBtn = main.querySelector("[data-clear-shop-filters]");
  const searchForm = main.querySelector("[data-tb-search]");
  const badgeEl = main.querySelector("[data-cart-badge]");
  let recOffset = 0;
  let recPool = [];

  const ac = new AbortController();
  const { signal } = ac;
  const onCartChange = () => {
    if (badgeEl?.isConnected) badgeEl.textContent = String(cartCount());
  };
  window.addEventListener("xunwei-cart-change", onCartChange, { signal });

  function renderRecs() {
    if (!recHost.isConnected) return;
    if (!recPool.length) {
      recHost.innerHTML = '<p class="small muted">暂无推荐商品。</p>';
      return;
    }
    const slice = [];
    for (let i = 0; i < Math.min(4, recPool.length); i++) {
      slice.push(recPool[(recOffset + i) % recPool.length]);
    }
    recHost.innerHTML = slice.map(p => tbProductCard(p, byId, { compact: true })).join("");
  }

  function applyFilters(updateUrl = false) {
    if (!gridHost.isConnected) return;
    const q = searchQuery.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/) : [];
    const filtered = allProducts.filter(p => {
      if (activeCategory && p.category !== activeCategory) return false;
      if (activeProvince && p.province !== activeProvince) return false;
      if (tokens.length) {
        const hay = `${p.title} ${p.subtitle} ${p.province} ${p.city} ${p.category} ${p.shopName} ${(p.tags || []).join(" ")}`.toLowerCase();
        if (!tokens.every(t => hay.includes(t))) return false;
      }
      return true;
    });

    if (activeSort === "sales") filtered.sort((a, b) => b.monthlySales - a.monthlySales);
    else if (activeSort === "price_asc") filtered.sort((a, b) => a.price - b.price || b.monthlySales - a.monthlySales);
    else if (activeSort === "price_desc") filtered.sort((a, b) => b.price - a.price || b.monthlySales - a.monthlySales);
    else if (activeSort === "rating") filtered.sort((a, b) => b.rating - a.rating || b.reviewCount - a.reviewCount);
    else filtered.sort((a, b) => (b.monthlySales * 0.6 + b.reviewCount * 1.2) - (a.monthlySales * 0.6 + a.reviewCount * 1.2));

    for (const tab of catTabs.querySelectorAll("[data-cat]")) {
      tab.setAttribute("aria-selected", String(tab.dataset.cat === activeCategory));
    }
    for (const btn of main.querySelectorAll("[data-sort]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.sort === activeSort));
    }
    provSelect.value = activeProvince;
    clearBtn.hidden = !(activeCategory || activeProvince || searchQuery.trim());
    countEl.textContent = `共为你找到 ${filtered.length} 件非遗好物`;
    gridHost.innerHTML = filtered.length
      ? filtered.map(p => tbProductCard(p, byId)).join("")
      : `<div class="tb-empty-box"><p class="muted">没有找到匹配的非遗商品，试试其他关键词或切换分类。</p></div>`;

    if (updateUrl) {
      const next = new URLSearchParams();
      if (searchQuery.trim()) next.set("q", searchQuery.trim());
      if (activeCategory) next.set("category", activeCategory);
      if (activeProvince) next.set("province", activeProvince);
      if (activeSort !== "recommend") next.set("sort", activeSort);
      const qs = next.toString();
      history.replaceState(null, "", `#shop${qs ? `?${qs}` : ""}`);
      animateFeedback(gridHost, { distance: 5, duration: 180 });
    }
  }

  searchForm.addEventListener("submit", event => {
    event.preventDefault();
    searchQuery = searchForm.elements.q.value.trim();
    applyFilters(true);
  }, { signal });
  searchForm.elements.q.addEventListener("input", () => {
    searchQuery = searchForm.elements.q.value;
    applyFilters(true);
  }, { signal });

  main.addEventListener("click", event => {
    if (event.target.closest("[data-open-cart]")) {
      openCartDrawer(user, byId);
      return;
    }
    const hot = event.target.closest("[data-hot-word]");
    if (hot) {
      searchQuery = hot.dataset.hotWord;
      searchForm.elements.q.value = searchQuery;
      applyFilters(true);
      gridHost.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (event.target.closest("[data-refresh-recs]")) {
      recOffset = (recOffset + 4) % Math.max(1, recPool.length);
      renderRecs();
      animateFeedback(recHost, { distance: 4, duration: 170 });
      return;
    }
    const catBtn = event.target.closest("[data-cat]");
    if (catBtn) {
      activeCategory = catBtn.dataset.cat;
      applyFilters(true);
      return;
    }
    const sortBtn = event.target.closest("[data-sort]");
    if (sortBtn) {
      activeSort = sortBtn.dataset.sort;
      applyFilters(true);
      return;
    }
    if (event.target.closest("[data-clear-shop-filters]")) {
      activeCategory = "";
      activeProvince = "";
      searchQuery = "";
      searchForm.elements.q.value = "";
      applyFilters(true);
    }
  }, { signal });

  provSelect.addEventListener("change", () => {
    activeProvince = provSelect.value;
    applyFilters(true);
  }, { signal });

  Promise.all([
    fetchAllProducts(),
    fetchRecommendations({ limit: 12 }, user),
  ]).then(([catalogData, recData]) => {
    if (!gridHost.isConnected || signal.aborted) return;
    allProducts = catalogData.products || [];
    categories = catalogData.categories || [];
    provinces = catalogData.provinces || [];
    recPool = recData.products || allProducts.slice(0, 8);

    catTabs.innerHTML = `<button type="button" role="tab" class="tb-cat-tab" data-cat="" aria-selected="${activeCategory === ""}">全部好物 (${allProducts.length})</button>`
      + categories.map(cat => `<button type="button" role="tab" class="tb-cat-tab" data-cat="${esc(cat)}" aria-selected="${activeCategory === cat}">${esc(cat)}</button>`).join("");
    provSelect.innerHTML = `<option value="">全部产地</option>${provinces.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join("")}`;
    renderRecs();
    applyFilters(false);
  }).catch(err => {
    if (gridHost.isConnected && !signal.aborted) {
      gridHost.innerHTML = `<p class="small form-message">${esc(err.message || "好物目录加载失败")}</p>`;
    }
  });

  return () => ac.abort();
}

// ============================================================================
// 2. 模仿淘宝的购买页面 (#buy/<productId>)
// ============================================================================
export function mountBuyPage(main, user, productId, params, ctx) {
  const { byId } = ctx;
  main.innerHTML = `
    <div class="wrap page tb-buy-page">
      <div class="tb-loading-card" role="status">正在加载宝贝详情与优惠信息…</div>
    </div>
  `;

  let product = null;
  let related = [];
  let selectedSku = null;
  let quantity = 1;
  let addresses = [];
  let selectedAddress = null;
  let activeGalleryTab = "main";
  let activeDetailTab = "detail";
  let activeReviewTag = "全部";
  let claimed = claimedCoupons();

  const ac = new AbortController();
  const { signal } = ac;
  const onCartChange = () => {
    for (const el of main.querySelectorAll("[data-cart-badge]")) {
      el.textContent = String(cartCount());
    }
  };
  window.addEventListener("xunwei-cart-change", onCartChange, { signal });

  function renderGalleryStage() {
    const stage = main.querySelector("[data-gallery-stage]");
    if (!stage || !product) return;
    const dish = byId.get(product.dishId);
    if (activeGalleryTab === "main") {
      stage.innerHTML = `
        <div class="tb-gallery-photo-wrap">
          ${productArtwork(product, byId, { eager: true })}
          <span class="tb-gallery-corner">${esc(product.heritageLevel || "非遗严选")} · ${esc(product.province)}直发</span>
          <span class="tb-gallery-rating-pill">${icon("starFill", { size: 12 })} ${product.rating.toFixed(1)} · 99%好评</span>
        </div>
      `;
    } else if (activeGalleryTab === "heritage") {
      stage.innerHTML = `
        <div class="tb-gallery-card-slide is-heritage">
          <p class="tb-slide-kicker">非遗技艺溯源卡</p>
          <h3>${esc(dish?.name || product.title)}</h3>
          <p class="tb-slide-place">
            ${icon("mapPin", { size: 14 })}
            <a class="text-link" href="${placeHref(product.province)}">${esc(product.province)}</a> ·
            <a class="text-link" href="${placeHref(product.province, product.city)}">${esc(product.city)}</a> · ${esc(product.heritageLevel)}
          </p>
          <p class="tb-slide-desc">${esc(dish?.summary || product.subtitle)}</p>
          ${dish?.registry?.title ? `<div class="tb-slide-meta"><strong>名录项目：</strong>${esc(dish.registry.title)}${dish.registry.batch ? ` (${esc(dish.registry.batch)})` : ""}</div>` : ""}
          <div class="actions">
            <a class="button" href="#dish/${esc(product.dishId)}">查看非遗档案 ${icon("chevronRight", { size: 14 })}</a>
            <a class="button" href="${placeHref(product.province, product.city)}">${icon("mapPin", { size: 14 })} ${esc(product.city)}地方介绍</a>
          </div>
        </div>
      `;
    } else if (activeGalleryTab === "specs") {
      stage.innerHTML = `
        <div class="tb-gallery-card-slide is-specs">
          <p class="tb-slide-kicker">可选规格一览</p>
          <h3>${esc(product.title)}</h3>
          <ul class="tb-slide-sku-list">
            ${product.skus.map(s => `
              <li>
                <div><strong>${esc(s.name)}</strong><small>${esc(s.specNote || "")}</small></div>
                <span>¥${formatMoney(s.price)}</span>
              </li>
            `).join("")}
          </ul>
        </div>
      `;
    } else {
      stage.innerHTML = `
        <div class="tb-gallery-card-slide is-service">
          <p class="tb-slide-kicker">产地直发 · 放心购保障</p>
          <h3>从 ${esc(product.shippingFrom)} 鲜享直达</h3>
          <ul class="tb-slide-service-list">
            ${(product.services || []).map(sv => `<li>${icon("shieldCheck", { size: 16 })} <span>${esc(sv)}</span></li>`).join("")}
          </ul>
          <p class="small muted">每笔订单均记录于「我的主页 → 我的订单」，物流状态全程可查。</p>
        </div>
      `;
    }
    for (const btn of main.querySelectorAll("[data-gallery-tab]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.galleryTab === activeGalleryTab));
    }
  }

  function syncPriceAndSku() {
    if (!product || !selectedSku) return;
    const priceBox = main.querySelector("[data-tb-live-price]");
    const origBox = main.querySelector("[data-tb-live-orig]");
    const stockBox = main.querySelector("[data-tb-live-stock]");
    const subtotalBox = main.querySelector("[data-tb-live-subtotal]");
    const qtyInput = main.querySelector("[data-tb-qty-val]");
    const promoHint = main.querySelector("[data-tb-promo-hint]");

    if (priceBox) priceBox.innerHTML = priceHtml(selectedSku.price, { large: true });
    if (origBox) origBox.textContent = `¥${formatMoney(selectedSku.originalPrice || product.originalPrice)}`;
    if (stockBox) stockBox.textContent = `库存 ${selectedSku.stock} 件`;
    if (qtyInput) qtyInput.textContent = String(quantity);
    const subtotal = selectedSku.price * quantity;
    const bestCoupon = (product.coupons || []).filter(c => subtotal >= c.minAmount).sort((a, b) => b.discount - a.discount)[0];
    if (subtotalBox) {
      subtotalBox.innerHTML = bestCoupon
        ? `预估券后：<strong>¥${formatMoney(subtotal - bestCoupon.discount)}</strong> <small>(已减 ¥${bestCoupon.discount})</small>`
        : `小计：<strong>¥${formatMoney(subtotal)}</strong>`;
    }
    if (promoHint) {
      promoHint.textContent = bestCoupon ? `当前满足「${bestCoupon.label}」，下单直减 ¥${bestCoupon.discount}` : "跨店满减 · 领券下单更优惠";
    }
    for (const btn of main.querySelectorAll("[data-sku-id]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.skuId === selectedSku.id));
    }
  }

  function syncDeliveryAddress() {
    const target = main.querySelector("[data-tb-delivery-dest]");
    if (!target) return;
    if (selectedAddress) {
      target.innerHTML = `
        <button type="button" class="tb-delivery-btn" data-pick-delivery>
          <strong>${esc(formatAddressRegion(selectedAddress))}</strong>
          <span class="tb-delivery-who">（${esc(selectedAddress.recipient)} 收）</span>
          ${icon("chevronDown", { size: 15 })}
        </button>
      `;
    } else {
      target.innerHTML = `
        <button type="button" class="tb-delivery-btn is-empty" data-pick-delivery>
          <span>尚未设置收货地址 · 点击立即添加</span>
          ${icon("chevronRight", { size: 15 })}
        </button>
      `;
    }
  }

  function renderReviewsList() {
    const host = main.querySelector("[data-tb-reviews-list]");
    if (!host || !product) return;
    const allReviews = product.reviews || [];
    const filtered = activeReviewTag === "全部"
      ? allReviews
      : allReviews.filter(r => (r.tags || []).includes(activeReviewTag));
    host.innerHTML = filtered.length ? filtered.map(r => `
      <article class="tb-review-item">
        <div class="tb-review-head">
          <div class="tb-review-user">
            <span class="tb-review-avatar" aria-hidden="true">${esc(r.buyer.slice(0, 1))}</span>
            <div>
              <strong>${esc(r.buyer)}</strong>
              <small>${esc(r.date)} · 已购：${esc(r.spec)}</small>
            </div>
          </div>
          <div class="tb-review-stars" aria-label="${r.rating}星好评">
            ${Array.from({ length: r.rating }, () => icon("starFill", { size: 13 })).join("")}
          </div>
        </div>
        <p class="tb-review-text">${esc(r.content)}</p>
        ${r.tags?.length ? `<div class="tb-review-tags">${r.tags.map(t => `<span>${esc(t)}</span>`).join("")}</div>` : ""}
      </article>
    `).join("") : '<p class="small muted">该标签下暂无评价，可切换查看全部评价。</p>';
  }

  function renderPage() {
    if (!product) return;
    const dish = byId.get(product.dishId);
    const isFav = loadFavGoods().has(product.id);
    const reviewTags = ["全部", ...new Set((product.reviews || []).flatMap(r => r.tags || []))];
    const src = product.photoSource;

    main.innerHTML = `
      <div class="wrap page tb-buy-page">
        <nav class="tb-breadcrumb" aria-label="商品导航">
          <a class="text-link" href="#shop">${icon("chevronLeft", { size: 15 })} 返回好物市集</a>
          <span class="tb-crumb-sep">/</span>
          <a class="text-link" href="#shop?category=${encodeURIComponent(product.category)}">${esc(product.category)}</a>
          <span class="tb-crumb-sep">/</span>
          <a class="text-link" href="${placeHref(product.province)}">${esc(product.province)}</a>
          <span class="tb-crumb-sep">·</span>
          <a class="text-link" href="${placeHref(product.province, product.city)}">${esc(product.city)}风土介绍</a>
        </nav>

        <header class="tb-shop-strip">
          <div class="tb-shop-identity">
            <span class="tb-shop-logo" aria-hidden="true">${icon("store", { size: 20 })}</span>
            <div>
              <div class="tb-shop-name-row">
                <span class="tb-prefix-badge">${esc(product.shopBadge || "非遗严选")}</span>
                <strong>${esc(product.shopName)}</strong>
              </div>
              <div class="tb-dsr-scores">
                <span>宝贝描述 <b>${product.shopRating?.desc ?? 4.9}</b><em>高</em></span>
                <span>卖家服务 <b>${product.shopRating?.service ?? 4.9}</b><em>高</em></span>
                <span>物流服务 <b>${product.shopRating?.logistics ?? 4.9}</b><em>高</em></span>
              </div>
            </div>
          </div>
          <div class="tb-shop-strip-actions">
            <a class="button" href="${placeHref(product.province, product.city)}">${icon("mapPin", { size: 15 })} ${esc(product.city)}风土</a>
            <a class="button" href="#dish/${esc(product.dishId)}">${icon("book", { size: 15 })} 查看非遗档案</a>
            <a class="button" href="#shop">进店逛逛</a>
            <button type="button" class="button tb-cart-btn" data-open-cart>
              ${icon("shoppingCart", { size: 15 })} 购物车 <em class="tb-cart-badge" data-cart-badge>${cartCount()}</em>
            </button>
          </div>
        </header>

        <section class="tb-buy-stage" aria-label="商品购买核心区">
          <div class="tb-gallery-col">
            <div class="tb-gallery-main" data-gallery-stage></div>
            <div class="tb-gallery-thumbs" role="group" aria-label="切换展示视图">
              <button type="button" class="tb-thumb-btn" data-gallery-tab="main" aria-pressed="true">
                <span class="tb-thumb-mini">${productArtwork(product, byId)}</span>
                <small>实拍主图</small>
              </button>
              <button type="button" class="tb-thumb-btn" data-gallery-tab="heritage" aria-pressed="false">
                <span class="tb-thumb-icon">${icon("book", { size: 19 })}</span>
                <small>非遗名片</small>
              </button>
              <button type="button" class="tb-thumb-btn" data-gallery-tab="specs" aria-pressed="false">
                <span class="tb-thumb-icon">${icon("packageBox", { size: 19 })}</span>
                <small>礼装规格</small>
              </button>
              <button type="button" class="tb-thumb-btn" data-gallery-tab="service" aria-pressed="false">
                <span class="tb-thumb-icon">${icon("shieldCheck", { size: 19 })}</span>
                <small>直发保障</small>
              </button>
            </div>
            <div class="tb-gallery-footer">
              <button type="button" class="text-link tb-fav-btn${isFav ? " is-active" : ""}" data-toggle-fav aria-pressed="${isFav}">
                ${icon(isFav ? "heartFill" : "heart", { size: 16 })} <span>${isFav ? "已收藏宝贝" : "收藏宝贝"}</span>
              </button>
              <button type="button" class="text-link" data-copy-product-link>${icon("share", { size: 15 })} 分享链接</button>
              <a class="text-link" href="${placeHref(product.province, product.city)}">${icon("mapPin", { size: 15 })} 产地介绍</a>
            </div>
            ${src?.url ? `<p class="tb-photo-credit">实拍图源：<a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">Wikimedia Commons · ${esc(src.credit || "CC")}（${esc(src.license || "CC")}）↗</a></p>` : ""}
          </div>

          <div class="tb-buy-col">
            <h1 class="tb-product-h1">
              <span class="tb-prefix-badge is-lg">${esc(product.shopBadge || "非遗严选")}</span>${esc(product.title)}
            </h1>
            <p class="tb-product-subtitle">${esc(product.subtitle)}</p>

            <div class="tb-price-panel">
              <div class="tb-price-panel-top">
                <div class="tb-price-main-group">
                  <span class="tb-price-label">活动价</span>
                  <div data-tb-live-price>${priceHtml(selectedSku.price, { large: true })}</div>
                  <del class="tb-orig-price" data-tb-live-orig>¥${formatMoney(selectedSku.originalPrice || product.originalPrice)}</del>
                </div>
                <div class="tb-sales-pill">
                  <span>已售 <strong>${esc(formatSales(product.monthlySales))}</strong></span>
                  <span>好评率 <strong>99%</strong></span>
                </div>
              </div>
              <div class="tb-coupon-row">
                <span class="tb-coupon-kicker">${icon("ticket", { size: 14 })} 优惠</span>
                <div class="tb-coupon-list">
                  ${(product.coupons || []).map(c => {
                    const has = claimed.has(c.id);
                    return `<button type="button" class="tb-coupon-pill${has ? " is-claimed" : ""}" data-claim-coupon="${esc(c.id)}">
                      <span>${esc(c.label)}</span><em>${has ? "已领 ✓" : "领券"}</em>
                    </button>`;
                  }).join("")}
                  <span class="tb-promo-hint" data-tb-promo-hint>跨店满减 · 领券下单更优惠</span>
                </div>
              </div>
            </div>

            <div class="tb-info-rows">
              <div class="tb-info-row">
                <span class="tb-row-label">配送</span>
                <div class="tb-row-content">
                  <div class="tb-delivery-line">
                    <span class="tb-ship-from">${esc(product.shippingFrom)}</span>
                    <span class="tb-ship-to-word">至</span>
                    <span data-tb-delivery-dest>加载默认地址…</span>
                    <a class="tb-addr-manage-link" href="#settings?section=addresses">管理地址</a>
                  </div>
                  <p class="tb-delivery-meta">快递：<strong>免运费</strong> · 承诺 48 小时内发货 · 晚发必赔</p>
                </div>
              </div>

              <div class="tb-info-row">
                <span class="tb-row-label">保障</span>
                <div class="tb-row-content tb-service-inline">
                  ${(product.services || []).map(s => `<span>${icon("check", { size: 13 })} ${esc(s)}</span>`).join("")}
                </div>
              </div>

              <div class="tb-info-row is-sku">
                <span class="tb-row-label">规格</span>
                <div class="tb-row-content">
                  <div class="tb-sku-grid" role="group" aria-label="选择商品规格">
                    ${product.skus.map(s => `
                      <button type="button" class="tb-sku-chip" data-sku-id="${esc(s.id)}" aria-pressed="${s.id === selectedSku.id}">
                        ${s.badge ? `<em class="tb-sku-badge">${esc(s.badge)}</em>` : ""}
                        <strong class="tb-sku-name">${esc(s.name)}</strong>
                        <span class="tb-sku-meta">${esc(s.specNote || "")} · ¥${formatMoney(s.price)}</span>
                        <i class="tb-sku-tick" aria-hidden="true">${icon("check", { size: 11 })}</i>
                      </button>
                    `).join("")}
                  </div>
                </div>
              </div>

              <div class="tb-info-row is-qty">
                <span class="tb-row-label">数量</span>
                <div class="tb-row-content tb-qty-row">
                  <div class="tb-qty-stepper">
                    <button type="button" data-qty-dec aria-label="减少购买数量">−</button>
                    <span data-tb-qty-val aria-live="polite">${quantity}</span>
                    <button type="button" data-qty-inc aria-label="增加购买数量">+</button>
                  </div>
                  <span class="tb-stock-note" data-tb-live-stock>库存 ${selectedSku.stock} 件</span>
                  <span class="tb-subtotal-note" data-tb-live-subtotal></span>
                </div>
              </div>
            </div>

            <div class="tb-cta-bar">
              <button type="button" class="tb-cta-cart" data-add-to-cart>
                ${icon("shoppingCart", { size: 18 })} 加入购物车
              </button>
              <button type="button" class="tb-cta-buy" data-buy-now>
                立即购买
              </button>
            </div>
          </div>
        </section>

        <section class="tb-detail-tabs-wrap" aria-label="商品详细介绍">
          <div class="tb-detail-tabs" role="tablist">
            <button type="button" role="tab" data-detail-tab="detail" aria-selected="true">宝贝详情</button>
            <button type="button" role="tab" data-detail-tab="reviews" aria-selected="false">宝贝评价 (${product.reviewCount})</button>
            <button type="button" role="tab" data-detail-tab="heritage" aria-selected="false">非遗技艺渊源</button>
            <button type="button" role="tab" data-detail-tab="recs" aria-selected="false">猜你喜欢</button>
          </div>

          <div class="tb-detail-panel" data-detail-panel="detail">
            <div class="tb-highlights-box">
              <h2>${icon("sparkles", { size: 18 })} 寻味买手推荐理由</h2>
              <ul>${(product.highlights || []).map(h => `<li>${icon("check", { size: 15 })} <span>${esc(h)}</span></li>`).join("")}</ul>
            </div>
            <div class="tb-params-card">
              <h3>产品参数</h3>
              <dl class="tb-params-grid">
                ${Object.entries(product.params || {}).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}
              </dl>
            </div>
          </div>

          <div class="tb-detail-panel" data-detail-panel="reviews" hidden>
            <div class="tb-review-summary">
              <div class="tb-review-score">
                <strong>${product.rating.toFixed(1)}</strong>
                <span>综合好评率 99.2%</span>
              </div>
              <div class="tb-review-filter-pills" role="group" aria-label="按印象筛选评价">
                ${reviewTags.map(t => `<button type="button" data-review-tag="${esc(t)}" aria-pressed="${t === "全部"}">${esc(t)}</button>`).join("")}
              </div>
            </div>
            <div class="tb-reviews-list" data-tb-reviews-list></div>
          </div>

          <div class="tb-detail-panel" data-detail-panel="heritage" hidden>
            <div class="tb-heritage-bridge">
              <div class="tb-heritage-bridge-art">${productArtwork(product, byId)}</div>
              <div class="tb-heritage-bridge-copy">
                <span class="heritage-level">${esc(product.heritageLevel)}</span>
                <h2>${esc(dish?.name || product.title)}</h2>
                <p class="small muted">${esc(product.province)} · ${esc(product.city)}${dish?.registry?.batch ? ` · ${esc(dish.registry.batch)}` : ""}</p>
                <p>${esc(dish?.summary || product.subtitle)}</p>
                ${dish?.note ? `<p class="small muted">${esc(dish.note)}</p>` : ""}
                <div class="actions">
                  <a class="button primary" href="#dish/${esc(product.dishId)}">阅读完整非遗档案</a>
                  <a class="button" href="#map/${esc(product.dishId)}">在美食地图上看产地</a>
                </div>
              </div>
            </div>
          </div>

          <div class="tb-detail-panel" data-detail-panel="recs" hidden>
            <div class="tb-card-grid">${related.map(r => tbProductCard(r, byId, { compact: true })).join("")}</div>
          </div>
        </section>

        <section class="tb-also-buy" aria-labelledby="tb-also-buy-title">
          <header class="tb-section-head">
            <div>
              <h2 id="tb-also-buy-title">${icon("shoppingBag", { size: 19 })} 看了又看 · 同味推荐</h2>
              <p class="small muted">逛过这件非遗好物的寻味人也在买</p>
            </div>
            <a class="text-link" href="#shop">更多好物 ${icon("chevronRight", { size: 14 })}</a>
          </header>
          <div class="tb-card-grid">${related.map(r => tbProductCard(r, byId, { compact: true })).join("")}</div>
        </section>

        <div class="tb-mobile-dock" role="region" aria-label="移动端快捷购买栏">
          <a href="#shop">${icon("store", { size: 18 })}<span>市集</span></a>
          <a href="#dish/${esc(product.dishId)}">${icon("book", { size: 18 })}<span>档案</span></a>
          <button type="button" data-open-cart>${icon("shoppingCart", { size: 18 })}<span>购物车</span><em class="tb-cart-badge" data-cart-badge>${cartCount()}</em></button>
          <div class="tb-mobile-dock-ctas">
            <button type="button" class="tb-cta-cart" data-add-to-cart>加入购物车</button>
            <button type="button" class="tb-cta-buy" data-buy-now>立即购买</button>
          </div>
        </div>
      </div>
    `;

    renderGalleryStage();
    syncPriceAndSku();
    syncDeliveryAddress();
    renderReviewsList();
  }

  main.addEventListener("click", event => {
    if (!product) return;
    if (event.target.closest("[data-open-cart]")) {
      openCartDrawer(user, byId);
      return;
    }
    const galleryBtn = event.target.closest("[data-gallery-tab]");
    if (galleryBtn) {
      activeGalleryTab = galleryBtn.dataset.galleryTab;
      renderGalleryStage();
      return;
    }
    const skuBtn = event.target.closest("[data-sku-id]");
    if (skuBtn) {
      const next = product.skus.find(s => s.id === skuBtn.dataset.skuId);
      if (next) {
        selectedSku = next;
        quantity = Math.min(quantity, Math.max(1, next.stock));
        syncPriceAndSku();
      }
      return;
    }
    if (event.target.closest("[data-qty-dec]")) {
      if (quantity > 1) { quantity--; syncPriceAndSku(); }
      return;
    }
    if (event.target.closest("[data-qty-inc]")) {
      if (quantity < Math.min(99, selectedSku?.stock || 99)) { quantity++; syncPriceAndSku(); }
      return;
    }
    const couponBtn = event.target.closest("[data-claim-coupon]");
    if (couponBtn) {
      claimed = claimCoupon(couponBtn.dataset.claimCoupon);
      couponBtn.classList.add("is-claimed");
      couponBtn.querySelector("em").textContent = "已领 ✓";
      toast("优惠券已领取，结算时自动抵扣");
      return;
    }
    if (event.target.closest("[data-pick-delivery]")) {
      openAddressPickerDialog(user, addresses, selectedAddress?.id, {
        onPick: addr => { selectedAddress = addr; syncDeliveryAddress(); },
        onUpdated: (nextList, added) => {
          addresses = nextList;
          if (added) selectedAddress = added;
          syncDeliveryAddress();
        },
      });
      return;
    }
    if (event.target.closest("[data-toggle-fav]")) {
      const favBtn = event.target.closest("[data-toggle-fav]");
      const nowFav = toggleFavGood(product.id);
      favBtn.classList.toggle("is-active", nowFav);
      favBtn.setAttribute("aria-pressed", String(nowFav));
      favBtn.innerHTML = `${icon(nowFav ? "heartFill" : "heart", { size: 16 })} <span>${nowFav ? "已收藏宝贝" : "收藏宝贝"}</span>`;
      toast(nowFav ? "已加入宝贝收藏" : "已取消收藏");
      return;
    }
    if (event.target.closest("[data-copy-product-link]")) {
      navigator.clipboard?.writeText(location.href)
        .then(() => toast("商品链接已复制"))
        .catch(() => toast("请复制当前页面地址分享"));
      return;
    }
    if (event.target.closest("[data-add-to-cart]")) {
      addToCart(product, selectedSku, quantity);
      toast(`已将 ${quantity} 件「${selectedSku.name}」加入购物车`);
      return;
    }
    if (event.target.closest("[data-buy-now]")) {
      setPendingCheckout([{
        productId: product.id,
        dishId: product.dishId,
        title: product.title,
        shopName: product.shopName,
        province: product.province,
        city: product.city,
        shippingFrom: product.shippingFrom,
        skuId: selectedSku.id,
        skuName: selectedSku.name,
        specNote: selectedSku.specNote || "",
        price: selectedSku.price,
        originalPrice: selectedSku.originalPrice ?? selectedSku.price,
        quantity,
      }], { fromCart: false });
      location.hash = "#checkout";
      return;
    }
    const detailTabBtn = event.target.closest("[data-detail-tab]");
    if (detailTabBtn) {
      activeDetailTab = detailTabBtn.dataset.detailTab;
      for (const b of main.querySelectorAll("[data-detail-tab]")) {
        b.setAttribute("aria-selected", String(b === detailTabBtn));
      }
      for (const panel of main.querySelectorAll("[data-detail-panel]")) {
        panel.hidden = panel.dataset.detailPanel !== activeDetailTab;
      }
      return;
    }
    const reviewTagBtn = event.target.closest("[data-review-tag]");
    if (reviewTagBtn) {
      activeReviewTag = reviewTagBtn.dataset.reviewTag;
      for (const b of main.querySelectorAll("[data-review-tag]")) {
        b.setAttribute("aria-pressed", String(b === reviewTagBtn));
      }
      renderReviewsList();
    }
  }, { signal });

  Promise.all([
    fetchProductDetail(productId, user),
    loadAddresses(user).catch(() => []),
  ]).then(([detail, addrList]) => {
    if (signal.aborted || !main.querySelector(".tb-buy-page")) return;
    product = detail.product;
    related = detail.related || [];
    const reqSku = params.get("sku");
    selectedSku = product.skus.find(s => s.id === reqSku) || product.skus[0];
    addresses = addrList || [];
    selectedAddress = addresses.find(a => a.isDefault) || addresses[0] || null;
    document.title = `${product.title} · 寻味好物`;
    renderPage();
  }).catch(err => {
    if (signal.aborted) return;
    main.innerHTML = `<div class="wrap page"><div class="panel"><h1>未找到该商品</h1><p class="muted">${esc(err.message || "商品可能已调整。")}</p><a class="button primary tb-btn-orange" href="#shop">返回好物市集</a></div></div>`;
  });

  return () => ac.abort();
}

// ============================================================================
// 3. 淘宝风确认订单与提交页 (#checkout)
// ============================================================================
export function mountCheckout(main, user, params, ctx) {
  const { byId } = ctx;
  const fromCart = params.get("from") === "cart";
  const pending = getPendingCheckout();
  let items = fromCart ? getCart() : (pending?.items || getCart());
  items = items.map(it => ({ ...it, quantity: Math.max(1, Math.min(99, Number(it.quantity) || 1)) }));

  if (!items.length) {
    main.innerHTML = `
      <div class="wrap page tb-checkout-page">
        <div class="panel tb-empty-checkout">
          <div class="order-empty-icon" aria-hidden="true">${icon("shoppingBag", { size: 32 })}</div>
          <h1>暂无待结算商品</h1>
          <p class="muted">先去好物市集挑选心仪的非遗特产吧。</p>
          <div class="actions">
            <a class="button primary tb-btn-orange" href="#shop">去逛好物市集</a>
            <a class="button" href="#account?tab=orders">查看我的订单</a>
          </div>
        </div>
      </div>
    `;
    return () => {};
  }

  main.innerHTML = `
    <div class="wrap page tb-checkout-page">
      <div class="tb-loading-card" role="status">正在核对收货地址与订单商品…</div>
    </div>
  `;

  let addresses = [];
  let selectedAddress = null;
  let selectedCouponId = "";
  let paymentMethod = "alipay";
  let buyerNote = "";
  let productsById = new Map();
  let submitting = false;

  function calcTotals() {
    const subtotal = Number(items.reduce((s, it) => s + (Number(it.price) || 0) * it.quantity, 0).toFixed(2));
    const eligible = PLATFORM_COUPONS.filter(c => subtotal >= c.minAmount);
    if (selectedCouponId && !eligible.some(c => c.id === selectedCouponId)) {
      selectedCouponId = eligible.at(-1)?.id || "";
    }
    const chosenCoupon = eligible.find(c => c.id === selectedCouponId) || null;
    const discount = chosenCoupon ? Math.min(chosenCoupon.discount, Math.max(0, subtotal - 1)) : 0;
    const total = Number(Math.max(1, subtotal - discount).toFixed(2));
    const totalQty = items.reduce((s, it) => s + it.quantity, 0);
    return { subtotal, eligible, chosenCoupon, discount, total, totalQty };
  }

  function renderSuccess(order) {
    main.innerHTML = `
      <div class="wrap page tb-checkout-page">
        <section class="panel tb-order-success" aria-labelledby="tb-success-title">
          <div class="tb-success-badge" aria-hidden="true">${icon("check", { size: 32 })}</div>
          <h1 id="tb-success-title">下单成功！商家正在备货</h1>
          <p class="muted">订单号：<strong>${esc(order.orderNo)}</strong> · 实付款 <strong class="tb-orange-text">¥${formatMoney(order.total)}</strong></p>
          <div class="tb-envelope-card tb-success-addr">
            <div>
              <strong>${icon("mapPin", { size: 15 })} ${esc(order.address.recipient)} ${esc(maskPhone(order.address.phone))}</strong>
              <p>${esc(formatAddressFull(order.address))}</p>
            </div>
          </div>
          <p class="small muted">${user ? "订单已保存至你的账号，可随时在「我的主页 → 订单」中查看物流与操作收货。" : "订单已保存在本机浏览器，可在「我的主页 → 订单」随时查看详情与物流。"}</p>
          <div class="actions tb-success-actions">
            <a class="button primary tb-btn-orange" href="#account?tab=orders">${icon("packageBox", { size: 16 })} 查看我的订单</a>
            <button type="button" class="button" data-open-new-order="${esc(order.orderNo)}">查看订单详情</button>
            <a class="button" href="#shop">继续逛好物</a>
          </div>
        </section>
      </div>
    `;
    main.querySelector("[data-open-new-order]")?.addEventListener("click", btn => {
      openOrderDetailDialog(user, order.orderNo, byId, { trigger: btn.currentTarget });
    });
  }

  function renderCheckout() {
    const { subtotal, eligible, chosenCoupon, discount, total, totalQty } = calcTotals();
    // Group items by shopName (classic Taobao style)
    const shopGroups = new Map();
    for (const it of items) {
      const shop = it.shopName || "寻味非遗严选馆";
      if (!shopGroups.has(shop)) shopGroups.set(shop, []);
      shopGroups.get(shop).push(it);
    }

    main.innerHTML = `
      <div class="wrap page tb-checkout-page">
        <header class="tb-checkout-head">
          <a class="text-link" href="${items[0] ? `#buy/${esc(items[0].productId)}` : "#shop"}">${icon("chevronLeft", { size: 15 })} 返回商品页</a>
          <h1>确认订单</h1>
          <p class="small muted">核对收货地址、商品规格与优惠后提交订单</p>
        </header>

        <section class="panel tb-envelope-card tb-checkout-addr" aria-labelledby="tb-chk-addr-title">
          <div class="tb-checkout-addr-head">
            <h2 id="tb-chk-addr-title">${icon("mapPin", { size: 18 })} 收货地址</h2>
            <div class="tb-checkout-addr-links">
              ${addresses.length ? '<button type="button" class="text-link" data-chk-switch-addr>切换地址</button>' : ""}
              <button type="button" class="text-link" data-chk-add-addr>${icon("plus", { size: 14 })} 新增地址</button>
              <a class="text-link" href="#settings?section=addresses">地址设置</a>
            </div>
          </div>
          ${selectedAddress ? `
            <div class="tb-chk-addr-body">
              <div class="addr-card-top">
                <strong class="addr-recipient">${esc(selectedAddress.recipient)}</strong>
                <span class="addr-phone">${esc(maskPhone(selectedAddress.phone))}</span>
                ${selectedAddress.isDefault ? '<span class="addr-badge-default">默认</span>' : ""}
                ${selectedAddress.tag ? `<span class="addr-badge-tag">${esc(selectedAddress.tag)}</span>` : ""}
              </div>
              <p class="tb-chk-addr-full">${esc(formatAddressFull(selectedAddress))}</p>
            </div>
          ` : `
            <div class="tb-chk-addr-empty">
              <div>
                <strong>请先添加收货地址</strong>
                <p class="small muted">添加后将自动同步至「设置 → 用户地址设置」，后续下单无需重填。</p>
              </div>
              <button type="button" class="button primary tb-btn-orange" data-chk-add-addr>${icon("plus", { size: 15 })} 添加收货地址</button>
            </div>
          `}
        </section>

        ${[...shopGroups.entries()].map(([shopName, list]) => `
          <section class="panel tb-checkout-shop">
            <header class="tb-checkout-shop-head">
              ${icon("store", { size: 17 })} <strong>${esc(shopName)}</strong>
              <span class="tb-tag-soft">产地直发 · 包邮</span>
            </header>
            <ul class="tb-checkout-items">
              ${list.map(it => `
                <li class="tb-checkout-item" data-chk-prod="${esc(it.productId)}" data-chk-sku="${esc(it.skuId)}">
                  <a class="order-item-thumb" href="#buy/${esc(it.productId)}">${productArtwork(it, byId)}</a>
                  <div class="order-item-info">
                    <a class="order-item-title" href="#buy/${esc(it.productId)}">${esc(it.title)}</a>
                    <p class="order-item-sku"><span>${esc(it.skuName)}</span>${it.specNote ? ` · ${esc(it.specNote)}` : ""}</p>
                    <div class="order-item-tags"><span>7天无理由</span><span>运费险</span><span>48小时内发货</span></div>
                  </div>
                  <div class="tb-chk-item-right">
                    ${priceHtml(it.price)}
                    <div class="tb-qty-stepper is-sm">
                      <button type="button" data-chk-dec aria-label="减少数量">−</button>
                      <span>${it.quantity}</span>
                      <button type="button" data-chk-inc aria-label="增加数量">+</button>
                    </div>
                  </div>
                </li>
              `).join("")}
            </ul>
            <div class="tb-checkout-extras">
              <div class="tb-chk-line">
                <span>配送方式</span>
                <strong>快递 免运费（48小时内发货）</strong>
              </div>
              <label class="tb-chk-note-field">
                <span>订单备注</span>
                <input class="input" type="text" name="buyerNote" maxlength="160" value="${esc(buyerNote)}"
                  placeholder="选填：口味偏好、送礼需求等（最多 160 字）">
              </label>
            </div>
          </section>
        `).join("")}

        <section class="panel tb-checkout-coupon-pay">
          <div class="tb-chk-line is-coupon">
            <span>${icon("ticket", { size: 16 })} 寻味优惠券</span>
            <div class="tb-chk-coupon-options">
              ${eligible.length ? `
                ${eligible.map(c => `
                  <label class="tb-coupon-radio">
                    <input type="radio" name="couponId" value="${esc(c.id)}"${selectedCouponId === c.id ? " checked" : ""}>
                    <span>${esc(c.label)}（-¥${c.discount}）</span>
                  </label>
                `).join("")}
                <label class="tb-coupon-radio">
                  <input type="radio" name="couponId" value=""${selectedCouponId === "" ? " checked" : ""}>
                  <span>不使用优惠</span>
                </label>
              ` : '<span class="small muted">满 ¥39 即可享立减优惠</span>'}
            </div>
          </div>

          <div class="tb-chk-pay-block">
            <h3>支付方式 <small class="muted">（演示下单体验，不产生真实扣款）</small></h3>
            <div class="tb-pay-methods" role="radiogroup" aria-label="选择支付方式">
              <label class="tb-pay-option">
                <input type="radio" name="paymentMethod" value="alipay"${paymentMethod === "alipay" ? " checked" : ""}>
                <span><strong>支付宝</strong><small>推荐 · 极速演示支付</small></span>
              </label>
              <label class="tb-pay-option">
                <input type="radio" name="paymentMethod" value="wechat"${paymentMethod === "wechat" ? " checked" : ""}>
                <span><strong>微信支付</strong><small>安全快捷演示结算</small></span>
              </label>
              <label class="tb-pay-option">
                <input type="radio" name="paymentMethod" value="balance"${paymentMethod === "balance" ? " checked" : ""}>
                <span><strong>寻味演示余额</strong><small>站内体验直付</small></span>
              </label>
            </div>
          </div>
        </section>

        <section class="panel tb-checkout-submit-bar">
          <div class="tb-checkout-summary-copy">
            <p class="tb-chk-breakdown">
              <span>共 <strong>${totalQty}</strong> 件商品，商品总计 ¥${formatMoney(subtotal)}</span>
              ${discount > 0 ? `<span class="tb-discount-pill">已优惠 -¥${formatMoney(discount)}</span>` : ""}
            </p>
            <p class="tb-chk-grand">
              <span>实付款：</span>${priceHtml(total, { large: true })}
            </p>
            ${selectedAddress ? `<p class="small muted tb-chk-ship-confirm">寄送至：${esc(formatAddressFull(selectedAddress))} · 收货人：${esc(selectedAddress.recipient)}</p>` : ""}
            <p class="small form-message" data-chk-status role="status"></p>
          </div>
          <button type="button" class="tb-cta-buy tb-submit-order-btn" data-submit-order ${submitting ? "disabled" : ""}>
            ${submitting ? "正在提交订单…" : "提交订单"}
          </button>
        </section>
      </div>
    `;
  }

  const ac = new AbortController();
  const { signal } = ac;

  main.addEventListener("input", event => {
    if (event.target.name === "buyerNote") {
      buyerNote = event.target.value;
    }
  }, { signal });

  main.addEventListener("change", event => {
    if (event.target.name === "couponId") {
      selectedCouponId = event.target.value;
      renderCheckout();
    } else if (event.target.name === "paymentMethod") {
      paymentMethod = event.target.value;
    }
  }, { signal });

  main.addEventListener("click", async event => {
    if (event.target.closest("[data-chk-switch-addr]")) {
      openAddressPickerDialog(user, addresses, selectedAddress?.id, {
        onPick: addr => { selectedAddress = addr; renderCheckout(); },
        onUpdated: (nextList, added) => {
          addresses = nextList;
          if (added) selectedAddress = added;
          renderCheckout();
        },
      });
      return;
    }
    if (event.target.closest("[data-chk-add-addr]")) {
      openAddressDialog({
        user,
        onSaved: res => {
          addresses = res.addresses;
          selectedAddress = res.address || addresses.find(a => a.isDefault) || addresses[0] || null;
          renderCheckout();
        },
      });
      return;
    }
    const row = event.target.closest("[data-chk-prod]");
    if (row) {
      const target = items.find(i => i.productId === row.dataset.chkProd && i.skuId === row.dataset.chkSku);
      if (target && event.target.closest("[data-chk-dec]") && target.quantity > 1) {
        target.quantity--;
        renderCheckout();
        return;
      }
      if (target && event.target.closest("[data-chk-inc]") && target.quantity < 99) {
        target.quantity++;
        renderCheckout();
        return;
      }
    }
    if (event.target.closest("[data-submit-order]")) {
      if (submitting) return;
      const statusEl = main.querySelector("[data-chk-status]");
      if (!selectedAddress) {
        if (statusEl) statusEl.textContent = "请先添加或选择收货地址再提交订单。";
        toast("请先添加收货地址");
        return;
      }
      submitting = true;
      const btn = main.querySelector("[data-submit-order]");
      if (btn) { btn.disabled = true; btn.textContent = "正在提交订单…"; }
      if (statusEl) statusEl.textContent = "";
      try {
        const res = await submitOrder(user, {
          items,
          address: selectedAddress,
          couponId: selectedCouponId,
          paymentMethod,
          buyerNote,
        }, productsById);
        if (fromCart || pending?.fromCart) clearCart();
        toast("下单成功！可在个人主页查看订单");
        renderSuccess(res.order);
      } catch (error) {
        submitting = false;
        if (statusEl?.isConnected) statusEl.textContent = error.message;
        if (btn?.isConnected) { btn.disabled = false; btn.textContent = "提交订单"; }
      }
    }
  }, { signal });

  Promise.all([
    loadAddresses(user).catch(() => []),
    fetchAllProducts().catch(() => ({ products: [] })),
  ]).then(([addrList, prodData]) => {
    if (signal.aborted || !main.querySelector(".tb-checkout-page")) return;
    addresses = addrList || [];
    selectedAddress = addresses.find(a => a.isDefault) || addresses[0] || null;
    productsById = new Map((prodData.products || []).map(p => [p.id, p]));
    const subtotal = items.reduce((s, it) => s + (Number(it.price) || 0) * it.quantity, 0);
    const best = PLATFORM_COUPONS.filter(c => subtotal >= c.minAmount).at(-1);
    if (best) selectedCouponId = best.id;
    renderCheckout();
  });

  return () => ac.abort();
}

// ============================================================================
// 4. 档案详情页内嵌：商品购买推荐模块
// ============================================================================
export function mountDishShopRecommendations(host, dish, user, byId) {
  if (!host || !dish) return;
  host.innerHTML = `<p class="small muted">正在匹配相关非遗好物推荐…</p>`;
  fetchRecommendations({ dish: dish.id, limit: 3 }, user)
    .then(data => {
      if (!host.isConnected) return;
      const list = data.products || [];
      if (!list.length) {
        host.closest("section")?.setAttribute("hidden", "");
        return;
      }
      host.innerHTML = `
        <div class="tb-dish-rec-grid">
          ${list.map(p => `
            <article class="tb-dish-rec-card">
              <a class="tb-dish-rec-thumb" href="#buy/${esc(p.id)}">${productArtwork(p, byId)}</a>
              <div class="tb-dish-rec-body">
                ${p.recommendReason ? `<span class="tb-tag-promo">${esc(p.recommendReason)}</span>` : ""}
                <h3><a href="#buy/${esc(p.id)}">${esc(p.title)}</a></h3>
                <p class="small muted">${esc(p.province)} · ${esc(p.city)} · 月销 ${esc(formatSales(p.monthlySales))}</p>
                <div class="tb-dish-rec-foot">
                  ${priceHtml(p.price)}
                  <a class="button primary tb-btn-orange" href="#buy/${esc(p.id)}">去购买</a>
                </div>
              </div>
            </article>
          `).join("")}
        </div>
      `;
    })
    .catch(() => {
      if (host.isConnected) host.innerHTML = '<p class="small muted">可前往 <a class="text-link" href="#shop">非遗好物市集</a> 挑选各地风味特产。</p>';
    });
}

// ============================================================================
// 5. 首页内嵌：非遗好物购买推荐展台
// ============================================================================
export function mountHomeShopRecommendations(host, user, byId) {
  if (!host) return;
  host.innerHTML = `
    <header class="tb-home-rec-head">
      <div>
        <p class="tb-shop-kicker">${icon("shoppingBag", { size: 14 })} 非遗好物 · 产地直发</p>
        <h2 id="home-shop-rec-title">寻味好物购买推荐</h2>
      </div>
      <a class="text-link" href="#shop">进入好物市集 ${icon("chevronRight", { size: 14 })}</a>
    </header>
    <div class="tb-card-grid tb-home-rec-grid" data-home-rec-grid>
      <p class="small muted">正在为你挑选地道非遗特产…</p>
    </div>
  `;
  const grid = host.querySelector("[data-home-rec-grid]");
  fetchRecommendations({ limit: 4 }, user)
    .then(data => {
      if (!grid.isConnected) return;
      const list = data.products || [];
      grid.innerHTML = list.map(p => tbProductCard(p, byId, { compact: true })).join("");
    })
    .catch(() => {
      if (grid.isConnected) grid.innerHTML = '<p class="small muted"><a class="text-link" href="#shop">点击进入非遗好物市集 →</a></p>';
    });
}
