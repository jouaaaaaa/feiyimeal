import { esc } from "./common.js";
import { icon } from "./icons.js";
import { dishIllustration } from "./dish-images.js";
import { foodSprite, toolSprite } from "./kitchen-sprites.js";

export const funTabs = [
  ["overview", "玩法总览", "#fun"],
  ["kitchen", "烹饪工坊", "#kitchen"],
  ["cards", "风味卡牌", "#cards"],
];

const kitchenModes = [
  ["自由下厨", "开放工作台，食材随手拖放"],
  ["跟着学", "按步骤提示配料与手法"],
  ["开店营业", "90 秒出餐，赚积分上营业榜"],
];

const cardModes = [
  ["抽卡", "普通包与精选包，积分或次数抵扣"],
  ["卡牌图鉴", "按等级、地区翻看已收集的档案"],
  ["PK 对战", "三张卡牌战力相加定胜负"],
  ["卡牌回收", "把重复卡换成寻味积分"],
  ["排行榜", "每周一开启新一期 PK 榜"],
];

const loop = [
  ["下厨", "在烹饪工坊练手，开店营业赚寻味积分", "flame"],
  ["抽卡", "用积分或抽卡次数开包，收集非遗卡牌", "sparkles"],
  ["装配", "挑三张卡牌组成出战卡组", "grid"],
  ["对战", "匹配实力接近的对手，赢积分上排行", "compare"],
];

function kitchenArt() {
  const foods = ["豆腐", "牛肉", "辣椒", "花椒"];
  return `<div class="fun-art fun-art-kitchen" aria-hidden="true">
    <span class="fun-art-tool">${toolSprite("wok")}</span>
    <span class="fun-art-foods">${foods.map((name, i) => `<span style="--i:${i}">${foodSprite(name)}</span>`).join("")}</span>
    <span class="fun-art-plate">${toolSprite("plate")}</span>
  </div>`;
}

function cardArt(dishes) {
  const picks = dishes.slice(0, 3);
  return `<div class="fun-art fun-art-cards" aria-hidden="true">${picks.map((dish, i) =>
    `<span class="fun-art-card" style="--i:${i}"><span class="fun-art-card-face">${dishIllustration(dish)}</span></span>`).join("")}</div>`;
}

export function funShell(tab, { dishes, recipes }) {
  const cards = dishes.length * 3;
  const stats = [[dishes.length, "项非遗档案"], [recipes, "道工坊菜品"], [cards.toLocaleString("zh-CN"), "张风味卡牌"]];
  return `<div class="fun-page">
    <div class="wrap">
      <header class="fun-hero">
        <div class="fun-hero-copy">
          <p class="fun-kicker">${icon("sparkles", { size: 14 })}<span>趣味非遗</span></p>
          <h1>把非遗做成可以玩的</h1>
          <p class="subtitle">下厨练手艺、集卡认风味、打榜比战力，三种玩法从同一个入口进。</p>
          <div class="actions">
            <a class="button primary" href="#kitchen"><span>进入烹饪工坊</span>${icon("arrowRight", { size: 16 })}</a>
            <a class="button" href="#cards"><span>进入风味卡牌</span>${icon("arrowRight", { size: 16 })}</a>
          </div>
        </div>
        <dl class="fun-stats" aria-label="玩法规模">${stats.map(([value, label]) =>
          `<div><dt>${esc(label)}</dt><dd>${esc(String(value))}</dd></div>`).join("")}</dl>
      </header>
      <nav class="fun-tabs" aria-label="玩法导航">${funTabs.map(([id, label, href]) =>
        `<a href="${href}" data-fun-tab="${id}"${id === tab ? ' aria-current="page"' : ""}>${esc(label)}</a>`).join("")}</nav>
    </div>
    <section class="fun-panel" data-fun-panel></section>
  </div>`;
}

export function funOverview({ dishes, recipes, byId }) {
  const picks = ["luosifen", "mapo", "longjing"].map(id => byId.get(id)).filter(Boolean);
  const game = (key, tag, title, lead, modes, art, href, cta) => `<article class="fun-game" data-game="${key}">
    ${art}
    <div class="fun-game-copy">
      <span class="fun-game-tag">${esc(tag)}</span>
      <h2>${esc(title)}</h2>
      <p class="fun-game-lead">${esc(lead)}</p>
      <ul class="fun-game-modes">${modes.map(([name, note]) =>
        `<li><strong>${esc(name)}</strong><span>${esc(note)}</span></li>`).join("")}</ul>
      <a class="button primary" href="${href}"><span>${esc(cta)}</span>${icon("arrowRight", { size: 16 })}</a>
    </div>
  </article>`;
  return `<div class="wrap page fun-overview">
    <div class="fun-games">
      ${game("kitchen", "玩法一", "烹饪工坊",
        `${recipes} 道菜的操作演练。横屏厨房里备料、下锅、装盘，把成品端给顾客。`,
        kitchenModes, kitchenArt(), "#kitchen", "进入烹饪工坊")}
      ${game("cards", "玩法二", "风味卡牌",
        `收录 ${dishes.length} 个非遗项目的 B / A / S 卡牌，共 ${(dishes.length * 3).toLocaleString("zh-CN")} 张。集卡、装配、PK、回收一条龙。`,
        cardModes, cardArt(picks), "#cards", "进入风味卡牌")}
    </div>
    <section class="panel fun-loop" aria-labelledby="fun-loop-title">
      <h2 id="fun-loop-title">玩法怎么串起来</h2>
      <ol class="fun-loop-steps">${loop.map(([name, note, glyph], index) => `<li>
        <span class="fun-loop-index" aria-hidden="true">${index + 1}</span>
        <span class="fun-loop-icon" aria-hidden="true">${icon(glyph, { size: 18 })}</span>
        <strong>${esc(name)}</strong><span>${esc(note)}</span>
      </li>`).join("")}</ol>
    </section>
    <section class="panel fun-shortcuts" aria-labelledby="fun-shortcuts-title">
      <h2 id="fun-shortcuts-title">快捷入口</h2>
      <div class="fun-shortcut-list">
        <a class="fun-shortcut" href="#cards?tab=draw">${icon("sparkles", { size: 18 })}<span>每日签到与抽卡</span></a>
        <a class="fun-shortcut" href="#cards?tab=collection">${icon("grid", { size: 18 })}<span>卡牌图鉴</span></a>
        <a class="fun-shortcut" href="#cards?tab=rank">${icon("star", { size: 18 })}<span>PK 排行榜</span></a>
        <a class="fun-shortcut" href="#account">${icon("user", { size: 18 })}<span>我的主页与练习记录</span></a>
      </div>
    </section>
  </div>`;
}
