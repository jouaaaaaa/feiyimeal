import { api, esc } from "./common.js";
import { icon } from "./icons.js";

const periods = [7, 30, 90];
const sections = { home: "展示首页", map: "美食地图", atlas: "美食图谱与档案", kitchen: "烹饪工坊", cards: "卡牌玩法",
  guess: "猜菜挑战", fun: "趣味非遗首页", assistant: "小龙女对话", account: "个人主页", other: "其他页面", admin: "管理员后台" };
const events = { dish_open: "打开美食档案", cooking_start: "开始做菜", shop_start: "开店营业",
  guess_answer: "猜菜作答", cards_draw: "抽卡操作", assistant_open: "打开小龙女对话" };
const num = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
const validDate = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const numeric = (row, keys) => row != null && keys.every(k => Number.isFinite(row[k]) && row[k] >= 0);

// Distinguish an empty (but valid) observation period from a missing/bad response.
export function validReport(r, days) {
  return periods.includes(days) && r?.days === days &&
    numeric(r.summary, ["registered", "newUsers", "activeUsers", "totalSeconds", "averageSeconds"]) &&
    (r.firstDay === null || validDate(r.firstDay)) &&
    (r.lastCollectedDay == null || validDate(r.lastCollectedDay)) &&
    (r.audience == null || numeric(r.audience, ["users", "admins", "guests"])) &&
    Array.isArray(r.trend) && r.trend.length === days &&
    r.trend.every((v, i) => validDate(v?.day) && (!i || v.day > r.trend[i-1].day) &&
      numeric(v, ["newUsers", "activeUsers", "seconds"])) &&
    Array.isArray(r.sections) && r.sections.every(v => typeof v?.id === "string" && numeric(v, ["views", "seconds"])) &&
    Array.isArray(r.events) && r.events.every(v => typeof v?.id === "string" && numeric(v, ["count"]));
}
const smallDate = s => s.slice(5).replace("-", "/");
const observed = (day, firstDay) => Boolean(firstDay && day >= firstDay);
const duration = s => s < 60 ? [num.format(s), "秒"] :
  s < 3600 ? [num.format(s / 60), "分钟"] : [num.format(s / 3600), "小时"];
const timeText = s => duration(s).join(" ");
const specialGlyph = (paths) => `<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
const clock = specialGlyph('<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.4 2.1"/>');
const pulse = specialGlyph('<path d="M2.5 12h4l3.3-7.5 4.3 15 3-7.5h4.4"/>');

function metric(color, glyph, label, value, unit, note) {
  return `<div class="ops-metric ops-${color}"><dt><span class="ops-icon-tile">${glyph}</span>${label}</dt>
    <dd><strong>${value}</strong> <span>${unit}</span></dd><dd class="ops-metric-note">${note}</dd></div>`;
}

export function collectionNote(data) {
  if (!Object.hasOwn(data, "lastCollectedDay")) return null;
  if (!data.lastCollectedDay) return {
    heading: "尚未收到访客的使用数据",
    text: "埋点已启用。游客、普通账号和管理员都计入；开启 GPC 或「请勿跟踪」的浏览器不计入。",
  };
  if (!data.summary.activeUsers) return {
    heading: "所选周期内没有使用数据",
    text: `最近收到数据的日期：${data.lastCollectedDay}（北京时间）。试着扩大时间范围。`,
  };
  if (!data.summary.totalSeconds) return {
    heading: "已收到浏览或操作，还没有计时记录",
    text: "页面打开即开始计时，无需点击或滚动；约 15 秒收到第一笔时长。",
  };
  return {heading: "已收到使用数据", text:`最近收到：${data.lastCollectedDay}（北京时间）。`};
}

function collectionPanel(data) {
  const note = collectionNote(data);
  if (!note) return "";
  return `<div class="ops-collection" role="status">
    <strong>${esc(note.heading)}</strong><p>${esc(note.text)}</p>
    ${data.summary.totalSeconds ? "" : "<p>自测：在另一个浏览器以游客身份打开一份档案 → 保持页面打开约 20 秒（不用操作） → 返回这里刷新。</p>"}
  </div>`;
}

function cards(data) {
  const { registered, activeUsers, newUsers, totalSeconds, averageSeconds } = data.summary;
  return `<dl class="ops-metrics" aria-label="用户与使用情况">
    ${metric("jade", icon("user", {size:20}), "累计注册用户", num.format(registered), "人", `本期新增 <b>${num.format(newUsers)}</b> 人`)}
    ${metric("blue", pulse, "活跃访客", num.format(activeUsers), "位", data.audience
      ? `游客 ${num.format(data.audience.guests)} · 普通账号 ${num.format(data.audience.users)} · 管理员 ${num.format(data.audience.admins)}`
      : "所选周期内去重")}
    ${metric("amber", clock, "总使用时长", ...duration(totalSeconds), "页面打开即计时")}
    ${metric("violet", icon("compass", {size:20}), "人均使用时长", ...duration(averageSeconds), "按本期活跃访客计算")}
    </dl>`;
}

function axis(max) {
  if (max <= 4) return { step: 1, ticks: Math.max(1, Math.ceil(max)) };
  const rough = max / 4, power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map(x => x * power).find(n => n >= rough && Number.isInteger(n));
  return { step, ticks: Math.ceil(max / step) };
}

// The viewBox only contains lines: HTML axis labels retain the user's text size
// on narrow screens. Break the behaviour series before the first collection day.
function plot(data, mode) {
  const {trend, firstDay} = data, last = trend.length - 1;
  const inRange = trend.filter(row => observed(row.day, firstDay));
  const time = mode === "time";
  const seconds = Math.max(0, ...inRange.map(row => row.seconds));
  const divisor = seconds >= 10800 ? 3600 : seconds >= 120 ? 60 : 1;
  const unit = time ? ({1:"秒", 60:"分钟", 3600:"小时"})[divisor] : "人";
  const lines = time ? [["seconds", "使用时长", "primary"]] :
    [["activeUsers", "活跃用户", "primary"], ["newUsers", "新增用户", "secondary"]];
  const points = lines.map(([key, , color]) => ({ color, values: trend.flatMap((row, i) =>
    key === "newUsers" || observed(row.day, firstDay) ? [{i, v: row[key] / (time ? divisor : 1)}] : []) }));
  const {step, ticks} = axis(Math.max(0, ...points.flatMap(s => s.values.map(p => p.v))));
  const x = i => Number((i * 1000 / last).toFixed(2));
  const y = v => Number((99.4 - v / (step * ticks) * 98.8).toFixed(2));
  // On shared zero values the dashed registration line stays distinguishable.
  const line = ({color, values}) => {
    if (!values.length) return "";
    const coords = values.map(p => x(p.i) + "," + y(p.v)).join(" ");
    const fill = color === "primary" && values.length > 1 ? `<polygon class="ops-area" points="${x(values[0].i)},100 ${coords} ${x(values.at(-1).i)},100"/>` : "";
    return fill + `<polyline class="ops-series ops-series-${color}" points="${coords}" vector-effect="non-scaling-stroke"/>`;
  };
  const ticksY = Array.from({length:ticks+1}, (_,i) => `<span>${num.format((ticks-i)*step)}</span>`).join("");
  const ticksX = Array.from(new Set([0, Math.round(last/3), Math.round(last*2/3), last])).map(i =>
    `<span style="left:${i/last*100}%">${smallDate(trend[i].day)}</span>`).join("");
  const dots = points.map(({color, values}) => values.length === 1 ?
    `<i aria-hidden="true" class="ops-single ops-series-${color}" style="left:${x(values[0].i)/10}%;top:${y(values[0].v)}%"></i>` : "").join("");
  return `<div class="ops-plot-top"><span>${time ? "页面停留时长" : "用户数"}（${unit}）</span><div class="ops-legend">
    ${lines.map(([, label, color]) => `<span><i class="ops-key-${color}"></i>${label}</span>`).join("")}</div></div>
    ${time && !inRange.length ? '<p class="ops-empty">这个周期还没有采集使用时长。</p>' : `<div class="ops-plot-grid">
    <div class="ops-y" aria-hidden="true">${ticksY}</div>
    <div><div class="ops-stage" data-plot-area role="img" aria-label="${time ? "每日前台使用时长" : "每日新增与活跃用户"}折线图，具体数值见逐日数据表">
      <div class="ops-guides" aria-hidden="true">${Array(ticks+1).fill("<i></i>").join("")}</div>
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">${points.map(line).join("")}</svg>${dots}
      <i data-plot-cursor hidden></i>
    </div><div class="ops-x" aria-hidden="true">${ticksX}</div></div></div>`}
    <p class="ops-readout" data-plot-readout></p>`;
}

function table(data) {
  return `<details class="ops-table-details"><summary>查看逐日数据</summary><div class="admin-table-wrap">
    <table class="ops-table"><caption>每日注册与使用（北京时间）</caption>
    <thead><tr><th scope="col">日期</th><th scope="col">新增用户（人）</th><th scope="col">活跃用户（人）</th><th scope="col">使用时长（秒）</th></tr></thead>
    <tbody>${data.trend.map(r => {
      const live = observed(r.day, data.firstDay);
      return `<tr><th scope="row">${r.day}</th><td>${num.format(r.newUsers)}</td><td>${live ? num.format(r.activeUsers) : "未采集"}</td>
        <td>${live ? num.format(r.seconds) : "未采集"}</td></tr>`;
    }).join("")}</tbody></table></div></details>`;
}

function rankings(data) {
  const ranked = data.sections.filter(r => r.views || r.seconds).sort((a,b) => b.views-a.views || b.seconds-a.seconds);
  const most = Math.max(1, ...ranked.map(r => r.views));
  const actions = data.events.filter(r => Object.hasOwn(events, r.id) && r.count > 0).sort((a,b) => b.count-a.count);
  const system = id => num.format(data.events.find(r => r.id === id)?.count ?? 0);
  return `<div class="ops-lower"><section class="ops-box"><header class="ops-box-head">
      <div><p class="ops-eyebrow">功能分析</p><h2>页面使用分布</h2></div>${icon("compass", {size:22})}</header>
    ${ranked.length ? `<table class="ops-rank"><thead><tr><th scope="col">页面</th><th scope="col">访问次数</th><th scope="col">使用时长</th></tr></thead>
      <tbody>${ranked.map(r => `<tr><th scope="row">${Object.hasOwn(sections, r.id) ? sections[r.id] : "其他页面"}
        <span aria-hidden="true" class="ops-bar"><i style="width:${100*r.views/most}%"></i></span></th>
        <td>${num.format(r.views)}</td><td>${timeText(r.seconds)}</td></tr>`).join("")}</tbody></table>` :
      '<p class="ops-empty">本期暂无页面访问记录。</p>'}
    </section><section class="ops-box"><header class="ops-box-head"><div><p class="ops-eyebrow">行为分析</p><h2>关键操作排行</h2></div>
      ${icon("list", {size:22})}</header>
    ${actions.length ? `<ol class="ops-actions-list">${actions.map((r, i) =>
      `<li><span class="ops-order" aria-hidden="true">${String(i+1).padStart(2,"0")}</span>
        <span>${events[r.id]}</span><strong>${num.format(r.count)} <small>次</small></strong></li>`).join("")}</ol>` :
      '<p class="ops-empty">本期暂无已记录的关键操作。</p>'}
    <p class="ops-system-counts">另计：页面浏览 ${system("view")} 次，时长心跳 ${system("engaged")} 次。</p></section></div>`;
}

function definitions(firstDay) {
  return `<details class="ops-definitions"><summary>${icon("shieldCheck", {size:16})} 统计口径</summary>
    <ul><li>注册来自现有普通账号的创建记录，含启用埋点前已注册的账号。新增与趋势按北京时间自然日统计，包含今天。</li>
    <li>${firstDay ? `行为数据从 ${firstDay} 起采集，此前的活跃与时长不补算。` : "尚无行为采集记录，历史活跃与时长不补算。"}游客与管理员从新口径上线起计入。</li>
    <li>活跃访客按登录账号或匿名游客浏览器去重，不逐日相加。同一人先以游客使用再登录，可能在两类中各计一次。只要页面保持打开且浏览器能够上报就计时，后台标签页也算；浏览器休眠、关闭或暂停上报期间不补算。人均 = 总使用时长 ÷ 本期活跃访客数。</li>
    <li>重复浏览可增加访问次数；时长心跳仅用于计时，不混入关键操作排行。</li></ul></details>`;
}

export function mountDashboard(root, picker) {
  let days = 7, mode = "users", generation = 0, current;
  picker.innerHTML = `<div class="ops-period-wrap"><div class="ops-periods" role="group" aria-label="统计周期">${periods.map(n =>
    `<button type="button" data-days="${n}" aria-pressed="${n === days}">近 ${n} 天</button>`).join("")}</div>
    <button type="button" class="button ops-refresh" data-refresh>刷新数据</button></div>`;
  function drawPlot() {
    const host = root.querySelector("[data-plot]");
    host.innerHTML = plot(current, mode);
    const overlay = host.querySelector("[data-plot-area]"), cursor = host.querySelector("[data-plot-cursor]");
    const readout = host.querySelector("[data-plot-readout]");
    const show = (idx, mark) => {
      const row = current.trend[idx], live = observed(row.day, current.firstDay);
      readout.textContent = row.day + " · " + (mode === "time" ? (live ? "使用 " + timeText(row.seconds) : "未采集时长") :
        `新增 ${num.format(row.newUsers)} 人，${live ? "活跃 " + num.format(row.activeUsers) + " 人" : "未采集活跃数据"}`);
      if (cursor) {
        cursor.hidden = !mark;
        cursor.style.left = (idx / (current.trend.length - 1) * 100) + "%";
      }
    };
    show(current.trend.length - 1, false);
    overlay?.addEventListener("pointermove", event => {
      const rect = overlay.getBoundingClientRect(), f = (event.clientX - rect.left) / rect.width;
      show(Math.round(Math.max(0, Math.min(1, f)) * (current.trend.length - 1)), true);
    });
    overlay?.addEventListener("pointerleave", () => show(current.trend.length - 1, false));
  }
  async function load() {
    const request = ++generation;
    current = null;
    for (const b of picker.querySelectorAll("[data-days]")) b.setAttribute("aria-pressed", String(Number(b.dataset.days) === days));
    root.setAttribute("aria-busy", "true");
    root.innerHTML = '<p class="ops-box ops-loading" role="status">正在读取统计数据…</p>';
    try {
      const data = await api("/api/admin/analytics?days=" + days);
      if (request !== generation || !root.isConnected) return;
      if (!validReport(data, days)) throw new Error("服务返回的数据不完整。");
      current = data;
      root.innerHTML = `<p class="ops-scope">${data.trend[0].day} 至 ${data.trend.at(-1).day} <span>北京时间 · 含游客、普通账号和管理员</span></p>
        ${cards(data)}${collectionPanel(data)}<section class="ops-box ops-trend"><header class="ops-box-head"><div><p class="ops-eyebrow">逐日观察</p><h2>使用趋势</h2></div>
        <div class="ops-modes" role="group" aria-label="趋势指标">${[["users", "用户数"], ["time", "使用时长"]].map(([k,l]) =>
          `<button type="button" data-mode="${k}" aria-pressed="${k === mode}">${l}</button>`).join("")}</div></header>
        <div data-plot></div>${table(data)}</section>${rankings(data)}${definitions(data.firstDay)}`;
      drawPlot();
    } catch (error) {
      if (request !== generation || !root.isConnected) return;
      root.innerHTML = `<div class="ops-box ops-error"><h2>统计数据暂不可用</h2>
        <p role="status">${esc(error.status === 403 ? "请重新确认管理员权限。" : "本次未能读取完整数据，请稍后重试。")}</p>
        <button type="button" class="button" data-retry>重新加载</button></div>`;
    } finally {
      if (request === generation && root.isConnected) root.setAttribute("aria-busy", "false");
    }
  }
  picker.addEventListener("click", e => {
    if (e.target.closest("[data-refresh]")) { load(); return; }
    const button = e.target.closest("[data-days]");
    if (button && Number(button.dataset.days) !== days) { days = Number(button.dataset.days); load(); }
  });
  root.addEventListener("click", e => {
    if (e.target.closest("[data-retry]")) { load(); return; }
    const b = e.target.closest("[data-mode]");
    if (!b || !current || b.dataset.mode === mode) return;
    mode = b.dataset.mode;
    for (const t of root.querySelectorAll("[data-mode]")) t.setAttribute("aria-pressed", String(t === b));
    drawPlot();
  });
  load();
}
