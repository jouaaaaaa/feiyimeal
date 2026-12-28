import { animateEntrance, esc, uuid } from "./common.js";
import { createKitchenTable } from "./kitchen-table.js";
import { stepProduct } from "./kitchen-art.js";
import { foodSprite, recipeDishSprite } from "./kitchen-sprites.js";
import { mountFreeKitchen } from "./free-kitchen.js";
import { showExplorationResult } from "./exploration-result.js";
import { HEAT_NAMES } from "./rules.js";
import { heatCue } from "./cooking-practice.js";
import { methodFor, stationNames } from "./workshop-tools.js";

const button = (action, label, extra = "") =>
  `<button type="button" class="button ${extra}" data-action="${action}">${esc(label)}</button>`;
const optionName = (step, i) => `${i + 1}. ${step.name}`;
const amountName = item => `${item.name} · ${item.target} ${item.unit ?? "克"}`;
const ingredient = ({ id, name }) => `<button class="cook-pantry-tile" type="button" data-table-drag="${id}" data-action="${id}">${foodSprite(name)}<span>${esc(name)}</span></button>`;

function acceptsStroke(stroke, { dx, dy }) {
  if (stroke === "side") return Math.abs(dx) >= Math.abs(dy);
  if (stroke === "up") return -dy > Math.abs(dx) * .66;
  return dy > Math.abs(dx) * .66;
}

export function mountKitchen(stage, dishId, recipe, mode, context) {
  if (mode !== "guided") return mountFreeKitchen(stage, dishId, recipe, { ...context, business: mode === "business" });
  const steps = recipe.workshop;
  const fresh = () => ({ loaded: new Set(), moves: 0, heat: 0, done: false });
  const practice = steps.map(fresh);
  let feedback;
  const amounts = Object.fromEntries(recipe.amounts.map(item => [item.id, 0]));
  const doneCount = () => practice.filter(p => p.done).length;
  const events = new AbortController();
  let position = -1;
  let selected = recipe.amounts[0];
  let scene;
  let finished = false;

  stage.classList.add("game-immersive", "guided-kitchen");
  stage.innerHTML = `<div class="kitchen-guide">
      <h2 tabindex="-1"></h2><progress data-course aria-label="练习进度" max="${steps.length + 1}"></progress>
      <p data-direction></p>
    </div>
    <div class="workshop-nav">
      <label><select class="input" aria-label="选择工序" data-step></select></label>
      <output data-overall></output>
    </div>
    <div class="kitchen-view">
      <span class="kitchen-station"></span>
      <output class="kitchen-counter"></output>
      <div class="practice-panel" hidden></div>
    </div>
    <div class="kitchen-interface">
      <div class="workshop-materials" aria-label="本步原料"></div>
      <div class="kitchen-controls"></div>
      <p class="kitchen-status small" role="status"></p>
      <div class="workshop-actions"></div>
      <section class="exploration-result" hidden></section>
    </div>`;

  const query = selector => stage.querySelector(selector);
  const view = query(".kitchen-view");
  const status = query(".kitchen-status");
  const controls = query(".kitchen-controls");
  const directions = query("[data-direction]");
  const counter = query(".kitchen-counter");
  const title = query("h2");
  const materials = query(".workshop-materials");
  const actions = query(".workshop-actions");
  const menu = query("[data-step]");
  const panel = query(".practice-panel");
  const result = query(".exploration-result");

  const current = () => steps[position];
  const state = () => practice[position];
  const weighing = () => position === -1;
  const inRange = item => Boolean(amounts[item.id]) && Math.abs(amounts[item.id] - item.target) <= item.tolerance;
  const targetAmount = () => recipe.amounts.find(item => !inRange(item));
  const ready = () => weighing() ? !targetAmount() : state()?.done;

  function refresh() {
    const pending = practice.findIndex(p => !p.done);
    const unlocked = targetAmount() ? -1 : pending === -1 ? steps.length : pending;
    menu.innerHTML = `<option value="-1"${position === -1 ? " selected" : ""}>称量练习${targetAmount() ? "" : " ✓"}</option>` +
      steps.map((step, index) => `<option value="${index}"${index === position ? " selected" : ""} ${index > unlocked ? "disabled" : ""}>${esc(optionName(step, index))}${practice[index].done ? " ✓" : ""}</option>`).join("");
    menu.disabled = finished;
    query("[data-overall]").textContent = `${doneCount()} / ${steps.length} 步完成`;
    query("[data-course]").value = doneCount() + Number(!targetAmount());
    if (finished) return;
    const next = query('[data-action="next"]');
    if (next) next.disabled = !ready();
    if (weighing()) {
      const { id, name, unit, max } = selected;
      counter.textContent = `${name} ${amounts[id]} ${unit ?? "克"}`;
      controls.querySelector('[data-action="minus"]').disabled = amounts[id] <= 0;
      controls.querySelector('[data-action="plus"]').disabled = amounts[id] >= max;
      directions.textContent = targetAmount() ? `调节用量，让指针落在绿色区间 · ${amountName(selected)}` : "原料称好了，开始第一步吧。";
      const slider = panel.querySelector("input");
      const low = Math.max(1, selected.target - selected.tolerance);
      const high = Math.min(max, selected.target + selected.tolerance);
      slider.max = max;
      slider.value = amounts[id];
      slider.setAttribute("aria-label", name + "用量");
      slider.style.setProperty("--low", low * 100 / max + "%");
      slider.style.setProperty("--high", high * 100 / max + "%");
      const delta = selected.target - amounts[id];
      panel.querySelector("output").textContent = `${low}–${high} ${unit ?? "克"} · ${inRange(selected) ? "✓ 合适" :
        (delta > 0 ? "还差 " : "多了 ") + Math.abs(delta) + " " + (unit ?? "克")}`;
      for (const item of recipe.amounts) {
        const option = materials.querySelector(`[data-action="amount:${item.id}"]`);
        option.setAttribute("aria-pressed", String(selected.id === item.id));
        option.lastElementChild.textContent = `${item.name} ${amounts[item.id]} / ${item.target} ${item.unit ?? "克"}${inRange(item) ? " ✓" : ""}`;
      }
      scene?.select(`amount:${id}`);
      return;
    }
    const step = current();
    const progress = state();
    const method = methodFor(step);
    const loading = progress.loaded.size < step.ingredients.length;
    const cue = heatCue(recipe, step);
    const needsHeat = cue && progress.heat !== cue.level;
    panel.hidden = !cue || loading || progress.done;
    if (!panel.hidden) {
      panel.querySelector("output").textContent = `${cue.hint} · 练习用${HEAT_NAMES[cue.level]}`;
      for (const b of panel.querySelectorAll("button")) {
        b.setAttribute("aria-pressed", String(b.dataset.action === "heat:" + progress.heat));
      }
    }
    const performButton = controls.querySelector('[data-action="perform"]');
    if (performButton) {
      performButton.disabled = loading || Boolean(needsHeat);
      performButton.hidden = progress.done;
    }
    directions.textContent = progress.done ? "已完成 · " + (stepProduct(dishId, position, recipe).join("、") || context.title)
      : loading ? `点选原料或拖到${stationNames[step.tool]}。`
        : needsHeat ? "先在台面上选择火候，再动手操作。"
        : `${method.hint}，也可点「${method.label}」。`;
    counter.textContent = loading || step.action === "put" || progress.done ?
      `${progress.loaded.size} / ${step.ingredients.length} 样原料` : `${progress.moves} / ${method.repetitions ?? 1} 次练习`;
    for (const [index, name] of step.ingredients.entries()) {
      const option = materials.querySelector(`[data-action="portion:${index}"]`);
      const added = progress.loaded.has(index);
      option.disabled = added;
      option.lastElementChild.textContent = added ? `${name} ✓` : name;
    }
  }

  function showProduct(index) {
    const products = stepProduct(dishId, index, recipe);
    delete view.dataset.heating;
    if (products.length) {
      scene.setFood(products.map(name => ({ name, action: steps[index].action })));
    } else {
      query(".kitchen-station").textContent = "成品 · " + context.title;
      scene.showDish(recipeDishSprite(dishId, context.title, recipe), context.title);
    }
  }

  function render() {
    const step = finished ? steps[steps.length - 1] : current();
    status.textContent = "";
    panel.hidden = true;
    panel.replaceChildren();
    result.hidden = !finished;
    query(".kitchen-interface").scrollTop = 0;
    counter.textContent = "";
    view.dataset.phase = finished ? "result" : weighing() ? "amount" : "work";
    if (step) view.dataset.tool = step.tool;
    else delete view.dataset.tool;
    delete view.dataset.heating;
    const station = step ? stationNames[step.tool] : "电子秤";
    query(".kitchen-station").textContent = station;
    if (finished) {
      title.textContent = doneCount() === steps.length ? "工序完成" : "本轮练习结束";
      const completed = practice.findLastIndex(progress => progress.done);
      directions.textContent = completed === -1 ? "本轮尚未完成工序。"
        : `做到「${steps[completed].name}」 · ${stationNames[steps[completed].tool]}`;
      const shown = completed >= 0 ? steps[completed] : step;
      view.dataset.tool = shown.tool;
      query(".kitchen-station").textContent = stationNames[shown.tool];
      scene.configure("events", shown.tool, false);
      if (completed >= 0) showProduct(completed);
      view.hidden = false;
      controls.replaceChildren();
      materials.replaceChildren();
      actions.innerHTML = button("restart", "再练一轮", "primary");
    } else if (weighing()) {
      title.textContent = "称量练习";
      panel.hidden = false;
      panel.innerHTML = '<output></output><input type="range" min="0" step="1">';
      const props = recipe.amounts.map(item => ({ id: `amount:${item.id}`, name: item.name }));
      scene.configure("amount", "");
      scene?.setSample(selected.name, amounts[selected.id]);
      materials.innerHTML = props.map(ingredient).join("");
      controls.innerHTML = button("minus", "− 减量") + button("plus", "＋ 加量") + button("weigh", "称到目标");
      actions.innerHTML = button("next", "开始第一步 →", "primary");
    } else {
      const progress = state();
      const props = step.ingredients.map((name, i) => ({ id: `portion:${i}`, name }));
      title.textContent = optionName(step, position);
      scene.configure("events", step.tool, step.action !== "put");
      if (progress.done) showProduct(position);
      else for (const index of progress.loaded) {
        scene?.addPortion(step.ingredients[index]);
      }
      if (heatCue(recipe, step)) {
        panel.innerHTML = '<output></output><div>' + [1, 2, 3].map(level =>
          button("heat:" + level, HEAT_NAMES[level])).join("") + '</div>';
        if (progress.heat) view.dataset.heating = "on";
      }
      materials.innerHTML = props.map(ingredient).join("");
      controls.innerHTML = step.action === "put" ? "" : button("perform", methodFor(step).label, "primary");
      actions.innerHTML = button("back", position === 0 ? "去称量" : "上一步") + button("redo", "重练本步") +
        button("next", position < steps.length - 1 ? "下一步 →" : "完成练习", "primary");
    }
    refresh();
  }

  function go(index) {
    position = index;
    render();
    animateEntrance(view, { duration: 185, distance: 4, opacity: .78 });
    title.focus({ preventScroll: true });
  }

  function markDone() {
    state().done = true;
    showProduct(position);
    status.textContent = position < steps.length - 1 ?
      `完成！接下来是「${steps[position + 1].name}」。` : "这一步完成了。";
  }

  function add(index) {
    const step = current();
    const progress = state();
    if (!step.ingredients[index] || progress.loaded.has(index)) return;
    const name = step.ingredients[index];
    progress.loaded.add(index);
    scene?.addPortion(name);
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
    const cue = heatCue(recipe, step);
    if (cue && progress.heat !== cue.level) {
      status.textContent = "调到" + HEAT_NAMES[cue.level] + "后再试。";
      return;
    }
    scene?.perform(step.action);
    if (++progress.moves >= (method.repetitions ?? 1)) markDone();
    else status.textContent = `${method.label} · ${progress.moves} 次`;
    refresh();
  }

  function weigh(value) {
    amounts[selected.id] = Math.min(selected.max, Math.max(0, value));
    scene?.setSample(selected.name, amounts[selected.id]);
    if (inRange(selected) && targetAmount()) {
      status.textContent = `${selected.name}已称好。`;
      selected = targetAmount();
      scene?.setSample(selected.name, amounts[selected.id]);
    }
    refresh();
  }

  function finish() {
    finished = true;
    render();
    feedback = new AbortController();
    showExplorationResult(result, recipe, dishId, uuid(), { amounts: { ...amounts }, steps: steps.map(step => step.id) }, feedback.signal);
    title.focus({ preventScroll: true });
  }

  function interact(action, stroke) {
    if (action.startsWith("amount:") && weighing()) {
      selected = recipe.amounts.find(item => item.id === action.slice(7));
      scene?.setSample(selected.name, amounts[selected.id]);
      refresh();
    } else if (action.startsWith("portion:") && !finished && !weighing()) add(Number(action.slice(8)));
    else if (action === "station" && weighing()) weigh(amounts[selected.id] + Math.max(1, Math.round(selected.target / 10)));
    else if ((action === "station" || action === "gesture" || action === "perform") && !weighing() && !finished) perform(stroke);
    else if (action === "plus" || action === "scale") {
      weigh(amounts[selected.id] + Math.max(1, Math.round(selected.target / 10)));
    } else if (action === "minus") weigh(amounts[selected.id] - Math.max(1, Math.round(selected.target / 10)));
    else if (action === "weigh") weigh(selected.target);
    else if (action.startsWith("heat:") && !finished && !weighing()) {
      const cue = heatCue(recipe, current());
      const level = Number(action.slice(5));
      state().heat = level;
      view.dataset.heating = "on";
      status.textContent = level === cue.level ? "火候合适，开始操作。" :
        `火候偏${level > cue.level ? "大" : "小"}，试试${HEAT_NAMES[cue.level]}。`;
      refresh();
    } else if (action === "redo") {
      practice[position] = fresh();
      go(position);
    } else if (action === "back") go(position - 1);
    else if (action === "next" && ready()) {
      if (position === steps.length - 1) finish();
      else go(position + 1);
    } else if (action === "restart") {
      for (const key of Object.keys(amounts)) amounts[key] = 0;
      feedback?.abort();
      result.replaceChildren();
      practice.forEach((_, index) => { practice[index] = fresh(); });
      finished = false;
      selected = recipe.amounts[0];
      go(-1);
    }
  }

  panel.addEventListener("input", event => {
    if (weighing() && event.target.type === "range") {
      amounts[selected.id] = event.target.valueAsNumber;
      scene.setSample(selected.name, amounts[selected.id]);
      refresh();
    }
  }, { signal: events.signal });
  panel.addEventListener("change", event => {
    if (weighing() && event.target.type === "range") weigh(event.target.valueAsNumber);
  }, { signal: events.signal });
  menu.addEventListener("change", () => go(Number(menu.value)), { signal: events.signal });
  stage.addEventListener("click", event => {
    const action = event.target.closest("[data-action]")?.dataset.action;
    if (action) interact(action);
  }, { signal: events.signal });
  scene = createKitchenTable(view, interact);
  render();
  title.focus({ preventScroll: true });
  return () => {
    feedback?.abort();
    events.abort();
    scene?.dispose();
    stage.classList.remove("game-immersive", "guided-kitchen");
  };
}
