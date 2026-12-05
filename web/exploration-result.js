import { api, esc } from "./common.js";
import { WORKSHOP_VERSION, scoreWorkshop } from "./rules.js";

export function showExplorationResult(section, recipe, dishId, attempt, answers, signal) {
  const resultForUI = scoreWorkshop(recipe, answers);
  section.hidden = false;
  section.innerHTML = `<h3>自由探索评分 <strong data-total></strong></h3>
    <div class="exploration-breakdown" data-breakdown></div>
    <ul data-feedback></ul><p class="small muted" data-save role="status"></p>`;
  const saveStatus = section.querySelector("[data-save]");

  function draw(result) {
    section.querySelector("[data-total]").textContent = `${result.total} / 100`;
    section.querySelector("[data-breakdown]").innerHTML = [
      ["amounts", "配比", 35], ["events", "工序顺序", 40], ["technique", "用具手法", 25],
    ].map(([key, label, max]) => `<span>${label}<strong>${result.breakdown[key]} / ${max}</strong></span>`).join("");
    section.querySelector("[data-feedback]").innerHTML = result.feedback.length ?
      result.feedback.map(({ text }) => `<li>${esc(text)}</li>`).join("") :
      "<li>配比、顺序和手法都完成了。</li>";
  }

  async function save() {
    saveStatus.textContent = "正在保存练习记录…";
    try {
      const saved = await api("/api/score", { attempt, dish: dishId, answers, revision: recipe.revision, version: WORKSHOP_VERSION });
      if (!signal.aborted && section.isConnected) {
        draw(saved.result);
        saveStatus.innerHTML = '成绩已保存。<a class="text-link" href="#account?tab=history">查看练习记录</a>';
      }
    } catch (error) {
      if (signal.aborted || !section.isConnected) return;
      saveStatus.textContent = error.status === 409 || error.status === 401
        ? error.message : "评分仍可查看。记录暂未保存。";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "chip";
      retry.textContent = "重试保存";
      retry.addEventListener("click", save, { once: true });
      saveStatus.append(" ", retry);
    }
  }
  draw(resultForUI);
  save();
}
