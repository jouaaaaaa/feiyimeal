import { usesHeat } from "./workshop-tools.js";

// These are practice settings, not cooking temperatures. Prefer the recipe's
// authored cue when it describes this action, even if the two lists differ in length.
export function heatCue(recipe, step) {
  if (!usesHeat(step)) return null;
  const [pattern, fallback, hint] = ({
    simmer: [/文火|慢炖|慢火|煨|焖|熬|煮制/, 1, "让汤面保持小泡"],
    boil: [/烫|煮|沸/, 3, "水开后再下料"],
    fry: [/炸|煎|上色/, 2, "观察表面颜色"],
    flip: [/炒|翻|煸/, 2, "勤翻动，受热更均匀"],
    bake: [/烤|烘/, 2, "看边缘的上色情况"],
    steam: [/蒸/, 3, "保持蒸汽充足"],
    shake: [/杀青/, 3, "抖散茶叶，带走水汽"],
    press: [/整形|压扁/, 2, "边压边理顺叶片"],
  })[step.action] ?? [/加热/, 2, "留意受热变化"];
  const cue = recipe.heat?.find(rule => pattern.test(rule.name));
  const level = /文火|慢焖|慢炖/.test(step.name) ? 1 : /煮开|烧开/.test(step.name) ? 3 : cue?.level ?? fallback;
  return { level, hint: cue?.level === level ? cue.name : hint };
}

export function missingIngredients(step, portions) {
  const available = new Set(portions.flatMap(piece => [piece.name, ...(piece.aliases ?? [])]));
  return step.ingredients.filter(name => !available.has(name));
}

// A step travels with its food. Discarded batches and other pots must not
// contribute steps to the plate that the player actually serves.
export function stepsIn(portions) {
  const events = portions.flatMap(piece => piece.history ?? []).sort((a, b) => a.order - b.order);
  return [...new Set(events.map(event => event.step))];
}

export function weighedAmounts(recipe, portions) {
  const raw = portions.flatMap(piece => piece.raw);
  return Object.fromEntries(recipe.amounts.map(item => {
    const quantity = raw.reduce((sum, part) => sum + (part.name === item.name ? part.amount : 0), 0);
    return [item.id, Math.min(item.max, quantity)];
  }));
}

// Some lessons start with prepared ingredients. The recipe lists their raw
// weights separately. Carry those weights once, when the player takes the batch.
const preparedWeights = {
  "book-112": { 预制鳜鱼: ["鲜鳜鱼", "盐", "花椒"] },
  "book-120": { 鸡蛋液: ["鸡蛋"] },
  "book-128": { 胡萝卜姜葱丝: ["胡萝卜丝、姜丝、葱丝"] },
  "book-179": { 葱段姜片: ["葱段、姜片"] },
  "book-231": { 羊肉: ["手切羊肉片"] },
  "book-239": { 黄酱: ["黄酱", "盐"] },
  "book-247": { 面粉面团: ["面粉"] },
  "book-280": { 姜片葱段: ["姜片、葱段"] },
  "book-288": { 整羊坯: ["整羊"] },
  "book-347": { 面粉面团: ["面粉"] },
  "book-355": { 精面粉面团: ["精面粉"] },
  "book-371": { 面粉酵母面团: ["面粉", "酵母"] },
  "book-447": { 预备肉片: ["生肉片"] },
  "book-471": { 面粉和成的面团: ["面粉"] },
  "book-479": { 木耳黄花菜胡萝卜粉条: ["木耳、黄花菜、胡萝卜、粉条"] },
  "book-487": { 预处理豆腐: ["豆腐"] },
  "book-533": { 牛腱子肉: ["牛腱子肉", "盐"] },
  "book-557": { 金华猪后腿: ['金华"两头乌"猪后腿'] },
  "book-581": { 大白菜模型: ["大白菜"] },
  "book-632": { 泡好的黄豆: ["黄豆"], 石膏点浆液: ["石膏"] },
  "book-656": { 黑豆: ["黑豆", "盐", "白酒"] },
  "book-664": { 黑豆: ["黑豆", "白酒"] },
  "book-672": { 调味料: ["盐", "辣椒粉", "花椒"] },
  "book-680": { 二荆条辣椒: ["二荆条辣椒", "盐"] },
};

export function portionRules(dishId, name, amounts) {
  const names = preparedWeights[dishId]?.[name];
  return amounts.filter(item => Array.isArray(names) ? names.includes(item.name) : name === item.name);
}
