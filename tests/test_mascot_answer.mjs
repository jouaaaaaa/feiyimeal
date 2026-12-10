import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import vm from "node:vm";

const script = readFileSync(new URL("../web/mascot.js", import.meta.url), "utf8");
const formatting = script.slice(script.indexOf("function appendGuideAnswer"), script.indexOf("(() => {"));
const helpers = script.slice(script.indexOf("    function archiveItem"), script.indexOf("    function addShops"));
class Element {
  constructor(tag, cls = "", text = "") {
    this.tag = tag;
    this.cls = cls;
    this.children = text ? [text] : [];
    this.ownerDocument = {createElement: t => new Element(t)};
  }
  append(...items) { this.children.push(...items); }
  setAttribute(prop, val) { this[prop] = val; }
  addEventListener(type, cb) { this[type] = cb; }
  get text() { return this.children.map(x => typeof x === "string" ? x : x.text).join(""); }
}
const {appendGuideAnswer, citationLink} = vm.runInNewContext(
  formatting + helpers + "\n({appendGuideAnswer, citationLink})",
  {URL, encodeURIComponent, node: (...args) => new Element(...args), dialog: {close(){}}}
);

test("assistant reply renders headings, paragraphs, breaks, emphasis, and native ordered/bullet lists", () => {
  const result = new Element("div");
  appendGuideAnswer(result, "简要建议。\n\n## 第一天：柳州\n先去**柳州**。\n记得核对营业时间。\n\n- *螺蛳粉*\n- 柳州礼饼\n\n### 准备工作\n2. 查交通\n3. 查门店", () => null);
  assert.deepEqual(result.children.map(n => n.tag), ["p", "h3", "p", "ul", "h4", "ol"]);
  assert.equal(result.children[1].text, "第一天：柳州");
  const p = result.children[2];
  assert.deepEqual(p.children.filter(x => typeof x !== "string").map(x => x.tag), ["strong", "br"]);
  assert.equal(result.children[3].children[0].children[0].tag, "em");
  assert.equal(result.children[5].start, 2);
  assert.deepEqual(result.children[5].children.map(li => li.value), [2, 3]);
});

test("only citation IDs backed by supplied validated source rows become links", () => {
  const result = new Element("div");
  const archive = [{id:"luosifen", name:"柳州螺蛳粉"}, {id:"../admin", name:"坏档案"}];
  const web = [{url:"https://example.org/store", title:"门店公告"}, {url:"javascript:alert(1)", title:"坏链接"}];
  appendGuideAnswer(result, "看**档案[1]**，核验〔网1〕；[2]〔网2〕〔网3〕。", (external, n, label) =>
    citationLink(external, n, label, external ? web : archive));
  const children = result.children[0].children;
  const archiveLink = children.find(x => x?.tag === "strong").children.find(x => x?.tag === "a");
  assert.equal(archiveLink.href, "#dish/luosifen");
  const webLink = children.find(x => x?.tag === "a");
  assert.equal(webLink.rel, "noopener noreferrer");
  assert.equal(webLink.href, "https://example.org/store");
  assert.equal(children.filter(x => x?.tag === "a").length, 1);
  assert.match(result.text, /\[2\]〔网2〕〔网3〕/);
});

test("untrusted literal HTML and Markdown URLs cannot produce active nodes", () => {
  const result = new Element("div");
  const msg = '[点这里](javascript:alert(1))\n<img src=x onerror=alert(1)>\n<iframe src="//example.net">';
  appendGuideAnswer(result, msg, () => null);
  assert.deepEqual(result.children[0].children.filter(n => typeof n !== "string").map(n => n.tag), ["br", "br"]);
  assert.equal(result.text, msg.replaceAll("\n", ""));
});
