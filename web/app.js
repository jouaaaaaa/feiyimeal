import { analytics } from "./analytics.js";
import { animateEntrance, api, esc, setAccount, store, stored, toast } from "./common.js";
import { icon } from "./icons.js";
import { browserFavorites, mountAccount, refreshAccountFavorites } from "./account.js";
import { mountAdmin } from "./admin.js";
import { mountArchiveHistory, mountContributions } from "./archive-editor.js";
import { recipeIntroductions } from "./dish-introductions.js";
import { archiveStories } from "./archive-stories.js";
import { archiveSections } from "./archive-detail.js";
import { closeDishImage, dishIllustration, dishImageCaption, dishMedia, dishShareArtwork, openDishImage } from "./dish-images.js";
import { recipeView } from "./recipe-view.js";
import { mountReviews, ratingText, reviewPanel, reviewShortcut } from "./reviews.js";
import { mountMap } from "./map.js";
import { mountCards } from "./cards.js";
import { funOverview, funShell } from "./fun-hub.js";
import { mountGuess } from "./guess.js";
import { closeSharePoster, openSharePoster } from "./share.js";

const main = document.querySelector("main");
const pendingFavorites = new Set();
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let pageTransition;
let favorites;
let user;
let catalog;
let byId;
let byDish;
let dispose;
let route = "map";
let navigation = 0;

function useProfile(profile, previousUserId) {
  if (previousUserId !== undefined && user?.id !== previousUserId) return false;
  user = profile.user;
  setAccount(user);
  analytics.setUser(user);
  favorites = new Set(user ? profile.favorites : browserFavorites());
  return true;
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

// Records taken from a compiled list rather than a checked announcement say so.
function pendingBadge(item) {
  return item.verified === "待核实" ? '<span class="heritage-pending">待核实</span>' : "";
}

function recipeLinks(item) {
  return (byDish.get(item.id) ?? []).map(([id, recipe], index) =>
    `<a href="#cook/${esc(id)}" class="button${index === 0 ? " primary" : ""}">${esc(recipe.label ?? "进厨房")}</a>`).join("");
}

function card(item, recipeId, { showLocation = false } = {}) {
  const level = recipeId && catalog.recipes[recipeId];
  const favorite = favorites.has(item.id);
  const url = level ? `#cook/${esc(recipeId)}` : `#dish/${esc(item.id)}`;
  const name = level?.label ?? item.name;
  const ratingSummary = level ? catalog.ratings.workshop[recipeId] : catalog.ratings.dish[item.id];
  const emptyRating = !ratingSummary?.count;
  const link = `<a class="text-link" href="${url}">${level ? "进入厨房" : "查看档案"} ${icon("chevronRight", { size: 14 })}</a>`;
  return `<article class="card" data-card="${esc(recipeId ?? item.id)}">
    ${dishMedia(item, recipeId, name)}
    <button type="button" class="save-btn" data-favorite="${esc(item.id)}" aria-pressed="${favorite}" aria-label="收藏${esc(item.name)}">${icon(favorite ? "heartFill" : "heart", { size: 17 })}</button>
    <div class="card-content">
      <div class="meta"><span>${esc(item.province)} · ${esc(item.city)}</span><span class="tag">${esc(level?.difficulty ?? item.category)}</span></div>
      <h3><a href="${url}">${esc(name)}</a></h3>
      <span class="heritage-level">${esc(levelLabel(item))}</span>${pendingBadge(item)}
      <p class="card-rating small${emptyRating ? " is-empty" : ""}">${ratingText(ratingSummary)}</p>
      <p class="card-description">${esc(description(item, recipeId))}</p>
      ${showLocation ? `<div class="featured-card-links">${link}
        <button class="text-link" type="button" data-featured-map="${esc(item.id)}"
          aria-controls="map-explore" aria-label="在地图上看${esc(item.name)}的所在地">${icon("mapPin", { size: 14 })} 在地图上看</button>
      </div>` : link}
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
    `<div class="actions archive-contribution-actions">
      <a class="button tinted" href="#contribute?new=1">新建非遗档案</a>
      ${user ? '<a class="text-link" href="#contribute">我的投稿</a>' : ""}
    </div><div class="filters">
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
        <button type="button" class="chip" data-quick-filter="playable" aria-pressed="false">可进厨房</button>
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
  const quickBtns = [...main.querySelectorAll("[data-quick-filter]")];
  const viewBtns = [...main.querySelectorAll("[data-atlas-view]")];
  let shown = 48;
  search.value = params.get("q") ?? "";
  province.value = params.get("province") ?? "";
  category.value = params.get("category") ?? "";
  level.value = params.get("level") ?? "";
  const relationElement = main.querySelector(".active-relation");
  function syncQuickChips() {
    for (const chip of quickBtns) {
      const f = chip.dataset.quickFilter;
      const active = f === "playable" ? playableOnly : (f === "all" ? (!playableOnly && !level.value) : (!playableOnly && level.value === f));
      chip.setAttribute("aria-pressed", String(active));
    }
  }
  function apply(updateUrl = false) {
    const q = search.value.trim().toLocaleLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    const results = dishes.filter(dish => {
      const words = [dish.name, dish.city, dish.province, dish.category, dish.flavor, dish.title,
        dish.registry?.title, dish.registry?.applicant, dish.registry?.code, dish.archive?.distribution,
        ...dish.techniques, ...dish.ingredients].join(" ").toLocaleLowerCase();
      const connections = { city: [dish.city], ingredient: dish.ingredients, technique: dish.techniques };
      return (!province.value || dish.province === province.value) &&
        (!category.value || dish.category === category.value) &&
        (!level.value || dish.level === level.value) &&
        (!playableOnly || byDish.has(dish.id)) &&
        (!relation || connections[relation].includes(params.get(relation))) &&
        tokens.every(token => words.includes(token));
    });
    syncQuickChips();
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

function detail(item) {
  const story = Object.hasOwn(archiveStories, item.id) ? archiveStories[item.id] : undefined;
  const artworkCaption = dishImageCaption(item);
  const recipes = new Map();
  // Prefer the contributed recipe when the original practice uses the same dish name.
  for (const row of [...(byDish.get(item.id) ?? [])].reverse()) {
    const [id, recipe] = row;
    const name = recipe.label ?? item.name;
    if (!recipes.has(name)) recipes.set(name, { id, name, recipe, summary: description(item, id) });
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
        <div class="page-head"><h1>${esc(item.name)}</h1><span class="heritage-level">${esc(levelLabel(item))}</span>${pendingBadge(item)}</div>
        <p class="dish-lead">${esc(item.archive?.overview || item.introduction || story?.flavor || description(item))}</p>
        <div class="actions">
          <a class="button" href="#map/${esc(item.id)}">查看地域</a>
          <button class="button" type="button" data-favorite="${esc(item.id)}" aria-pressed="${favorites.has(item.id)}">${favorites.has(item.id) ? "取消收藏" : "收藏档案"}</button>
          <a class="button tinted" href="#contribute?dish=${encodeURIComponent(item.id)}">编辑档案</a>
          <button class="button" type="button" data-share-archive="${esc(item.id)}">${icon("share", { size: 16 })} 分享档案</button>
          ${reviewShortcut(catalog.ratings.dish[item.id])}
        </div>
      </section>
    </div>
    ${archiveSections(item, story, levelLabel(item), [...recipes.values()])}
    <details class="panel submission-section archive-history" data-archive-history>
      <summary>修订记录</summary><div data-history-results aria-live="polite">正在加载…</div>
    </details>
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
  main.querySelector(".archive-jumps").addEventListener("click", event => {
    const jump = event.target.closest("[data-archive-jump]");
    if (!jump) return;
    const section = document.getElementById(jump.dataset.archiveJump);
    section.querySelector("h2").focus({ preventScroll: true });
    section.scrollIntoView({ behavior: reducedMotion.matches ? "instant" : "smooth", block: "start" });
  });
  mountReviews(main.querySelector(".review-panel"), "dish", item.id, user, summary => { catalog.ratings.dish[item.id] = summary; });
  mountArchiveHistory(main.querySelector("[data-archive-history]"), item.id);
}

function mapDescription(item) {
  return `<article class="map-intro">${dishMedia(item)}
    <div class="map-intro-copy"><h3>${esc(item.name)}</h3>
      <span class="heritage-level">${esc(levelLabel(item))}</span>${pendingBadge(item)}
      <p>${esc(description(item))}</p>
      ${archiveFacts(item)}
      ${item.registry ? `<p class="muted small">${esc([item.registry.batch, item.registry.applicant].filter(Boolean).join(" · "))}</p>` : ""}
      <div class="actions">
        <a href="#dish/${esc(item.id)}" class="button">查看完整介绍</a>
        <button class="button" type="button" data-share-archive="${esc(item.id)}" aria-label="分享${esc(item.name)}档案">${icon("share", { size: 16 })} 分享档案</button>
        ${recipeLinks(item)}
      </div>
    </div>
  </article>`;
}

function spotlightPhoto(item) {
  if (!item || item.id === "luosifen") return '<div class="hero-panorama"></div>';
  return `<div class="hero-dish-visual">${dishIllustration(item)}</div>`;
}

function landing(featured) {
  const provinces = new Set(catalog.dishes.map(item => item.province)).size;
  const recipeCount = Object.keys(catalog.recipes).length;
  const spotlight = featured[0];
  return `<div class="landing wrap" id="landing-region">
    <section class="food-hero" aria-labelledby="hero-title">
      <div class="hero-visual" aria-hidden="true">${spotlightPhoto(spotlight)}</div>
      <div class="hero-steam" aria-hidden="true"></div>
      <div class="food-hero-copy">
        <p class="food-hero-kicker">${icon("sparkles", { size: 14 })}<span>中国饮食非遗</span></p>
        <h1 id="hero-title">一味入乡，<br>寻见中国。</h1>
        <p>从一张地图，走进各地的风味与手艺。</p>
        <div class="hero-metrics" aria-label="平台数据概览">
          <a class="hero-metric-pill" href="#atlas"><strong>${catalog.dishes.length}</strong><span>项非遗档案</span></a>
          <a class="hero-metric-pill" href="#kitchen"><strong>${recipeCount}</strong><span>道工坊菜品</span></a>
          <a class="hero-metric-pill" href="#coverage"><strong>${provinces}</strong><span>省区收录</span></a>
        </div>
        <div class="actions">
          <button class="button primary" type="button" data-explore-map><span>探索美食地图</span>${icon("arrowDown", { size: 16 })}</button>
          <a class="button hero-secondary" href="#kitchen"><span>进入烹饪工坊</span>${icon("arrowRight", { size: 16 })}</a>
        </div>
      </div>
      ${spotlight ? `<div class="hero-spotlight" aria-label="焦点风味切换">
        ${featured.length > 1 ? `<div class="hero-spotlight-controls">
          <button type="button" class="hero-spotlight-btn" data-spotlight-step="-1" aria-label="上一道焦点风味">${icon("chevronLeft", { size: 15 })}</button>
          <button type="button" class="hero-spotlight-btn" data-spotlight-step="1" aria-label="下一道焦点风味">${icon("chevronRight", { size: 15 })}</button>
        </div>` : ""}
        <a class="hero-caption" href="#dish/${esc(spotlight.id)}" data-spotlight-link>
          <span>${esc(spotlight.province)} · ${esc(spotlight.city)}</span>
          <strong aria-live="polite">${esc(spotlight.name)}</strong>
          ${icon("arrowUpRight", { size: 14 })}
        </a>
      </div>` : ""}
    </section>
    ${featured.length ? `<section class="featured" aria-labelledby="featured-title">
      <div class="featured-head" data-home-reveal>
        <div>
          <h2 id="featured-title">风味精选</h2>
          <p class="featured-sub">精选各地代表性饮食技艺，点击卡片即可放大看图或深入非遗档案。</p>
        </div>
        <div class="featured-controls" aria-label="切换精选卡片">
          <button class="icon-button" type="button" data-slide="-1" aria-label="上一张精选卡片" disabled>${icon("chevronLeft", { size: 18 })}</button>
          <button class="icon-button" type="button" data-slide="1" aria-label="下一张精选卡片">${icon("chevronRight", { size: 18 })}</button>
        </div>
      </div>
      <div class="featured-track" aria-label="精选美食档案" tabindex="0">${featured.map(item =>
        card(item, undefined, { showLocation: true })).join("")}</div>
      <div class="carousel-dots" role="group" aria-label="精选卡片指示器">
        ${featured.map((item, i) => `<button type="button" class="carousel-dot" data-slide-to="${i}" aria-label="从${esc(item.name)}开始浏览" aria-pressed="${i === 0}"></button>`).join("")}
      </div>
    </section>` : ""}
  </div>`;
}

function mountHomeMotion(root) {
  const hero = root.querySelector(".food-hero");
  const photo = hero.querySelector(".hero-visual");
  const events = new AbortController();
  const animations = new Map();
  let frame = 0;

  function zoomPhoto() {
    frame = 0;
    if (reducedMotion.matches || document.documentElement.dataset.backgroundMotion === "off") return;
    const { top, height } = hero.getBoundingClientRect();
    const progress = Math.min(1, Math.max(0, -top / Math.max(1, height)));
    photo.style.setProperty("--hero-scroll-scale", 1 + progress * .085);
  }

  window.addEventListener("scroll", () => {
    if (!frame) frame = requestAnimationFrame(zoomPhoto);
  }, { passive: true, signal: events.signal });
  zoomPhoto();

  const observer = "IntersectionObserver" in window ? new IntersectionObserver(entries => {
    let delay = 0;
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      if (reducedMotion.matches || target.contains(document.activeElement)) continue;
      const animation = target.animate(
        [{ opacity: .32, translate: "0 1.15rem" }, { opacity: 1, translate: "0 0" }],
        { duration: 460, delay, fill: "backwards", easing: "cubic-bezier(.22, 1, .36, 1)" },
      );
      animations.set(target, animation);
      animation.onfinish = () => animations.delete(target);
      delay = Math.min(delay + 55, 165);
    }
  }, { threshold: .12 }) : null;
  for (const element of root.querySelectorAll("[data-home-reveal], .featured-track > .card")) {
    observer?.observe(element);
  }

  function cancelAnimations() {
    for (const animation of animations.values()) animation.cancel();
    animations.clear();
  }

  root.addEventListener("focusin", event => {
    for (const [target, animation] of animations) {
      if (target.contains(event.target)) {
        animation.cancel();
        animations.delete(target);
      }
    }
  }, { signal: events.signal });
  reducedMotion.addEventListener("change", event => {
    if (event.matches) cancelAnimations();
  }, { signal: events.signal });

  return () => {
    events.abort();
    observer?.disconnect();
    cancelAnimationFrame(frame);
    cancelAnimations();
  };
}

function mountLanding(root, featured, mapControls) {
  const landingRegion = root.querySelector("#landing-region");
  let spotlightIndex = 0;

  const explore = landingRegion.querySelector("[data-explore-map]");
  const mapHeading = root.querySelector("#map-explore");
  function scrollToMap() {
    mapControls.load();
    mapHeading.focus({ preventScroll: true });
    mapHeading.scrollIntoView({ block: "start" });
  }
  explore.addEventListener("click", scrollToMap);
  landingRegion.addEventListener("click", event => {
    const location = event.target.closest("[data-featured-map]");
    if (!location) return;
    mapControls.showDish(location.dataset.featuredMap);
    scrollToMap();
  });

  const spotlightLink = landingRegion.querySelector("[data-spotlight-link]");
  const visual = landingRegion.querySelector(".hero-visual");
  for (const btn of landingRegion.querySelectorAll("[data-spotlight-step]")) {
    btn.addEventListener("click", () => {
      spotlightIndex = (spotlightIndex + Number(btn.dataset.spotlightStep) + featured.length) % featured.length;
      const item = featured[spotlightIndex];
      spotlightLink.href = `#dish/${item.id}`;
      spotlightLink.querySelector("span").textContent = `${item.province} · ${item.city}`;
      spotlightLink.querySelector("strong").textContent = item.name;
      visual.innerHTML = spotlightPhoto(item);
      if (!reducedMotion.matches) {
        visual.firstElementChild.animate([{ opacity: .45 }, { opacity: 1 }], { duration: 240, easing: "ease-out" });
      }
    });
  }

  const track = landingRegion.querySelector(".featured-track");
  const [previous, next] = landingRegion.querySelectorAll("[data-slide]");
  const dots = [...landingRegion.querySelectorAll("[data-slide-to]")];
  if (!track) return;

  let slidePositions = [];
  const activeSlide = () => slidePositions.reduce((nearest, offset, index) =>
    Math.abs(track.scrollLeft - offset) < Math.abs(track.scrollLeft - slidePositions[nearest]) ? index : nearest, 0);

  const update = () => {
    const index = activeSlide();
    previous.disabled = index === 0;
    next.disabled = index >= slidePositions.length - 1;
    dots.forEach((dot, i) => dot.setAttribute("aria-pressed", String(i === index)));
  };

  function measureSlides() {
    const start = track.firstElementChild.offsetLeft;
    const limit = track.scrollWidth - track.clientWidth;
    slidePositions = Array.from(track.children, card => Math.min(limit, card.offsetLeft - start))
      .filter((offset, index, offsets) => index === 0 || offset - offsets[index - 1] > 2);
    for (const [index, dot] of dots.entries()) dot.hidden = index >= slidePositions.length;
    dots[0].parentElement.hidden = slidePositions.length < 2;
    update();
  }

  function goToSlide(index) {
    const target = slidePositions[Math.max(0, Math.min(index, slidePositions.length - 1))];
    track.scrollTo({ left: target });
  }

  for (const button of [previous, next]) {
    button.addEventListener("click", () => goToSlide(activeSlide() + Number(button.dataset.slide)));
  }
  for (const dot of dots) {
    dot.addEventListener("click", () => goToSlide(Number(dot.dataset.slideTo)));
  }
  track.addEventListener("scroll", update, { passive: true });
  track.addEventListener("keydown", event => {
    if (event.target !== track || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    goToSlide(activeSlide() + (event.key === "ArrowLeft" ? -1 : 1));
  });
  const resize = new ResizeObserver(measureSlides);
  resize.observe(track);
  measureSlides();
  return () => resize.disconnect();
}

function map(id) {
  const featured = id ? [] : ["luosifen", "mapo", "longjing", "oil-tea", "shaxian"]
    .map(dishId => byId.get(dishId)).filter(Boolean);
  main.innerHTML = `${id ? "" : landing(featured)}<section class="wrap map-page" id="map-explore" aria-labelledby="map-title" tabindex="-1">
    <div class="map-heading" data-home-reveal><div>${id ? '<h1 id="map-title">中国非遗美食地图</h1>' : '<h2 id="map-title">中国非遗美食地图</h2>'}
    <p class="subtitle">点开地图上的地点，看看当地的饮食技艺。</p></div>
      <a class="text-link" href="#coverage">查看收录范围 ${icon("chevronRight", { size: 14 })}</a></div>
    <div class="map-toolbar" data-home-reveal>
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
            <span class="map-loading-indicator" aria-hidden="true"></span>
            <p class="small muted" role="status"></p>
            <button type="button" class="button" hidden>重新加载地图</button>
          </div>
        </div>
        <div class="map-bottom">
          <p class="small muted">行政区边界：阿里云 DataV.GeoAtlas</p>
        </div>
      </section>
      <aside class="atlas-index" aria-label="地点与项目" data-home-reveal>
        <section id="map-selected" hidden aria-label="所选地点项目"></section>
        <div class="place-index-head"><h2>地点索引</h2><p class="small muted">点位表示申报地或代表性传承地。可按非遗级别筛选。</p></div>
        <div id="map-places"></div>
      </aside>
    </div></section>`;
  const mapControls = mountMap(main.querySelector("#map-explore"), catalog.dishes, mapDescription, id);
  const disposeLanding = id ? undefined : mountLanding(main, featured, mapControls);
  const disposeMotion = id ? undefined : mountHomeMotion(main);
  dispose = () => {
    disposeMotion?.();
    disposeLanding?.();
    mapControls.destroy();
  };
}

function kitchen(host = main) {
  const entries = Object.entries(catalog.recipes).sort((a, b) => {
    const rank = ([, recipe]) => recipe.station === "prep" ? 3 : recipe.dishId ? 1 : 2;
    return rank(a) - rank(b);
  });
  host.innerHTML = page("烹饪工坊", `${entries.length} 道菜的操作演练，可跟着学，也可自由探索。`,
    `<div class="kitchen-discovery">
       <label class="kitchen-search">搜索关卡<span class="search-field">${icon("search", { size: 16 })}<input class="input" type="search" placeholder="菜名、项目或地区"></span></label>
       <button class="button" type="button" data-share-play="kitchen">${icon("share", { size: 16 })} 分享烹饪工坊</button>
     </div>
     <p class="small muted" role="status" data-match-count></p><div class="grid" data-recipe-grid></div>`);
  const grid = host.querySelector("[data-recipe-grid]");
  const search = host.querySelector(".kitchen-search input");
  const count = host.querySelector("[data-match-count]");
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

// 趣味非遗 keeps its games in separate routes inside the same shell.
function fun(tab, params) {
  main.innerHTML = funShell(tab);
  const panel = main.querySelector("[data-fun-panel]");
  if (tab === "kitchen") kitchen(panel);
  else if (tab === "cards") dispose = mountCards(panel, user, params, byId);
  else if (tab === "guess") dispose = mountGuess(panel, user, byId);
  else panel.innerHTML = funOverview(byId);
}

function cook(item, recipe, id) {
  const title = recipe.label ?? item.name;
  const modeBadge = { free: "开放工作台", guided: "步骤引导", business: "90 秒挑战" };
  main.innerHTML = `<div class="wrap page game">
    <a href="#kitchen" class="text-link back">${icon("chevronLeft", { size: 15 })} 返回烹饪工坊</a>
    <header class="cook-overview">
      <div>
        <p class="meta">${esc(item.province)} · ${esc(item.city)}</p>
        <h1>${esc(recipe.label ?? item.name)}</h1>
        <span class="heritage-level">${esc(levelLabel(item))}</span>
        <p class="dish-lead">${esc(description(item, id))}</p>
        <div class="actions">${reviewShortcut(catalog.ratings.workshop[id])}
          <button class="button" type="button" data-share-workshop="${esc(id)}">${icon("share", { size: 16 })} 分享关卡</button>
        </div>
      </div>
      ${dishMedia(item, id, recipe.label ?? item.name)}
    </header>
    <div class="kitchen-modes" aria-label="选择练习模式">
      <button class="button kitchen-mode" type="button" data-mode="free" aria-pressed="false">
        <div class="kitchen-mode-head">
          <strong style="display:inline-flex;align-items:center;gap:.4rem">${icon("flame", { size: 18 })}自由下厨</strong>
          <span class="kitchen-mode-badge">开放工作台</span>
        </div>
        <span>在同一张台面备料、烹饪和装盘，把成品拖给顾客。</span>
      </button>
      <button class="button kitchen-mode" type="button" data-mode="guided" aria-pressed="false">
        <div class="kitchen-mode-head">
          <strong style="display:inline-flex;align-items:center;gap:.4rem">${icon("compass", { size: 18 })}跟着学</strong>
          <span class="kitchen-mode-badge">步骤引导</span>
        </div>
        <span>跟着配料、用具和手势提示逐步练习</span>
      </button>
      <button class="button kitchen-mode" type="button" data-mode="business" aria-pressed="false">
        <div class="kitchen-mode-head">
          <strong style="display:inline-flex;align-items:center;gap:.4rem">${icon("flame", { size: 18 })}开店营业</strong>
          <span class="kitchen-mode-badge">${modeBadge.business}</span>
        </div>
        <span>看客单，点选食材和技法，一键出餐。可赚取积分、挑战本周营业榜。</span>
      </button>
    </div>
    <p class="scope-note">选择模式后进入横屏厨房。实做时间请参考菜谱。</p>
    <dialog class="cook-player" aria-labelledby="cook-player-title">
      <div class="cook-player-shell">
        <div class="cook-player-surface">
        <header class="cook-player-bar">
          <form method="dialog"><button class="button" type="submit" aria-label="退出厨房">${icon("close", { size: 16 })}退出</button></form>
          <h2 id="cook-player-title">${esc(title)}</h2>
          <button class="button" type="button" data-cook-fullscreen aria-label="切换全屏">${icon("expand", { size: 17 })}</button>
        </header>
        <section class="panel game-stage" id="game-stage" aria-label="烹饪工作台"></section>
        </div>
      </div>
    </dialog>
    ${recipeView(recipe)}
    ${reviewPanel("工坊评分与评论", catalog.ratings.workshop[id])}</div>`;
  mountReviews(main.querySelector(".review-panel"), "workshop", id, user, summary => { catalog.ratings.workshop[id] = summary; });
  const stage = main.querySelector("#game-stage");
  const player = main.querySelector(".cook-player");
  const shell = player.querySelector(".cook-player-shell");
  const expand = player.querySelector("[data-cook-fullscreen]");
  const eventScope = new AbortController();
  const orientation = window.screen.orientation;
  const selectors = [...main.querySelectorAll(".kitchen-mode")];
  let mounted;
  let selected;
  let active = true;
  let generation = 0;

  async function enterFullscreen() {
    if (typeof shell.requestFullscreen !== "function" || document.fullscreenElement) return;
    try {
      await shell.requestFullscreen({ navigationUI: "hide" });
      if (!player.open) leaveFullscreen();
      else if (navigator.maxTouchPoints > 0) await orientation?.lock?.("landscape");
    } catch {
      // The dialog also provides a viewport-sized landscape layout.
    }
  }

  function leaveFullscreen() {
    if (document.fullscreenElement === shell) {
      orientation?.unlock?.();
      document.exitFullscreen().catch(() => {});
    }
  }

  expand.hidden = !document.fullscreenEnabled;
  expand.addEventListener("click", () => {
    if (document.fullscreenElement === shell) leaveFullscreen();
    else enterFullscreen();
  });
  player.addEventListener("close", () => {
    if (player.open) return;
    leaveFullscreen();
    generation++;
    mounted?.();
    mounted = undefined;
    stage.replaceChildren();
    selectors.find(button => button.dataset.mode === selected)?.focus({ preventScroll: true });
    selected = undefined;
    for (const button of selectors) {
      button.setAttribute("aria-pressed", "false");
      button.querySelector(".kitchen-mode-badge").textContent = modeBadge[button.dataset.mode];
    }
  }, { signal: eventScope.signal });
  player.classList.toggle("cook-touch", navigator.maxTouchPoints > 0 || matchMedia("(pointer: coarse)").matches);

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
      if (badge) badge.textContent = pressed ? "进行中" : modeBadge[button.dataset.mode];
    }
    if (!player.open) player.showModal();
    enterFullscreen();
    stage.innerHTML = '<p role="status">正在打开厨房…</p>';
    try {
      const mount = mode === "business" ?
        (await import("./business-kitchen.js")).mountBusinessKitchen :
        (await import("./kitchen.js")).mountKitchen;
      if (active && player.open && current === generation) {
        mounted = mode === "business" ?
          mount(stage, id, recipe, { title, user }) :
          mount(stage, id, recipe, mode, { title, user });
        if (mode !== "business") analytics.action("cooking_start", user);
        animateEntrance(stage, { distance: 8, duration: 260 });
      }
    } catch {
      if (!active || current !== generation) return;
      selected = undefined;
      for (const button of selectors) {
        button.setAttribute("aria-pressed", "false");
        const badge = button.querySelector(".kitchen-mode-badge");
        if (badge) badge.textContent = modeBadge[button.dataset.mode];
      }
      stage.innerHTML = '<p role="status">厨房暂时无法加载。退出后可以重新进入。</p>';
    }
  }

  for (const button of selectors) button.addEventListener("click", () => start(button.dataset.mode));
  dispose = () => {
    active = false;
    eventScope.abort();
    if (player.open) player.close();
    leaveFullscreen();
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
      <p class="subtitle">国家级项目选自五批公开名录。地方档案按省级、市级、县级分批核对，认定出处可在详情页查看。市辖区和县级市的本级名录可在县级筛选中查看。</p>
      <p class="source"><a class="text-link" href="https://www.ihchina.cn/project" target="_blank" rel="noopener noreferrer">查看国家级公开名录 ↗</a></p>
    </div>`);
}

function notFound() {
  main.innerHTML = page("没有找到这个页面", "这条档案或关卡可能已经调整。",
    '<a class="button" href="#home">回到首页</a>');
}

function render(navigating = false) {
  let hash = location.hash.slice(1);
  if (hash === "main") return;
  if (hash === "saved") {
    hash = "account?tab=favorites";
    history.replaceState(null, "", `#${hash}`);
  }
  const [legacyView, legacyQuery] = hash.split("?", 2);
  if (legacyView === "cards" && new URLSearchParams(legacyQuery).get("tab") === "trail") {
    hash = "guess";
    history.replaceState(history.state, "", "#guess");
  }
  closeDishImage();
  closeSharePoster();
  dispose?.();
  dispose = undefined;
  const [path, query] = hash.split("?", 2);
  const [view, id] = path.split("/", 2);
  route = !view || view === "home" ? "map" : view;
  const activeNav = ["dish", "contribute"].includes(route) ? "atlas" : ["cook", "kitchen", "cards", "guess", "fun"].includes(route) ? "fun" :
    route === "coverage" ? "map" : ["login", "register", "admin"].includes(route) ? "account" : route;
  for (const element of document.querySelectorAll("[data-nav]")) {
    if (element.dataset.nav === activeNav) element.setAttribute("aria-current", "page");
    else element.removeAttribute("aria-current");
  }
  switch (route) {
    case "atlas": atlas(new URLSearchParams(query)); break;
    case "dish": if (byId.has(id)) detail(byId.get(id)); else notFound(); break;
    case "contribute": mountContributions(main, user, new URLSearchParams(query)); break;
    case "map": map(id); break;
    case "fun": fun("overview", new URLSearchParams(query)); break;
    case "kitchen": fun("kitchen", new URLSearchParams(query)); break;
    case "cards": fun("cards", new URLSearchParams(query)); break;
    case "guess": fun("guess", new URLSearchParams(query)); break;
    case "cook": {
      const recipe = Object.hasOwn(catalog.recipes, id) && catalog.recipes[id];
      const item = recipe && byId.get(recipe.dishId ?? id);
      if (item) cook(item, recipe, id); else notFound();
      break;
    }
    case "account":
    case "register":
    case "login": mountAccount(main, user, route, new URLSearchParams(query), useProfile, { catalog, favorites, card, refreshCatalog }); break;
    case "admin": mountAdmin(main, user, new URLSearchParams(query), refreshCatalog); break;
    case "coverage": coverage(); break;
    default: notFound();
  }
  // Count actual page transitions, not filter changes or a re-render of the same dish.
  const subject = route === "dish" ? byId.get(id) :
    route === "cook" && Object.hasOwn(catalog.recipes, id) ? catalog.recipes[id] : undefined;
  analytics.visit(["dish", "cook"].includes(route) && !subject ? "other" : route, subject && id);
  if (navigating) {
    main.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
    pageTransition?.cancel();
    pageTransition = animateEntrance(main, { distance: 9, duration: 270 });
  }
}

document.querySelector(".skip").addEventListener("click", event => {
  event.preventDefault();
  main.focus();
  main.scrollIntoView({ block: "start" });
});

main.addEventListener("click", async event => {
  const poster = event.target.closest("[data-share-archive], [data-share-workshop], [data-share-play]");
  if (poster) {
    sharePage(poster);
    return;
  }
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
  const restoreFocus = document.activeElement === button;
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
  const accountFavorites = main.querySelector("[data-account-favorites]");
  if (accountFavorites) {
    const savedDishes = catalog.dishes.filter(item => favorites.has(item.id));
    const restoreFavoriteFocus = restoreFocus && button.isConnected;
    refreshAccountFavorites(main, savedDishes, card);
    if (restoreFavoriteFocus) {
      const nextControl = accountFavorites.querySelector("[data-favorite]") ??
        main.querySelector('[data-account-tab="favorites"]');
      nextControl.focus({ preventScroll: true });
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

function sharePage(button) {
  const { shareArchive, shareWorkshop, sharePlay } = button.dataset;
  if (shareArchive || shareWorkshop) {
    const recipe = shareWorkshop && catalog.recipes[shareWorkshop];
    const item = byId.get(shareArchive || recipe?.dishId || shareWorkshop);
    if (!item) return;
    const pictures = [dishShareArtwork(item, shareWorkshop)].filter(Boolean);
    openSharePoster({
      kind: recipe ? "烹饪工坊" : "非遗档案",
      title: recipe?.label ?? item.name,
      meta: recipe ? [item.province, item.city, "烹饪演练"].filter(Boolean).join(" · ") :
        [item.province, item.city, item.verified === "待核实" ? "认定待核实" : levelLabel(item)].filter(Boolean).join(" · "),
      summary: recipe ? description(item, shareWorkshop) : item.archive?.overview || description(item),
      target: recipe ? `cook/${encodeURIComponent(shareWorkshop)}` : `dish/${encodeURIComponent(item.id)}`,
      scanLabel: recipe ? "扫码进入关卡" : "扫码查看档案",
      pictures,
    }, button);
    return;
  }
  const play = {
    overview: { title: "趣味非遗", target: "fun", meta: "烹饪工坊 · 猜菜品 · 风味卡牌", summary: "动手做非遗美食，看线索猜菜，或收集风味卡牌来一场对战。", dishes: ["mapo", "luosifen", "longjing"] },
    kitchen: { title: "烹饪工坊", target: "kitchen", meta: "自由下厨 · 开店营业", summary: "自主备料、烹饪和装盘，把菜端给顾客，赚取寻味积分。", dishes: ["mapo", "shaxian"] },
    guess: { title: "猜菜品", target: "guess", meta: "省、市、县三站 · 看线索猜美食", summary: "从地方、食材和技法认出一道非遗美食。每日三题，登录答对可赚寻味积分。", dishes: ["luosifen", "mapo", "longjing"] },
    cards: { title: "风味卡牌", target: "cards", meta: "抽卡 · 装配 · PK", summary: "收集各地非遗美食卡牌，选三张出战，匹配实力接近的对手。", dishes: ["luosifen", "mapo", "longjing"] },
  }[sharePlay];
  if (play) openSharePoster({ ...play, kind: "趣味非遗 · 玩法", invite: Boolean(user && sharePlay === "cards"),
    scanLabel: "扫码进入玩法", pictures: play.dishes.map(id => dishShareArtwork(byId.get(id))).filter(Boolean) }, button);
}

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

async function navigate() {
  const step = ++navigation;
  const [view, item] = location.hash.slice(1).split("?", 1)[0].split("/", 2);
  if (view === "dish" && (!byId.has(item) || ["contribute", "admin"].includes(route))) {
    try { await refreshCatalog(); } catch { /* Existing cached archives remain available. */ }
  }
  if (user && ["account", "saved", "login", "register", "admin", "cards", "guess", "fun", "contribute"].includes(view)) {
    try {
      const profile = await api("/api/session");
      if (step === navigation) useProfile(profile);
    } catch {
      // Preserve the current page state while the service is unreachable.
    }
  }
  if (step === navigation) render(true);
}

Promise.all([refreshCatalog(), api("/api/session")]).then(([, profile]) => {
  useProfile(profile);
  render();
  addEventListener("hashchange", navigate);
}).catch(() => {
  main.innerHTML = page("暂时无法加载档案", "请检查网络后刷新页面。", '<a class="button" href="/">重新加载</a>');
});
