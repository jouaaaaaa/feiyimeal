import { esc } from "./common.js";
import { icon } from "./icons.js";
import { dishIllustration } from "./dish-images.js";
import { foodSprite, toolSprite } from "./kitchen-sprites.js";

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

function kitchenArt() {
  const foods = ["豆腐", "牛肉", "辣椒", "花椒"];
  return `<div class="fun-art fun-art-kitchen" aria-hidden="true">
    <div class="fun-art-counter">
      <span class="fun-art-tool">${toolSprite("wok")}</span>
      <span class="fun-art-foods">${foods.map(name => `<span>${foodSprite(name)}</span>`).join("")}</span>
      <span class="fun-art-plate">${toolSprite("plate")}</span>
    </div>
  </div>`;
}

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
      ${tab === "overview" ? `<header class="fun-hero">
        <h1>趣味非遗</h1>
        <p>下厨学手艺，猜菜、集卡寻风味。</p>
        <button class="button fun-hero-share" type="button" data-share-play="overview">${icon("share", { size: 16 })} 分享玩法</button>
      </header>` : ""}
      <nav class="fun-tabs" aria-label="玩法导航">${funTabs.map(([id, label, href]) =>
        `<a href="${href}" data-fun-tab="${id}"${id === tab ? ' aria-current="page"' : ""}>${esc(label)}</a>`).join("")}</nav>
    </div>
    <section class="fun-panel" data-fun-panel></section>
  </div>`;
}

export function funOverview(byId) {
  const picks = ["luosifen", "mapo", "longjing"].map(id => byId.get(id)).filter(Boolean);
  const game = (key, title, lead, art, href) => `<article class="fun-game" data-game="${key}">
    <a class="fun-game-link" href="${href}" aria-labelledby="fun-game-${key}">
      ${art}
      <div class="fun-game-copy">
        <div><h2 id="fun-game-${key}">${esc(title)}</h2><p>${esc(lead)}</p></div>
        <span class="fun-game-arrow" aria-hidden="true">${icon("arrowRight", { size: 18 })}</span>
      </div>
    </a>
    <div class="fun-game-actions"><button class="button" type="button" data-share-play="${key}">
      ${icon("share", { size: 16 })} 分享${esc(title)}</button></div>
  </article>`;
  return `<div class="wrap page fun-overview">
    <div class="fun-games">
      ${game("kitchen", "烹饪工坊", "自由备料下厨，也可以跟着提示学做菜。开店给顾客出餐，赚取寻味积分。", kitchenArt(), "#kitchen")}
      ${game("guess", "猜菜品", "看地点、食材和技法，从三个选项里认出非遗美食。登录答对可赚积分。", guessArt(picks[0]), "#guess")}
      ${game("cards", "风味卡牌", "抽取各地美食卡牌，搭配卡组迎战对手。重复卡可以出售换取积分。", cardArt(picks), "#cards")}
    </div>
    <section class="fun-loop" aria-labelledby="fun-loop-title">
      <h2 id="fun-loop-title">从厨房到牌桌</h2>
      <ol class="fun-loop-steps">${loop.map(([name, note, glyph]) => `<li>
        <span class="fun-loop-icon" aria-hidden="true">${icon(glyph, { size: 18 })}</span>
        <strong>${esc(name)}</strong><span>${esc(note)}</span>
      </li>`).join("")}</ol>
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
  </div>`;
}
