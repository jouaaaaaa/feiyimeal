import { esc, uuid } from "./common.js";
import { showExplorationResult } from "./exploration-result.js";
import { createKitchenScene } from "./kitchen-scene.js";
import { methodFor, stationNames, usesBurner, usesHeat } from "./workshop-tools.js";

const button = (action, label, extra = "") =>
  `<button type="button" class="button ${extra}" data-action="${action}">${esc(label)}</button>`;
const optionName = (step, i) => `${i + 1}. ${step.name}`;
const amountName = item => `${item.name} · ${item.target} ${item.unit ?? "克"}`;

function acceptsStroke(stroke, { dx, dy }) {
  if (stroke === "side") return Math.abs(dx) >= Math.abs(dy);
  if (stroke === "up") return -dy > Math.abs(dx) * .66;
  return dy > Math.abs(dx) * .66;
}

export function mountKitchen(stage, dishId, recipe, mode) {
  const guided = mode === "guided";
  const steps = recipe.workshop;
  const practice = steps.map(() => ({ loaded: new Set(), moves: 0, done: false }));
  const amounts = Object.fromEntries(recipe.amounts.map(item => [item.id, 0]));
  const order = [];
  const events = new AbortController();
  let round;
  let position = guided ? -1 : 0;
  let selected = recipe.amounts[0];
  let attempt = uuid();
  let scene;
  let finished = false;

  stage.classList.add("game-immersive");
  stage.innerHTML = `<div class="kitchen-guide">
      <h2 tabindex="-1"></h2><p data-direction></p>
      <button type="button" class="text-link kitchen-recipe-link" data-action="recipe">查看参考</button>
    </div>
    <div class="workshop-nav">
      <label>工序 <select class="input" data-step></select></label>
      <output data-overall></output>
    </div>
    <div class="kitchen-view">
      <div class="kitchen-pins" aria-label="台面上的用具和原料"></div>
      <span class="kitchen-station"></span>
      <output class="kitchen-counter"></output>
    </div>
    <div class="kitchen-interface">
      <div class="workshop-materials" aria-label="本步原料"></div>
      <div class="kitchen-controls"></div>
      <p class="kitchen-status small" role="status"></p>
      <div class="workshop-actions"></div>
    </div>
    <section class="exploration-result" aria-label="练习结算" hidden></section>`;

  const query = selector => stage.querySelector(selector);
  const view = query(".kitchen-view");
  const pins = query(".kitchen-pins");
  const status = query(".kitchen-status");
  const controls = query(".kitchen-controls");
  const directions = query("[data-direction]");
  const counter = query(".kitchen-counter");
  const title = query("h2");
  const materials = query(".workshop-materials");
  const actions = query(".workshop-actions");
  const menu = query("[data-step]");
  const result = query(".exploration-result");

  const current = () => steps[position];
  const state = () => practice[position];
  const weighing = () => position === -1;
  const inRange = item => Boolean(amounts[item.id]) && Math.abs(amounts[item.id] - item.target) <= item.tolerance;
  const targetAmount = () => recipe.amounts.find(item => !inRange(item));
  const ready = () => weighing() ? !targetAmount() : state()?.done;

  function enableFallback() {
    scene?.dispose();
    scene = undefined;
    view.classList.add("kitchen-no-3d");
    view.dataset.renderer = "controls";
    render();
  }

  function refresh() {
    menu.innerHTML = `<option value="-1"${position === -1 ? " selected" : ""}>称量练习${targetAmount() ? "" : " ✓"}</option>` +
      steps.map((step, index) => `<option value="${index}"${index === position ? " selected" : ""} ${guided && index > position && !practice[index - 1]?.done ? "disabled" : ""}>${esc(optionName(step, index))}${practice[index].done ? " ✓" : ""}</option>`).join("");
    menu.disabled = finished;
    query("[data-overall]").textContent = `${order.length} / ${steps.length} 步完成`;
    if (finished) return;
    const next = query('[data-action="next"]');
    if (next) next.disabled = guided && !ready();
    if (weighing()) {
      const { id, name, unit, max } = selected;
      counter.textContent = `${name} ${amounts[id]} ${unit ?? "克"}`;
      controls.querySelector('[data-action="minus"]').disabled = amounts[id] <= 0;
      controls.querySelector('[data-action="plus"]').disabled = amounts[id] >= max;
      directions.textContent = guided ? `参考配比 · ${amountName(targetAmount() ?? selected)}。选原料并加减用量。` : "选中原料，再加减用量。参考配比可在下方菜谱查看。";
      for (const item of recipe.amounts) {
        const option = materials.querySelector(`[data-action="amount:${item.id}"]`);
        option.setAttribute("aria-pressed", String(selected.id === item.id));
        option.textContent = `${item.name} ${amounts[item.id]} ${item.unit ?? "克"}`;
      }
      scene?.select(`amount:${id}`);
      return;
    }
    const step = current();
    const progress = state();
    const method = methodFor(step);
    const loading = progress.loaded.size < step.ingredients.length;
    directions.textContent = progress.done ? "本步已完成。"
      : loading ? `点选原料或拖到${stationNames[step.tool]}。`
        : `${method.hint}，也可以按下方的操作按钮。`;
    counter.textContent = loading || step.action === "put" || progress.done ?
      `${progress.loaded.size} / ${step.ingredients.length} 样原料` : `${progress.moves} / ${method.repetitions ?? 1} 次练习`;
    const perform = controls.querySelector('[data-action="perform"]');
    if (perform) perform.disabled = loading || progress.done;
    for (const [index, name] of step.ingredients.entries()) {
      const option = materials.querySelector(`[data-action="portion:${index}"]`);
      const added = progress.loaded.has(index);
      option.disabled = added;
      option.textContent = added ? `${name} ✓` : name;
    }
  }

  function render() {
    const step = finished ? steps[steps.length - 1] : current();
    status.textContent = "";
    counter.textContent = "";
    pins.replaceChildren();
    view.dataset.phase = finished ? "result" : weighing() ? "amount" : "work";
    if (step) view.dataset.tool = step.tool;
    else delete view.dataset.tool;
    delete view.dataset.heating;
    const station = step ? stationNames[step.tool] : "电子秤";
    query(".kitchen-station").textContent = station;
    if (finished) {
      title.textContent = order.length === steps.length ? "工序完成" : "本轮练习结束";
      const completed = practice.findLastIndex(progress => progress.done);
      directions.textContent = completed === -1 ? "本轮尚未完成工序。"
        : `做到「${steps[completed].name}」 · ${stationNames[steps[completed].tool]}`;
      const shown = completed >= 0 ? steps[completed] : step;
      view.dataset.tool = shown.tool;
      query(".kitchen-station").textContent = stationNames[shown.tool];
      scene?.configure("events", shown.tool, [], { interactiveTool: false });
      if (completed >= 0) shown.ingredients.forEach(name => scene?.addPortion(name));
      view.hidden = false;
      controls.replaceChildren();
      materials.replaceChildren();
      actions.innerHTML = button("restart", "再练一轮", "primary");
    } else if (weighing()) {
      title.textContent = "称量练习";
      const props = recipe.amounts.map(item => ({ id: `amount:${item.id}`, name: item.name }));
      scene?.configure("amount", "", props);
      scene?.setSample(selected.name, amounts[selected.id]);
      materials.innerHTML = props.map(item => button(item.id, item.name)).join("");
      controls.innerHTML = button("minus", "− 减量") + button("plus", "＋ 加量") +
        (guided ? button("weigh", "称到目标") : "");
      actions.innerHTML = button("next", "开始第一步 →", "primary") +
        (guided ? "" : button("finish", "结束并评分"));
    } else {
      const progress = state();
      const props = step.ingredients.map((name, i) => ({ id: `portion:${i}`, name }));
      title.textContent = optionName(step, position);
      scene?.configure("events", step.tool, props, { burner: usesBurner(step), heated: usesHeat(step), interactiveTool: step.action !== "put" });
      for (const index of progress.loaded) {
        scene?.addPortion(step.ingredients[index]);
        scene?.markUsed(`portion:${index}`);
      }
      materials.innerHTML = props.map(item => button(item.id, item.name)).join("");
      const method = methodFor(step);
      controls.innerHTML = method ? button("perform", method.label, "primary") : "";
      actions.innerHTML = button("back", position === 0 ? "去称量" : "上一步") +
        (position < steps.length - 1 ? button("next", guided ? "下一步 →" : "下一步", "primary") :
          guided ? button("next", "完成练习", "primary") : "") +
        (guided ? "" : button("finish", "结束并评分", position === steps.length - 1 ? "primary" : ""));
    }
    refresh();
  }

  function go(index) {
    position = index;
    render();
    title.focus({ preventScroll: true });
  }

  function markDone() {
    state().done = true;
    order.push(current().id);
    status.textContent = guided && position < steps.length - 1 ?
      `完成！接下来是「${steps[position + 1].name}」。` : "这一步完成了。";
  }

  function add(index) {
    const step = current();
    const progress = state();
    if (!step.ingredients[index] || progress.loaded.has(index)) return;
    const name = step.ingredients[index];
    const id = `portion:${index}`;
    progress.loaded.add(index);
    scene?.motion(id, name);
    scene?.addPortion(name);
    scene?.markUsed(id);
    status.textContent = `已放入${name}。`;
    if (progress.loaded.size === step.ingredients.length && step.action === "put") markDone();
    refresh();
  }

  function perform(stroke) {
    const step = current();
    const progress = state();
    const method = step && methodFor(step);
    if (!method || progress.done) return;
    if (progress.loaded.size < step.ingredients.length) {
      status.textContent = "先把这一步的原料放到用具里。";
      return;
    }
    if (stroke && method.stroke && !acceptsStroke(method.stroke, stroke)) {
      status.textContent = method.hint;
      return;
    }
    if (usesHeat(step)) view.dataset.heating = "on";
    scene?.perform(step.action);
    if (++progress.moves >= (method.repetitions ?? 1)) markDone();
    else status.textContent = `${method.label} · ${progress.moves} 次`;
    refresh();
  }

  function weigh(value) {
    amounts[selected.id] = Math.min(selected.max, Math.max(0, value));
    scene?.setSample(selected.name, amounts[selected.id]);
    if (guided && inRange(selected) && targetAmount()) {
      status.textContent = `${selected.name}已称好。`;
      selected = targetAmount();
      scene?.setSample(selected.name, amounts[selected.id]);
    }
    refresh();
  }

  function finish() {
    finished = true;
    round = new AbortController();
    render();
    title.focus({ preventScroll: true });
    if (!guided) showExplorationResult(result, recipe, dishId, attempt, { amounts: { ...amounts }, steps: [...order] }, round.signal);
  }

  function interact(action, stroke) {
    if (action.startsWith("amount:") && weighing()) {
      selected = recipe.amounts.find(item => item.id === action.slice(7));
      scene?.setSample(selected.name, amounts[selected.id]);
      refresh();
    } else if (action.startsWith("portion:") && !finished && !weighing()) add(Number(action.slice(8)));
    else if (action === "station" || action === "gesture" || action === "perform") perform(typeof stroke === "object" ? stroke : undefined);
    else if (action === "plus" || action === "scale") {
      scene?.motion(`amount:${selected.id}`, selected.name);
      weigh(amounts[selected.id] + Math.max(1, Math.round(selected.target / 10)));
    } else if (action === "minus") weigh(amounts[selected.id] - Math.max(1, Math.round(selected.target / 10)));
    else if (action === "weigh") weigh(selected.target);
    else if (action === "back") go(position - 1);
    else if (action === "next" && (!guided || ready())) {
      if (position === steps.length - 1) finish();
      else go(position + 1);
    } else if (action === "finish") finish();
    else if (action === "recipe") {
      const card = document.querySelector("#recipe-card");
      card.open = true;
      card.querySelector("summary").focus();
    } else if (action === "restart") {
      round?.abort();
      for (const key of Object.keys(amounts)) amounts[key] = 0;
      for (const progress of practice) {
        progress.loaded.clear();
        progress.moves = 0;
        progress.done = false;
      }
      order.length = 0;
      attempt = uuid();
      finished = false;
      selected = recipe.amounts[0];
      result.replaceChildren();
      result.hidden = true;
      go(guided ? -1 : 0);
    }
  }

  menu.addEventListener("change", () => go(Number(menu.value)), { signal: events.signal });
  stage.addEventListener("click", event => {
    const action = event.target.closest("[data-action]")?.dataset.action;
    if (action) interact(action);
  }, { signal: events.signal });
  try {
    scene = createKitchenScene(view, interact, enableFallback);
    render();
  } catch {
    enableFallback();
  }
  title.focus({ preventScroll: true });
  return () => {
    events.abort();
    round?.abort();
    scene?.dispose();
    stage.classList.remove("game-immersive");
  };
}
