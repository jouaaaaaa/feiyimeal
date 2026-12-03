import { api, esc, uuid } from "./common.js";
import { HEAT_NAMES, ruleComment, score } from "./rules.js";

const steps = ["称量配比", "时间轴操作", "阶段火候", "结算点评"];
const limits = (rule, quantity) => `${rule[quantity] - rule.tolerance}–${rule[quantity] + rule.tolerance}`;

export function mountGame(root, dish, recipe, catalog) {
  const stage = root.querySelector("#game-stage");
  const stepBar = root.querySelector(".steps");
  let current = 0;
  let answers, attempt;
  let hints = false;
  let manual = false;
  let elapsed = 0;
  let startedAt = null;
  let interval;
  let active = true;

  function stopClock() {
    clearInterval(interval);
    startedAt = null;
  }

  function reset() {
    stopClock();
    current = 0;
    hints = false;
    elapsed = 0;
    attempt = uuid();
    answers = {
      amounts: Object.fromEntries(recipe.amounts.map(rule => [rule.id, Math.floor(rule.max / 3)])),
      events: [],
      heat: Object.fromEntries(recipe.heat.map(rule => [rule.id, { level: 2, seconds: 10 }])),
    };
  }

  function next() {
    current++;
    render(true);
  }

  function back() {
    current--;
    stopClock();
    render(true);
  }

  function toolbar(nextLabel, backButton = true) {
    return `<div class="actions game-actions">
      ${backButton ? '<button type="button" class="button" data-back>上一步</button>' : ""}
      <button type="button" class="button" data-hints aria-pressed="${hints}">${hints ? "收起提示" : "查看提示"}</button>
      <button class="button primary" data-next>${nextLabel}</button>
    </div>`;
  }

  function bindToolbar(hintMarkup) {
    stage.querySelector("[data-back]")?.addEventListener("click", back);
    const hintButton = stage.querySelector("[data-hints]");
    const hint = stage.querySelector(".hint");
    hint.innerHTML = hintMarkup;
    hint.hidden = !hints;
    hintButton.addEventListener("click", () => {
      hints = !hints;
      hint.hidden = !hints;
      hintButton.textContent = hints ? "收起提示" : "查看提示";
      hintButton.setAttribute("aria-pressed", hints);
    });
  }

  function amountsStage() {
    stage.innerHTML = `<h2 tabindex="-1">称量配比</h2><p class="muted">为这份练习食谱称量食材。</p>
      <form><div class="hint" hidden></div>
      ${recipe.amounts.map(rule => `<div class="game-row range-row" data-amount="${esc(rule.id)}">
        <label for="amount-${esc(rule.id)}">${esc(rule.name)}（克）</label>
        <input type="range" min="0" max="${rule.max}" value="${answers.amounts[rule.id]}" aria-label="${esc(rule.name)}滑块">
        <input class="input" id="amount-${esc(rule.id)}" type="number" min="0" max="${rule.max}" required value="${answers.amounts[rule.id]}">
      </div>`).join("")}
      ${toolbar("下一步 · 时间轴", false)}</form>`;
    bindToolbar(recipe.amounts.map(rule => `${esc(rule.name)} ${limits(rule, "target")} 克`).join(" · "));
    for (const row of stage.querySelectorAll("[data-amount]")) {
      const slider = row.querySelector("input[type=range]");
      const number = row.querySelector("input[type=number]");
      slider.addEventListener("input", () => { number.value = slider.value; });
      number.addEventListener("input", () => { if (number.value !== "") slider.value = number.value; });
    }
    stage.querySelector("form").addEventListener("submit", event => {
      event.preventDefault();
      for (const row of stage.querySelectorAll("[data-amount]")) {
        answers.amounts[row.dataset.amount] = row.querySelector("input[type=number]").valueAsNumber;
      }
      next();
    });
  }

  function eventsStage() {
    const shuffled = [...recipe.seasonings].sort((a, b) => a.id.localeCompare(b.id));
    stage.innerHTML = `<h2 tabindex="-1">时间轴操作</h2>
      <p class="muted">在合适的时间按顺序投放。每一步只能操作一次。</p>
      <div class="hint" hidden></div>
      <div class="timeline"><p class="timer"></p><div class="timeline-track" aria-hidden="true"><div class="timeline-fill"></div></div></div>
      <div class="actions">
        <button type="button" class="button" data-start></button>
        <button type="button" class="button" data-mode></button>
        <button type="button" class="button" data-tick hidden>前进 1 秒</button>
        <button type="button" class="button" data-reset>重置时间轴</button>
      </div>
      <ol class="event-list" aria-label="已完成操作"></ol>
      <div class="chips">${shuffled.map(rule => `<button type="button" class="chip" data-season="${esc(rule.id)}">${esc(rule.name)}</button>`).join("")}</div>
      ${toolbar("下一步 · 火候")}`;
    bindToolbar(recipe.seasonings.map(rule => `${esc(rule.name)}（${rule.start}–${rule.end} 秒）`).join(" → "));

    const resetButton = stage.querySelector("[data-reset]");
    const startButton = stage.querySelector("[data-start]");
    const modeButton = stage.querySelector("[data-mode]");
    const tickButton = stage.querySelector("[data-tick]");
    const eventList = stage.querySelector(".event-list");

    function update() {
      if (startedAt !== null) elapsed = Math.min(recipe.duration, (performance.now() - startedAt) / 1000);
      if (elapsed >= recipe.duration) stopClock();
      const time = Math.floor(elapsed);
      const running = startedAt !== null;
      stage.querySelector(".timer").textContent = `${time} / ${recipe.duration} 秒`;
      stage.querySelector(".timeline-fill").style.width = `${100 * elapsed / recipe.duration}%`;
      startButton.hidden = manual;
      startButton.disabled = time >= recipe.duration;
      startButton.textContent = running ? "暂停" : elapsed ? "继续计时" : "开始计时";
      modeButton.textContent = manual ? "切换实时计时" : "切换手动计时";
      modeButton.disabled = running || elapsed > 0 || answers.events.length > 0;
      tickButton.hidden = !manual;
      tickButton.disabled = time >= recipe.duration;
      for (const node of stage.querySelectorAll("[data-season]")) {
        node.disabled = (!manual && !running && elapsed === 0) ||
          answers.events.some(event => event.id === node.dataset.season);
      }
    }

    function drawEvents() {
      eventList.innerHTML = answers.events.map(event => {
        const rule = recipe.seasonings.find(item => item.id === event.id);
        return `<li>${event.time} 秒 · ${esc(rule.name)}</li>`;
      }).join("");
    }

    startButton.addEventListener("click", () => {
      if (startedAt === null) {
        startedAt = performance.now() - elapsed * 1000;
        interval = setInterval(update, 100);
      } else {
        update();
        stopClock();
      }
      update();
    });
    modeButton.addEventListener("click", () => { manual = !manual; update(); });
    tickButton.addEventListener("click", () => { elapsed = Math.min(recipe.duration, elapsed + 1); update(); });
    resetButton.addEventListener("click", () => {
      stopClock();
      elapsed = 0;
      answers.events = [];
      drawEvents();
      update();
    });
    for (const node of stage.querySelectorAll("[data-season]")) {
      node.addEventListener("click", () => {
        update();
        answers.events.push({ id: node.dataset.season, time: Math.floor(elapsed) });
        drawEvents();
        update();
      });
    }
    stage.querySelector("[data-next]").addEventListener("click", () => {
      update();
      stopClock();
      next();
    });
    drawEvents();
    update();
  }

  function heatStage() {
    stage.innerHTML = `<h2 tabindex="-1">阶段火候</h2><p class="muted">为每个环节选择火力和持续时间。</p>
      <form><div class="hint" hidden></div>
      ${recipe.heat.map(rule => {
        const key = esc(rule.id);
        return `<div class="game-row" data-heat="${key}">
          <fieldset><legend>${esc(rule.name)}</legend><div class="heat-options">
            ${[1, 2, 3].map(level => `<label><input type="radio" name="heat-${key}" value="${level}" ${answers.heat[rule.id].level === level ? "checked" : ""}>${HEAT_NAMES[level]}</label>`).join("")}
          </div></fieldset>
          <label class="duration" for="heat-time-${key}">持续 <input class="input" type="number" min="1" max="60" required id="heat-time-${key}" value="${answers.heat[rule.id].seconds}"> 秒</label>
        </div>`;
      }).join("")}
      ${toolbar("查看结算")}</form>`;
    bindToolbar(recipe.heat.map(rule => `${esc(rule.name)} ${HEAT_NAMES[rule.level]} ${limits(rule, "seconds")} 秒`).join(" · "));
    stage.querySelector("form").addEventListener("submit", event => {
      event.preventDefault();
      for (const row of stage.querySelectorAll("[data-heat]")) {
        answers.heat[row.dataset.heat] = {
          level: Number(row.querySelector("input:checked").value),
          seconds: row.querySelector("input[type=number]").valueAsNumber,
        };
      }
      next();
    });
    stage.querySelector("[data-back]").addEventListener("click", () => {
      for (const row of stage.querySelectorAll("[data-heat]")) {
        const seconds = row.querySelector("input[type=number]").valueAsNumber;
        answers.heat[row.dataset.heat].level = Number(row.querySelector("input:checked").value);
        if (Number.isInteger(seconds) && seconds >= 1 && seconds <= 60) answers.heat[row.dataset.heat].seconds = seconds;
      }
    }, { capture: true });
  }

  function showResult() {
    const key = attempt;
    const result = score(recipe, answers);
    const comment = ruleComment(dish, result);
    stage.innerHTML = `<h2 tabindex="-1">结算点评</h2><div class="scoreline"><strong id="score-total"></strong><span>/ 100</span></div>
      <div class="breakdown" id="breakdown"></div>
      <ul class="feedback" id="feedback"></ul>
      <div class="mentor"><h3 id="mentor-title">技艺点评</h3><p id="mentor-copy" aria-live="polite"></p></div>
      <p class="source small"><a class="text-link" href="${esc(dish.source)}" target="_blank" rel="noopener noreferrer">${esc(dish.title)} ↗</a></p>
      <div class="actions game-actions"><button class="button primary" data-restart>再练一次</button><a class="button" href="#kitchen">选择其他关卡</a></div>
      <p class="small muted" role="status" id="save-status">正在保存成绩…</p>`;

    function drawResult(data) {
      stage.querySelector("#score-total").textContent = data.total;
      stage.querySelector("#breakdown").innerHTML = [["amounts", "称量", 35], ["events", "投放", 35], ["heat", "火候", 30]]
        .map(([name, label, maximum]) => `<div>${label}<strong>${data.breakdown[name]} / ${maximum}</strong></div>`).join("");
      stage.querySelector("#feedback").innerHTML = data.feedback.length ?
        data.feedback.map(item => `<li>${esc(item.text)}</li>`).join("") :
        "<li>本轮操作均在练习范围内。</li>";
    }

    function drawComment(value) {
      stage.querySelector("#mentor-title").textContent = value.kind === "ai" ? "AI 技艺点评" : "规则点评";
      stage.querySelector("#mentor-copy").textContent = value.text;
    }

    function isCurrent() {
      return active && attempt === key;
    }

    async function submit() {
      const status = stage.querySelector("#save-status");
      status.textContent = "正在保存成绩…";
      let saved;
      try {
        saved = await api("/api/score", { attempt: key, dish: dish.id, answers, version: catalog.version });
      } catch {
        if (!isCurrent()) return;
        status.textContent = "本轮分数已在页面显示，成绩暂未保存。";
        const retry = document.createElement("button");
        retry.className = "chip";
        retry.textContent = "重试保存";
        retry.addEventListener("click", submit, { once: true });
        status.append(" ", retry);
        return;
      }
      if (!isCurrent()) return;
      drawResult(saved.result);
      drawComment(saved.comment);
      status.textContent = "成绩已保存到我的收藏。";
      if (catalog.ai) {
        try {
          const modelComment = await api("/api/comment", { attempt: key });
          if (isCurrent()) drawComment(modelComment);
        } catch {
          // The rule-generated text stays available if the model cannot respond.
        }
      }
    }

    drawResult(result);
    drawComment(comment);
    stage.querySelector("[data-restart]").addEventListener("click", () => { reset(); render(true); });
    submit();
  }

  function render(focus = false) {
    stepBar.innerHTML = steps.map((label, index) =>
      `<li${current === index ? ' aria-current="step"' : ""}>${index + 1}. ${label}</li>`).join("");
    [amountsStage, eventsStage, heatStage, showResult][current]();
    if (focus) {
      stage.querySelector("h2").focus({ preventScroll: true });
      stepBar.scrollIntoView({ block: "start" });
    }
  }

  reset();
  render();
  return () => { active = false; stopClock(); };
}
