import { api, displayDate, esc, forget, pagination, setAccount, store, stored, toast } from "./common.js";
import { icon } from "./icons.js";
import { cleanupRouteLiquidGlass, mountLiquidTabs } from "./liquid-glass.js";
import { loginLink, mountAccount } from "./account.js";
import { mountAdmin } from "./admin.js";
import { recipeIntroductions } from "./dish-introductions.js";
import { archiveStories } from "./archive-stories.js";
import { closeDishImage, dishImageCaption, dishMedia, openDishImage } from "./dish-images.js";
import { recipeView } from "./recipe-view.js";
import { mountReviews, ratingText, reviewPanel, reviewShortcut } from "./reviews.js";
import { mountMap } from "./map.js";

const main = document.querySelector("main");
const navEl = document.querySelector(".nav");
const accountLink = document.querySelector(".account-link");
const savedCount = document.querySelector("#saved-count");
const pendingFavorites = new Set();
const NAV_ROUTES = ["map", "atlas", "kitchen"];
const navGlass = navEl ? mountLiquidTabs(navEl, {
  surface: "header",
  scope: "global",
  ariaLabel: "主导航切换",
  activeIndex: 0,
  tabs: [
    { icon: "map", label: "美食地图" },
    { icon: "atlas", label: "美食图谱" },
    { icon: "kitchen", label: "烹饪工坊" },
  ],
  onChange(idx) {
    const targetRoute = NAV_ROUTES[idx];
    if (targetRoute) location.hash = "#" + targetRoute;
  },
}) : null;
let favorites;
let user;
let catalog;
let byId;
let byDish;
let dispose;
let route = "map";

function updateSavedBadge() {
  if (!savedCount || !favorites) return;
  const total = favorites.size;
  savedCount.hidden = total === 0;
  savedCount.textContent = total > 99 ? "99+" : String(total);
}

function browserFavorites() {
  const data = stored("xunwei-favorites", []);
  return Array.isArray(data) ? data.filter(id => typeof id === "string") : [];
}

function useProfile(profile) {
  user = profile.user;
  setAccount(user);
  favorites = new Set(user ? profile.favorites : browserFavorites());
  updateSavedBadge();
  accountLink.href = user ? "#account" : "#login";
  const label = accountLink.querySelector(".account-label");
  if (label) label.textContent = user ? "我的主页" : "登录 / 注册";
  else accountLink.textContent = user ? "我的主页" : "登录 / 注册";
}

function description(item, recipeId) {
  return (recipeId && (catalog.recipes[recipeId]?.summary ||
    (Object.hasOwn(recipeIntroductions, recipeId) ? recipeIntroductions[recipeId] : ""))) || item.summary
    || `${item.name}是${item.province}·${item.city}收录的${item.category}档案。具体做法可查看名录来源。`;
}

function archiveFacts(item) {
  const facts = [
    ["档案用料", item.ingredients],
    ["相关工序", item.techniques],
  ].filter(([, values]) => values.length);
  return facts.length ? `<dl class="dish-facts">${facts.map(([label, values]) =>
    `<div><dt>${label}</dt><dd>${esc(values.join("、"))}</dd></div>`).join("")}</dl>` : "";
}

function levelLabel(item) {
  return item.related ? "非遗关联示例" : `${item.registry?.originalLevel ?? item.level ?? "国家级"}非遗`;
}

function recipeLinks(item) {
  return (byDish.get(item.id) ?? []).map(([id, recipe], index) =>
    `<a href="#cook/${esc(id)}" class="button${index === 0 ? " primary" : ""}">${esc(recipe.label ?? "进厨房")}</a>`).join("");
}

function card(item, recipeId) {
  const level = recipeId && catalog.recipes[recipeId];
  const favorite = favorites.has(item.id);
  const url = level ? `#cook/${esc(recipeId)}` : `#dish/${esc(item.id)}`;
  const name = level?.label ?? item.name;
  const ratingSummary = level ? catalog.ratings.workshop[recipeId] : catalog.ratings.dish[item.id];
  const emptyRating = !ratingSummary?.count;
  return `<article class="card" data-card="${esc(recipeId ?? item.id)}">
    ${dishMedia(item, recipeId, name)}
    <button type="button" class="save-btn" data-favorite="${esc(item.id)}" aria-pressed="${favorite}" aria-label="收藏${esc(item.name)}">${icon(favorite ? "heartFill" : "heart", { size: 17 })}</button>
    <div class="card-content">
      <div class="meta"><span>${esc(item.province)} · ${esc(item.city)}</span><span class="tag">${esc(level?.difficulty ?? item.category)}</span></div>
      <h3><a href="${url}">${esc(name)}</a></h3>
      <span class="heritage-level">${esc(levelLabel(item))}</span>
      <p class="card-rating small${emptyRating ? " is-empty" : ""}">${ratingText(ratingSummary)}</p>
      <p class="card-description">${esc(description(item, recipeId))}</p>
      <a class="text-link" href="${url}">${level ? "进 3D 厨房" : "查看档案"} ${icon("chevronRight", { size: 14 })}</a>
    </div>
  </article>`;
}

function page(title, subtitle, content, className = "") {
  return `<div class="wrap page ${className}"><div class="page-head">
    <h1>${esc(title)}</h1><p class="subtitle">${esc(subtitle)}</p></div>${content}</div>`;
}

function atlas(params) {
  const { dishes } = catalog;
  const relationNames = { city: "城市", ingredient: "食材", technique: "技法" };
  let relation = Object.keys(relationNames).find(key => params.get(key));
  let playableOnly = false;
  let viewMode = stored("xunwei-atlas-view") === "list" ? "list" : "grid";
  const options = (field, label) => `<option value="">${label}</option>${[...new Set(dishes.map(dish => dish[field]))]
    .sort((a, b) => a.localeCompare(b, "zh-CN"))
    .map(value => `<option>${esc(value)}</option>`).join("")}`;
  main.innerHTML = page("美食图谱", "按地域、类别、食材和技法，找到你想了解的饮食档案。",
    `<div class="filters">
      <div class="search-field">${icon("search", { size: 16 })}<input type="search" name="q" aria-label="搜索美食" placeholder="搜索菜名、食材或技法"></div>
      <select name="province" aria-label="省级地区">${options("province", "所有地区")}</select>
      <select name="category" aria-label="饮食类别">${options("category", "所有类别")}</select>
      <select name="level" aria-label="非遗级别">${options("level", "全部级别")}</select>
    </div>
    <div class="atlas-quick-bar">
      <div class="atlas-quick-chips" role="group" aria-label="快捷筛选">
        <button type="button" class="chip" data-quick-filter="all" aria-pressed="true">全部档案</button>
        <button type="button" class="chip" data-quick-filter="国家级" aria-pressed="false">国家级非遗</button>
        <button type="button" class="chip" data-quick-filter="省级" aria-pressed="false">省级非遗</button>
        <button type="button" class="chip" data-quick-filter="playable" aria-pressed="false">可进 3D 厨房</button>
      </div>
      <div class="view-switcher" role="group" aria-label="卡片视图切换">
        <button type="button" data-atlas-view="grid" aria-pressed="${viewMode === "grid"}">${icon("grid", { size: 15 })}<span>网格</span></button>
        <button type="button" data-atlas-view="list" aria-pressed="${viewMode === "list"}">${icon("list", { size: 15 })}<span>列表</span></button>
      </div>
    </div>
    <p class="results" role="status"></p>
    <div class="active-relation"${relation ? "" : " hidden"}>
      <button class="chip" type="button">${relation ? esc(relationNames[relation] + " · " + params.get(relation)) : ""} ×</button>
    </div><div class="grid${viewMode === "list" ? " is-list-view" : ""}" id="atlas-list"></div><button class="button more-items" id="more-atlas" type="button" hidden>显示更多</button>`);
  const form = main.querySelector(".filters");
  const search = form.querySelector("[name=q]");
  const province = form.querySelector("[name=province]");
  const category = form.querySelector("[name=category]");
  const level = form.querySelector("[name=level]");
  const listEl = main.querySelector("#atlas-list");
  const more = main.querySelector("#more-atlas");
  const quickWrap = main.querySelector(".atlas-quick-chips");
  const quickBtns = [...main.querySelectorAll("[data-quick-filter]")];
  const viewWrap = main.querySelector(".view-switcher");
  const viewBtns = [...main.querySelectorAll("[data-atlas-view]")];
  const QUICK_KEYS = ["all", "国家级", "省级", "playable"];
  let shown = 48;
  search.value = params.get("q") ?? "";
  province.value = params.get("province") ?? "";
  category.value = params.get("category") ?? "";
  level.value = params.get("level") ?? "";
  const relationElement = main.querySelector(".active-relation");
  function currentQuickIndex() {
    if (playableOnly) return 3;
    if (level.value === "国家级") return 1;
    if (level.value === "省级") return 2;
    return 0;
  }
  const quickGlass = mountLiquidTabs(quickWrap, {
    surface: "page",
    scope: "route",
    ariaLabel: "快捷筛选切换",
    activeIndex: currentQuickIndex(),
    tabs: [
      { icon: "all", label: "全部" },
      { icon: "national", label: "国家级" },
      { icon: "provincial", label: "省级" },
      { icon: "playable", label: "3D厨房" },
    ],
    onChange(idx) {
      const f = QUICK_KEYS[idx] ?? "all";
      if (f === "all") { playableOnly = false; level.value = ""; }
      else if (f === "playable") { playableOnly = true; level.value = ""; }
      else { playableOnly = false; level.value = f; }
      shown = 48;
      apply(true, true);
    },
  });
  const viewGlass = mountLiquidTabs(viewWrap, {
    surface: "page",
    scope: "route",
    ariaLabel: "卡片视图切换",
    activeIndex: viewMode === "list" ? 1 : 0,
    tabs: [
      { icon: "grid", label: "网格" },
      { icon: "list", label: "列表" },
    ],
    onChange(idx) {
      viewMode = idx === 1 ? "list" : "grid";
      store("xunwei-atlas-view", viewMode);
      listEl.classList.toggle("is-list-view", viewMode === "list");
      for (const b of viewBtns) b.setAttribute("aria-pressed", String(b.dataset.atlasView === viewMode));
    },
  });
  function syncQuickChips(fromGlass = false) {
    for (const chip of quickBtns) {
      const f = chip.dataset.quickFilter;
      const active = f === "playable" ? playableOnly : (f === "all" ? (!playableOnly && !level.value) : (!playableOnly && level.value === f));
      chip.setAttribute("aria-pressed", String(active));
    }
    if (!fromGlass) quickGlass.setIndex(currentQuickIndex());
  }
  function apply(updateUrl = false, fromGlass = false) {
    const q = search.value.trim().toLocaleLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    const results = dishes.filter(dish => {
      const words = [dish.name, dish.city, dish.province, dish.category, dish.flavor, dish.title,
        ...dish.techniques, ...dish.ingredients].join(" ").toLocaleLowerCase();
      const connections = { city: [dish.city], ingredient: dish.ingredients, technique: dish.techniques };
      return (!province.value || dish.province === province.value) &&
        (!category.value || dish.category === category.value) &&
        (!level.value || dish.level === level.value) &&
        (!playableOnly || byDish.has(dish.id)) &&
        (!relation || connections[relation].includes(params.get(relation))) &&
        tokens.every(token => words.includes(token));
    });
    syncQuickChips(fromGlass);
    main.querySelector(".results").textContent = `找到 ${results.length} 条档案`;
    listEl.innerHTML = results.length ? results.slice(0, shown).map(item => card(item)).join("") :
      '<p class="muted">试试其他关键词或清除筛选。</p>';
    more.hidden = results.length <= shown;
    if (updateUrl) {
      const query = new URLSearchParams();
      for (const field of [search, province, category, level]) if (field.value) query.set(field.name, field.value);
      if (relation) query.set(relation, params.get(relation));
      const searchParams = query.toString();
      history.replaceState(null, "", "#atlas" + (searchParams ? "?" + searchParams : ""));
    }
  }
  for (const input of [search, province, category, level]) input.addEventListener("input", () => { shown = 48; apply(true); });
  for (const chip of quickBtns) {
    chip.addEventListener("click", () => {
      const f = chip.dataset.quickFilter;
      if (f === "all") { playableOnly = false; level.value = ""; }
      else if (f === "playable") { playableOnly = !playableOnly; }
      else { playableOnly = false; level.value = level.value === f ? "" : f; }
      shown = 48;
      apply(true);
    });
  }
  for (const btn of viewBtns) {
    btn.addEventListener("click", () => {
      viewMode = btn.dataset.atlasView;
      store("xunwei-atlas-view", viewMode);
      listEl.classList.toggle("is-list-view", viewMode === "list");
      for (const b of viewBtns) b.setAttribute("aria-pressed", String(b === btn));
      viewGlass.setIndex(viewMode === "list" ? 1 : 0);
    });
  }
  more.addEventListener("click", () => { shown += 48; apply(); });
  relationElement.querySelector("button").addEventListener("click", () => {
    relation = undefined;
    relationElement.hidden = true;
    apply(true);
    search.focus();
  });
  apply();
}

function dishStory(story) {
  if (!story) return "";
  const entries = [
    ["技艺看点", story.craft],
    ["地方饮食", story.culture],
    ["怎么吃", story.tasting],
  ].filter(([, value]) => value);
  return `<section class="panel detail-note dish-story" aria-labelledby="dish-story-title">
    <h2 id="dish-story-title">${story.tasting ? "技艺与吃法" : story.culture ? "技艺与地方饮食" : "制作技艺"}</h2>
    <div class="dish-story-grid">${entries.map(([label, value]) => `<div>
      <h3>${label}</h3><p>${esc(value)}</p>
    </div>`).join("")}</div>
  </section>`;
}

function dishRegistration(item) {
  const registry = item.registry;
  if (!registry) return "";
  const fields = [
    ["项目编号", registry.code], ["公布批次", registry.batch],
    ["申报地区或单位", registry.applicant], ["保护单位", registry.protectionUnit],
  ].filter(([, value]) => value);
  if (!fields.length) return "";
  return `<dl class="dish-facts registry-facts">${fields.map(([label, value]) =>
    `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>`;
}

function detail(item) {
  const story = Object.hasOwn(archiveStories, item.id) ? archiveStories[item.id] : undefined;
  const artworkCaption = dishImageCaption(item);
  const recipes = new Map();
  // Prefer the contributed recipe when the original practice uses the same dish name.
  for (const row of [...(byDish.get(item.id) ?? [])].reverse()) {
    const name = row[1].label ?? item.name;
    if (!recipes.has(name)) recipes.set(name, row);
  }
  const node = (field, value) => `<a class="chip" href="#atlas?${field}=${encodeURIComponent(value)}">${esc(value)}</a>`;
  const chips = (field, values) => values.length ? values.map(value => node(field, value)).join("") :
    '<span class="small muted">档案暂无记录</span>';
  main.innerHTML = `<div class="wrap page dish-detail-page">
    <a class="text-link back" href="#atlas">${icon("chevronLeft", { size: 15 })} 返回美食图谱</a>
    <div class="detail">
      <figure class="dish-figure">${dishMedia(item)}
        ${artworkCaption ? `<figcaption>${esc(artworkCaption)}</figcaption>` : ""}
      </figure>
      <section class="panel dish-profile">
        <div class="meta"><span>${esc(item.province)} · ${esc(item.city)}</span><span class="tag">${esc(item.category)}</span></div>
        <div class="page-head"><h1>${esc(item.name)}</h1><span class="heritage-level">${esc(levelLabel(item))}</span></div>
        <h2>${story ? "风味与食材" : "项目介绍"}</h2>
        <p class="dish-lead">${esc(item.introduction || story?.flavor || description(item))}</p>
        ${story ? "" : archiveFacts(item)}
        ${!story && item.note && item.note !== item.summary ? `<p class="dish-context">${esc(item.note)}</p>` : ""}
        <div class="actions">
          <a class="button" href="#map/${esc(item.id)}">查看地域</a>
          <button class="button" type="button" data-favorite="${esc(item.id)}" aria-pressed="${favorites.has(item.id)}">${favorites.has(item.id) ? "取消收藏" : "收藏档案"}</button>
          ${reviewShortcut(catalog.ratings.dish[item.id])}
        </div>
      </section>
    </div>
    ${dishStory(story)}
    ${recipes.size ? `<section class="panel detail-note" aria-labelledby="related-dishes-title">
      <h2 id="related-dishes-title">参考菜谱</h2>
      <ul class="dish-related">${[...recipes.entries()].map(([name, [id, recipe]]) => `<li>
        <div><h3>${esc(name)}</h3><p>${esc(description(item, id))}</p>
          ${!story ? `<p class="dish-practice-note">工坊演练 · ${esc(recipe.seasonings.map(({ name }) => name).join("、"))}</p>` : ""}</div>
        <a class="button" href="#cook/${esc(id)}">看菜谱</a>
      </li>`).join("")}</ul>
    </section>` : ""}
    <section class="panel detail-note dish-registration" aria-labelledby="registration-title">
      <h2 id="registration-title">非遗档案</h2>
      ${dishRegistration(item)}
      <p class="source small"><a class="text-link" href="${esc(item.source)}" target="_blank" rel="noopener noreferrer">${esc(item.title)} ↗</a></p>
    </section>
    <section class="panel detail-note" aria-labelledby="graph-title">
      <h2 id="graph-title">关系图谱</h2><p class="small muted">选择节点，查看同一地域、类别、食材或技法的档案。</p>
      <div class="graph"><div class="graph-col">
        <div><h3>地域</h3><div class="chips">${node("province", item.province)}${node("city", item.city)}</div></div>
        <div><h3>类别</h3><div class="chips">${node("category", item.category)}</div></div>
      </div><div class="graph-core">${esc(item.name)}</div><div class="graph-col">
        <div><h3>用料线索</h3><div class="chips">${chips("ingredient", item.ingredients)}</div></div>
        <div><h3>工序线索</h3><div class="chips">${chips("technique", item.techniques)}</div></div>
      </div></div>
    </section>
    ${reviewPanel("图谱评分与评论", catalog.ratings.dish[item.id])}
  </div>`;
  mountReviews(main.querySelector(".review-panel"), "dish", item.id, user, summary => { catalog.ratings.dish[item.id] = summary; });
}

function mapDescription(item) {
  return `<article class="map-intro">${dishMedia(item)}
    <div class="map-intro-copy"><h3>${esc(item.name)}</h3>
      <span class="heritage-level">${esc(levelLabel(item))}</span>
      <p>${esc(description(item))}</p>
      ${archiveFacts(item)}
      ${item.registry ? `<p class="muted small">${esc([item.registry.batch, item.registry.applicant].filter(Boolean).join(" · "))}</p>` : ""}
      <div class="actions">
        <a href="#dish/${esc(item.id)}" class="button">查看完整介绍</a>
        ${recipeLinks(item)}
      </div>
    </div>
  </article>`;
}

function landing() {
  const featured = ["luosifen", "mapo", "longjing", "oil-tea", "shaxian"]
    .map(id => byId.get(id)).filter(Boolean);
  const provinces = new Set(catalog.dishes.map(item => item.province)).size;
  const recipeCount = Object.keys(catalog.recipes).length;
  const spotlight = featured[0];
  return `<div class="landing wrap" id="landing-region">
    <section class="food-hero" aria-labelledby="hero-title">
      <div class="hero-steam" aria-hidden="true"></div>
      <div class="food-hero-copy">
        <p class="food-hero-kicker">${icon("sparkles", { size: 14 })}<span>中国饮食非遗</span></p>
        <h1 id="hero-title">一味入乡，<br>寻见中国。</h1>
        <p>从一张地图，走进各地的风味与手艺。</p>
        <div class="hero-metrics" aria-label="平台数据概览">
          <a class="hero-metric-pill" href="#atlas"><strong>${catalog.dishes.length}</strong><span>项非遗档案</span></a>
          <a class="hero-metric-pill" href="#kitchen"><strong>${recipeCount}</strong><span>门 3D 工坊</span></a>
          <a class="hero-metric-pill" href="#coverage"><strong>${provinces}</strong><span>省区收录</span></a>
        </div>
        <div class="actions">
          <button class="button primary" type="button" data-explore-map><span>探索美食地图</span>${icon("arrowDown", { size: 16 })}</button>
          <a class="button hero-secondary" href="#kitchen"><span>进入烹饪工坊</span>${icon("arrowRight", { size: 16 })}</a>
        </div>
      </div>
      ${spotlight ? `<div class="hero-spotlight" aria-label="焦点风味切换">
        <div class="hero-spotlight-controls">
          <button type="button" class="hero-spotlight-btn" data-spotlight-step="-1" aria-label="上一道焦点风味">${icon("chevronLeft", { size: 15 })}</button>
          <button type="button" class="hero-spotlight-btn" data-spotlight-step="1" aria-label="下一道焦点风味">${icon("chevronRight", { size: 15 })}</button>
        </div>
        <a class="hero-caption" href="#dish/${esc(spotlight.id)}" data-spotlight-link>
          <span>${esc(spotlight.province)} · ${esc(spotlight.city)}</span>
          <strong>${esc(spotlight.name)}</strong>
          ${icon("arrowUpRight", { size: 14 })}
        </a>
      </div>` : ""}
    </section>
    ${featured.length ? `<section class="featured" aria-labelledby="featured-title">
      <div class="featured-head">
        <div>
          <h2 id="featured-title">风味精选</h2>
          <p class="featured-sub">精选各地代表性饮食技艺，点击卡片即可放大看图或深入非遗档案。</p>
        </div>
        <div class="featured-controls" aria-label="切换精选卡片">
          <button class="icon-button" type="button" data-slide="-1" aria-label="上一张精选卡片" disabled>${icon("chevronLeft", { size: 18 })}</button>
          <button class="icon-button" type="button" data-slide="1" aria-label="下一张精选卡片">${icon("chevronRight", { size: 18 })}</button>
        </div>
      </div>
      <div class="featured-track" aria-label="精选美食档案" tabindex="0">${featured.map(item => card(item)).join("")}</div>
      <div class="carousel-dots" role="group" aria-label="精选卡片指示器">
        ${featured.map((item, i) => `<button type="button" class="carousel-dot" data-slide-to="${i}" aria-label="查看第 ${i + 1} 项：${esc(item.name)}" aria-pressed="${i === 0}"></button>`).join("")}
      </div>
    </section>` : ""}
  </div>`;
}

function mountLanding(root) {
  const landingRegion = root.querySelector("#landing-region");
  if (!landingRegion) return;
  const featured = ["luosifen", "mapo", "longjing", "oil-tea", "shaxian"]
    .map(id => byId.get(id)).filter(Boolean);
  let spotlightIndex = 0;

  const explore = landingRegion.querySelector("[data-explore-map]");
  const mapHeading = root.querySelector("#map-explore");
  explore?.addEventListener("click", () => {
    mapHeading.focus({ preventScroll: true });
    mapHeading.scrollIntoView({ block: "start" });
  });

  const spotlightLink = landingRegion.querySelector("[data-spotlight-link]");
  for (const btn of landingRegion.querySelectorAll("[data-spotlight-step]")) {
    btn.addEventListener("click", () => {
      if (!featured.length || !spotlightLink) return;
      spotlightIndex = (spotlightIndex + Number(btn.dataset.spotlightStep) + featured.length) % featured.length;
      const item = featured[spotlightIndex];
      spotlightLink.href = `#dish/${item.id}`;
      spotlightLink.innerHTML = `<span>${esc(item.province)} · ${esc(item.city)}</span><strong>${esc(item.name)}</strong>${icon("arrowUpRight", { size: 14 })}`;
    });
  }

  const track = landingRegion.querySelector(".featured-track");
  const [previous, next] = landingRegion.querySelectorAll("[data-slide]");
  const dots = [...landingRegion.querySelectorAll("[data-slide-to]")];
  if (!track || !previous || !next) return;

  const stepWidth = () => {
    const first = track.children[0];
    const second = track.children[1];
    return second ? second.offsetLeft - first.offsetLeft : track.clientWidth;
  };

  const update = () => {
    previous.disabled = track.scrollLeft < 2;
    next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 2;
    if (dots.length) {
      const step = Math.max(1, stepWidth());
      const activeIdx = Math.min(dots.length - 1, Math.max(0, Math.round(track.scrollLeft / step)));
      dots.forEach((dot, i) => dot.setAttribute("aria-pressed", String(i === activeIdx)));
    }
  };

  const slide = direction => {
    track.scrollTo({ left: track.scrollLeft + stepWidth() * direction });
  };

  for (const button of [previous, next]) {
    button.addEventListener("click", () => slide(Number(button.dataset.slide)));
  }
  for (const dot of dots) {
    dot.addEventListener("click", () => {
      const idx = Number(dot.dataset.slideTo);
      track.scrollTo({ left: stepWidth() * idx });
    });
  }
  track.addEventListener("scroll", update, { passive: true });
  track.addEventListener("keydown", event => {
    if (event.target !== track || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    slide(event.key === "ArrowLeft" ? -1 : 1);
  });
  const resize = new ResizeObserver(update);
  resize.observe(track);
  update();
  return () => resize.disconnect();
}

function map(id) {
  main.innerHTML = `${id ? "" : landing()}<div class="wrap map-page" id="map-explore" tabindex="-1">
    <div class="map-heading"><div>${id ? '<h1>中国非遗美食地图</h1>' : '<h2>中国非遗美食地图</h2>'}
    <p class="subtitle">点开地图上的地点，看看当地的饮食技艺。</p></div>
      <a class="text-link" href="#coverage">查看收录范围 ${icon("chevronRight", { size: 14 })}</a></div>
    <div class="map-toolbar">
      <div class="search-field">${icon("search", { size: 16 })}<input class="input" id="map-search" type="search" aria-label="搜索地点或美食" placeholder="搜索地点、项目或食材"></div>
      <select class="input" id="map-province" aria-label="筛选省级地区"><option value="">全国地区</option></select>
      <select class="input" id="map-level" aria-label="筛选非遗级别"><option value="">全部级别</option></select>
      <p id="map-count" class="small muted" role="status"></p>
    </div>
    <div class="atlas-layout">
      <section class="atlas-map" aria-label="互动地图">
        <div class="map-navigation">
          <p class="small muted">滚轮或双指缩放，拖动平移</p>
          <div class="zoom-buttons" aria-label="地图缩放">
            <button type="button" class="icon-button" data-zoom="out" aria-label="缩小">${icon("minus", { size: 16 })}</button>
            <span id="map-zoom-value" aria-label="当前缩放">100%</span>
            <button type="button" class="icon-button" data-zoom="in" aria-label="放大">${icon("plus", { size: 16 })}</button>
            <button type="button" class="icon-button" data-zoom="reset" aria-label="返回全图">全图</button>
          </div>
        </div>
        <div id="live-map" role="region" aria-label="阿里云 DataV 中国行政区地图">
          <div id="map-canvas" hidden tabindex="0" role="group" aria-label="地图，按加减键缩放，按 Home 回到全图"></div>
          <div id="map-status" class="map-status">
            <p class="small muted" role="status">正在加载阿里云行政区地图…</p>
            <button type="button" class="button" hidden>重新加载地图</button>
          </div>
        </div>
        <div class="map-bottom">
          <p class="small muted">行政区边界：阿里云 DataV.GeoAtlas</p>
        </div>
      </section>
      <aside class="atlas-index" aria-label="地点与项目">
        <section id="map-selected" hidden aria-label="所选地点项目"></section>
        <div class="place-index-head"><h2>地点索引</h2><p class="small muted">点位表示申报地或代表性传承地。可按非遗级别筛选。</p></div>
        <div id="map-places"></div>
      </aside>
    </div></div>`;
  const disposeLanding = mountLanding(main);
  const disposeMap = mountMap(main, catalog.dishes, mapDescription, id);
  dispose = () => {
    disposeLanding?.();
    disposeMap();
  };
}

function kitchen() {
  const entries = Object.entries(catalog.recipes).sort((a, b) => {
    const rank = ([, recipe]) => recipe.station === "prep" ? 3 : recipe.dishId ? 1 : 2;
    return rank(a) - rank(b);
  });
  main.innerHTML = page("烹饪工坊", `${entries.length} 道菜的操作演练，可跟着学，也可自由探索。`,
    `<label class="kitchen-search">搜索关卡<span class="search-field">${icon("search", { size: 16 })}<input class="input" type="search" placeholder="菜名、项目或地区"></span></label>
     <p class="small muted" role="status" data-match-count></p><div class="grid" data-recipe-grid></div>`);
  const grid = main.querySelector("[data-recipe-grid]");
  const search = main.querySelector(".kitchen-search input");
  const count = main.querySelector("[data-match-count]");
  function filter() {
    const term = search.value.trim().toLocaleLowerCase("zh-CN");
    const visible = entries.filter(([id, recipe]) => {
      const item = byId.get(recipe.dishId ?? id);
      return [recipe.label, item.name, item.city, item.province, item.title]
        .some(value => value?.toLocaleLowerCase("zh-CN").includes(term));
    });
    grid.innerHTML = visible.map(([id, recipe]) => card(byId.get(recipe.dishId ?? id), id)).join("");
    count.textContent = term ? `找到 ${visible.length} 个关卡` : "";
  }
  search.addEventListener("input", filter);
  filter();
}

function cook(item, recipe, id) {
  main.innerHTML = `<div class="wrap page game">
    <a href="#kitchen" class="text-link back">${icon("chevronLeft", { size: 15 })} 返回烹饪工坊</a>
    <header class="cook-overview">
      <div>
        <p class="meta">${esc(item.province)} · ${esc(item.city)}</p>
        <h1>${esc(recipe.label ?? item.name)}</h1>
        <span class="heritage-level">${esc(levelLabel(item))}</span>
        <p class="dish-lead">${esc(description(item, id))}</p>
        ${reviewShortcut(catalog.ratings.workshop[id])}
      </div>
      ${dishMedia(item, id, recipe.label ?? item.name)}
    </header>
    <div class="kitchen-modes" aria-label="选择练习模式">
      <button class="button kitchen-mode" type="button" data-mode="guided" aria-pressed="false">
        <div class="kitchen-mode-head">
          <strong style="display:inline-flex;align-items:center;gap:.4rem">${icon("compass", { size: 18 })}跟着学</strong>
          <span class="kitchen-mode-badge">步骤引导</span>
        </div>
        <span>跟着配料、用具和手势提示逐步练习</span>
      </button>
      <button class="button kitchen-mode" type="button" data-mode="free" aria-pressed="false">
        <div class="kitchen-mode-head">
          <strong style="display:inline-flex;align-items:center;gap:.4rem">${icon("flame", { size: 18 })}自由探索</strong>
          <span class="kitchen-mode-badge">自主评分</span>
        </div>
        <span>任选工序，完成后看配比、步骤和手法评分</span>
      </button>
    </div>
    <p class="scope-note">动作次数仅用于演练。各步骤的实做时间请看参考菜谱。切换模式会开启新一轮。</p>
    <p class="cook-prompt-hint" data-cook-hint>${icon("sparkles", { size: 16 })}<span>点击上方「跟着学」或「自由探索」模式卡片，即可启动 3D 互动厨房工作台。</span></p>
    <section class="panel game-stage" id="game-stage" aria-label="烹饪工作台" hidden></section>
    ${recipeView(recipe)}
    ${reviewPanel("工坊评分与评论", catalog.ratings.workshop[id])}</div>`;
  mountReviews(main.querySelector(".review-panel"), "workshop", id, user, summary => { catalog.ratings.workshop[id] = summary; });
  const stage = main.querySelector("#game-stage");
  const cardEl = main.querySelector("#recipe-card");
  const hintEl = main.querySelector("[data-cook-hint]");
  const selectors = [...main.querySelectorAll(".kitchen-mode")];
  let mounted;
  let selected;
  let active = true;
  let generation = 0;

  async function start(mode) {
    if (selected === mode) return;
    selected = mode;
    const current = ++generation;
    mounted?.();
    mounted = undefined;
    for (const button of selectors) {
      const pressed = button.dataset.mode === mode;
      button.setAttribute("aria-pressed", String(pressed));
      const badge = button.querySelector(".kitchen-mode-badge");
      if (badge) badge.textContent = pressed ? "进行中" : (button.dataset.mode === "guided" ? "步骤引导" : "自主评分");
    }
    if (hintEl) hintEl.hidden = true;
    stage.hidden = false;
    cardEl.open = false;
    stage.innerHTML = '<p role="status">正在打开厨房…</p>';
    try {
      const { mountKitchen } = await import("./kitchen.js");
      if (active && current === generation) mounted = mountKitchen(stage, id, recipe, mode);
    } catch {
      if (!active || current !== generation) return;
      selected = undefined;
      for (const button of selectors) {
        button.setAttribute("aria-pressed", "false");
        const badge = button.querySelector(".kitchen-mode-badge");
        if (badge) badge.textContent = button.dataset.mode === "guided" ? "步骤引导" : "自主评分";
      }
      if (hintEl) hintEl.hidden = false;
      stage.innerHTML = '<p role="status">厨房暂时无法加载。可以重新选择模式，或查看下方菜谱。</p>';
      cardEl.open = true;
    }
  }

  for (const button of selectors) button.addEventListener("click", () => start(button.dataset.mode));
  dispose = () => {
    active = false;
    mounted?.();
  };
}

function coverage() {
  const levelOrder = ["国家级", "省级", "市级", "县级", "相关示例"];
  const totals = new Map();
  for (const item of catalog.dishes) {
    if (!totals.has(item.level)) totals.set(item.level, {count: 0, provinces: new Set()});
    const group = totals.get(item.level);
    group.count++;
    group.provinces.add(item.province);
  }
  main.innerHTML = page("名录收录范围", "以公开名录的地域子项为单位。一个地点可包含多个项目，同一技艺的不同申报地分别保留。",
    `<div class="panel"><table class="coverage-table">
      <thead><tr><th scope="col">级别</th><th scope="col">收录数</th><th scope="col">已收录省级地区</th></tr></thead>
      <tbody>${levelOrder.filter(name => totals.has(name)).map(name => {
        const group = totals.get(name);
        return `<tr><th scope="row"><a class="text-link" href="#atlas?level=${encodeURIComponent(name)}">${esc(name)}</a></th><td>${group.count}</td><td>${esc([...group.provinces].sort((a,b) => a.localeCompare(b,"zh-CN")).join("、"))}</td></tr>`;
      }).join("")}</tbody></table>
      <p class="subtitle">国家级范围为五批公开名录中筛出的饮食相关项目。地方记录按已核对公告分批收录。区级与县级一起筛选。</p>
      <p class="source"><a class="text-link" href="https://www.ihchina.cn/project" target="_blank" rel="noopener noreferrer">查看国家级公开名录 ↗</a></p>
    </div>`);
}

function saved() {
  const savedDishes = catalog.dishes.filter(item => favorites.has(item.id));
  const canImport = user && (stored("xunwei-player") || browserFavorites().length);
  main.innerHTML = page("我的收藏", user ? "收藏和练习成绩已关联当前账号。" : "游客收藏和练习记录保存在当前浏览器名下。",
    `${!user ? `<div class="actions account-notice"><a class="button primary" href="${esc(loginLink("#saved"))}">登录以同步</a></div>` :
      `<div class="actions account-notice">
        <a class="button tinted" href="#account">前往个人主页查看收藏与评分 ${icon("chevronRight", { size: 15 })}</a>
        ${canImport ? `<button class="button" type="button" data-import-browser>导入此浏览器的游客记录</button>
          <p class="small form-message" data-import-status role="status"></p>` : ""}
      </div>`}
    <section class="panel"><h2>收藏档案</h2>${savedDishes.length ?
      `<div class="grid">${savedDishes.map(item => card(item)).join("")}</div>` :
      '<p class="muted">还没有收藏。<a class="text-link" href="#atlas">去看美食档案</a></p>'}</section>
    <section class="panel"><h2>练习记录</h2><div id="history" role="status">正在查找记录…</div></section>`);
  const target = main.querySelector("#history");
  async function loadHistory(pageNumber = 1) {
    target.setAttribute("aria-busy", "true");
    target.querySelectorAll("button").forEach(button => { button.disabled = true; });
    try {
      const data = await api(`/api/history?page=${pageNumber}`);
      if (!target.isConnected) return;
      target.innerHTML = data.rows.length ? `<ul class="history">${data.rows.map(row => `<li>
        ${Object.hasOwn(catalog.recipes, row.dish)
          ? `<a class="text-link" href="#cook/${esc(row.dish)}">${esc(row.name)}</a>` : `<span>${esc(row.name)}</span>`}
        <span>${row.total} 分${row.mode === "exploration" ? " · 自由探索" : ""}</span>
        <time datetime="${esc(row.time)}">${esc(displayDate(row.time))}</time>
      </li>`).join("")}</ul>${pagination(data)}` : '<p class="muted">还没有练习记录。</p>';
    } catch (error) {
      if (target.isConnected) target.textContent = error.message;
    } finally {
      target.removeAttribute("aria-busy");
    }
  }
  target.addEventListener("click", event => {
    const control = event.target.closest("[data-page]");
    if (control) loadHistory(Number(control.dataset.page));
  });
  loadHistory();
  const importButton = main.querySelector("[data-import-browser]");
  importButton?.addEventListener("click", async () => {
    const member = user.id;
    importButton.disabled = true;
    const status = main.querySelector("[data-import-status]");
    try {
      const imported = await api("/api/import-browser", { favorites: browserFavorites() });
      if (user?.id !== member) return;
      forget("xunwei-player");
      forget("xunwei-favorites");
      favorites = new Set(imported.favorites);
      updateSavedBadge();
      if (importButton.isConnected) saved();
      toast(`已导入 ${imported.added} 项收藏、${imported.attempts} 条练习记录`);
    } catch (error) {
      if (status.isConnected) status.textContent = error.message;
    } finally {
      importButton.disabled = false;
    }
  });
}

function notFound() {
  main.innerHTML = page("没有找到这个页面", "这条档案或关卡可能已经调整。",
    '<a class="button" href="#home">回到首页</a>');
}

function render(navigating = false) {
  const hash = location.hash.slice(1);
  if (hash === "main") return;
  closeDishImage();
  dispose?.();
  dispose = undefined;
  cleanupRouteLiquidGlass();
  const [path, query] = hash.split("?", 2);
  const [view, id] = path.split("/", 2);
  route = !view || view === "home" ? "map" : view;
  const activeNav = route === "dish" ? "atlas" : route === "cook" ? "kitchen" : route === "coverage" ? "map" :
    ["login", "register", "admin"].includes(route) ? "account" : route;
  for (const element of document.querySelectorAll("[data-nav]")) {
    if (element.dataset.nav === activeNav) element.setAttribute("aria-current", "page");
    else element.removeAttribute("aria-current");
  }
  const navIdx = NAV_ROUTES.indexOf(activeNav);
  navGlass?.setIndex(navIdx >= 0 ? navIdx : 0, navIdx < 0);
  switch (route) {
    case "atlas": atlas(new URLSearchParams(query)); break;
    case "dish": if (byId.has(id)) detail(byId.get(id)); else notFound(); break;
    case "map": map(id); break;
    case "kitchen": kitchen(); break;
    case "cook": {
      const recipe = Object.hasOwn(catalog.recipes, id) && catalog.recipes[id];
      const item = recipe && byId.get(recipe.dishId ?? id);
      if (item) cook(item, recipe, id); else notFound();
      break;
    }
    case "saved": saved(); break;
    case "account":
    case "register":
    case "login": mountAccount(main, user, route, new URLSearchParams(query), useProfile, { catalog, favorites, byId, card, refreshCatalog }); break;
    case "admin": mountAdmin(main, user, new URLSearchParams(query), refreshCatalog); break;
    case "coverage": coverage(); break;
    default: notFound();
  }
  if (navigating) {
    main.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }
}

document.querySelector(".skip").addEventListener("click", event => {
  event.preventDefault();
  main.focus();
  main.scrollIntoView({ block: "start" });
});

main.addEventListener("click", async event => {
  const imageButton = event.target.closest("[data-dish-image]");
  if (imageButton) {
    const item = byId.get(imageButton.dataset.dishImage);
    if (item) openDishImage(item, imageButton);
    return;
  }
  const button = event.target.closest("[data-favorite]");
  if (!button) return;
  const id = button.dataset.favorite;
  if (pendingFavorites.has(id)) return;
  const added = !favorites.has(id);
  const member = user?.id;
  if (user) {
    pendingFavorites.add(id);
    button.disabled = true;
    try {
      await api("/api/favorites", { dish: id, saved: added });
      if (user?.id !== member) return;
    } catch (error) {
      toast(error.message);
      return;
    } finally {
      pendingFavorites.delete(id);
      button.disabled = false;
    }
  }
  if (added) favorites.add(id);
  else favorites.delete(id);
  if (!user) store("xunwei-favorites", [...favorites]);
  updateSavedBadge();
  if (route === "saved") {
    saved();
    main.querySelector("[data-favorite]")?.focus({ preventScroll: true });
  } else if (route === "account" && user) {
    const favContainer = main.querySelector("[data-account-favorites]");
    const savedDishes = catalog.dishes.filter(item => favorites.has(item.id));
    if (favContainer) {
      favContainer.innerHTML = savedDishes.length
        ? `<div class="grid">${savedDishes.map(item => card(item)).join("")}</div>`
        : '<p class="muted account-empty">还没有收藏任何饮食档案。<a class="text-link" href="#atlas">前往美食图谱浏览</a></p>';
    }
    const statFav = main.querySelector("[data-stat-favs]");
    if (statFav) statFav.textContent = String(savedDishes.length);
    const favTab = main.querySelector('[data-account-tab="favorites"]');
    if (favTab) {
      favTab.textContent = `收藏 (${savedDishes.length})`;
      main.querySelector(".account-tablist")?.dispatchEvent(new CustomEvent("lg-labels-sync"));
    }
  } else {
    for (const control of main.querySelectorAll("[data-favorite]")) {
      if (control.dataset.favorite !== id) continue;
      control.setAttribute("aria-pressed", String(added));
      if (control.classList.contains("save-btn")) {
        control.innerHTML = icon(added ? "heartFill" : "heart", { size: 17 });
      } else {
        control.textContent = added ? "取消收藏" : "收藏档案";
      }
    }
  }
  toast(added ? "已收藏档案" : "已移出收藏");
});

async function refreshCatalog() {
  const data = await api("/api/catalog");
  catalog = data;
  byId = new Map(data.dishes.map(dish => [dish.id, dish]));
  byDish = new Map();
  for (const entry of Object.entries(data.recipes)) {
    const dishId = entry[1].dishId ?? entry[0];
    if (!byDish.has(dishId)) byDish.set(dishId, []);
    byDish.get(dishId).push(entry);
  }
}

Promise.all([refreshCatalog(), api("/api/session")]).then(([, profile]) => {
  useProfile(profile);
  render();
  addEventListener("hashchange", () => render(true));
}).catch(() => {
  main.innerHTML = page("暂时无法加载档案", "请检查网络后刷新页面。", '<a class="button" href="/">重新加载</a>');
});
