import { animateFeedback, api, esc } from "./common.js";
import { icon } from "./icons.js";
import { formatMoney, formatSales, priceHtml, productArtwork } from "./shop-data.js";

let placesIndexPromise;
let placesIndexCache;
const placeDetailCache = new Map();

export function placeHref(province, city = "") {
  const p = String(province || "").trim();
  const c = String(city || "").trim();
  if (!p) return "#places";
  if (!c || c === p) return `#place/${encodeURIComponent(p)}`;
  return `#place/${encodeURIComponent(p)}/${encodeURIComponent(c)}`;
}

export function placeInlineLinks(province, city = "", { className = "place-inline-link" } = {}) {
  const p = String(province || "").trim();
  const c = String(city || "").trim();
  if (!p && !c) return "";
  if (!c || c === p) {
    return `<a class="${esc(className)}" href="${placeHref(p)}" title="查看${esc(p)}地方风土介绍">${esc(p)}</a>`;
  }
  return `<a class="${esc(className)}" href="${placeHref(p)}" title="查看${esc(p)}地方风土介绍">${esc(p)}</a><span class="place-inline-sep" aria-hidden="true"> · </span><a class="${esc(className)}" href="${placeHref(p, c)}" title="查看${esc(p)}·${esc(c)}地方介绍">${esc(c)}</a>`;
}

export async function fetchPlacesIndex() {
  if (placesIndexCache) return placesIndexCache;
  placesIndexPromise ??= api("/api/places").then(data => {
    placesIndexCache = data;
    return data;
  }).catch(err => {
    placesIndexPromise = undefined;
    throw err;
  });
  return placesIndexPromise;
}

export async function fetchPlaceDetail(province, city = "") {
  const p = String(province || "").trim();
  const c = String(city || "").trim();
  const key = `${p}::${c}`;
  if (placeDetailCache.has(key)) return placeDetailCache.get(key);
  const qs = new URLSearchParams({ province: p });
  if (c) qs.set("city", c);
  const promise = api(`/api/places/detail?${qs}`).catch(err => {
    placeDetailCache.delete(key);
    throw err;
  });
  placeDetailCache.set(key, promise);
  return promise;
}

function photoAttribution(place) {
  const src = place?.photoSource;
  const caption = place?.imageCaption || "";
  if (!src?.url && !caption) return "";
  return `
    <p class="place-photo-credit">
      ${icon("camera", { size: 13 })}
      ${caption ? `<span>${esc(caption)}</span>` : ""}
      ${src?.url ? `<a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">实拍图源：Wikimedia Commons（${esc(src.credit || "CC")} · ${esc(src.license || "CC")}）↗</a>` : ""}
    </p>
  `;
}

function placeProductCard(product, byId) {
  const firstCoupon = product.coupons?.[0];
  return `
    <article class="tb-card is-compact place-product-card" data-product-card="${esc(product.id)}">
      <a class="tb-card-media" href="#buy/${esc(product.id)}">
        ${productArtwork(product, byId)}
        <span class="tb-card-origin">${icon("mapPin", { size: 12 })} ${esc(product.city || product.province)}直发</span>
      </a>
      <div class="tb-card-body">
        <h3 class="tb-card-title">
          <a href="#buy/${esc(product.id)}">
            <span class="tb-prefix-badge">${esc(product.shopBadge || "非遗严选")}</span>${esc(product.title)}
          </a>
        </h3>
        <div class="tb-card-tags">
          ${firstCoupon ? `<span class="tb-tag-promo">${esc(firstCoupon.label)}</span>` : ""}
          ${(product.tags || []).slice(0, 1).map(t => `<span class="tb-tag-soft">${esc(t)}</span>`).join("")}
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

// ============================================================================
// 1. 全国地方风土总览页 (#places)
// ============================================================================
export function mountPlacesIndex(main, params) {
  let activeRegion = params.get("region") || "";
  let searchQuery = params.get("q") || "";
  let allProvinces = [];
  let regions = [];

  main.innerHTML = `
    <section class="wrap page places-index-page" aria-labelledby="places-index-title">
      <header class="places-index-mast">
        <div class="places-index-mast-copy">
          <p class="museum-brow">寻味展馆 / 地方风土志</p>
          <h1 id="places-index-title">一方水土，一方风味</h1>
          <p class="subtitle">从山川地理到市井烟火，点击任意省份或城市，读懂当地的饮食风土、代表非遗美食与地道风物。</p>
        </div>
        <div class="places-index-mast-actions">
          <a class="button" href="#map">${icon("mapPin", { size: 15 })} 互动美食地图</a>
          <a class="button" href="#atlas">${icon("book", { size: 15 })} 全部美食图谱</a>
          <a class="button" href="#shop">${icon("shoppingBag", { size: 15 })} 非遗好物市集</a>
        </div>
      </header>

      <div class="places-filter-bar">
        <div class="places-region-tabs" role="tablist" aria-label="按大区筛选" data-region-tabs>
          <button type="button" role="tab" class="place-region-tab" data-region="" aria-selected="true">全部 34 地</button>
        </div>
        <label class="search-field places-search-field">
          ${icon("search", { size: 17 })}
          <input type="search" name="q" value="${esc(searchQuery)}" maxlength="40"
            aria-label="搜索省份、城市或风味关键词" placeholder="搜省份、城市、名菜或味型（如 柳州、龙井、早茶）">
        </label>
      </div>

      <p class="small muted places-count-line" data-places-count role="status">正在加载全国地方风土实景档案…</p>
      <div class="places-index-grid" data-places-grid></div>
    </section>
  `;

  const tabsHost = main.querySelector("[data-region-tabs]");
  const gridHost = main.querySelector("[data-places-grid]");
  const countEl = main.querySelector("[data-places-count]");
  const searchInput = main.querySelector(".places-search-field input");
  const ac = new AbortController();
  const { signal } = ac;

  function renderGrid(updateUrl = false) {
    if (!gridHost.isConnected) return;
    const q = searchQuery.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/) : [];
    const filtered = allProvinces.filter(p => {
      if (activeRegion && p.region !== activeRegion) return false;
      if (tokens.length) {
        const hay = [
          p.name, p.fullName, p.region, p.tagline,
          ...(p.flavorKeywords || []),
          ...(p.mustTry || []),
          ...(p.curatedCities || []).map(c => c.city),
        ].join(" ").toLowerCase();
        if (!tokens.every(t => hay.includes(t))) return false;
      }
      return true;
    });

    for (const tab of tabsHost.querySelectorAll("[data-region]")) {
      tab.setAttribute("aria-selected", String(tab.dataset.region === activeRegion));
    }

    countEl.textContent = `共展示 ${filtered.length} 个省级地区（覆盖全国 34 地实拍风光与各地饮食风土）`;
    gridHost.innerHTML = filtered.length ? filtered.map(p => `
      <article class="place-province-card" data-place-prov="${esc(p.name)}">
        <a class="place-province-media" href="${placeHref(p.name)}">
          <img src="${esc(p.image)}" alt="${esc(p.imageCaption || `${p.name}风土实景`)}" loading="lazy" decoding="async">
          <span class="place-region-badge">${esc(p.region)}</span>
          <span class="place-count-badge">${p.dishCount} 项风味</span>
          <div class="place-province-overlay">
            <h2>${esc(p.name)}</h2>
            <small>${esc(p.fullName)}</small>
          </div>
        </a>
        <div class="place-province-body">
          <p class="place-province-tagline">${esc(p.tagline)}</p>
          <div class="place-kw-row">
            ${(p.flavorKeywords || []).slice(0, 3).map(k => `<span class="place-kw-pill">${esc(k)}</span>`).join("")}
          </div>
          ${p.curatedCities?.length ? `
            <div class="place-city-quickrow">
              <span class="place-city-quicklabel">名城直达：</span>
              ${p.curatedCities.map(c => `<a class="place-city-quicklink" href="${placeHref(p.name, c.city)}">${esc(c.city.replace(/市$/, ""))}</a>`).join("")}
            </div>
          ` : ""}
          <div class="place-province-foot">
            <span class="small muted">${p.nationalCount ? `国家级 ${p.nationalCount} 项` : `收录 ${p.dishCount} 项`}${p.productCount ? ` · ${p.productCount} 款好物` : ""}</span>
            <a class="text-link" href="${placeHref(p.name)}">进入地方介绍 ${icon("chevronRight", { size: 14 })}</a>
          </div>
        </div>
      </article>
    `).join("") : `<div class="panel place-empty-box"><p class="muted">没有找到匹配的地方风土，试试清除关键词或切换大区。</p></div>`;

    if (updateUrl) {
      const next = new URLSearchParams();
      if (activeRegion) next.set("region", activeRegion);
      if (searchQuery.trim()) next.set("q", searchQuery.trim());
      const qs = next.toString();
      history.replaceState(null, "", `#places${qs ? `?${qs}` : ""}`);
      animateFeedback(gridHost, { distance: 5, duration: 180 });
    }
  }

  main.addEventListener("click", event => {
    const tab = event.target.closest("[data-region]");
    if (tab) {
      activeRegion = tab.dataset.region;
      renderGrid(true);
    }
  }, { signal });

  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    renderGrid(true);
  }, { signal });

  fetchPlacesIndex().then(data => {
    if (!gridHost.isConnected || signal.aborted) return;
    allProvinces = data.provinces || [];
    regions = data.regions || [];
    tabsHost.innerHTML = `<button type="button" role="tab" class="place-region-tab" data-region="" aria-selected="${activeRegion === ""}">全部 ${allProvinces.length} 地</button>`
      + regions.map(r => `<button type="button" role="tab" class="place-region-tab" data-region="${esc(r)}" aria-selected="${activeRegion === r}">${esc(r)}</button>`).join("");
    renderGrid(false);
  }).catch(err => {
    if (gridHost.isConnected && !signal.aborted) {
      countEl.textContent = err.message || "地方风土目录加载失败";
    }
  });

  return () => ac.abort();
}

// ============================================================================
// 2. 地方风土与美食介绍详情页 (#place/<province> 或 #place/<province>/<city>)
// ============================================================================
export function mountPlaceDetail(main, province, city = "", params = new URLSearchParams(), ctx = {}) {
  const { byId, card } = ctx;
  const label = city && city !== province ? `${province} · ${city}` : province;
  main.innerHTML = `
    <div class="wrap page place-detail-page">
      <div class="place-loading-card" role="status">正在加载「${esc(label)}」地方风土与非遗美食介绍…</div>
    </div>
  `;

  const ac = new AbortController();
  const { signal } = ac;

  fetchPlaceDetail(province, city).then(data => {
    if (signal.aborted || !main.isConnected) return;
    const {
      scope, place, parentProvince, parentCity, stats,
      featuredCities = [], otherPlaces = [], subDistricts = [],
      dishes = [], products = [], customs = [],
    } = data;

    document.title = `${place.name}地方风土与美食 · 寻味非遗`;

    const firstDishId = dishes[0]?.id;
    const atlasQuery = new URLSearchParams({ province: place.province });
    if (scope === "city" && place.city) atlasQuery.set("city", place.city);
    const mapLink = firstDishId ? `#map/${encodeURIComponent(firstDishId)}` : "#map";

    let filterQ = params.get("q") || "";
    let filterCat = params.get("category") || "";
    let filterLevel = params.get("level") || "";
    let shownDishes = 24;
    let showAllOtherPlaces = false;

    const dishCategories = [...new Set(dishes.map(d => d.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-CN"));
    const dishLevels = [...new Set(dishes.map(d => d.level).filter(Boolean))];
    const maxLevelCount = Math.max(1, ...(stats.levels || []).map(l => l.count));

    main.innerHTML = `
      <div class="wrap page place-detail-page">
        <nav class="place-breadcrumb" aria-label="地方风土导航">
          <a class="text-link" href="#places">${icon("chevronLeft", { size: 15 })} 全国地方风土</a>
          <span class="place-crumb-sep">/</span>
          <a class="text-link" href="#places?region=${encodeURIComponent(place.region)}">${esc(place.region)}</a>
          ${parentProvince ? `
            <span class="place-crumb-sep">/</span>
            <a class="text-link" href="${placeHref(parentProvince.name)}">${esc(parentProvince.name)}</a>
          ` : ""}
          ${parentCity ? `
            <span class="place-crumb-sep">/</span>
            <a class="text-link" href="${placeHref(place.province, parentCity.city)}">${esc(parentCity.city)}</a>
          ` : ""}
          <span class="place-crumb-sep">/</span>
          <span class="place-crumb-current">${esc(place.name)}</span>
        </nav>

        <header class="place-hero">
          <div class="place-hero-media">
            <img src="${esc(place.image)}" alt="${esc(place.imageCaption || `${place.name}实拍风景`)}" fetchpriority="high" decoding="async">
            <div class="place-hero-scrim" aria-hidden="true"></div>
            <div class="place-hero-content">
              <div class="place-hero-badges">
                <span class="place-hero-region">${esc(place.region)}</span>
                <span class="place-hero-scope">${scope === "province" ? "省级风土志" : place.curated ? "代表风味名城" : "地方风土档案"}</span>
                ${stats.nationalCount ? `<span class="place-hero-national">国家级非遗 ${stats.nationalCount} 项</span>` : ""}
              </div>
              <h1>${esc(place.name)}</h1>
              <p class="place-hero-fullname">${esc(place.fullName)}</p>
              <p class="place-hero-tagline">${esc(place.tagline)}</p>
            </div>
          </div>
          <div class="place-hero-bar">
            ${photoAttribution(place)}
            <div class="place-hero-actions">
              <a class="button" href="${mapLink}">${icon("mapPin", { size: 15 })} 在地图上看</a>
              <a class="button" href="#atlas?${atlasQuery.toString()}">${icon("book", { size: 15 })} 图谱筛选</a>
              ${products.length ? `<button type="button" class="button primary tb-btn-orange" data-jump-place-products>${icon("shoppingBag", { size: 15 })} 当地非遗好物 (${products.length})</button>` : ""}
              ${parentProvince ? `<a class="button" href="${placeHref(parentProvince.name)}">查看${esc(parentProvince.name)}全省风土</a>` : ""}
            </div>
          </div>
        </header>

        <section class="place-story-grid" aria-label="地方介绍与档案统计">
          <article class="panel place-editorial">
            <div class="place-editorial-block">
              <p class="place-kicker">01 / 风土人情</p>
              <h2>地理风貌与人文底色</h2>
              <p class="place-prose">${esc(place.overview)}</p>
            </div>
            <div class="place-editorial-block">
              <p class="place-kicker">02 / 饮食脉络</p>
              <h2>地道味型与饮食文化</h2>
              <p class="place-prose">${esc(place.foodCulture)}</p>
            </div>
            ${place.flavorKeywords?.length ? `
              <div class="place-editorial-block">
                <h3>风味关键词</h3>
                <div class="place-kw-row is-lg">
                  ${place.flavorKeywords.map(k => `<button type="button" class="place-kw-btn" data-place-kw="${esc(k)}"># ${esc(k)}</button>`).join("")}
                </div>
              </div>
            ` : ""}
            ${place.mustTry?.length ? `
              <div class="place-editorial-block">
                <h3>不可错过的代表风味</h3>
                <div class="place-musttry-row">
                  ${place.mustTry.map(name => {
                    const matched = dishes.find(d => d.name.includes(name) || name.includes(d.name));
                    return matched
                      ? `<a class="place-musttry-chip is-link" href="#dish/${esc(matched.id)}">${icon("sparkles", { size: 13 })} ${esc(name)}</a>`
                      : `<a class="place-musttry-chip" href="#atlas?q=${encodeURIComponent(name)}">${icon("sparkles", { size: 13 })} ${esc(name)}</a>`;
                  }).join("")}
                </div>
              </div>
            ` : ""}
            ${place.bestSeason ? `
              <aside class="place-season-box">
                <strong>${icon("calendar", { size: 16 })} 寻味时节建议</strong>
                <p>${esc(place.bestSeason)}</p>
              </aside>
            ` : ""}
          </article>

          <aside class="panel place-stats-card" aria-label="馆藏数据概览">
            <p class="place-kicker">ARCHIVE STATS</p>
            <h2>${esc(place.name)}风味档案</h2>
            <div class="place-stat-numbers">
              <div><strong>${stats.dishCount}</strong><span>收录饮食非遗</span></div>
              <div><strong>${stats.nationalCount}</strong><span>国家级项目</span></div>
              <div><strong>${stats.provincialCount}</strong><span>省级项目</span></div>
            </div>
            ${stats.levels?.length ? `
              <div class="place-level-bars">
                <h3>名录级别分布</h3>
                ${stats.levels.map(row => `
                  <div class="place-bar-row">
                    <span>${esc(row.level)}</span>
                    <div class="place-bar-track"><i style="width:${Math.max(8, Math.round((row.count / maxLevelCount) * 100))}%"></i></div>
                    <b>${row.count}</b>
                  </div>
                `).join("")}
              </div>
            ` : ""}
            ${stats.topCategories?.length ? `
              <div class="place-stat-group">
                <h3>主要饮食门类</h3>
                <div class="chips">
                  ${stats.topCategories.map(c => `<button type="button" class="chip" data-filter-cat="${esc(c.name)}">${esc(c.name)} (${c.count})</button>`).join("")}
                </div>
              </div>
            ` : ""}
            ${stats.topIngredients?.length ? `
              <div class="place-stat-group">
                <h3>高频特色用料</h3>
                <div class="chips">
                  ${stats.topIngredients.map(ing => `<a class="chip" href="#atlas?province=${encodeURIComponent(place.province)}&amp;ingredient=${encodeURIComponent(ing)}">${esc(ing)}</a>`).join("")}
                </div>
              </div>
            ` : ""}
            ${stats.topTechniques?.length ? `
              <div class="place-stat-group">
                <h3>代表制作工序</h3>
                <div class="chips">
                  ${stats.topTechniques.map(t => `<a class="chip" href="#atlas?province=${encodeURIComponent(place.province)}&amp;technique=${encodeURIComponent(t)}">${esc(t)}</a>`).join("")}
                </div>
              </div>
            ` : ""}
          </aside>
        </section>

        ${subDistricts.length ? `
          <section class="panel place-subplaces-panel" aria-labelledby="place-subdistricts-title">
            <div class="place-section-head">
              <div>
                <h2 id="place-subdistricts-title">${icon("mapPin", { size: 18 })} ${esc(place.name)}下辖风味区县</h2>
                <p class="small muted">点击具体区县，查看细化到区县一级的风土与非遗美食档案</p>
              </div>
            </div>
            <div class="place-pill-wrap">
              ${subDistricts.map(s => `<a class="place-city-pill" href="${placeHref(place.province, s.city)}"><strong>${esc(s.city)}</strong><span>${s.dishCount} 项</span></a>`).join("")}
            </div>
          </section>
        ` : ""}

        ${(featuredCities.length || otherPlaces.length) ? `
          <section class="panel place-subplaces-panel" aria-labelledby="place-cities-title">
            <div class="place-section-head">
              <div>
                <h2 id="place-cities-title">${icon("compass", { size: 18 })} ${scope === "province" ? `${esc(place.name)}代表城市与风味地标` : `${esc(place.province)}同省其他风味城市`}</h2>
                <p class="small muted">点击城市或县区卡片，继续延伸探索当地的风土故事与特色美食</p>
              </div>
              ${parentProvince ? `<a class="text-link" href="${placeHref(parentProvince.name)}">返回${esc(parentProvince.name)}全省 ${icon("chevronRight", { size: 14 })}</a>` : ""}
            </div>
            ${featuredCities.length ? `
              <div class="place-city-cards">
                ${featuredCities.map(c => `
                  <a class="place-city-card" href="${placeHref(place.province, c.city)}">
                    <div class="place-city-card-media">
                      <img src="${esc(c.image)}" alt="${esc(c.imageCaption || c.city)}" loading="lazy" decoding="async">
                      <span class="place-count-badge">${c.dishCount} 项</span>
                    </div>
                    <div class="place-city-card-copy">
                      <strong>${esc(c.city)}</strong>
                      <p>${esc(c.tagline)}</p>
                    </div>
                  </a>
                `).join("")}
              </div>
            ` : ""}
            ${otherPlaces.length ? `
              <div class="place-other-places">
                <h3>${featuredCities.length ? "更多收录市县与区划" : "收录市县与区划"}（点击查看地方介绍）</h3>
                <div class="place-pill-wrap" data-other-places></div>
                ${otherPlaces.length > 24 ? `<button type="button" class="text-link place-toggle-others" data-toggle-others>展开全部 ${otherPlaces.length} 个地点</button>` : ""}
              </div>
            ` : ""}
          </section>
        ` : ""}

        <section class="place-dishes-section" id="place-dishes" aria-labelledby="place-dishes-title">
          <div class="place-section-head">
            <div>
              <h2 id="place-dishes-title">${icon("book", { size: 19 })} ${esc(place.name)}代表非遗美食</h2>
              <p class="small muted" data-place-dish-count role="status">共收录 ${dishes.length} 项当地饮食非遗档案</p>
            </div>
            <div class="place-dish-filters">
              <label class="search-field place-dish-search">
                ${icon("search", { size: 15 })}
                <input type="search" data-pd-search value="${esc(filterQ)}" placeholder="在当地档案中筛选…" aria-label="筛选当地美食">
              </label>
              ${dishCategories.length > 1 ? `
                <select class="input" data-pd-cat aria-label="按类别筛选">
                  <option value="">全部类别</option>
                  ${dishCategories.map(c => `<option value="${esc(c)}"${c === filterCat ? " selected" : ""}>${esc(c)}</option>`).join("")}
                </select>
              ` : ""}
              ${dishLevels.length > 1 ? `
                <select class="input" data-pd-level aria-label="按级别筛选">
                  <option value="">全部级别</option>
                  ${dishLevels.map(l => `<option value="${esc(l)}"${l === filterLevel ? " selected" : ""}>${esc(l)}</option>`).join("")}
                </select>
              ` : ""}
            </div>
          </div>
          <div class="grid" data-place-dishes-grid></div>
          <button type="button" class="button more-items" data-place-dishes-more hidden>显示更多当地美食</button>
        </section>

        ${products.length ? `
          <section class="panel place-products-section" id="place-products" aria-labelledby="place-products-title">
            <div class="place-section-head">
              <div>
                <h2 id="place-products-title">${icon("shoppingBag", { size: 19 })} ${esc(place.province)}非遗好物 · 产地直发</h2>
                <p class="small muted">把地方风味带回家，实拍展示 · 点击直达购买详情页</p>
              </div>
              <a class="text-link" href="#shop?province=${encodeURIComponent(place.province)}">逛全部好物 ${icon("chevronRight", { size: 14 })}</a>
            </div>
            <div class="tb-card-grid tb-rec-grid">
              ${products.map(p => placeProductCard(p, byId)).join("")}
            </div>
          </section>
        ` : ""}

        ${customs.length ? `
          <section class="panel place-customs-section" aria-labelledby="place-customs-title">
            <div class="place-section-head">
              <div>
                <h2 id="place-customs-title">${icon("calendar", { size: 18 })} 当地节令食俗与饮食礼仪</h2>
                <p class="small muted">与当地岁月节庆紧密相连的饮食传统</p>
              </div>
              <a class="text-link" href="#festivals?province=${encodeURIComponent(place.province)}">查看节令食历 ${icon("chevronRight", { size: 14 })}</a>
            </div>
            <div class="place-customs-grid">
              ${customs.map(c => `
                <article class="place-custom-card">
                  <div class="place-custom-top">
                    <strong>${esc(c.name)}</strong>
                    <span>${esc(c.city || place.province)}</span>
                  </div>
                  <p>${esc(c.summary || `${place.province}传统${c.category || "饮食习俗"}`)}</p>
                </article>
              `).join("")}
            </div>
          </section>
        ` : ""}
      </div>
    `;

    const dishesGrid = main.querySelector("[data-place-dishes-grid]");
    const dishCountEl = main.querySelector("[data-place-dish-count]");
    const moreBtn = main.querySelector("[data-place-dishes-more]");
    const pdSearch = main.querySelector("[data-pd-search]");
    const pdCat = main.querySelector("[data-pd-cat]");
    const pdLevel = main.querySelector("[data-pd-level]");
    const otherPlacesHost = main.querySelector("[data-other-places]");
    const toggleOthersBtn = main.querySelector("[data-toggle-others]");

    function renderOtherPlaces() {
      if (!otherPlacesHost) return;
      const list = showAllOtherPlaces ? otherPlaces : otherPlaces.slice(0, 24);
      otherPlacesHost.innerHTML = list.map(o =>
        `<a class="place-city-pill" href="${placeHref(place.province, o.city)}"><strong>${esc(o.city)}</strong><span>${o.dishCount} 项</span></a>`
      ).join("");
      if (toggleOthersBtn) {
        toggleOthersBtn.textContent = showAllOtherPlaces
          ? "收起部分地点"
          : `展开全部 ${otherPlaces.length} 个地点`;
      }
    }

    function renderDishes() {
      const q = filterQ.trim().toLowerCase();
      const tokens = q ? q.split(/\s+/) : [];
      const filtered = dishes.filter(d => {
        if (filterCat && d.category !== filterCat) return false;
        if (filterLevel && d.level !== filterLevel) return false;
        if (tokens.length) {
          const hay = [d.name, d.city, d.category, d.summary, ...(d.ingredients || []), ...(d.techniques || [])].join(" ").toLowerCase();
          if (!tokens.every(t => hay.includes(t))) return false;
        }
        return true;
      });
      dishCountEl.textContent = filtered.length === dishes.length
        ? `共收录 ${dishes.length} 项当地饮食非遗档案`
        : `筛选出 ${filtered.length} / ${dishes.length} 项当地饮食非遗档案`;

      if (!filtered.length) {
        dishesGrid.innerHTML = `<p class="muted">当前条件下没有匹配的当地美食档案，试试清除筛选关键词。</p>`;
        moreBtn.hidden = true;
        return;
      }

      dishesGrid.innerHTML = filtered.slice(0, shownDishes).map(d => {
        const full = byId?.get(d.id);
        if (full && typeof card === "function") return card(full);
        return `
          <article class="card">
            <div class="card-content">
              <div class="meta"><span>${placeInlineLinks(d.province, d.city)}</span><span class="tag">${esc(d.category)}</span></div>
              <h3><a href="#dish/${esc(d.id)}">${esc(d.name)}</a></h3>
              <span class="heritage-level">${esc(d.level || "非遗")}</span>
              <p class="card-description">${esc(d.summary || `${d.name}收录于${d.province}·${d.city}。`)}</p>
              <a class="text-link" href="#dish/${esc(d.id)}">查看档案 ${icon("chevronRight", { size: 14 })}</a>
            </div>
          </article>
        `;
      }).join("");
      moreBtn.hidden = filtered.length <= shownDishes;
    }

    renderOtherPlaces();
    renderDishes();

    pdSearch?.addEventListener("input", () => {
      filterQ = pdSearch.value;
      shownDishes = 24;
      renderDishes();
    }, { signal });
    pdCat?.addEventListener("change", () => {
      filterCat = pdCat.value;
      shownDishes = 24;
      renderDishes();
    }, { signal });
    pdLevel?.addEventListener("change", () => {
      filterLevel = pdLevel.value;
      shownDishes = 24;
      renderDishes();
    }, { signal });
    moreBtn?.addEventListener("click", () => {
      shownDishes += 24;
      renderDishes();
    }, { signal });
    toggleOthersBtn?.addEventListener("click", () => {
      showAllOtherPlaces = !showAllOtherPlaces;
      renderOtherPlaces();
    }, { signal });

    main.addEventListener("click", event => {
      if (event.target.closest("[data-jump-place-products]")) {
        main.querySelector("#place-products")?.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      const catChip = event.target.closest("[data-filter-cat]");
      if (catChip) {
        filterCat = catChip.dataset.filterCat;
        if (pdCat) pdCat.value = filterCat;
        shownDishes = 24;
        renderDishes();
        main.querySelector("#place-dishes")?.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      const kwBtn = event.target.closest("[data-place-kw]");
      if (kwBtn) {
        const kw = kwBtn.dataset.placeKw;
        filterQ = kw;
        if (pdSearch) pdSearch.value = kw;
        shownDishes = 24;
        renderDishes();
        main.querySelector("#place-dishes")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }, { signal });
  }).catch(err => {
    if (signal.aborted || !main.isConnected) return;
    main.innerHTML = `
      <div class="wrap page place-detail-page">
        <div class="panel place-empty-box">
          <h1>暂时无法加载「${esc(label)}」的地方介绍</h1>
          <p class="muted">${esc(err.message || "未找到该地方档案")}</p>
          <div class="actions">
            <a class="button primary" href="#places">浏览全国 34 地风土志</a>
            <a class="button" href="#atlas">返回美食图谱</a>
          </div>
        </div>
      </div>
    `;
  });

  return () => ac.abort();
}

// ============================================================================
// 3. 嵌入美食档案详情页的「产地风土名片」(#dish/<id>)
// ============================================================================
export function mountDishPlaceCard(host, dish) {
  if (!host || !dish?.province) return;
  const prov = dish.province;
  const city = dish.city || "";
  const hasDistinctCity = Boolean(city && city !== prov);
  host.innerHTML = `<p class="small muted">正在加载「${esc(hasDistinctCity ? `${prov} · ${city}` : prov)}」风土名片…</p>`;

  fetchPlaceDetail(prov, hasDistinctCity ? city : "").then(data => {
    if (!host.isConnected) return;
    const { place, stats, parentProvince } = data;
    const targetUrl = placeHref(prov, hasDistinctCity ? city : "");
    host.innerHTML = `
      <div class="dish-place-card">
        <a class="dish-place-photo" href="${targetUrl}">
          <img src="${esc(place.image)}" alt="${esc(place.imageCaption || `${place.name}实景`)}" loading="eager" decoding="async">
          <span class="dish-place-badge">${icon("mapPin", { size: 12 })} ${esc(place.region)} · ${esc(place.name)}</span>
        </a>
        <div class="dish-place-body">
          <p class="place-kicker">产地风土 · 点击走进这座城</p>
          <h3><a href="${targetUrl}">${esc(place.fullName)}</a></h3>
          <p class="dish-place-tagline">${esc(place.tagline)}</p>
          <p class="dish-place-overview">${esc(place.overview)}</p>
          <div class="place-kw-row">
            ${(place.flavorKeywords || []).slice(0, 4).map(k => `<span class="place-kw-pill">${esc(k)}</span>`).join("")}
          </div>
          <div class="dish-place-foot">
            <span class="small muted">当地收录 ${stats.dishCount} 项饮食非遗${place.photoSource?.url ? ` · <a class="dish-place-src" href="${esc(place.photoSource.url)}" target="_blank" rel="noopener noreferrer">实拍图源 ↗</a>` : ""}</span>
            <div class="dish-place-actions">
              <a class="button primary" href="${targetUrl}">进入「${esc(place.name)}」地方介绍 ${icon("chevronRight", { size: 14 })}</a>
              ${parentProvince ? `<a class="button" href="${placeHref(parentProvince.name)}">${esc(parentProvince.name)}全省风土</a>` : ""}
            </div>
          </div>
        </div>
      </div>
    `;
  }).catch(() => {
    if (!host.isConnected) return;
    host.innerHTML = `
      <div class="dish-place-fallback">
        <p class="small muted">想进一步了解「${esc(prov)}${hasDistinctCity ? ` · ${esc(city)}` : ""}」的风土与特色美食？</p>
        <a class="button" href="${placeHref(prov, hasDistinctCity ? city : "")}">查看地方介绍 ${icon("chevronRight", { size: 14 })}</a>
      </div>
    `;
  });
}
