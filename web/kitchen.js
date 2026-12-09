import { animateEntrance, esc } from "./common.js";
import { createKitchenTable } from "./kitchen-table.js";
import { foodSprite } from "./kitchen-sprites.js";
import { mountFreeKitchen } from "./free-kitchen.js";
import { stationNames, usesHeat } from "./workshop-tools.js";

const actionLabels = {
  put: "摆好材料", cut: "切配", mix: "拌匀", pour: "倒入", simmer: "熬煮",
  boil: "煮制", press: "压制", bake: "烤制", flip: "翻动", wrap: "包好",
  knead: "揉好", dry: "摊开", filter: "过滤", brush: "刷匀", roll: "擀开",
  steam: "蒸制", fry: "煎炸", grind: "研磨", pound: "捶打", shake: "抖散", pull: "拉伸",
};

export function mountKitchen(stage, dishId, recipe, mode, context = {}) {
  if (mode !== "guided") return mountFreeKitchen(stage, dishId, recipe, { ...context, business: mode === "business" });

  const steps = recipe.workshop;
  const events = new AbortController();
  let index = 0;
  let done = false;
  stage.classList.add("quick-kitchen");
  stage.innerHTML = `<div class="kitchen-view quick-kitchen-view">
      <span class="kitchen-station"></span>
    </div>
    <div class="quick-kitchen-panel">
      <div class="quick-kitchen-progress">
        <span data-quick-progress></span>
        <progress aria-label="工序进度" max="${steps.length}" value="0"></progress>
      </div>
      <h3 tabindex="-1" data-quick-step></h3>
      <ul class="quick-kitchen-ingredients" aria-label="本步材料"></ul>
      <p data-quick-status class="small muted" role="status"></p>
      <div class="quick-kitchen-actions">
        <button class="button primary" type="button" data-quick-do></button>
        <button class="button primary" type="button" data-quick-next hidden></button>
      </div>
      <p class="small muted quick-kitchen-note">这是工序演练，游戏用时不是实做时间。</p>
    </div>`;

  const query = selector => stage.querySelector(selector);
  const view = query(".quick-kitchen-view");
  const title = query("[data-quick-step]");
  const progress = query("progress");
  const status = query("[data-quick-status]");
  const ingredients = query(".quick-kitchen-ingredients");
  const perform = query("[data-quick-do]");
  const next = query("[data-quick-next]");
  const scene = createKitchenTable(view, () => {}, { staticView: true });

  function showStep(focus = false) {
    const step = steps[index];
    done = false;
    title.textContent = step.name;
    query("[data-quick-progress]").textContent = `第 ${index + 1} / ${steps.length} 步`;
    progress.value = index;
    view.dataset.tool = step.tool;
    view.dataset.phase = "work";
    delete view.dataset.heating;
    query(".kitchen-station").textContent = stationNames[step.tool];
    scene.configure("events", step.tool, false);
    ingredients.hidden = !step.ingredients.length;
    ingredients.innerHTML = step.ingredients.map(name =>
      `<li>${foodSprite(name)}<span>${esc(name)}</span></li>`).join("");
    status.textContent = "材料已备好，点按钮完成这一步。";
    perform.hidden = false;
    perform.textContent = actionLabels[step.action] ?? "完成这一步";
    next.hidden = true;
    next.textContent = index === steps.length - 1 ? "查看完成结果" : "下一步";
    if (focus) title.focus({ preventScroll: true });
  }

  function finish() {
    index = steps.length;
    title.textContent = "完成了！";
    query("[data-quick-progress]").textContent = `已完成 ${steps.length} / ${steps.length} 步`;
    progress.value = steps.length;
    delete view.dataset.heating;
    view.dataset.phase = "result";
    ingredients.hidden = true;
    status.textContent = context.title ? `「${context.title}」的工序演练已完成。` : "工序演练已完成。";
    next.textContent = "再做一次";
    title.focus({ preventScroll: true });
  }

  perform.addEventListener("click", () => {
    if (done || index >= steps.length) return;
    const step = steps[index];
    done = true;
    scene.setFood(step.ingredients.map(name => ({ name, action: "" })), true);
    if (usesHeat(step)) view.dataset.heating = "on";
    scene.perform(step.action);
    progress.value = index + 1;
    status.textContent = "这一步完成了。";
    perform.hidden = true;
    next.hidden = false;
    next.focus({ preventScroll: true });
  }, { signal: events.signal });

  next.addEventListener("click", () => {
    if (index === steps.length) {
      index = 0;
      showStep(true);
    } else if (done) {
      if (index + 1 === steps.length) finish();
      else {
        index++;
        showStep(true);
        animateEntrance(view, { distance: 4, duration: 180 });
      }
    }
  }, { signal: events.signal });

  showStep(true);
  return () => {
    events.abort();
    scene.dispose();
    stage.classList.remove("quick-kitchen");
  };
}
