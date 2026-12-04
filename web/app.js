import { api, esc, store, stored, toast } from "./common.js";
import { recipeIntroductions } from "./dish-introductions.js";
import { archiveStories } from "./archive-stories.js";
import { closeDishImage, dishMedia, openDishImage } from "./dish-images.js";
import { recipeView } from "./recipe-view.js";
import { mountMap } from "./map.js";

const main = document.querySelector("main");
const favoriteData = stored("xunwei-favorites", []);
const favorites = new Set(Array.isArray(favoriteData) ? favoriteData : []);
let catalog;
let byId;
let byDish;
let dispose;
let route = "map";

function description(item, recipeId) {
  return (recipeId && Object.hasOwn(recipeIntroductions, recipeId) ? recipeIntroductions[recipeId] : item.summary)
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
  const level = catalog.recipes[recipeId];
  const favorite = favorites.has(item.id);
  const url = level ? `#cook/${esc(recipeId)}` : `#dish/${esc(item.id)}`;
  const name = level?.label ?? item.name;
  return `<article class="card" data-card="${esc(recipeId ?? item.id)}">
    ${dishMedia(item, recipeId, name)}
    <button type="button" class="save-btn" data-favorite="${esc(item.id)}" aria-pressed="${favorite}" aria-label="收藏${esc(item.name)}">${favorite ? "♥" : "♡"}</button>
    <div class="card-content">
      <div class="meta"><span>${esc(item.province)} · ${esc(item.city)}</span><span class="tag">${esc(level?.difficulty ?? item.category)}</span></div>
      <h3><a href="${url}">${esc(name)}</a></h3>
      <span class="heritage-level">${esc(levelLabel(item))}</span>
      <p class="card-description">${esc(description(item, recipeId))}</p>
      <a class="text-link" href="${url}">${level ? "进 3D 厨房" : "查看档案"}</a>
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
  const options = (field, label) => `<option value="">${label}</option>${[...new Set(dishes.map(dish => dish[field]))]
    .sort((a, b) => a.localeCompare(b, "zh-CN"))
    .map(value => `<option>${esc(value)}</option>`).join("")}`;
  main.innerHTML = page("美食图谱", "按地域、类别、食材和技法，找到你想了解的饮食档案。",
    `<div class="filters">
      <input type="search" name="q" aria-label="搜索美食" placeholder="搜索菜名、食材或技法">
      <select name="province" aria-label="省级地区">${options("province", "所有地区")}</select>
      <select name="category" aria-label="饮食类别">${options("category", "所有类别")}</select>
      <select name="level" aria-label="非遗级别">${options("level", "全部级别")}</select>
    </div><p class="results" role="status"></p>
    <div class="active-relation"${relation ? "" : " hidden"}>
      <button class="chip" type="button">${relation ? esc(relationNames[relation] + " · " + params.get(relation)) : ""} ×</button>
    </div><div class="grid" id="atlas-list"></div><button class="button more-items" id="more-atlas" type="button" hidden>显示更多</button>`);
  const form = main.querySelector(".filters");
  const search = form.querySelector("[name=q]");
  const province = form.querySelector("[name=province]");
  const category = form.querySelector("[name=category]");
  const level = form.querySelector("[name=level]");
  const more = main.querySelector("#more-atlas");
  let shown = 48;
  search.value = params.get("q") ?? "";
  province.value = params.get("province") ?? "";
  category.value = params.get("category") ?? "";
  level.value = params.get("level") ?? "";
  const relationElement = main.querySelector(".active-relation");
  function apply(updateUrl = false) {
    const q = search.value.trim().toLocaleLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    const results = dishes.filter(dish => {
      const words = [dish.name, dish.city, dish.province, dish.category, dish.flavor, dish.title,
        ...dish.techniques, ...dish.ingredients].join(" ").toLocaleLowerCase();
      const connections = { city: [dish.city], ingredient: dish.ingredients, technique: dish.techniques };
      return (!province.value || dish.province === province.value) &&
        (!category.value || dish.category === category.value) &&
        (!level.value || dish.level === level.value) &&
        (!relation || connections[relation].includes(params.get(relation))) &&
        tokens.every(token => words.includes(token));
    });
    main.querySelector(".results").textContent = `找到 ${results.length} 条档案`;
    main.querySelector("#atlas-list").innerHTML = results.length ? results.slice(0, shown).map(item => card(item)).join("") :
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
  for (const input of form.children) input.addEventListener("input", () => { shown = 48; apply(true); });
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
    <a class="text-link back" href="#atlas">返回美食图谱</a>
    <div class="detail">
      <figure class="dish-figure">${dishMedia(item)}
        ${Number.isInteger(item.image) || Number.isInteger(item.motif) ?
          `<figcaption>${Number.isInteger(item.image) ? "菜品示意图" : esc(item.category + "类别插画")}</figcaption>` : ""}
      </figure>
      <section class="panel dish-profile">
        <div class="meta"><span>${esc(item.province)} · ${esc(item.city)}</span><span class="tag">${esc(item.category)}</span></div>
        <div class="page-head"><h1>${esc(item.name)}</h1><span class="heritage-level">${esc(levelLabel(item))}</span></div>
        <h2>${story ? "风味与食材" : "项目介绍"}</h2>
        <p class="dish-lead">${esc(story?.flavor ?? description(item))}</p>
        ${story ? "" : archiveFacts(item)}
        ${!story && item.note && item.note !== item.summary ? `<p class="dish-context">${esc(item.note)}</p>` : ""}
        <div class="actions">
          <a class="button" href="#map/${esc(item.id)}">查看地域</a>
          <button class="button" type="button" data-favorite="${esc(item.id)}" aria-pressed="${favorites.has(item.id)}">${favorites.has(item.id) ? "取消收藏" : "收藏档案"}</button>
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
  </div>`;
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

function map(id) {
  main.innerHTML = `<div class="wrap map-page">
    <div class="map-heading"><div><h1>中国非遗美食地图</h1>
    <p class="subtitle">点开地图上的地点，看看当地的饮食技艺。</p></div>
      <a class="text-link" href="#coverage">查看收录范围</a></div>
    <div class="map-toolbar">
      <input class="input" id="map-search" type="search" aria-label="搜索地点或美食" placeholder="搜索地点、项目或食材">
      <select class="input" id="map-province" aria-label="筛选省级地区"><option value="">全国地区</option></select>
      <select class="input" id="map-level" aria-label="筛选非遗级别"><option value="">全部级别</option></select>
      <p id="map-count" class="small muted" role="status"></p>
    </div>
    <div class="atlas-layout">
      <section class="atlas-map" aria-label="互动地图">
        <div class="map-navigation">
          <p class="small muted">滚轮或双指缩放，拖动平移</p>
          <div class="zoom-buttons" aria-label="地图缩放">
            <button type="button" class="icon-button" data-zoom="out" aria-label="缩小">−</button>
            <span id="map-zoom-value" aria-label="当前缩放">100%</span>
            <button type="button" class="icon-button" data-zoom="in" aria-label="放大">＋</button>
            <button type="button" class="icon-button" data-zoom="reset" aria-label="返回全图">全图</button>
          </div>
        </div>
        <div id="map-raster" tabindex="0" aria-label="中国地图，用加减号缩放，用方向键平移">
          <div id="map-frame"><img src="/assets/china-standard.jpg" alt="中国标准地图" fetchpriority="high" draggable="false" width="1601" height="1887">
            <div id="map-pins" aria-label="非遗所在地"></div></div>
        </div>
        <div id="live-map" hidden role="region" aria-label="在线地图"></div>
        <div class="map-bottom">
          <p class="small muted" id="map-credit">底图：自然资源部标准地图 · 审图号 GS(2023)2762号</p>
          <label class="map-provider-label" hidden>地图底图 <select id="map-provider"><option value="standard">标准地图</option></select></label>
        </div>
      </section>
      <aside class="atlas-index" aria-label="地点与项目">
        <section id="map-selected" hidden aria-label="所选地点项目"></section>
        <div class="place-index-head"><h2>地点索引</h2><p class="small muted">点位表示申报地或代表性传承地。可按非遗级别筛选。</p></div>
        <div id="map-places"></div>
      </aside>
    </div></div>`;
  dispose = mountMap(main, catalog.dishes, { amap: catalog.amapKey, tianditu: catalog.tiandituKey }, mapDescription, id);
}

function kitchen() {
  const entries = Object.entries(catalog.recipes).sort((a, b) => {
    const rank = ([, recipe]) => recipe.station === "prep" ? 3 : recipe.dishId ? 1 : 2;
    return rank(a) - rank(b);
  });
  main.innerHTML = page("烹饪工坊", `${entries.length} 道菜的操作演练，可跟着学，也可自由探索。`,
    `<label class="kitchen-search">搜索关卡<input class="input" type="search" placeholder="菜名、项目或地区"></label>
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
    <a href="#kitchen" class="text-link back">返回烹饪工坊</a>
    <header class="cook-overview">
      <div>
        <p class="meta">${esc(item.province)} · ${esc(item.city)}</p>
        <h1>${esc(recipe.label ?? item.name)}</h1>
        <span class="heritage-level">${esc(levelLabel(item))}</span>
        <p class="dish-lead">${esc(description(item, id))}</p>
      </div>
      ${dishMedia(item, id, recipe.label ?? item.name)}
    </header>
    <div class="kitchen-modes" aria-label="选择练习模式">
      <button class="button kitchen-mode" type="button" data-mode="guided" aria-pressed="false">
        <strong>跟着学</strong><span>跟着配料、用具和手势提示逐步练习</span>
      </button>
      <button class="button kitchen-mode" type="button" data-mode="free" aria-pressed="false">
        <strong>自由探索</strong><span>任选工序，完成后看配比、步骤和手法评分</span>
      </button>
    </div>
    <p class="scope-note">动作次数仅用于演练。各步骤的实做时间请看参考菜谱。切换模式会开启新一轮。</p>
    <section class="panel game-stage" id="game-stage" aria-label="烹饪工作台" hidden></section>
    ${recipeView(recipe)}</div>`;
  const stage = main.querySelector("#game-stage");
  const card = main.querySelector("#recipe-card");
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
    for (const button of selectors) button.setAttribute("aria-pressed", button.dataset.mode === mode);
    stage.hidden = false;
    card.open = false;
    stage.innerHTML = '<p role="status">正在打开厨房…</p>';
    try {
      const { mountKitchen } = await import("./kitchen.js");
      if (active && current === generation) mounted = mountKitchen(stage, id, recipe, mode);
    } catch {
      if (!active || current !== generation) return;
      selected = undefined;
      for (const button of selectors) button.setAttribute("aria-pressed", "false");
      stage.innerHTML = '<p role="status">厨房暂时无法加载。可以重新选择模式，或查看下方菜谱。</p>';
      card.open = true;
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
  main.innerHTML = page("我的收藏", "收藏和练习记录与当前浏览器关联。",
    `<section class="panel"><h2>收藏档案</h2>${savedDishes.length ?
      `<div class="grid">${savedDishes.map(item => card(item)).join("")}</div>` :
      '<p class="muted">还没有收藏。<a class="text-link" href="#atlas">去看美食档案</a></p>'}</section>
    <section class="panel"><h2>练习记录</h2><div id="history" role="status">正在查找记录…</div></section>`);
  const target = main.querySelector("#history");
  api("/api/history").then(rows => {
    if (!target.isConnected) return;
    if (!rows.length) {
      target.innerHTML = "<p class=\"muted\">还没有练习记录。</p>";
      return;
    }
    const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
    target.innerHTML = `<ul class="history">${rows.map(row => `<li>
      <a class="text-link" href="#cook/${esc(row.dish)}">${esc(catalog.recipes[row.dish]?.label ?? byId.get(row.dish)?.name ?? row.dish)}</a>
      <span>${row.total} 分${row.mode === "exploration" ? " · 自由探索" : ""}</span><time datetime="${esc(row.time)}">${esc(dateFormat.format(new Date(row.time)))}</time>
    </li>`).join("")}</ul>`;
  }).catch(() => { if (target.isConnected) target.textContent = "暂时无法加载记录，请刷新后重试。"; });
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
  const [path, query] = hash.split("?", 2);
  const [view, id] = path.split("/", 2);
  route = !view || view === "home" ? "map" : view;
  const activeNav = route === "dish" ? "atlas" : route === "cook" ? "kitchen" : route === "coverage" ? "map" : route;
  for (const element of document.querySelectorAll("[data-nav]")) {
    if (element.dataset.nav === activeNav) element.setAttribute("aria-current", "page");
    else element.removeAttribute("aria-current");
  }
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

main.addEventListener("click", event => {
  const imageButton = event.target.closest("[data-dish-image]");
  if (imageButton) {
    const item = byId.get(imageButton.dataset.dishImage);
    if (item) openDishImage(item, imageButton);
    return;
  }
  const button = event.target.closest("[data-favorite]");
  if (!button) return;
  const id = button.dataset.favorite;
  const added = !favorites.has(id);
  if (added) favorites.add(id);
  else favorites.delete(id);
  store("xunwei-favorites", [...favorites]);
  if (route === "saved") {
    saved();
    main.querySelector("[data-favorite]")?.focus({ preventScroll: true });
  } else {
    for (const control of main.querySelectorAll("[data-favorite]")) {
      if (control.dataset.favorite !== id) continue;
      control.setAttribute("aria-pressed", added);
      control.textContent = control.classList.contains("save-btn") ?
        (added ? "♥" : "♡") : (added ? "取消收藏" : "收藏档案");
    }
  }
  toast(added ? "已收藏档案" : "已移出收藏");
});

api("/api/catalog").then(data => {
  catalog = data;
  byId = new Map(data.dishes.map(dish => [dish.id, dish]));
  byDish = new Map();
  for (const entry of Object.entries(data.recipes)) {
    const dishId = entry[1].dishId ?? entry[0];
    if (!byDish.has(dishId)) byDish.set(dishId, []);
    byDish.get(dishId).push(entry);
  }
  render();
  addEventListener("hashchange", () => render(true));
}).catch(() => {
  main.innerHTML = page("暂时无法加载档案", "请检查网络后刷新页面。", '<a class="button" href="/">重新加载</a>');
});
