import assert from "node:assert/strict";
import test from "node:test";

globalThis.matchMedia = () => ({matches: false});
const { collectionNote } = await import("../web/admin-dashboard.js");

test("an installed collector with no events is not described as receiving activity", () => {
  const data = {firstDay:"2026-12-09", lastCollectedDay:null, summary:{registered:6,activeUsers:0,totalSeconds:0}};
  assert.match(collectionNote(data).heading, /尚未收到/);
  assert.equal(collectionNote({firstDay:data.firstDay, summary:data.summary}),null);
});

test("the collection panel distinguishes no visits, no duration and active capture", () => {
  const base = {lastCollectedDay:"2026-12-09"};
  assert.match(collectionNote({...base,summary:{activeUsers:0,totalSeconds:0}}).heading, /所选周期/);
  assert.match(collectionNote({...base,summary:{activeUsers:1,totalSeconds:0}}).heading, /没有计时/);
  assert.match(collectionNote({...base,summary:{activeUsers:1,totalSeconds:15}}).heading, /已收到使用数据/);
});
