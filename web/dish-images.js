import { esc } from "./common.js";
import { icon } from "./icons.js";
import { dishArtwork, recipeArtwork } from "./workshop-art.js";
import { atlasArtwork } from "./atlas-art.js";
import { regionalArtwork } from "./regional-art.js";

const references = {
  "book-120": ["中国潮州美食网", "https://www.czcityofgastronomy.com/detail/1926"],
  "book-128": ["辽宁日报", "https://news.lnd.com.cn/system/2026/02/19/030547175.shtml"],
  "book-137": ["新华网", "https://www.xinhuanet.com/world/2018-06/10/c_1122963482.htm"],
  "book-145": ["河北旅游", "https://m.hebeitour.com.cn/c/2020-06-17/502842.html"],
  "book-371": ["中国非物质文化遗产网", "https://www.ihchina.cn/art/detail/id/23791.html"],
  "book-379": ["中国非物质文化遗产网", "https://www.ihchina.cn/art/detail/id/14649.html"],
};

function imageInfo(item, recipeId) {
  if (!recipeId && typeof item.archive?.coverUrl === "string" &&
      /^(?:\/api\/uploads\/|https?:\/\/)/.test(item.archive.coverUrl)) {
    return { kind: "uploaded", url: item.archive.coverUrl };
  }
  if (!recipeId && /^[a-f0-9-]{36}$/.test(item.contributorPhoto?.id ?? "")) {
    return { kind: "contributed", id: item.contributorPhoto.id, credit: item.contributorPhoto.credit };
  }
  const key = recipeId || dishArtwork[item.id];
  const custom = recipeArtwork[key];
  if (custom) return { kind: "generated", id: custom[1], columns: 3, rows: 4, page: custom[0], key };
  if (Number.isInteger(item.image)) return { kind: "photo", id: item.image, columns: 3, rows: 2 };
  const atlas = regionalArtwork[item.id] ?? atlasArtwork[item.id];
  if (atlas) {
    const [page, id, subject] = atlas;
    return { kind: "atlas", id, columns: 4, rows: 4, page, subject };
  }
  return {};
}

export function dishImageCaption(item, recipeId) {
  const { subject, kind, credit } = imageInfo(item, recipeId);
  if (!kind) return "";
  if (kind === "uploaded") return "档案实拍配图";
  if (kind === "contributed") return credit ? `投稿配图 · ${credit}` : "投稿配图";
  return subject ? `AI 生成示意图 · ${subject}` : "AI 生成菜品示意图";
}

function imageSource(item, { kind, id, page, url }) {
  if (kind === "uploaded") return url;
  if (kind === "contributed") return `/api/archive-photos/${id}`;
  if (kind === "photo") return "/assets/dishes.webp";
  const filename = kind === "atlas" ? "heritage-plate" : "workshop-dishes";
  const revision = kind === "atlas" && item.id.startsWith("gx-") ? "?v=gx-photo-1" : "";
  return `/assets/${filename}-${page}.webp${revision}`;
}

export function dishShareArtwork(item, recipeId) {
  if (!item) return undefined;
  const info = imageInfo(item, recipeId);
  if (!info.kind) return undefined;
  return { src: imageSource(item, info), columns: info.columns ?? 1, rows: info.rows ?? 1,
    index: (info.kind === "contributed" || info.kind === "uploaded") ? 0 : info.id, caption: dishImageCaption(item, recipeId) };
}

function artwork(item, info, name) {
  const { kind, id, columns, rows, page } = info;
  if (!kind) return `<span class="dish-art dish-art-empty">${esc(item.category)}</span>`;
  if (kind === "contributed" || kind === "uploaded") {
    return `<span class="dish-art dish-art-contributed" role="img" aria-label="${esc(name)}配图"
      style="background-image:url('${esc(imageSource(item, info))}')"></span>`;
  }
  const x = (id % columns) * 100 / (columns - 1);
  const y = Math.floor(id / columns) * 100 / (rows - 1);
  const description = `${info.subject ?? name}示意图`;
  const sheet = page ? `--dish-page:url('${imageSource(item, info)}');` : "";
  return `<span class="dish-art dish-art-${kind}" role="img" aria-label="${esc(description)}"
    style="${sheet}--cell-x:${x}%;--cell-y:${y}%"></span>`;
}

export function dishIllustration(item) {
  return artwork(item, imageInfo(item), item.name);
}

export function dishMedia(item, recipeId, name = item.name) {
  const info = imageInfo(item, recipeId);
  if (!info.kind) return `<div class="dish-media">${artwork(item, info, name)}</div>`;
  return `<button class="dish-media" type="button" data-dish-image="${esc(item.id)}"
      data-art-recipe="${esc(recipeId ?? "")}" data-art-title="${esc(name)}"
      aria-label="放大查看${esc(name)}图片" aria-haspopup="dialog">
    ${artwork(item, info, name)}<span class="dish-media-action">${icon("expand", { size: 12 })}<span>放大看图</span></span>
  </button>`;
}

let viewer;
export function openDishImage(item, trigger) {
  const info = imageInfo(item, trigger.dataset.artRecipe);
  if (!info.kind) return;
  viewer ??= createViewer();
  viewer.open(item, trigger, info, trigger.dataset.artTitle || item.name);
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
    <button class="icon-button" type="button" data-close aria-label="关闭大图">${icon("close", { size: 18 })}</button>
  </header>
  <div class="dish-viewer-window" tabindex="0" aria-label="图片。按加减键缩放，放大后可拖动。">
    <div class="dish-viewer-sheet"></div>
  </div>
  <div class="dish-viewer-tools">
    <button type="button" class="icon-button" data-scale="out" aria-label="缩小图片">${icon("zoomOut", { size: 18 })}</button>
    <output aria-live="polite">100%</output>
    <button type="button" class="icon-button" data-scale="in" aria-label="放大图片">${icon("zoomIn", { size: 18 })}</button>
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
    open(item, button, info, name) {
      trigger = button;
      dialog.querySelector("h2").textContent = name;
      const caption = dialog.querySelector("[data-caption]");
      caption.textContent = (info.kind === "contributed" || info.kind === "uploaded") ? dishImageCaption(item)
        : info.subject ? `AI 生成示意图 · ${info.subject}` : "AI 生成菜品示意图";
      const appearance = references[info.key];
      const reference = appearance ?? (item.source ? ["项目名录", item.source] : null);
      if (reference) {
        const source = document.createElement("a");
        source.className = "text-link";
        source.href = reference[1];
        source.textContent = appearance ? `外观参考 · ${reference[0]}` : reference[0];
        source.target = "_blank";
        source.rel = "noopener noreferrer";
        caption.append(" · ", source);
      }
      sheet.innerHTML = artwork(item, info, name);
      if (!dialog.open) dialog.showModal();
      scale = 1;
      resize();
      viewport.scrollTo(0, 0);
      close.focus({ preventScroll: true });
    },
    close() { if (dialog.open) dialog.close(); },
  };
}
