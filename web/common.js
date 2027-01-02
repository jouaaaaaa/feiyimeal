const cache = new Map();
export const catalogLevel = dish => dish.related ? "相关示例" : dish.level;
const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = value => String(value).replace(/[&<>"']/g, char => entities[char]);

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

export function animateEntrance(element, { distance = 7, duration = 230, opacity = .65 } = {}) {
  if (!element || reduceMotion.matches) return;
  return element.animate(
    [{ opacity, transform: `translateY(${distance}px)` }, { opacity: 1, transform: "translateY(0)" }],
    { duration, easing: "cubic-bezier(.22, 1, .36, 1)" },
  );
}

// Keep interaction feedback on the affected block, never the entire page.
const feedback = new WeakMap();
export function animateFeedback(element, { distance = 4, duration = 180, opacity = .82 } = {}) {
  if (!element) return;
  feedback.get(element)?.cancel();
  const animation = animateEntrance(element, { distance, duration, opacity });
  if (animation) {
    feedback.set(element, animation);
    animation.id = "xunwei-feedback";
  }
  return animation;
}

reduceMotion.addEventListener?.("change", ({ matches }) => {
  if (matches) {
    for (const animation of document.getAnimations()) {
      if (animation.id === "xunwei-feedback") animation.cancel();
    }
  }
});

export function stored(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? cache.get(key) ?? fallback;
  } catch {
    return cache.get(key) ?? fallback;
  }
}

export function store(key, value) {
  cache.set(key, value);
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The current tab still works when storage is blocked.
  }
}

export function forget(key) {
  cache.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {
    // The current tab can still clear its in-memory state.
  }
}

export function uuid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

let accountId;

export function setAccount(user) {
  accountId = user?.id;
}

export function openCardActivityChannel() {
  try {
    return typeof BroadcastChannel === "function" ? new BroadcastChannel("xunwei-card-activity") : null;
  } catch {
    return null;
  }
}

export function announceCardActivity(id) {
  if (!id) return;
  const channel = openCardActivityChannel();
  channel?.postMessage(id);
  channel?.close();
}

export async function api(path, body, { timeout = 12000 } = {}) {
  const headers = {};
  const endpoint = path.split("?")[0];
  if (!["/api/catalog", "/api/session", "/api/login", "/api/register"].includes(endpoint)) {
    headers["X-Account"] = accountId ?? "guest";
  }
  if (endpoint === "/api/import-browser" || (!accountId && ["/api/history", "/api/score", "/api/comment", "/api/kitchen/shop"].includes(endpoint))) {
    let player = stored("xunwei-player");
    if (!player) {
      player = uuid();
      store("xunwei-player", player);
    }
    headers["X-Player"] = player;
  }
  if (body) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    headers,
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout),
  });
  let result = {};
  try {
    result = await response.json();
  } catch {
    if (!response.ok) {
      const fallback = response.status === 504 ? "服务器处理超时（HTTP 504），请检查目标连接或稍后重试" : `服务响应异常（HTTP ${response.status}）`;
      const error = new Error(fallback);
      error.status = response.status;
      throw error;
    }
  }
  if (!response.ok) {
    const error = new Error(result.error || `服务暂不可用（HTTP ${response.status}）`);
    error.status = response.status;
    throw error;
  }
  return result;
}

const CHUNK_THRESHOLD = 768 * 1024;
const CHUNK_MIN_SIZE = 512 * 1024;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function sendChunkXhr(url, blob, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-Account", accountId ?? "guest");
    xhr.timeout = 90000;
    if (typeof onProgress === "function") {
      xhr.upload.addEventListener("progress", event => {
        if (event.lengthComputable) onProgress(event.loaded, event.total);
      });
    }
    xhr.addEventListener("load", () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText || "{}"); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data);
      } else {
        const error = new Error(data.error || `分片上传失败（HTTP ${xhr.status}）`);
        error.status = xhr.status;
        reject(error);
      }
    });
    xhr.addEventListener("error", () => {
      const error = new Error("网络中断，分片上传失败");
      error.status = 0;
      reject(error);
    });
    xhr.addEventListener("timeout", () => {
      const error = new Error("分片上传超时，请重试");
      error.status = 408;
      reject(error);
    });
    xhr.send(blob);
  });
}

function uploadDirect(file, { scope = "", endpoint = "/api/uploads", onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append("file", file, file.name || "upload.bin");
    if (scope) form.append("scope", scope);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", endpoint);
    xhr.setRequestHeader("X-Account", accountId ?? "guest");
    xhr.timeout = 120000;
    if (typeof onProgress === "function") {
      xhr.upload.addEventListener("progress", event => {
        if (!event.lengthComputable) return;
        const rawPct = Math.round((event.loaded / event.total) * 100);
        if (rawPct >= 100) {
          onProgress(92, {
            phase: "transfer", phasePct: 50, loaded: file.size, total: file.size,
            text: "已发送至服务器，正在保存到存储…",
          });
        } else {
          const pct = Math.max(1, Math.min(90, Math.round(rawPct * 0.9)));
          onProgress(pct, {
            phase: "upload", phasePct: rawPct, loaded: event.loaded, total: event.total,
            text: `上传中 ${rawPct}% (${formatBytes(event.loaded)} / ${formatBytes(event.total)})`,
          });
        }
      });
    }
    xhr.addEventListener("load", () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText || "{}"); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300) {
        if (typeof onProgress === "function") {
          onProgress(100, { phase: "done", phasePct: 100, loaded: file.size, total: file.size, text: "上传完成" });
        }
        resolve(data);
      } else {
        let fallback = `文件上传失败（HTTP ${xhr.status}）`;
        if (xhr.status === 413) fallback = "文件超出服务器单次上传限制（HTTP 413）";
        else if (xhr.status === 502 || xhr.status === 504) fallback = `上传网关异常或超时（HTTP ${xhr.status}），请稍后重试`;
        const error = new Error(data.error || fallback);
        error.status = xhr.status;
        reject(error);
      }
    });
    xhr.addEventListener("error", () => {
      const error = new Error("网络异常或被服务器中断，文件上传失败");
      error.status = 0;
      reject(error);
    });
    xhr.addEventListener("timeout", () => {
      const error = new Error("上传超时，请稍后重试");
      error.status = 408;
      reject(error);
    });
    xhr.send(form);
  });
}

async function uploadChunked(file, { scope = "", onProgress, initialChunkSize } = {}) {
  const emit = (pct, info) => {
    if (typeof onProgress === "function") onProgress(pct, info);
  };
  emit(1, { phase: "upload", phasePct: 0, loaded: 0, total: file.size, text: `准备分片上传（${formatBytes(file.size)}）…` });
  const init = await api("/api/uploads/init", {
    filename: file.name || "upload.bin",
    size: file.size,
    scope,
  }, { timeout: 20000 });
  const uploadId = init.uploadId;
  let step = Math.min(initialChunkSize || init.chunkSize || 2 * 1024 * 1024, 2 * 1024 * 1024);
  let offset = 0;

  try {
    while (offset < file.size) {
      const end = Math.min(file.size, offset + step);
      const blob = file.slice(offset, end);
      let attempt = 0;
      let sentOk = false;
      while (!sentOk) {
        try {
          await sendChunkXhr(
            `/api/uploads/chunk?id=${encodeURIComponent(uploadId)}&offset=${offset}`,
            blob,
            loaded => {
              const cur = Math.min(file.size, offset + loaded);
              const phasePct = Math.min(100, Math.round((cur / file.size) * 100));
              const overall = Math.max(1, Math.min(85, Math.round((cur / file.size) * 85)));
              emit(overall, {
                phase: "upload", phasePct, loaded: cur, total: file.size,
                text: `上传至服务器 ${phasePct}% (${formatBytes(cur)} / ${formatBytes(file.size)})`,
              });
            },
          );
          sentOk = true;
        } catch (err) {
          if ((err.status === 413 || err.status === 0) && step > CHUNK_MIN_SIZE) {
            step = CHUNK_MIN_SIZE;
            break;
          }
          attempt++;
          if (attempt <= 2 && (err.status === 0 || err.status === 408 || err.status >= 500)) {
            await sleep(600 * attempt);
            continue;
          }
          throw err;
        }
      }
      if (sentOk) offset = end;
    }

    emit(86, { phase: "transfer", phasePct: 0, loaded: 0, total: file.size, text: "已上传至服务器，正在校验并转存…" });
    const done = await api("/api/uploads/complete", { uploadId }, { timeout: 30000 });
    if (done.status === "done") {
      emit(100, { phase: "done", phasePct: 100, loaded: file.size, total: file.size, text: "上传完成" });
      return done.file || done;
    }

    const deadline = Date.now() + 15 * 60 * 1000;
    let pollFailures = 0;
    while (Date.now() < deadline) {
      await sleep(550);
      let st;
      try {
        st = await api(`/api/uploads/status?id=${encodeURIComponent(uploadId)}`, undefined, { timeout: 15000 });
        pollFailures = 0;
      } catch (err) {
        pollFailures++;
        if (pollFailures >= 5 || (err.status && err.status >= 400 && err.status < 500)) throw err;
        continue;
      }
      if (st.status === "done") {
        emit(100, { phase: "done", phasePct: 100, loaded: file.size, total: file.size, text: "上传完成" });
        return st.file;
      }
      if (st.status === "error") {
        throw new Error(st.error || "远程存储转存失败");
      }
      const tp = Math.max(0, Math.min(99, Number(st.percent) || 0));
      const overall = Math.min(99, 86 + Math.round((tp / 100) * 13));
      const modeName = st.mode === "ftp" ? "远程 FTP" : (st.mode ? st.mode.toUpperCase() : "远程存储");
      emit(overall, {
        phase: "transfer", phasePct: tp, loaded: st.transferred || 0, total: st.total || file.size,
        text: `正在转存至${modeName} ${tp}% (${formatBytes(st.transferred || 0)} / ${formatBytes(st.total || file.size)})`,
      });
    }
    throw new Error("远程存储转存超时，请稍后在文件管理中检查或重试");
  } catch (err) {
    if (offset < file.size) {
      api("/api/uploads/abort", { uploadId }, { timeout: 5000 }).catch(() => {});
    }
    throw err;
  }
}

export async function uploadFile(file, { scope = "", endpoint = "/api/uploads", onProgress } = {}) {
  if (!file || !file.size) throw new Error("请选择非空文件");
  if (endpoint === "/api/uploads" && file.size > CHUNK_THRESHOLD) {
    return uploadChunked(file, { scope, onProgress });
  }
  try {
    return await uploadDirect(file, { scope, endpoint, onProgress });
  } catch (err) {
    if (endpoint === "/api/uploads" && (err.status === 413 || (err.status === 0 && file.size > 256 * 1024))) {
      return uploadChunked(file, { scope, onProgress, initialChunkSize: CHUNK_MIN_SIZE });
    }
    throw err;
  }
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function pagination({ page, more }) {
  if (page === 1 && !more) return "";
  return `<nav class="actions pagination" aria-label="分页">
    <button type="button" class="button" data-page="${page - 1}" ${page === 1 ? "disabled" : ""}>上一页</button>
    <span class="small muted">第 ${page} 页</span>
    <button type="button" class="button" data-page="${page + 1}" ${more ? "" : "disabled"}>下一页</button>
  </nav>`;
}

const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
export const displayDate = value => dateFormat.format(new Date(value));

let toastTimeout;
export function toast(message) {
  const node = document.querySelector("#toast");
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => { node.hidden = true; }, 2300);
}
