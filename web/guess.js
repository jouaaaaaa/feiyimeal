import { dragonReaction } from "./dragon-guide.js";
import { analytics } from "./analytics.js";
import { announceCardActivity, api, esc, store, stored } from "./common.js";
import { dishIllustration } from "./dish-images.js";
import { trailDay } from "./card-trail-rules.js";
import { makePractice } from "./guess-practice.js";

const archive = id => `#dish/${encodeURIComponent(id)}`;
const locationOf = item => [...new Set([item?.province, item?.city].filter(Boolean))].join(" · ");
const score = n => Number.isSafeInteger(n) && n >= 0 ? n : 0;

export function mountGuess(panel, user, dishes, { compact = false } = {}) {
  const signIn = `<a class="text-link" href="#login?return=${compact ? "%23home" : "%23guess"}">登录参加积分挑战</a>`;
  const events = new AbortController(), {signal} = events;
  const localKey = "xunwei-guess-practice-v1:" + (user?.id || "guest");
  const revealKey = "xunwei-guess-reveal-v1:" + (user?.id || "guest");
  let practice = null, view = null, reveal = null, busy = false, retry = "", error = "", loginNeeded = false;

  function practiceMode(newLap = false) {
    const saved = stored(localKey, null), day = trailDay();
    const seed = newLap && saved?.day === day ? {day, lap: saved.lap < Number.MAX_SAFE_INTEGER ? saved.lap + 1 : 0} : saved;
    practice = makePractice(dishes.values(), day, seed);
    view = practice.view();
    store(localKey, practice.run);
    reveal = newLap ? null : view.results.find(r => r.id === stored(revealKey, null))?.id;
    error = retry = ""; loginNeeded = false;
    render();
  }

  function setServer(data, answeredId) {
    practice = null;
    view = data;
    const preferred = answeredId || stored(revealKey, null);
    reveal = view.results.find(r => r.id === preferred)?.id || null;
    store(revealKey, reveal);
  }

  async function load(restore = true) {
    if (busy) return;
    busy = true;
    practice = view = null; error = retry = ""; loginNeeded = false;
    render();
    try {
      const data = await api("/api/guess");
      if (signal.aborted) return;
      if (!restore) store(revealKey, null);
      setServer(data);
    } catch (cause) {
      if (signal.aborted) return;
      loginNeeded = cause.status === 401;
      error = loginNeeded ? "登录状态已失效，请重新登录后再答题。" : "暂时无法读取今日挑战，你可以重试或先自由练习。";
      retry = "load";
    } finally {
      if (!signal.aborted) { busy = false; render(); }
    }
  }

  function focused(selector) { if (selector) panel.querySelector(selector)?.focus({preventScroll:true}); }
  function rules() {
    if (practice) return user ? "自由练习不计积分，不占用每日挑战次数。" : "游客可以无限练习，不计积分。";
    return "每天三题（北京时间）；独立答对得 10 分，看提示后答对得 5 分，答错不扣分。";
  }

  function question(q) {
    const props = [["收录",q.originalLevel ?? q.level], ["类别",q.category], ["食材",(q.ingredients || []).slice(0,3).join("、")],
      ["技法",(q.techniques || []).slice(0,3).join("、")]].filter(([,v])=>v);
    return `<div class="guess-question">
      <p class="guess-eyebrow">第 ${score(q.index) + 1} / ${score(view.total)} 题 · 地方风味</p>
      <h2 tabindex="-1" data-guess-focus>哪道美食来自「${esc(locationOf(q))}」？</h2>
      <dl class="guess-clues">${props.map(([k,v])=>`<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
      <div class="guess-choices" role="group" aria-label="选择一道美食">${q.choices.map((option,i)=>
        `<button type="button" class="guess-choice" data-guess-pick="${esc(option.id)}" ${busy || retry ? "disabled" : ""}>
          <span aria-hidden="true">${"甲乙丙"[i] || i+1}</span>${esc(option.name)}</button>`).join("")}</div>
      ${q.hint ? `<p class="guess-hint" tabindex="-1" data-guess-hint-text><strong>提示：</strong>${esc(q.hint.text)}</p>` :
        `<button class="text-link guess-hint-button" type="button" data-guess-hint ${busy || retry ? "disabled" : ""}>看提示${practice ? "" : "（本题答对得 5 分）"}</button>`}
      </div>`;
  }

  const cheered = new Set();
  function result(r) {
    const dish = dishes.get(r.answer), pick = dishes.get(r.choice);
    const desc = dish?.archive?.craft || dish?.summary || "";
    const title = r.correct ? "答对了！" : "差一点！";
    const cheer = dragonReaction(r.correct ? "hop" : "guess",
      r.correct ? "笼笼：这道风味，被你认出来啦！" : "笼笼：只差一点。看看档案，下次更好认。", !cheered.has(r.id));
    cheered.add(r.id);
    if (cheered.size > 12) cheered.delete(cheered.values().next().value);
    return `<div class="guess-result"><p class="guess-eyebrow">第 ${score(r.index)+1} 题 · 揭晓</p>
      <h2 tabindex="-1" data-guess-result>${title}${practice ? "" : r.correct ? `已得 ${score(r.points)} 寻味积分` : "本题不扣积分"}</h2>
      <div class="guess-reveal">${dish ? `<div class="guess-art">${dishIllustration(dish)}</div>` : ""}
        <div><p class="guess-eyebrow">${dish ? esc(locationOf(dish)) : "正确答案"}</p><h3>${esc(r.name)}</h3>
        ${!r.correct && pick ? `<p class="small muted">你选了「${esc(pick.name)}」。</p>` : ""}
        ${desc ? `<p>${esc(desc)}</p>` : ""}${dish ? `<a class="text-link" href="${archive(r.answer)}">阅读这份档案 →</a>` : ""}</div></div>
      ${cheer}<button type="button" class="button primary" data-guess-next>${view.current ? "下一题" : "查看本轮成绩"}</button></div>`;
  }

  function summary() {
    const hit = view.results.filter(r=>r.correct).length;
    return `<div class="guess-summary"><p class="guess-eyebrow">风味手帖 · 本轮完成</p>
        <h2 tabindex="-1" data-guess-focus>你认出了 ${hit} / ${score(view.total)} 道美食</h2>
        <p>${practice ? "练习已完成，本轮不计积分。" : `今日获得 ${score(view.earned)} 寻味积分。明天还有三道新题。`}</p>
        <ol class="guess-log">${view.results.map(r=>`<li><span>${r.correct ? "答对" : "答错"}</span>
          ${dishes.has(r.answer) ? `<a href="${archive(r.answer)}" class="text-link">${esc(r.name)}</a>` : esc(r.name)}
          <small>${practice ? "练习" : `+${score(r.points)} 分`}</small></li>`).join("")}</ol>
        <button type="button" class="button primary" data-guess-practice>${practice ? "再练一轮" : "继续自由练习（不计积分）"}</button>
        ${user && practice ? '<button type="button" class="text-link" data-guess-daily>返回积分挑战</button>' : ""}</div>`;
  }

  function render(focus) {
    const r = view?.results.find(row=>row.id === reveal);
    const body = !view ? (!error ? '<p role="status">正在准备今日题目…</p>' : "") :
      view.total === 0 ? '<p class="muted">目前没有足够的公开档案出题。</p>' :
      r ? result(r) : view.current ? question(view.current) : summary();
    const err = error ? `<div class="guess-error" role="alert">${esc(error)}
      <button type="button" class="text-link" data-guess-sync ${busy ? "disabled" : ""}>重新同步</button>
      ${!view ? `<button type="button" class="text-link" data-guess-practice>先去练习</button> ${loginNeeded ? signIn : ""}` : ""}</div>` : "";
    if (compact) {
      panel.innerHTML = `<div class="guess-compact">
        <header class="guess-header"><div><h2>猜菜品</h2>
        ${!user ? `<div class="guess-login">${signIn}</div>` : ""}</div>
        <div class="guess-badge">${practice ? (user ? "自由练习" : "游客练习") : "每日积分挑战"}
        ${!practice && view ? `<strong>今日 +${score(view.earned)} 分</strong>` : ""}</div></header>
        <div class="guess-sheet" aria-label="猜菜品挑战" aria-busy="${busy}">${body}${err}</div>
        <p class="guess-rules">${rules()}${user && practice && (view?.current || !view?.total) ?
          ' <button type="button" class="text-link" data-guess-daily>返回积分挑战</button>' : ""}</p></div>`;
      focused(focus);
      return;
    }
    let pose = "guess";
    if (r) pose = "book";
    else if (view?.current?.hint) pose = "compass";
    else if (view?.total && !view.current) pose = "trophy";
    panel.innerHTML = `<div class="wrap page guess-page"><header class="guess-header">
       <span class="dragon-banner" data-dragon="${pose}" aria-hidden="true"></span>
       <div>
       <p class="guess-eyebrow">风味巡游 · 趣味非遗</p><h1>猜菜品</h1>
       <p class="muted">循着地名、食材和技法，猜出这份非遗美食档案。</p>
       ${!user ? `<div class="guess-login">${signIn}</div>` : ""}</div>
       <div class="guess-badge">${practice ? (user ? "自由练习" : "游客练习") : "每日积分挑战"}
         ${!practice && view ? `<strong>今日 +${score(view.earned)} 分</strong>` : ""}</div></header>
       <section class="panel guess-sheet" aria-label="猜菜品挑战" aria-busy="${busy}">${body}${err}</section>
       <p class="guess-rules">${rules()}${user && practice && (view?.current || !view?.total) ?
         ' <button type="button" class="text-link" data-guess-daily>返回积分挑战</button>' : ""}</p></div>`;
    focused(focus);
  }

  async function act(action, choice) {
    const q = view?.current;
    if (busy || reveal || !q) return;
    error = retry = ""; loginNeeded = false;
    if (practice) {
      practice.act(action, choice);
      view = practice.view();
      if (action === "answer" && view.results.some(row => row.id === q.id)) {
        reveal = q.id;
        analytics.action("guess_answer", user);
      }
      store(localKey, practice.run);
      store(revealKey, reveal);
      return render(action === "answer" ? "[data-guess-result]" : "[data-guess-hint-text]");
    }
    busy = true; render();
    try {
      const data = await api("/api/guess", {action, question:q.id, ...(action === "answer" ? {choice} : {})});
      if (signal.aborted) return;
      setServer(data, action === "answer" ? q.id : null);
      if (action === "answer" && data.results.some(row => row.id === q.id)) analytics.action("guess_answer", user);
      if (data.results.some(row=>row.id === q.id && row.points > 0)) announceCardActivity(user.id);
    } catch (cause) {
      if (signal.aborted) return;
      // The server may have accepted a request even if the reply was lost; read its decision
      // before re-enabling actions. Never claim that points were posted from local state.
      try {
        setServerIfMounted(await api("/api/guess"), q.id);
        if (!signal.aborted) {
          const answered = view.results.some(row=>row.id === q.id);
          const hinted = view.current?.id === q.id && Boolean(view.current.hint);
          if (!answered && !(action === "hint" && hinted)) {
            error = view.current?.id === q.id ? "该操作未确认，请再试一次。" : "题目已更新，请以当前挑战为准。";
          }
        }
      } catch {
        if (!signal.aborted) { error = "暂时无法确认处理结果，请重新同步后继续。"; retry = "load"; }
      }
    } finally {
      if (!signal.aborted) {
        busy = false; render(reveal ? "[data-guess-result]" : view?.current?.hint ? "[data-guess-hint-text]" : "[data-guess-focus]");
      }
    }
  }

  function setServerIfMounted(data, id) {
    if (!signal.aborted) {
      setServer(data,id);
      if (data.results.some(row=>row.id === id && row.points > 0)) announceCardActivity(user.id);
    }
  }

  panel.addEventListener("click", event => {
    const b = event.target.closest("button");
    if (!b || !panel.contains(b) || busy) return;
    if (b.hasAttribute("data-guess-sync") || b.hasAttribute("data-guess-daily")) return load();
    if (retry && !b.hasAttribute("data-guess-practice")) return;
    if (b.hasAttribute("data-guess-hint")) return act("hint");
    if (b.hasAttribute("data-guess-pick")) return act("answer", b.dataset.guessPick);
    if (b.hasAttribute("data-guess-next")) { reveal = null; store(revealKey, null); render("[data-guess-focus]"); }
    if (b.hasAttribute("data-guess-practice")) { practiceMode(Boolean(practice)); focused("[data-guess-focus]"); }
  }, {signal});
  // Refresh a completed daily challenge if this tab stays open across Beijing midnight.
  const wake = () => { if (user && !practice && view && !busy && view.day !== trailDay()) load(false); };
  const timer = setInterval(wake, 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) wake(); }, {signal});
  if (user) load(); else practiceMode();
  return () => { events.abort(); clearInterval(timer); };
}
