import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

test("desktop moves the same nodes into independent columns and mobile restores their original order", () => {
  const source = readFileSync(new URL("../web/travel-ledger.js", import.meta.url), "utf8");
  const fn = source.slice(source.indexOf("function mountDesktopHomeColumns("), source.indexOf("function mountFortune("));
  class Element {
    constructor(className) { this.className = className; this.children = []; this.isConnected = true; }
    append(...elements) {
      for (const el of elements) {
        el.remove();
        this.children.push(el);
        el.parentElement = this;
      }
    }
    remove() {
      if (!this.parentElement) return;
      const list = this.parentElement.children;
      list.splice(list.indexOf(this), 1);
      this.parentElement = undefined;
    }
    querySelector(selector) {
      return this.children.find(e => "." + e.className === selector);
    }
    contains() { return false; }
    setAttribute() {}
  }
  const main = new Element("main");
  const home = new Element("cab-home");
  main.append(home);
  const [intro, shortcuts, cabinet, fortune, quiz] =
    ["cab-intro","cab-quick-rail","cab-stage","daily-fortune","cab-guess"].map(c => new Element(c));
  const original = [intro, shortcuts, cabinet, fortune, quiz];
  home.append(...original);
  let onChange;
  const mql = {
    matches: false,
    addEventListener(_, cb) { onChange = cb; },
    removeEventListener(_, cb) { if (onChange === cb) onChange = null; },
  };
  const mount = runInNewContext(fn + "\nmountDesktopHomeColumns", {
    window: { matchMedia(query) { assert.match(query, /1080px.*hover.*pointer: fine/); return mql; } },
    document: { createElement: tag => new Element(tag) },
  });
  const detach = mount(main, fortune);
  assert.deepEqual(home.children, original);
  mql.matches = true; onChange();
  const [sidebar, content] = home.children.slice(1);
  assert.deepEqual(sidebar.children, [shortcuts, fortune]);
  assert.deepEqual(content.children, [cabinet, quiz]);
  onChange();
  assert.equal(home.children.length, 3);
  mql.matches = false; onChange();
  assert.deepEqual(home.children, original);
  detach();
  assert.equal(onChange, null);
});
