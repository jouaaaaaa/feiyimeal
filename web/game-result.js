import { api, esc } from "./common.js";
import { ruleComment, score } from "./rules.js";

export function showResult(stage, dish, recipe, catalog, answers, key, isCurrent, restart) {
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
  stage.querySelector("[data-restart]").addEventListener("click", restart);
  submit();
}
