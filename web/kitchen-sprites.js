import { ingredientsByName, platedFoods } from "./kitchen-art.js";
import { esc } from "./common.js";

const tools = ("board plate bowl wok stockpot skillet saucepot steamer basket claypot copperpot griddle grill scale cup mixbowl " +
  "oven breadoven closedoven hangoven breadstamp mill mortar loaf mold noodleKnife noodlePress rack rolling scissors soyPress tart " +
  "teaPan tin tray jar leaf ironTea strainer ladle spatula brush chopsticks skimmer water pitcher trivet saucer").split(" ");

const classicDishes = [
  "luosifen book-439", "mapo book-103", "book-120", "book-128", "book-112", "book-387", "book-455 book-463",
  "cn-23598 book-691", "", "book-422", "book-355", "duck book-214 book-222",
  "mooncake book-514 book-522", "book-307", "longjing", "dezhou book-272",
].map(ids => ids.split(" "));
const dishTitles = [/螺蛳粉/, /麻婆豆腐/, /蚝烙/, /锅包肉/, /臭鳜鱼/, /兰州.*面/, /泡馍/, /酸汤鱼/,
  /葱油面/, /干炒牛河/, /小笼/, /烤鸭/, /月饼/, /麻花/, /龙井/, /德州扒鸡/];
const dishAtlases = [
  "guilin oil-tea shaxian cn-14668 book-137 book-145 book-153 book-162 book-170 book-179 book-187 book-195 book-203 book-231 book-239 book-247",
  "book-255 book-263 book-280 book-288 book-299 book-315 book-323 book-331 book-339 book-347 book-363 book-371 book-379 book-395 book-403 book-411",
  "book-431 book-447 book-471 book-479 book-487 book-495a book-495b book-506 book-533 book-541 book-549 book-557 book-565 book-573 book-581 book-589",
  "book-597 book-605 book-616 book-624 book-632 book-640 book-648 book-656 book-664 book-672 book-680 book-699",
].join(" ").split(" ");

function sprite(group, index, extra = "") {
  const cell = index % 16;
  return `<span class="cook-sprite ${extra}" aria-hidden="true" data-sprite="${group}-${index}"
    style="--sprite:url('/assets/kitchen-2d/${group}-${1 + Math.floor(index / 16)}.webp');--sx:${(cell % 4) * 100 / 3}%;--sy:${Math.floor(cell / 4) * 100 / 3}%"></span>`;
}

export function toolSprite(tool, extra) {
  return sprite("tools", Math.max(0, tools.indexOf(tool)), extra);
}

export function foodSprite(name, extra) {
  if (platedFoods.has(name)) return sprite("dishes", platedFoods.get(name), extra);
  if (ingredientsByName.has(name)) return sprite("ingredients", ingredientsByName.get(name), extra);
  return toolSprite("mixbowl", extra);
}

export function recipeDishSprite(id, title, recipe) {
  const dedicated = dishAtlases.indexOf(id);
  if (dedicated >= 0) return sprite("dishes", 16 + dedicated);
  const classic = classicDishes.findIndex(ids => id && ids.includes(id));
  if (classic >= 0) return sprite("dishes", classic);
  const index = dishTitles.findIndex(pattern => pattern.test(title));
  if (index >= 0) return sprite("dishes", index);
  const names = [...recipe.amounts.map(item => item.name), ...recipe.workshop.flatMap(step => step.ingredients)];
  const distinct = [...new Set(names)].slice(0, 7);
  return `<span class="cook-dish-composite" aria-hidden="true">${toolSprite("plate")}
    ${distinct.map((food, i) => `<span class="cook-dish-piece" style="--piece:${i}">${foodSprite(food)}</span>`).join("")}</span>`;
}

export function pantryTile(name, index) {
  return `<button class="cook-pantry-tile" data-counter-grab="ingredient" data-free-ingredient="${index}" type="button"
    aria-label="放入${esc(name)}">${foodSprite(name)}<span>${esc(name)}</span></button>`;
}
