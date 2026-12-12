import { esc } from "./common.js";

export function dragonReaction(action, text, animate = true) {
  return `<p class="dragon-reaction"><span data-dragon="${esc(action)}" aria-hidden="true"
    class="dragon-mini${animate ? "" : " dragon-still"}"></span><span>${esc(text)}</span></p>`;
}
