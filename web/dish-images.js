import { esc } from "./common.js";

function imageKind(item) {
  if (Number.isInteger(item.image)) return "photo";
  if (Number.isInteger(item.motif)) return "illustration";
  return "";
}

function artwork(item) {
  const kind = imageKind(item);
  if (!kind) return `<span class="dish-art dish-art-empty">${esc(item.category)}</span>`;
  const photo = kind === "photo";
  const id = photo ? item.image : item.motif;
  const columns = photo ? 3 : 4;
  const rows = photo ? 2 : 3;
  const x = (id % columns) * 100 / (columns - 1);
  const y = Math.floor(id / columns) * 100 / (rows - 1);
  return `<span class="dish-art dish-art-${kind}" role="img"
    aria-label="${esc(item.name)}${photo ? "菜品示意图" : "所属类别插画"}"
    style="--cell-x:${x}%;--cell-y:${y}%"></span>`;
}

export function dishMedia(item) {
  if (!imageKind(item)) return `<div class="dish-media">${artwork(item)}</div>`;
  return `<button class="dish-media" type="button" data-dish-image="${esc(item.id)}"
      aria-label="放大查看${esc(item.name)}图片" aria-haspopup="dialog">
    ${artwork(item)}<span class="dish-media-action">放大看图</span>
  </button>`;
}

let viewer;
export function openDishImage(item, trigger) {
  if (!imageKind(item)) return;
  viewer ??= createViewer();
  viewer.open(item, trigger);
}

export function closeDishImage() {
  viewer?.close();
}

function createViewer() {
  const dialog = document.createElement("dialog");
  dialog.className = "dish-viewer";
  dialog.setAttribute("aria-labelledby", "dish-viewer-title");
  dialog.innerHTML = `<header class="dish-viewer-head">
    <div><h2 id="dish-viewer-title"></h2><p class="small muted" data-caption></p></div>
    <button class="icon-button" type="button" data-close aria-label="关闭大图">×</button>
  </header>
  <div class="dish-viewer-window" tabindex="0" aria-label="图片。按加减键缩放，放大后可拖动。">
    <div class="dish-viewer-sheet"></div>
  </div>
  <div class="dish-viewer-tools">
    <button type="button" class="icon-button" data-scale="out" aria-label="缩小图片">−</button>
    <output aria-live="polite">100%</output>
    <button type="button" class="icon-button" data-scale="in" aria-label="放大图片">＋</button>
    <button type="button" class="icon-button" data-scale="reset">适合窗口</button>
  </div>`;
  document.body.append(dialog);
  const viewport = dialog.querySelector(".dish-viewer-window");
  const sheet = dialog.querySelector(".dish-viewer-sheet");
  const output = dialog.querySelector("output");
  const minus = dialog.querySelector('[data-scale="out"]');
  const plus = dialog.querySelector('[data-scale="in"]');
  const close = dialog.querySelector("[data-close]");
  const pointers = new Map();
  let trigger, pinch;
  let scale = 1;
  let base = 1;

  const center = () => {
    const box = viewport.getBoundingClientRect();
    return { x: box.left + viewport.clientWidth / 2, y: box.top + viewport.clientHeight / 2 };
  };
  const draw = () => {
    const size = `${Math.round(base * scale)}px`;
    sheet.style.setProperty("--art-size", size);
    output.textContent = `${Math.round(scale * 100)}%`;
    minus.disabled = scale <= 1;
    plus.disabled = scale >= 4;
    viewport.dataset.zoomed = String(scale > 1);
  };
  function changeScale(next, anchor = center(), destination = anchor) {
    const art = sheet.firstElementChild;
    const before = art.getBoundingClientRect();
    const x = (anchor.x - before.left) / before.width;
    const y = (anchor.y - before.top) / before.height;
    scale = Math.min(4, Math.max(1, next));
    draw();
    const after = art.getBoundingClientRect();
    viewport.scrollBy(after.left + after.width * x - destination.x, after.top + after.height * y - destination.y);
  }
  function resize() {
    base = Math.max(1, Math.min(viewport.clientWidth, viewport.clientHeight));
    draw();
  }

  const observer = new ResizeObserver(() => { if (dialog.open) resize(); });
  observer.observe(viewport);
  function measurePinch() {
    const [a, b] = pointers.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, span: Math.hypot(a.x - b.x, a.y - b.y) };
  }
  viewport.addEventListener("pointerdown", event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    viewport.setPointerCapture(event.pointerId);
    if (pointers.size === 2) pinch = measurePinch();
  });
  viewport.addEventListener("pointermove", event => {
    const prior = pointers.get(event.pointerId);
    if (!prior) return;
    const point = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, point);
    if (pointers.size === 2) {
      const next = measurePinch();
      if (pinch?.span > 0) changeScale(scale * next.span / pinch.span, pinch, next);
      pinch = next;
    } else if (scale > 1) {
      viewport.scrollBy(prior.x - point.x, prior.y - point.y);
    }
  });
  function release(event) {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinch = undefined;
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) viewport.addEventListener(type, release);
  viewport.addEventListener("wheel", event => {
    if (!event.deltaY) return;
    event.preventDefault();
    changeScale(scale * (event.deltaY < 0 ? 1.25 : .8), { x: event.clientX, y: event.clientY });
  }, { passive: false });
  dialog.addEventListener("click", event => {
    const action = event.target.closest("[data-scale]")?.dataset.scale;
    if (action) changeScale(action === "reset" ? 1 : scale * (action === "in" ? 1.5 : 1 / 1.5));
    if (event.target === dialog || event.target.closest("[data-close]")) dialog.close();
  });
  dialog.addEventListener("keydown", event => {
    const factor = { "+": 1.5, "=": 1.5, "-": 1 / 1.5 }[event.key];
    if (factor || event.key === "0") {
      event.preventDefault();
      changeScale(factor ? scale * factor : 1);
    }
  });
  dialog.addEventListener("close", () => {
    pointers.clear();
    pinch = undefined;
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
  });
  return {
    open(item, button) {
      trigger = button;
      dialog.querySelector("h2").textContent = item.name;
      dialog.querySelector("[data-caption]").textContent = imageKind(item) === "photo" ? "菜品示意图" : `${item.category}类别插画`;
      sheet.innerHTML = artwork(item);
      if (!dialog.open) dialog.showModal();
      scale = 1;
      resize();
      viewport.scrollTo(0, 0);
      close.focus({ preventScroll: true });
    },
    close() { if (dialog.open) dialog.close(); },
  };
}
