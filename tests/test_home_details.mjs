import assert from "node:assert/strict";
import test from "node:test";
import { homeDetailsMarkup } from "../web/home-details.js";

test("homepage GIFs are explicit and feature only public archive entries", () => {
  const markup = homeDetailsMarkup(new Map([["longjing",{}]]));
  assert.match(markup, /href="#dish\/longjing"/);
  assert.doesNotMatch(markup, /#dish\/duck/);
  assert.match(markup, /src="\/assets\/home-detail-longjing\.webp"/);
  assert.match(markup, /data-detail-gif="\/assets\/home-detail-longjing\.gif" hidden/);
  assert.doesNotMatch(markup, /\ssrc="[^"]*\.gif"/);
  assert.equal(homeDetailsMarkup(new Map()), "");
});
