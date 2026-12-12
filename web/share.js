import { api } from "./common.js";
import { icon } from "./icons.js";

const liveOrigin = "https://savorheritage.top";
const logo = "/assets/logo.svg?v=3";
const ink = "#221c19";
const paper = "#fbf5ea";
const fonts = '"Noto Sans SC", sans-serif';
const grades = {
  B: { ink: "#236353", wash: "#ddece2" },
  A: { ink: "#404b85", wash: "#e4e7f8" },
  S: { ink: "#704917", wash: "#fae9ca" },
};

let dialog;
let shareGeneration = 0;
let active;

function shareDestination(hash) {
  const local = location.hostname.startsWith("127.") ||
    ["localhost", "[::1]", "0.0.0.0"].includes(location.hostname);
  const url = new URL("/", local ? liveOrigin : location.origin);
  url.hash = hash;
  return url;
}

function imageLoader() {
  const cache = new Map();
  return path => {
    if (!path) return Promise.resolve(null);
    if (!cache.has(path)) {
      const image = new Image();
      image.src = path;
      cache.set(path, image.decode().then(() => image, () => null));
    }
    return cache.get(path);
  };
}

function box(ctx, x, y, width, height, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function text(ctx, string, x, y, size, weight = 600, color = ink) {
  ctx.font = `${weight} ${size}px ${fonts}`;
  ctx.fillStyle = color;
  ctx.fillText(string, x, y);
}

function limit(ctx, value, width) {
  const chars = Array.from(String(value ?? ""));
  if (ctx.measureText(chars.join("")).width <= width) return chars.join("");
  while (chars.length && ctx.measureText(chars.join("") + "…").width > width) chars.pop();
  return chars.join("") + "…";
}

function lines(ctx, value, x, y, width, size, step, count, color, weight) {
  ctx.font = `${weight} ${size}px ${fonts}`;
  const chars = Array.from(String(value ?? "").replace(/\s+/g, " ").trim());
  let start = 0;
  for (let row = 0; row < count && start < chars.length; row++) {
    if (row === count - 1) {
      text(ctx, limit(ctx, chars.slice(start).join(""), width), x, y + row * step, size, weight, color);
      return;
    }
    let end = start + 1;
    while (end < chars.length && ctx.measureText(chars.slice(start, end + 1).join("")).width <= width) end++;
    text(ctx, chars.slice(start, end).join("").trim(), x, y + row * step, size, weight, color);
    start = end;
  }
}

function paintTile(ctx, image, tile, x, y, w, h, radius) {
  box(ctx, x, y, w, h, radius, "#eadfce");
  if (!image) return;
  const sourceW = image.naturalWidth / tile.columns;
  const sourceH = image.naturalHeight / tile.rows;
  const cropW = Math.min(sourceW, sourceH * w / h);
  const cropH = Math.min(sourceH, sourceW * h / w);
  const srcX = (tile.index % tile.columns) * sourceW + (sourceW - cropW) / 2;
  const srcY = Math.floor(tile.index / tile.columns) * sourceH + (sourceH - cropH) / 2;
  ctx.save();
  ctx.clip();
  ctx.drawImage(image, srcX, srcY, cropW, cropH, x, y, w, h);
  ctx.restore();
}

function paintBatch(ctx, items, images) {
  const columns = Math.min(items.length, items.length > 6 ? 5 : 3);
  const rows = Math.ceil(items.length / columns);
  const gap = 15;
  const tileWidth = Math.min(235, (832 - (columns - 1) * gap) / columns);
  const tileHeight = rows > 1 ? 158 : 295;
  const startY = rows > 1 ? 294 : 350;
  for (const [index, item] of items.entries()) {
    const row = Math.floor(index / columns);
    const rowCount = Math.min(columns, items.length - row * columns);
    const x = (960 - (rowCount * tileWidth + (rowCount - 1) * gap)) / 2 +
      (index % columns) * (tileWidth + gap);
    const y = startY + row * (tileHeight + 68);
    paintTile(ctx, images[index], item.artwork, x, y, tileWidth, tileHeight, 16);
    const color = grades[item.grade] ?? grades.B;
    box(ctx, x + 9, y + 9, 35, 33, 10, color.wash);
    text(ctx, item.grade, x + 20, y + 32, 18, 760, color.ink);
    ctx.font = `650 20px ${fonts}`;
    text(ctx, limit(ctx, item.name, tileWidth - 10), x + 4, y + tileHeight + 29, 20, 650);
  }
}

function paintRanking(ctx, rows, pictures, images, top) {
  const height = (790 - top + 12) / 4;
  rows.forEach((row, index) => {
    const y = top + index * height;
    const mid = y + (height - 12) / 2;
    const accent = row.featured ? "#fff8ee" : "#92372d";
    box(ctx, 64, y, 832, height - 12, 24, row.featured ? "#92372d" : "#fffdf7");
    ctx.textAlign = "center";
    text(ctx, row.rank ?? "—", 122, mid + 11, row.rank > 999 ? 24 : 32, 760, accent);
    ctx.textAlign = "start";
    paintTile(ctx, images[index], pictures[index], 176, mid - 42, 84, 84, 16);
    ctx.font = `740 32px ${fonts}`;
    text(ctx, limit(ctx, row.name, 416), 286, mid - 3, 32, 740, row.featured ? accent : ink);
    ctx.font = `500 21px ${fonts}`;
    text(ctx, limit(ctx, row.place, 405), 286, mid + 31, 21, 500, row.featured ? "#f6dbcc" : "#706150");
    ctx.textAlign = "right";
    text(ctx, row.votes + " 票", 864, mid + 10, row.votes > 99999 ? 23 : 29, 720, accent);
    ctx.textAlign = "start";
  });
  text(ctx, "累计支持 · 同票并列 · 配图出处见美食档案", 64, 817, 18, 450, "#655b50");
}

function paintCode(ctx, code) {
  const maxSize = 224;
  const module = Math.floor(maxSize / (code.size + 8));
  const quiet = 4 * module;
  const size = (code.size + 8) * module;
  const left = 651 + Math.floor((maxSize - size) / 2);
  const top = 985 + Math.floor((maxSize - size) / 2);
  ctx.fillStyle = "#fff";
  ctx.fillRect(651, 985, maxSize, maxSize);
  ctx.fillStyle = "#151412";
  for (let y = 0; y < code.size; y++) {
    for (let x = 0; x < code.size; x++) {
      if (code.getModule(x, y)) ctx.fillRect(left + quiet + x * module, top + quiet + y * module, module, module);
    }
  }
}

async function createPoster(spec, url) {
  const loadImage = imageLoader();
  const pictures = spec.batch ? spec.batch.map(item => item.artwork) : spec.pictures ?? [];
  const [{ QrCode }, images, mark] = await Promise.all([
    import("./assets/qrcodegen.js"),
    Promise.all(pictures.map(art => loadImage(art?.src))),
    loadImage(logo),
    document.fonts.load(`650 32px ${fonts}`, "寻味非遗"),
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 1280;
  const ctx = canvas.getContext("2d");
  const color = grades[spec.grade] ?? { ink: "#92372d", wash: "#eedbd0" };
  const bg = ctx.createLinearGradient(0, 0, 960, 1100);
  bg.addColorStop(0, paper);
  bg.addColorStop(1, color.wash);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 960, 1280);

  box(ctx, 64, 56, 55, 55, 16, "#e6d6c3");
  if (mark) ctx.drawImage(mark, 72, 64, 39, 39);
  text(ctx, "寻味非遗", 134, 93, 30, 720);
  text(ctx, spec.kind, 64, 165, 23, 700, color.ink);
  lines(ctx, spec.title, 64, 241, 832, 64, 74, 2, ink, 820);
  const heroY = ctx.measureText(spec.title).width > 832 ? 367 : 289;
  if (spec.ranking) {
    paintRanking(ctx, spec.ranking, pictures, images, heroY);
  } else if (spec.batch) {
    paintBatch(ctx, spec.batch, images);
    text(ctx, "配图出处见各卡牌对应档案", 64, 816, 18, 450, "#655b50");
  }
  else if (pictures.length) {
    const gap = 18;
    const width = (832 - (pictures.length - 1) * gap) / pictures.length;
    pictures.forEach((tile, index) => paintTile(ctx, images[index], tile,
      64 + index * (width + gap), heroY, width, 793 - heroY, 32));
    const caption = pictures.filter(Boolean).map(tile => tile.caption).filter(Boolean);
    if (caption.length && (pictures.length === 1 || caption.every(note => note.startsWith("AI 生成")))) {
      ctx.font = `450 18px ${fonts}`;
      text(ctx, limit(ctx, pictures.length === 1 ? caption[0] : "AI 生成示意图", 832), 64, 816, 18, 450, "#655b50");
    }
  } else {
    box(ctx, 64, heroY, 832, 504 - (heroY - 289), 32, color.wash);
    if (mark) ctx.drawImage(mark, 386, (heroY + 793) / 2 - 94, 188, 188);
  }
  if (spec.meta) {
    ctx.font = `720 30px ${fonts}`;
    text(ctx, limit(ctx, spec.meta, 832), 64, 866, 30, 720, color.ink);
  }
  lines(ctx, spec.summary, 64, 914, 832, 25, 34, 2, "#56483e", 520);
  box(ctx, 64, 972, 832, 252, 32, "#fffdf7");
  text(ctx, spec.scanLabel ?? "扫码打开寻味非遗", 94, 1087, 34, 780);
  ctx.font = `500 25px ${fonts}`;
  text(ctx, limit(ctx, url.host, 520), 94, 1133, 25, 500, "#6a584a");
  paintCode(ctx, QrCode.encodeText(url.href, QrCode.Ecc.MEDIUM));
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("分享图生成失败");
  return new File([blob], `寻味非遗-${spec.title.replace(/[\\/:*?"<>|]/g, "-").slice(0, 52)}.png`, { type: "image/png" });
}

function createDialog() {
  const element = document.createElement("dialog");
  element.className = "share-dialog";
  element.setAttribute("aria-labelledby", "share-dialog-title");
  element.innerHTML = `<header class="share-dialog-head">
    <h2 id="share-dialog-title">分享图</h2>
    <span class="dragon-mini" data-dragon="letter" aria-hidden="true"></span>
    <button class="icon-button" type="button" data-close-share aria-label="关闭分享">${icon("close", { size: 18 })}</button>
  </header>
  <div class="share-body">
    <div class="share-preview" data-share-preview></div>
    <div class="share-controls">
      <p class="small muted" data-share-note></p>
      <div class="actions">
        <a class="button primary" data-save-poster hidden>${icon("arrowDown", { size: 16 })} 保存分享图</a>
        <button type="button" class="button" data-native-poster hidden>分享图片</button>
        <button type="button" class="button" data-copy-poster hidden>复制图片</button>
      </div>
      <label class="share-link-label">分享链接
        <span class="share-link-controls"><input class="input" readonly data-share-link>
        <button type="button" class="button" data-copy-share>复制链接</button></span>
      </label>
      <p class="small form-message" role="status" data-share-status></p>
    </div>
  </div>`;
  document.body.append(element);
  const message = element.querySelector("[data-share-status]");
  const field = element.querySelector("[data-share-link]");
  element.addEventListener("close", () => {
    if (element.open) return;
    const previous = active;
    active = undefined;
    shareGeneration++;
    if (previous?.objectUrl) URL.revokeObjectURL(previous.objectUrl);
    if (previous?.trigger?.isConnected) previous.trigger.focus({ preventScroll: true });
  });
  element.addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (event.target === element || button?.hasAttribute("data-close-share")) { element.close(); return; }
    const share = active;
    if (!share || !button) return;
    if (button.hasAttribute("data-copy-share")) {
      try {
        await navigator.clipboard.writeText(field.value);
        if (active === share) message.textContent = "链接已复制。";
      } catch {
        if (active !== share) return;
        field.focus();
        field.select();
        message.textContent = "链接已选中，可手动复制。";
      }
    } else if (share.file && button.hasAttribute("data-native-poster")) {
      try { await navigator.share({ files: [share.file], title: share.title, url: share.url.href }); }
      catch (error) {
        if (active === share && error.name !== "AbortError") message.textContent = "可先保存分享图，再发送给朋友。";
      }
    } else if (share.file && button.hasAttribute("data-copy-poster")) {
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": share.file })]);
        if (active === share) message.textContent = "分享图已复制。";
      } catch { if (active === share) message.textContent = "可先保存分享图，再发送给朋友。"; }
    }
  });
  return element;
}

export function closeSharePoster() {
  if (dialog?.open) dialog.close();
}

export async function openSharePoster(spec, trigger) {
  dialog ??= createDialog();
  const generation = ++shareGeneration;
  if (active?.objectUrl) URL.revokeObjectURL(active.objectUrl);
  const share = { title: spec.title, trigger, url: shareDestination(spec.target) };
  active = share;
  const preview = dialog.querySelector("[data-share-preview]");
  const save = dialog.querySelector("[data-save-poster]");
  const native = dialog.querySelector("[data-native-poster]");
  const copy = dialog.querySelector("[data-copy-poster]");
  const message = dialog.querySelector("[data-share-status]");
  const note = dialog.querySelector("[data-share-note]");
  const link = dialog.querySelector("[data-share-link]");
  const linkCopy = dialog.querySelector("[data-copy-share]");
  preview.replaceChildren();
  preview.setAttribute("aria-busy", "true");
  save.hidden = native.hidden = copy.hidden = true;
  link.value = share.url.href;
  linkCopy.disabled = Boolean(spec.invite && share.url.origin === location.origin);
  message.textContent = "正在生成分享图…";
  note.textContent = "保存分享图发给朋友，对方扫码即可打开。";
  if (!dialog.open) dialog.showModal();
  dialog.querySelector("[data-close-share]").focus();

  try {
    if (spec.invite && share.url.origin === location.origin) {
      try {
        const { token } = await api("/api/cards/share", {});
        const [route, query] = share.url.hash.slice(1).split("?", 2);
        const parameters = new URLSearchParams(query);
        parameters.set("invite", token);
        share.url.hash = `${route}?${parameters}`;
        if (shareGeneration === generation) note.textContent = "朋友扫码后登录，你有机会获得 1 次抽卡。";
      } catch {
        // Sharing remains available if the invitation service is unreachable.
      }
    }
    if (shareGeneration !== generation || !dialog.open) return;
    link.value = share.url.href;
    linkCopy.disabled = false;
    const file = await createPoster(spec, share.url);
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    if (shareGeneration !== generation || !dialog.open) return;
    const image = new Image();
    image.src = dataUrl;
    image.alt = `${spec.title}分享图，含网站二维码`;
    preview.replaceChildren(image);
    share.file = file;
    share.objectUrl = URL.createObjectURL(file);
    save.href = share.objectUrl;
    save.download = file.name;
    save.hidden = false;
    native.hidden = !navigator.canShare?.({ files: [file] });
    copy.hidden = !("ClipboardItem" in window && navigator.clipboard?.write);
    message.textContent = "";
  } catch {
    if (shareGeneration === generation && dialog.open) message.textContent = "分享图生成失败，仍可复制链接。";
  } finally {
    if (shareGeneration === generation) preview.removeAttribute("aria-busy");
  }
}
