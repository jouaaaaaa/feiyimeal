import { esc } from "./common.js";
import { areaCodes } from "./coverage.js";
import { icon } from "./icons.js";
import { dishIllustration } from "./dish-images.js";

// Calendar days are local to China. Keep the date keys as ISO strings even for visitors overseas.
export function chinaToday(now = Date.now()) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}

export function dayLabel(iso, full = false) {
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

export function tile({ dish, event }, year) {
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

// A project can have several observances. Only a food with its own archive gets a dish link.
export function mealLabel(event) {
  return event.food ? (event.foodKind || "节日食物") + " · " + event.food : "";
}

export function traditionTile(event) {
  const name = event.project.match(/（(.+)）$/)?.[1] ?? event.project;
  const source = "https://www.ihchina.cn/project_details/" + encodeURIComponent(event.id) + ".html";
  return `<article class="season-tile season-custom">
    <div class="season-intro">
      <span class="season-motif" aria-hidden="true" style="background-position:${event.motif % 4 * 100 / 3}% ${Math.floor(event.motif / 4) * 100 / 3}%"></span>
      <div><small>国家级非遗 · ${esc(event.category ?? "民俗")}</small><h3>${esc(name)}</h3>
      <a class="season-source" href="${source}" target="_blank" rel="noopener noreferrer"
         aria-label="查阅${esc(event.project)}的国家级名录原文">${event.year} 年 · ${esc(event.code)} 名录原文 ${icon("arrowUpRight", {size: 13})}</a></div>
    </div>
    ${event.food ? `<aside class="season-table">
      <strong class="season-meal">${esc(mealLabel(event))}</strong>
      ${esc(event.note)}
      <small>${event.foodInProject ? "名录原文提及这项食俗" :
        event.foodKind === "当地风味" ? "当地吃食举例，未确认有固定节食" : "食俗补充 · 各家做法有别"}</small>
    </aside>` : ""}
    <p>${esc(event.story)}</p>
    <a class="season-map" href="#map?area=${esc(event.area)}" aria-label="在地图上查找${esc(event.place)}所在地区的美食">
      ${icon("mapPin", {size: 15})}<span>${esc(event.place)}</span>${icon("arrowRight", {size: 15})}</a>
  </article>`;
}


export function customLink(custom, year, event = custom.festivals?.[0]) {
  const query = new URLSearchParams({festival: event?.festival || custom.name, province: custom.province, custom: custom.id});
  if (year) query.set("year", year);
  return "#festival?" + query;
}

function customEvents(custom) {
  if (custom.festivals?.length) return custom.festivals;
  return [{
    festival: custom.name, when: "依当地生活礼俗", dates: [],
    food: custom.tastes, foodKind: "食俗举例", relatedFood: custom.relatedFood,
    place: [...new Set([custom.province, custom.city].filter(Boolean))].join(" · "),
  }];
}

export function relatedCustoms(dish, customs, year) {
  const links = customs.flatMap(custom => customEvents(custom)
    .filter(event => event.relatedFood === dish.id)
    .map(event => `<a href="${esc(customLink(custom, year, event))}">${icon("calendar", {size:16})}
      相关节俗 · ${esc(custom.name)} ${icon("chevronRight", {size:14})}</a>`));
  return links.length ? `<section class="season-detail" aria-label="相关节俗">${links.join("")}</section>` : "";
}

function customTile({custom, event, related}, year, detail) {
  const source = /^https?:\/\//.test(custom.source) ?
    `<a class="season-source" href="${esc(custom.source)}" target="_blank" rel="noopener noreferrer">${esc(custom.registry?.originalLevel || custom.registry?.code || custom.level)} · 查阅出处 ${icon("arrowUpRight", {size:13})}</a>` : "";
  const food = event.food ? `<strong class="season-meal">${esc(mealLabel(event))}</strong>` : "";
  const intro = `${detail && !custom.festivals?.length ? "" : dishIllustration(custom)}<div><small>饮食习俗 · ${esc(custom.city)}</small>
    <h3>${esc(custom.name)}</h3>${food}</div>`;
  const notes = [...new Set([event.story, event.note, detail && custom.customNote].filter(Boolean))];
  const craft = detail && custom.archive?.craft;
  return `<article class="season-tile season-custom" data-custom="${esc(custom.id)}">
    ${detail ? `<div class="season-intro">${intro}</div>` :
      `<a class="season-intro" href="${esc(customLink(custom, year, event))}">${intro}</a>`}
    <p>${notes.map(esc).join(" ")}${source}</p>
    ${craft && !notes.includes(craft) ? `<details class="season-craft"><summary>从食物看习俗</summary><p>${esc(craft)}</p></details>` : ""}
    ${related ? `<a class="season-map" href="#dish/${esc(related.id)}?year=${esc(year)}">
      ${icon("book", {size:15})}<span>相关美食 · ${esc(related.name)}</span>${icon("chevronRight", {size:15})}</a>` : ""}
    ${event.area ? `<a class="season-map" href="#map?area=${esc(event.area)}" aria-label="查找${esc(event.place)}当地美食">
      ${icon("mapPin", {size:15})}<span>${esc(event.place)}</span>${icon("arrowRight", {size:15})}</a>` : ""}
  </article>`;
}

export function entryTile(row, year, detail = false) {
  if (row.custom) return customTile(row, year, detail);
  return row.dish ? tile(row, year) : traditionTile(row.event);
}


export function period(event) {
  return event.until ? event.when + "至" + event.until.replace(/^农历|^公历/, "") : event.when;
}

function monthKey(number) {
  return String(number).padStart(2, "0");
}

function occurs(group, date) {
  return group.date && group.date <= date && date <= (group.end ?? group.date);
}

function dateToken(token, year) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  const match = token.match(/^(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日$/);
  if (match) return [match[1] || year, monthKey(match[2]), monthKey(match[3])].join("-");
}

export function schedule(entries, { year, month, day, festival, province, kind, q = "" }) {
  const tokens = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map();
  for (const row of entries) {
    const { dish, event } = row;
    if (kind === "food" && !dish) continue;
    if (kind === "local" && dish) continue;
    if (kind === "custom" && !row.custom) continue;
    if (province && (dish?.province ?? event.province) !== province) continue;
    if (festival && event.festival !== festival) continue;
    const index = event.dates.findIndex(d => d.startsWith(year + "-"));
    const date = event.dates[index];
    const end = event.ends?.[index];
    const search = [event.festival, event.project, mealLabel(event), event.place, period(event), event.note, event.story,
      ...(event.communities ?? []), ...(event.foodAliases ?? []), event.category, event.code,
      dish?.name, ...(dish?.ingredients ?? []), ...(dish?.techniques ?? [])].join(" ").toLowerCase();
    if (!tokens.every(token => {
      const key = dateToken(token, year);
      return key ? occurs({date, end}, key) : search.includes(token);
    })) continue;
    const key = event.festival + "|" + period(event);
    if (!groups.has(key)) groups.set(key, { date, end, event, matches: [] });
    groups.get(key).matches.push(row);
  }
  return inMonth([...groups.values()], month, day)
    .sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
}

function inMonth(groups, month, day) {
  if (!month) return groups;
  if (month === "variable") return groups.filter(group => !group.date);
  return groups.filter(group => {
    if (!group.date) return false;
    if (day) return occurs(group, group.date.slice(0, 5) + month + "-" + day);
    return group.date.slice(5, 7) <= month && (group.end ?? group.date).slice(5, 7) >= month;
  });
}

export function topicURL(festival, year) {
  return "#festival?" + new URLSearchParams({ festival, year });
}

function section({ date, end, event, matches }, year) {
  return `<section class="season-group">
    <header>
      ${date ? `<span class="season-date"><time datetime="${date}">${dayLabel(date)}</time>${end ? ` 至 <time datetime="${end}">${dayLabel(end)}</time>` : ""}</span>` : "<strong>依当地节期</strong>"}
      <h2>${esc(event.festival)}</h2>
      ${event.when !== event.festival ? `<span>${esc(period(event))}</span>` : ""}
      <a class="season-to-topic" href="${esc(topicURL(event.festival, year))}">看专题 ${icon("arrowRight", {size: 14})}</a>
    </header>
    <div class="season-grid">${matches.map(match => entryTile(match, year)).join("")}</div>
  </section>`;
}

export function monthDays(groups, year, month) {
  const days = new Date(Date.UTC(+year, +month, 0)).getUTCDate();
  return Array.from({length: days}, (_, i) => {
    const date = year + "-" + month + "-" + monthKey(i + 1);
    const festivals = groups.filter(group => occurs(group, date)).map(group => group.event.festival);
    return { date, festivals: [...new Set(festivals)] };
  });
}

function monthGrid(groups, year, month, current, today, years) {
  const first = (new Date(Date.UTC(+year, +month - 1, 1)).getUTCDay() + 6) % 7;
  const previous = month !== "01" || year !== years[0];
  const next = month !== "12" || year !== years.at(-1);
  const days = monthDays(groups, year, month);
  return `<div class="season-cal-head">
      <button type="button" data-step="-1" aria-label="上个月" ${previous ? "" : "disabled"}>${icon("chevronLeft")}</button>
      <strong>${year} 年 ${Number(month)} 月</strong>
      <button type="button" data-step="1" aria-label="下个月" ${next ? "" : "disabled"}>${icon("chevronRight")}</button>
    </div>
    <div class="season-days">
      ${[..."一二三四五六日"].map(d => `<span>${d}</span>`).join("")}
      ${days.map(({date, festivals}, i) => {
        const label = dayLabel(date) + " " + (festivals.join("、") || "暂无记录");
        return `<button type="button" data-day="${date.slice(-2)}" title="${esc(label)}" aria-label="${esc(label)}"
          ${i ? "" : `style="grid-column:${first + 1}"`} ${date === today ? 'aria-current="date"' : ""}
          ${festivals.length ? `aria-pressed="${current === date.slice(-2)}"` : "disabled"}>${i + 1}</button>`;
      }).join("")}
    </div>
    <div class="season-key"><span>${days.filter(d => d.festivals.length).length} 天有节俗记录</span>
      <button type="button" data-scope="month">查看整月</button></div>`;
}

function monthlyNavigation() {
  return `<aside id="season-calendar" class="season-rail" aria-label="按日期查找">
    <div class="season-cal"></div>
    <div class="season-shortcuts">
      <button type="button" data-scope="all">全年</button>
      <button type="button" data-scope="today">本月</button>
      <button type="button" data-scope="variable">依当地节期</button>
    </div>
    <p class="season-caption">点有标记的日期看节俗。日期按传统节期换算，实际会期请向当地确认。地图指向档案或申报地区。
      <a href="https://www.hko.gov.hk/tc/gts/time/conversion.htm" target="_blank" rel="noopener noreferrer">公历农历对照表 ${icon("arrowUpRight", {size: 13})}</a></p>
  </aside>`;
}

export function festivalEntries(dishes, traditions = [], customs = []) {
  const entries = dishes.flatMap(dish => (dish.festivals ?? []).map(event => ({ dish, event })));
  entries.push(...traditions.map(event => ({ event })));
  for (const custom of customs) {
    for (const event of customEvents(custom)) {
      const related = event.relatedFood && dishes.find(d => d.id === event.relatedFood);
      entries.push({custom, related, event: {
        ...event, category: "饮食习俗", project: custom.name, code: custom.registry?.code,
        area: areaCodes(custom).at(-1), province: custom.province, communities: custom.communities,
        story: custom.archive?.culture || custom.summary,
      }});
    }
  }
  return entries;
}

export function mountFestivals(main, dishes, params, traditions, customs) {
  const entries = festivalEntries(dishes, traditions, customs).filter(row => !row.custom || row.custom.festivals?.length);
  const today = chinaToday();
  const dates = [...new Set(entries.flatMap(({event}) => event.dates))].sort();
  const years = [...new Set(dates.map(d => d.slice(0, 4)))];
  const thisYear = years.includes(today.slice(0, 4)) ? today.slice(0, 4) : years.at(-1);
  const upcoming = dates.find(d => d >= today);
  const next = upcoming && entries.find(({event}) => event.dates.includes(upcoming));
  const unique = values => [...new Set(values)].sort((a, b) => a.localeCompare(b, "zh-CN"));
  const festivals = unique(entries.map(({event}) => event.festival));
  const provinces = unique(entries.map(({dish, event}) => dish?.province ?? event.province));
  const options = values => values.map(value => `<option>${esc(value)}</option>`).join("");
  const kinds = { all: "全部", local: "地方非遗", food: "美食档案", custom: "饮食习俗" };
  main.innerHTML = `<section class="wrap season-page">
    <header class="season-mast">
      <a class="season-back" href="#atlas">${icon("chevronLeft", {size: 14})} 美食图谱</a>
      <a class="season-topics-link" href="#topics">节日专题 ${icon("arrowUpRight", {size: 14})}</a>
      <h1>节令食历</h1>
      <p>${provinces.length} 个省级地区 · ${festivals.length} 个节日与节俗</p>
      ${next ? `<a class="season-next" href="${esc(topicURL(next.event.festival, upcoming.slice(0, 4)))}">
        <span>${upcoming === today ? "今日" : "下个节令"}</span>
        <strong>${esc(next.event.festival)}</strong>
        <time datetime="${upcoming}">${dayLabel(upcoming, upcoming.slice(0, 4) !== today.slice(0, 4))}</time>
        ${icon("arrowRight", {size: 15})}
      </a>` : ""}
    </header>
    <div class="season-tools">
      <div class="season-tabs" role="group" aria-label="记录类型">
        ${Object.entries(kinds).map(([value, name]) =>
          `<button type="button" data-kind="${value}">${name}</button>`).join("")}
      </div>
      <button class="season-toggle" type="button" aria-expanded="false" aria-controls="season-calendar">
        ${icon("calendar", {size: 16})} 月历</button>
    </div>
    <form class="season-filters" aria-label="筛选节令">
      <label>公历年份<select name="year">${options(years)}</select></label>
      <label>公历月份<select name="month"><option value="">全年</option>
        ${Array.from({length: 12}, (_, i) => `<option value="${monthKey(i + 1)}">${i + 1} 月</option>`).join("")}
        <option value="variable">依当地节期</option></select></label>
      <label>节日与节俗<select name="festival"><option value="">全部节日</option>${options(festivals)}</select></label>
      <label>省级地区<select name="province"><option value="">全部地区</option>${options(provinces)}</select></label>
      <label>搜索<input name="q" type="search" maxlength="80" placeholder="如火把节、台江、6月19日"></label>
    </form>
    <div class="season-body">
      ${monthlyNavigation()}
      <div class="season-content">
        <div class="season-summary"><span role="status"></span><button type="button" class="text-link">重置筛选</button></div>
        <div class="season-results"></div>
      </div>
    </div>
  </section>`;
  const form = main.querySelector(".season-filters");
  const fields = [...form.elements];
  const { year, month } = form.elements;
  const summary = main.querySelector(".season-summary");
  const results = main.querySelector(".season-results");
  const tabs = main.querySelector(".season-tabs");
  const toggle = main.querySelector(".season-toggle");
  const rail = main.querySelector(".season-rail");
  const calendar = rail.querySelector(".season-cal");
  let day, kind, groups, displayed;

  function showBatch() {
    const next = groups.slice(displayed, displayed + 16);
    displayed += next.length;
    results.insertAdjacentHTML("beforeend", next.map(group => section(group, year.value)).join(""));
    if (displayed < groups.length) results.insertAdjacentHTML("beforeend",
      `<button type="button" class="button more-items" data-season-more>继续查看 · 还有 ${groups.length - displayed} 组节俗</button>`);
  }

  function openCalendar(open) {
    rail.classList.toggle("is-open", open);
    toggle.setAttribute("aria-expanded", String(open));
  }

  function apply(update = true) {
    const values = Object.fromEntries(new FormData(form));
    main.querySelector(".season-topics-link").href = "#topics?year=" + values.year;
    const all = schedule(entries, { ...values, month: "", kind });
    const numeric = /^\d{2}$/.test(values.month);
    const displayMonth = numeric ? values.month : today.slice(5, 7);
    groups = inMonth(all, values.month, day);
    displayed = 0;
    const count = groups.reduce((n, group) => n + group.matches.length, 0);
    const scope = day ? dayLabel(values.year + "-" + values.month + "-" + day, true) :
      values.year + "年" + (numeric ? Number(values.month) + "月" : "");
    for (const button of tabs.children) button.setAttribute("aria-pressed", String(button.dataset.kind === kind));
    calendar.innerHTML = monthGrid(all, values.year, displayMonth, day, today, years);
    summary.querySelector("[role=status]").textContent =
      `${scope} · ${new Set(groups.map(group => group.event.festival)).size} 个节俗 · ${count} 条记录`;
    results.innerHTML = groups.length ? "" :
      `<div class="season-empty"><p>${all.length ? "这个时段没有匹配的记录。" : "没有找到符合条件的记录。"}</p>
        <button type="button" class="text-link">${all.length ? "查看全年匹配记录" : "清除全部筛选"}</button></div>`;
    if (groups.length) showBatch();
    if (update) {
      const query = new URLSearchParams();
      for (const field of fields) if (field.value) query.set(field.name, field.value);
      if (kind !== "all") query.set("kind", kind);
      if (day) query.set("day", day);
      history.replaceState(history.state, "", "#festivals?" + query);
    }
  }
  function reset(initial = false) {
    for (const field of fields) {
      field.value = initial ? params.get(field.name) ?? "" : "";
      if (field.name === "year" && !field.value) field.value = thisYear || "";
      if (field.selectedIndex === -1) field.selectedIndex = 0;
    }
    kind = initial && Object.hasOwn(kinds, params.get("kind")) ? params.get("kind") : "all";
    day = initial && /^\d{2}$/.test(month.value) && /^\d{2}$/.test(params.get("day")) &&
      monthDays([], year.value, month.value).some(d => d.date.endsWith("-" + params.get("day"))) ? params.get("day") : "";
    apply(!initial);
  }
  form.addEventListener("submit", event => event.preventDefault());
  form.addEventListener("input", event => {
    if ([month, year].includes(event.target)) day = "";
    apply();
  });
  tabs.addEventListener("click", event => {
    const button = event.target.closest("[data-kind]");
    if (!button) return;
    kind = button.dataset.kind;
    apply();
  });
  toggle.addEventListener("click", () => openCalendar(!rail.classList.contains("is-open")));
  rail.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    const choice = button.dataset;
    const current = /^\d{2}$/.test(month.value) ? month.value : today.slice(5, 7);
    day = choice.day && day !== choice.day ? choice.day : "";
    if (choice.step) {
      const date = new Date(Date.UTC(+year.value, +current - 1 + Number(choice.step), 1));
      year.value = String(date.getUTCFullYear());
      month.value = monthKey(date.getUTCMonth() + 1);
    } else if (choice.scope === "today") {
      year.value = thisYear;
      month.value = today.slice(5, 7);
    } else if (choice.scope === "all") month.value = "";
    else if (choice.scope === "variable") month.value = "variable";
    else month.value = current;
    apply();
    if (choice.step) {
      calendar.querySelector(`[data-step="${choice.step}"]`)?.focus({ preventScroll: true });
    } else if (toggle.offsetWidth) {
      openCalendar(false);
      toggle.focus({preventScroll: true});
      summary.scrollIntoView({block: "center"});
    } else if (choice.day) {
      calendar.querySelector(`[data-day="${choice.day}"]`)?.focus({preventScroll: true});
    }
  });
  summary.querySelector("button").addEventListener("click", () => reset());
  results.addEventListener("click", event => {
    const more = event.target.closest("[data-season-more]");
    if (more) {
      const start = displayed;
      more.remove();
      showBatch();
      results.children[start]?.querySelector(".season-to-topic")?.focus({preventScroll:true});
      return;
    }
    if (!event.target.closest(".season-empty button")) return;
    if (month.value && schedule(entries, { ...Object.fromEntries(new FormData(form)), month: "", kind }).length) {
      month.value = day = "";
      apply();
    } else reset();
  });
  reset(true);
}
