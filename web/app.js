import { visitLedger } from "./travel-ledger.js";
import { expoHome, mountExpoHome } from "./expokit-home.js";
import { mountProgramList, rememberArchive } from "./reference-pages.js";
import { homeDetailsMarkup } from "./home-details.js";
import { analytics } from "./analytics.js";
import { animateEntrance, animateFeedback, api, catalogLevel, esc, setAccount, store, stored, toast } from "./common.js";
import { icon } from "./icons.js";
import { browserFavorites, mountAccount, mountSettings } from "./account.js";
import { supportButton, supportBoard, mountSupport } from "./support.js";
import { mountAdmin } from "./admin.js";
import { mountArchiveHistory, mountContributions } from "./archive-editor.js";
import { recipeIntroductions } from "./dish-introductions.js";
import { archiveStories } from "./archive-stories.js";
import { archiveSections, projectLinks } from "./archive-detail.js";
import { customLink, festivalDetails, mountFestivals, relatedCustoms } from "./festivals.js";
import { mountTopic, mountTopics } from "./festival-topics.js";
import { mountDanmakuPlayer } from "./danmaku-player.js";
import { enhanceRichArticle } from "./rich-render.js";
import { areaCodes, mountCoverage } from "./coverage.js";
import { closeDishImage, dishIllustration, dishImageCaption, dishMedia, dishShareArtwork, openDishImage } from "./dish-images.js";
import { recipeView } from "./recipe-view.js";
import { mountReviews, ratingText, reviewPanel, reviewShortcut } from "./reviews.js";
import { mountMap } from "./map.js";
import { mountCards } from "./cards.js";
import { funOverview, funShell } from "./fun-hub.js";
import { mountGuess } from "./guess.js";
import { closeSharePoster, openSharePoster } from "./share.js";
import {
  mountBuyPage,
  mountCheckout,
  mountDishShopRecommendations,
  mountHomeShopRecommendations,
  mountShop,
} from "./shop.js";
import {
  mountDishPlaceCard,
  mountPlaceDetail,
  mountPlacesIndex,
  placeHref,
  placeInlineLinks,
} from "./places.js";

const main = document.querySelector("main");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let lastPageKey;
let favorites;
let user;
let catalog;
let byId;
let customsById;
const recipeProject = id => byId.get(id) ?? customsById.get(id);
let byDish;

// Reuse the public catalog snapshot when the guide opens, including later refreshes.
export async function guideCatalog() {
  // The assistant is available while the initial catalog is still downloading.
  try { await initialCatalog; } catch { return null; }
  return { byId, byDish, customsById, traditions: catalog.traditions };
}
let dispose;
let route = "home";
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
  if (item.related) return "非遗关联示例";
  const level = item.registry?.originalLevel ?? item.level ?? "国家级";
  return /(名录|清单)$/.test(level) ? level : `${level}非遗`;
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
  const url = level ? `#cook/${esc(recipeId)}` : `#dish/${esc(item.id)}`;
  const name = level?.label ?? item.name;
  const ratingSummary = level ? catalog.ratings.workshop[recipeId] : catalog.ratings.dish[item.id];
  const emptyRating = !ratingSummary?.count;
  const link = `<a class="text-link" href="${url}">${level ? "进入厨房" : "查看档案"} ${icon("chevronRight", { size: 14 })}</a>`;
  return `<article class="card" data-card="${esc(recipeId ?? item.id)}">
    ${dishMedia(item, recipeId, name)}
    ${byId.has(item.id) ? supportButton(item, "card") : ""}
    <div class="card-content">
      <div class="meta"><span>${placeInlineLinks(item.province, item.city)}</span><span class="tag">${esc(level?.difficulty ?? item.category)}</span></div>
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

function page(title, subtitle, content, className = "", pose = "guess") {
  return `<div class="wrap page ${className}"><div class="page-head">
    <span class="dragon-corner" data-dragon="${pose}" aria-hidden="true"></span>
    <h1>${esc(title)}</h1><p class="subtitle">${esc(subtitle)}</p></div>${content}</div>`;
}

function atlas(params) {
  const { dishes } = catalog;
  const relationNames = { area: "区划", city: "城市", ingredient: "食材", technique: "技法" };
  let relation = Object.keys(relationNames).find(key => params.get(key));
  let playableOnly = false;
  let viewMode = stored("xunwei-atlas-view") === "list" ? "list" : "grid";
  const options = (field, label) => `<option value="">${label}</option>${[...new Set(dishes.map(dish => field === "level" ? catalogLevel(dish) : dish[field]))]
    .sort((a, b) => a.localeCompare(b, "zh-CN"))
    .map(value => `<option>${esc(value)}</option>`).join("")}`;
  main.innerHTML = `<section class="wrap museum-page museum-atlas" aria-labelledby="museum-atlas-title">
    <header class="museum-mast museum-atlas-mast">
      <span class="dragon-banner" data-dragon="book" aria-hidden="true"></span>
      <p class="museum-brow">寻味展馆 / 馆藏</p>
      <h1 id="museum-atlas-title">美食图谱</h1>
      <p>按地方、食材和技法，翻看各地的风味档案。</p>
      <a class="support-entry" href="#support">${icon("heartFill", {size: 16})} 家乡美食支持榜 ${icon("arrowRight", {size: 16})}</a>
      <span class="support-status" data-support-status>每个账号每天 10 票</span>
    </header>
    <div class="museum-atlas-body">
      <aside class="filters museum-atlas-filters" aria-label="筛选档案">
        <h2 class="desktop-rail-label">筛选档案</h2>
        <label class="search-field">${icon("search",{size:18})}<input type="search" name="q" aria-label="搜索美食" placeholder="搜索菜名、食材或技法"></label>
        <details class="museum-filter-drawer"${matchMedia("(min-width: 900px)").matches ? " open" : ""}>
          <summary>${icon("sliders",{size:17})} 地域与分类<span class="museum-filter-count" aria-live="polite"></span></summary>
          <div class="museum-filter-fields">
            <label>省级地区<select name="province" aria-label="省级地区">${options("province","所有地区")}</select></label>
            <label>饮食类别<select name="category" aria-label="饮食类别">${options("category","所有类别")}</select></label>
            <label>名录级别<select name="level" aria-label="名录级别">${options("level","全部级别")}</select></label>
          </div>
        </details>
        <div class="museum-atlas-submit"><a class="text-link" href="#contribute?new=1">新建非遗档案</a>
          ${user ? '<a class="text-link" href="#contribute">我的投稿</a>' : ""}</div>
      </aside>
      <div class="museum-atlas-results">
              <div class="atlas-quick-chips" role="group" aria-label="快捷筛选">
        <button type="button" class="chip" data-quick-filter="all" aria-pressed="true">全部档案</button>
        <a class="chip" href="#places">${icon("compass", {size: 15})} 地方风土介绍</a>
        <a class="chip season-entry" href="#festivals">${icon("calendar", {size: 16})} 节令食历</a>
        <a class="chip" href="#topics">节日专题与饮食习俗</a>
        <button type="button" class="chip" data-quick-filter="国家级" aria-pressed="false">国家级非遗</button>
        <button type="button" class="chip" data-quick-filter="省级" aria-pressed="false">省级非遗</button>
        <button type="button" class="chip" data-quick-filter="playable" aria-pressed="false">可进厨房</button>
      </div>

        <div class="museum-result-bar">
          <p class="results" role="status"></p>
          <div class="view-switcher" role="group" aria-label="卡片视图切换">
        <button type="button" data-atlas-view="grid" aria-pressed="${viewMode === "grid"}">${icon("grid", { size: 15 })}<span>网格</span></button>
        <button type="button" data-atlas-view="list" aria-pressed="${viewMode === "list"}">${icon("list", { size: 15 })}<span>列表</span></button>
      </div>
        </div>
            <div class="active-relation"${relation ? "" : " hidden"}>
      <button class="chip" type="button">${relation ? esc(relationNames[relation] + " · " + (relation === "area" && params.get("areaName") || params.get(relation))) : ""} ×</button>
    </div><div class="grid${viewMode === "list" ? " is-list-view" : ""}" id="atlas-list"></div><button class="button more-items" id="more-atlas" type="button" hidden>显示更多</button>
      </div>
    </div>
  </section>`;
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
  function motionOnResults() {
    // Avoid animating a large grid as one layer or animating every result.
    [...listEl.children].slice(0, 3).forEach((item, i) =>
      animateFeedback(item, { duration: 150 + 14 * i, distance: 4, opacity: .86 }));
  }
  function apply(updateUrl = false) {
    const q = search.value.trim().toLocaleLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    const results = dishes.filter(dish => {
      const words = [dish.name, dish.city, dish.province, dish.category, dish.flavor, dish.title,
        dish.registry?.title, dish.registry?.applicant, dish.registry?.code, dish.archive?.distribution, ...(dish.searchTerms ?? []),
        ...dish.techniques, ...dish.ingredients].join(" ").toLocaleLowerCase();
      const connections = { city: [dish.city], ingredient: dish.ingredients, technique: dish.techniques };
      return (!province.value || dish.province === province.value) &&
        (!category.value || dish.category === category.value) &&
        (!level.value || catalogLevel(dish) === level.value) &&
        (!playableOnly || byDish.has(dish.id)) &&
        (!relation || (relation === "area" ? areaCodes(dish) : connections[relation]).includes(params.get(relation))) &&
        tokens.every(token => words.includes(token));
    });
    syncQuickChips();
    const selectedFilters = [province, category, level].filter(field => field.value).length;
    form.querySelector(".museum-filter-count").textContent = selectedFilters ? `已选 ${selectedFilters} 项` : "";
    main.querySelector(".results").textContent = `找到 ${results.length} 条档案`;
    listEl.innerHTML = results.length ? results.slice(0, shown).map(item => card(item)).join("") :
      `<p class="muted">试试其他关键词或清除筛选。${q ? `<br><a class="text-link" href="#topics?${esc(new URLSearchParams({q}))}">去节日专题查找「${esc(q)}」</a>` : ""}</p>`;
    more.hidden = results.length <= shown;
    if (updateUrl) {
      motionOnResults();
      const query = new URLSearchParams();
      for (const field of [search, province, category, level]) if (field.value) query.set(field.name, field.value);
      if (relation) query.set(relation, params.get(relation));
      if (relation === "area" && params.get("areaName")) query.set("areaName", params.get("areaName"));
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
      if (viewMode === btn.dataset.atlasView) return;
      viewMode = btn.dataset.atlasView;
      store("xunwei-atlas-view", viewMode);
      listEl.classList.toggle("is-list-view", viewMode === "list");
      for (const b of viewBtns) b.setAttribute("aria-pressed", String(b === btn));
      motionOnResults();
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

function detail(item, seasonYear) {
  rememberArchive(item,user);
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
    <div class="detail museum-dish-header">
      <header class="museum-dish-meta">
        <span class="dragon-corner" data-dragon="welcome" aria-hidden="true"></span>
        <p class="museum-brow">馆藏风味 / ${placeInlineLinks(item.province, item.city)}</p>
        <div class="page-head"><h1>${esc(item.name)}</h1><span class="heritage-level">${esc(levelLabel(item))}</span>${pendingBadge(item)}</div>
      </header>
      <figure class="dish-figure">${dishMedia(item)}
        ${artworkCaption ? `<figcaption>${esc(artworkCaption)}</figcaption>` : ""}
      </figure>
      <section class="museum-dish-note" aria-label="档案概要">
        <span class="tag">${esc(item.category)}</span>
        <p class="dish-lead">${esc(item.archive?.overview || item.introduction || story?.flavor || description(item))}</p>
        ${festivalDetails(item, seasonYear)}
        ${relatedCustoms(item, catalog.customs ?? [], seasonYear)}
        <div class="actions">
          <a class="button" href="${placeHref(item.province, item.city)}">${icon("compass", { size: 15 })} ${esc(item.city || item.province)}地方介绍</a>
          <a class="button" href="#map/${esc(item.id)}">查看地域</a>
          ${item.id.startsWith("archive-") ? "" : `<a class="button" href="#cards?tab=collection&amp;dish=${esc(item.id)}">查看卡牌</a>`}
          <button class="button primary tb-btn-orange" type="button" data-jump-shop-recs>${icon("shoppingBag", { size: 15 })} 好物购买推荐</button>
          <a class="button tinted" href="#contribute?dish=${encodeURIComponent(item.id)}">编辑档案</a>
          <button class="button" type="button" data-share-archive="${esc(item.id)}">${icon("share", { size: 16 })} 分享档案</button>
          ${reviewShortcut(catalog.ratings.dish[item.id])}
        </div>
        <div class="dish-rally" data-support-detail="${esc(item.id)}"></div>
      </section>
    </div>
    ${projectLinks(item, byId)}
    <section class="panel detail-note dish-place-section" id="dish-place-card" aria-label="产地风土介绍">
      <div data-dish-place-card></div>
    </section>
    <section class="panel detail-note tb-dish-rec-section" id="dish-shop-recs" aria-labelledby="dish-shop-rec-title">
      <div class="tb-dish-rec-head">
        <h2 id="dish-shop-rec-title">${icon("shoppingBag", { size: 18 })} 非遗好物 · 购买推荐</h2>
        <a class="text-link" href="#shop">进入好物市集 ${icon("chevronRight", { size: 14 })}</a>
      </div>
      <div data-dish-shop-recs></div>
    </section>
    ${archiveSections(item, story, levelLabel(item), [...recipes.values()])}
    <details class="panel submission-section archive-history" data-archive-history>
      <summary>修订记录</summary><div data-history-results aria-live="polite">正在加载…</div>
    </details>
    <section class="panel detail-note" aria-labelledby="graph-title">
      <h2 id="graph-title">关系图谱</h2><p class="small muted">选择地域可进入地方风土介绍，选择类别、食材或技法查看同类档案。</p>
      <div class="graph"><div class="graph-col">
        <div><h3>地域 · 地方介绍</h3><div class="chips"><a class="chip" href="${placeHref(item.province)}">${icon("mapPin", { size: 13 })} ${esc(item.province)}风土</a>${item.city && item.city !== item.province ? `<a class="chip" href="${placeHref(item.province, item.city)}">${icon("compass", { size: 13 })} ${esc(item.city)}介绍</a>` : ""}</div></div>
        <div><h3>类别</h3><div class="chips">${node("category", item.category)}</div></div>
      </div><div class="graph-core">${esc(item.name)}</div><div class="graph-col">
        <div><h3>用料线索</h3><div class="chips">${chips("ingredient", item.ingredients)}</div></div>
        <div><h3>工序线索</h3><div class="chips">${chips("technique", item.techniques)}</div></div>
      </div></div>
    </section>
    ${reviewPanel("图谱评分与评论", catalog.ratings.dish[item.id])}
  </div>`;
  main.querySelector("[data-jump-shop-recs]")?.addEventListener("click", () => {
    main.querySelector("#dish-shop-recs")?.scrollIntoView({ behavior: reducedMotion.matches ? "instant" : "smooth", block: "start" });
  });
  mountDishPlaceCard(main.querySelector("[data-dish-place-card]"), item);
  mountDishShopRecommendations(main.querySelector("[data-dish-shop-recs]"), item, user, byId);
  main.querySelector(".archive-jumps").addEventListener("click", event => {
    const jump = event.target.closest("[data-archive-jump]");
    if (!jump) return;
    const section = document.getElementById(jump.dataset.archiveJump);
    section.querySelector("h2").focus({ preventScroll: true });
    section.scrollIntoView({ behavior: reducedMotion.matches ? "instant" : "smooth", block: "start" });
  });
  mountReviews(main.querySelector(".review-panel"), "dish", item.id, user, summary => { catalog.ratings.dish[item.id] = summary; });
  mountArchiveHistory(main.querySelector("[data-archive-history]"), item.id);
  const articleHost = main.querySelector("[data-rich-article]");
  async function loadArticle() {
    articleHost.setAttribute("aria-busy", "true");
    try {
      const article = item.archive.richContent ? item.archive : await api(`/api/archive-article/${encodeURIComponent(item.id)}`);
      if (articleHost.isConnected) enhanceRichArticle(articleHost, article.richContent, { showToc: Boolean(article.richToc) });
    } catch {
      articleHost.innerHTML = '<p>图文详述暂时无法加载。<button class="text-link" type="button">重试</button></p>';
      articleHost.querySelector("button").addEventListener("click", loadArticle, { once: true });
    } finally {
      articleHost.removeAttribute("aria-busy");
    }
  }
  if (articleHost) loadArticle();
  const playerSlot = main.querySelector("[data-danmaku-player-slot]");
  let unmountPlayer;
  if (playerSlot && item.archive?.videoUrl) {
    unmountPlayer = mountDanmakuPlayer(playerSlot, {
      poolId: item.id,
      videoUrl: item.archive.videoUrl,
      title: item.archive.videoTitle || item.name,
      user,
    });
  }
  dispose = () => { unmountPlayer?.(); };
}

function mapDescription(item) {
  return `<article class="map-intro">
    <a class="map-archive-link" href="#dish/${esc(item.id)}">
      ${dishIllustration(item)}
      <span><strong>${esc(item.name)}</strong>查看完整档案 ${icon("chevronRight", { size: 14 })}</span>
    </a>
    <div class="map-intro-copy">
      <span class="heritage-level">${esc(levelLabel(item))}</span>${pendingBadge(item)}
      <p>${esc(description(item))}</p>
      ${archiveFacts(item)}
      ${item.registry ? `<p class="muted small">${esc([item.registry.batch, item.registry.applicant].filter(Boolean).join(" · "))}</p>` : ""}
      <div class="actions">
        <a class="button" href="${placeHref(item.province, item.city)}">${icon("compass", { size: 15 })} ${esc(item.city || item.province)}地方介绍</a>
        ${supportButton(item)}
        <button class="button" type="button" data-share-archive="${esc(item.id)}" aria-label="分享${esc(item.name)}档案">${icon("share", { size: 16 })} 分享档案</button>
        ${recipeLinks(item)}
      </div>
    </div>
  </article>`;
}

// Archive text, publication status and source links follow the same public snapshot
// as the atlas. The three lightweight images are single-cell crops of dishes.webp.
function homeStudies() {
  // Editorial explanations mirror the source archives/workshop stages. Don't
  // mistake the simulator timings or quantities for a real recipe.
  const stories = [
    ["longjing", "龙井", "一片鲜叶，如何变得扁平？", [
      ["摊放", "鲜叶先摊开，让水分慢慢散去。此时叶片还没有龙井茶平直的模样。"],
      ["杀青", "鲜叶入热锅，借锅温和手法一起处理；这是炒制绿茶的关键环节。"],
      ["炒制", "在锅里反复整理、压扁，再干燥收尾，才渐渐形成龙井标志性的扁平外形。"],
    ]],
    ["mapo", "豆腐", "一锅麻辣，如何裹住豆腐？", [
      ["煸炒", "豆瓣酱先在锅中煸炒，炒出香味和红色的底汁。"],
      ["烧制", "豆腐入汁烧制。软嫩的豆腐与红亮酱汁，是这道川菜的鲜明对照。"],
      ["勾芡", "水淀粉让汤汁变稠，酱汁便能裹住豆腐；花椒末带来麻香。"],
    ]],
    ["duck", "烤鸭", "一只烤鸭，如何上桌？", [
      ["挂炉", "鸭坯整理、处理表皮后挂入烤炉。悬挂着烤，是挂炉技艺的特点。"],
      ["烤制", "鸭坯在炉中受热上色。鸭坯处理和炉火配合，共同影响烤成后的质地。"],
      ["片鸭", "烤成后再片制、装盘，常配面饼、葱丝一同上桌。"],
    ]],
  ].map(([id, short, title, steps]) => ({ item: byId.get(id), id, short, title, steps })).filter(r => r.item);
  if (!stories.length) return "";
  const n2 = n => String(n).padStart(2,"0");
  return `<section class="edition-studies craft-studio" aria-labelledby="study-title" data-studies>
    <header class="edition-chapter-intro" data-home-reveal>
      <p class="edition-overline"><i aria-hidden="true"></i>风味手记 / FIELD NOTES</p>
      <h2 id="study-title">手艺，藏在这一步。</h2>
      <p>先选一道风味，再点开它的三道工序。</p>
    </header>
    <div class="craft-picker-dock" data-picker-top>
      <div class="craft-picker" data-chapters role="group" aria-label="选择风味手记" hidden>
        ${stories.map(({id, short, item}, i) => `<button type="button" data-chapter="${i}" aria-controls="craft-note-${id}"
          aria-label="选择${esc(item.name)}" aria-pressed="${i===0}"><small>${n2(i+1)}</small>${short}</button>`).join("")}
      </div>
    </div>
    <div class="edition-studies-body">
      <div class="edition-stage">
        <div data-picker-desktop></div>
        <div class="edition-stage-top" aria-hidden="true"><span>寻味手记</span><span data-stage-number></span></div>
        <div class="edition-stage-image" data-stage-image aria-hidden="true"></div>
        <div class="edition-stage-bottom" aria-hidden="true"><b data-stage-name></b><span data-stage-region></span></div>
      </div>
      <div class="edition-notes">
        ${stories.map(({item,id,title,steps}, i) => `<article id="craft-note-${id}" class="edition-note" data-note data-number="${n2(i+1)} / ${n2(stories.length)}"
            data-archive-name="${esc(item.name)}" data-region="${esc(item.province)} · ${esc(item.city)}"
            aria-labelledby="craft-title-${id}">
          <figure class="craft-photo" data-swipe>
            <img class="edition-note-photo" src="/assets/home-study-${id}.webp" loading="lazy" decoding="async"
              width="512" height="512" alt="${esc(item.name)}风味示意图">
            <figcaption aria-hidden="true"><span>${n2(i+1)} / ${n2(stories.length)}</span><span>←　左右滑图换菜　→</span></figcaption>
          </figure>
          <div class="edition-note-copy">
            <p class="edition-note-kicker"><span>${n2(i+1)}</span>${esc(item.province)} · ${esc(item.city)}</p>
            <h3 id="craft-title-${id}">${esc(title)}</h3>
            <p><strong>${esc(item.name)}。</strong>${esc(item.summary || "")}</p>
            <div class="craft-process" data-process>
              <p class="craft-process-title">拆解工序 <span>选择一步查看</span></p>
              <div class="craft-steps" data-steps role="group" aria-label="${esc(item.name)}的工序" hidden>
                ${steps.map(([name],n)=>`<button type="button" data-step="${n}" aria-controls="craft-step-${id}-${n}" aria-pressed="${n===0}">${name}</button>`).join("")}
              </div>
              ${steps.map(([name,text],n)=>`<div class="craft-step-card" id="craft-step-${id}-${n}" data-step-card>
                <p><span>${n2(n+1)} / ${n2(steps.length)}</span>　${name}</p><p>${text}</p></div>`).join("")}
            </div>
            <a class="edition-more" href="#dish/${esc(id)}">阅读${esc(item.name)}档案 ${icon("chevronRight",{size:14})}</a>
          </div>
        </article>`).join("")}
      </div>
    </div>
    <p class="craft-sr-only" data-study-announcement role="status" aria-live="polite" aria-atomic="true"></p>
  </section>`;
}

function homePlay() {
  return `<section class="edition-play" aria-labelledby="edition-play-title">
    <header class="edition-chapter-intro" data-home-reveal>
      <p class="edition-overline"><i aria-hidden="true"></i>趣味非遗 / PLAYBOOK</p>
      <h2 id="edition-play-title">把风味，玩一遍。</h2>
      <p>从认识一道菜，到亲手试一回。选一种玩法入场。</p>
    </header>
    <div class="edition-games">
      <article class="edition-game edition-game-kitchen">
        <div class="edition-game-copy"><p class="edition-game-no">01 / 工坊</p>
          <h3>今天，你掌勺。</h3>
          <p>跟提示练一道菜，或开店看客单、备料、出餐。</p>
          <a href="#kitchen" class="edition-pill">进入烹饪工坊</a></div>
        <img class="edition-kitchen-image" loading="lazy" decoding="async" src="/assets/kitchen-counter-room.webp"
          width="1200" height="800" alt="开店营业玩法中的店铺场景"></article>
      <article class="edition-game edition-game-guess">
        <div class="edition-game-copy"><p class="edition-game-no">02 / 猜菜</p>
          <h3>只看线索，认得哪一味？</h3><p>从产地和工序推断菜名。登录参加每日挑战，答对赚积分。</p>
          <a class="edition-more" href="#guess">猜一道菜 ${icon("chevronRight",{size:14})}</a></div>
        <span class="edition-guess-mark" aria-hidden="true">?</span></article>
      <article class="edition-game edition-game-cards">
        <div class="edition-game-copy"><p class="edition-game-no">03 / 卡牌</p>
          <h3>把地方风味，收进卡册。</h3><p>收集各地的风味卡牌，挑选手中的牌组参加对战。</p>
          <a class="edition-more" href="#cards">打开风味卡册 ${icon("chevronRight",{size:14})}</a></div>
        <span class="edition-card-stack" aria-hidden="true"><i></i><i></i><i>味</i></span></article>
    </div>
    <aside class="edition-guide" aria-labelledby="edition-guide-title">
      <div><p class="edition-game-no">随行向导 / 笼笼</p>
        <h3 id="edition-guide-title">下一站，吃哪一味？</h3>
        <p>问一道菜的手艺，或请笼笼按天规划寻味路线，沿回答里的档案继续探索。有可核对的网页来源时，还能查看路线上的代表性店铺。</p></div>
      <button class="edition-pill" type="button" data-open-heritage-chat aria-haspopup="dialog">问问笼笼</button>
      <img class="edition-guide-portrait" src="/assets/mascot-life-fairy.png" width="420" height="420"
        loading="lazy" decoding="async" alt="">
    </aside></section>`;
}

function homeExplore() {
  const locations = ["luosifen", "longjing", "mapo"].map(id => byId.get(id)).filter(Boolean);
  return `<section class="edition-explore" aria-labelledby="edition-explore-title">
    <header class="edition-chapter-intro" data-home-reveal>
      <p class="edition-overline"><i aria-hidden="true"></i>地图与档案</p>
      <h2 id="edition-explore-title">先找一个地方，再读一门手艺。</h2>
      <p>地图回答「在哪里」，档案回答「怎么做、从哪里查证」。</p>
    </header>
    <div class="edition-explore-grid">
      <article class="edition-index-card">
        <p class="edition-overline"><i aria-hidden="true"></i>01  美食地图</p>
        <h3>跟着地点找风味。</h3>
        <p>按省份、级别、菜名或食材筛选。点进一个地点，看当地收录了哪些项目。</p>
        ${locations.length ? `<ul class="edition-locations" aria-label="试着定位一个档案">
          ${locations.map(item => `<li><a href="#map/${esc(item.id)}">
            ${icon("mapPin",{size:17})}<span>${esc(item.city)}<small>${esc(item.name)}</small></span>
            ${icon("arrowUpRight",{size:15})}</a></li>`).join("")}
        </ul>` : ""}
        <a class="edition-more" href="#map">打开全国地图 ${icon("chevronRight",{size:15})}</a>
      </article>
      <article class="edition-record-card">
        <p class="edition-overline"><i aria-hidden="true"></i>02  美食图谱</p>
        <h3>一份档案，不只是一张图。</h3>
        <dl class="edition-record-lines">
          <div><dt>看级别</dt><dd>区分国家级、省级、市级、县级及待核实信息。</dd></div>
          <div><dt>找关联</dt><dd>从同一种食材或技法，找到不同地方的做法。</dd></div>
          <div><dt>查原文</dt><dd>沿「相关资料」查看名录公告、项目说明及出处。</dd></div>
        </dl>
        <a class="edition-more" href="#atlas">进入美食图谱 ${icon("chevronRight",{size:15})}</a>
        <a class="edition-more" href="#topics">节日专题 ${icon("calendar",{size:15})}</a>
        <a class="edition-more" href="#coverage">查看收录范围 ${icon("chevronRight",{size:15})}</a>
      </article>
    </div></section>`;
}

function mistCover() {
  const tea = byId.get("longjing");
  return `<section class="mist-cover" aria-labelledby="showcase-title">
    <div class="mist-cover-inner">
      <div class="mist-copy">
        <a href="#map/longjing" class="mist-kicker ref-origin">${icon("mapPin",{size:15})} 浙江 · 杭州</a>
        <h1 id="showcase-title">一味见山河</h1>
        <p class="mist-subtitle">从一锅炒青，认识一方饮食手艺。</p>
        <div class="mist-actions">
          <a class="mist-button" href="#map">探索美食地图</a>
          <a class="mist-link" href="#atlas">浏览全部档案</a>
        </div>
      </div>
      <figure class="mist-art">
        <img src="/assets/heritage-mist-teamaker.webp" width="960" height="640" alt="水墨插画：茶师坐在铁锅旁，手炒龙井茶" fetchpriority="high" decoding="async">
        ${tea ? '<figcaption><a href="#dish/longjing">浙江杭州 · 西湖龙井炒制</a></figcaption>' : ''}
      </figure>
    </div>
    <form class="mist-search" data-mist-search role="search">
      <label for="mist-query">${icon("search", { size: 19 })}<span class="mist-sr">搜索美食档案</span></label>
      <input type="search" id="mist-query" name="q" maxlength="80" placeholder="搜菜名、地方或手艺">
      <button type="submit">查档案</button>
    </form>
  </section>`;
}

function mistExhibit() {
  const selected = [
    ["luosifen", "广西 · 柳州", "酸笋与螺汤", "home-detail-luosifen.webp"],
    ["longjing", "浙江 · 杭州", "手炒一锅春茶", "home-study-longjing.webp"],
    ["duck", "北京 · 西城", "从挂炉到片鸭", "home-study-duck.webp"],
  ].filter(([id]) => byId.has(id));
  return `<div class="mist-floor">
    <section class="mist-exhibit" aria-labelledby="mist-exhibit-title">
      <div class="mist-section-head">
        <div><h2 id="mist-exhibit-title">风味展柜</h2></div>
      </div>
      <ul class="mist-shelf" id="mist-shelf" aria-label="精选风味">
        ${selected.map(([id, place, subtitle, file]) => {
          const item = byId.get(id);
          return `<li class="mist-exhibit-object"><a class="mist-object" href="#dish/${id}">
            <img src="/assets/${file}" width="540" height="420" alt="" loading="lazy" decoding="async">
            <div class="mist-plate"><p class="mist-kicker">${place}</p><h3>${esc(item.name)}</h3><p>${subtitle}</p></div>
          </a></li>`;
        }).join("")}
      </ul>
      <div class="mist-shelf-controls">
        <button class="mist-prev" type="button" aria-controls="mist-shelf" aria-label="上一份档案">${icon("chevronLeft",{size:17})}</button>
        <a class="mist-button" data-spotlight-link href="#atlas">查看展品</a>
        <button class="mist-next" type="button" aria-controls="mist-shelf" aria-label="下一份档案">${icon("chevronRight",{size:17})}</button>
      </div>
      <a class="hall-all-link" href="#atlas">查看全部档案</a>
    </section>
    <nav class="hall-home-actions" aria-label="常用功能">
      <a href="#map">${icon("mapPin",{size:21})}<span>地域寻味</span></a>
      <a href="#atlas">${icon("book",{size:21})}<span>查非遗档案</span></a>
      <a href="#kitchen">${icon("flame",{size:21})}<span>动手学做菜</span></a>
      <a href="#guess">${icon("search",{size:21})}<span>猜一道菜</span></a>
    </nav>
  </div>`;
}

function mountMistFloor(root) {
  const abort = new AbortController(), {signal} = abort;
  const search = root.querySelector("[data-mist-search]");
  search.addEventListener("submit", event => {
    event.preventDefault();
    const q = search.elements.q.value.trim();
    location.hash = q ? "#atlas?" + new URLSearchParams({q}) : "#atlas";
  }, {signal});
  const shelf = root.querySelector(".mist-shelf");
  const cards = Array.from(shelf.children);
  const link = root.querySelector("[data-spotlight-link]");
  const compact = matchMedia("(max-width:760px)");
  let chosen = cards.length > 1 ? 1 : 0, frame = 0;
  const center = card => card.offsetLeft + (card.offsetWidth - shelf.clientWidth) / 2;
  function select(i, behavior) {
    const current = cards[i];
    if (!current) return;
    chosen = i;
    cards.forEach((card, index) => card.toggleAttribute("data-featured", index === chosen));
    link.href = current.querySelector("a").href;
    if (behavior) shelf.scrollTo({left:center(current), behavior});
  }
  function sync() {
    frame = 0;
    if (!compact.matches || !cards.length) return;
    const i = cards.reduce((best, card, index) => Math.abs(center(card) - shelf.scrollLeft) <
      Math.abs(center(cards[best]) - shelf.scrollLeft) ? index : best, 0);
    select(i);
  }
  const quiet = () => reducedMotion.matches || document.documentElement.dataset.backgroundMotion === "off";
  const move = delta => { if (cards.length > 1) select((chosen + delta + cards.length) % cards.length, quiet() ? "instant" : "smooth"); };
  const arrange = () => select(chosen, compact.matches ? "instant" : undefined);
  shelf.addEventListener("scroll", () => { if (!frame) frame = requestAnimationFrame(sync); }, {signal,passive:true});
  compact.addEventListener("change", arrange, {signal});
  root.querySelector(".mist-prev").addEventListener("click", () => move(-1), {signal});
  root.querySelector(".mist-next").addEventListener("click", () => move(1), {signal});
  arrange();
  return () => { abort.abort(); cancelAnimationFrame(frame); };
}

function landing() {
  const dish = byId.get("luosifen");
  const provinces = new Set(catalog.dishes.map(item => item.province)).size;
  return `<div class="xw-edition" id="landing-region">
    ${mistCover()}
    ${mistExhibit()}
    ${dish ? `<section class="edition-story" aria-labelledby="edition-feature-title">
      <div class="edition-story-copy" data-home-reveal>
        <p class="edition-overline"><i aria-hidden="true"></i>风味特写 · ${esc(dish.province)} / ${esc(dish.city)}</p>
        <h2 id="edition-feature-title">${esc(dish.name)}</h2>
        <p class="edition-deck">一碗汤粉里，藏着一座城的酸、辣、鲜。</p>
        <div class="edition-actions"><a class="edition-pill" href="#dish/${esc(dish.id)}">阅读档案</a>
          <a class="edition-more" href="#map/${esc(dish.id)}">在地图中看 ${icon("chevronRight", {size: 14})}</a></div>
      </div>
      <figure class="edition-story-photo"><img src="/assets/home-detail-luosifen.webp" width="720" height="480"
        loading="lazy" decoding="async" alt="柳州螺蛳粉示意图，筷子挑起汤粉中的米粉">
        <figcaption><span>风味手记</span>柳州 · 米粉制作技艺</figcaption></figure>
    </section>` : ""}
    ${homeStudies()}
    ${homeDetailsMarkup(byId)}
    ${homeExplore()}
    ${homePlay()}
    <div class="edition-directory">
      <p><strong>${catalog.dishes.length} 项</strong>风味档案 <a href="#coverage">查看收录范围（${provinces} 个省级地区）${icon("chevronRight", {size: 13})}</a></p>
      <nav aria-label="更多体验"><a href="#fun">趣味非遗 ${icon("arrowUpRight", {size: 14})}</a><a href="#kitchen">烹饪工坊 ${icon("arrowUpRight", {size: 14})}</a></nav>
    </div>
  </div>`;
}

// Normal page scroll drives this exhibit, not the other way around. The active
// chapter switches at one reading line; there is no scroll handler, focus move,
// auto-advance, or network request per frame.
function mountStudyGallery(root) {
  const gallery = root.querySelector("[data-studies]");
  if (!gallery) return () => {};
  const all = (selector, el=gallery) => [...el.querySelectorAll(selector)];
  const one = selector => gallery.querySelector(selector);
  const notes = all("[data-note]"), tabs = all("[data-chapter]"), picker = one("[data-chapters]");
  const visual = one("[data-stage-image]"), announcement = one("[data-study-announcement]");
  const slotTop = one("[data-picker-top]"), slotDesktop = one("[data-picker-desktop]");
  const desktop = matchMedia("(min-width: 821px) and (min-height: 520px)");
  const abort = new AbortController(), { signal } = abort;
  let active = 0, mode = "", observer, frame = 0, pictureMotion, gesture;
  const quiet = () => reducedMotion.matches || document.documentElement.dataset.backgroundMotion === "off";
  function paint(i, force = false) {
    if (!force && active === i) return;
    active = i;
    const note = notes[i], { number, archiveName, region } = note.dataset;
    tabs.forEach((b,j) => b.setAttribute("aria-pressed", String(i === j)));
    notes.forEach((row,j) => row.hidden = mode === "single" && i !== j);
    one("[data-stage-number]").textContent = number;
    one("[data-stage-name]").textContent = archiveName;
    one("[data-stage-region]").textContent = region;
    if (mode === "scroll") {
      const photo = note.querySelector("img").cloneNode();
      photo.alt = ""; photo.removeAttribute("class");
      pictureMotion?.cancel(); visual.replaceChildren(photo);
      if (!quiet() && photo.animate) pictureMotion = photo.animate([{opacity:.78},{opacity:1}],{duration:160,easing:"ease-out"});
    }
  }
  function select(i, explicit = true) {
    if (i < 0 || i >= notes.length) return;
    // If focus was in the previously visible story, don't hide its focused element.
    if (mode === "single" && notes[active].contains(document.activeElement)) tabs[i].focus({preventScroll:true});
    paint(i);
    if (mode !== "single") notes[i].scrollIntoView({block:"center",behavior:"instant"});
    if (explicit) announcement.textContent = `当前手记：${notes[i].dataset.archiveName}。`;
  }
  function chooseFromScroll() {
    const line = innerHeight * .51;
    const i = notes.findIndex(n => n.getBoundingClientRect().bottom > line);
    paint(i < 0 ? notes.length-1 : i);
  }
  function setStep(host, i, announce) {
    const controls = all("[data-step]",host), cards = all("[data-step-card]",host);
    controls.forEach((b,j) => b.setAttribute("aria-pressed", String(i === j)));
    cards.forEach((card,j) => card.hidden = i !== j);
    if (announce) announcement.textContent = cards[i].textContent.trim().replace(/\s+/g," ");
  }
  all("[data-process]").forEach(host => { host.querySelector("[data-steps]").hidden = false; setStep(host,0,false); });
  picker.hidden = false;
  gallery.addEventListener("click", event => {
    const tab = event.target.closest("[data-chapter]"), step = event.target.closest("[data-step]");
    if (tab) select(Number(tab.dataset.chapter));
    if (step) setStep(step.closest("[data-process]"), Number(step.dataset.step), true);
  },{signal});
  gallery.addEventListener("keydown", event => {
    const btn = event.target.closest("[data-chapter],[data-step]");
    if (!btn || !["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) return;
    const buttons = all("button", btn.parentElement), n = buttons.indexOf(btn);
    const k = event.key==="Home" ? 0 : event.key==="End" ? buttons.length-1 :
      (n + (event.key==="ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    event.preventDefault(); buttons[k].focus({preventScroll:true}); buttons[k].click();
  },{signal});
  // Listen only on the picture, never on the document or controls. No move
  // handler or preventDefault: ordinary vertical scroll/pinch stays native.
  gallery.addEventListener("pointerdown", e => {
    if (mode !== "single" || !e.isPrimary || e.button !== 0 || !e.target.closest("[data-swipe]")) { gesture = null; return; }
    gesture = {id:e.pointerId,x:e.clientX,y:e.clientY};
  },{signal,passive:true});
  gallery.addEventListener("pointercancel", () => { gesture = null; },{signal,passive:true});
  gallery.addEventListener("pointerup", e => {
    const g = gesture; gesture = null;
    if (!g || g.id !== e.pointerId || mode !== "single") return;
    const dx = e.clientX-g.x, dy = e.clientY-g.y;
    if (Math.abs(dx)>42 && Math.abs(dx)>Math.abs(dy)*1.45)
      select((active + (dx < 0 ? 1 : -1) + notes.length) % notes.length);
  },{signal,passive:true});
  function prepare() {
    frame = 0; observer?.disconnect(); pictureMotion?.cancel(); gesture = null;
    // Reduced motion turns off animation/pinning, not the mobile controls.
    mode = !desktop.matches ? "single" : !quiet() && "IntersectionObserver" in window ? "scroll" : "static";
    gallery.dataset.studioMode = mode;
    gallery.toggleAttribute("data-guided", mode === "scroll");
    const dock = mode === "scroll" ? slotDesktop : slotTop;
    if (picker.parentElement !== dock) dock.append(picker);
    visual.replaceChildren(); paint(active,true);
    if (mode !== "scroll") return;
    const h = innerHeight, line = Math.round(h*.51);
    observer = new IntersectionObserver(chooseFromScroll,{rootMargin:`-${line-1}px 0px -${Math.max(0,h-line-2)}px 0px`});
    notes.forEach(n => observer.observe(n)); chooseFromScroll();
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(prepare); };
  const preference = new MutationObserver(schedule);
  preference.observe(document.documentElement,{attributes:true,attributeFilter:["data-background-motion"]});
  desktop.addEventListener("change",schedule,{signal}); reducedMotion.addEventListener("change",schedule,{signal});
  let width = innerWidth, height = innerHeight;
  window.addEventListener("resize",() => {
    if (innerWidth === width && Math.abs(innerHeight-height)<80) return;
    width = innerWidth; height = innerHeight; schedule();
  },{signal});
  prepare();
  return () => { cancelAnimationFrame(frame); abort.abort(); observer?.disconnect(); preference.disconnect(); pictureMotion?.cancel(); };
}

// Reveal only the compact copy/panels as they enter view. No frame-by-frame
// scrolling, transformed full-bleed image or invisible content on first paint.
function mountHomeMotion(root) {
  const unmountGallery = mountStudyGallery(root);
  if (!("IntersectionObserver" in window) || !Element.prototype.animate) return unmountGallery;
  const active = new Map();
  const stop = () => { for (const animation of active.values()) animation.cancel(); active.clear(); };
  const abort = new AbortController();
  const observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      if (reducedMotion.matches || document.documentElement.dataset.backgroundMotion === "off" ||
          target.contains(document.activeElement)) continue;
      const animation = target.animate([{ opacity: .78, transform: "translateY(7px)" }, { opacity: 1, transform: "none" }],
        { duration: 210, easing: "cubic-bezier(.2,.75,.3,1)" });
      active.set(target, animation);
      animation.onfinish = animation.oncancel = () => active.delete(target);
    }
  }, { threshold: .12 });
  root.querySelectorAll("[data-home-reveal]").forEach(el => observer.observe(el));
  root.addEventListener("focusin", event => {
    for (const [target, movement] of active) if (target.contains(event.target)) movement.cancel();
  }, { signal: abort.signal });
  reducedMotion.addEventListener("change", stop, { signal: abort.signal });
  return () => { unmountGallery(); observer.disconnect(); abort.abort(); stop(); };
}

function home() {
  main.innerHTML = expoHome(byId);
  const stopCabinet = mountExpoHome(main, byId);
  const stopHomeGuess = mountGuess(main.querySelector("[data-home-guess]"), user, byId, {compact:true});
  mountHomeShopRecommendations(main.querySelector("[data-home-shop-recs]"), user, byId);
  dispose = () => { stopHomeGuess(); stopCabinet(); };
}

function map(id, area) {
  main.innerHTML = `<section class="wrap map-page" id="map-explore" aria-labelledby="map-title" tabindex="-1">
    <div class="map-heading museum-mast">
      <span class="dragon-banner" data-dragon="compass" aria-hidden="true"></span>
      <div><p class="museum-brow">寻味展馆 / 寻访</p><h1 id="map-title">中国非遗美食地图</h1>
    <p class="subtitle">点选市域筛选档案，点开地点标记查看当地美食与风土介绍。</p></div>
      <div class="actions"><a class="text-link" href="#places">${icon("compass", { size: 14 })} 地方风土介绍 ${icon("chevronRight", { size: 14 })}</a>
      <a class="text-link" href="#coverage">查看收录范围 ${icon("chevronRight", { size: 14 })}</a></div></div>
    <div class="map-toolbar" role="search" aria-label="搜索与筛选地点">
      <h2 class="desktop-rail-label">筛选地点</h2>
      <div class="search-field">${icon("search", { size: 16 })}<input class="input" id="map-search" type="search" aria-label="搜索地点或美食" placeholder="搜索地点、项目或食材"></div>
      <select class="input" id="map-province" aria-label="筛选省级地区"><option value="">全国地区</option></select>
      <select class="input" id="map-level" aria-label="筛选非遗级别"><option value="">全部级别</option></select>
      <select class="input" id="map-city" aria-label="筛选地市或省直辖县" disabled><option value="">全部地市</option></select>
      <p id="map-count" class="small muted" role="status"></p>
    </div>
    <div class="museum-map-switch" role="group" aria-label="地图展示方式">
      <button type="button" data-map-mode="canvas" aria-pressed="true" aria-controls="museum-map-canvas">${icon("mapPin",{size:16})} 地图</button>
      <button type="button" data-map-mode="index" aria-pressed="false" aria-controls="museum-map-index">${icon("list",{size:16})} 地点</button>
    </div>
    <div class="atlas-layout">
      <section class="atlas-map" id="museum-map-canvas" aria-label="互动地图">
        <div class="map-navigation">
          <p class="small muted">滚轮或双指缩放，拖动平移</p>
          <div class="zoom-buttons" aria-label="地图缩放">
            <button type="button" class="icon-button" data-zoom="out" aria-label="缩小">${icon("minus", { size: 16 })}</button>
            <span id="map-zoom-value" aria-label="当前缩放">100%</span>
            <button type="button" class="icon-button" data-zoom="in" aria-label="放大">${icon("plus", { size: 16 })}</button>
            <button type="button" class="icon-button" data-zoom="reset" aria-label="返回全图">全图</button>
          </div>
        </div>
        <div id="live-map" role="region" aria-label="阿里云 DataV 中国市级行政区地图">
          <div id="map-canvas" hidden tabindex="0" role="group" aria-label="地图，按加减键缩放，按 Home 回到全图"></div>
          <div id="map-status" class="map-status">
            <span class="map-loading-indicator" aria-hidden="true"></span>
            <p class="small muted" role="status"></p>
            <button type="button" class="button" hidden>重新加载地图</button>
          </div>
        </div>
        <div class="map-bottom">
          <p class="small muted"><span data-map-layer>市级行政区</span> · 阿里云 DataV.GeoAtlas</p>
        </div>
      </section>
      <aside class="atlas-index" id="museum-map-index" aria-label="地点与项目">
        <section id="map-selected" hidden aria-label="所选地点项目"></section>
        <div class="place-index-head"><h2>地点索引</h2><p class="small muted">点位表示申报地或代表性传承地。可按非遗级别筛选。</p></div>
        <div id="map-places"></div>
      </aside>
    </div><dialog class="expo-map-sheet" aria-label="地点与非遗档案"><div class="expo-sheet-grip" aria-hidden="true"></div></dialog></section>`;
  const mapControls = mountMap(main.querySelector("#map-explore"), catalog.dishes, mapDescription, id, area);
  dispose = () => mapControls.destroy();
}

function kitchen(host = main) {
  const entries = Object.entries(catalog.recipes).sort((a, b) => {
    const rank = ([, recipe]) => recipe.station === "prep" ? 3 : recipe.dishId ? 1 : 2;
    return rank(a) - rank(b);
  });
  host.innerHTML = page("烹饪工坊", `${entries.length} 道菜的操作演练，可跟着学，也可自由探索。`,
    `${catalog.recipes.mapo ? `<a class="shop-entry" href="#cook/mapo?mode=business">
        <span><strong>寻味小馆</strong><small>经营五天，升级灶台，招募伙计</small></span>
        <b>开店营业 ${icon("arrowRight")}</b></a>` : ""}
     <div class="kitchen-discovery">
       <label class="kitchen-search">搜索关卡<span class="search-field">${icon("search", { size: 16 })}<input class="input" type="search" placeholder="菜名、项目或地区"></span></label>
       <button class="button" type="button" data-share-play="kitchen">${icon("share", { size: 16 })} 分享烹饪工坊</button>
     </div>
     <p class="small muted" role="status" data-match-count></p><div class="grid" data-recipe-grid></div>`, "museum-kitchen", "wok");
  const grid = host.querySelector("[data-recipe-grid]");
  const search = host.querySelector(".kitchen-search input");
  const count = host.querySelector("[data-match-count]");
  function filter() {
    const term = search.value.trim().toLocaleLowerCase("zh-CN");
    const visible = entries.filter(([id, recipe]) => {
      const item = recipeProject(recipe.dishId ?? id);
      return [recipe.label, item.name, item.city, item.province, item.title]
        .some(value => value?.toLocaleLowerCase("zh-CN").includes(term));
    });
    grid.innerHTML = visible.map(([id, recipe]) => card(recipeProject(recipe.dishId ?? id), id)).join("");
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
  else if (tab === "cards") dispose = mountCards(panel, user, params, byId, customsById);
  else if (tab === "guess") dispose = mountGuess(panel, user, byId);
  else { panel.innerHTML = funOverview(byId); mountProgramList(panel); }
}

function cook(item, recipe, id, openShop) {
  const title = recipe.label ?? item.name;
  const modeBadge = { free: "开放工作台", guided: "步骤引导", business: "五天经营" };
  main.innerHTML = `<div class="wrap page game">
    <a href="#kitchen" class="text-link back">${icon("chevronLeft", { size: 15 })} 返回烹饪工坊</a>
    <header class="cook-overview">
      <div>
        <span class="dragon-corner" data-dragon="${/粉|面|麵/.test(title) ? "noodles" : "steam"}" aria-hidden="true"></span>
        <p class="meta">${placeInlineLinks(item.province, item.city)}</p>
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
        <span>按份取料，调火、换锅、接着加工。装盘后拖给顾客，看看这次的配比和手法。</span>
      </button>
      <button class="button kitchen-mode" type="button" data-mode="guided" aria-pressed="false">
        <div class="kitchen-mode-head">
          <strong style="display:inline-flex;align-items:center;gap:.4rem">${icon("compass", { size: 18 })}跟着学</strong>
          <span class="kitchen-mode-badge">步骤引导</span>
        </div>
        <span>看秤称量、选火候，用手势或按钮练习。每一步都能重练，完成后看评分。</span>
      </button>
      <button class="button kitchen-mode" type="button" data-mode="business" aria-pressed="false">
        <div class="kitchen-mode-head">
          <strong style="display:inline-flex;align-items:center;gap:.4rem">${icon("flame", { size: 18 })}开店营业</strong>
          <span class="kitchen-mode-badge">${modeBadge.business}</span>
        </div>
        <span>取料、烹饪、收尾，提前存菜应对客流。达成每日单数和实收目标，升级小店。</span>
      </button>
    </div>
    <p class="scope-note">开店营业适合竖屏单手玩，自由下厨和跟着学使用横屏工作台。</p>
    <dialog class="cook-player" aria-labelledby="cook-player-title">
      <div class="cook-player-shell">
        <div class="cook-player-surface">
        <header class="cook-player-bar">
          <form method="dialog"><button class="button" type="submit" aria-label="退出厨房">${icon("close", { size: 16 })}退出</button></form>
          <div class="dragon-row cook-title">
            <h2 id="cook-player-title">${esc(title)}</h2>
            <span data-dragon="wok" aria-hidden="true"></span>
          </div>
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
      else if (navigator.maxTouchPoints > 0 && selected !== "business") await orientation?.lock?.("landscape");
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
    if (selected === "business" && openShop) history.replaceState(history.state, "", `#cook/${id}`);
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
    player.classList.toggle("is-shop", mode === "business");
    player.querySelector(".cook-title [data-dragon]").dataset.dragon = mode === "guided" ? "book" : "wok";
    if (!player.open) player.showModal();
    if (mode !== "business") enterFullscreen();
    stage.innerHTML = `<div class="mascot-loading" role="status">
      <span class="mascot-loading-art" aria-hidden="true"></span>
      <span>笼笼正在努力加载厨房…</span>
    </div>`;
    try {
      const mount = mode === "business" ?
        (await import("./business-kitchen.js")).mountBusinessKitchen :
        (await import("./kitchen.js")).mountKitchen;
      if (active && player.open && current === generation) {
        mounted = mode === "business" ?
          mount(stage, id, recipe, { title, user, recipes: catalog.recipes, byId }) :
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
  if (openShop) start("business");
  dispose = () => {
    active = false;
    eventScope.abort();
    if (player.open) player.close();
    leaveFullscreen();
    mounted?.();
  };
}

function coverage(params) {
  const levelOrder = ["国家级", "省级", "市级", "县级", "相关示例"];
  const totals = new Map();
  for (const item of catalog.dishes) {
    const level = catalogLevel(item);
    if (!totals.has(level)) totals.set(level, {count: 0, provinces: new Set()});
    const group = totals.get(level);
    group.count++;
    group.provinces.add(item.province);
  }
  main.innerHTML = page("名录收录范围", "以公开名录的地域子项为单位。一个地点可包含多个项目，同一技艺的不同申报地分别保留。",
    `<section class="panel area-index" aria-label="区划收录情况">正在核对各地收录情况…</section>
    <div class="panel"><h2>按非遗级别查档案</h2><table class="coverage-table">
      <thead><tr><th scope="col">级别</th><th scope="col">收录数</th><th scope="col">已收录省级地区</th></tr></thead>
      <tbody>${levelOrder.filter(name => totals.has(name)).map(name => {
        const group = totals.get(name);
        return `<tr><th scope="row"><a class="text-link" href="#atlas?level=${encodeURIComponent(name)}">${esc(name)}</a></th><td>${group.count}</td><td>${esc([...group.provinces].sort((a,b) => a.localeCompare(b,"zh-CN")).join("、"))}</td></tr>`;
      }).join("")}</tbody></table>
      <p class="subtitle">国家级项目选自五批公开名录。地方档案按省级、市级、县级分批核对，认定出处可在详情页查看。市辖区和县级市的本级名录归入县级筛选。港澳项目归入省级筛选，清单和名录分别标注。</p>
      <p class="source"><a class="text-link" href="https://www.ihchina.cn/project" target="_blank" rel="noopener noreferrer">查看国家级公开名录 ↗</a></p>
    </div>`, "coverage-page", "compass");
  mountCoverage(main.querySelector(".area-index"), catalog.dishes, params);
}

function notFound() {
  main.innerHTML = page("没有找到这个页面", "这条档案或关卡可能已经调整。",
    '<a class="button" href="#home">回到首页</a>');
}

function render(navigating = false) {
  let hash = location.hash.slice(1);
  if (hash === "main") return;
  if (hash === "saved") {
    hash = "account?tab=support";
    history.replaceState(null, "", `#${hash}`);
  }
  const [legacyView, legacyQuery] = hash.split("?", 2);
  const custom = /^(dish|map)\//.test(legacyView) && customsById.get(legacyView.split("/")[1]);
  if (custom) {
    hash = customLink(custom, new URLSearchParams(legacyQuery).get("year")).slice(1);
    history.replaceState(history.state, "", "#" + hash);
  }
  if (legacyView === "cards" && new URLSearchParams(legacyQuery).get("tab") === "trail") {
    hash = "guess";
    history.replaceState(history.state, "", "#guess");
  }
  closeDishImage();
  closeSharePoster();
  dispose?.();
  dispose = undefined;
  const [path, query] = hash.split("?", 2);
  const [view, id, subId] = path.split("/", 3);
  const decodeSeg = seg => {
    if (!seg) return "";
    try { return decodeURIComponent(seg); } catch { return seg; }
  };
  route = view || "home";
  document.body.dataset.museumView = route;
  const activeNav = ["dish", "contribute", "support", "festivals", "festival", "topics"].includes(route) ? "atlas" :
    ["shop", "buy", "checkout"].includes(route) ? "shop" :
    ["cook", "kitchen", "cards", "guess", "fun"].includes(route) ? "fun" :
    ["coverage", "places", "place"].includes(route) ? "map" : ["login", "register", "admin", "settings"].includes(route) ? "account" : route;
  for (const element of document.querySelectorAll("[data-nav]")) {
    const isCurrent = element.dataset.nav === activeNav || (route === "contribute" && element.dataset.nav === "contribute");
    if (isCurrent) element.setAttribute("aria-current", "page");
    else element.removeAttribute("aria-current");
  }
  switch (route) {
    case "home": home(); break;
    case "atlas": atlas(new URLSearchParams(query)); break;
    case "places": dispose = mountPlacesIndex(main, new URLSearchParams(query)); break;
    case "place": {
      const prov = decodeSeg(id);
      const city = decodeSeg(subId);
      if (prov) dispose = mountPlaceDetail(main, prov, city, new URLSearchParams(query), { byId, card });
      else dispose = mountPlacesIndex(main, new URLSearchParams(query));
      break;
    }
    case "shop": dispose = mountShop(main, user, new URLSearchParams(query), { byId, catalog }); break;
    case "buy": if (id) dispose = mountBuyPage(main, user, id, new URLSearchParams(query), { byId, catalog }); else notFound(); break;
    case "checkout": dispose = mountCheckout(main, user, new URLSearchParams(query), { byId, catalog }); break;
    case "festivals": mountFestivals(main, catalog.dishes, new URLSearchParams(query), catalog.traditions, catalog.customs); break;
    case "topics": mountTopics(main, catalog, new URLSearchParams(query)); break;
    case "festival": mountTopic(main, catalog, new URLSearchParams(query)); break;
    case "support": main.innerHTML = supportBoard(); break;
    case "dish": if (byId.has(id)) detail(byId.get(id), new URLSearchParams(query).get("year")); else notFound(); break;
    case "contribute": dispose = mountContributions(main, user, new URLSearchParams(query)); break;
    case "map": map(id, new URLSearchParams(query).get("area")); break;
    case "fun": fun("overview", new URLSearchParams(query)); break;
    case "kitchen": fun("kitchen", new URLSearchParams(query)); break;
    case "cards": fun("cards", new URLSearchParams(query)); break;
    case "guess": fun("guess", new URLSearchParams(query)); break;
    case "cook": {
      const recipe = Object.hasOwn(catalog.recipes, id) && catalog.recipes[id];
      const item = recipe && recipeProject(recipe.dishId ?? id);
      if (item) cook(item, recipe, id, new URLSearchParams(query).get("mode") === "business"); else notFound();
      break;
    }
    case "account":
    case "register":
    case "login": mountAccount(main, user, route, new URLSearchParams(query), useProfile, { catalog, favorites, card, refreshCatalog }); break;
    case "settings": dispose = mountSettings(main, user, useProfile, new URLSearchParams(query)); break;
    case "admin": dispose = mountAdmin(main, user, new URLSearchParams(query), refreshCatalog); break;
    case "coverage": coverage(new URLSearchParams(query)); break;
    default: notFound();
  }
  const unloadPage = dispose;
  const unloadSupport = mountSupport(main, route, user, byId, new URLSearchParams(query));
  const unloadLedger = visitLedger(main, route, user);
  dispose = () => { unloadSupport?.(); unloadLedger(); unloadPage?.(); };
  document.title = route === "support" ? "家乡美食支持榜 · 寻味非遗" :
    route === "places" ? "地方风土与美食 · 寻味非遗" :
    route === "place" ? `${decodeSeg(subId) || decodeSeg(id) || "地方风土"}地方介绍 · 寻味非遗` :
    route === "shop" ? "非遗好物市集 · 寻味非遗" :
    route === "buy" ? "商品详情 · 寻味好物" :
    route === "checkout" ? "确认订单 · 寻味好物" :
    route === "festivals" ? "节令食历 · 寻味非遗" :
    route === "topics" ? "节日专题 · 寻味非遗" :
    route === "festival" ? (main.querySelector("h1")?.textContent || "节日专题") + " · 寻味非遗" :
    route === "settings" ? "设置 · 寻味非遗" :
    route === "map" ? "中国非遗美食地图 · 寻味非遗" : "寻味非遗 · 从一味，识一方";
  // Count actual page transitions, not filter changes or a re-render of the same dish.
  const subject = route === "dish" ? byId.get(id) :
    route === "cook" && Object.hasOwn(catalog.recipes, id) ? catalog.recipes[id] : undefined;
  analytics.visit(["dish", "cook"].includes(route) && !subject ? "other" : route, subject && id);
  const pageKey = subId ? `${route}/${id}/${subId}` : id ? `${route}/${id}` : route;
  const changedPage = lastPageKey !== pageKey;
  lastPageKey = pageKey;
  if (navigating) {
    main.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
    if (changedPage && route !== "home") {
      const heading = main.querySelector(".page-head, .map-heading") ?? main.querySelector("h1");
      animateFeedback(heading, { distance: 7, duration: 210, opacity: .72 });
    }
  }
}

document.querySelector(".skip").addEventListener("click", event => {
  event.preventDefault();
  main.focus();
  main.scrollIntoView({ block: "start" });
});

main.addEventListener("click", event => {
  const poster = event.target.closest("[data-share-archive], [data-share-workshop], [data-share-play]");
  if (poster) {
    sharePage(poster);
    return;
  }
  const imageButton = event.target.closest("[data-dish-image]");
  if (imageButton) {
    const item = recipeProject(imageButton.dataset.dishImage);
    if (item) openDishImage(item, imageButton);
    return;
  }
});

function sharePage(button) {
  const { shareArchive, shareWorkshop, sharePlay } = button.dataset;
  if (shareArchive || shareWorkshop) {
    const recipe = shareWorkshop && catalog.recipes[shareWorkshop];
    const item = recipeProject(shareArchive || recipe?.dishId || shareWorkshop);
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
  const data = await api("/api/catalog?compact=1", undefined, { timeout: 60000 });
  catalog = data;
  byId = new Map(data.dishes.map(dish => [dish.id, dish]));
  customsById = new Map((data.customs ?? []).map(item => [item.id, item]));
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
  if (view === "support" || (view === "dish" && (!recipeProject(item) || ["contribute", "admin"].includes(route)))) {
    try { await refreshCatalog(); } catch { /* Existing cached archives remain available. */ }
  }
  if (user && ["account", "settings", "saved", "login", "register", "admin", "cards", "guess", "fun", "contribute"].includes(view)) {
    try {
      const profile = await api("/api/session");
      if (step === navigation) useProfile(profile);
    } catch {
      // Preserve the current page state while the service is unreachable.
    }
  }
  if (step === navigation) render(true);
}

const initialCatalog = refreshCatalog();
Promise.all([initialCatalog, api("/api/session")]).then(([, profile]) => {
  useProfile(profile);
  render();
  addEventListener("hashchange", navigate);
}).catch(() => {
  main.innerHTML = page("暂时无法加载档案", "请检查网络后刷新页面。", '<a class="button" href="/">重新加载</a>');
});
