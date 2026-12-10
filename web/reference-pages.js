import { esc, forget, store, stored } from "./common.js";
import { dishIllustration } from "./dish-images.js";

const recentKey = user => "xunwei-read-local:" + (user?.id ?? "guest");
function privacyOn() {
  return navigator.globalPrivacyControl === true ||
    navigator.doNotTrack === "1" || window.doNotTrack === "1";
}
export function rememberArchive(item, user) {
  if (!item || privacyOn()) return;
  const ids = stored(recentKey(user), []);
  const old = Array.isArray(ids) ? ids : [];
  store(recentKey(user), [item.id, ...old.filter(id => typeof id === "string" && id !== item.id)].slice(0,12));
}

function recordMarkup(user, catalog) {
  const ids = privacyOn() ? [] : stored(recentKey(user), []);
  const byId = new Map(catalog.dishes.map(item => [item.id,item]));
  const recent = (Array.isArray(ids) ? ids : []).slice(0,12).map(id=>byId.get(id)).filter(Boolean);
  const displayed = recent.length ? recent : ["luosifen","longjing","duck","mapo"].map(id=>byId.get(id)).filter(Boolean);
  return `<div class="ref-record-head">
    <div><h2 id="ref-recent-title">${recent.length ? "浏览记录" : "推荐浏览"}</h2>
    <p>${recent.length ? "仅保存在这台设备的浏览器中" : (privacyOn() ? "隐私模式下不保存浏览记录" : "还没有浏览记录，先选一道风味")}</p></div>
    ${recent.length ? '<button type="button" class="text-link" data-clear-reads>清除记录</button>' : '<a class="text-link" href="#atlas">查看图谱</a>'}
  </div>
  <div class="ref-record-grid">${displayed.map(item => `<a class="ref-record" href="#dish/${esc(item.id)}">
    <div class="ref-record-pic">${dishIllustration(item)}</div>
    <div class="ref-record-copy"><h3>${esc(item.name)}</h3><p>${esc([...new Set([item.province,item.city])].join(" · "))}</p></div>
  </a>`).join("")}</div>`;
}

export function recentSection(user, catalog) {
  return `<section class="account-section ref-recent" data-section="recent" data-recent-reads aria-labelledby="ref-recent-title">${recordMarkup(user,catalog)}</section>`;
}
export function bindRecent(host,user,catalog) {
  const recent = host.querySelector("[data-recent-reads]");
  if (!recent) return;
  recent.addEventListener("click", event => {
    if (!event.target.closest("[data-clear-reads]")) return;
    forget(recentKey(user));
    recent.innerHTML = recordMarkup(user,catalog);
    recent.querySelector(".ref-record-head a")?.focus({preventScroll:true});
  });
}

export function mountProgramList(root) {
  const filters = root.querySelector("[data-program-filters]");
  if (!filters) return;
  filters.addEventListener("click", event => {
    const target = event.target.closest("button[data-program-filter]");
    if (!target) return;
    const id = target.dataset.programFilter;
    for (const button of filters.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button === target));
    for (const program of root.querySelectorAll(".hall-program")) program.hidden = id !== "all" && program.dataset.game !== id;
  });
}
