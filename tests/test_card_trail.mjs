// Run: node --test tests/test_card_trail.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { advance, choose, makeRoute, restoreRun, stamps, trailDay } from "../web/card-trail-rules.js";

const levels = ["省级", "市级", "县级"];
const catalog = levels.flatMap((level, l) => ["闽", "赣", "黔", "粤", "苏"].map((province, p) => ({
  id: `d-${l}-${p}`, name: `${province}${level}米糕`, province, city: `镇${p}`, level, category: "米食",
  ingredients: ["米"], techniques: ["蒸制"],
})));
const seed = "2026-10-01/0";

test("seeded route is stable across catalog ordering and has three unambiguous stops", () => {
  for (let i = 0; i < 40; i++) {
    const section = seed + i;
    const a = makeRoute([...catalog, { id: "incomplete", name: "缺失地名", level: "县级" }], section);
    assert.deepEqual(a, makeRoute([...catalog].reverse(), section));
    assert.deepEqual(a.map(s => s.target.level), levels);
    assert.equal(new Set(a.map(s => s.target.province)).size, 3);
    for (const { target, choices } of a) {
      assert.equal(choices.length, 3);
      assert.equal(new Set(choices.map(c => c.province)).size, 3);
      assert.equal(new Set(choices.map(c => c.name)).size, 3);
      assert(choices.includes(target));
    }
  }
  assert.notDeepEqual(makeRoute(catalog, seed), makeRoute(catalog, seed + "/1"));
});

test("unavailable, non-registered, duplicate-name or ambiguous options never form a question", () => {
  assert.deepEqual(makeRoute([], seed), []);
  assert.deepEqual(makeRoute(catalog.slice(0, 2), seed), []);
  assert.deepEqual(makeRoute(catalog.map(c => ({ ...c, name: "同名项目" })), seed), []);
  assert.deepEqual(makeRoute(catalog.map(c => ({ ...c, level: "相关示例" })), seed), []);
});

test("one guess only, hint reduces stamp earnings, and an incorrect choice earns none", () => {
  const route = makeRoute(catalog, seed);
  let state = restoreRun(route, null);
  assert.equal(advance(route, state), state);
  assert.equal(choose(route, state, "bogus"), state);
  for (const [i, stop] of route.entries()) {
    if (i === 1) state = { ...state, hinted: true };
    const id = i === 2 ? stop.choices.find(c => c.id !== stop.target.id).id : stop.target.id;
    state = choose(route, state, id);
    assert.equal(choose(route, state, stop.target.id), state);
    assert.equal(stamps(stop, state.picks[i]), [2, 1, 0][i]);
    assert.deepEqual(restoreRun(route, JSON.parse(JSON.stringify(state))), state);
    state = advance(route, state);
    assert.equal(state.hinted, false);
  }
  assert.equal(state.index, route.length);
  assert.equal(advance(route, state), state);
  assert.equal(choose(route, state, route[0].target.id), state);
  assert.deepEqual(restoreRun(route, state), state);
});

test("corrupt progress starts fresh; Beijing midnight starts a new route day", () => {
  const route = makeRoute(catalog, seed), empty = restoreRun(route, null);
  for (const saved of [{ index: 99, picks: [] }, { index: 1, picks: [] }, { index: 0, picks: [{ id: "unknown", hinted: false }] }]) {
    assert.deepEqual(restoreRun(route, saved), empty);
  }
  assert.equal(trailDay(Date.parse("2026-10-01T15:59:59Z")), "2026-10-01");
  assert.equal(trailDay(Date.parse("2026-10-01T16:00:00Z")), "2026-10-02");
});
