import { api, esc, stored, store, toast } from "./common.js";
import { icon } from "./icons.js";
import { safeUrl } from "./rich-render.js";

const SWATCHES = [
  "#fe0302", "#ff7204", "#ffaa02", "#ffd302", "#ffff00", "#a0ee00", "#00cd00",
  "#019899", "#4266be", "#89d5ff", "#cc0273", "#222222", "#9b9b9b", "#ffffff",
];
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const REPORT_REASONS = [
  "违法违禁", "色情低俗", "恶意刷屏",
  "赌博诈骗", "人身攻击", "侵犯隐私",
  "垃圾广告", "剧透", "引战",
];

const loadedScripts = new Map();
function loadLocalScript(src) {
  if (loadedScripts.has(src)) return loadedScripts.get(src);
  const promise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`无法加载播放引擎 ${src}`));
    document.head.append(script);
  });
  loadedScripts.set(src, promise);
  return promise;
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = n => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
}

function shortDate(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    const pad = n => String(n).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return "";
  }
}

function openRulesModal() {
  const dialog = document.createElement("dialog");
  dialog.className = "re-dialog";
  dialog.innerHTML = `<header class="re-dialog-head"><h3>弹幕礼仪</h3>
    <button type="button" class="icon-button" data-close aria-label="关闭">${icon("close", { size: 16 })}</button></header>
    <div class="re-dialog-body ay-rules-body">
      <h4>倡议内容</h4>
      <ul>
        <li>与非遗技艺、地域风味和视频画面相关的交流弹幕</li>
        <li>友善科普地方饮食文化、食材来历与实做体验</li>
        <li>阳光、理性、平和、尊重传承人与创作者的互动内容</li>
      </ul>
      <h4>禁止内容</h4>
      <ul>
        <li>违反国家法律法规的内容与不良信息</li>
        <li>垃圾广告、外链导流、联系方式刷屏</li>
        <li>人身攻击、地域歧视、恶意引战与低俗谩骂</li>
        <li>短时间恶意重复刷屏，遮挡核心字幕与画面</li>
      </ul>
    </div>
    <footer class="re-dialog-foot"><button type="button" class="button primary" data-close>我已了解</button></footer>`;
  document.body.append(dialog);
  const close = () => { if (dialog.open) dialog.close(); dialog.remove(); };
  dialog.addEventListener("click", e => { if (e.target === dialog || e.target.closest("[data-close]")) close(); });
  dialog.addEventListener("cancel", close);
  dialog.showModal();
}

function openReportModal(dm) {
  return new Promise(resolve => {
    const dialog = document.createElement("dialog");
    dialog.className = "re-dialog";
    dialog.innerHTML = `<header class="re-dialog-head"><h3>举报弹幕</h3>
      <button type="button" class="icon-button" data-close aria-label="关闭">${icon("close", { size: 16 })}</button></header>
      <div class="re-dialog-body">
        <p class="small muted">弹幕内容：「${esc(dm.text)}」</p>
        <p class="small">请选择举报原因：</p>
        <div class="ay-report-grid">${REPORT_REASONS.map(r => `<button type="button" data-reason="${esc(r)}">${esc(r)}</button>`).join("")}</div>
      </div>`;
    document.body.append(dialog);
    let settled = false;
    const finish = val => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(val);
    };
    dialog.addEventListener("click", e => {
      const btn = e.target.closest("[data-reason]");
      if (btn) { finish(btn.dataset.reason); return; }
      if (e.target === dialog || e.target.closest("[data-close]")) finish(null);
    });
    dialog.addEventListener("cancel", e => { e.preventDefault(); finish(null); });
    dialog.showModal();
  });
}

// Keep the same video element and danmaku layer mounted across both fullscreen modes.
function setupFullscreen(root, video, signal, wakeControls) {
  const host = root.parentElement;
  const fullBtn = root.querySelector("[data-fullscreen]");
  const webBtn = root.querySelector("[data-webfull]");
  const systemBtn = root.querySelector("[data-system-fullscreen]");
  const viewport = window.visualViewport;
  const inNative = () => (document.fullscreenElement || document.webkitFullscreenElement) === root;
  const inWeb = () => root.classList.contains("is-webfull");
  let previousHeight;
  let pending = 0;

  function fitViewport() {
    if (!viewport) return;
    // Mobile keyboards can pan and resize the visual viewport independently.
    if (inWeb()) {
      root.style.top = viewport.offsetTop + "px";
      root.style.height = viewport.height + "px";
    } else if (inNative()) {
      // Native fullscreen fixes the element's dimensions. Lift just the controls.
      const inset = Math.max(0, root.clientHeight - viewport.height - viewport.offsetTop);
      root.style.setProperty("--ay-keyboard", inset + "px");
    }
  }

  function setWebFull(enabled) {
    if (enabled === inWeb()) return;
    if (enabled) {
      previousHeight = host.style.minHeight;
      host.style.minHeight = root.offsetHeight + "px";
    } else {
      host.style.minHeight = previousHeight;
      root.style.removeProperty("top");
      root.style.removeProperty("height");
    }
    root.classList.toggle("is-webfull", enabled);
    fitViewport();
  }

  function sync() {
    if (signal.aborted) return;
    clearTimeout(pending);
    pending = 0;
    if (inNative()) setWebFull(false);
    const active = inNative() || inWeb();
    if (!active && !root.classList.contains("is-fullscreen")) return;
    root.classList.toggle("is-fullscreen", active);
    if (!active) root.style.removeProperty("--ay-keyboard");
    fullBtn.title = active ? "退出全屏" : "全屏";
    fullBtn.setAttribute("aria-label", fullBtn.title);
    fullBtn.setAttribute("aria-pressed", String(active));
    fullBtn.innerHTML = icon(active ? "shrink" : "expand", { size: 20 });
    webBtn.hidden = inNative();
    webBtn.setAttribute("aria-pressed", String(inWeb()));
    webBtn.title = inWeb() ? "退出网页全屏" : "网页全屏";
    webBtn.setAttribute("aria-label", webBtn.title);
    if (active && !root.contains(document.activeElement)) root.focus({ preventScroll: true });
    if (!active) {
      // Rotating the screen can reflow the archive above the player.
      requestAnimationFrame(() => {
        if (signal.aborted || !root.isConnected) return;
        const box = root.getBoundingClientRect();
        if (box.bottom < 64 || box.top > innerHeight - 64) {
          root.scrollIntoView({ block: "center", behavior: "instant" });
        }
      });
    }
    wakeControls();
  }

  function fallback() {
    if (signal.aborted || !root.isConnected || !pending) return;
    setWebFull(!inNative());
    sync();
  }

  async function toggle(webOnly = false) {
    if (pending) return;
    if (inNative()) {
      const exit = document.fullscreenElement === root ? document.exitFullscreen : document.webkitExitFullscreen;
      try { await exit.call(document); } catch { sync(); }
    } else if (inWeb() || webOnly) {
      setWebFull(!inWeb());
      sync();
    } else {
      // Older WebKit may return void and never send a change or error event.
      pending = setTimeout(fallback, 1000);
      if (!(root.requestFullscreen || root.webkitRequestFullscreen) ||
          (document.fullscreenEnabled ?? document.webkitFullscreenEnabled) === false) {
        fallback();
        return;
      }
      try {
        if (root.requestFullscreen) await root.requestFullscreen({ navigationUI: "hide" });
        else await root.webkitRequestFullscreen();
        if (inNative()) sync();
      } catch { fallback(); }
    }
  }

  // iPhone's video-only system player cannot render our HTML overlays.
  // Offer it explicitly while keeping danmaku available via the main button.
  systemBtn.hidden = typeof video.webkitEnterFullscreen !== "function";
  for (const name of ["fullscreenchange", "webkitfullscreenchange"]) {
    document.addEventListener(name, sync, { signal });
  }
  for (const name of ["fullscreenerror", "webkitfullscreenerror"]) {
    root.addEventListener(name, fallback, { signal });
  }
  viewport?.addEventListener("resize", fitViewport, { signal });
  viewport?.addEventListener("scroll", fitViewport, { signal });
  signal.addEventListener("abort", () => {
    clearTimeout(pending);
    setWebFull(false);
    root.classList.remove("is-fullscreen");
    if (inNative()) toggle();
  }, { once: true });
  return toggle;
}

export function mountDanmakuPlayer(host, {
  poolId,
  videoUrl,
  title = "非遗影像",
  poster = "",
  user = null,
  previewOnly = false,
} = {}) {
  const safeVideoUrl = safeUrl(videoUrl);
  if (!safeVideoUrl) {
    host.innerHTML = '<p class="small muted">视频播放地址无效。</p>';
    return () => {};
  }
  videoUrl = safeVideoUrl;
  const safePool = String(poolId || "preview").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80) || "preview";
  let destroyed = false;
  let config = {
    danmuon: true, requireLogin: false, color: "#00a1d6", logo: "/assets/logo.svg",
    waittime: 3, sendtime: 3, dmrule: "", pbgjz: "", ads: { state: false, pauseState: false },
  };
  let danmakuList = [];
  let cursorIdx = 0;
  let lastTime = 0;
  let lastSentAt = 0;
  let dmVisible = stored("ay-dm-on", true) !== false;
  let dmUnlimited = stored("ay-dm-unlimited", false) === true;
  let dmOpacity = Number(stored("ay-dm-opacity", 1)) || 1;
  let dmType = "right";
  let dmSize = "22px";
  let dmColor = "#ffffff";
  let skipHead = stored("ay-skip-head", false) === true;
  let skipTail = stored("ay-skip-tail", false) === true;
  let headSec = Number(stored("ay-head-sec", 0)) || 0;
  let tailSec = Number(stored("ay-tail-sec", 0)) || 0;
  let localBlockedWords = new Set(stored("ay-local-block", []));
  let hlsInstance = null;
  let flvInstance = null;
  let idleTimer = 0;
  let noticeTimer = 0;
  let adTimer = 0;
  let adPlayed = false;
  const abort = new AbortController();
  const { signal } = abort;
  const scrollTrackEnds = [];
  const topTrackEnds = [];
  const bottomTrackEnds = [];

  host.innerHTML = `<div class="ay-player is-paused" data-ay-player tabindex="0">
    <div class="ay-stage" data-ay-stage>
      <video class="ay-video" playsinline webkit-playsinline preload="metadata" ${poster ? `poster="${esc(poster)}"` : ""}></video>
      <div class="ay-topbar">
        <div class="ay-title-wrap">
          <img class="ay-logo" data-ay-logo src="/assets/logo.svg" alt="" hidden>
          <span class="ay-title">${esc(title)}</span>
        </div>
        <span class="ay-meta-pill" data-ay-count>0 条弹幕</span>
      </div>
      <div class="ay-danmaku-layer" data-ay-layer></div>
      <button type="button" class="ay-center-play" data-center-play aria-label="播放视频">
        <span>${icon("play", { size: 30 })}</span>
      </button>
      <div class="ay-notice" data-ay-notice hidden role="status"></div>
      <div class="ay-memory" data-ay-memory hidden>
        <button type="button" data-mem-close aria-label="关闭提示">×</button>
        <span data-mem-text></span>
        <button type="button" data-mem-jump>跳转播放</button>
      </div>
      <div class="ay-pause-ad" data-pause-ad hidden></div>
      <div class="ay-ad-overlay" data-preroll-ad hidden></div>
      <div class="ay-error" data-ay-error hidden>
        <strong>视频暂时无法播放</strong>
        <p data-ay-error-msg></p>
        <div class="actions">
          <button type="button" class="button primary" data-ay-retry>重试加载</button>
          <a class="button" href="${esc(videoUrl)}" target="_blank" rel="noopener noreferrer">新窗口打开源链接 ↗</a>
        </div>
      </div>
      <div class="ay-dm-menu" data-dm-menu hidden></div>
      <aside class="ay-drawer" data-ay-drawer hidden aria-label="弹幕列表">
        <div class="ay-drawer-head">
          <span><strong data-drawer-num>0</strong>条弹幕</span>
          <button type="button" class="ay-ctrl-btn" data-close-drawer aria-label="关闭弹幕列表">${icon("close", { size: 15 })}</button>
        </div>
        <div class="ay-drawer-cols"><span>时间</span><span>弹幕内容</span><span>发送时间</span><span>操作</span></div>
        <ul class="ay-drawer-list" data-drawer-list></ul>
      </aside>
    </div>

    <div class="ay-controls">
      <div class="ay-progress-wrap" data-progress-wrap role="slider" aria-label="播放进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" tabindex="0">
        <div class="ay-progress-track">
          <div class="ay-progress-buf" data-progress-buf></div>
          <div class="ay-progress-play" data-progress-play></div>
          <span class="ay-progress-thumb" data-progress-thumb></span>
        </div>
        <span class="ay-progress-tip" data-progress-tip hidden>00:00</span>
      </div>
      <div class="ay-bar">
        <div class="ay-bar-left">
          <button type="button" class="ay-ctrl-btn" data-toggle-play aria-label="播放或暂停">${icon("play", { size: 18 })}</button>
          <div class="ay-vol-wrap">
            <button type="button" class="ay-ctrl-btn" data-toggle-mute aria-label="静音切换">${icon("volume", { size: 17 })}</button>
            <input type="range" class="ay-vol-slider" data-volume min="0" max="1" step="0.05" value="0.85" aria-label="音量">
          </div>
          <span class="ay-time"><span data-time-current>00:00</span> <span data-time-duration>/ 00:00</span></span>
        </div>

        <div class="ay-dm-bar" data-dm-bar>
          <button type="button" class="ay-dm-switch" data-dm-toggle aria-pressed="${dmVisible}" title="开启或关闭弹幕">弹 ${dmVisible ? "开" : "关"}</button>
          <div class="ay-pop-anchor">
            <button type="button" class="ay-ctrl-btn" data-pop-btn="dm-style" aria-label="弹幕样式与显示设置" title="弹幕设置">${icon("danmaku", { size: 17 })}</button>
            <div class="ay-popover" data-pop="dm-style" hidden>
              <button type="button" class="ay-dm-rule-btn" data-dm-rules>弹幕礼仪</button>
              <div class="ay-pop-row">
                <span>海量弹幕</span>
                <input type="checkbox" class="ay-toggle-input" data-dm-unlimited ${dmUnlimited ? "checked" : ""}>
              </div>
              <div>
                <span class="ay-pop-label">弹幕透明度 (<output data-opacity-val>${Math.round(dmOpacity * 100)}%</output>)</span>
                <input type="range" style="width:100%;accent-color:var(--ay-theme)" min="0.1" max="1" step="0.05" value="${dmOpacity}" data-dm-opacity>
              </div>
              <div>
                <span class="ay-pop-label">弹幕模式</span>
                <div class="ay-seg" data-dm-type-group>
                  <button type="button" data-dm-type="top" aria-pressed="false">顶部</button>
                  <button type="button" data-dm-type="right" aria-pressed="true">滚动</button>
                  <button type="button" data-dm-type="bottom" aria-pressed="false">底部</button>
                </div>
              </div>
              <div>
                <span class="ay-pop-label">弹幕大小</span>
                <div class="ay-seg is-pink" data-dm-size-group>
                  <button type="button" data-dm-size="34px" aria-pressed="false">超大</button>
                  <button type="button" data-dm-size="28px" aria-pressed="false">较大</button>
                  <button type="button" data-dm-size="22px" aria-pressed="true">标准</button>
                  <button type="button" data-dm-size="16px" aria-pressed="false">较小</button>
                </div>
              </div>
              <div>
                <span class="ay-pop-label">弹幕颜色</span>
                <div class="ay-swatches" data-dm-colors>${SWATCHES.map(c =>
                  `<button type="button" class="ay-swatch" data-dm-color="${c}" style="background:${c}" aria-label="颜色 ${c}" aria-pressed="${c === dmColor}"></button>`
                ).join("")}</div>
              </div>
            </div>
          </div>
          <div class="ay-dm-input-wrap">
            <input type="text" class="ay-dm-input" data-dm-input aria-label="弹幕内容" enterkeyhint="send" maxlength="120" placeholder="${previewOnly ? "预览模式" : "发个弹幕见证当下"}" ${previewOnly ? "disabled" : ""}>
            <button type="button" class="ay-dm-rule-btn" data-dm-rules>弹幕礼仪</button>
            <button type="button" class="ay-dm-send" data-dm-send ${previewOnly ? "disabled" : ""}>发送</button>
          </div>
        </div>

        <div class="ay-bar-right">
          <div class="ay-pop-anchor">
            <button type="button" class="ay-ctrl-btn" data-pop-btn="speed">倍速</button>
            <div class="ay-popover is-narrow is-right" data-pop="speed" hidden>${SPEEDS.map(s =>
              `<button type="button" class="ay-speed-opt" data-speed="${s}" aria-pressed="${s === 1}">${s === 1 ? "正常" : `${s}x`}</button>`
            ).join("")}</div>
          </div>
          <button type="button" class="ay-ctrl-btn" data-toggle-drawer aria-pressed="false" title="弹幕列表" ${previewOnly ? "hidden" : ""}>${icon("list", { size: 17 })}</button>
          <div class="ay-pop-anchor">
            <button type="button" class="ay-ctrl-btn" data-pop-btn="more" aria-label="播放设置" title="播放设置">${icon("settings", { size: 17 })}</button>
            <div class="ay-popover is-right" data-pop="more" hidden>
              <button type="button" class="ay-speed-opt" data-system-fullscreen hidden>系统全屏（无弹幕）</button>
              <div class="ay-pop-row">
                <span>洗脑循环</span>
                <input type="checkbox" class="ay-toggle-input" data-opt-loop>
              </div>
              <div class="ay-pop-row">
                <span>跳过片头 (秒)</span>
                <div style="display:flex;align-items:center;gap:.35rem">
                  <input type="number" class="ay-sec-input" data-head-sec min="0" max="600" value="${headSec}">
                  <input type="checkbox" class="ay-toggle-input" data-opt-head ${skipHead ? "checked" : ""}>
                </div>
              </div>
              <div class="ay-pop-row">
                <span>跳过片尾 (秒)</span>
                <div style="display:flex;align-items:center;gap:.35rem">
                  <input type="number" class="ay-sec-input" data-tail-sec min="0" max="600" value="${tailSec}">
                  <input type="checkbox" class="ay-toggle-input" data-opt-tail ${skipTail ? "checked" : ""}>
                </div>
              </div>
            </div>
          </div>
          <button type="button" class="ay-ctrl-btn" data-webfull title="网页全屏" aria-label="网页全屏" aria-pressed="false">${icon("compare", { size: 17 })}</button>
          <button type="button" class="ay-ctrl-btn" data-fullscreen title="全屏" aria-label="全屏" aria-pressed="false">${icon("expand", { size: 20 })}</button>
        </div>
      </div>
    </div>
  </div>`;

  const root = host.querySelector("[data-ay-player]");
  const stage = root.querySelector("[data-ay-stage]");
  const video = root.querySelector(".ay-video");
  const logoEl = root.querySelector("[data-ay-logo]");
  const countEl = root.querySelector("[data-ay-count]");
  const layer = root.querySelector("[data-ay-layer]");
  const centerPlay = root.querySelector("[data-center-play]");
  const noticeEl = root.querySelector("[data-ay-notice]");
  const memoryEl = root.querySelector("[data-ay-memory]");
  const pauseAdEl = root.querySelector("[data-pause-ad]");
  const prerollEl = root.querySelector("[data-preroll-ad]");
  const errorEl = root.querySelector("[data-ay-error]");
  const errorMsgEl = root.querySelector("[data-ay-error-msg]");
  const dmMenu = root.querySelector("[data-dm-menu]");
  const drawer = root.querySelector("[data-ay-drawer]");
  const drawerNum = root.querySelector("[data-drawer-num]");
  const drawerList = root.querySelector("[data-drawer-list]");
  const progWrap = root.querySelector("[data-progress-wrap]");
  const progBuf = root.querySelector("[data-progress-buf]");
  const progPlay = root.querySelector("[data-progress-play]");
  const progThumb = root.querySelector("[data-progress-thumb]");
  const progTip = root.querySelector("[data-progress-tip]");
  const playBtn = root.querySelector("[data-toggle-play]");
  const muteBtn = root.querySelector("[data-toggle-mute]");
  const volSlider = root.querySelector("[data-volume]");
  const currentTime = root.querySelector("[data-time-current]");
  const totalTime = root.querySelector("[data-time-duration]");
  const controls = root.querySelector(".ay-controls");
  const dmBar = root.querySelector("[data-dm-bar]");
  const dmToggleBtn = root.querySelector("[data-dm-toggle]");
  const dmInput = root.querySelector("[data-dm-input]");
  const dmSendBtn = root.querySelector("[data-dm-send]");

  const memKey = `ay-time-${safePool}-${videoUrl.slice(-40)}`;

  function showNotice(text, ms = 2400) {
    noticeEl.textContent = text;
    noticeEl.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { noticeEl.hidden = true; }, ms);
  }

  function closePopovers(except = null) {
    for (const pop of root.querySelectorAll("[data-pop]")) {
      if (pop !== except) pop.hidden = true;
    }
    dmMenu.hidden = true;
  }

  function applyConfig() {
    if (config.color) root.style.setProperty("--ay-theme", config.color);
    if (config.logo) {
      logoEl.src = config.logo;
      logoEl.hidden = false;
    } else {
      logoEl.hidden = true;
    }
    dmBar.hidden = !config.danmuon;
    layer.classList.toggle("is-hidden", !config.danmuon || !dmVisible);
    layer.style.opacity = String(dmOpacity);
    if (!previewOnly && config.requireLogin && !user) {
      dmInput.placeholder = "登录后才能发弹幕哦";
    }
  }

  function renderDrawer() {
    countEl.textContent = `${danmakuList.length} 条弹幕`;
    drawerNum.textContent = String(danmakuList.length);
    if (!danmakuList.length) {
      drawerList.innerHTML = '<li style="grid-template-columns:1fr;color:#9aa3b2">还没有弹幕，发一条开启讨论吧！</li>';
      return;
    }
    drawerList.innerHTML = danmakuList.map(item => `<li>
      <button type="button" class="ay-drawer-time" data-seek-dm="${item.time}">${formatTime(item.time)}</button>
      <span class="ay-drawer-text" title="${esc(item.text)}">${esc(item.text)}</span>
      <span class="ay-drawer-date">${esc(shortDate(item.createdAt))}</span>
      <button type="button" class="ay-drawer-report" data-report-dm="${item.id}">举报</button>
    </li>`).join("");
  }

  function isBlockedLocally(text) {
    const lower = text.toLowerCase();
    for (const w of localBlockedWords) {
      if (w && lower.includes(w)) return true;
    }
    return false;
  }

  function allocTrack(tracks, maxTracks, durationMs) {
    const now = performance.now();
    if (!dmUnlimited) {
      for (let i = 0; i < maxTracks; i++) {
        if ((tracks[i] || 0) <= now) {
          tracks[i] = now + durationMs * 0.42;
          return i;
        }
      }
      return -1;
    }
    let best = 0;
    for (let i = 1; i < maxTracks; i++) {
      if ((tracks[i] || 0) < (tracks[best] || 0)) best = i;
    }
    tracks[best] = now + 400;
    return best;
  }

  function shootDanmaku(item, { isSelf = false } = {}) {
    if (!config.danmuon || !dmVisible || isBlockedLocally(item.text)) return;
    const stageH = layer.clientHeight || 360;
    const stageW = layer.clientWidth || 640;
    const lineH = Math.max(26, parseInt(item.size, 10) + 10 || 32);
    const maxTracks = Math.max(1, Math.floor((stageH - 12) / lineH));

    const el = document.createElement("span");
    el.className = `ay-dm-item${isSelf ? " is-self" : ""}`;
    el.textContent = item.text;
    el.style.color = item.color || "#ffffff";
    el.style.fontSize = item.size || "22px";
    el.dataset.dmId = String(item.id || "");
    el.dataset.dmText = item.text;

    if (item.type === "top" || item.type === "bottom") {
      const tracks = item.type === "top" ? topTrackEnds : bottomTrackEnds;
      const track = allocTrack(tracks, Math.max(1, Math.floor(maxTracks / 2)), 4200);
      if (track < 0 && !isSelf) return;
      const idx = Math.max(0, track);
      el.classList.add("is-fixed");
      if (item.type === "top") el.style.top = `${8 + idx * lineH}px`;
      else el.style.bottom = `${8 + idx * lineH}px`;
      layer.append(el);
      setTimeout(() => el.remove(), 4200);
    } else {
      const durationMs = Math.max(5500, Math.min(11000, stageW * 9 + item.text.length * 80));
      const track = allocTrack(scrollTrackEnds, maxTracks, durationMs);
      if (track < 0 && !isSelf) return;
      const idx = Math.max(0, track);
      el.classList.add("is-scroll");
      el.style.top = `${8 + idx * lineH}px`;
      layer.append(el);
      const width = el.offsetWidth || (item.text.length * 22);
      el.style.setProperty("--ay-travel", `-${stageW + width + 40}px`);
      el.style.animationDuration = `${durationMs}ms`;
      el.addEventListener("animationend", () => el.remove(), { once: true });
    }
  }

  function clearDanmakuStage() {
    layer.innerHTML = "";
    scrollTrackEnds.length = 0;
    topTrackEnds.length = 0;
    bottomTrackEnds.length = 0;
  }

  function syncCursorTo(timeSec) {
    let lo = 0, hi = danmakuList.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (danmakuList[mid].time < timeSec) lo = mid + 1;
      else hi = mid;
    }
    cursorIdx = lo;
    lastTime = timeSec;
  }

  function destroyStreamEngines() {
    if (hlsInstance) { try { hlsInstance.destroy(); } catch { /* ignore */ } hlsInstance = null; }
    if (flvInstance) { try { flvInstance.destroy(); } catch { /* ignore */ } flvInstance = null; }
  }

  async function attachMediaSource(url) {
    errorEl.hidden = true;
    destroyStreamEngines();
    const clean = url.split("?")[0].split("#")[0].toLowerCase();
    try {
      if (clean.endsWith(".m3u8")) {
        if (video.canPlayType("application/vnd.apple.mpegurl")) {
          video.src = url;
        } else {
          await loadLocalScript("/assets/hls.min.js");
          if (destroyed) return;
          if (window.Hls?.isSupported()) {
            hlsInstance = new window.Hls();
            hlsInstance.loadSource(url);
            hlsInstance.attachMedia(video);
            hlsInstance.on(window.Hls.Events.ERROR, (_, data) => {
              if (data.fatal) showPlaybackError("M3U8 视频流加载失败，请检查视频链接是否支持跨域访问或已失效。");
            });
          } else {
            video.src = url;
          }
        }
      } else if (clean.endsWith(".flv")) {
        await loadLocalScript("/assets/flv.min.js");
        if (destroyed) return;
        if (window.flvjs?.isSupported()) {
          flvInstance = window.flvjs.createPlayer({ type: "flv", url });
          flvInstance.attachMediaElement(video);
          flvInstance.load();
        } else {
          showPlaybackError("当前浏览器不支持 FLV 流播放，建议使用 MP4 或 M3U8 视频地址。");
        }
      } else {
        video.src = url;
      }
    } catch (err) {
      showPlaybackError(err.message || "视频播放器初始化失败");
    }
  }

  function showPlaybackError(msg) {
    errorMsgEl.textContent = msg;
    errorEl.hidden = false;
    centerPlay.hidden = true;
  }

  function maybeShowPreroll() {
    if (adPlayed || previewOnly || !config.ads?.state) return false;
    const ads = config.ads;
    if (ads.type === "pic" && ads.picImg) {
      adPlayed = true;
      let sec = Math.max(1, Number(ads.picTime) || 3);
      prerollEl.innerHTML = `<div class="ay-ad-bar">
        ${ads.picLink ? `<a href="${esc(ads.picLink)}" target="_blank" rel="noopener noreferrer">查看详情</a>` : ""}
        <button type="button" data-skip-ad>贴片 <b data-ad-sec>${sec}</b>s · 跳过</button>
      </div><img src="${esc(ads.picImg)}" alt="片头提示">`;
      prerollEl.hidden = false;
      const done = () => {
        clearInterval(adTimer);
        prerollEl.hidden = true;
        prerollEl.innerHTML = "";
        video.play().catch(() => {});
      };
      prerollEl.querySelector("[data-skip-ad]").addEventListener("click", done);
      adTimer = setInterval(() => {
        sec--;
        const sEl = prerollEl.querySelector("[data-ad-sec]");
        if (sEl) sEl.textContent = String(Math.max(0, sec));
        if (sec <= 0) done();
      }, 1000);
      return true;
    }
    if (ads.type === "vod" && ads.vodUrl) {
      adPlayed = true;
      prerollEl.innerHTML = `<div class="ay-ad-bar">
        ${ads.vodLink ? `<a href="${esc(ads.vodLink)}" target="_blank" rel="noopener noreferrer">查看详情</a>` : ""}
        <button type="button" data-skip-ad>跳过贴片</button>
      </div><video src="${esc(ads.vodUrl)}" autoplay playsinline muted></video>`;
      prerollEl.hidden = false;
      const adVid = prerollEl.querySelector("video");
      const done = () => {
        adVid.pause();
        prerollEl.hidden = true;
        prerollEl.innerHTML = "";
        video.play().catch(() => {});
      };
      prerollEl.querySelector("[data-skip-ad]").addEventListener("click", done);
      adVid.addEventListener("ended", done);
      adVid.addEventListener("error", done);
      return true;
    }
    return false;
  }

  function togglePlay() {
    if (video.paused) {
      if (maybeShowPreroll()) return;
      video.play().catch(() => showNotice("请点击播放按钮开始观看"));
    } else {
      video.pause();
    }
  }

  function updatePlayUI() {
    const paused = video.paused;
    wakeControls();
    root.classList.toggle("is-paused", paused);
    centerPlay.hidden = !paused || !errorEl.hidden || !prerollEl.hidden;
    playBtn.innerHTML = icon(paused ? "play" : "pause", { size: 18 });
    if (paused && video.currentTime > 0 && !video.ended && config.ads?.pauseState && config.ads.pausePic) {
      pauseAdEl.innerHTML = `<button type="button" class="ay-pause-close" data-close-pause-ad aria-label="关闭提示">×</button>
        ${config.ads.pauseLink ? `<a href="${esc(config.ads.pauseLink)}" target="_blank" rel="noopener noreferrer"><img src="${esc(config.ads.pausePic)}" alt="暂停提示"></a>`
          : `<img src="${esc(config.ads.pausePic)}" alt="暂停提示">`}`;
      pauseAdEl.hidden = false;
    } else {
      pauseAdEl.hidden = true;
    }
  }

  async function sendDanmaku() {
    if (previewOnly) return;
    const text = dmInput.value.trim();
    if (!text) { showNotice("请输入弹幕内容后再发送"); dmInput.focus(); return; }
    if (config.requireLogin && !user) {
      showNotice("请先登录账号再发送弹幕");
      return;
    }
    const blocked = (config.pbgjz || "").replace(/，/g, ",").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
    if (blocked.some(w => text.toLowerCase().includes(w))) {
      showNotice("请规范弹幕用语，包含被屏蔽的关键字");
      return;
    }
    const now = Date.now();
    if (config.sendtime > 0 && now - lastSentAt < config.sendtime * 1000) {
      const wait = Math.ceil((config.sendtime * 1000 - (now - lastSentAt)) / 1000);
      showNotice(`发送过于频繁，请 ${wait} 秒后再试`);
      return;
    }
    dmSendBtn.disabled = true;
    try {
      const res = await api("/api/danmaku", {
        poolId: safePool,
        time: Number((video.currentTime || 0).toFixed(2)),
        type: dmType,
        color: dmColor,
        size: dmSize,
        text,
      });
      if (destroyed) return;
      lastSentAt = Date.now();
      dmInput.value = "";
      const item = res.item;
      danmakuList.push(item);
      danmakuList.sort((a, b) => a.time - b.time || a.id - b.id);
      syncCursorTo(video.currentTime + 0.05);
      renderDrawer();
      if (video.paused) {
        showNotice("弹幕已发送并保存至当前时间点，播放即可看到");
      } else {
        shootDanmaku(item, { isSelf: true });
        showNotice("弹幕发射成功");
      }
    } catch (error) {
      showNotice(error.message || "弹幕发送失败");
    } finally {
      dmSendBtn.disabled = false;
    }
  }

  async function handleReport(dm) {
    const reason = await openReportModal(dm);
    if (!reason) return;
    try {
      const res = await api("/api/danmaku/report", { danmakuId: dm.id, reason });
      showNotice(res.message || "举报成功");
    } catch (error) {
      showNotice(error.message || "举报失败");
    }
  }

  // Video events
  video.volume = 0.85;
  video.addEventListener("play", updatePlayUI, { signal });
  video.addEventListener("pause", updatePlayUI, { signal });
  video.addEventListener("ended", () => {
    store(memKey, 0);
    updatePlayUI();
    showNotice("视频播放完成");
  }, { signal });
  video.addEventListener("error", () => {
    if (!hlsInstance && !flvInstance) {
      showPlaybackError("视频加载失败（请检查链接是否有效、是否支持浏览器解码如 H.264 MP4/WebM，或允许跨域播放）。");
    }
  }, { signal });
  video.addEventListener("loadedmetadata", () => {
    currentTime.textContent = formatTime(video.currentTime);
    totalTime.textContent = "/ " + formatTime(video.duration);
    const prev = Number(stored(memKey, 0)) || 0;
    if (prev > 5 && video.duration && prev < video.duration - 5) {
      memoryEl.querySelector("[data-mem-text]").textContent = `上次看到 ${formatTime(prev)}`;
      memoryEl.hidden = false;
    } else if (skipHead && headSec > 0 && headSec < video.duration) {
      video.currentTime = headSec;
      showNotice(`已自动跳过片头 ${headSec} 秒`);
    }
  }, { signal });
  video.addEventListener("seeking", () => {
    clearDanmakuStage();
    syncCursorTo(video.currentTime);
  }, { signal });
  video.addEventListener("progress", () => {
    if (video.duration && video.buffered.length) {
      const end = video.buffered.end(video.buffered.length - 1);
      progBuf.style.width = `${Math.min(100, (end / video.duration) * 100)}%`;
    }
  }, { signal });
  video.addEventListener("timeupdate", () => {
    const cur = video.currentTime || 0;
    const dur = video.duration || 0;
    currentTime.textContent = formatTime(cur);
    totalTime.textContent = "/ " + formatTime(dur);
    if (dur > 0) {
      const pct = Math.min(100, (cur / dur) * 100);
      progPlay.style.width = `${pct}%`;
      progThumb.style.left = `${pct}%`;
      progWrap.setAttribute("aria-valuenow", String(Math.round(pct)));
      if (Math.floor(cur) % 5 === 0 && cur > 3) store(memKey, Math.floor(cur));
      if (skipTail && tailSec > 0 && dur - cur <= tailSec && !video.loop) {
        video.currentTime = dur;
      }
    }
    if (Math.abs(cur - lastTime) > 1.8) {
      clearDanmakuStage();
      syncCursorTo(cur);
    } else if (!video.paused) {
      while (cursorIdx < danmakuList.length && danmakuList[cursorIdx].time <= cur + 0.12) {
        const item = danmakuList[cursorIdx++];
        if (cur - item.time <= 1.2) shootDanmaku(item);
      }
      lastTime = cur;
    }
  }, { signal });

  // Progress bar scrub
  let scrubbing = false;
  const track = progWrap.querySelector(".ay-progress-track");
  const scrub = clientX => {
    if (!video.duration || !Number.isFinite(video.duration)) return;
    const rect = track.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    progTip.textContent = formatTime(frac * video.duration);
    progTip.style.left = `clamp(2rem, ${frac * 100}%, 100% - 2rem)`;
    progTip.hidden = false;
    if (scrubbing) video.currentTime = frac * video.duration;
  };
  progWrap.addEventListener("pointerdown", e => {
    scrubbing = true;
    progWrap.setPointerCapture(e.pointerId);
    scrub(e.clientX);
  }, { signal });
  progWrap.addEventListener("pointermove", e => scrub(e.clientX), { signal });
  progWrap.addEventListener("lostpointercapture", () => {
    scrubbing = false;
    progTip.hidden = true;
    wakeControls();
  }, { signal });
  progWrap.addEventListener("pointerleave", () => { progTip.hidden = true; }, { signal });

  // Keep menus inside the player and comments over the picture in portrait mode.
  function updateLayout() {
    root.classList.toggle("is-compact", root.clientWidth < 740);
    root.style.setProperty("--ay-controls-height", controls.offsetHeight + "px");
    root.style.setProperty("--ay-panel-height", (root.clientHeight - controls.offsetHeight) + "px");
    if (video.videoWidth) {
      const pictureHeight = stage.clientWidth * video.videoHeight / video.videoWidth;
      layer.style.setProperty("--ay-letterbox", Math.max(0, (stage.clientHeight - pictureHeight) / 2) + "px");
    }
  }
  // Changing between one and two control rows also resizes the observed player.
  let layoutFrame;
  const layout = new ResizeObserver(() => {
    cancelAnimationFrame(layoutFrame);
    layoutFrame = requestAnimationFrame(updateLayout);
  });
  updateLayout();
  layout.observe(root);
  layout.observe(controls);
  video.addEventListener("resize", updateLayout, { signal });

  const wakeControls = () => {
    root.classList.remove("is-idle");
    clearTimeout(idleTimer);
    if (!video.paused) idleTimer = setTimeout(() => {
      if (scrubbing || !drawer.hidden || !dmMenu.hidden || root.querySelector("[data-pop]:not([hidden]), input:focus")) return;
      root.classList.add("is-idle");
    }, 3000);
  };
  const toggleFullscreen = setupFullscreen(root, video, signal, wakeControls);
  root.addEventListener("pointermove", e => { if (e.pointerType === "mouse") wakeControls(); }, { signal });
  controls.addEventListener("pointerdown", wakeControls, { signal });
  controls.addEventListener("focusin", wakeControls, { signal });
  controls.addEventListener("focusout", wakeControls, { signal });
  stage.addEventListener("click", event => {
    if (event.target.closest(".ay-drawer, .ay-dm-menu, .ay-memory, .ay-pause-ad, .ay-ad-overlay, .ay-error, .ay-dm-item")) return;
    const reveal = root.matches(".is-fullscreen.is-idle");
    const dismiss = root.querySelector("[data-pop]:not([hidden])") || !dmMenu.hidden;
    wakeControls();
    closePopovers();
    if (!reveal && !dismiss) togglePlay();
  }, { signal });

  // Click / contextmenu on flying danmaku
  const openDmMenu = (event, itemEl) => {
    event.preventDefault();
    event.stopPropagation();
    const id = Number(itemEl.dataset.dmId);
    const text = itemEl.dataset.dmText || itemEl.textContent;
    const dm = danmakuList.find(d => d.id === id) || { id, text };
    const box = stage.getBoundingClientRect();
    dmMenu.innerHTML = `
      <button type="button" data-dm-act="copy">复制弹幕内容</button>
      <button type="button" data-dm-act="block">本地屏蔽此弹幕词</button>
      ${dm.id ? '<button type="button" data-dm-act="report">举报该条弹幕</button>' : ""}`;
    dmMenu.style.left = `${Math.max(8, Math.min(box.width - 170, event.clientX - box.left))}px`;
    dmMenu.style.top = `${Math.max(8, Math.min(box.height - 120, event.clientY - box.top))}px`;
    dmMenu.hidden = false;
    dmMenu.onclick = async e => {
      const act = e.target.closest("[data-dm-act]")?.dataset.dmAct;
      dmMenu.hidden = true;
      if (act === "copy") {
        try { await navigator.clipboard.writeText(text); showNotice("已复制弹幕内容"); } catch { showNotice("复制失败"); }
      } else if (act === "block") {
        localBlockedWords.add(text.toLowerCase());
        store("ay-local-block", [...localBlockedWords].slice(-50));
        itemEl.remove();
        showNotice("已在本地屏蔽相似弹幕");
      } else if (act === "report" && dm.id) {
        await handleReport(dm);
      }
    };
  };
  layer.addEventListener("click", e => {
    const el = e.target.closest(".ay-dm-item");
    if (el) openDmMenu(e, el);
  }, { signal });
  layer.addEventListener("contextmenu", e => {
    const el = e.target.closest(".ay-dm-item");
    if (el) openDmMenu(e, el);
  }, { signal });

  // Controls delegation
  root.addEventListener("click", async event => {
    wakeControls();
    const popBtn = event.target.closest("[data-pop-btn]");
    if (popBtn) {
      const target = root.querySelector(`[data-pop="${popBtn.dataset.popBtn}"]`);
      const wasHidden = target.hidden;
      closePopovers(target);
      target.hidden = !wasHidden;
      return;
    }
    if (!event.target.closest("[data-pop], .ay-dm-menu")) closePopovers();
    if (event.target.closest("[data-toggle-play]")) {
      togglePlay();
    } else if (event.target.closest("[data-toggle-mute]")) {
      video.muted = !video.muted;
      muteBtn.innerHTML = icon(video.muted || video.volume === 0 ? "volumeMute" : "volume", { size: 17 });
    } else if (event.target.closest("[data-dm-toggle]")) {
      dmVisible = !dmVisible;
      store("ay-dm-on", dmVisible);
      dmToggleBtn.setAttribute("aria-pressed", String(dmVisible));
      dmToggleBtn.textContent = `弹 ${dmVisible ? "开" : "关"}`;
      layer.classList.toggle("is-hidden", !dmVisible);
      if (!dmVisible) clearDanmakuStage();
    } else if (event.target.closest("[data-dm-send]")) {
      sendDanmaku();
    } else if (event.target.closest("[data-dm-rules]")) {
      closePopovers();
      if (config.dmrule) window.open(config.dmrule, "_blank", "noopener,noreferrer");
      else openRulesModal();
    } else if (event.target.closest("[data-toggle-drawer]")) {
      const open = drawer.hidden;
      drawer.hidden = !open;
      root.querySelector("[data-toggle-drawer]").setAttribute("aria-pressed", String(open));
    } else if (event.target.closest("[data-close-drawer]")) {
      drawer.hidden = true;
      root.querySelector("[data-toggle-drawer]").setAttribute("aria-pressed", "false");
    } else if (event.target.closest("[data-fullscreen], [data-webfull]")) {
      toggleFullscreen(Boolean(event.target.closest("[data-webfull]")));
    } else if (event.target.closest("[data-system-fullscreen]")) {
      closePopovers();
      try { await video.webkitEnterFullscreen(); }
      catch {
        if (!root.classList.contains("is-fullscreen")) toggleFullscreen(true);
        showNotice("当前无法使用系统全屏，已保留弹幕全屏");
      }
    } else if (event.target.closest("[data-ay-retry]")) {
      attachMediaSource(videoUrl);
    } else if (event.target.closest("[data-mem-jump]")) {
      const prev = Number(stored(memKey, 0)) || 0;
      if (prev > 0) video.currentTime = prev;
      memoryEl.hidden = true;
      video.play().catch(() => {});
    } else if (event.target.closest("[data-mem-close]")) {
      memoryEl.hidden = true;
    } else if (event.target.closest("[data-close-pause-ad]")) {
      pauseAdEl.hidden = true;
    } else if (event.target.closest("[data-dm-type]")) {
      dmType = event.target.closest("[data-dm-type]").dataset.dmType;
      for (const b of root.querySelectorAll("[data-dm-type]")) b.setAttribute("aria-pressed", String(b.dataset.dmType === dmType));
    } else if (event.target.closest("[data-dm-size]")) {
      dmSize = event.target.closest("[data-dm-size]").dataset.dmSize;
      for (const b of root.querySelectorAll("[data-dm-size]")) b.setAttribute("aria-pressed", String(b.dataset.dmSize === dmSize));
    } else if (event.target.closest("[data-dm-color]")) {
      dmColor = event.target.closest("[data-dm-color]").dataset.dmColor;
      dmInput.style.color = dmColor === "#222222" ? "#ffffff" : dmColor;
      for (const b of root.querySelectorAll("[data-dm-color]")) b.setAttribute("aria-pressed", String(b.dataset.dmColor === dmColor));
    } else if (event.target.closest("[data-speed]")) {
      const sp = Number(event.target.closest("[data-speed]").dataset.speed);
      video.playbackRate = sp;
      root.querySelector('[data-pop-btn="speed"]').textContent = sp === 1 ? "倍速" : `${sp}x`;
      for (const b of root.querySelectorAll("[data-speed]")) b.setAttribute("aria-pressed", String(Number(b.dataset.speed) === sp));
      closePopovers();
      showNotice(`已切换至 ${sp}x 倍速`);
    } else if (event.target.closest("[data-seek-dm]")) {
      video.currentTime = Number(event.target.closest("[data-seek-dm]").dataset.seekDm) || 0;
      video.play().catch(() => {});
    } else if (event.target.closest("[data-report-dm]")) {
      const id = Number(event.target.closest("[data-report-dm]").dataset.reportDm);
      const dm = danmakuList.find(d => d.id === id);
      if (dm) await handleReport(dm);
    }
  }, { signal });

  volSlider.addEventListener("input", () => {
    video.volume = Number(volSlider.value);
    video.muted = video.volume === 0;
    muteBtn.innerHTML = icon(video.muted ? "volumeMute" : "volume", { size: 17 });
  }, { signal });
  dmInput.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); sendDanmaku(); }
  }, { signal });
  root.querySelector("[data-dm-unlimited]").addEventListener("change", e => {
    dmUnlimited = e.target.checked;
    store("ay-dm-unlimited", dmUnlimited);
  }, { signal });
  root.querySelector("[data-dm-opacity]").addEventListener("input", e => {
    dmOpacity = Number(e.target.value);
    store("ay-dm-opacity", dmOpacity);
    layer.style.opacity = String(dmOpacity);
    root.querySelector("[data-opacity-val]").textContent = `${Math.round(dmOpacity * 100)}%`;
  }, { signal });
  root.querySelector("[data-opt-loop]").addEventListener("change", e => { video.loop = e.target.checked; }, { signal });
  root.querySelector("[data-opt-head]").addEventListener("change", e => {
    skipHead = e.target.checked; store("ay-skip-head", skipHead);
  }, { signal });
  root.querySelector("[data-head-sec]").addEventListener("change", e => {
    headSec = Math.max(0, Number(e.target.value) || 0); store("ay-head-sec", headSec);
  }, { signal });
  root.querySelector("[data-opt-tail]").addEventListener("change", e => {
    skipTail = e.target.checked; store("ay-skip-tail", skipTail);
  }, { signal });
  root.querySelector("[data-tail-sec]").addEventListener("change", e => {
    tailSec = Math.max(0, Number(e.target.value) || 0); store("ay-tail-sec", tailSec);
  }, { signal });

  // Keyboard shortcuts when player is focused
  root.addEventListener("keydown", e => {
    if (e.key === "Escape" && root.classList.contains("is-webfull")) {
      toggleFullscreen();
      return;
    }
    if (document.activeElement === dmInput || e.target.tagName === "INPUT") return;
    if (e.key === " ") { e.preventDefault(); togglePlay(); }
    else if (e.key === "ArrowRight") { e.preventDefault(); video.currentTime = Math.min(video.duration || 0, video.currentTime + 5); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); video.currentTime = Math.max(0, video.currentTime - 5); }
    else if (e.key.toLowerCase() === "m") { video.muted = !video.muted; }
    else if (e.key.toLowerCase() === "f" && !e.repeat) toggleFullscreen();
  }, { signal });

  // Initial load of config, danmaku pool, and video source
  Promise.all([
    api("/api/danmaku/config").catch(() => config),
    previewOnly ? Promise.resolve({ items: [] }) : api(`/api/danmaku?pool=${encodeURIComponent(safePool)}`).catch(() => ({ items: [] })),
  ]).then(([cfg, pool]) => {
    if (destroyed) return;
    config = { ...config, ...cfg };
    danmakuList = Array.isArray(pool.items) ? pool.items : [];
    applyConfig();
    renderDrawer();
    attachMediaSource(videoUrl);
  });

  return () => {
    destroyed = true;
    abort.abort();
    layout.disconnect();
    cancelAnimationFrame(layoutFrame);
    clearTimeout(idleTimer);
    clearTimeout(noticeTimer);
    clearInterval(adTimer);
    destroyStreamEngines();
    video.pause();
    video.removeAttribute("src");
    video.load();
  };
}
