import { esc } from "./common.js";
import { foodSprite, toolSprite } from "./kitchen-sprites.js";
import { stationNames } from "./workshop-tools.js";

const motions = {
  cut: "cut", press: "cut", pound: "cut", grind: "cut", flip: "flip", fry: "flip",
  pour: "pour", brush: "pour", boil: "heat", bake: "heat", steam: "heat", simmer: "heat",
};
const movement = matchMedia("(prefers-reduced-motion: reduce)");

export function createKitchenTable(view, input, { transfer = false, sell = false, canDeliver = () => true } = {}) {
  const stage = view.closest(".game-stage");
  const surface = stage.closest(".cook-player-surface") ?? stage;
  const events = new AbortController();
  const { signal } = events;
  view.dataset.renderer = "sprites";
  view.insertAdjacentHTML("afterbegin", `<div class="cook-countertop">
    <button class="cook-board" data-cook-target type="button"><span class="cook-utensil"></span>
      <span class="cook-food"></span><span class="cook-steam" aria-hidden="true"><i></i><i></i><i></i></span>
      <span class="cook-stroke" aria-hidden="true"></span>
    </button>
    ${transfer ? `<button class="cook-pass" data-cook-pass type="button">${toolSprite("plate")}<span data-pass-label>装盘</span></button>
      <button class="cook-waste" type="button" data-cook-waste aria-label="清理台面">${toolSprite("saucer")}<span>清台</span></button>` : ""}
  </div>`);
  const board = view.querySelector(".cook-board");
  const top = view.querySelector(".cook-utensil");
  const food = view.querySelector(".cook-food");
  const stroke = view.querySelector(".cook-stroke");
  const pass = view.querySelector("[data-cook-pass]");
  const waste = view.querySelector("[data-cook-waste]");
  let portions = [];
  let drag;
  let suppressed;
  let selected;
  let effect;

  function draw(enter = false) {
    food.innerHTML = portions.map(({ name, action }, index) => `<span class="cook-piece ${enter && index === portions.length - 1 ? "cook-new-piece" : ""}"
      data-cook-piece="${index}" data-preparation="${esc(action)}" style="--piece:${index}">${foodSprite(name)}</span>`).join("");
    refreshTargets();
  }

  function refreshTargets() {
    if (!pass) return;
    const deliver = view.dataset.tool === "plate";
    pass.disabled = !portions.length || (deliver && !canDeliver());
    pass.querySelector("[data-pass-label]").textContent = deliver ? (sell ? "出售成品" : "上菜") : "装盘";
    waste.disabled = !portions.length;
  }

  function configure(mode, tool, interactive = true) {
    const activeTool = mode === "amount" ? "scale" : tool;
    const name = activeTool === "scale" ? "电子秤" : stationNames[activeTool];
    board.setAttribute("aria-label", interactive ? `操作${name}` : name);
    board.dataset.cookEnabled = String(interactive);
    board.tabIndex = interactive ? 0 : -1;
    top.innerHTML = toolSprite(activeTool);
    effect?.cancel();
    portions = [];
    draw();
  }

  function setFood(entries, enter = false) {
    portions = entries.slice(0, 10);
    draw(enter);
  }

  function showDish(art, title) {
    setFood([]);
    top.innerHTML = art;
    board.setAttribute("aria-label", "成品 · " + title);
    board.dataset.cookEnabled = "false";
    board.tabIndex = -1;
  }

  function addPortion(name) {
    if (portions.length < 10) {
      portions.push({ name, action: "" });
      draw(true);
    }
  }

  function setSample(name, amount) {
    if (amount) setFood([{ name, action: "" }]);
    else setFood([]);
  }

  function perform(action) {
    effect?.cancel();
    if (movement.matches) return;
    const type = motions[action] ?? "mix";
    if (type === "cut" || type === "pour") {
      stroke.innerHTML = toolSprite(type === "cut" ? "noodleKnife" : "ladle");
      effect = stroke.animate([
        { opacity: 0, transform: "translate(100%, -115%) rotate(-30deg)" },
        { opacity: 1, transform: "translate(25%, -38%) rotate(-72deg)", offset: .44 },
        { opacity: 0, transform: "translate(-35%, 25%) rotate(-105deg)" },
      ], { duration: 320, easing: "ease-out" });
    } else {
      const transformation = {
        flip: "translateY(-22%) rotate(-12deg)", heat: "scale(1.06)",
        mix: "translate(4%, -4%) rotate(9deg)",
      };
      effect = food.animate([
        { transform: "none" }, { transform: transformation[type] }, { transform: "none" },
      ], { duration: type === "flip" ? 410 : 320, easing: "ease-out" });
    }
  }

  function pointerMove(event) {
    if (event.pointerId !== drag?.id || !drag.draggable) return;
    if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 9) {
      drag.active = true;
      stage.setPointerCapture(event.pointerId);
      if (drag.source !== board) {
        drag.ghost = document.createElement("span");
        drag.ghost.className = "cook-drag-ghost";
        drag.ghost.innerHTML = drag.source.querySelector(".cook-sprite")?.outerHTML ?? toolSprite("plate");
        surface.append(drag.ghost);
      }
    }
    if (!drag.ghost) return;
    const rect = surface.getBoundingClientRect();
    const x = rotated() ? event.clientY - rect.top : event.clientX - rect.left;
    const y = rotated() ? rect.right - event.clientX : event.clientY - rect.top;
    drag.ghost.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    view.classList.toggle("cook-drop-ready", Boolean(target?.closest(".cook-board, .cook-pass")));
  }

  stage.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    suppressed = undefined;
    const draggable = event.target.closest("[data-free-ingredient], [data-table-drag], [data-cook-target]");
    const source = draggable || (event.pointerType === "touch" && event.target.closest("button"));
    if (source && !source.disabled) {
      drag = { source, piece: event.target.closest("[data-cook-piece]")?.dataset.cookPiece,
        id: event.pointerId, x: event.clientX, y: event.clientY, draggable };
    }
  }, { signal });
  stage.addEventListener("pointermove", pointerMove, { signal });
  stage.addEventListener("pointerup", event => {
    if (event.pointerId !== drag?.id) return;
    const { source, piece, x, y, active } = drag;
    clearDrag();
    if (!active) {
      if (event.pointerType === "touch" && Math.hypot(event.clientX - x, event.clientY - y) <= 9) {
        suppressed = { source, until: performance.now() + 500 };
        source.click();
      }
      return;
    }
    suppressed = { source, until: performance.now() + 500 };
    const target = document.elementFromPoint(event.clientX, event.clientY);
    const ingredient = source.dataset.freeIngredient;
    const destination = target?.closest("[data-free-tool]")?.dataset.freeTool;
    const dx = event.clientX - x;
    const dy = event.clientY - y;
    if (source === board && destination && destination !== "scale") input("handoff", destination);
    else if (source === board && target?.closest("[data-cook-waste]")) input("waste", portions[Number(piece)]);
    else if (source === board && pass && target?.closest("[data-cook-pass]")) input("plate");
    else if (source === board && board.dataset.cookEnabled === "true") {
      input("gesture", rotated() ? { dx: dy, dy: -dx } : { dx, dy });
    }
    else if (target?.closest("[data-cook-target]")) {
      if (ingredient !== undefined) input(`ingredient:${ingredient}`);
      else if (source.dataset.tableDrag) input(source.dataset.tableDrag);
    }
  }, { signal });
  stage.addEventListener("pointercancel", event => { if (event.pointerId === drag?.id) clearDrag(); }, { signal });
  stage.addEventListener("lostpointercapture", event => {
    if (event.target === stage && event.pointerId === drag?.id) clearDrag();
  }, { signal });
  stage.addEventListener("click", event => {
    if (!event.detail) return;
    if (suppressed && performance.now() <= suppressed.until &&
        (suppressed.source.contains(event.target) || event.target === stage)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    suppressed = undefined;
  }, { signal, capture: true });
  board.addEventListener("click", () => {
    if (board.dataset.cookEnabled === "true") input("station");
  }, { signal });
  pass?.addEventListener("click", () => input("plate"), { signal });
  waste?.addEventListener("click", () => input("waste"), { signal });

  function rotated() {
    return surface.closest(".cook-touch") && matchMedia("(orientation: portrait)").matches;
  }

  function clearDrag() {
    drag?.ghost?.remove();
    view.classList.remove("cook-drop-ready");
    drag = undefined;
  }

  function select(id) {
    if (id === selected) return;
    selected = id;
    if (!movement.matches) top.animate([{ transform: "scale(.96)" }, { transform: "none" }], 160);
  }

  return {
    configure, setFood, showDish, addPortion, setSample, perform, select, refreshTargets,
    dispose() {
      clearDrag();
      effect?.cancel();
      events.abort();
    },
  };
}
