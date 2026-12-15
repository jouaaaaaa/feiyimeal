import { esc } from "./common.js";

// Older bundles retain their original map keys. Count them under the present district.
const districtCodes = { "451181": "450181", "451281": "451203", "350403": "350404", "610322": "610305" };
const levels = ["", "省级", "地级", "县级"];

export function areaCodes(dish) {
  const key = String(dish.place?.code ?? "");
  if (!/^\d{6}$/.test(key)) return [];
  const code = districtCodes[key] ?? key;
  // A municipality or a province-administered county has no intervening prefecture.
  // Only codes present in the index will be offered as filters.
  return [...new Set([code.slice(0, 2) + "0000", code.slice(0, 4) + "00", code])];
}

export async function mountCoverage(root, dishes, params) {
  let index;
  try {
    const result = await fetch("/assets/administrative-index.json");
    if (!result.ok) throw new Error();
    index = await result.json();
  } catch {
    root.textContent = "区划索引暂时无法加载，可通过下方名录级别查阅档案。";
    return;
  }
  if (!root.isConnected) return;
  const counts = new Map();
  for (const dish of dishes) {
    for (const code of areaCodes(dish)) {
      if (index[code]) counts.set(code, (counts.get(code) || 0) + 1);
    }
  }
  const rows = Object.entries(index).map(([code, [name, parent, level]]) => {
    const path = [name];
    for (let key = parent; key; key = index[key][1]) path.unshift(index[key][0]);
    return { code, name, level, path: path.join(" / "), count: counts.get(code) || 0 };
  }).sort((a, b) => a.level - b.level);
  root.innerHTML = `<h2>按行政区查档案</h2>
    <div class="area-totals">${levels.slice(1).map((title, i) => {
      const group = rows.filter(r => r.level === i + 1);
      return `<button type="button" data-tier="${i + 1}">${title}已收录<strong>${group.filter(r => r.count).length} / ${group.length}</strong></button>`;
    }).join("")}</div>
    <p class="subtitle">按档案收录地点逐级汇总，直辖市与省直辖县不计入地级。港澳台只统计到省级。统计包括关联示例和待核实条目。待补录表示本站还没有对应地点的档案。</p>
    <form class="area-tools" role="search">
      <input type="search" class="input" name="q" aria-label="查区划" placeholder="地名或代码">
      <select class="input" name="region" aria-label="省级地区"><option value="">全国地区</option>
      ${rows.filter(r => r.level === 1).map(r => `<option value="${r.code.slice(0, 2)}">${esc(r.name)}</option>`).join("")}</select>
      <select class="input" name="tier" aria-label="行政层级"><option value="">所有层级</option>
        <option value="1">省级</option><option value="2">地级</option><option value="3">县级</option></select>
      <select class="input" name="status" aria-label="收录状态"><option value="">全部状态</option>
        <option value="yes">已收录</option><option value="no">待补录</option></select>
    </form>
    <p class="area-result" role="status"></p><div class="area-links"></div>
    <button class="button more-items" type="button" hidden>显示更多</button>
    <p class="source">区划依据 <a class="text-link" href="https://github.com/yescallop/areacodes">行政区划代码表</a> ·
    <a class="text-link" href="https://planetgis.cn/learn/china-admin-division-codes">2026 年增补</a></p>`;
  const form = root.querySelector("form");
  const more = root.querySelector(".more-items");
  const { q, region, tier, status } = form.elements;
  for (const field of form.elements) field.value = params.get(field.name) || "";
  let limit = 36;
  function show(update = false) {
    const term = q.value.trim();
    const filtered = rows.filter(r => r.code.startsWith(region.value) &&
      (!tier.value || r.level === Number(tier.value)) &&
      (!status.value || Boolean(r.count) === (status.value === "yes")) &&
      (r.code.includes(term) || r.path.includes(term)));
    root.querySelector(".area-result").textContent = `共 ${filtered.length} 个地区，${filtered.filter(r => r.count).length} 个已收录`;
    root.querySelector(".area-links").innerHTML = filtered.slice(0, limit).map(r => {
      const label = `<span>${esc(r.path)}<small>${levels[r.level]} · ${r.code}</small></span>`;
      return r.count ? `<a href="#atlas?area=${r.code}&amp;areaName=${encodeURIComponent(r.name)}">${label}<b>${r.count} 项 ›</b></a>`
        : `<div>${label}<small>待补录</small></div>`;
    }).join("");
    more.hidden = filtered.length <= limit;
    for (const button of root.querySelectorAll("[data-tier]")) {
      button.setAttribute("aria-pressed", String(tier.value === button.dataset.tier));
    }
    if (update) {
      const query = new URLSearchParams();
      for (const field of form.elements) if (field.value) query.set(field.name, field.value);
      history.replaceState(null, "", "#coverage" + (query.size ? "?" + query : ""));
    }
  }
  form.addEventListener("submit", ev => ev.preventDefault());
  form.addEventListener("input", () => { limit = 36; show(true); });
  more.addEventListener("click", () => { limit += 36; show(); });
  for (const button of root.querySelectorAll("[data-tier]")) {
    button.addEventListener("click", () => {
      tier.value = tier.value === button.dataset.tier ? "" : button.dataset.tier;
      limit = 36;
      show(true);
    });
  }
  show();
}
