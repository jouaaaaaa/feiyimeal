import { analytics } from "./analytics.js";
import { animateEntrance, animateFeedback, api, esc, setAccount, store, stored, toast } from "./common.js";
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
let lastPageKey;
let favorites;
let user;
let catalog;
let byId;
let byDish;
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
      motionOnResults();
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

// These four motifs form one still-life from the site's existing illustration sheet.
// Tiles share one request; the large regional feature below is loaded separately.
const homeMotifs = [
  ["guilin", "米粉", "noodles", "01"], ["longjing", "茶", "tea", "02"],
  ["xiaolong", "小笼", "steamer", "03"], ["mooncake", "月饼", "mooncake", "04"],
];

function motifTile([id, subject, theme, number]) {
  const item = byId.get(id);
  const tag = item ? "a" : "div";
  return `<${tag} class="edition-tile edition-${theme}" ${item ? `href="#dish/${esc(item.id)}" aria-label="阅读${esc(item.name)}档案"` : ""}>
    <span class="edition-figure" aria-hidden="true"></span>
    <span class="edition-tile-no" aria-hidden="true">${number} / 04</span>
    <span class="edition-caption">${esc(item?.name || subject)}${item ? icon("arrowUpRight", {size: 14}) : ""}</span>
  </${tag}>`;
}

// Archive text, publication status and source links follow the same public snapshot
// as the atlas. The three lightweight images are single-cell crops of dishes.webp.
function homeStudies() {
  const entries = [
    ["longjing", "茶", "一片鲜叶，如何变得扁平？"],
    ["mapo", "豆腐", "一锅麻辣，如何裹住豆腐？"],
    ["duck", "烤鸭", "一只烤鸭，如何上桌？"],
  ].map(([id, subject, title]) => ({ item: byId.get(id), id, subject, title })).filter(entry => entry.item);
  if (!entries.length) return "";
  const digits = n => String(n).padStart(2, "0");
  return `<section class="edition-studies" aria-labelledby="study-title" data-studies>
    <header class="edition-chapter-intro" data-home-reveal>
      <p class="edition-overline"><i aria-hidden="true"></i>风味手记 / FIELD NOTES</p>
      <h2 id="study-title">手艺，藏在这一步。</h2>
      <p>沿着几份美食档案，看看熟悉的味道是怎么做出来的。</p>
    </header>
    <div class="edition-studies-body">
      <div class="edition-stage" aria-hidden="true">
        <div class="edition-stage-top"><span>寻味手记</span><span data-stage-number></span></div>
        <div class="edition-stage-image" data-stage-image></div>
        <div class="edition-stage-bottom"><b data-stage-name></b><span data-stage-region></span></div>
      </div>
      <p class="edition-mobile-index" aria-hidden="true"><span>风味手记</span><b data-study-progress></b></p>
      <div class="edition-notes">
        ${entries.map(({item,id,title}, i) => `<article class="edition-note" data-note data-number="${digits(i+1)} / ${digits(entries.length)}"
          data-archive-name="${esc(item.name)}" data-region="${esc(item.province)} · ${esc(item.city)}">
          <div class="edition-note-copy">
            <p class="edition-note-kicker"><span>${digits(i+1)}</span>${esc(item.province)} · ${esc(item.city)}</p>
            <h3>${esc(title)}</h3>
            <p><strong>${esc(item.name)}。</strong>${esc(item.summary || "")}</p>
            ${item.techniques?.length ? `<p class="edition-techniques"><b>关键工序</b> ${item.techniques.slice(0,3).map(esc).join("　/　")}</p>` : ""}
            <a class="edition-more" href="#dish/${esc(id)}">阅读${esc(item.name)}档案 ${icon("chevronRight",{size:14})}</a>
          </div>
          <img class="edition-note-photo" src="/assets/home-study-${id}.webp" loading="lazy" decoding="async"
            width="512" height="512" alt="${esc(item.name)}风味示意图">
        </article>`).join("")}
      </div>
    </div>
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
      <div><p class="edition-game-no">随行向导 / 小龙女</p>
        <h3 id="edition-guide-title">下一站，吃哪一味？</h3>
        <p>问一道菜的手艺，或请小龙女按天规划寻味路线，沿回答里的档案继续探索。开启联网搜索时，还能查看有来源的店铺推荐。</p></div>
      <button class="edition-pill" type="button" data-open-heritage-chat aria-haspopup="dialog">问问小龙女</button>
    </aside></section>`;
}

function landing() {
  const dish = byId.get("luosifen");
  const provinces = new Set(catalog.dishes.map(item => item.province)).size;
  return `<div class="xw-edition" id="landing-region">
    <section class="edition-mosaic" aria-labelledby="hero-title">
      <div class="edition-cover">
        <p class="edition-overline"><i aria-hidden="true"></i>寻味非遗 · 中国饮食档案</p>
        <h1 id="hero-title">从一味，<br>识一方。</h1>
        <p class="edition-deck">循一张地图，遇见各地的风味与手艺。</p>
        <div class="edition-actions"><a href="#map" class="edition-pill">探索美食地图</a>
          <a class="edition-more" href="#atlas">浏览图谱 ${icon("chevronRight", {size: 14})}</a></div>
      </div>
      ${homeMotifs.map(motifTile).join("")}
    </section>
    ${dish ? `<section class="edition-story" aria-labelledby="edition-feature-title">
      <div class="edition-story-copy" data-home-reveal>
        <p class="edition-overline"><i aria-hidden="true"></i>风味特写 · ${esc(dish.province)} / ${esc(dish.city)}</p>
        <h2 id="edition-feature-title">${esc(dish.name)}</h2>
        <p class="edition-deck">一碗汤粉里，藏着一座城的酸、辣、鲜。</p>
        <div class="edition-actions"><a class="edition-pill" href="#dish/${esc(dish.id)}">阅读档案</a>
          <a class="edition-more" href="#map/${esc(dish.id)}">在地图中看 ${icon("chevronRight", {size: 14})}</a></div>
      </div>
      <figure class="edition-story-photo"><img src="/assets/hero.webp" width="2172" height="724"
        loading="lazy" decoding="async" alt="柳州螺蛳粉示意图，米粉上铺着酸笋、腐竹和花生">
        <figcaption><span>风味手记</span>柳州 · 米粉制作技艺</figcaption></figure>
    </section>` : ""}
    ${homeStudies()}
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
  if (!gallery || !("IntersectionObserver" in window)) return () => {};
  const notes = [...gallery.querySelectorAll("[data-note]")];
  const visual = gallery.querySelector("[data-stage-image]");
  const slot = key => gallery.querySelector(`[data-${key}]`);
  const abort = new AbortController(), { signal } = abort;
  const desktop = matchMedia("(min-width: 821px) and (min-height: 520px)");
  let observer, active = -1, frame = 0, pictureMotion;
  function show(i) {
    if (i === active) return;
    active = i;
    const note = notes[i];
    const { number, archiveName, region } = note.dataset;
    slot("study-progress").textContent = `${number} · ${archiveName}`;
    slot("stage-number").textContent = number;
    slot("stage-name").textContent = archiveName;
    slot("stage-region").textContent = region;
    if (desktop.matches) {
      const photo = note.querySelector("img").cloneNode();
      photo.alt = ""; photo.removeAttribute("class");
      pictureMotion?.cancel();
      visual.replaceChildren(photo);
      // The stage is the only visible desktop photo; keep the first load
      // lazy if the gallery is still far below the viewport.
      if (photo.animate) pictureMotion = photo.animate([{opacity:.75},{opacity:1}],{duration:190,easing:"ease-out"});
    }
  }
  function choose() {
    const line = window.innerHeight * (desktop.matches ? .51 : .55);
    let i = notes.findIndex(n => n.getBoundingClientRect().bottom > line);
    show(i < 0 ? notes.length-1 : i);
  }
  function prepare() {
    frame = 0;
    observer?.disconnect(); active = -1;
    pictureMotion?.cancel(); visual.replaceChildren();
    const enhanced = !reducedMotion.matches && document.documentElement.dataset.backgroundMotion !== "off";
    gallery.toggleAttribute("data-guided", enhanced);
    if (!enhanced) return;  // Static image and text for every story.
    choose();
    const h = window.innerHeight, line = Math.round(h*(desktop.matches ? .51 : .55));
    observer = new IntersectionObserver(choose,{rootMargin:`-${line-1}px 0px -${Math.max(0,h-line-2)}px 0px`});
    for (const n of notes) observer.observe(n);
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(prepare); };
  const preference = new MutationObserver(schedule);
  preference.observe(document.documentElement,{attributes:true,attributeFilter:["data-background-motion"]});
  desktop.addEventListener("change",schedule,{signal});
  reducedMotion.addEventListener("change",schedule,{signal});
  let lastWidth = innerWidth, lastHeight = innerHeight;
  window.addEventListener("resize",() => {
    // Small browser-toolbar resizes on phones must not keep reinitializing the exhibit.
    if (innerWidth === lastWidth && Math.abs(innerHeight-lastHeight)<80) return;
    lastWidth = innerWidth; lastHeight = innerHeight; schedule();
  },{signal});
  prepare();
  return () => { cancelAnimationFrame(frame); abort.abort(); observer?.disconnect();
    preference.disconnect(); pictureMotion?.cancel(); };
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
  main.innerHTML = landing();
  dispose = mountHomeMotion(main);
}

function map(id) {
  main.innerHTML = `<section class="wrap map-page" id="map-explore" aria-labelledby="map-title" tabindex="-1">
    <div class="map-heading"><div><h1 id="map-title">中国非遗美食地图</h1>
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
            <span class="map-loading-indicator" aria-hidden="true"></span>
            <p class="small muted" role="status"></p>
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
    </div></section>`;
  const mapControls = mountMap(main.querySelector("#map-explore"), catalog.dishes, mapDescription, id);
  dispose = () => mapControls.destroy();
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
  route = view || "home";
  const activeNav = ["dish", "contribute"].includes(route) ? "atlas" : ["cook", "kitchen", "cards", "guess", "fun"].includes(route) ? "fun" :
    route === "coverage" ? "map" : ["login", "register", "admin"].includes(route) ? "account" : route;
  for (const element of document.querySelectorAll("[data-nav]")) {
    if (element.dataset.nav === activeNav) element.setAttribute("aria-current", "page");
    else element.removeAttribute("aria-current");
  }
  switch (route) {
    case "home": home(); break;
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
  document.title = route === "map" ? "中国非遗美食地图 · 寻味非遗" : "寻味非遗 · 从一味，识一方";
  // Count actual page transitions, not filter changes or a re-render of the same dish.
  const subject = route === "dish" ? byId.get(id) :
    route === "cook" && Object.hasOwn(catalog.recipes, id) ? catalog.recipes[id] : undefined;
  analytics.visit(["dish", "cook"].includes(route) && !subject ? "other" : route, subject && id);
  const pageKey = id ? route + "/" + id : route;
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
