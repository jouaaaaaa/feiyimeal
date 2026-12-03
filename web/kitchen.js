import { esc, uuid } from "./common.js";
import { createKitchenScene, stationNames } from "./kitchen-scene.js";
import { HEAT_NAMES } from "./rules.js";
import { showExplorationResult } from "./exploration-result.js";

const stations = ["amount", "prep", "cook", "serve"];
const names = { amount: "称量", prep: "处理食材", cook: "烹调", serve: "装盘" };
const advance = { amount: "去处理食材 →", prep: "去烹调 →" };
const gestures = {
  cut: ["落刀", "在砧板上的食材处往下划 ↓"],
  press: ["揉压", "在备料台上横划 ↔"],
  mix: ["拌料", "沿备料碗横划 ↔"],
  flip: ["翻炒", "沿锅面往上划 ↑"],
  stir: ["翻拌", "沿锅面横划 ↔"],
  brush: ["刷面", "在烤盘前横划 ↔"],
  cover: ["合上蒸盖", "在蒸笼前横划 ↔"],
};
const coarseAmount = item => Math.max(1, Math.min(item.tolerance || 1, Math.round(item.target / 4)));
const legacyStations = { luosifen: "pot", guilin: "pot", lanzhou: "pot", fensi: "pot", xiaolong: "steam", shaobing: "oven", shaxian: "pot", duck: "oven", mooncake: "oven", dezhou: "pot" };

export function mountKitchen(stage, dishId, recipe, mode) {
  const guided = mode === "guided";
  const station = recipe.station ?? legacyStations[dishId] ?? "wok";
  const isPrep = station === "prep";
  stage.classList.add("game-immersive");
  stage.innerHTML = `<div class="kitchen-guide">
      <h2 tabindex="-1"></h2><p data-direction></p>
      <button type="button" class="text-link kitchen-recipe-link">查看菜谱</button>
    </div>
    <nav class="kitchen-stations" aria-label="厨房工作台"></nav>
    <div class="kitchen-view">
      <div class="kitchen-pins" aria-label="厨房里的可操作物件"></div>
      <span class="kitchen-station"></span>
      <div class="kitchen-bubble" data-scene-label hidden></div>
      <output class="kitchen-counter" aria-live="off"></output>
    </div>
    <div class="kitchen-interface">
      <div class="kitchen-controls"></div>
      <p class="kitchen-status small" role="status"></p>
    </div>
    <section class="exploration-result" aria-label="练习结算" hidden></section>`;

  const view = stage.querySelector(".kitchen-view");
  const pins = stage.querySelector(".kitchen-pins");
  const status = stage.querySelector(".kitchen-status");
  const controls = stage.querySelector(".kitchen-controls");
  const direction = stage.querySelector("[data-direction]");
  const counter = stage.querySelector(".kitchen-counter");
  const title = stage.querySelector("h2");
  const nav = stage.querySelector(".kitchen-stations");
  const result = stage.querySelector(".exploration-result");
  const applianceName = stationNames[station] ?? "工作台";
  const amounts = new Map(recipe.amounts.map(item => [item.id, 0]));
  const added = [];
  const actions = [];
  let prepMoves = 0;
  const practiced = new Set();
  const cuttable = recipe.amounts.find(item => /肉|鱼|姜|葱|蒜|豆腐|笋|菜|芋|萝卜/.test(item.name));
  const order = recipe.seasonings;
  let active = "amount";
  let picked = recipe.amounts[0];
  let heating = false;
  let fireLevel = 2;
  let usedHeat = false;
  const heater = station === "oven" ? ["启动烤箱", "关闭烤箱"] :
    station === "steam" ? ["开始加热蒸笼", "关闭蒸笼加热"] : ["开火", "关火"];
  const hasFlame = station === "wok" || station === "pot";
  const finish = ({ wok: "flip", oven: "brush", steam: "cover", prep: "press" }[station] ?? "stir");
  let plated = false;
  let scene;

  const events = new AbortController();

  function amountLabel(item) {
    return `${item.name} ${item.target} ${item.unit ?? "克"}`;
  }

  function prepGesture() {
    return ["oven", "steam", "prep"].includes(station) ? "press" : cuttable ? "cut" : "mix";
  }

  function portion(id) {
    const action = order.findIndex(item => item.id === id);
    const matched = recipe.amounts.find(item => order[action]?.name.includes(item.name));
    return (matched ?? recipe.amounts[action % recipe.amounts.length]).name;
  }

  function nextIngredient() {
    return recipe.amounts.find(item => amounts.get(item.id) !== item.target);
  }

  function goalReached() {
    if (active === "amount") return !nextIngredient();
    if (active === "cook") return Boolean(added.length) &&
      (!guided || added.length === order.length && practiced.has("finish"));
    return practiced.has(active);
  }

  function button(id, text, extra = "") {
    return `<button type="button" class="button ${extra}" data-action="${esc(id)}">${esc(text)}</button>`;
  }

  function fallbackScene() {
    const methods = {};
    for (const method of ["select", "setSample", "motion", "addPortion", "stirCook", "turn", "serve", "skillMove", "dispose"]) {
      methods[method] = () => {};
    }
    return {
      ...methods,
      configure(kind, _, items) {
        const marker = kind === "amount" ? { id: "scale", name: "电子秤加量" }
          : null;
        pins.innerHTML = [...items, ...(marker ? [marker] : [])].map(item => button(item.id, item.name)).join("");
      },
      skill() { pins.replaceChildren(); },
      markUsed(id) { pins.querySelector(`[data-action="${CSS.escape(id)}"]`)?.setAttribute("disabled", ""); },
      setLabel(text) {
        const bubble = view.querySelector("[data-scene-label]");
        bubble.hidden = !text;
        bubble.textContent = text;
      },
    };
  }

  function enableFallback() {
    scene?.dispose();
    scene = fallbackScene();
    view.classList.add("kitchen-no-3d");
    render();
  }

  function guideText() {
    if (active === "amount") {
      const next = amounts.get(picked.id) === picked.target ? nextIngredient() : picked;
      return guided ? next
        ? `先称 ${amountLabel(next)}。点食材碗，再点电子秤或用「称到目标」。`
        : "用量已经称好，可以开始处理食材。"
        : "选择食材碗，拖到秤上或点加减。对照菜谱也可以自己试配。";
    }
    if (active === "prep") {
      const [name, action] = gestures[prepGesture()];
      return practiced.has("prep") ? `已完成${name}，可以去烹调。`
        : `${action}，或点「做一次${name}」。`;
    }
    if (active === "cook") {
      const next = order[added.length];
      const [name, action] = gestures[finish];
      if (!guided) return `可以直接点操作，或把食材拖到${applianceName}。下料后${action.replace(/\s[↑↔]$/, "")}，也可以点「${name}」。`;
      const heatHint = !isPrep && !usedHeat && !heating ? `可点「${heater[0]}」观察加热效果。 ` : "";
      if (next) return `${heatHint}下一项 · ${next.name}。点亮起的操作，或拖到${applianceName}。`;
      return practiced.has("finish") ? "下料和手法练习已经完成，可以盛盘。"
        : `${heatHint}下料已完成。${action}，或点「${name}」收尾。`;
    }
    return guided ? "已完成操作演练。实做火力和时间请参考菜谱。" : "已把这轮的食材盛盘，下方可以查看得分和改进建议。";
  }

  function refresh() {
    direction.textContent = guideText();
    const next = controls.querySelector('[data-action="next"]');
    if (next) next.disabled = guided && !goalReached();
    if (active === "amount") {
      const value = amounts.get(picked.id);
      counter.textContent = `${value} ${picked.unit ?? "克"}`;
      scene.setLabel(picked.name);
      scene.select(picked.id);
      scene.setSample(picked.name, value);
      controls.querySelector('[data-action="minus"]').disabled = value === 0;
      controls.querySelector('[data-action="plus"]').disabled = value >= Math.max(picked.target, picked.max);
      const exact = controls.querySelector('[data-action="weigh"]');
      if (exact) exact.disabled = value === picked.target;
    } else if (active === "cook") {
      const count = actions.length;
      counter.textContent = `${count} / ${order.length} 项`;
      scene.turn(heating ? fireLevel : 0, heating);
      const nextAction = guided ? order[added.length] : undefined;
      scene.select(nextAction?.id);
      const action = controls.querySelector('[data-action="guided-cook"]');
      if (action) {
        action.disabled = !nextAction;
        action.textContent = nextAction ? `操作 · ${nextAction.name}` : "下料完成";
      }
      const heat = controls.querySelector('[data-action="heat-toggle"]');
      if (heat) {
        heat.textContent = heater[Number(heating)];
        heat.setAttribute("aria-pressed", heating);
      }
      const fire = controls.querySelector("[data-fire-level]");
      if (fire) {
        fire.disabled = !heating;
        fire.value = String(fireLevel);
      }
      controls.querySelector('[data-action="cook-technique"]').disabled = !added.length;
      controls.querySelector('[data-action="plate"]').disabled = !goalReached();
      if (!isPrep) view.dataset.heating = heating ? "on" : "off";
    }
  }

  function render() {
    status.textContent = "";
    title.textContent = guided ? `第 ${stations.indexOf(active) + 1} 步 · ${names[active]}` : names[active];
    nav.innerHTML = stations.map((id, index) => {
      const current = id === active;
      return guided || plated || id === "serve" ? `<span${current ? ' aria-current="step"' : ""}>${index + 1}. ${names[id]}</span>`
        : `<button type="button" aria-pressed="${current}" data-action="station:${id}">${names[id]}</button>`;
    }).join("");
    view.dataset.phase = active;
    delete view.dataset.heating;
    stage.querySelector(".kitchen-station").textContent = ["amount", "prep"].includes(active) ? "备料台" : active === "serve" ? "出菜口" : applianceName;
    counter.textContent = "";
    let buttons = "";
    if (active === "amount") {
      scene.configure("amount", station, recipe.amounts);
      buttons = button("minus", "减量") + button("plus", "加量") + (guided ? button("weigh", "称到目标") : "");
    } else if (active === "cook") {
      scene.configure("events", station, order);
      for (const id of added) {
        scene.addPortion(portion(id));
        if (guided) scene.markUsed(id);
      }
      if (!isPrep) buttons += button("heat-toggle", heater[Number(heating)]);
      if (hasFlame) buttons += `<label class="kitchen-fire">火力（演练）
        <select class="input" data-fire-level>${[1, 2, 3].map(level =>
          `<option value="${level}">${HEAT_NAMES[level]}</option>`).join("")}</select></label>`;
      if (guided) buttons += button("guided-cook", "");
      else buttons += button("clear-pot", "清锅重来");
      buttons += button("cook-technique", gestures[finish][0]) + button("plate", guided ? "盛盘" : "盛盘并评分", "primary");
    } else if (active === "serve") {
      scene.serve(added.map(portion), station === "oven");
      buttons = button("restart", "再做一次", "primary");
    } else {
      scene.configure("events", station, []);
      scene.skill(prepGesture(), (cuttable ?? recipe.amounts[0]).name);
      for (let i = 0; i < prepMoves; i++) scene.skillMove(true);
      buttons = button("gesture", `做一次${gestures[prepGesture()][0]}`);
    }
    if (active !== "amount" && !plated) buttons += button("back", "上一步");
    if (advance[active]) buttons += button("next", advance[active], "primary");
    controls.innerHTML = buttons;
    refresh();
  }

  function jump(id) {
    if (id === active) return;
    active = id;
    if (guided && active === "amount") picked = nextIngredient() ?? picked;
    render();
    title.focus({ preventScroll: true });
  }

  function changeAmount(direction) {
    const value = amounts.get(picked.id);
    const step = coarseAmount(picked);
    const remaining = (picked.target - value) * direction;
    weigh(value + direction * (guided && remaining > 0 ? Math.min(step, remaining) : step));
  }

  function weigh(value) {
    const current = amounts.get(picked.id);
    const next = Math.min(Math.max(picked.max, picked.target), Math.max(0, value));
    amounts.set(picked.id, next);
    if (next > current) scene.motion(picked.id, picked.name);
    if (guided && next === picked.target) picked = nextIngredient() ?? picked;
    refresh();
  }

  function interact(id, vector) {
    if (active === "amount") {
      if (id === "scale") changeAmount(1);
      else {
        const item = recipe.amounts.find(candidate => candidate.id === id);
        if (!item) return;
        const shouldWeigh = vector || item === picked;
        picked = item;
        if (shouldWeigh) changeAmount(1);
        else refresh();
      }
    } else if (active === "cook") {
      if (id === "station" || id === "gesture") {
        tryTechnique(finish, vector, "finish");
        return;
      }
      if (id === "heat-toggle") {
        heating = !heating;
        if (heating && added.length) usedHeat = true;
        refresh();
        status.textContent = heating ? "设备已开启（模拟）" : "设备已关闭";
        return;
      }
      const item = order.find(candidate => candidate.id === id);
      if (!item) return;
      if (guided && item !== order[added.length]) {
        status.textContent = `先做「${order[added.length]?.name ?? "下一步"}」。`;
        return;
      }
      if (!actions.includes(id)) {
        practiced.delete("finish");
        actions.push(id);
      }
      if (added.length < 12) added.push(id);
      else if (!added.includes(id)) added[added.length - 1] = id;
      if (heating) usedHeat = true;
      scene.motion(id, portion(id));
      scene.addPortion(portion(id));
      if (guided) scene.markUsed(id);
      status.textContent = `已操作 · ${item.name}`;
      refresh();
    } else if (active === "prep" && id === "gesture") {
      tryTechnique(prepGesture(), vector, "prep");
    }
  }

  function tryTechnique(kind, vector, step) {
    if (step === "finish" && !added.length) {
      status.textContent = "先加一项食材，再操作锅里的食材。";
      return;
    }
    const horizontal = !["cut", "flip"].includes(kind);
    const accepted = !vector || typeof vector === "boolean" ||
      (horizontal ? Math.abs(vector.dx) > Math.abs(vector.dy) :
        (kind === "cut" ? vector.dy : -vector.dy) > Math.abs(vector.dx) * .7);
    if (step === "prep") {
      scene.skillMove(accepted);
      if (accepted) prepMoves = Math.min(6, prepMoves + 1);
    }
    else if (accepted) scene.stirCook(kind);
    if (accepted) {
      practiced.add(step);
      if (step === "finish" && heating) usedHeat = true;
    }
    status.textContent = accepted ? `已完成${gestures[kind][0]}。` : gestures[kind][1];
    refresh();
  }

  function plate() {
    if (!goalReached()) return;
    heating = false;
    plated = true;
    jump("serve");
    if (guided) return;
    result.hidden = false;
    const round = document.createElement("div");
    result.replaceChildren(round);
    showExplorationResult(round, recipe, dishId, uuid(), {
      amounts: Object.fromEntries(amounts),
      actions: [...actions],
      prepared: practiced.has("prep"),
      finished: practiced.has("finish"),
      usedHeat,
    }, events.signal);
    const heading = round.querySelector("h3");
    heading.tabIndex = -1;
    heading.focus();
  }

  function reset() {
    for (const id of amounts.keys()) amounts.set(id, 0);
    added.length = actions.length = prepMoves = 0;
    practiced.clear();
    picked = recipe.amounts[0];
    heating = usedHeat = false;
    fireLevel = 2;
    result.hidden = true;
    result.replaceChildren();
    plated = false;
    jump("amount");
  }

  controls.addEventListener("change", event => {
    if (!event.target.matches("[data-fire-level]") || !heating) return;
    fireLevel = Number(event.target.value);
    refresh();
  }, { signal: events.signal });
  stage.addEventListener("click", event => {
    const node = event.target.closest("button");
    if (!node) return;
    if (node.classList.contains("kitchen-recipe-link")) {
      const card = document.querySelector("#recipe-card");
      card.open = true;
      card.querySelector("summary").focus();
      return;
    }
    const action = node.dataset.action;
    if (!action) return;
    if (action.startsWith("station:")) { jump(action.slice(8)); return; }
    switch (action) {
      case "plus": changeAmount(1); break;
      case "minus": changeAmount(-1); break;
      case "weigh": weigh(picked.target); break;
      case "guided-cook": interact(order[added.length]?.id); break;
      case "back": jump(stations[stations.indexOf(active) - 1]); break;
      case "next": if (!guided || goalReached()) jump(stations[stations.indexOf(active) + 1]); break;
      case "plate": plate(); break;
      case "cook-technique": tryTechnique(finish, undefined, "finish"); break;
      case "restart": reset(); break;
      case "clear-pot":
        added.length = actions.length = 0;
        usedHeat = false;
        practiced.delete("finish");
        render();
        status.textContent = "已清锅，备好的食材仍在。";
        break;
      default: interact(action);
    }
  }, { signal: events.signal });

  try {
    scene = createKitchenScene(view, interact, () => {}, enableFallback);
    render();
  } catch {
    enableFallback();
  }
  title.focus({ preventScroll: true });
  return () => {
    events.abort();
    scene.dispose();
    stage.classList.remove("game-immersive");
  };
}
