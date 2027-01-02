import { catalogLevel, esc, store, stored } from "./common.js";
import { icon } from "./icons.js";
import { dishIllustration, dishShareArtwork } from "./dish-images.js";

const dedicated = {
  luosifen: "home-detail-luosifen.webp", longjing: "home-study-longjing.webp",
  duck: "home-detail-duck.webp", mapo: "home-study-mapo.webp",
};
const shortlist = [
  "luosifen","longjing","duck","mapo","guilin","oil-tea","xiaolong","lanzhou","dezhou","shaobing","mooncake",
  "huotui","cn-14760","cn-15248","cn-14619","cn-14658",
];
const shortcuts = [
  ["#places", "compass", "风土", "34地风土介绍"],
  ["#map", "mapPin", "地图", "按地方找美食"],
  ["#atlas", "book", "图谱", "查看完整档案"],
  ["#shop", "shoppingBag", "好物", "非遗特产推荐"],
  ["#topics", "calendar", "节日", "节日专题与食俗"],
  ["#kitchen", "flame", "工坊", "动手学做菜"],
  ["#cards", "grid", "卡牌", "收藏特色风味"],
];
const key = "xunwei-last-home-feature-v1";

export function featuredDishes(byId) {
  return shortlist.map(id=>byId.get(id)).filter(item=>item && item.verified!=="待核实" &&
    (dedicated[item.id] || dishShareArtwork(item)?.caption?.startsWith("AI")));
}

const BATCH_SIZE = 5;
export function makeFeatureBatch(items, exclude = [], random = Math.random, size = BATCH_SIZE) {
  const selected = new Set(exclude), unique = [...new Map(items.map(item=>[item.id,item])).values()];
  const shuffle = source => {
    const result = [...source];
    for (let i=result.length-1;i>0;i--){
      const j = Math.floor(random() * (i+1));
      [result[i],result[j]]=[result[j],result[i]];
    }
    return result;
  };
  return [...shuffle(unique.filter(item=>!selected.has(item.id))),...shuffle(unique.filter(item=>selected.has(item.id)))].slice(0,size);
}

const locationOf = item => [...new Set([item.province,item.city].filter(Boolean))].join(" · ");
const itemURL = item => "#dish/" + encodeURIComponent(item.id);
const placeURL = item => item.city && item.city !== item.province
  ? `#place/${encodeURIComponent(item.province)}/${encodeURIComponent(item.city)}`
  : `#place/${encodeURIComponent(item.province || "")}`;
const switchIcon = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5M6 8a7 7 0 0 1 11-2l3 4M4 14l3 4a7 7 0 0 0 11-2"/></svg>';

function featuredArt(item, first=false) {
  const file=dedicated[item.id];
  return file ? `<img src="/assets/${file}" alt="" ${first?'fetchpriority="high"':''} decoding="async">` : dishIllustration(item);
}
function featuredCard(item,i,active){
  return `<li class="cab-slot"><button class="cab-card" type="button" data-card-i="${i}"
    data-dish-id="${esc(item.id)}" tabindex="${active ? 0 : -1}" aria-pressed="${active}" aria-label="聚焦${esc(item.name)}">
    <span class="cab-card-art"${active ? ' data-painted="1"' : ''}>${active ? featuredArt(item,true) : ""}</span>
    <span class="cab-card-plaque"><small>${esc(locationOf(item))}</small><strong>${esc(item.name)}</strong></span>
  </button></li>`;
}

export function expoHome(byId) {
  const list = featuredDishes(byId);
  const order = makeFeatureBatch(list, [stored(key,"")]);
  const start = Math.floor(order.length/2), pick = order[start];
  return `<div class="wrap expo-home expo-home-random cab-home">
    <header class="cab-intro">
      <span class="dragon-banner" data-dragon="steam" aria-hidden="true"></span>
      <div class="cab-intro-copy">
        <p class="cab-kicker">${icon("mapPin",{size:14})} 各地寻味</p>
        <h1>一味一方<span aria-hidden="true">味</span></h1>
        <p>走进地方厨房，从一道美食读懂一门手艺。</p>
      </div>
      <figure class="cab-illustration"><img src="/assets/heritage-mist-teamaker.webp" alt="" width="960" height="640" decoding="async"></figure>
      <form class="expo-search cab-search" role="search">
        ${icon("search",{size:18})}<label class="expo-sr" for="expo-search">搜索美食档案</label>
        <input id="expo-search" name="q" type="search" maxlength="80" placeholder="搜菜名、地名或手艺"><button type="submit">搜索</button>
      </form>
    </header>
    <nav class="expo-home-rail cab-quick-rail" aria-label="寻味入口">
      <h2 class="desktop-rail-label">寻味入口</h2>
      ${shortcuts.map(([url,glyph,title,copy])=>`<a href="${url}" class="expo-quick"><i>${icon(glyph,{size:21})}</i><span><strong>${title}</strong><small>${copy}</small></span></a>`).join("")}
      <button class="expo-quick" type="button" data-open-heritage-chat aria-haspopup="dialog"><i>${icon("sparkles",{size:21})}</i><span><strong>问笼笼</strong><small>问美食、查路线</small></span></button>
    </nav>
    <section class="cab-stage" aria-labelledby="cab-title">
      <header class="cab-stage-head"><div><h2 id="cab-title">风味展柜</h2><p>${order.length>1 ? "左右滑动或点箭头" : "精选非遗美食"}</p></div>
      ${list.length > order.length ? `<button class="cab-batch-button" type="button" data-expo-shuffle aria-controls="expo-feature">${switchIcon} 换一批</button>` : ""}</header>
      ${pick ? `<div class="cab-stage-track"><button class="cab-arrow cab-prev" type="button" data-cab-prev aria-controls="expo-feature" aria-label="上一道">${icon("chevronLeft",{size:19})}</button>
      <ul class="cab-shelf" id="expo-feature" aria-label="随机推荐的非遗美食" data-start="${start}">
        ${order.map((item,i)=>featuredCard(item,i,i===start)).join("")}
      </ul><button class="cab-arrow cab-next" type="button" data-cab-next aria-controls="expo-feature" aria-label="下一道">${icon("chevronRight",{size:19})}</button></div>
      <div class="cab-stage-caption">
        <div><span data-cab-level>${esc(catalogLevel(pick) || "")}</span><p data-cab-copy>${esc(pick.summary || "")}</p></div>
        <div class="cab-actions"><a data-cab-place href="${placeURL(pick)}">${esc(pick.city || pick.province)}地方介绍</a><a data-cab-archive href="${itemURL(pick)}">查看这份档案</a></div>
      </div>` : "<p>暂时没有可推荐的档案。</p>"}
      <span class="expo-sr" role="status" data-expo-status></span>
    </section>
    <section class="expo-home-guess cab-guess" id="home-guess" aria-label="首页猜菜挑战" data-home-guess></section>
    <section class="cab-shop-recs" id="home-shop-recs" aria-labelledby="home-shop-rec-title" data-home-shop-recs></section>
  </div>`;
}

export function mountExpoHome(root, byId) {
  const form=root.querySelector(".expo-search"), shelf=root.querySelector(".cab-shelf");
  form.addEventListener("submit", e=>{
    e.preventDefault();
    const q=form.elements.q.value.trim();
    location.hash=q ? "#atlas?" + new URLSearchParams({q}) : "#atlas";
  });
  if(!shelf) return ()=>{};
  const list = featuredDishes(byId);
  const byName=new Map(list.map(item=>[item.id,item]));
  let buttons=[...shelf.querySelectorAll("[data-card-i]")];
  let items=buttons.map(b=>byName.get(b.dataset.dishId));
  let current=Number(shelf.dataset.start)||0, frame=0, debounce=0;
  const control=new AbortController(), {signal}=control;
  const motion=()=>!matchMedia("(prefers-reduced-motion: reduce)").matches &&
    document.documentElement.dataset.backgroundMotion!=="off";
  function hydrate(i){
    const visual=buttons[i]?.querySelector(".cab-card-art"), item=items[i];
    if(visual && item && !visual.dataset.painted){visual.innerHTML=featuredArt(item);visual.dataset.painted="1";}
  }
  function place(i,announce=false,prefix="当前推荐："){
    const item=items[i];
    if(!item) return;
    if(i!==current || announce){
      buttons[current]?.setAttribute("aria-pressed","false");
      buttons[current].tabIndex=-1;
      buttons[i].tabIndex=0;
      buttons[i].setAttribute("aria-pressed","true");
      current=i;
      const a=root.querySelector("[data-cab-archive]");
      a.href=itemURL(item);a.setAttribute("aria-label","查看"+item.name+"档案");
      const pl=root.querySelector("[data-cab-place]");
      if(pl){pl.href=placeURL(item);pl.textContent=`${item.city || item.province}地方介绍`;}
      root.querySelector("[data-cab-copy]").textContent=item.summary || "";
      root.querySelector("[data-cab-level]").textContent=catalogLevel(item) || "";
      if(announce) root.querySelector("[data-expo-status]").textContent=prefix+item.name;
      store(key,item.id);
    }
    for(let offset=-2;offset<=2;offset++) hydrate(i+offset);
  }
  const centered = i => {
    const rail=shelf.getBoundingClientRect(), card=buttons[i].getBoundingClientRect();
    return shelf.scrollLeft + (card.left+card.width/2) - (rail.left+rail.width/2);
  };
  function jump(i,animate=true) {
    if(buttons.length<2) return;
    const next=(i+buttons.length)%buttons.length;
    const glide=animate && Math.abs(next-current)<3 && motion();
    place(next,true);
    shelf.scrollTo({left:centered(next),behavior:glide ? "smooth" : "instant"});
  }
  function settle(){
    let nearest=current, distance=Infinity;
    for(let i=0;i<buttons.length;i++){
      const d=Math.abs(centered(i)-shelf.scrollLeft);
      if(d<distance){distance=d;nearest=i;}
    }
    if(nearest!==current) place(nearest,true);
  }
  function onScroll(){window.clearTimeout(debounce);debounce=window.setTimeout(settle,130);}
  const move=d=>jump(current+d);
  const next=root.querySelector("[data-cab-next]"),prev=root.querySelector("[data-cab-prev]"),shuffle=root.querySelector("[data-expo-shuffle]");
  for (const b of [next,prev]) if (buttons.length<2) b.disabled=true;
  next.addEventListener("click",()=>move(1),{signal});
  prev.addEventListener("click",()=>move(-1),{signal});
  shuffle?.addEventListener("click",()=>{
    const batch=makeFeatureBatch(list,items.map(item=>item.id));
    if(!batch.length)return;
    clearTimeout(debounce);cancelAnimationFrame(frame);
    const middle=Math.floor(batch.length/2);
    const hadShelfFocus=shelf.contains(document.activeElement);
    shelf.innerHTML=batch.map((item,i)=>featuredCard(item,i,middle===i)).join("");
    buttons=[...shelf.querySelectorAll("[data-card-i]")];
    items=batch;current=middle;
    place(middle,true,`已换一批，共 ${batch.length} 道。当前推荐：`);
    shelf.scrollTo({left:centered(middle),behavior:"instant"});
    if(hadShelfFocus) buttons[middle].focus({preventScroll:true});
  },{signal});
  shelf.addEventListener("click",e=>{const card=e.target.closest("[data-card-i]");if(card)jump(Number(card.dataset.cardI));},{signal});
  shelf.addEventListener("keydown",e=>{
    const dir={ArrowLeft:-1,ArrowRight:1}[e.key];
    if(!dir) return;
    e.preventDefault();
    move(dir); buttons[current]?.focus({preventScroll:true});
  },{signal});
  shelf.addEventListener("scroll",onScroll,{signal,passive:true});
  place(current,true);
  shelf.scrollTo({left:centered(current),behavior:"instant"});
  frame=requestAnimationFrame(()=>shelf.scrollTo({left:centered(current),behavior:"instant"}));
  let width=shelf.clientWidth;
  const ro=new ResizeObserver(()=>{
    if(width===shelf.clientWidth)return;
    width=shelf.clientWidth;
    shelf.scrollTo({left:centered(current),behavior:"instant"});
  });
  ro.observe(shelf);
  return ()=>{control.abort();cancelAnimationFrame(frame);clearTimeout(debounce);ro.disconnect();};
}
