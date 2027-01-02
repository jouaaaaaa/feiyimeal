import { createStreamingParser } from "./assets/guide-parser.js";
import { catalogLevel } from "./common.js";
import { dishIllustration, dishImageCaption } from "./dish-images.js";
import { customLink, dayLabel, festivalEntries, period, mealLabel } from "./festivals.js";
import { icon } from "./icons.js";
import { prepareGeographicMap } from "./geographic-map.js";

// The server sends one complete OpenUI statement per view, separately from prose.
// No expression evaluation, HTML, model-defined actions or network requests.
const ref = { type: "integer" };
const component = properties => ({ type: "object", properties, required: Object.keys(properties) });
const schema = { $defs: {
  Col: component({ children: { type: "array" } }),
  Carousel: component({ item: ref }), Steps: component({ item: ref }),
  Checklist: component({ item: ref }), Compare: component({ left: ref, right: ref }),
  Itinerary: component({}), Map: component({}), Chart: component({}), Festivals: component({}),
} };

export function parseLayout(source) {
  const item = /(?:(?:Carousel|Steps|Checklist)\(\d{1,2}\)|Compare\(\d{1,2},\d{1,2}\)|(?:Itinerary|Map|Chart|Festivals)\(\))/.source;
  if (typeof source !== "string" || source.length > 160 ||
      !new RegExp(`^root = Col\\(\\[${item}(?:,${item})?\\]\\)$`).test(source)) return [];
  const tree = createStreamingParser(schema, "Col").set(source, true);
  if (tree.meta.errors?.length || tree.root?.typeName !== "Col") return [];
  return tree.root.props.children;
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = "xg-" + cls;
  if (text != null) n.textContent = text;
  return n;
}

function control(label, symbol, action) {
  const b = el("button", "control");
  b.type = "button";
  b.setAttribute("aria-label", label);
  if (symbol) b.innerHTML = icon(symbol, { size: 16 });
  else b.textContent = label;
  b.addEventListener("click", action);
  return b;
}

function link(item, route, label, slug = item.id) {
  const a = el("a", "link", label);
  a.href = "#" + route + "/" + encodeURIComponent(slug);
  return a;
}

function art(item) {
  const pic = link(item, "dish", "");
  pic.className = "xg-art";
  pic.setAttribute("aria-label", "查看" + item.name + (item.category === "饮食习俗" ? "专题" : "档案"));
  pic.title = dishImageCaption(item);
  pic.innerHTML = dishIllustration(item);
  return pic;
}

function panel(title, symbol) {
  const box = el("section", "panel");
  const header = el("div", "head");
  header.innerHTML = icon(symbol, { size: 17 });
  header.append(el("strong", "", title));
  box.append(header);
  return { box, header };
}

function locationLabel(item) {
  return item.province === item.city?.replace(/[省市]$/, "") || item.province === item.city
    ? item.province : [item.province, item.city].filter(Boolean).join(" · ");
}

function summary(item, recipes) {
  const row = el("div", "dish");
  const body = el("div", "description");
  body.append(el("small", "", [locationLabel(item), catalogLevel(item)].filter(Boolean).join(" · ")),
    link(item, "dish", item.name));
  const links = el("div", "links");
  if (item.category === "饮食习俗") links.append(link(item, "dish", "看节日专题"));
  else links.append(link(item, "dish", "看档案"), link(item, "map", "看地图"));
  const recipe = recipes.get(item.id)?.[0];
  if (recipe) links.append(link(item, "cook", "去下厨", recipe[0]));
  body.append(links);
  row.append(art(item), body);
  return row;
}

function pager(header, count, start, label, draw, wrap = false) {
  const page = el("small", "page");
  page.setAttribute("aria-live", "polite");
  const prev = control("上一" + label, "chevronLeft", () => show(start - 1));
  const next = control("下一" + label, "chevronRight", () => show(start + 1));
  function show(index) {
    start = (index + count) % count;
    page.textContent = (start + 1) + " / " + count;
    prev.disabled = !wrap && start === 0;
    next.disabled = !wrap && start === count - 1;
    draw(start);
  }
  if (count > 1) header.append(page, prev, next);
  show(start);
}

function ask(label, question, suggest) {
  const button = el("button", "ask", label);
  button.type = "button";
  button.addEventListener("click", () => suggest(question));
  return button;
}

function carousel(items, start, recipes, suggest) {
  const { box, header } = panel("风味图鉴", "book");
  const body = el("div");
  box.append(body);
  pager(header, items.length, start, "道", i => {
    const item = items[i];
    body.replaceChildren(summary(item, recipes));
    const traits = [...item.ingredients, ...item.techniques].slice(0, 5);
    if (traits.length) body.append(el("div", "traits", traits.join("  ·  ")));
    if (suggest && item.category !== "饮食习俗") {
      const actions = el("div", "links");
      actions.append(ask("问做法", item.name + "怎么做？", suggest),
        ask("问用料", item.name + "要准备哪些食材？", suggest));
      body.append(actions);
    }
  }, true);
  return box;
}

function steps(item, recipes) {
  const lines = item.archive?.steps?.length ? item.archive.steps :
    recipes.get(item.id)?.[0]?.[1].workshop?.map(step => step.name);
  if (!lines?.length) return null;
  const { box, header } = panel("制作步骤", "book");
  const progress = el("progress", "progress");
  progress.max = lines.length;
  progress.setAttribute("aria-label", "当前步骤");
  const detail = el("div", "step");
  detail.setAttribute("aria-live", "polite");
  box.append(summary(item, recipes), progress, detail);
  pager(header, lines.length, 0, "步", i => {
    progress.value = i + 1;
    detail.replaceChildren(el("strong", "", "第 " + (i + 1) + " 步"), document.createTextNode(lines[i]));
  });
  return box;
}

function checklist(item) {
  const ingredients = [...new Set(item.ingredients)];
  if (!ingredients.length) return null;
  const { box, header } = panel("备料清单", "check");
  const count = el("small", "page");
  count.setAttribute("aria-live", "polite");
  const list = el("div", "checks");
  function update() {
    count.textContent = "已备 " + list.querySelectorAll(":checked").length + " / " + ingredients.length;
  }
  header.append(count);
  for (const name of ingredients) {
    const label = el("label");
    const input = el("input");
    input.type = "checkbox";
    input.addEventListener("change", update);
    label.append(input, el("span", "", name));
    list.append(label);
  }
  box.append(link(item, "dish", item.name), list);
  update();
  return box;
}

function picker(items, selected, label, update) {
  const select = el("select", "picker");
  select.setAttribute("aria-label", label);
  items.forEach(item => select.add(new Option(item.name, item.id, false, item === selected)));
  select.addEventListener("change", () => update(items[select.selectedIndex]));
  return select;
}

function compare(items, left, right) {
  if (!left || !right || left === right) return null;
  const { box } = panel("风味对比", "compare");
  const grid = el("div", "compare");
  box.append(grid);
  const pair = [left, right];
  const selectors = pair.map((item, index) => {
    const choose = picker(items, item, index ? "右侧美食" : "左侧美食", replacement => {
      if (replacement === pair[1 - index]) pair[1 - index] = pair[index];
      pair[index] = replacement;
      draw();
    });
    grid.append(choose);
    return choose;
  });
  const facts = el("div", "facts");
  grid.append(facts);
  function draw() {
    selectors.forEach((choose, i) => { choose.value = pair[i].id; });
    facts.replaceChildren(...pair.map(art));
    for (const [label, value] of [
      ["地域", locationLabel],
      ["用料", item => item.ingredients.join("、")],
      ["技法", item => item.techniques.join("、")],
    ]) {
      facts.append(el("small", "", label), ...pair.map(item => el("div", "", value(item) || "档案未列明")));
    }
    facts.append(...pair.map(item => link(item, "dish", item.name + "档案")));
  }
  draw();
  return box;
}

// One chart per expanded map. Closing the disclosure or clearing a turn
// disconnects the element and releases ECharts and its observers.
class GuideMap extends HTMLElement {
  disconnectedCallback() {
    this.map?.destroy();
    this.map = null;
  }

  async connectedCallback() {
    const places = this.places;
    const canvas = el("div", "canvas");
    const actions = el("div", "map-controls");
    const picked = el("div", "map-links");
    const choice = el("select", "picker");
    choice.setAttribute("aria-label", "切换档案地点");
    places.forEach(({ name }, i) => choice.add(new Option(name, i)));
    const select = place => {
      choice.selectedIndex = places.indexOf(place);
      picked.replaceChildren(...place.dishes.map(dish => link(dish, "dish", dish.name)));
    };
    choice.addEventListener("change", () => {
      const place = places[choice.selectedIndex];
      select(place);
      this.map?.focusPlace(place.position, 12);
    });
    select(places[0]);
    const hint = el("small", "", "正在加载行政区地图…");
    actions.append(choice, control("缩小地图", "minus", () => this.map?.changeZoom(-1)),
      control("放大地图", "plus", () => this.map?.changeZoom(1)));
    this.replaceChildren(actions, canvas, hint, picked);
    try {
      const mount = await prepareGeographicMap();
      if (!canvas.isConnected) return;
      const bounds = [0, 1].map(axis => {
        const values = places.map(place => place.position[axis]);
        const min = Math.min(...values), max = Math.max(...values);
        return { mid: (min + max) / 2, span: max - min };
      });
      const center = bounds.map(b => b.mid);
      const zoom = Math.max(1, Math.min(12, 32 / Math.max(1, ...bounds.map(b => b.span))));
      this.map = mount(canvas, () => {}, { places, center, zoom, markerSize: 12, select });
      hint.textContent = "档案归属地 · 行政区边界由阿里云 DataV.GeoAtlas 提供";
    } catch {
      canvas.hidden = true;
      actions.querySelectorAll("button").forEach(button => { button.hidden = true; });
      hint.textContent = "地图暂时无法加载，可切换地点查看档案。";
    }
  }
}
customElements.define("xw-guide-map", GuideMap);

function mapPanel(items, expanded) {
  const places = new Map();
  for (const item of items) {
    const position = item.position;
    if (!Array.isArray(position) || position.length !== 2 || !position.every(Number.isFinite)) continue;
    const key = position.join(",");
    if (!places.has(key)) places.set(key, { position, name: locationLabel(item), dishes: [] });
    places.get(key).dishes.push(item);
  }
  if (!places.size) return null;
  const details = el("details", "map");
  details.append(el("summary", "", "档案地图 · " + places.size + " 个地点"));
  details.addEventListener("toggle", () => {
    if (!details.open) return details.querySelector("xw-guide-map")?.remove();
    const map = el("xw-guide-map");
    map.places = [...places.values()];
    details.append(map);
  });
  details.open = expanded;
  return details;
}

function itinerary(days, get) {
  if (!Array.isArray(days)) return null;
  const { box, header } = panel("每日寻味路线", "mapPin");
  const groups = [];
  const stops = () => groups.flat();
  const status = el("small", "page");
  status.setAttribute("aria-live", "polite");
  header.append(status);
  function update() {
    status.textContent = "已尝 " + stops().filter(s => s.tick.checked).length + " / " + stops().length;
  }
  for (const day of days.slice(0, 7)) {
    const choices = [...new Set([...day.refs, ...day.options].map(get).filter(Boolean))];
    if (!choices.length) continue;
    const section = el("div", "day");
    const title = el("strong", "", "第 " + day.day + " 天 · " + day.area);
    section.append(title);
    const order = [];
    groups.push(order);
    for (const item of choices) {
      const row = el("div", "stop");
      const tick = el("input");
      tick.type = "checkbox";
      tick.setAttribute("aria-label", "尝过" + item.name);
      tick.addEventListener("change", update);
      const name = link(item, "dish", item.name);
      const optional = day.options.some(n => get(n) === item);
      if (optional) name.prepend(el("small", "", "备选 · "));
      row.append(tick, art(item), name, link(item, "map", "地图"));
      section.append(row);
      const stop = { item, tick, day: day.day, optional, row };
      order.push(stop);
    }
    if (order.length > 1) {
      const swap = control("调整第" + day.day + "天顺序", "", () => {
        order.push(order.shift());
        section.append(...order.map(s => s.row));
      });
      swap.textContent = "换顺序";
      title.append(swap);
    }
    box.append(section);
  }
  if (!groups.length) return null;
  const map = mapPanel(stops().map(s => s.item), false);
  if (map) header.after(map);
  update();
  if (navigator.clipboard?.writeText) {
    const copy = control("复制剩余路线", "", async () => {
      const text = stops().filter(s => !s.tick.checked)
        .map(({ day, item, optional }) =>
          "第" + day + "天 · " + item.city + " · " + (optional ? "备选 " : "") + item.name).join("\n");
      try {
        if (text) await navigator.clipboard.writeText(text);
        copy.textContent = text ? "已复制" : "已全部尝过";
      } catch { copy.textContent = "暂时无法复制"; }
      setTimeout(() => { copy.textContent = "复制剩余路线"; }, 1800);
    });
    box.append(copy);
  }
  return box;
}

function chart(catalog, province) {
  const { box, header } = panel("档案分布", "book");
  const dishes = [...catalog.byId.values()];
  const places = [...new Set(dishes.map(item => item.province))].sort((a, b) => a.localeCompare(b, "zh-CN"));
  const area = el("select", "picker");
  area.setAttribute("aria-label", "统计地区");
  area.add(new Option("全国", ""));
  for (const place of places) area.add(new Option(place, place, false, place === province));
  const by = el("select", "picker");
  by.setAttribute("aria-label", "统计维度");
  by.add(new Option("按级别", "level"));
  by.add(new Option("按类别", "category"));
  const filters = el("div", "compare");
  filters.append(area, by);
  const total = el("small", "page");
  total.setAttribute("aria-live", "polite");
  header.append(total);
  const rows = el("div", "bars");
  box.append(filters, rows);
  function draw() {
    const counts = new Map();
    const matches = dishes.filter(item => !area.value || item.province === area.value);
    for (const item of matches) {
      const label = by.value === "level" ? catalogLevel(item) : item[by.value];
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    total.textContent = matches.length + " 条 · 当前收录";
    rows.replaceChildren();
    const ranked = [...counts].sort((a, b) => b[1] - a[1]);
    for (const [label, count] of ranked) {
      const row = el("a", "bar");
      const params = new URLSearchParams({ [by.value]: label });
      if (area.value) params.set("province", area.value);
      row.href = "#atlas?" + params;
      const bar = el("span");
      bar.style.setProperty("--share", (100 * count / ranked[0][1]) + "%");
      const percent = 100 * count / matches.length;
      row.append(el("span", "", label), bar, el("strong", "", count),
        el("small", "", percent < 0.1 ? "<0.1%" : percent.toFixed(1) + "%"));
      rows.append(row);
    }
  }
  area.addEventListener("change", draw);
  by.addEventListener("change", draw);
  draw();
  return box;
}

// Only the server's calendar lookup can create these references. Rejoin each one
// to today's public catalog so a stored turn cannot invent a project or a URL.
function festivalPanel(data, catalog, suggest) {
  if (!Array.isArray(data.festivals)) return null;
  const entries = festivalEntries([...catalog.byId.values()], catalog.traditions,
    [...(catalog.customsById?.values() ?? [])]);
  const rows = data.festivals.slice(0, 6).flatMap(ref => {
    const row = entries.find(({event, custom, dish}) =>
      ref?.kind === (custom ? "custom" : dish ? "food" : "tradition") &&
      ref.id === (custom?.id ?? dish?.id ?? event.id) && ref.festival === event.festival &&
      ref.province === (dish?.province ?? event.province) && ref.when === event.when);
    return row ? [{...row, year:ref.year}] : [];
  });
  if (!rows.length) return null;
  const { box, header } = panel("节日与食俗", "calendar");
  const body = el("div", "observance");
  box.append(body);
  pager(header, rows.length, 0, "条", index => {
    const {event, dish, custom, related, year} = rows[index];
    const province = dish?.province ?? event.province;
    const head = el("div", "dish");
    const picture = el("span", "art");
    if (dish || custom) picture.innerHTML = dishIllustration(dish ?? custom);
    else {
      const motif = el("span", "motif");
      motif.classList.add("season-motif");
      motif.style.backgroundPosition = `${event.motif % 4 * 100 / 3}% ${Math.floor(event.motif / 4) * 100 / 3}%`;
      picture.append(motif);
    }
    const description = el("div", "description");
    description.append(el("small", "", event.communities?.join(" · ") || (custom ? "饮食习俗" : "地方节俗")),
      el("strong", "", event.festival), el("span", "place", event.place));
    head.append(picture, description);
    const time = el("div", "date-row");
    const date = el("strong");
    const picker = el("select", "picker");
    picker.setAttribute("aria-label", "切换节期年份");
    for (const day of event.dates) picker.add(new Option(day.slice(0,4) + " 年", day.slice(0,4)));
    picker.value = year;
    if (event.dates.length) time.append(picker);
    date.setAttribute("aria-live", "polite");
    time.append(date);
    const actions = el("div", "links");
    const topic = el("a", "link", "看专题");
    actions.append(topic);
    const seasonal = !custom || custom.festivals?.length;
    const calendar = el("a", "link", "看食历");
    if (seasonal) actions.append(calendar);
    function update() {
      const value = picker.value || year;
      const i = event.dates.findIndex(d => d.startsWith(value + "-"));
      const end = event.ends?.[i];
      date.textContent = i < 0 ? period(event) :
        dayLabel(event.dates[i]) + (end ? " 至 " + dayLabel(end) : "") + " · " + period(event);
      const query = new URLSearchParams({festival:event.festival, province});
      if (value) query.set("year", value);
      topic.href = custom ? customLink(custom, value, event) : "#festival?" + query;
      calendar.href = "#festivals?" + query;
    }
    picker.onchange = update;
    update();
    const area = event.area ?? dish?.place?.code;
    if (area) {
      const map = el("a", "link", "当地美食地图");
      map.href = "#map?" + new URLSearchParams({area});
      actions.append(map);
    }
    body.replaceChildren(head, time);
    if (event.food) body.append(el("div", "meal", mealLabel(event)));
    if (event.note) body.append(el("div", "place", event.note));
    if (related || dish) actions.append(link(related ?? dish, "dish", (related ?? dish).name));
    body.append(actions);
    if (suggest) {
      const where = (custom ?? dish)?.city || event.place.split(" · ")[1] || province;
      actions.append(ask("问当地美食", `${province}${where === province ? "" : where}有哪些值得尝的非遗美食？`, suggest));
    }
  });
  return box;
}


export function renderGuideView(data, catalog, close, suggest) {
  if (!catalog || !Array.isArray(data.sources)) return null;
  const get = n => {
    const id = data.sources[n - 1]?.id;
    return catalog.byId.get(id) ?? catalog.customsById?.get(id);
  };
  const items = [...new Set(data.sources.map((_, i) => get(i + 1)).filter(Boolean))];
  const calendar = data.layout === "root = Col([Festivals()])";
  if (!items.length && !calendar && data.layout !== "root = Col([Chart()])") return null;
  const view = el("div", "view");
  view.addEventListener("click", event => {
    if (event.target.closest("a")) close();
  });
  const fallback = "root = Col([Carousel(1)])";
  const parts = parseLayout(data.layout || fallback);
  for (const { typeName, props } of parts) {
    const item = get(props.item);
    let block;
    if (typeName === "Festivals" && calendar) block = festivalPanel(data, catalog, suggest);
    if (typeName === "Map") block = mapPanel(items, true);
    if (typeName === "Chart") block = chart(catalog, data.chartArea);
    if (typeName === "Itinerary") block = itinerary(data.days, get);
    if (typeName === "Compare") block = compare(items, get(props.left), get(props.right));
    if (typeName === "Steps" && item) block = steps(item, catalog.byDish);
    if (typeName === "Checklist" && item) block = checklist(item);
    if (typeName === "Carousel" && item) block = carousel(items, items.indexOf(item), catalog.byDish, suggest);
    if (block) view.append(block);
  }
  if (!view.childElementCount && items.length) view.append(carousel(items, 0, catalog.byDish, suggest));
  return view;
}
