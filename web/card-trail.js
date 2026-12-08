import { esc, store, stored } from "./common.js";
import { dishIllustration } from "./dish-images.js";
import { advance, choose, makeRoute, restoreRun, stamps, techniques, trailDay } from "./card-trail-rules.js";

const key = "taste-trail-v1";
const locationOf = d => d.province === d.city ? d.city : d.province + " · " + d.city;
const archiveLink = d => `#dish/${encodeURIComponent(d.id)}`;

export function mountCardTrail(host, dishes) {
  const today = trailDay();
  const saved = stored(key, null);
  let lap = saved?.day === today && Number.isSafeInteger(saved.lap) && saved.lap >= 0 ? saved.lap : 0;
  let stops, signature, state;
  function route() {
    stops = makeRoute(dishes, today + "/" + lap);
    signature = JSON.stringify(stops.map(s => [s.target.id, ...s.choices.map(c => c.id)]));
  }
  route();
  state = restoreRun(stops, saved?.day === today && saved.signature === signature ? saved.state : null);
  const save = () => store(key, { day: today, lap, signature, state });

  function render(focus) {
    const stop = stops[state.index];
    const pick = state.picks[state.index];
    const total = state.picks.reduce((sum, p, i) => sum + stamps(stops[i], p), 0);
    const header = `<header class="trail-header"><div><p class="trail-kicker">巡游手帖 · 路线 ${lap + 1}</p>
      <h2 data-trail-title tabindex="-1">风味巡游</h2></div><span class="trail-count">${total} 枚印记</span></header>`;
    let body;
    if (!stops.length) {
      body = '<p class="muted">可用档案暂时不足以组成巡游路线。</p>';
    } else if (!stop) {
      body = `<div class="trail-sheet"><h3 data-trail-focus tabindex="-1">本程手帖已集齐</h3>
        <p>答对 ${state.picks.filter((p, i) => p.id === stops[i].target.id).length} / ${stops.length} 站，收获 ${total} / ${stops.length * 2} 枚印记。</p>
        <ol class="trail-log">${stops.map((s, i) => `<li><a class="text-link" href="${archiveLink(s.target)}">${esc(s.target.name)}</a>
        <small>${esc(s.target.level)} · ${esc(s.target.province)} · ${stamps(s, state.picks[i])} 枚</small></li>`).join("")}</ol>
        <button class="button primary" type="button" data-trail-new>换条路线</button></div>`;
    } else {
      const d = stop.target;
      const tags = [["食材", d.ingredients || []], ["技法", techniques(d)]].filter(([, values]) => values.length);
      const selected = stop.choices.find(c => c.id === pick?.id);
      const correct = selected?.id === d.id;
      const art = dishIllustration(d);
      const props = tags.map(([label, values]) => `<span>${label}：${esc(values.slice(0, 3).join("、"))}</span>`).join("");
      body = `<ol class="trail-route" aria-label="路线进度">${stops.map((s, i) =>
        `<li ${i === state.index ? 'aria-current="step"' : ""}>${i + 1} · ${esc(s.target.level)}${i < state.index ? " ✓" : ""}</li>`).join("")}</ol>
        <div class="trail-sheet"><p class="trail-kicker">第 ${state.index + 1} / ${stops.length} 站 · 辨认风味卡</p>
        <h3 data-trail-focus tabindex="-1">${esc(locationOf(d))}的档案是哪张？</h3>
        <div class="trail-clues"><span>名录：${esc(d.level)}</span>${d.category ? `<span>类别：${esc(d.category)}</span>` : ""}${props}</div>
        ${!selected && !state.hinted ? '<button class="text-link trail-hint" type="button" data-trail-hint>翻看提示（答对得 1 枚）</button>' : ""}
        ${state.hinted && !selected ? `<div class="trail-hintbox" data-trail-hintbox tabindex="-1">${art}<p>卡名提示：<strong>${esc([...d.name].slice(0, 2).join(""))}…</strong><br>看配图，再从下方选一张卡。</p></div>` : ""}
        <div class="trail-choices">${stop.choices.map((c, i) =>
          `<button class="trail-choice" type="button" data-trail-pick="${esc(c.id)}" ${selected ? "disabled" : ""}
          ${selected && c.id === d.id ? 'data-result="correct"' : selected?.id === c.id ? 'data-result="wrong"' : ""}>
          <small>${selected && c.id === d.id ? "正确档案" : selected?.id === c.id ? "你的选择" : "候选 " + "甲乙丙"[i]}</small><strong>${esc(c.name)}</strong></button>`).join("")}</div>
        ${selected ? `<div class="trail-feedback"><div class="trail-reveal">${art}</div><div><h4 data-trail-result tabindex="-1">${correct ? `答对了，获得 ${stamps(stop, pick)} 枚印记` : `此站应选「${esc(d.name)}」`}</h4>
          ${!correct ? `<p>你选的「${esc(selected.name)}」来自${esc(locationOf(selected))}。</p>` : ""}
          <p>${esc(d.archive?.craft || d.summary || d.title || d.name)}</p><a class="text-link" href="${archiveLink(d)}">阅读这份档案</a></div></div>
          <button class="button primary" type="button" data-trail-next>${state.index + 1 === stops.length ? "查看本程手帖" : "前往下一站"}</button>` : ""}</div>`;
    }
    host.innerHTML = `<section class="panel taste-section card-trail">${header}<p class="muted">根据地方名录线索，从三张卡中选出美食。独立答对得 2 枚印记，看提示后答对得 1 枚。无需登录，进度只保存在此浏览器，不消耗卡牌或积分。</p>${body}</section>`;
    if (focus) host.querySelector(focus)?.focus({ preventScroll: false });
  }
  host.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || !host.contains(button)) return;
    let focus;
    if (button.hasAttribute("data-trail-hint") && !state.picks[state.index]) {
      state = { ...state, hinted: true };
      focus = "[data-trail-hintbox]";
    } else if (button.hasAttribute("data-trail-pick")) {
      const next = choose(stops, state, button.dataset.trailPick);
      if (next === state) return;
      state = next;
      focus = "[data-trail-result]";
    } else if (button.hasAttribute("data-trail-next")) {
      state = advance(stops, state);
      focus = "[data-trail-focus]";
    } else if (button.hasAttribute("data-trail-new")) {
      lap++;
      route();
      state = restoreRun(stops, null);
      focus = "[data-trail-focus]";
    } else return;
    save();
    render(focus);
  });
  render();
}
