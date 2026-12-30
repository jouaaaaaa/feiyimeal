import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

globalThis.matchMedia = () => ({matches: false});
const { chinaToday, festivalDetails, schedule } = await import("../web/festivals.js");
const load = name => JSON.parse(readFileSync(new URL("../data/" + name + ".json", import.meta.url)));
const dishes = new Map(["dishes", "regional-dishes", "national-dishes"].flatMap(load).map(d => [d.id, d]));
const { events, dates } = load("festival-foods");
const entries = events.map(row => ({
  dish: dishes.get(row.id),
  event: { ...row, place: row.site ?? "", dates: dates[row.when] ?? [] },
}));
const select = options => schedule(entries, { year: "2026", q: "", ...options });

test("calendar uses the date in China and rolls over to the next holiday", () => {
  assert.equal(chinaToday(Date.parse("2026-09-24T15:59:59Z")), "2026-09-24");
  assert.equal(chinaToday(Date.parse("2026-09-24T16:00:00Z")), "2026-09-25");
  const item = { festivals: [entries.find(e => e.dish.id === "cn-14932").event] };
  assert.match(festivalDetails(item, null, "2026-09-25"), /2026-09-25/);
  assert.match(festivalDetails(item, null, "2026-09-26"), /2027-09-15/);
  assert.match(festivalDetails(item, "2025", "2026-09-26"), /2025-10-06/);
  assert.doesNotMatch(festivalDetails(item, null, "2033-01-01"), /<time/);
  assert.equal(dates["农历腊月初八"][2], "2027-01-15");
});

test("a local custom can fall on three days and span two Gregorian months", () => {
  const filters = { q: "秭归", festival: "端午节", province: "湖北" };
  assert.deepEqual(select(filters).map(g => g.date), ["2026-06-19", "2026-06-29", "2026-07-09"]);
  assert.deepEqual(select({ ...filters, month: "07" }).map(g => g.date), ["2026-07-09"]);
  assert.equal(select({ q: "秭归 6月29日" })[0].event.when, "农历五月十五");
  assert.equal(select({ q: "牛角粽 瑞云村" })[0].date, "2026-05-24");
  assert.equal(select({ q: "牛角粽", province: "上海" }).length, 0);
  const item = { festivals: entries.filter(e => e.dish.id === "cn-14915").map(e => e.event) };
  const detail = festivalDetails(item, null, "2026-06-26");
  assert.equal(detail.match(/屈原故里/g).length, 1);
  assert.equal(detail.match(/datetime="2026-/g).length, 3);
  assert.doesNotMatch(detail, /2027-06/);
});

test("local calendars stay separate from dated records and one dish can mark different festivals", () => {
  const variable = select({ month: "variable" });
  assert.ok(variable.some(g => g.event.festival === "苗年"));
  assert.ok(variable.every(g => !g.date));
  assert.equal(select({ festival: "苗年", month: "10" }).length, 0);
  assert.deepEqual(select({ q: "食山头" }).map(g => g.date), ["2026-04-05", "2026-10-18"]);
  assert.equal(select({ q: "食山头 清明节" }).length, 1);
  assert.deepEqual(select({ festival: "中秋节", year: "2025", month: "09" }), []);
});
