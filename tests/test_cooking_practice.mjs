import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { heatCue, missingIngredients, portionRules, stepsIn, weighedAmounts } from "../web/cooking-practice.js";
import { stepProduct } from "../web/kitchen-art.js";
import { usesHeat } from "../web/workshop-tools.js";

const data = file => JSON.parse(readFileSync(new URL("../data/" + file + ".json", import.meta.url)));
const recipes = { ...data("recipes"), ...data("cookbook") };
const workshops = data("workshops");

test("each recipe has reachable heat choices and every target can be measured through its steps", () => {
  for (const [id, steps] of Object.entries(workshops)) {
    const recipe = recipes[id];
    const measured = new Set();
    for (const step of steps) {
      const cue = heatCue(recipe, step);
      if (usesHeat(step)) assert.ok([1, 2, 3].includes(cue.level) && cue.hint, id);
      else assert.equal(cue, null, id);
      for (const name of step.ingredients) {
        for (const rule of portionRules(id, name, recipe.amounts)) measured.add(rule.id);
      }
    }
    assert.deepEqual(measured, new Set(recipe.amounts.map(item => item.id)), id);
  }
});

test("cooking preserves the names used in later transfers", () => {
  for (const [id, index, next] of [["luosifen", 1, 2], ["oil-tea", 2, 3], ["shaxian", 1, 2],
    ["duck", 0, 1], ["book-128", 1, 2], ["book-162", 3, 4]]) {
    const workshop = workshops[id];
    const food = stepProduct(id, index, { workshop }).map(name => ({ name }));
    assert.deepEqual(missingIngredients(workshop[next], food), [], id);
  }
  assert.deepEqual(missingIngredients(workshops.mapo[2], [{ name: "豆腐块", aliases: ["豆腐"] }]), ["高汤"]);
});

test("only plated batches count, in processing order, with real portion sizes", () => {
  const recipe = recipes.mapo;
  const [tofu, sauce, pepper] = recipe.amounts;
  const first = { history: [{ step: "step1", order: 1 }, { step: "step3", order: 4 }],
    raw: [{ name: "豆腐", amount: 90 }, { name: "豆腐", amount: 45 }] };
  const second = { history: [{ step: "step2", order: 2 }, { step: "step2", order: 3 }],
    raw: [{ name: "豆瓣酱", amount: 20 }] };
  assert.deepEqual(stepsIn([second, first]), ["step1", "step2", "step3"]);
  assert.deepEqual(stepsIn([first]), ["step1", "step3"]);
  assert.deepEqual(weighedAmounts(recipe, [first]), { [tofu.id]: 135, [sauce.id]: 0, [pepper.id]: 0 });
});
