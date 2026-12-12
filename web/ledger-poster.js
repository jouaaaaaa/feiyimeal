import { icon } from "./icons.js";

const LIVE_ORIGIN = "https://savorheritage.top";
const SERIF_FONT = '"Noto Serif SC", "Songti SC", "STSong", serif';
const SANS_FONT = '"Noto Sans SC", "PingFang SC", sans-serif';
const CN_NUM = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"];

let exportDialog;
let activeExport;
let exportGeneration = 0;

export function ledgerShareUrl() {
  const local = location.hostname.startsWith("127.") ||
    ["localhost", "[::1]", "0.0.0.0"].includes(location.hostname);
  const url = new URL("/", local ? LIVE_ORIGIN : location.origin);
  url.hash = "home";
  return url;
}

export function ledgerCompletionDate(state, fallbackDay) {
  const dates = Array.from(state.values()).filter(v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v));
  dates.sort();
  return dates.length ? dates[dates.length - 1] : fallbackDay;
}

export function stampMedallionLayout(count, scrollLeft = 104, scrollWidth = 1472) {
  const topCount = Math.ceil(count / 2);
  const bottomCount = count - topCount;
  const radius = 78;
  const positions = [];
  const rowSpecs = [
    { n: topCount, cy: 452 },
    { n: bottomCount, cy: 678 },
  ];
  const innerPad = 112;
  const span = scrollWidth - innerPad * 2;
  const topStep = topCount > 1 ? span / (topCount - 1) : 0;
  let idx = 0;
  for (const { n, cy } of rowSpecs) {
    if (!n) continue;
    const step = topStep || 0;
    const rowWidth = (n - 1) * step;
    const startX = scrollLeft + (scrollWidth - rowWidth) / 2;
    for (let i = 0; i < n; i++) {
      positions.push({
        index: idx,
        cx: Math.round(startX + i * step),
        cy,
        r: radius,
        tilt: (idx % 2 === 0 ? -1 : 1) * (0.09 + (idx % 3) * 0.025),
        round: idx % 2 === 1,
      });
      idx++;
    }
  }
  return positions;
}

function loadImage(src) {
  if (!src) return Promise.resolve(null);
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoller(ctx, x, w, topY, height) {
  const knobW = Math.round(w * 0.66);
  const knobX = x + (w - knobW) / 2;
  const knobH = 30;

  // Top & bottom dark ebony wooden knobs
  for (const ky of [topY - knobH + 4, topY + height - 4]) {
    const kg = ctx.createLinearGradient(knobX, ky, knobX + knobW, ky);
    kg.addColorStop(0, "#1d1410");
    kg.addColorStop(0.28, "#4c362a");
    kg.addColorStop(0.58, "#332219");
    kg.addColorStop(1, "#160f0b");
    ctx.fillStyle = kg;
    ctx.beginPath();
    ctx.roundRect(knobX, ky, knobW, knobH, 8);
    ctx.fill();

    // Burnished brass collar ring
    const collarY = ky < topY ? topY - 8 : topY + height - 2;
    const cg = ctx.createLinearGradient(knobX - 4, collarY, knobX + knobW + 4, collarY);
    cg.addColorStop(0, "#7c5c2d");
    cg.addColorStop(0.35, "#e6c989");
    cg.addColorStop(0.7, "#b68e4d");
    cg.addColorStop(1, "#6c4e24");
    ctx.fillStyle = cg;
    ctx.fillRect(knobX - 4, collarY, knobW + 8, 9);
  }

  // Main brocade scroll shaft
  ctx.save();
  const rg = ctx.createLinearGradient(x, topY, x + w, topY);
  rg.addColorStop(0, "#7c5e31");
  rg.addColorStop(0.18, "#cda867");
  rg.addColorStop(0.38, "#e8ce93");
  rg.addColorStop(0.65, "#c29b59");
  rg.addColorStop(0.88, "#94713c");
  rg.addColorStop(1, "#6b4f26");
  ctx.fillStyle = rg;
  ctx.beginPath();
  ctx.roundRect(x, topY, w, height, 10);
  ctx.fill();

  // Clip & draw procedural traditional auspicious cloud/wave brocade pattern
  ctx.clip();
  ctx.strokeStyle = "rgba(104, 72, 30, 0.24)";
  ctx.lineWidth = 1.6;
  for (let py = topY + 20; py < topY + height - 10; py += 46) {
    ctx.beginPath();
    ctx.arc(x + w * 0.34, py, 16, Math.PI * 0.15, Math.PI * 1.35);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + w * 0.68, py + 18, 15, Math.PI * 0.9, Math.PI * 2.15);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + 6, py + 23);
    ctx.bezierCurveTo(x + w * 0.35, py + 12, x + w * 0.65, py + 34, x + w - 6, py + 23);
    ctx.stroke();
  }
  // Subtle vertical silk highlight & rim lines
  ctx.strokeStyle = "rgba(255, 245, 218, 0.34)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x + w * 0.34, topY);
  ctx.lineTo(x + w * 0.34, topY + height);
  ctx.stroke();

  ctx.strokeStyle = "rgba(74, 51, 22, 0.45)";
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 1, topY + 1, w - 2, height - 2);
  ctx.restore();
}

function drawCornerFret(ctx, x, y, dx, dy, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y + dy * 28);
  ctx.lineTo(x, y);
  ctx.lineTo(x + dx * 28, y);
  ctx.moveTo(x + dx * 8, y + dy * 20);
  ctx.lineTo(x + dx * 8, y + dy * 8);
  ctx.lineTo(x + dx * 20, y + dy * 8);
  ctx.stroke();
  ctx.restore();
}

function drawSwallow(ctx, x, y, scale, flip = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale * flip, scale);
  ctx.fillStyle = "#261d17";
  // Body
  ctx.beginPath();
  ctx.moveTo(-22, 4);
  ctx.quadraticCurveTo(-2, -9, 20, -3);
  ctx.quadraticCurveTo(3, 5, -14, 9);
  ctx.closePath();
  ctx.fill();
  // Upper wing
  ctx.beginPath();
  ctx.moveTo(-4, -2);
  ctx.quadraticCurveTo(6, -24, 24, -29);
  ctx.quadraticCurveTo(14, -12, 8, -2);
  ctx.closePath();
  ctx.fill();
  // Lower wing
  ctx.beginPath();
  ctx.moveTo(-3, 2);
  ctx.quadraticCurveTo(6, 17, 22, 20);
  ctx.quadraticCurveTo(9, 10, 5, 2);
  ctx.closePath();
  ctx.fill();
  // Forked tail
  ctx.beginPath();
  ctx.moveTo(-16, 4);
  ctx.lineTo(-34, -3);
  ctx.lineTo(-22, 6);
  ctx.lineTo(-33, 14);
  ctx.lineTo(-14, 8);
  ctx.closePath();
  ctx.fill();
  // Soft vermilion throat accent
  ctx.fillStyle = "#a63829";
  ctx.beginPath();
  ctx.arc(14, -2, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawVerticalSeal(ctx, x, y, w, h, linesText) {
  ctx.save();
  ctx.fillStyle = "#a73124";
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 4);
  ctx.fill();
  ctx.strokeStyle = "rgba(251, 242, 226, 0.78)";
  ctx.lineWidth = 1.6;
  ctx.strokeRect(x + 3.5, y + 3.5, w - 7, h - 7);

  ctx.fillStyle = "#fbf2e3";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 18px ${SERIF_FONT}`;
  const step = (h - 16) / linesText.length;
  linesText.forEach((ch, i) => {
    ctx.fillText(ch, x + w / 2, y + 8 + step * (i + 0.5));
  });
  ctx.restore();
}

function drawSquareClearanceSeal(ctx, cx, cy, size) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.08);
  const half = size / 2;
  ctx.fillStyle = "rgba(167, 49, 36, 0.94)";
  ctx.beginPath();
  ctx.roundRect(-half, -half, size, size, 6);
  ctx.fill();
  ctx.strokeStyle = "#f7ecda";
  ctx.lineWidth = 2.2;
  ctx.strokeRect(-half + 5, -half + 5, size - 10, size - 10);

  ctx.fillStyle = "#f8efe0";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `800 ${Math.round(size * 0.34)}px ${SERIF_FONT}`;
  // Classical right-to-left vertical 2x2 chop: 通关 / 大吉
  const q = size * 0.21;
  ctx.fillText("通", q, -q + 1);
  ctx.fillText("关", q, q + 1);
  ctx.fillText("大", -q, -q + 1);
  ctx.fillText("吉", -q, q + 1);
  ctx.restore();
}

function drawBambooLeaf(ctx, x, y, angle, len) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(len * 0.45, -len * 0.24, len, 0);
  ctx.quadraticCurveTo(len * 0.45, len * 0.22, 0, 0);
  ctx.fill();
  ctx.restore();
}

function drawMedallion(ctx, pos, stamp, dateText) {
  const { cx, cy, r, tilt, round, index } = pos;
  const [, sealLabel, placeName] = stamp;

  ctx.save();
  // Soft paper medallion base
  ctx.shadowColor = "rgba(72, 50, 26, 0.16)";
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = "#f8f2e4";
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Concentric antique-gold borders
  ctx.save();
  ctx.strokeStyle = "#9d8052";
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = "rgba(181, 152, 102, 0.65)";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 6, 0, Math.PI * 2);
  ctx.stroke();

  // Decorative ink bamboo sprigs & cloud curls along upper-right & lower-left rim
  ctx.fillStyle = "rgba(88, 70, 48, 0.65)";
  ctx.strokeStyle = "rgba(88, 70, 48, 0.55)";
  ctx.lineWidth = 1.3;
  // Upper-right bamboo arc
  ctx.beginPath();
  ctx.arc(cx, cy, r + 2, -Math.PI * 0.44, Math.PI * 0.04);
  ctx.stroke();
  drawBambooLeaf(ctx, cx + r * 0.52, cy - r * 0.85, 0.48, 22);
  drawBambooLeaf(ctx, cx + r * 0.72, cy - r * 0.68, 0.88, 19);
  drawBambooLeaf(ctx, cx + r * 0.88, cy - r * 0.42, 1.32, 17);
  drawBambooLeaf(ctx, cx + r * 0.36, cy - r * 0.92, 0.16, 16);
  // Lower-left bamboo leaves + cloud curl
  drawBambooLeaf(ctx, cx - r * 0.74, cy + r * 0.64, -2.28, 19);
  drawBambooLeaf(ctx, cx - r * 0.88, cy + r * 0.40, -1.85, 17);
  ctx.beginPath();
  ctx.moveTo(cx - r - 12, cy - r * 0.25);
  ctx.bezierCurveTo(cx - r + 4, cy - r * 0.32, cx - r + 14, cy - r * 0.14, cx - r + 24, cy - r * 0.22);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx + r - 18, cy + r * 0.45);
  ctx.bezierCurveTo(cx + r - 4, cy + r * 0.38, cx + r + 8, cy + r * 0.54, cx + r + 16, cy + r * 0.46);
  ctx.stroke();

  // Station index above chop
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#7b6345";
  ctx.font = `600 13px ${SANS_FONT}`;
  const cn = CN_NUM[index] ?? String(index + 1);
  ctx.fillText(`第${cn}关`, cx, cy - 52);

  // Carved cinnabar seal stamp in center
  ctx.save();
  ctx.translate(cx, cy - 8);
  ctx.rotate(tilt);
  const sealR = 30;
  ctx.strokeStyle = "#a63024";
  ctx.fillStyle = "rgba(166, 48, 36, 0.08)";
  ctx.lineWidth = 2.6;
  if (round) {
    ctx.beginPath();
    ctx.arc(0, 0, sealR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.arc(0, 0, sealR - 4.5, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    const s = 54;
    ctx.beginPath();
    ctx.roundRect(-s / 2, -s / 2, s, s, 6);
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = 1.1;
    ctx.strokeRect(-s / 2 + 4.5, -s / 2 + 4.5, s - 9, s - 9);
  }
  ctx.fillStyle = "#a63024";
  ctx.font = `800 21px ${SERIF_FONT}`;
  ctx.fillText(sealLabel, 0, 1);
  ctx.restore();

  // Place title & date inside lower medallion
  ctx.fillStyle = "#2b1f17";
  ctx.font = `700 14.5px ${SERIF_FONT}`;
  ctx.fillText(placeName, cx, cy + 40);
  ctx.fillStyle = "#7c674f";
  ctx.font = `500 11px ${SANS_FONT}`;
  ctx.fillText(dateText, cx, cy + 57);
  ctx.restore();
}

function paintQrBox(ctx, code, x, y, boxSize) {
  ctx.save();
  // Antique-gold framed white QR card
  ctx.fillStyle = "#fffdf8";
  ctx.beginPath();
  ctx.roundRect(x, y, boxSize, boxSize, 8);
  ctx.fill();
  ctx.strokeStyle = "#b2935e";
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 1, y + 1, boxSize - 2, boxSize - 2);
  ctx.strokeStyle = "rgba(178, 147, 94, 0.42)";
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 5, y + 5, boxSize - 10, boxSize - 10);

  const innerPad = 10;
  const avail = boxSize - innerPad * 2;
  const quietModules = 2;
  const totalModules = code.size + quietModules * 2;
  const mod = Math.floor(avail / totalModules);
  const actual = totalModules * mod;
  const startX = x + Math.floor((boxSize - actual) / 2) + quietModules * mod;
  const startY = y + Math.floor((boxSize - actual) / 2) + quietModules * mod;
  ctx.fillStyle = "#1d1611";
  for (let row = 0; row < code.size; row++) {
    for (let col = 0; col < code.size; col++) {
      if (code.getModule(col, row)) {
        ctx.fillRect(startX + col * mod, startY + row * mod, mod, mod);
      }
    }
  }
  ctx.restore();
}

export async function renderLedgerScroll({ stamps, state, user, completedDay, url }) {
  const targetUrl = url ?? ledgerShareUrl();
  const [{ QrCode }, mountains, mapArt, dragonSeal, logoImg] = await Promise.all([
    import("./assets/qrcodegen.js"),
    loadImage("/assets/reference-ink-mountains.webp"),
    loadImage("/assets/paper-room-map.webp"),
    loadImage("/assets/dragon-seal.webp"),
    loadImage("/assets/logo.svg?v=3"),
    document.fonts?.load?.(`700 72px ${SERIF_FONT}`, "寻味通关文牒初逢踏遍阅卷识味开玩点灶学艺解谜集卡记源辨录大吉").catch(() => {}),
    document.fonts?.load?.(`600 22px ${SANS_FONT}`, "寻味非遗持牒人扫码通关日期").catch(() => {}),
  ]);

  const W = 1680;
  const H = 1120;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  // 1. Clean parchment outer backdrop
  ctx.fillStyle = "#faf5ea";
  ctx.fillRect(0, 0, W, H);

  const rollerW = 74;
  const leftRollerX = 28;
  const rightRollerX = W - 28 - rollerW;
  const scrollX = leftRollerX + rollerW;
  const scrollW = rightRollerX - scrollX;
  const scrollY = 44;
  const scrollH = H - 88;

  // Soft outer shadow beneath the scroll
  ctx.save();
  ctx.shadowColor = "rgba(44, 30, 16, 0.22)";
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle = "#f2e8d2";
  ctx.fillRect(scrollX, scrollY, scrollW, scrollH);
  ctx.restore();

  // 2. Top & bottom silk brocade mounting bands (天头地脚)
  const trimH = 22;
  const trimGrad = ctx.createLinearGradient(scrollX, 0, scrollX + scrollW, 0);
  trimGrad.addColorStop(0, "#977e57");
  trimGrad.addColorStop(0.5, "#baa175");
  trimGrad.addColorStop(1, "#977e57");
  ctx.fillStyle = trimGrad;
  ctx.fillRect(scrollX, scrollY, scrollW, trimH);
  ctx.fillRect(scrollX, scrollY + scrollH - trimH, scrollW, trimH);

  // 3. Inner antique Xuan-paper field
  const paperX = scrollX;
  const paperY = scrollY + trimH;
  const paperW = scrollW;
  const paperH = scrollH - trimH * 2;
  const paperGrad = ctx.createLinearGradient(paperX, paperY, paperX, paperY + paperH);
  paperGrad.addColorStop(0, "#f7f1e2");
  paperGrad.addColorStop(0.45, "#f2e7d0");
  paperGrad.addColorStop(1, "#f6eedc");
  ctx.fillStyle = paperGrad;
  ctx.fillRect(paperX, paperY, paperW, paperH);

  // Subtle Xuan-paper organic fiber grain (deterministic pseudo-random speckles)
  ctx.save();
  for (let i = 0; i < 420; i++) {
    const gx = paperX + ((i * 397) % paperW);
    const gy = paperY + ((i * 613) % paperH);
    const gw = 1 + (i % 3);
    ctx.fillStyle = i % 2 === 0 ? "rgba(138, 108, 68, 0.045)" : "rgba(255, 250, 238, 0.14)";
    ctx.fillRect(gx, gy, gw, 1.2);
  }
  ctx.restore();

  // 4. Lower-middle scenic antique ink-wash landscape band (matching reference scroll painting band)
  const sceneTop = 438;
  const sceneH = 382;
  ctx.save();
  ctx.beginPath();
  ctx.rect(paperX + 18, sceneTop, paperW - 36, sceneH);
  ctx.clip();

  // Warm antique tea-gold wash band behind landscape
  const bandGrad = ctx.createLinearGradient(0, sceneTop, 0, sceneTop + sceneH);
  bandGrad.addColorStop(0, "rgba(196, 168, 120, 0.02)");
  bandGrad.addColorStop(0.28, "rgba(180, 148, 100, 0.28)");
  bandGrad.addColorStop(0.82, "rgba(164, 134, 88, 0.34)");
  bandGrad.addColorStop(1, "rgba(196, 168, 120, 0.04)");
  ctx.fillStyle = bandGrad;
  ctx.fillRect(paperX + 18, sceneTop, paperW - 36, sceneH);

  if (mountains) {
    ctx.globalAlpha = 0.34;
    ctx.drawImage(mountains, paperX + 18, sceneTop + 12, paperW - 36, sceneH - 12);
    ctx.globalAlpha = 1;
  }
  if (mapArt) {
    ctx.globalAlpha = 0.16;
    ctx.drawImage(mapArt, paperX + paperW - 560, sceneTop + 34, 520, 320);
    ctx.globalAlpha = 1;
  }
  // Soft top/bottom parchment feathering over landscape
  const topFade = ctx.createLinearGradient(0, sceneTop, 0, sceneTop + 92);
  topFade.addColorStop(0, "rgba(243, 233, 211, 0.96)");
  topFade.addColorStop(1, "rgba(243, 233, 211, 0)");
  ctx.fillStyle = topFade;
  ctx.fillRect(paperX + 18, sceneTop, paperW - 36, 92);

  const botFade = ctx.createLinearGradient(0, sceneTop + sceneH - 60, 0, sceneTop + sceneH);
  botFade.addColorStop(0, "rgba(245, 236, 217, 0)");
  botFade.addColorStop(1, "rgba(245, 236, 217, 0.94)");
  ctx.fillStyle = botFade;
  ctx.fillRect(paperX + 18, sceneTop + sceneH - 60, paperW - 36, 60);
  ctx.restore();

  // Inner double classical rule border + corner fretwork
  const fx = paperX + 28;
  const fy = paperY + 22;
  const fw = paperW - 56;
  const fh = paperH - 44;
  ctx.strokeStyle = "#b39562";
  ctx.lineWidth = 2.2;
  ctx.strokeRect(fx, fy, fw, fh);
  ctx.strokeStyle = "rgba(179, 149, 98, 0.45)";
  ctx.lineWidth = 1;
  ctx.strokeRect(fx + 7, fy + 7, fw - 14, fh - 14);
  drawCornerFret(ctx, fx + 12, fy + 12, 1, 1, "#9d7e4e");
  drawCornerFret(ctx, fx + fw - 12, fy + 12, -1, 1, "#9d7e4e");
  drawCornerFret(ctx, fx + 12, fy + fh - 12, 1, -1, "#9d7e4e");
  drawCornerFret(ctx, fx + fw - 12, fy + fh - 12, -1, -1, "#9d7e4e");

  // 5. Header Zone — Classical Banner, Title, Cinnabar Seal & Swallows
  const centerX = W / 2;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#b29360";
  ctx.font = `700 30px Georgia, "Times New Roman", serif`;
  ctx.fillText("S A V O R   H E R I T A G E   ·   X U N W E I   F E I Y I", centerX, 134);

  // Main calligraphic title
  const titleText = "寻 味 通 关 文 牒";
  ctx.fillStyle = "#231912";
  ctx.font = `800 72px ${SERIF_FONT}`;
  ctx.fillText(titleText, centerX - 24, 218);

  // Vertical cinnabar seal & red caption beside title (like reference scroll)
  const titleW = ctx.measureText(titleText).width;
  const sealX = Math.round(centerX - 24 + titleW / 2 + 18);
  drawVerticalSeal(ctx, sealX, 174, 34, 84, ["寻", "味", "印"]);
  ctx.textAlign = "left";
  ctx.fillStyle = "#a63124";
  ctx.font = `700 18px Georgia, serif`;
  ctx.fillText("Heritage", sealX + 46, 206);
  ctx.fillText("Passport", sealX + 46, 230);

  // Swallows swooping gracefully on upper-left & upper-right
  drawSwallow(ctx, fx + 128, 224, 1.05, 1);
  drawSwallow(ctx, fx + 184, 190, 0.72, 1);
  drawSwallow(ctx, fx + fw - 156, 218, 0.96, -1);
  drawSwallow(ctx, fx + fw - 102, 250, 0.66, -1);

  // Holder & completion date line
  const holder = user?.nickname || user?.username || "寻味旅人";
  const doneDate = completedDay || ledgerCompletionDate(state, "");
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(doneDate);
  const formattedDate = dateMatch ? `${dateMatch[1]} 年 ${Number(dateMatch[2])} 月 ${Number(dateMatch[3])} 日` : doneDate;
  ctx.textAlign = "center";
  ctx.fillStyle = "#5c4835";
  ctx.font = `600 21px ${SERIF_FONT}`;
  const subParts = [`持牒人：${holder}`];
  if (formattedDate) subParts.push(`通关日期：${formattedDate}`);
  subParts.push(`全卷 ${stamps.length} 关集印圆满`);
  ctx.fillText(subParts.join("   ｜   "), centerX, 294);

  // Ornamental thin rule under header
  ctx.strokeStyle = "rgba(172, 142, 92, 0.55)";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(fx + 140, 324);
  ctx.lineTo(centerX - 110, 324);
  ctx.moveTo(centerX + 110, 324);
  ctx.lineTo(fx + fw - 140, 324);
  ctx.stroke();
  ctx.fillStyle = "#917448";
  ctx.font = `700 19px ${SERIF_FONT}`;
  ctx.fillText("· 十 一 关 集 印 ·", centerX, 324);

  // Subtle mascot seal artwork tucked gracefully on lower-left corner of landscape
  if (dragonSeal) {
    ctx.save();
    ctx.globalAlpha = 0.88;
    const dw = 152;
    const dh = Math.round((dragonSeal.naturalHeight / (dragonSeal.naturalWidth || 1)) * dw);
    ctx.drawImage(dragonSeal, fx + 34, 792 - dh, dw, dh);
    ctx.restore();
  }

  // 6. Eleven Circular Bamboo-Wreath Stamp Medallions
  const layout = stampMedallionLayout(stamps.length, paperX, paperW);
  for (const pos of layout) {
    const stamp = stamps[pos.index];
    const rawDate = state.get(stamp[0]);
    const dateLabel = rawDate === "legacy" ? "旧章已收" : rawDate ? rawDate.replaceAll("-", ".") : "已落章";
    drawMedallion(ctx, pos, stamp, dateLabel);
  }

  // 7. Bottom Clearance Attestation + Authentic QR Code Band
  const footY = 824;
  ctx.strokeStyle = "rgba(176, 146, 96, 0.62)";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(fx + 36, footY);
  ctx.lineTo(fx + fw - 36, footY);
  ctx.stroke();

  // Left: Clearance Chop Seal + Classical Inscription
  drawSquareClearanceSeal(ctx, fx + 104, footY + 96, 98);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#2b1f17";
  ctx.font = `700 28px ${SERIF_FONT}`;
  ctx.fillText("一人一牒 · 寻味山河", fx + 178, footY + 62);
  ctx.fillStyle = "#5c4936";
  ctx.font = `500 18px ${SANS_FONT}`;
  ctx.fillText("遍访寻味非遗十一处风味驿站，全卷落章，特颁此牒以资纪念。", fx + 178, footY + 100);
  ctx.fillStyle = "#877157";
  ctx.font = `500 15px ${SANS_FONT}`;
  ctx.fillText("中国地方饮食技艺数字档案与互动工坊 · 古风通关文牒珍藏版", fx + 178, footY + 132);

  // Right: Framed Scannable QR Code + Brand Attribution
  const qrSize = 146;
  const qrX = fx + fw - qrSize - 42;
  const qrY = footY + 23;
  const qr = QrCode.encodeText(targetUrl.href, QrCode.Ecc.MEDIUM);
  paintQrBox(ctx, qr, qrX, qrY, qrSize);

  const qrLabelRight = qrX - 24;
  ctx.textAlign = "right";
  ctx.fillStyle = "#2b1f17";
  ctx.font = `700 24px ${SERIF_FONT}`;
  const brandW = ctx.measureText("寻味非遗").width;
  if (logoImg) {
    ctx.drawImage(logoImg, Math.round(qrLabelRight - brandW - 38), footY + 42, 30, 30);
  }
  ctx.fillText("寻味非遗", qrLabelRight, footY + 58);
  ctx.fillStyle = "#9a3b2c";
  ctx.font = `650 18px ${SANS_FONT}`;
  ctx.fillText("扫码共赴寻味之旅", qrLabelRight, footY + 94);
  ctx.fillStyle = "#7c674f";
  ctx.font = `500 15px ${SANS_FONT}`;
  ctx.fillText(targetUrl.host, qrLabelRight, footY + 124);

  // 8. Inner shadows cast by left & right wooden rollers onto the paper edges
  const leftShadow = ctx.createLinearGradient(scrollX, 0, scrollX + 26, 0);
  leftShadow.addColorStop(0, "rgba(62, 42, 20, 0.28)");
  leftShadow.addColorStop(1, "rgba(62, 42, 20, 0)");
  ctx.fillStyle = leftShadow;
  ctx.fillRect(scrollX, scrollY, 26, scrollH);

  const rightShadow = ctx.createLinearGradient(rightRollerX - 26, 0, rightRollerX, 0);
  rightShadow.addColorStop(0, "rgba(62, 42, 20, 0)");
  rightShadow.addColorStop(1, "rgba(62, 42, 20, 0.28)");
  ctx.fillStyle = rightShadow;
  ctx.fillRect(rightRollerX - 26, scrollY, 26, scrollH);

  // 9. Draw Left & Right Carved Brocade Scroll Rollers last (on top of edges)
  drawRoller(ctx, leftRollerX, rollerW, 34, H - 68);
  drawRoller(ctx, rightRollerX, rollerW, 34, H - 68);

  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("古风通关文牒生成失败");
  const safeHolder = holder.replace(/[\\/:*?"<>|\s]+/g, "-").slice(0, 24) || "寻味旅人";
  return new File([blob], `寻味非遗-通关文牒-${safeHolder}.png`, { type: "image/png" });
}

function ensureExportDialog() {
  if (exportDialog) return exportDialog;
  const dialog = document.createElement("dialog");
  dialog.className = "ledger-export-dialog";
  dialog.setAttribute("aria-labelledby", "ledger-export-title");
  dialog.innerHTML = `<header class="ledger-export-head">
      <div><p>全卷通关纪念</p><h2 id="ledger-export-title">古风通关文牒</h2></div>
      <button type="button" class="button ledger-export-close" data-ledger-export-close aria-label="关闭导出窗口">${icon("close", { size: 17 })} 关闭</button>
    </header>
    <div class="ledger-export-body">
      <div class="ledger-export-stage" data-ledger-export-stage aria-busy="true"></div>
      <div class="ledger-export-actions">
        <a class="button primary" data-ledger-save hidden>${icon("arrowDown", { size: 16 })} 保存文牒图片</a>
        <button type="button" class="button" data-ledger-copy hidden>复制图片</button>
        <button type="button" class="button" data-ledger-share hidden>分享图片</button>
      </div>
      <p class="ledger-export-status" role="status" data-ledger-export-status></p>
    </div>`;
  document.body.append(dialog);
  const status = dialog.querySelector("[data-ledger-export-status]");

  dialog.addEventListener("close", () => {
    const prev = activeExport;
    activeExport = undefined;
    exportGeneration++;
    if (prev?.objectUrl) URL.revokeObjectURL(prev.objectUrl);
    if (prev?.trigger?.isConnected) prev.trigger.focus({ preventScroll: true });
  });

  dialog.addEventListener("click", async event => {
    const btn = event.target.closest("button");
    if (event.target === dialog || btn?.hasAttribute("data-ledger-export-close")) {
      dialog.close();
      return;
    }
    const current = activeExport;
    if (!current?.file || !btn) return;
    if (btn.hasAttribute("data-ledger-copy")) {
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": current.file })]);
        if (activeExport === current) status.textContent = "古风通关文牒已复制到剪贴板。";
      } catch {
        if (activeExport === current) status.textContent = "请点击「保存文牒图片」下载到本地后分享。";
      }
    } else if (btn.hasAttribute("data-ledger-share")) {
      try {
        await navigator.share({ files: [current.file], title: "寻味非遗 · 古风通关文牒", url: current.url.href });
      } catch (err) {
        if (activeExport === current && err?.name !== "AbortError") {
          status.textContent = "可先保存文牒图片，再发送给好友。";
        }
      }
    }
  });

  exportDialog = dialog;
  return dialog;
}

export async function openLedgerExport({ stamps, state, user, completedDay, trigger }) {
  const dialog = ensureExportDialog();
  const generation = ++exportGeneration;
  if (activeExport?.objectUrl) URL.revokeObjectURL(activeExport.objectUrl);
  const url = ledgerShareUrl();
  const current = { trigger, url };
  activeExport = current;

  const stage = dialog.querySelector("[data-ledger-export-stage]");
  const save = dialog.querySelector("[data-ledger-save]");
  const copy = dialog.querySelector("[data-ledger-copy]");
  const share = dialog.querySelector("[data-ledger-share]");
  const status = dialog.querySelector("[data-ledger-export-status]");

  stage.replaceChildren();
  stage.setAttribute("aria-busy", "true");
  save.hidden = copy.hidden = share.hidden = true;
  status.textContent = "正在铺纸落印，绘制古风通关文牒…";

  if (!dialog.open) dialog.showModal();
  dialog.querySelector("[data-ledger-export-close]").focus();

  try {
    const file = await renderLedgerScroll({ stamps, state, user, completedDay, url });
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    if (exportGeneration !== generation || !dialog.open) return;

    const img = document.createElement("img");
    img.src = dataUrl;
    img.alt = "寻味非遗古风通关文牒长卷，含十一关印章与网站二维码";
    stage.replaceChildren(img);

    current.file = file;
    current.objectUrl = URL.createObjectURL(file);
    save.href = current.objectUrl;
    save.download = file.name;
    save.hidden = false;
    copy.hidden = !("ClipboardItem" in window && navigator.clipboard?.write);
    share.hidden = !navigator.canShare?.({ files: [file] });
    status.textContent = "全卷落章完成，配站内二维码，点击下方按钮即可保存珍藏。";
  } catch (err) {
    if (exportGeneration === generation && dialog.open) {
      status.textContent = err?.message || "通关文牒绘制失败，请稍后重试。";
    }
  } finally {
    if (exportGeneration === generation) stage.removeAttribute("aria-busy");
  }
}
