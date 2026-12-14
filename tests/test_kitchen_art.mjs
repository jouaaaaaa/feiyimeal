import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { ingredientsByName, platedFoods, stepProduct } from "../web/kitchen-art.js";

globalThis.matchMedia = () => ({ matches: true });
const { foodSprite, recipeDishSprite, toolSprite } = await import("../web/kitchen-sprites.js");
const data = key => JSON.parse(readFileSync(new URL("../data/" + key + ".json", import.meta.url)));
const recipes = { ...data("recipes"), ...data("cookbook") };
const workshops = data("workshops");

function checkArt(markup) {
  const path = markup.match(/url\('([^']+)'\)/)?.[1];
  assert.ok(path && existsSync(new URL("../web" + path, import.meta.url)), path);
}

test("every weighed ingredient, tool and workshop output has artwork", () => {
  const checkFood = name => {
    assert.ok(ingredientsByName.has(name) || platedFoods.has(name), name);
    checkArt(foodSprite(name));
  };
  for (const [id, workshop] of Object.entries(workshops)) {
    const recipe = { ...recipes[id], workshop };
    for (const { name } of recipe.amounts) checkFood(name);
    for (const [index, step] of workshop.entries()) {
      checkArt(toolSprite(step.tool));
      if (step.tool !== "board") assert.notEqual(toolSprite(step.tool), toolSprite("board"), step.tool);
      step.ingredients.forEach(checkFood);
      const output = stepProduct(id, index, recipe);
      if (index === workshop.length - 1) {
        assert.deepEqual(output, []);
        const dish = recipeDishSprite(id, "", recipe);
        assert.match(dish, /data-sprite="dishes-\d+"/, id);
        checkArt(dish);
      } else {
        assert.notEqual(output, step.ingredients, id + " " + step.name);
        assert.ok(output.length);
        output.forEach(checkFood);
      }
    }
  }
});

test("preparation states and finished dishes resolve separately from raw ingredients", () => {
  for (const [a, b] of [["面粉", "面团"], ["面团", "醒发面团"], ["干米粉", "熟米粉"], ["豆腐", "豆腐块"],
    ["饼皮", "包馅月饼"], ["鸭坯", "烤鸭"], ["鸡腿", "烤鸡腿"], ["豆腐", "烧好的豆腐"]]) {
    assert.notEqual(foodSprite(a), foodSprite(b));
  }
  assert.notEqual(foodSprite("自定义原料"), foodSprite("猪肉馅"));
});
