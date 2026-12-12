import test from "node:test";
import assert from "node:assert/strict";
import {
  ledgerCompletionDate,
  ledgerShareUrl,
  renderLedgerScroll,
  stampMedallionLayout,
} from "../web/ledger-poster.js";

test("stampMedallionLayout places 11 non-overlapping medallions in 2 balanced rows inside the scroll", () => {
  const layout = stampMedallionLayout(11, 104, 1472);
  assert.equal(layout.length, 11);
  const topRow = layout.filter(p => p.cy === layout[0].cy);
  const bottomRow = layout.filter(p => p.cy !== layout[0].cy);
  assert.equal(topRow.length, 6);
  assert.equal(bottomRow.length, 5);
  for (const pos of layout) {
    assert.ok(pos.cx - pos.r > 104, "left bound inside paper");
    assert.ok(pos.cx + pos.r < 104 + 1472, "right bound inside paper");
  }
  for (let i = 0; i < layout.length; i++) {
    for (let j = i + 1; j < layout.length; j++) {
      const dist = Math.hypot(layout[i].cx - layout[j].cx, layout[i].cy - layout[j].cy);
      assert.ok(dist > layout[i].r * 2 + 12, `medallions ${i} and ${j} should not overlap`);
    }
  }
});

test("ledgerCompletionDate selects latest valid ISO date or falls back cleanly", () => {
  const state = new Map([
    ["home", "2026-10-01"],
    ["map", "legacy"],
    ["atlas", "2026-12-12"],
    ["dish", "2026-11-08"],
  ]);
  assert.equal(ledgerCompletionDate(state, "2026-01-01"), "2026-12-12");
  assert.equal(ledgerCompletionDate(new Map([["home", "legacy"]]), "2026-12-12"), "2026-12-12");
});

test("ledgerShareUrl resolves local dev to live origin and preserves production origin", () => {
  const prevLocation = globalThis.location;
  try {
    globalThis.location = { hostname: "127.0.0.1", origin: "http://127.0.0.1:8129" };
    assert.equal(ledgerShareUrl().href, "https://savorheritage.top/#home");
    globalThis.location = { hostname: "feiyi.example.com", origin: "https://feiyi.example.com" };
    assert.equal(ledgerShareUrl().href, "https://feiyi.example.com/#home");
  } finally {
    globalThis.location = prevLocation;
  }
});

test("renderLedgerScroll draws antique scroll, all 11 stamps, holder name, and QR code", async () => {
  const texts = [];
  const rects = [];
  const fakeGradient = { addColorStop() {} };
  const fakeCtx = {
    save() {}, restore() {}, translate() {}, scale() {}, rotate() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {},
    quadraticCurveTo() {}, bezierCurveTo() {}, roundRect() {}, rect() {},
    clip() {}, fill() {}, stroke() {}, strokeRect() {}, drawImage() {},
    createLinearGradient() { return fakeGradient; },
    measureText(str) { return { width: String(str).length * 24 }; },
    fillText(str) { texts.push(String(str)); },
    fillRect(x, y, w, h) { rects.push({ x, y, w, h }); },
  };
  const fakeCanvas = {
    width: 0,
    height: 0,
    getContext(kind) { assert.equal(kind, "2d"); return fakeCtx; },
    toBlob(cb, mime) { cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: mime })); },
  };

  const prevDocument = globalThis.document;
  const prevImage = globalThis.Image;
  const prevLocation = globalThis.location;
  try {
    globalThis.location = { hostname: "127.0.0.1", origin: "http://127.0.0.1:8129" };
    globalThis.document = {
      createElement(tag) { assert.equal(tag, "canvas"); return fakeCanvas; },
      fonts: { load: async () => [] },
    };
    globalThis.Image = class {
      set src(_v) { queueMicrotask(() => this.onerror?.()); }
    };

    const stamps = [
      ["home", "初逢", "寻味首页", "#home"],
      ["map", "踏遍", "美食地图", "#map"],
      ["atlas", "阅卷", "美食图谱", "#atlas"],
      ["dish", "识味", "非遗档案", "#dish/luosifen"],
      ["fun", "开玩", "趣味非遗", "#fun"],
      ["kitchen", "点灶", "烹饪工坊", "#kitchen"],
      ["cook", "学艺", "烹饪关卡", "#cook/longjing"],
      ["guess", "解谜", "猜菜品", "#guess"],
      ["cards", "集卡", "风味卡牌", "#cards"],
      ["contribute", "记源", "档案投稿", "#contribute"],
      ["coverage", "辨录", "名录范围", "#coverage"],
    ];
    const state = new Map(stamps.map(([id]) => [id, "2026-12-12"]));
    const file = await renderLedgerScroll({
      stamps,
      state,
      user: { nickname: "阿味" },
      completedDay: "2026-12-12",
    });

    assert.equal(fakeCanvas.width, 1680);
    assert.equal(fakeCanvas.height, 1120);
    assert.equal(file.type, "image/png");
    assert.equal(file.name, "寻味非遗-通关文牒-阿味.png");
    assert.ok(texts.some(t => t.includes("寻 味 通 关 文 牒")));
    assert.ok(texts.some(t => t.includes("持牒人：阿味") && t.includes("2026 年 12 月 12 日")));
    assert.ok(texts.some(t => t.includes("扫码共赴寻味之旅")));
    for (const [, sealLabel, placeName] of stamps) {
      assert.ok(texts.includes(sealLabel), `missing chop seal ${sealLabel}`);
      assert.ok(texts.includes(placeName), `missing place name ${placeName}`);
    }
    // QR code draws dozens of square modules inside the bottom-right QR frame
    const qrModules = rects.filter(r => r.x > 1300 && r.y > 830 && r.w === r.h && r.w >= 2 && r.w <= 8);
    assert.ok(qrModules.length > 100, `expected QR modules painted, got ${qrModules.length}`);
  } finally {
    globalThis.document = prevDocument;
    globalThis.Image = prevImage;
    globalThis.location = prevLocation;
  }
});
