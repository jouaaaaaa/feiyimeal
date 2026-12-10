import { esc } from "./common.js";
import { icon } from "./icons.js";
import { dishIllustration } from "./dish-images.js";
import { toolSprite } from "./kitchen-sprites.js";

export const funTabs = [
  ["overview", "玩法总览", "#fun"],
  ["kitchen", "烹饪工坊", "#kitchen"],
  ["guess", "猜菜品", "#guess"],
  ["cards", "风味卡牌", "#cards"],
];

const loop = [
  ["赚积分", "开店营业或猜对非遗美食，赚寻味积分", "sparkles"],
  ["抽卡", "用积分或抽卡次数开包，收集非遗卡牌", "sparkles"],
  ["装配", "挑三张卡牌组成出战卡组", "grid"],
  ["对战", "匹配实力接近的对手，赢积分上排行", "compare"],
];

function cardArt(dishes) {
  return `<div class="fun-art fun-art-cards" aria-hidden="true">${dishes.map(dish =>
    `<span class="fun-art-card"><span class="fun-art-card-face">${dishIllustration(dish)}</span></span>`).join("")}</div>`;
}

function guessArt(dish) {
  return `<div class="fun-art fun-art-guess" aria-hidden="true">
    <span class="fun-guess-stop">${icon("mapPin", {size: 23})}<small>省</small></span>
    <span class="fun-guess-plate">${dish ? dishIllustration(dish) : toolSprite("plate")}</span>
    <span class="fun-guess-stop">${icon("search", {size: 23})}<small>猜</small></span>
  </div>`;
}

export function funShell(tab) {
  return `<div class="fun-page">
    <div class="wrap">
      ${tab === "overview" ? `<header class="ref-room-bar">
        <a href="#home" class="ref-room-back" aria-label="返回首页">${icon("chevronLeft",{size:21})}</a>
        <h1>趣味非遗</h1>
        <button type="button" data-share-play="overview" aria-label="分享玩法">${icon("share",{size:19})}</button>
      </header>` : `<nav class="fun-tabs" aria-label="玩法导航">${funTabs.map(([id,label,href]) =>
        `<a href="${href}" data-fun-tab="${id}"${id === tab ? ' aria-current="page"' : ""}>${esc(label)}</a>`).join("")}</nav>`}
    </div>
    <section class="fun-panel" data-fun-panel></section>
  </div>`;
}

export function funOverview(byId) {
  const picks = ["luosifen", "mapo", "longjing"].map(id => byId.get(id)).filter(Boolean);
  const game = (key, title, lead, art, href, label) => `<article class="fun-game hall-program" data-game="${key}">
    ${art}
    <div class="fun-game-copy">
      <div><h3 id="fun-game-${key}">${esc(title)}</h3><p>${esc(lead)}</p>
        <div class="hall-program-actions"><a class="button primary" href="${href}" aria-label="${esc(label)}">${esc(label)}</a>
        <button class="button" type="button" data-share-play="${key}" aria-label="分享${esc(title)}">${icon("share", { size: 16 })}</button></div>
      </div>
    </div>
  </article>`;
  return `<div class="wrap page fun-overview museum-play">
    <section class="expo-play-lead" aria-labelledby="expo-play-title">
      <div><p class="expo-eyebrow">寻味游乐场</p><h2 id="expo-play-title">把手艺，玩一遍。</h2>
      <p>跟着师傅学做菜，凭线索猜风味，或把喜欢的美食收进卡册。</p></div>
      <img src="/assets/mascot-chibi.webp" width="150" height="150" alt="" decoding="async">
    </section>
    <section class="fun-shortcuts" aria-labelledby="fun-shortcuts-title">
      <h2 id="fun-shortcuts-title">快捷入口</h2>
      <div class="fun-shortcut-list">
        <a class="fun-shortcut" href="#cards?tab=draw">${icon("sparkles", { size: 18 })}<span>每日签到与抽卡</span></a>
        <a class="fun-shortcut" href="#cards?tab=collection">${icon("grid", { size: 18 })}<span>卡牌图鉴</span></a>
        <a class="fun-shortcut" href="#cards?tab=rank">${icon("star", { size: 18 })}<span>PK 排行榜</span></a>
        <a class="fun-shortcut" href="#account?tab=history">${icon("user", { size: 18 })}<span>我的练习记录</span></a>
      </div>
    </section>
    <section class="hall-program-board" aria-labelledby="hall-program-title">
      <header class="museum-play-heading"><h2 id="hall-program-title">玩法清单</h2><a href="#account?tab=history" class="text-link">练习记录</a></header>
      <div class="ref-program-tabs" data-program-filters role="group" aria-label="筛选玩法">
        ${[["all","全部"],["kitchen","学做菜"],["guess","猜菜品"],["cards","集卡对战"]].map(([key,label],i)=>`<button type="button" data-program-filter="${key}" aria-pressed="${i===0}">${label}</button>`).join("")}
      </div>
      <div class="fun-games">
        ${game("kitchen", "烹饪工坊", "跟着提示学一道菜，或开店练习备料与出餐。", `<figure class="museum-workshop-picture"><img src="/assets/kitchen-counter-room.webp" width="768" height="512" alt="" loading="lazy" decoding="async"></figure>`, "#kitchen","进入工坊")}
        ${game("guess", "猜菜品", "根据地名、食材和做法猜一道菜。", guessArt(picks[0]), "#guess","开始猜菜")}
        ${game("cards", "风味卡牌", "收集地方美食，配成牌组去对战。", cardArt(picks), "#cards","打开卡册")}
      </div>
    </section>
    <section class="fun-loop" aria-labelledby="fun-loop-title">
      <h2 id="fun-loop-title">从厨房到牌桌</h2>
      <ol class="fun-loop-steps">${loop.map(([name, note, glyph]) => `<li>
        <span class="fun-loop-icon" aria-hidden="true">${icon(glyph, { size: 18 })}</span>
        <strong>${esc(name)}</strong><span>${esc(note)}</span>
      </li>`).join("")}</ol>
    </section>
  </div>`;
}
