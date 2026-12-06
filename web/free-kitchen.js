import { animateEntrance, esc, uuid } from "./common.js";
import { showExplorationResult } from "./exploration-result.js";
import { createKitchenScene } from "./kitchen-scene.js";
import { methodFor, stationNames, usesBurner, usesHeat } from "./workshop-tools.js";

const extraActions = {
  basket: ["boil"], board: ["cut", "mix"], bowl: ["mix"], claypot: ["simmer", "mix"],
  copperpot: ["boil", "simmer"], griddle: ["flip"], grill: ["bake", "flip"], mixbowl: ["mix", "knead"],
  oven: ["bake"], plate: ["mix"], saucepot: ["boil", "simmer"], skillet: ["fry", "flip"],
  steamer: ["steam"], stockpot: ["boil", "simmer", "mix"], wok: ["fry", "mix", "flip"],
};
const actionNames = {
  bake: "烤", boil: "煮", brush: "刷", cut: "切", dry: "摊晾", filter: "过滤",
  flip: "翻动", fry: "煎炸", grind: "磨", knead: "揉", mix: "拌", pound: "捶打",
  pour: "倒入", press: "压制", pull: "拉伸", roll: "擀", shake: "抖散", simmer: "炖煮", steam: "蒸", wrap: "包裹",
};

export function mountFreeKitchen(stage, dishId, recipe) {
  const steps = recipe.workshop;
  const tools = [...new Set([...steps.map(step => step.tool), "board", "wok", "stockpot", "bowl", "plate"])];
  const pantry = [...new Set([...steps.flatMap(step => step.ingredients), ...recipe.amounts.map(item => item.name)])];
  const stations = new Map(tools.map(tool => {
    const actions = [...new Set([...steps.filter(step => step.tool === tool).map(step => step.action),
      ...(extraActions[tool] ?? [])])].filter(action => action !== "put");
    return [tool, { portions: new Map(), actions, action: actions[0], heat: 0 }];
  }));
  const amounts = Object.fromEntries(recipe.amounts.map(item => [item.id, 0]));
  const completed = [];
  const events = new AbortController();
  let feedbackRequest;
  let served;
  let tool = tools[0];
  let scene;
  let selectedAmount = recipe.amounts[0];

  stage.classList.add("game-immersive", "free-kitchen");
  stage.innerHTML = `<div class="kitchen-guide">
      <div><h2 tabindex="-1">自由厨房</h2><p>取料、换工作台、处理食材，然后按自己的做法出餐。</p></div>
      <details class="free-recipe-tip"><summary>做法提示</summary>
        <ol>${steps.map(step => `<li>${esc(step.name)} · ${esc(stationNames[step.tool])}</li>`).join("")}</ol>
        <button class="text-link" type="button" data-free-action="recipe">打开菜谱</button>
      </details>
    </div>
    <div class="free-stations" role="group" aria-label="切换工作台">
      ${tools.map(key => `<button class="button" type="button" data-free-tool="${key}">${esc(stationNames[key])}</button>`).join("")}
      <button class="button" type="button" data-free-tool="scale">称量台</button>
    </div>
    <div class="kitchen-view">
      <div class="kitchen-pins" aria-label="台面上的用具和原料"></div>
      <span class="kitchen-station"></span>
      <output class="kitchen-counter"></output>
    </div>
    <div class="kitchen-interface">
      <div class="free-station-controls" data-free-controls></div>
      <section class="free-pantry" data-free-pantry aria-labelledby="free-pantry-title">
        <h3 id="free-pantry-title">食材架</h3>
        <div class="workshop-materials">${pantry.map((name, index) =>
          `<button class="button" type="button" data-free-ingredient="${index}">${esc(name)}</button>`).join("")}</div>
      </section>
      <div data-free-portions></div>
      <p class="kitchen-status small" data-free-status role="status"></p>
      <div class="workshop-actions free-service">
        <button class="button primary" type="button" data-free-action="serve">完成出餐</button>
        <button class="button" type="button" data-free-action="feedback" hidden>查看参考反馈</button>
        <button class="button" type="button" data-free-action="restart" hidden>再做一轮</button>
      </div>
    </div>
    <section class="exploration-result" aria-label="出餐参考反馈" tabindex="-1" hidden></section>`;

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

  function record(action) {
    const step = steps.find(entry => entry.tool === tool && entry.action === action &&
      !completed.includes(entry.id) && entry.ingredients.every(name => station().portions.has(name)));
    if (step) completed.push(step.id);
  }

  function availableHeat(key) {
    return stations.get(key).actions.some(action => usesHeat({ tool: key, action }));
  }

  function displayStock() {
    const portions = station()?.portions;
    query(".kitchen-counter").textContent = portions ?
      `${[...portions.values()].reduce((sum, groups) => sum + portionCount(groups), 0)} 份食材` :
      `${selectedAmount.name} ${amounts[selectedAmount.id]} ${selectedAmount.unit ?? "克"}`;
    query("[data-free-portions]").innerHTML = portions?.size ? `<h3>台面食材</h3><div class="free-portions">
      ${[...portions].flatMap(([name, groups]) => [...groups].map(([action, count]) => {
        const label = action ? `${name}（已${actionNames[action]}）` : name;
        return `<button type="button" class="button" data-free-remove="${pantry.indexOf(name)}" data-free-state="${esc(action)}"
          aria-label="移出一份${esc(label)}">${esc(label)} ×${count} <span aria-hidden="true">−</span></button>`;
      })).join("")}
    </div>` : "";
    const transfer = controls.querySelector('[data-free-action="transfer"]');
    if (transfer) transfer.disabled = !portions?.size;
    query('[data-free-action="serve"]').disabled = ![...stations.values()].some(item => item.portions.size);
  }

  function displayScene() {
    if (tool === "scale") {
      view.dataset.phase = "amount";
      delete view.dataset.tool;
      delete view.dataset.heating;
      scene?.configure("amount", "", []);
      scene?.setSample(selectedAmount.name, amounts[selectedAmount.id]);
      return;
    }
    view.dataset.phase = "work";
    view.dataset.tool = tool;
    if (availableHeat(tool)) view.dataset.heating = station().heat ? "on" : "off";
    else delete view.dataset.heating;
    const references = steps.filter(step => step.tool === tool).flatMap(step => step.ingredients);
    const props = [...new Set([...references, ...pantry])].slice(0, 5)
      .map(name => ({ id: `ingredient:${pantry.indexOf(name)}`, name }));
    scene?.configure("events", tool, props, {
      burner: station().actions.some(action => usesBurner({ tool, action })),
      heated: availableHeat(tool), manualHeat: true, interactiveTool: Boolean(station().action),
    });
    scene?.turn(station().heat, Boolean(station().heat));
    for (const [name, groups] of station().portions) {
      for (let i = 0; i < Math.min(portionCount(groups), 12); i++) scene?.addPortion(name);
    }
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
      const { actions, action, heat } = station();
      controls.innerHTML = `${actions.length ? `<label>处理方式<select class="input" data-free-method>
        ${actions.map(key => `<option value="${key}" ${action === key ? "selected" : ""}>${actionNames[key]}</option>`).join("")}
        </select></label><button class="button primary" type="button" data-free-action="perform">开始处理</button>` : ""}
        ${availableHeat(tool) ? `<label>火候<select class="input" data-free-heat>
          ${["关火", "小火", "中火", "大火"].map((name, i) => `<option value="${i}" ${heat === i ? "selected" : ""}>${name}</option>`).join("")}
        </select></label>` : ""}
        ${tools.length > 1 ? `<label>转移到<select class="input" data-free-transfer>
          ${[...tools].sort((a, b) => Number(b === "plate") - Number(a === "plate")).filter(key => key !== tool)
            .map(key => `<option value="${key}">${esc(stationNames[key])}</option>`).join("")}
          </select></label><button class="button" type="button" data-free-action="transfer">转移食材</button>` : ""}`;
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
    if (!name || !target) return;
    addPortions(target.portions, name, "", 1);
    scene?.motion(`ingredient:${index}`, name);
    scene?.addPortion(name);
    record("put");
    say(`已放入${name}。`);
    displayStock();
  }

  function remove(index, action) {
    const name = pantry[index];
    const portions = station()?.portions;
    const groups = portions?.get(name);
    const count = groups?.get(action);
    if (!count) return;
    if (count === 1) groups.delete(action);
    else groups.set(action, count - 1);
    if (!groups.size) portions.delete(name);
    displayScene();
    displayStock();
    say(`已移出一份${name}。`);
  }

  function transfer(from, to) {
    const source = stations.get(from)?.portions;
    if (!source?.size || from === to) return;
    const destination = stations.get(to).portions;
    for (const [name, groups] of source) {
      for (const [action, count] of groups) addPortions(destination, name, action, count);
    }
    source.clear();
    useTool(to);
    record("put");
    say(`食材已转到${stationNames[to]}。`);
  }

  function perform() {
    const action = station()?.action;
    if (!action) return;
    if (usesHeat({ tool, action }) && !station().heat) {
      say("工作台还没加热。调节火候后可以继续处理食材。");
      return;
    }
    scene?.perform(action);
    for (const [name, groups] of station().portions) station().portions.set(name, new Map([[action, portionCount(groups)]]));
    record(action);
    say(methodFor({ action, tool })?.label ?? actionNames[action]);
    displayStock();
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
    query('[data-free-action="feedback"]').hidden = false;
    query('[data-free-action="restart"]').hidden = false;
  }

  function interact(action) {
    if (action.startsWith("ingredient:")) add(Number(action.slice(11)));
    else if (["station", "gesture", "perform"].includes(action)) perform();
    else if (action === "transfer") transfer(tool, query("[data-free-transfer]").value);
    else if (action === "serve") serve();
    else if (action === "feedback" && served) {
      feedbackRequest?.abort();
      feedbackRequest = new AbortController();
      showExplorationResult(result, recipe, dishId, served.attempt, served.answers, feedbackRequest.signal);
      animateEntrance(result);
      result.focus();
    } else if (action === "recipe") {
      const card = document.querySelector("#recipe-card");
      if (card) {
        card.open = true;
        card.querySelector("summary").focus();
      }
    } else if (action === "restart") {
      feedbackRequest?.abort();
      served = undefined;
      for (const state of stations.values()) {
        state.portions.clear();
        state.heat = 0;
        state.action = state.actions[0];
      }
      for (const id of Object.keys(amounts)) amounts[id] = 0;
      completed.length = 0;
      tool = tools[0];
      selectedAmount = recipe.amounts[0];
      result.hidden = true;
      query('[data-free-action="feedback"]').hidden = query('[data-free-action="restart"]').hidden = true;
      render();
      say("已开始新一轮。");
    }
  }

  stage.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    const { freeAction, freeTool, freeIngredient, freeRemove, freeState } = button.dataset;
    if (freeTool) useTool(freeTool);
    else if (freeIngredient !== undefined) add(Number(freeIngredient));
    else if (freeRemove !== undefined) remove(Number(freeRemove), freeState);
    else if (freeAction) interact(freeAction);
  }, { signal: events.signal });
  stage.addEventListener("change", event => {
    if (event.target.matches("[data-free-method]")) station().action = event.target.value;
    else if (event.target.matches("[data-free-heat]")) {
      const heat = Number(event.target.value);
      station().heat = heat;
      scene?.turn(heat, Boolean(heat));
      view.dataset.heating = heat ? "on" : "off";
    } else if (event.target.matches("[data-free-weigh]")) {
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
  const fallback = () => {
    scene?.dispose();
    scene = undefined;
    view.classList.add("kitchen-no-3d");
    view.dataset.renderer = "controls";
  };
  try {
    scene = createKitchenScene(view, interact, fallback);
  } catch {
    fallback();
  }
  render();
  query("h2").focus({ preventScroll: true });
  return () => {
    events.abort();
    feedbackRequest?.abort();
    scene?.dispose();
    stage.classList.remove("game-immersive", "free-kitchen");
  };
}
