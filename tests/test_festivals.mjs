import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

globalThis.matchMedia = () => ({matches: false});
const { chinaToday, festivalDetails, schedule, relatedCustoms } = await import("../web/festivals.js");
const load = name => JSON.parse(readFileSync(new URL("../data/" + name + ".json", import.meta.url)));
const dishes = new Map(["dishes", "regional-dishes", "national-dishes", "food-customs"].flatMap(load).map(d => [d.id, d]));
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

test("local food spellings resolve to the same calendar entry", () => {
  for (const q of ["北稍门元宵", "北梢门元宵"]) {
    const rows = select({ q, year: "2027" });
    assert.deepEqual(rows.map(row => row.date), ["2027-02-20"]);
    assert.deepEqual(rows[0].matches.map(row => row.dish.name), ["西安北梢门元宵"]);
  }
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

const { festivalEntries, customLink, monthDays, entryTile } = await import("../web/festivals.js");
const { topicGroups, topicNotes, localFood } = await import("../web/festival-topics.js");
const traditions = load("festival-traditions").map(event => ({
  ...event, dates: dates[event.when] ?? [], ends: dates[event.until],
}));
const customs = load("food-customs").map(custom => ({
  ...custom, festivals: entries.filter(e => e.dish.id === custom.id).map(({event}) => ({
    ...event, place: [custom.province, custom.city, event.site].filter(Boolean).join(" · "),
  })),
}));
const topics = festivalEntries([], traditions, customs);
test("Putuo tea and its undated custom link both ways without adding a festival date", () => {
  const tea = dishes.get("food-330903-9cbe513f23");
  const custom = customs.find(item => item.name === "普陀山佛茶茶道");
  const [row] = festivalEntries([tea], [], [custom]);
  assert.equal(row.related, tea);
  assert.deepEqual(row.event.dates, []);
  assert.equal(row.event.when, "依当地生活礼俗");
  assert.match(relatedCustoms(tea, [custom], 2027), /普陀山佛茶茶道/);
  assert.equal(festivalEntries([], [], [custom])[0].related, undefined);
});

const groupsFor = options => schedule(topics, { year: "2026", ...options });

test("local observances keep their community, source, place, and date range", () => {
  const fire = groupsFor({festival:"彝族火把节"});
  assert.equal(fire[0].date, "2026-08-06");
  assert.deepEqual(fire[0].matches.map(row => row.event.province).sort(), ["四川","贵州","云南"].sort());
  assert.equal(groupsFor({festival:"苗族姊妹节", month:"05", day:"02"})[0].end, "2026-05-03");
  assert.equal(groupsFor({festival:"苗族姊妹节", month:"05", day:"04"}).length, 0);
  const nadun = groupsFor({festival:"土族纳顿节", month:"09"});
  assert.equal(nadun[0].date, "2026-08-24");
  assert.equal(nadun[0].end, "2026-10-24");
  assert.equal(monthDays(nadun,"2026","09").filter(day => day.festivals.length).length, 30);
  assert.equal(groupsFor({festival:"傣族泼水节",q:"德宏"})[0].date, "2026-04-12");
  assert.equal(groupsFor({festival:"那达慕",month:"variable"}).length, 2);
  assert.equal(dates["芒种"][1], "2026-06-05");
  const text = topicNotes("彝族火把节", fire, "https://example.org/#festival");
  assert.match(text, /ihchina.cn\/project_details\/14946.html/);
  assert.match(text, /松明/);
});

test("a dining custom has a topic but no dish card or article link", () => {
  const filters = {community:"布依族", province:"贵州", q:"查白村 五色糯米饭", kind:"custom"};
  const groups = topicGroups(topics, filters);
  assert.equal(groups.size, 1);
  const row = groups.get("查白歌节")[0];
  assert.equal(row.custom.id, "cn-14963");
  assert.equal(row.dish, undefined);
  assert.ok(customLink(row.custom, "2026").startsWith("#festival?"));
  assert.equal(groupsFor({festival:"查白歌节", kind:"food"}).length, 0);
  const tile = entryTile(row,"2026");
  assert.doesNotMatch(tile, /#dish\/|#cards/);
  assert.match(tile, /五色糯米饭/);
  assert.match(tile, /#map\?area=522301/);
  assert.equal(topicGroups(topics,{...filters, community:"苗族"}).size,0);
  const everyday = groupsFor({festival:"梧州早茶习俗"});
  assert.equal(everyday[0].date, undefined);
  assert.deepEqual(localFood(everyday[0].matches, [row.custom]), []);
});

test("all local projects have sources, mapped locations and valid days for each published year", () => {
  const areas = JSON.parse(readFileSync(new URL("../web/assets/administrative-index.json", import.meta.url)));
  const seen = new Set();
  for (const t of traditions) {
    assert.match(t.id, /^\d+$/);
    assert.ok(t.project && t.code && t.story && t.place && t.when && t.province, t.id);
    assert.ok(t.food && t.note && ["节日食物", "时令吃法", "仪式用食", "当地风味"].includes(t.foodKind), t.id);
    assert.ok(areas[t.area], t.area);
    assert.ok(!dishes.has("cn-" + t.id), t.id);
    const key = [t.id, t.when, t.festival].join("/");
    assert.ok(!seen.has(key), key);
    seen.add(key);
    assert.ok(t.motif >= 0 && t.motif <= 15);
    if (t.until) {
      assert.equal(t.ends.length, 8);
      assert.equal(t.dates.length, t.ends.length);
      assert.ok(t.dates.every((day, i) => day <= t.ends[i] && day.slice(0,4) === t.ends[i].slice(0,4)), key);
    }
  }
});

test("food without an archive is readable, searchable and exported under its actual role", () => {
  for (const row of topics) assert.ok(row.event.food, row.event.festival);
  for (const [q, food, role] of [["台江 姊妹饭", "姊妹饭", "节日食物"], ["黎平 茶水", "茶水", "仪式用食"],
                                 ["赫章 荞粑", "荞粑", "当地风味"]]) {
    const groups = groupsFor({q});
    const row = groups[0].matches[0];
    const html = entryTile(row, "2026", true);
    assert.ok(html.includes(role + " · " + food));
    assert.ok(html.includes(row.event.note));
    assert.doesNotMatch(html, /#dish\/|#cards/);
    assert.ok(topicGroups(topics, {q}).has(row.event.festival));
    const text = topicNotes(row.event.festival, groups, "https://example.org/#festival");
    assert.ok(text.includes(role + " · " + food) && text.includes(row.event.note));
    if (role === "当地风味") assert.match(text, /未确认有固定节食/);
  }
  const everyday = groupsFor({q:"梧州 虾饺"})[0];
  assert.ok(everyday && !everyday.date);
  assert.match(entryTile(everyday.matches[0], "2026"), /食俗举例 · 虾饺/);
});
