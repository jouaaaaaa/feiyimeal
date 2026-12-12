const cache = new Map();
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

export function uploadFile(file, { scope = "", endpoint = "/api/uploads", onProgress } = {}) {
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
        if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
      });
    }
    xhr.addEventListener("load", () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText || "{}"); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data);
      } else {
        let fallback = `文件上传失败（HTTP ${xhr.status}）`;
        if (xhr.status === 413) fallback = "文件超出服务器上传大小限制（HTTP 413），请检查后台大小限制或宝塔 Nginx 的 client_max_body_size";
        else if (xhr.status === 502 || xhr.status === 504) fallback = `上传网关异常或超时（HTTP ${xhr.status}），请检查远程存储连接后重试`;
        const error = new Error(data.error || fallback);
        error.status = xhr.status;
        reject(error);
      }
    });
    xhr.addEventListener("error", () => reject(new Error("网络异常，文件上传失败")));
    xhr.addEventListener("timeout", () => reject(new Error("上传超时，请稍后重试")));
    xhr.send(form);
  });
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
