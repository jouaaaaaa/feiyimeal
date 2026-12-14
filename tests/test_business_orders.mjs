import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {counterShelf, practiceTicket, techniquePuzzle, ticketPlate, ticketPrice, updateOrderStreak} from "../web/business-orders.js";
import {advance, customers, isDone, openDay, operate, panPhase} from "../web/shop-day.js";

const shop = {
  plan: {capacity: 3, cookMs: 2400, prices: [10, 8, 9], duration: 180000},
  orders: [{at: 0, item: 0, risk: true, patience: 21000}, {at: 4500, item: 1, patience: 18000}],
  owned: [], revision: "day1",
};

test("手动装盘，送错餐保留成品，回收恢复库存", () => {
  const day = openDay(shop);
  operate(day, "pick", 1);
  operate(day, "cook");
  assert.ok(operate(day, "pack"));
  advance(day, 2400);
  operate(day, "pack");
  operate(day, "serve", 0);
  assert.deepEqual([day.tray, day.lost, day.sold, day.pending], [1, 1, 0, 0]);
  operate(day, "clear");
  assert.deepEqual(day.stock, [3,3,3]);
  operate(day, "invite", 1);
  assert.equal(customers(day)[0].id, 1);
  advance(day, 21000);
  assert.equal(day.lost, 2);
  assert.ok(isDone(day));
});

test("恢复时保留柜台金币与小偷倒计时，赶走小偷后仍需收款", () => {
  const shift = {...shop, owned: ["start","pack"]};
  const day = openDay(shift);
  operate(day, "pick", 0);
  advance(day, 2500);
  operate(day, "serve", 0);
  advance(day, 5000);
  const copy = openDay(shift, {id: shift.revision, elapsed: day.now, events: day.events});
  assert.deepEqual(copy, day);
  advance(copy, 9000);
  assert.deepEqual([copy.pending, copy.stolen, copy.revenue], [0, 10, 0]);
  operate(day, "guard");
  advance(day, 10000);
  assert.equal(day.revenue, 0);
  operate(day, "cash");
  assert.equal(day.revenue, 10);
});

test("装盘机等待空盘，伙计自动收钱补货", () => {
  const day = openDay({...shop, plan: {...shop.plan, capacity: 1}, owned: ["start","pack","cashier","restock"]});
  operate(day, "pick", 0);
  advance(day, 2600);
  operate(day, "pick", 1);
  advance(day, 5200);
  assert.deepEqual([day.pan, day.tray], [1, 0]);
  operate(day, "serve", 0);
  assert.deepEqual([day.pan, day.tray], [null, 1]);
  operate(day, "serve", 1);
  assert.deepEqual([day.pending, day.threat, day.revenue, day.sold], [0, null, 18, 2]);
  assert.deepEqual(day.stock, [1,1,1]);
  assert.ok(isDone(day));
});

const staged = {...shop, plan: {...shop.plan, slots: 2, prepMs: 1100, finishMs: 1050, cookMs: 2750}};

test("三段制作不能跳过备料或收尾，成品可存取并在暂停后恢复", () => {
  const day = openDay(staged);
  assert.ok(operate(day, "shelve", 0));
  operate(day, "pick", 0);
  assert.equal(panPhase(day).action, "preparing");
  assert.ok(operate(day, "cook"));
  advance(day, 1100);
  assert.equal(operate(day, "cook"), "");
  assert.ok(operate(day, "season"));
  advance(day, 3850);
  assert.equal(panPhase(day).action, "season");
  assert.ok(operate(day, "pack"));
  assert.equal(operate(day, "season"), "");
  advance(day, 4899);
  assert.ok(operate(day, "pack"));
  advance(day, 4900);
  assert.equal(operate(day, "pack"), "");
  assert.ok(operate(day, "shelve", 2));
  assert.equal(operate(day, "shelve", 0), "");
  assert.deepEqual(day.shelf, [0, null]);
  assert.equal(day.tray, null);
  const restored = openDay(staged, {id: staged.revision, events: day.events, elapsed: 4900});
  assert.deepEqual(restored, day);
  operate(restored, "shelve", 0);
  operate(restored, "serve", 0);
  assert.equal(restored.sold, 1);
  assert.deepEqual(restored.shelf, [null, null]);
});

test("自动化不会跳过制作时间，成品区换盘不会复制菜品", () => {
  const shift = {...staged, owned: ["chef", "start", "pack"], plan: {...staged.plan, safeMs: 6500, slots: 3}};
  const day = openDay(shift);
  operate(day, "pick", 0);
  advance(day, 1200);
  assert.equal(panPhase(day).action, "cooking");
  advance(day, 4899);
  assert.equal(panPhase(day).action, "finishing");
  assert.equal(day.tray, null);
  advance(day, 4900);
  operate(day, "shelve", 2);
  operate(day, "pick", 1);
  advance(day, 9800);
  operate(day, "shelve", 2);
  assert.deepEqual([day.tray, ...day.shelf], [0, null, null, 1]);
  operate(day, "serve", 0);
  assert.equal(day.threat, 16300);
  assert.deepEqual(openDay(shift, {id: shift.revision, events: day.events, elapsed: 9800}), day);
});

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
