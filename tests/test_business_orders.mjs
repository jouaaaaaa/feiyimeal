import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {counterShelf, practiceTicket, ticketPlate, ticketPrice} from "../web/business-orders.js";

const data = JSON.parse(readFileSync(new URL("../data/workshops.json",import.meta.url)));
test("every built-in shop can offer a recipe-specific, playable trial", () => {
  for (const steps of Object.values(data)) {
    const recipe = {workshop: steps}, order = practiceTicket(recipe);
    assert.ok(steps.some(s => s.tool === order.tool && s.action === order.action &&
      order.ingredients.every(name => s.ingredients.includes(name))));
    for (let i=0; i<6; i++) {
      const choices = counterShelf(order, recipe, i);
      assert.deepEqual([...new Set(choices)], choices);
      assert.ok(choices.length <= 4 && order.ingredients.every(name => choices.includes(name)));
    }
  }
  assert.equal(practiceTicket({workshop: []}),null);
  assert.equal(practiceTicket({workshop: [{action:"put",tool:"cup",ingredients:["茶汤"]}]}).tool,"cup");
});
test("only actually selected, prepared ticket items go to settlement", () => {
  const order = {ingredients:["茶叶","姜","蒜"], action:"pound", price:10};
  const selected = new Set(["茶叶","姜","米"]);
  assert.deepEqual(ticketPlate(order,selected,false),[]);
  assert.deepEqual(ticketPlate(order,selected,true),[["茶叶","pound"],["姜","pound"]]);
  assert.equal(ticketPrice(order,selected),6);
  assert.equal(ticketPrice(order,new Set()),0);
  assert.equal(ticketPrice(order,new Set(order.ingredients)),10);
});
