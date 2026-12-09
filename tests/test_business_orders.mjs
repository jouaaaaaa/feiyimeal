import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {counterShelf, practiceTicket, techniquePuzzle, ticketPlate, ticketPrice, updateOrderStreak} from "../web/business-orders.js";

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

test("every built-in order has a sensible technique choice from its recipe", () => {
  for (const steps of Object.values(data)) {
    const orders = steps.filter(step => step.action !== "put" && step.ingredients.length);
    const candidates = orders.length ? orders : steps.filter(step => step.ingredients.length);
    for (const [i, step] of candidates.entries()) {
      const order = {...step, ingredients: [...new Set(step.ingredients)].slice(0, 3)};
      const puzzle = techniquePuzzle(order, {workshop:steps}, i);
      assert.ok(puzzle.clue);
      assert.equal(puzzle.choices.length, 2);
      assert.ok(puzzle.choices.includes(step.action));
      assert.equal(new Set(puzzle.choices).size, 2);
    }
  }
  assert.deepEqual(techniquePuzzle({action:"put", tool:"cup", ingredients:["茶汤"]}, {workshop:[]}, 0),
    {clue:"", choices:["put"]});
});

test("full-price first tries build a streak; a miss doesn't erase the best", () => {
  let score = {current:0,best:0};
  const clean = {fullPrice:true,firstTry:true};
  score = updateOrderStreak(score, clean);
  score = updateOrderStreak(score, clean);
  assert.deepEqual(score, {current:2,best:2});
  score = updateOrderStreak(score, {...clean, firstTry:false});
  assert.deepEqual(score, {current:0,best:2});
  score = updateOrderStreak(score, clean);
  assert.deepEqual(updateOrderStreak(score, {...clean, fullPrice:false}), {current:0,best:2});
});
