import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { regionalArtwork } from "../web/regional-art.js";

const load = path => JSON.parse(readFileSync(new URL("../" + path + ".json", import.meta.url)));

test("DataV city boundaries cover every indexed prefecture once, under the correct province", () => {
  const areas = load("web/assets/administrative-index");
  const { features } = load("web/assets/china-cities");
  const codes = new Set();
  for (const { properties: props, geometry } of features) {
    const code = String(props.adcode);
    assert.equal(codes.has(code), false, code);
    codes.add(code);
    assert.equal(areas[code][0], props.name);
    assert.equal(areas[code][1], String(props.parent.adcode));
    assert.ok(geometry.coordinates.length && ["Polygon", "MultiPolygon"].includes(geometry.type));
  }
  for (const [code, [, , tier]] of Object.entries(areas)) {
    if (tier === 2) assert.ok(codes.has(code), code);
  }
});

test("regional card illustrations match the article image, tile and attribution", () => {
  const articles = load("data/archive-articles");
  const pages = new Map();
  for (const [id, [page, tile, label]] of Object.entries(regionalArtwork)) {
    const [url, width, height, index, caption] = articles[id].art;
    assert.equal(url, "/assets/heritage-plate-" + page + ".webp", id);
    assert.ok(existsSync(new URL("../web" + url, import.meta.url)), id);
    assert.ok(index === tile && tile >= 0 && tile < width * height && caption.endsWith(label), id);
    if (!pages.has(page)) pages.set(page, new Set());
    pages.get(page).add(tile);
  }
  for (let page = 82; page <= 97; page++) {
    // Only assigned illustrations are displayed. A few cells were left out after review.
    const expected = page === 94 ? 15 : page === 97 ? 13 : 16;
    assert.ok(pages.get(page).size >= expected, "plate " + page);
  }
  for (const dish of [...load("data/national-dishes"), ...load("data/food-customs")]) {
    if (articles[dish.id].created >= "2026-12-29") {
      const [page, tile, label] = regionalArtwork[dish.id];
      assert.ok(label === dish.name || label.startsWith("同类参考（"), dish.id);
      assert.ok(pages.get(page).has(tile), dish.id);
    }
  }
});

test("new festival and regional entries have distinct, named illustrations", () => {
  const articles = load("data/archive-articles");
  const counts = new Map([["2026-12-30", 0], ["2027-01-01", 0], ["2027-01-02", 0]]);
  const tiles = new Set();
  for (const dish of [...load("data/national-dishes"), ...load("data/food-customs")]) {
    const { created } = articles[dish.id];
    if (!counts.has(created)) continue;
    counts.set(created, counts.get(created) + 1);
    const [page, tile, label] = regionalArtwork[dish.id];
    assert.equal(label, dish.name);
    assert.ok(!tiles.has(`${page}/${tile}`), dish.id);
    tiles.add(`${page}/${tile}`);
    assert.ok(dish.ingredients.length && dish.techniques.length, dish.id);
  }
  assert.equal(counts.get("2026-12-30"), 173);
  assert.equal(counts.get("2027-01-01"), 90);
  assert.equal(counts.get("2027-01-02"), 156);
});
