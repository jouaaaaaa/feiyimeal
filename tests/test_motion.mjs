import assert from "node:assert/strict";
import test from "node:test";

const motion = new EventTarget();
motion.matches = false;
globalThis.matchMedia = () => motion;
const running = [];
globalThis.document = { getAnimations: () => running };
const { animateFeedback } = await import("../web/common.js");

test("feedback replaces its predecessor and respects live reduced-motion changes", () => {
  const card = {
    animate(keyframes, options) {
      const a = { keyframes, options, canceled: false, cancel() { this.canceled = true; } };
      running.push(a);
      return a;
    },
  };
  const one = animateFeedback(card);
  const two = animateFeedback(card, { distance: 5, duration: 150 });
  assert.equal(one.canceled, true);
  assert.equal(two.canceled, false);
  assert.equal(two.id, "xunwei-feedback");
  assert.deepEqual(two.keyframes, [
    { opacity: .82, transform: "translateY(5px)" },
    { opacity: 1, transform: "translateY(0)" },
  ]);
  assert.equal(two.options.duration, 150);
  const unrelated = { id: "other", cancel() { assert.fail("unrelated animation canceled"); } };
  running.push(unrelated);
  motion.matches = true;
  motion.dispatchEvent(Object.assign(new Event("change"), { matches: true }));
  assert.equal(two.canceled, true);
  assert.equal(animateFeedback(card), undefined);
  assert.equal(running.length, 3);
});
