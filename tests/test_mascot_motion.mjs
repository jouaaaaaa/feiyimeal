import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import VOICE from "../web/mascot-voice.js";

const read = (file) => fs.readFileSync(new URL("../web/" + file, import.meta.url), "utf8");

test("跑步只显示一张立绘，结束后恢复之前的形态，取消后不会晚到插入", async () => {
  const js = read("mascot.js");
  const declarations = js.slice(js.indexOf("    function endAction()"), js.indexOf("    function blink()"));
  const runCode = js.slice(js.indexOf("    function runTogether()"), js.indexOf("    function poke()"));
  let motion = true;
  let decode;
  const tasks = new Map(), labels = [], classes = new Set(), previous = { form: "fairy" };
  const slot = { firstElementChild: previous, replaceChildren(...nodes) {
    assert.equal(nodes.length, 1);
    this.firstElementChild = nodes[0];
  }};
  const api = vm.runInNewContext(
    "let busy=false, actTimer=0, runToken=0, restoreRun=null;" + declarations + runCode + "\n({runTogether,endAction})", {
      bodySlot: slot,
      canIdle: () => motion,
      motionAllowed: () => motion,
      sprite: {classList: {add: (v) => classes.add(v), remove: (...items) => items.forEach(v => classes.delete(v))}},
      setTimeout: (fn, ms) => { const id = Symbol(); tasks.set(id, {fn, ms}); return id; },
      clearTimeout: id => tasks.delete(id),
      el: (tag, cls, parent) => {
        const node = { tag, cls };
        if (parent) parent.image = node;
        if (tag === "img") node.decode = () => new Promise(resolve => { decode = resolve; });
        return node;
      },
      say: key => labels.push(VOICE[key][0]),
    }
  );
  api.runTogether();
  assert.equal(slot.firstElementChild, previous);
  decode(); await Promise.resolve();
  assert(classes.has("is-running"));
  assert.match(slot.firstElementChild.image.src, /longlong-run\.gif$/);
  [...tasks.values()].find(t => t.ms === 2100).fn();
  assert.equal(slot.firstElementChild, previous);
  api.runTogether(); api.endAction();
  decode(); await Promise.resolve();
  assert.equal(slot.firstElementChild, previous);
  motion = false;
  api.runTogether();
  assert.match(labels.at(-1), /动作已暂停/);
  assert.equal(tasks.size, 0);
});

test("首屏加载有友好状态，减少动效时采用静态图", () => {
  assert.match(read("index.html"), /role="status">\s*<span class="mascot-loading-art" aria-hidden="true"><\/span>\s*<span>笼笼正在努力加载/);
  const css = read("style.css");
  assert.match(css, /mascot-loading-art[^}]*longlong-run\.gif/);
  assert.match(css, /prefers-reduced-motion: reduce[^}]*longlong-run\.webp/);
});
