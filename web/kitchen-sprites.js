import { esc } from "./common.js";

const tools = ("board plate bowl wok stockpot skillet saucepot steamer basket claypot copperpot griddle grill scale cup mixbowl " +
  "oven breadoven closedoven hangoven breadstamp mill mortar loaf mold noodleKnife noodlePress rack rolling scissors soyPress tart " +
  "teaPan tin tray jar leaf ironTea strainer ladle spatula brush chopsticks skimmer water pitcher trivet saucer").split(" ");

const foods = [
  /笋/, /菇|口蘑/, /辣椒/, /蒜/, /姜/, /葱|韭菜/, /香菜|配菜/, /豆腐|豆脑|豆花|豆皮|腐竹|腐乳/,
  /木耳/, /米粉|河粉|米线|红薯粉/, /面条|拉面|刀削面|碱水面|蒿子面|葱油面|猫耳朵/, /面粉|淀粉|籽粉|石膏|酵母|蓬灰/,
  /面团|醒面|面剂|面筋|面糊|挞液/, /糯米|炒米|米粒/, /蛋/, /花生|果仁|核桃/,
  /牛肉|牛腱/, /猪|五花|火腿|肘|里脊|肉片|烧肉|熏肉|锅包肉|蹄筋/, /鸡腿|三黄鸡|扒鸡|鸡坯|烤鸡|鸭|^鸡$/,
  /羊/, /鱼/, /螺/, /海参|蟹|蚝|牡蛎|鲍鱼|海味/, /豆|豌豆/,
  /茶叶|干茶|茶汤|茶料|青锅叶|龙井|油茶/, /白菜|菜叶|菜头|素什锦/, /老抽|生抽|酱油|卤水|卤汁|酒|醋|鱼露|糖色|糖水|蜂蜜/,
  /油|黄油/, /辣油|辣汁|豆瓣|甜面酱|浇头|黄酱|酱汁|蘸料|辣椒料|调味料|调料/,
  /清水|泉水|热水|开水|温水|盐卤|枧水|高汤|清汤|骨汤|卤汤|螺蛳汤|汤汁|老汤|^水$|酸汤/, /酸豆角|泡菜|酱菜|榨菜|梅干菜/,
  /八角|香料|花椒|胡椒粉|姜黄粉|可可粉|芝麻|木姜子/,
  /面皮|饼皮|锅叶|面张|挞皮|[包饨麦笼]皮/, /汤包|笼包|烧麦|扁肉|蛋饺|馄饨/, /饼|馕|馍|麻花|蛋挞|花馍/,
  /粽叶|荷叶$|包裹用叶/, /粽子|肉粽/, /月饼|莲蓉|巴哈利/, /粉丝|粉条/, /奶|豆浆|椰浆/,
  /红枣|红豆|葡萄干/, /白糖|冰糖|细砂糖|^糖$|^盐$/, /胡萝卜/, /番茄/, /萝卜/, /黄瓜/, /豆芽/, /馅|肉臊|肉末|烩料/,
];
const foodPriority = [29, 30, 37, 36, 35, 32, 38, 39, 34, 33, 40, 46, 42, 45, 44, 43, 28, 41,
  24, 22, 21, 20, 19, 18, 14, 16, 17, 47, 12, 11, 10, 9, 8, 7, 23, 0, 1, 15, 4, 3, 5, 6, 2, 25, 26, 27, 31, 13];
const dishTitles = [/螺蛳粉/, /麻婆豆腐/, /蚝烙/, /锅包肉/, /臭鳜鱼/, /兰州.*面/, /泡馍/, /酸汤鱼/,
  /葱油面/, /干炒牛河/, /小笼/, /烤鸭/, /月饼/, /麻花/, /龙井/, /德州扒鸡/];
const dishAtlases = [
  "guilin oil-tea shaxian cn-14668 book-137 book-145 book-153 book-162 book-170 book-179 book-187 book-195 book-203 book-231 book-239 book-247",
  "book-255 book-263 book-280 book-288 book-299 book-315 book-323 book-331 book-339 book-347 book-363 book-371 book-379 book-395 book-403 book-411",
  "book-431 book-447 book-471 book-479 book-487 book-495a book-495b book-506 book-533 book-541 book-549 book-557 book-565 book-573 book-581 book-589",
  "book-597 book-605 book-616 book-624 book-632 book-640 book-648 book-656 book-664 book-672 book-680 book-699",
].join(" ").split(" ");

function foodIndex(name) {
  return foodPriority.find(index => foods[index].test(name)) ?? 47;
}

function sprite(group, index, extra = "") {
  const cell = index % 16;
  return `<span class="cook-sprite ${extra}" aria-hidden="true"
    style="--sprite:url('/assets/kitchen-2d/${group}-${1 + Math.floor(index / 16)}.webp');--sx:${(cell % 4) * 100 / 3}%;--sy:${Math.floor(cell / 4) * 100 / 3}%"></span>`;
}

export function toolSprite(tool, extra) {
  return sprite("tools", Math.max(0, tools.indexOf(tool)), extra);
}

export function foodSprite(name, extra) {
  return sprite("ingredients", foodIndex(name), extra);
}

export function recipeDishSprite(id, title, recipe) {
  const dedicated = dishAtlases.indexOf(id);
  if (dedicated >= 0) return sprite("dishes", 16 + dedicated);
  const index = dishTitles.findIndex(pattern => pattern.test(title));
  if (index >= 0) return sprite("dishes", index);
  const names = [...recipe.amounts.map(item => item.name), ...recipe.workshop.flatMap(step => step.ingredients)];
  const distinct = [...new Set(names.map(foodIndex))].slice(0, 7);
  return `<span class="cook-dish-composite" aria-hidden="true">${toolSprite("plate")}
    ${distinct.map((food, i) => `<span class="cook-dish-piece" style="--piece:${i}">${sprite("ingredients", food)}</span>`).join("")}</span>`;
}

export function pantryTile(name, index) {
  return `<button class="cook-pantry-tile" data-counter-grab="ingredient" data-free-ingredient="${index}" type="button"
    aria-label="放入${esc(name)}">${foodSprite(name)}<span>${esc(name)}</span></button>`;
}
