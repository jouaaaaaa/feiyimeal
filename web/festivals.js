import { esc } from "./common.js";
import { icon } from "./icons.js";
import { dishIllustration } from "./dish-images.js";

// Calendar days are local to China. Keep the date keys as ISO strings even for visitors overseas.
export function chinaToday(now = Date.now()) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}

function dayLabel(iso, full = false) {
  const [year, month, day] = iso.split("-");
  return (full ? year + "年" : "") + Number(month) + "月" + Number(day) + "日";
}

function festivalLink(event, year) {
  const params = new URLSearchParams({ festival: event.festival });
  if (year) params.set("year", year);
  return "#festivals?" + esc(params);
}

export function festivalDetails(item, year, today = chinaToday()) {
  if (!item.festivals?.length) return "";
  const groups = new Map();
  for (const event of item.festivals) {
    const key = [event.festival, event.place, event.food].join("|");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }
  return `<section class="season-detail" aria-label="节令食历">
    ${[...groups.values()].map(events => {
      const first = events[0];
      // Keep the local observances of one festival in the same year.
      const dates = events.flatMap(event => event.dates).sort();
      const selected = dates.find(d => d.startsWith(year + "-")) ?? dates.find(d => d >= today);
      const displayYear = selected?.slice(0, 4) ?? year;
      return `<div>
        <a href="${festivalLink(first, displayYear)}">${icon("calendar", {size: 16})} ${esc(first.festival)} · 节令食历 ${icon("chevronRight", {size: 14})}</a>
        <span>${esc(first.food)} · ${esc(first.place)}</span>
        ${events.map(event => {
          const date = event.dates.find(d => d.startsWith(displayYear + "-"));
          return `<strong>${esc(event.when)}${date ? ` · <time datetime="${date}">${dayLabel(date, true)}</time>` : ""}</strong>
            ${event.note ? `<small>${esc(event.note)}</small>` : ""}`;
        }).join("")}
      </div>`;
    }).join("")}
  </section>`;
}

function tile({ dish, event }, year) {
  return `<article class="season-tile">
    <a class="season-food" href="#dish/${esc(dish.id)}?year=${esc(year)}">
      ${dishIllustration(dish)}
      <div><h3>${esc(event.food)}</h3>
        ${dish.name === event.food ? "" : `<span>${esc(dish.name)}</span>`}
        ${event.note ? `<p>${esc(event.note)}</p>` : ""}
      </div>
    </a>
    <a class="season-map" href="#map/${esc(dish.id)}" aria-label="在地图上查看${esc(event.place)}">
      ${icon("mapPin", {size: 15})}<span>${esc(event.place)}</span>${icon("arrowRight", {size: 15})}</a>
  </article>`;
}

export function schedule(entries, { year, month, festival, province, q }) {
  const tokens = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map();
  for (const { dish, event } of entries) {
    if ((province && dish.province !== province) || (festival && event.festival !== festival)) continue;
    const date = event.dates.find(d => d.startsWith(year + "-"));
    if (month && month !== (date?.slice(5, 7) ?? "variable")) continue;
    const search = [event.festival, event.food, event.place, event.when, event.note, dish.name,
      ...dish.ingredients, ...dish.techniques].join(" ").toLowerCase();
    if (!tokens.every(token => search.includes(token) || (date &&
      [date, dayLabel(date), dayLabel(date, true)].includes(token)))) continue;
    const key = event.festival + "|" + event.when;
    if (!groups.has(key)) groups.set(key, { date, event, matches: [] });
    groups.get(key).matches.push({ dish, event });
  }
  return [...groups.values()].sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
}

function section({ date, event, matches }, year) {
  return `<section class="season-group">
    <header>
      ${date ? `<time datetime="${date}">${dayLabel(date)}</time>` : "<strong>依当地节期</strong>"}
      <h2>${esc(event.festival)}</h2>
      ${event.when !== event.festival ? `<span>${esc(event.when)}</span>` : ""}
    </header>
    <div class="season-grid">${matches.map(match => tile(match, year)).join("")}</div>
  </section>`;
}

export function mountFestivals(main, dishes, params) {
  const entries = dishes.flatMap(dish => (dish.festivals ?? []).map(event => ({ dish, event })));
  const today = chinaToday();
  const dates = [...new Set(entries.flatMap(({event}) => event.dates))].sort();
  const years = [...new Set(dates.map(d => d.slice(0, 4)))];
  const year = years.includes(today.slice(0, 4)) ? today.slice(0, 4) : years.at(-1);
  const upcoming = dates.find(d => d >= today);
  const next = upcoming && entries.find(({event}) => event.dates.includes(upcoming));
  const unique = values => [...new Set(values)].sort((a, b) => a.localeCompare(b, "zh-CN"));
  const festivals = unique(entries.map(({event}) => event.festival));
  const provinces = unique(entries.map(({dish}) => dish.province));
  const options = values => values.map(value => `<option>${esc(value)}</option>`).join("");
  main.innerHTML = `<section class="wrap season-page">
    <a class="text-link" href="#atlas">${icon("chevronLeft", {size: 15})} 美食图谱</a>
    <header class="season-mast">
      <div><p class="museum-brow">寻味展馆 / 岁时饮食</p>
        <h1>节令食历</h1>
        <p>从 ${festivals.length} 个节日与节俗，找各地的应节吃食。</p></div>
      ${next ? `<a class="season-next" href="${festivalLink(next.event, upcoming.slice(0, 4))}">
        ${dishIllustration(next.dish)}
        <div><small>${upcoming === today ? "今日节令" : "下个节令"} · ${dayLabel(upcoming, true)}</small>
          <strong>${esc(next.event.festival)} ${icon("arrowRight")}</strong>
          <span>${esc(next.event.food)}</span></div>
      </a>` : ""}
    </header>
    <form class="season-filters" aria-label="筛选节令">
      <label>公历年份<select name="year">${options(years)}</select></label>
      <label>公历月份<select name="month"><option value="">全年</option>
        ${Array.from({length: 12}, (_, i) => `<option value="${String(i + 1).padStart(2, "0")}">${i + 1} 月</option>`).join("")}
        <option value="variable">依当地节期</option></select></label>
      <label>节日与节俗<select name="festival"><option value="">全部节日</option>${options(festivals)}</select></label>
      <label>省级地区<select name="province"><option value="">全部地区</option>${options(provinces)}</select></label>
      <label>搜索<input name="q" type="search" maxlength="80" placeholder="如牛角粽、福鼎、6月19日"></label>
    </form>
    <p class="season-caption">日期为传统节期，实际会期请向当地确认。地图标注档案所在地。
      <a href="https://www.hko.gov.hk/tc/gts/time/conversion.htm" target="_blank" rel="noopener noreferrer">公历农历对照表 ${icon("arrowUpRight", {size: 13})}</a></p>
    <div class="season-summary"><span role="status"></span><button type="button" class="text-link">重置筛选</button></div>
    <div class="season-results"></div>
  </section>`;
  const form = main.querySelector(".season-filters");
  const fields = [...form.elements];
  const summary = main.querySelector(".season-summary");
  const results = main.querySelector(".season-results");
  function apply(update) {
    const values = Object.fromEntries(new FormData(form));
    const groups = schedule(entries, values);
    const count = groups.reduce((n, group) => n + group.matches.length, 0);
    summary.querySelector("[role=status]").textContent =
      `${values.year} 年 · ${new Set(groups.map(group => group.event.festival)).size} 个节俗 · ${count} 条记录`;
    results.innerHTML = groups.length ? groups.map(group => section(group, values.year)).join("") :
      '<p class="season-empty">这组条件下暂无记录。可改选全年或重置筛选。</p>';
    if (update) {
      const query = new URLSearchParams();
      for (const field of fields) if (field.value) query.set(field.name, field.value);
      history.replaceState(null, "", "#festivals?" + query);
    }
  }
  function reset(initial) {
    for (const field of fields) {
      field.value = initial ? params.get(field.name) ?? "" : "";
      if (field.name === "year" && !field.value) field.value = year || "";
      if (field.selectedIndex === -1) field.selectedIndex = 0;
    }
    apply(!initial);
  }
  form.addEventListener("submit", event => event.preventDefault());
  form.addEventListener("input", () => apply(true));
  summary.querySelector("button").addEventListener("click", () => reset(false));
  reset(true);
}
