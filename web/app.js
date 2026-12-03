import { api, esc, store, stored, toast } from "./common.js";
import { mountGame } from "./game.js";
import { mountMap } from "./map.js";

const main = document.querySelector("main");
const favoriteData = stored("xunwei-favorites", []);
const favorites = new Set(Array.isArray(favoriteData) ? favoriteData : []);
let catalog;
let byId;
let dispose;
let route = "home";

function image(item) {
  if (Number.isInteger(item.image)) {
    return `<div class="card-image food-image" role="img" aria-label="${esc(item.name)}示意图"
      style="--x:${(item.image % 3) * 50}%;--y:${Math.floor(item.image / 3) * 100}%"></div>`;
  }
  return `<div class="card-image food-fallback"><span>${esc(item.province)}</span><small>${esc(item.category)}</small></div>`;
}

function card(item, kitchen = false) {
  const level = catalog.recipes[item.id];
  const favorite = favorites.has(item.id);
  const target = kitchen ? "cook" : "dish";
  return `<article class="card" data-card="${esc(item.id)}">
    <a href="#${target}/${esc(item.id)}" aria-label="${kitchen ? "开始练习" : "查看"}${esc(item.name)}">${image(item)}</a>
    <button type="button" class="save-btn" data-favorite="${esc(item.id)}" aria-pressed="${favorite}" aria-label="收藏${esc(item.name)}">${favorite ? "♥" : "♡"}</button>
    <div class="card-content">
      <div class="meta"><span>${esc(item.province)} · ${esc(item.city)}</span><span class="tag">${esc(kitchen ? level.difficulty : item.category)}</span></div>
      <h3><a href="#${target}/${esc(item.id)}">${esc(item.name)}</a></h3>
      <p>${esc(item.summary)}</p>
      <a class="text-link" href="#${target}/${esc(item.id)}">${kitchen ? "开始练习" : "查看档案"}</a>
    </div>
  </article>`;
}

function page(title, subtitle, content, className = "") {
  return `<div class="wrap page ${className}"><div class="page-head">
    <h1>${esc(title)}</h1><p class="subtitle">${esc(subtitle)}</p></div>${content}</div>`;
}

function home() {
  const { dishes, recipes } = catalog;
  main.innerHTML = `<div class="wrap">
    <section class="hero" aria-label="寻味非遗">
      <div class="hero-copy">
        <p class="hero-kicker">中国饮食非遗数字档案</p>
        <h1>从一味，<span>识一方。</span></h1>
        <p>从一碗柳州螺蛳粉出发，读地方饮食的来处，亲手练一遍称量、投放和火候。</p>
        <div class="actions"><a class="button primary" href="#atlas">探索美食图谱</a><a class="button ghost" href="#kitchen">进入烹饪工坊</a></div>
      </div>
    </section>
    <section class="stat-band" aria-label="平台内容">
      <a href="#atlas"><strong>${dishes.length}</strong><span>精选饮食档案</span></a>
      <a href="#map"><strong>${new Set(dishes.map(item => item.province)).size}</strong><span>省级地区</span></a>
      <a href="#kitchen"><strong>${Object.keys(recipes).length}</strong><span>可玩烹饪关卡</span></a>
    </section>
    <section class="home-section" aria-labelledby="local-title">
      <div class="section-head"><div><h2 id="local-title">从广西好味出发</h2><p class="subtitle">三种地方风味，三门手艺。</p></div>
        <a href="#atlas" class="text-link">全部美食档案</a>
      </div>
      <div class="grid">${dishes.filter(item => item.province === "广西").map(item => card(item)).join("")}</div>
    </section>
  </div>`;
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
    </div><p class="results" role="status"></p>
    <div class="active-relation"${relation ? "" : " hidden"}>
      <button class="chip" type="button">${relation ? esc(relationNames[relation] + " · " + params.get(relation)) : ""} ×</button>
    </div><div class="grid" id="atlas-list"></div>`);
  const form = main.querySelector(".filters");
  const search = form.querySelector("[name=q]");
  const province = form.querySelector("[name=province]");
  const category = form.querySelector("[name=category]");
  search.value = params.get("q") ?? "";
  province.value = params.get("province") ?? "";
  category.value = params.get("category") ?? "";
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
        (!relation || connections[relation].includes(params.get(relation))) &&
        tokens.every(token => words.includes(token));
    });
    main.querySelector(".results").textContent = `找到 ${results.length} 条档案`;
    main.querySelector("#atlas-list").innerHTML = results.length ? results.map(item => card(item)).join("") :
      '<p class="muted">试试其他关键词或清除筛选。</p>';
    if (updateUrl) {
      const query = new URLSearchParams();
      for (const field of [search, province, category]) if (field.value) query.set(field.name, field.value);
      if (relation) query.set(relation, params.get(relation));
      const searchParams = query.toString();
      history.replaceState(null, "", "#atlas" + (searchParams ? "?" + searchParams : ""));
    }
  }
  for (const input of form.children) input.addEventListener("input", () => apply(true));
  relationElement.querySelector("button").addEventListener("click", () => {
    relation = undefined;
    relationElement.hidden = true;
    apply(true);
    search.focus();
  });
  apply();
}

function detail(item) {
  const level = catalog.recipes[item.id];
  const node = (field, value) => `<a class="chip" href="#atlas?${field}=${encodeURIComponent(value)}">${esc(value)}</a>`;
  main.innerHTML = `<div class="wrap page">
    <a class="text-link back" href="#atlas">返回美食图谱</a>
    <div class="detail"><div>${image(item)}</div><section class="panel">
      <div class="meta"><span>${esc(item.province)} · ${esc(item.city)}</span><span class="tag">${item.related ? "非遗关联菜品" : "国家级非遗名录档案"}</span></div>
      <div class="page-head"><h1>${esc(item.name)}</h1><p class="subtitle">${esc(item.summary)}</p></div>
      <p>${esc(item.note)}</p>
      <p class="source small"><a class="text-link" href="${esc(item.source)}" target="_blank" rel="noopener noreferrer">${esc(item.title)} ↗</a></p>
      <div class="actions">
        ${level ? `<a class="button primary" href="#cook/${esc(item.id)}">练习这道风味</a>` : ""}
        <a class="button" href="#map/${esc(item.id)}">查看地域</a>
        <button class="button" type="button" data-favorite="${esc(item.id)}" aria-pressed="${favorites.has(item.id)}">${favorites.has(item.id) ? "取消收藏" : "收藏档案"}</button>
      </div>
    </section></div>
    <section class="panel detail-note" aria-labelledby="graph-title">
      <h2 id="graph-title">关系图谱</h2><p class="small muted">选择节点，查看同一地域、类别、食材或技法的档案。</p>
      <div class="graph"><div class="graph-col">
        <div><h3>地域</h3><div class="chips">${node("province", item.province)}${node("city", item.city)}</div></div>
        <div><h3>类别</h3><div class="chips">${node("category", item.category)}</div></div>
      </div><div class="graph-core">${esc(item.name)}</div><div class="graph-col">
        <div><h3>核心食材</h3><div class="chips">${item.ingredients.map(value => node("ingredient", value)).join("")}</div></div>
        <div><h3>制作技法</h3><div class="chips">${item.techniques.map(value => node("technique", value)).join("")}</div></div>
      </div></div>
    </section>
  </div>`;
}

function map(id) {
  main.innerHTML = page("全国寻味", "沿着地域索引，找各地饮食技艺的流布地。",
    `<div class="map-layout"><aside class="panel map-side">
      <h2>地域索引</h2><div class="chips" id="map-regions"></div><ul class="city-list" id="map-cities"></ul>
    </aside><div class="map-stage">
      <div id="live-map" role="region" hidden aria-label="高德饮食技艺分布地图"></div>
      <p id="map-status" role="status"></p><div class="map-cards" id="map-dossiers"></div>
    </div></div>`);
  dispose = mountMap(main, catalog.dishes, catalog.amapKey, card, id);
}

function kitchen() {
  main.innerHTML = page("烹饪工坊", "称量、按时操作、设火候。关卡中的克数和时间用于教学模拟。",
    `<div class="grid">${catalog.dishes.filter(item => catalog.recipes[item.id]).map(item => card(item, true)).join("")}</div>`);
}

function cook(item, recipe) {
  main.innerHTML = `<div class="wrap page game"><a href="#kitchen" class="text-link back">返回烹饪工坊</a>
    <div class="page-head"><h1>${esc(item.name)}</h1><p class="subtitle">${esc(recipe.difficulty)} · 教学模拟参数</p></div>
    <ol class="steps" aria-label="关卡进度"></ol>
    <section class="panel game-stage" id="game-stage"></section></div>`;
  dispose = mountGame(main, item, recipe, catalog);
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
      <a class="text-link" href="#cook/${esc(row.dish)}">${esc(byId.get(row.dish)?.name ?? row.dish)}</a>
      <span>${row.total} 分</span><time datetime="${esc(row.time)}">${esc(dateFormat.format(new Date(row.time)))}</time>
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
  dispose?.();
  dispose = undefined;
  const [path, query] = hash.split("?", 2);
  const [view, id] = path.split("/", 2);
  route = view || "home";
  const activeNav = route === "dish" ? "atlas" : route === "cook" ? "kitchen" : route;
  for (const element of document.querySelectorAll("[data-nav]")) {
    if (element.dataset.nav === activeNav) element.setAttribute("aria-current", "page");
    else element.removeAttribute("aria-current");
  }
  switch (route) {
    case "home": home(); break;
    case "atlas": atlas(new URLSearchParams(query)); break;
    case "dish": if (byId.has(id)) detail(byId.get(id)); else notFound(); break;
    case "map": map(id); break;
    case "kitchen": kitchen(); break;
    case "cook": if (byId.has(id) && catalog.recipes[id]) cook(byId.get(id), catalog.recipes[id]); else notFound(); break;
    case "saved": saved(); break;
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
  render();
  addEventListener("hashchange", () => render(true));
}).catch(() => {
  main.innerHTML = page("暂时无法加载档案", "请检查网络后刷新页面。", '<a class="button" href="/">重新加载</a>');
});
