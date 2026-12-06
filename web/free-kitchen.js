import { animateEntrance, esc, uuid } from "./common.js";
import { showExplorationResult } from "./exploration-result.js";
import { createKitchenTable } from "./kitchen-table.js";
import { pantryTile, recipeDishSprite, toolSprite } from "./kitchen-sprites.js";
import { mountKitchenShop } from "./kitchen-shop.js";
import { methodFor, stationNames, usesHeat } from "./workshop-tools.js";

const extraActions = {
  basket: ["boil"], board: ["cut", "mix"], bowl: ["mix"], claypot: ["simmer", "mix"],
  copperpot: ["boil", "simmer"], griddle: ["flip"], grill: ["bake", "flip"], mixbowl: ["mix", "knead"],
  oven: ["bake"], plate: ["mix"], saucepot: ["boil", "simmer"], skillet: ["fry", "flip"],
  steamer: ["steam"], stockpot: ["boil", "simmer", "mix"], wok: ["fry", "mix", "flip"],
};
const actionNames = {
  bake: "烤", boil: "煮", brush: "刷", cut: "切", dry: "摊晾", filter: "过滤",
  flip: "翻动", fry: "煎炸", grind: "磨", knead: "揉", mix: "拌", pound: "捶打",
  pour: "倒入", press: "压制", pull: "拉伸", put: "装入", roll: "擀", shake: "抖散", simmer: "炖煮", steam: "蒸", wrap: "包裹",
};

export function mountFreeKitchen(stage, dishId, recipe, { title, user, business = false } = {}) {
  const steps = recipe.workshop;
  const tools = [...new Set(["board", ...steps.map(step => step.tool), "wok", "stockpot", "bowl", "plate"])];
  const pantry = [...new Set([...recipe.amounts.map(item => item.name), ...steps.flatMap(step => step.ingredients)])];
  const stations = new Map(tools.map(tool => {
    const actions = [...new Set([...steps.filter(step => step.tool === tool).map(step => step.action),
      ...(extraActions[tool] ?? [])])].filter(action => action !== "put");
    return [tool, { portions: new Map(), actions, action: actions[0], heat: 0, job: undefined }];
  }));
  const amounts = Object.fromEntries(recipe.amounts.map(item => [item.id, 0]));
  const completed = [];
  const events = new AbortController();
  let feedbackRequest;
  let served;
  let tool = tools[0];
  let scene;
  let shop;
  let selectedAmount = recipe.amounts[0];

  stage.classList.add("game-immersive", "free-kitchen");
  stage.innerHTML = `<div class="kitchen-guide">
      <div><h2 tabindex="-1">${business ? "工坊营业" : "自由厨房"}</h2><p>点按或拖入食材。在台面点按或划动处理，做好后拖到盘里。</p></div>
      <details class="free-recipe-tip"><summary>做法提示</summary>
        <div class="cook-tip-content">
          <p>点按或拖入食材。划动台面处理，拖到另一张工作台换台，点盘子装盘。</p>
          <ul>${recipe.amounts.map(item => `<li>${esc(item.name)} ${esc(item.target)} ${esc(item.unit ?? "克")}</li>`).join("")}</ul>
          <ol>${steps.map(step => `<li>${esc(step.name)} · ${esc(stationNames[step.tool])}</li>`).join("")}</ol>
        </div>
      </details>
    </div>
    <div class="free-stations" role="group" aria-label="切换工作台">
      ${[...tools, "scale"].map(key => `<button class="cook-station-tile" type="button" data-free-tool="${key}">
        ${toolSprite(key)}<span>${esc(stationNames[key] ?? "称量台")}</span><small data-station-count hidden></small></button>`).join("")}
    </div>
    <div class="cook-workbench">
    <div class="kitchen-view">
      <span class="kitchen-station"></span>
      <output class="kitchen-counter"></output>
      <button class="cook-heat-toggle" type="button" data-free-action="heat" aria-pressed="false" hidden>开中火</button>
      <div class="free-station-controls" data-free-controls></div>
      <p class="kitchen-status small" data-free-status role="status"></p>
    </div>
    <aside class="cook-side">
      ${business ? '<section class="kitchen-shop" data-kitchen-shop aria-label="工坊营业"></section>' : ""}
      <section class="free-pantry" data-free-pantry aria-labelledby="free-pantry-title">
        <h3 id="free-pantry-title">食材架</h3>
        <div class="cook-pantry-grid">${pantry.map(pantryTile).join("")}</div>
      </section>
      ${business ? "" : `<div class="free-service" data-cook-served hidden>
        <div class="cook-served" data-cook-art></div>
        <button class="button" type="button" data-free-action="feedback" hidden>查看参考反馈</button>
        <button class="button" type="button" data-free-action="restart" hidden>再做一轮</button>
      </div>`}
    </aside></div>
    <dialog class="action-dialog cook-feedback" aria-label="出餐参考反馈">
      <form method="dialog"><button class="button">返回厨房</button></form>
      <section class="exploration-result" tabindex="-1" hidden></section>
    </dialog>`;

  const query = selector => stage.querySelector(selector);
  const view = query(".kitchen-view");
  const controls = query("[data-free-controls]");
  const status = query("[data-free-status]");
  const result = query(".exploration-result");
  const station = () => stations.get(tool);
  const say = message => { status.textContent = message; };
  const portionCount = groups => [...groups.values()].reduce((sum, count) => sum + count, 0);

  function addPortions(portions, name, action, count) {
    const groups = portions.get(name) ?? new Map();
    groups.set(action, (groups.get(action) ?? 0) + count);
    portions.set(name, groups);
  }

  function record(action, key = tool) {
    const step = steps.find(entry => entry.tool === key && entry.action === action &&
      !completed.includes(entry.id) && entry.ingredients.every(name => stations.get(key).portions.has(name)));
    if (step) completed.push(step.id);
  }

  function availableHeat(key) {
    return stations.get(key).actions.some(action => usesHeat({ tool: key, action }));
  }

  function displayStock(enter = false) {
    const portions = station()?.portions;
    query(".kitchen-counter").textContent = portions ?
      `${[...portions.values()].reduce((sum, groups) => sum + portionCount(groups), 0)} 份食材` :
      `${selectedAmount.name} ${amounts[selectedAmount.id]} ${selectedAmount.unit ?? "克"}`;
    if (portions) {
      const groups = [...portions].flatMap(([name, byAction]) => [...byAction].map(([action, count]) => ({ name, action, count })));
      const extras = groups.flatMap(entry => Array.from({ length: Math.min(entry.count - 1, 3) }, () => entry));
      scene.setFood([...groups, ...extras], enter);
    }
    for (const button of stage.querySelectorAll("[data-free-tool]")) {
      const current = stations.get(button.dataset.freeTool);
      const indicator = button.querySelector("[data-station-count]");
      const count = current?.portions.size ?? 0;
      indicator.hidden = !count;
      indicator.textContent = current?.job ? "…" : count;
    }
    shop?.updatePlate();
    scene.refreshTargets();
  }

  function displayScene() {
    const heatToggle = query('[data-free-action="heat"]');
    heatToggle.hidden = tool === "scale" || !availableHeat(tool);
    if (tool === "scale") {
      view.dataset.phase = "amount";
      delete view.dataset.tool;
      delete view.dataset.heating;
      view.classList.remove("cook-processing");
      scene.configure("amount", "", false);
      scene?.setSample(selectedAmount.name, amounts[selectedAmount.id]);
      return;
    }
    view.dataset.phase = "work";
    view.dataset.tool = tool;
    if (availableHeat(tool)) view.dataset.heating = station().heat ? "on" : "off";
    else delete view.dataset.heating;
    heatToggle.setAttribute("aria-pressed", String(Boolean(station().heat)));
    heatToggle.textContent = heatName(station().heat);
    scene.configure("events", tool, Boolean(station().action));
    view.classList.toggle("cook-processing", Boolean(station().job));
  }

  function render() {
    for (const button of stage.querySelectorAll("[data-free-tool]")) {
      button.setAttribute("aria-pressed", String(button.dataset.freeTool === tool));
    }
    query(".kitchen-station").textContent = tool === "scale" ? "电子秤" : stationNames[tool];
    query("[data-free-pantry]").hidden = tool === "scale";
    if (tool === "scale") {
      controls.innerHTML = `<label>原料<select class="input" data-free-weigh>
        ${recipe.amounts.map(item => `<option value="${esc(item.id)}" ${selectedAmount.id === item.id ? "selected" : ""}>${esc(item.name)}</option>`).join("")}
      </select></label>
      <label>用量（${esc(selectedAmount.unit ?? "克")}）<input type="number" class="input" data-free-amount
        min="0" max="${selectedAmount.max}" step="1" value="${amounts[selectedAmount.id]}"></label>`;
    } else {
      const { actions, action } = station();
      controls.innerHTML = actions.length > 1 ? `<fieldset aria-label="处理方式">
        ${actions.map(key => `<button class="button" type="button" data-free-method="${key}" aria-pressed="${action === key}">${actionNames[key]}</button>`).join("")}
        </fieldset>` : "";
    }
    displayScene();
    displayStock();
  }

  function useTool(next) {
    if (tool === next) return;
    tool = next;
    render();
    animateEntrance(controls, { distance: 4, duration: 180 });
  }

  function add(index) {
    const name = pantry[index];
    const target = station();
    if (!name || !target || (tool === "plate" && shop?.isSelling())) return;
    addPortions(target.portions, name, "", 1);
    record("put");
    say(`已放入${name}。`);
    displayStock(true);
  }

  function remove(piece) {
    const target = station();
    if (!target || (tool === "plate" && shop?.isSelling())) return;
    const portions = target.portions;
    if (piece) {
      const { name, action } = piece;
      const groups = portions.get(name);
      const count = groups?.get(action);
      if (!count) return;
      if (count === 1) groups.delete(action);
      else groups.set(action, count - 1);
      if (!groups.size) portions.delete(name);
    } else portions.clear();
    if (!portions.size) {
      stopJob(station());
      view.classList.remove("cook-processing");
    }
    displayStock();
    say(piece ? `已移出一份${piece.name}。` : "已清理台面。");
  }

  function transfer(from, to) {
    const source = stations.get(from)?.portions;
    if (!source?.size || from === to || ([from, to].includes("plate") && shop?.isSelling())) return;
    const destination = stations.get(to).portions;
    for (const [name, groups] of source) {
      for (const [action, count] of groups) addPortions(destination, name, action, count);
    }
    stopJob(stations.get(from));
    source.clear();
    useTool(to);
    record("put");
    say(`食材已转到${stationNames[to]}。`);
  }

  function stopJob(target) {
    clearTimeout(target.job);
    target.job = undefined;
  }

  function perform() {
    const target = station();
    const action = target?.action;
    if (!action || target.job || (tool === "plate" && shop?.isSelling())) return;
    if (!target.portions.size) {
      say("先从食材架取料。");
      return;
    }
    const key = tool;
    const heated = usesHeat({ tool: key, action });
    if (heated && !target.heat) {
      say("工作台还没加热。调节火候后可以继续处理食材。");
      return;
    }
    scene?.perform(action);
    function finish() {
      target.job = undefined;
      for (const [name, groups] of target.portions) target.portions.set(name, new Map([[action, portionCount(groups)]]));
      record(action, key);
      if (key === tool) {
        view.classList.remove("cook-processing");
        say(`${actionNames[action]}好了。`);
      }
      displayStock();
    }
    if (heated) {
      target.job = setTimeout(finish, 1500 - target.heat * 250);
      view.classList.add("cook-processing");
      say(`正在${actionNames[action]}。可以继续到其他工作台备料。`);
      displayStock();
    } else finish();
  }

  function serve() {
    const source = station()?.portions.size ? tool : tools.find(key => stations.get(key).portions.size);
    if (!source) return;
    if (source !== "plate") transfer(source, "plate");
    else useTool("plate");
    feedbackRequest?.abort();
    result.hidden = true;
    served = { attempt: uuid(), answers: { amounts: { ...amounts }, steps: [...completed] } };
    say("已出餐。可以查看参考反馈，或继续调整这道菜。");
    query("[data-cook-served]").hidden = false;
    const preview = query("[data-cook-art]");
    preview.innerHTML = `<div>${recipeDishSprite(dishId, title, recipe)}</div><span>成品参考 · ${esc(title)}</span>`;
    query('[data-free-action="feedback"]').hidden = false;
    query('[data-free-action="restart"]').hidden = false;
  }

  function interact(action, target) {
    if (action.startsWith("ingredient:")) add(Number(action.slice(11)));
    else if (["station", "gesture"].includes(action)) perform();
    else if (action === "plate") {
      if (tool !== "plate") transfer(tool, "plate");
      else if (shop) shop.sell();
      else serve();
    } else if (action === "handoff") transfer(tool, target);
    else if (action === "waste") remove(target);
    else if (action === "heat") setHeat((station().heat + 1) % 4);
    else if (action === "feedback" && served) {
      feedbackRequest?.abort();
      feedbackRequest = new AbortController();
      showExplorationResult(result, recipe, dishId, served.attempt, served.answers, feedbackRequest.signal);
      if (!result.parentElement.open) result.parentElement.showModal();
      animateEntrance(result);
      result.focus();
    } else if (action === "restart") reset();
  }

  const heatName = heat => ["火候 · 关", "火候 · 小", "火候 · 中", "火候 · 大"][heat];

  function reset() {
    feedbackRequest?.abort();
    served = undefined;
    for (const state of stations.values()) {
      stopJob(state);
      state.portions.clear();
      state.heat = 0;
      state.action = state.actions[0];
    }
    for (const id of Object.keys(amounts)) amounts[id] = 0;
    completed.length = 0;
    tool = tools[0];
    selectedAmount = recipe.amounts[0];
    result.hidden = true;
    for (const control of stage.querySelectorAll('[data-free-action="feedback"], [data-free-action="restart"], [data-cook-served]')) control.hidden = true;
    render();
    say("已开始新一轮。");
  }

  function setHeat(heat) {
    station().heat = heat;
    const toggle = query('[data-free-action="heat"]');
    toggle.setAttribute("aria-pressed", String(Boolean(heat)));
    toggle.textContent = heatName(heat);
    view.dataset.heating = heat ? "on" : "off";
    if (!heat) {
      stopJob(station());
      view.classList.remove("cook-processing");
      displayStock();
    }
  }

  stage.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    const { freeAction, freeTool, freeIngredient, freeMethod } = button.dataset;
    if (freeTool && event.shiftKey && freeTool !== "scale") transfer(tool, freeTool);
    else if (freeTool) useTool(freeTool);
    else if (freeIngredient !== undefined) add(Number(freeIngredient));
    else if (freeMethod) {
      station().action = freeMethod;
      for (const control of controls.querySelectorAll("[data-free-method]")) control.setAttribute("aria-pressed", String(control === button));
      say(methodFor({ action: freeMethod, tool })?.hint ?? actionNames[freeMethod]);
    }
    else if (freeAction) interact(freeAction);
  }, { signal: events.signal });
  stage.addEventListener("change", event => {
    if (event.target.matches("[data-free-weigh]")) {
      selectedAmount = recipe.amounts.find(item => item.id === event.target.value);
      render();
      query("[data-free-weigh]").focus();
    }
  }, { signal: events.signal });
  stage.addEventListener("input", event => {
    if (!event.target.matches("[data-free-amount]") || !event.target.validity.valid) return;
    amounts[selectedAmount.id] = event.target.valueAsNumber || 0;
    scene?.setSample(selectedAmount.name, amounts[selectedAmount.id]);
    displayStock();
  }, { signal: events.signal });
  scene = createKitchenTable(view, interact, { transfer: true, sell: business, canDeliver: () => !shop || shop.canSell() });
  if (business) shop = mountKitchenShop(query("[data-kitchen-shop]"), {
    dishId, title, recipe, user, methods: actionNames, onStart: reset,
    readPlate: () => [...stations.get("plate").portions].flatMap(([name, groups]) =>
      [...groups.keys()].map(action => [name, action])),
    onStation(order) {
      stations.get(order.tool).action = order.action;
      tool = order.tool;
      render();
      view.querySelector("[data-cook-target]").focus();
    },
    onPaid() {
      stations.get("plate").portions.clear();
      displayStock();
    },
    onUpdate() { scene.refreshTargets(); },
  });
  render();
  query("h2").focus({ preventScroll: true });
  return () => {
    events.abort();
    feedbackRequest?.abort();
    for (const state of stations.values()) stopJob(state);
    shop?.dispose();
    scene?.dispose();
    stage.classList.remove("game-immersive", "free-kitchen");
  };
}
