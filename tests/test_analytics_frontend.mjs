import assert from "node:assert/strict";
import test from "node:test";
import {createAnalytics} from "../web/analytics.js";

// Deterministic clocks and trusted UI pulses; no sleeps, browser storage or real network.
class Target {
  listeners = new Map();
  addEventListener(type, fn, {signal}) {
    const callbacks = this.listeners.get(type) || new Set();
    this.listeners.set(type, callbacks);
    callbacks.add(fn);
    signal.addEventListener("abort", () => callbacks.delete(fn), {once:true});
  }
  fire(type, extra = {}) {
    this.listeners.get(type)?.forEach(fn => fn({type, target:this, isTrusted:true, ...extra}));
  }
}
const user = {id:13, role:"user", username:"never send me"}, admin = {id:2, role:"admin"};
function fixture() {
  const doc = new Target(), win = new Target(), timers = new Map(), requests = [];
  let time = 0, id = 0, focus = true;
  doc.visibilityState = "visible";
  doc.hasFocus = () => focus;
  win.performance = {now:() => time};
  win.navigator = {};
  win.setInterval = (cb) => { timers.set(++id, cb); return id; };
  win.clearInterval = id => timers.delete(id);
  win.fetch = (path, req) => { requests.push({path,req}); return Promise.resolve({status:200}); };
  const app = createAnalytics(win, doc);
  return {win, doc, app, timers, requests, events:() => requests.map(r => JSON.parse(r.req.body)),
    progress(ms, step = 1000) {
      while (ms > 0) { const n = Math.min(step, ms); time += n; timers.forEach(cb => cb()); ms -= n; }
    },
    focus(on) { focus = on; win.fire(on ? "focus" : "blur"); },
    hide(on) { doc.visibilityState = on ? "hidden" : "visible"; doc.fire("visibilitychange"); },
  };
}
const kind = (f, type) => f.events().filter(e => e.event === type);
test("GPC and both DNT signals suppress every audience", () => {
  for (const flags of [{globalPrivacyControl:true}, {doNotTrack:"1"}, {winDnt:"1"}]) {
    const f = fixture();
    Object.assign(f.win.navigator, flags); f.win.doNotTrack = flags.winDnt;
    for (const account of [null, admin, user]) {
      f.app.setUser(account); f.app.visit("dish", "secret"); f.app.assistant(true);
      f.app.action("guess_answer", account); f.doc.fire("pointerdown"); f.progress(90_000);
    }
    assert.deepEqual(f.requests, []);
    assert.equal(f.timers.size, 0);
  }
});
test("guests bootstrap before their first activity, while admins can record the workbench", async () => {
  const f = fixture();
  f.app.setUser(null); f.app.visit("dish","private-record-id");
  assert.deepEqual(f.events(), [{event:"view",section:"atlas"}]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(kind(f,"dish_open").length,1);
  f.doc.fire("click"); f.progress(15_000);
  assert.equal(kind(f,"engaged").length,1);
  assert.ok(f.requests.every(r=>r.req.headers["X-Account"]==="guest"));
  f.app.visit("admin");
  assert.equal(kind(f,"view").length,1);
  f.app.setUser(admin); f.app.visit("admin"); f.doc.fire("click"); f.progress(15_000);
  assert.deepEqual(f.events().slice(-2), [{event:"view",section:"admin"},{event:"engaged",section:"admin"}]);
  assert.ok(f.requests.slice(-2).every(r=>r.req.headers["X-Account"]==="2"));
});
test("visible semantic visits and confirmed actions emit only fixed labels", () => {
  const f = fixture();
  f.hide(true); f.app.setUser(user); f.app.visit("atlas"); f.app.visit("dish","record-private");
  assert.deepEqual(f.requests, []);
  f.hide(false); f.app.visit("dish","record-private"); f.app.visit("dish","record-other");
  f.app.visit("some/private/route?q=my-secret"); f.app.visit("some/other/unknown");
  f.app.visit("guess"); f.app.action("guess_answer", {id:999});
  f.app.action("invented-event",user); f.app.action("guess_answer",user);
  f.app.assistant(true); f.app.assistant(true); f.app.assistant(false);
  assert.deepEqual(f.events(), [
    {event:"view",section:"atlas"}, {event:"dish_open",section:"atlas"},
    {event:"view",section:"atlas"}, {event:"dish_open",section:"atlas"},
    {event:"view",section:"other"}, {event:"view",section:"guess"},
    {event:"guess_answer",section:"guess"}, {event:"assistant_open",section:"assistant"},
  ]);
  for (const {path,req} of f.requests) {
    assert.equal(path,"/api/analytics"); assert.equal(req.method,"POST");
    assert.equal(req.credentials,"same-origin"); assert.equal(req.mode,"same-origin");
    assert.equal(req.redirect,"error"); assert.equal(req.referrerPolicy,"no-referrer");
    assert.deepEqual(req.headers,{"Content-Type":"application/json","X-Account":"13"});
    assert.deepEqual(Object.keys(JSON.parse(req.body)).sort(),["event","section"]);
  }
  for (const privatePage of ["admin","login","register"]) {
    f.app.visit(privatePage); f.app.assistant(true); f.doc.fire("keydown"); f.progress(16_000);
  }
  assert.equal(f.events().length,8);
});
test("no heartbeat before 15 foreground seconds; never backfill idle or suspension", () => {
  const f = fixture(); f.app.setUser(user); f.app.visit("map");
  f.doc.fire("click",{isTrusted:false}); f.progress(70_000);
  assert.equal(f.timers.size,0);
  f.doc.fire("pointerdown"); f.progress(14_000); assert.equal(kind(f,"engaged").length,0);
  f.progress(1000); assert.equal(kind(f,"engaged").length,1);
  f.progress(65_000); assert.equal(kind(f,"engaged").length,4); assert.equal(f.timers.size,0);
  f.doc.fire("keydown"); f.progress(10_000); f.progress(90_000,90_000);
  assert.equal(kind(f,"engaged").length,4); assert.equal(f.timers.size,0);
  f.doc.fire("wheel"); f.progress(15_000); assert.equal(kind(f,"engaged").length,5);
});
test("discard partial periods on blur, hide, bfcache, opt-out and account change", () => {
  const f = fixture(); f.app.setUser(user); f.app.visit("map"); f.doc.fire("click");
  f.progress(14_000); f.focus(false); f.progress(15_000); f.doc.fire("pointerdown"); f.focus(true);
  f.progress(15_000); f.doc.fire("pointermove"); f.progress(14_000); f.hide(true);
  f.hide(false); f.doc.fire("wheel"); f.progress(14_000); f.win.fire("pagehide");
  f.progress(30_000); f.win.fire("pageshow"); f.progress(15_000);
  assert.equal(kind(f,"engaged").length,0);
  f.doc.fire("keydown"); f.progress(14_000); f.win.navigator.globalPrivacyControl = true;
  f.progress(1000); assert.equal(kind(f,"engaged").length,0); delete f.win.navigator.globalPrivacyControl;
  f.doc.fire("keydown"); f.progress(14_000); f.app.setUser({id:31,role:"user"});
  f.app.visit("map"); f.doc.fire("keydown"); f.progress(14_000);
  assert.equal(kind(f,"engaged").length,0); f.progress(1000); assert.equal(kind(f,"engaged").length,1);
  assert.equal(f.requests.at(-1).req.headers["X-Account"],"31");
  f.app.setUser(null); f.progress(30_000); f.doc.fire("click"); assert.equal(f.timers.size,0);
});
test("dominant section gets the slice even on last-second navigation or opening the mascot", () => {
  const f = fixture(); f.app.setUser(user); f.app.visit("atlas"); f.doc.fire("click");
  f.progress(12_000); f.app.visit("fun"); f.progress(2000); f.app.assistant(true); f.progress(1000);
  f.progress(14_000); f.app.assistant(false); f.progress(1000);
  f.app.visit("cards"); f.progress(15_000);
  assert.deepEqual(kind(f,"engaged").map(r=>r.section),["atlas","assistant","cards"]);
});
test("lifecycle is idempotent and fetch failures never break the UI", async () => {
  const f = fixture(); f.app.setUser(user); f.app.setUser({...user}); f.app.visit("cards");
  assert.equal(f.doc.listeners.get("click").size,1); f.doc.fire("pointerdown"); f.doc.fire("click");
  assert.equal(f.timers.size,1);
  f.win.fetch = () => Promise.reject(new Error("offline")); f.app.action("cards_draw",user);
  f.win.fetch = () => { throw Error("unavailable"); }; f.app.action("cards_draw",user);
  f.win.fetch = () => Promise.resolve({status:401}); f.app.action("cards_draw",user);
  await Promise.resolve();
  assert.equal(f.doc.listeners.get("click").size,0); assert.equal(f.timers.size,0);
  f.app.stop(); f.app.stop(); f.app.setUser(user); assert.equal(f.doc.listeners.get("click").size,1);
});
