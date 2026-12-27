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
  for (let page = 82; page <= 87; page++) assert.equal(pages.get(page).size, 16);
});
