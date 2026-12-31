import { api, esc } from "./common.js";

const signs = [
  ["中凶", 2, "且歇一刻", "今天不赶路，留点时间慢慢喝一盏茶。"],
  ["小凶", 3, "稳一点走", "先做一道熟悉的小菜，新的口味留到下一顿。"],
  ["平", 4, "寻常有味", "不必远行，换一种吃法，也能认出家常里的手艺。"],
  ["小吉", 6, "宜尝新味", "不妨挑一道没吃过的地方美食，先从它的故事读起。"],
  ["大吉", 8, "百味来朝", "今日宜开桌，把刚发现的一味分享给想见的人。"],
];
const stamps = [
  ["home", "初逢", "寻味首页", "#home"], ["map","踏遍","美食地图","#map"],
  ["atlas","阅卷","美食图谱","#atlas"], ["dish","识味","非遗档案","#dish/luosifen"],
  ["fun","开玩","趣味非遗","#fun"], ["kitchen","点灶","烹饪工坊","#kitchen"],
  ["cook","学艺","烹饪关卡","#cook/longjing"], ["guess","解谜","猜菜品","#guess"],
  ["cards","集卡","风味卡牌","#cards"], ["contribute","记源","档案投稿","#contribute"],
  ["coverage","辨录","名录范围","#coverage"],
];
const pageNames = ["卷一 · 初入山河", "卷二 · 寻味动手", "卷三 · 记下出处"];
const keys = new Set(stamps.map(s=>s[0]));
const pageSize=4;
const passportKey="xunwei-dragon-passport-book-v1";
const legacyKey="xunwei-dragon-passport-v1";
const calendar=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"});
const claims = new Map();
export function beijingDay(date=new Date()) {
  const parts=Object.fromEntries(calendar.formatToParts(date).map(({type,value})=>[type,value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function read(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function write(key,value) {
  try { localStorage.setItem(key,JSON.stringify(value)); } catch { /* private storage unavailable */ }
}
const safeDate = date => typeof date==="string" && /^\d{4}-\d{2}-\d{2}$/.test(date);
const bookMemory = new Map();
let activeUser = null;
function book() {
  const result=new Map(bookMemory);
  const old=read(legacyKey);
  if (Array.isArray(old)) for(const k of old) if(keys.has(k) && !result.has(k)) result.set(k,"legacy");
  const current=read(passportKey);
  if (current && !Array.isArray(current) && typeof current==="object") {
    for(const [k,date] of Object.entries(current)) if(keys.has(k) && safeDate(date)) result.set(k,date);
  }
  return result;
}
function enter(route) {
  if (!keys.has(route)) return;
  const saved=book();
  if(saved.has(route)) return;
  const today=beijingDay();
  bookMemory.set(route,today);
  write(passportKey,Object.fromEntries([...saved,[route,today]].filter(([,v])=>safeDate(v))));
}

export function visitLedger(main, route, user) {
  activeUser = user ?? null;
  const current=route==="dish" && !main.querySelector(".dish-detail-page") ||
    route==="cook" && !main.querySelector(".cook-overview") ? "" : route;
  enter(current);
  let stop=()=>{};
  if(current==="home") stop=mountFortune(main,user);
  if(current==="account") mountAccountBook(main);
  return stop;
}

function openBook(trigger) {
  if(document.querySelector(".travel-ledger-dialog")) return;
  let page=0;
  const dialog=document.createElement("dialog");
  dialog.className="travel-ledger-dialog";
  dialog.setAttribute("aria-labelledby","travel-ledger-title");
  dialog.innerHTML=`<div class="travel-ledger-cover"><div><p>寻味非遗 · 山河风味</p><h2 id="travel-ledger-title">寻味通关文牒</h2></div>
    <span class="dragon-mini" data-dragon="seal" aria-hidden="true"></span>
    <button class="button ledger-close" type="button" aria-label="合上文牒">合上</button></div>
    <div class="ledger-pages"><div class="ledger-page"><header><h3 data-ledger-title></h3><span data-ledger-count></span></header>
      <ol class="ledger-grid" data-ledger-grid></ol>
      <p class="ledger-note">打开对应页面即可落章。印章保存在本机，集齐全部 ${stamps.length} 关即可导出古风通关文牒。</p></div></div>
    <div class="ledger-export-bar" data-ledger-export-bar>
      <p class="ledger-export-hint" data-ledger-export-hint></p>
      <button class="button ledger-export-btn" type="button" data-ledger-export disabled>通关后导出文牒</button>
    </div>
    <div class="ledger-nav"><button class="button" type="button" data-ledger-prev>上一卷</button>
      <span role="status" data-ledger-page></span><button class="button" type="button" data-ledger-next>下一卷</button></div>`;
  const $=s=>dialog.querySelector(s);
  function paint() {
    const state=book();
    const completed=state.size>=stamps.length;
    $("[data-ledger-title]").textContent=pageNames[page];
    $("[data-ledger-count]").textContent=`已盖 ${state.size} / ${stamps.length}`;
    $("[data-ledger-page]").textContent=`第 ${page+1} / ${pageNames.length} 卷`;
    $("[data-ledger-prev]").disabled=page===0;
    $("[data-ledger-next]").disabled=page===pageNames.length-1;
    $("[data-ledger-export-bar]").classList.toggle("is-complete",completed);
    const exportBtn=$("[data-ledger-export]");
    exportBtn.disabled=!completed;
    exportBtn.textContent=completed ? "导出古风通关文牒" : `还差 ${stamps.length-state.size} 关解锁导出`;
    $("[data-ledger-export-hint]").textContent=completed
      ? "恭喜通关！已集齐全部十一关印章，可导出带二维码的古风通关文牒长卷。"
      : `已集 ${state.size} / ${stamps.length} 枚印章，全卷落章后解锁古风通关文牒图片导出。`;
    $("[data-ledger-grid]").innerHTML=stamps.slice(page*pageSize,(page+1)*pageSize).map(([id,label,place,url],i)=>{
      const date=state.get(id);
      return `<li class="ledger-stop${date ? " is-stamped" : ""}"><a href="${url}">
        <div class="ledger-seal" aria-hidden="true"><span>${label}</span></div>
        <span class="ledger-stop-no">第 ${page*pageSize+i+1} 关</span>
        <strong>${place}</strong><small>${date==="legacy" ? "旧章已收" : date || "待落章"}</small>
      </a></li>`;
    }).join("");
  }
  $("[data-ledger-prev]").onclick=()=>{if(page>0){page--;paint();if(page===0)$("[data-ledger-next]").focus();}};
  $("[data-ledger-next]").onclick=()=>{if(page<pageNames.length-1){page++;paint();if(page===pageNames.length-1)$("[data-ledger-prev]").focus();}};
  $("[data-ledger-export]").onclick=async()=>{
    const state=book();
    if(state.size<stamps.length) return;
    const btn=$("[data-ledger-export]");
    const { openLedgerExport, ledgerCompletionDate } = await import("./ledger-poster.js");
    openLedgerExport({ stamps, state, user: activeUser, completedDay: ledgerCompletionDate(state, beijingDay()), trigger: btn });
  };
  $(".ledger-close").onclick=()=>dialog.close();
  dialog.addEventListener("click",event=>{if(event.target.closest(".ledger-stop a")) dialog.close();});
  const leave=()=>{
    if(dialog.open) dialog.close();
    const exp=document.querySelector(".ledger-export-dialog");
    if(exp?.open) exp.close();
  };
  window.addEventListener("hashchange",leave);
  dialog.addEventListener("close",()=>{window.removeEventListener("hashchange",leave);dialog.remove();if(trigger.isConnected) trigger.focus({preventScroll:true});},{once:true});
  paint();document.body.append(dialog);dialog.showModal();
}
function bookButton() {
  const button=document.createElement("button");
  button.type="button";
  button.className="ledger-open";
  button.setAttribute("aria-haspopup","dialog");
  button.innerHTML='<i aria-hidden="true">牒</i><span>通关文牒</span>';
  button.addEventListener("click",()=>openBook(button));
  return button;
}
function mountAccountBook(main) {
  const slot=main.querySelector(".folio-cover-links");
  if(slot && !slot.querySelector(".ledger-open")) slot.append(bookButton());
}

function localFortune(draw) {
  const day=beijingDay();
  const key="xunwei-guest-fortune-v1";
  let today=read(key) ?? claims.get(key);
  if(today?.day!==day || !Number.isInteger(today.index) || !signs[today.index]) {
    today=null;
    if(draw) {
      today={day,index:Math.floor(Math.random()*signs.length)};
      claims.set(key,today);write(key,today);
    }
  }
  return {day,fortune:today ? {index:today.index,grade:signs[today.index][0],points:signs[today.index][1]} : null};
}

// Keep the existing mobile DOM order. On a fine-pointer desktop the same
// controls move into two independent stacks; a long fortune can't resize
// the cabinet-to-quiz spacing.
function mountDesktopHomeColumns(main, fortune) {
  const home = main.querySelector(".cab-home");
  const shortcuts = home?.querySelector(".cab-quick-rail");
  const cabinet = home?.querySelector(".cab-stage");
  const quiz = home?.querySelector(".cab-guess");
  const shopRecs = home?.querySelector(".cab-shop-recs");
  if (!shortcuts || !cabinet || !quiz || fortune.parentElement !== home) return () => {};
  const desktop = window.matchMedia("(min-width: 1080px) and (hover: hover) and (pointer: fine)");
  let sidebar, content;
  function align() {
    if (!home.isConnected || desktop.matches === Boolean(sidebar)) return;
    const active = document.activeElement;
    if (desktop.matches) {
      sidebar = document.createElement("aside");
      sidebar.className = "cab-home-sidebar";
      sidebar.setAttribute("aria-label", "寻味快捷入口与每日风味签");
      content = document.createElement("div");
      content.className = "cab-home-main";
      home.append(sidebar, content);
      sidebar.append(shortcuts, fortune);
      content.append(cabinet, quiz);
      if (shopRecs) content.append(shopRecs);
    } else {
      home.append(shortcuts, cabinet, fortune, quiz);
      if (shopRecs) home.append(shopRecs);
      sidebar.remove();
      content.remove();
      sidebar = content = undefined;
    }
    if (active?.isConnected && home.contains(active) && document.activeElement !== active)
      active.focus({preventScroll:true});
  }
  desktop.addEventListener("change", align);
  align();
  return () => desktop.removeEventListener("change", align);
}

function mountFortune(main,user) {
  if(main.querySelector(".daily-fortune")) return ()=>{};
  const node=document.createElement("section");
  node.className="daily-fortune";
  node.setAttribute("aria-labelledby","daily-fortune-title");
  node.innerHTML=`<div class="fortune-label"><span class="fortune-seal" aria-hidden="true">签</span>
    <div><p>山河风物 · 每日一签</p><h2 id="daily-fortune-title">今日风味签</h2><small data-fortune-day></small></div>
    <span class="dragon-mini" data-dragon="fortune" aria-hidden="true"></span>
    </div><p class="fortune-preface">${user ? "每天一签，抽到哪一等都送积分。" : "游客可以抽签，登录后才能领取寻味积分。"}</p>
    <article class="fortune-result" data-fortune-result hidden></article><p class="fortune-status" role="status"></p>
    <div class="fortune-actions"><button type="button" class="button" data-fortune-draw>抽今日签</button></div>
    <p class="fortune-note">按北京时间每日更新。签文仅供娱乐。</p>`;
  const anchor=main.querySelector(".cab-stage");
  if(anchor) anchor.after(node); else (main.firstElementChild ?? main).append(node);
  const detachColumns = mountDesktopHomeColumns(main, node);
  const row=node.querySelector(".fortune-actions");
  row.append(bookButton());
  const button=node.querySelector("[data-fortune-draw]");
  const result=node.querySelector("[data-fortune-result]");
  const status=node.querySelector(".fortune-status");
  const preface=node.querySelector(".fortune-preface");
  let sequence=0, persistedDay="", busy=false;
  const isLocal=!user;
  const setDate=day=>{node.querySelector("[data-fortune-day]").textContent=safeDate(day) ? `${day.replaceAll("-","·")}  北京时间` : "";};
  function paint(data) {
    setDate(data.day);
    const f=data.fortune;
    const sign=Number.isInteger(f?.index) ? signs[f.index] : null;
    persistedDay=data.day;
    button.disabled=!!sign;
    button.textContent=sign ? "今日已抽" : "抽今日签";
    result.hidden=!sign;
    node.querySelector("[data-dragon]").dataset.dragon=sign ? "lantern" : "fortune";
    preface.hidden=!!sign;
    if(!sign) {result.replaceChildren();return;}
    const award=user ?
      `+${Number(f.points)} 寻味积分` : "游客体验 · 未发放积分";
    result.dataset.grade=f.index;
    result.innerHTML=`<div class="fortune-result-head"><strong>${sign[0]}</strong><span>${esc(award)}</span></div>
      <div><h3>${sign[2]}</h3><p>${sign[3]}</p>
      ${!isLocal ? '<a class="fortune-wallet" href="#cards?tab=market">去看积分</a>' : !user ?
        '<a class="fortune-wallet" href="#login?return=%23home">登录领取当日账号签</a>' : ""}</div>`;
  }
  async function synchronize(draw=false, quiet=false) {
    if(busy || !node.isConnected) return;
    busy=true;
    const token=++sequence;
    button.disabled=true;
    if(!quiet) status.textContent=draw ? "正在开签…" : "";
    try {
      const data=isLocal ? localFortune(draw) : await api("/api/fortune",draw ? {} : undefined);
      if(token!==sequence || !node.isConnected) return;
      paint(data);
      if(draw && data.fortune) status.textContent=signs[data.fortune.index]?.[0] ? `今日签已揭晓：${signs[data.fortune.index][0]}。` : "";
    } catch(error) {
      if(token!==sequence || !node.isConnected) return;
      button.disabled=false;
      status.textContent=error.message || "签筒暂时不可用，请再试一次。";
    } finally {busy=false;}
  }
  function refresh() {
    if(persistedDay!==beijingDay() && !document.hidden) synchronize(false,true);
  }
  const onStorage = event=>{if(isLocal && event.key==="xunwei-guest-fortune-v1") synchronize(false,true);};
  button.addEventListener("click",()=>synchronize(true));
  window.addEventListener("focus",refresh);
  window.addEventListener("storage",onStorage);
  document.addEventListener("visibilitychange",refresh);
  const clock=setInterval(refresh,30000);
  setDate(beijingDay());
  synchronize();
  return ()=>{detachColumns();sequence++;clearInterval(clock);window.removeEventListener("focus",refresh);window.removeEventListener("storage",onStorage);document.removeEventListener("visibilitychange",refresh);};
}
