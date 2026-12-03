import { esc } from "./common.js";
import { createKitchenScene, stationNames } from "./kitchen-scene.js";
import { HEAT_NAMES } from "./rules.js";

const stations = ["amount", "prep", "cook", "heat", "finish", "serve"];
const names = { amount: "称量", prep: "备料手法", cook: "下料", heat: "档位", finish: "收尾手法", serve: "装盘" };
const gestures = {
  cut: ["落刀", "在砧板上的食材处往下划 ↓"],
  press: ["揉压", "在备料台上横划 ↔"],
  mix: ["拌料", "沿备料碗横划 ↔"],
  flip: ["颠锅", "沿锅面往上划 ↑"],
  stir: ["翻拌", "沿锅面横划 ↔"],
  brush: ["刷面", "在烤盘前横划 ↔"],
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
    </div>`;

  const view = stage.querySelector(".kitchen-view");
  const pins = stage.querySelector(".kitchen-pins");
  const status = stage.querySelector(".kitchen-status");
  const controls = stage.querySelector(".kitchen-controls");
  const direction = stage.querySelector("[data-direction]");
  const counter = stage.querySelector(".kitchen-counter");
  const title = stage.querySelector("h2");
  const nav = stage.querySelector(".kitchen-stations");
  const applianceName = stationNames[station] ?? "工作台";
  const amounts = new Map(recipe.amounts.map(item => [item.id, 0]));
  const added = [];
  const practiced = new Set();
  const cuttable = recipe.amounts.find(item => /肉|鱼|姜|葱|蒜|豆腐|笋|菜|芋|萝卜/.test(item.name));
  const order = recipe.seasonings;
  let active = "amount";
  let picked = recipe.amounts[0];
  let dial = 0;
  let plated = false;
  let scene;

  const events = new AbortController();

  function amountLabel(item) {
    return `${item.name} ${item.target} ${item.unit ?? "克"}`;
  }

  function drill() {
    return active === "prep" ? (["oven", "steam", "prep"].includes(station) ? "press" : cuttable ? "cut" : "mix")
      : ({ wok: "flip", oven: "brush", prep: "press" }[station] ?? "stir");
  }

  function nextIngredient() {
    return recipe.amounts.find(item => amounts.get(item.id) !== item.target);
  }

  function goalReached() {
    if (active === "amount") return !nextIngredient();
    if (active === "cook") return added.length === order.length;
    if (active === "heat") return dial > 0;
    return practiced.has(active);
  }

  function button(id, text, extra = "") {
    return `<button type="button" class="button ${extra}" data-action="${esc(id)}">${esc(text)}</button>`;
  }

  function fallbackScene() {
    const methods = {};
    for (const method of ["select", "setSample", "motion", "addPortion", "turn", "serve", "skillMove", "dispose"]) {
      methods[method] = () => {};
    }
    return {
      ...methods,
      configure(kind, _, items) {
        const marker = kind === "amount" ? { id: "scale", name: "电子秤加量" }
          : kind === "heat" || kind === "events" ? { id: "station", name: applianceName } : null;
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
    if (active === "prep" || active === "finish") {
      const [name, action] = gestures[drill()];
      return guided && practiced.has(active) ? `已完成${name}练习。` : `${action}，或点「做一次${name}」。按自己的节奏练习。`;
    }
    if (active === "cook") {
      const next = order[added.length];
      return guided ? next
        ? `第 ${added.length + 1} 步 · ${next.name}。点亮起来的操作，或拖到${applianceName}。`
        : "按顺序完成下料。下一步观察模拟档位。"
        : `把操作卡拖到${applianceName}或直接点选。可以改变顺序或重复练习。`;
    }
    if (active === "heat") {
      return isPrep ? "转动工序拨盘，观察工作台状态。"
        : "转动旋钮或选择档位，观察火光、蒸汽或烤炉变化。这里是示意档位，实做请看菜谱。";
    }
    return guided && plated ? "已完成这道菜的操作演练。下厨时可重新打开菜谱作为参考。"
      : "点「装盘」看看完成效果。真实火候和用时请查阅菜谱。";
  }

  function refresh() {
    direction.textContent = guideText();
    const next = controls.querySelector('[data-action="next"]');
    if (next) next.disabled = !goalReached();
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
      counter.textContent = guided ? `${added.length} / ${order.length}` : "";
      const nextAction = guided ? order[added.length] : undefined;
      scene.select(nextAction?.id);
      const action = controls.querySelector('[data-action="guided-cook"]');
      if (action) {
        action.disabled = !nextAction;
        action.textContent = nextAction ? `操作 · ${nextAction.name}` : "下料完成";
      }
    } else if (active === "heat") {
      counter.textContent = dial ? (isPrep ? `${dial} 档` : HEAT_NAMES[dial]) : "待设置";
      scene.turn(dial, Boolean(dial && !isPrep));
    }
  }

  function render() {
    status.textContent = "";
    title.textContent = guided ? `第 ${stations.indexOf(active) + 1} 步 · ${names[active]}` : names[active];
    nav.innerHTML = stations.map((id, index) => {
      const current = id === active;
      return guided ? `<span${current ? ' aria-current="step"' : ""}>${index + 1}. ${names[id]}</span>`
        : `<button type="button" aria-pressed="${current}" data-action="station:${id}">${names[id]}</button>`;
    }).join("");
    view.dataset.phase = active;
    stage.querySelector(".kitchen-station").textContent = ["amount", "prep"].includes(active) ? "备料台" : active === "serve" ? "出菜口" : applianceName;
    counter.textContent = "";
    let buttons = "";
    if (active === "amount") {
      scene.configure("amount", station, recipe.amounts);
      buttons = button("minus", "减量") + button("plus", "加量") + (guided ? button("weigh", "称到目标") : "");
    } else if (active === "cook") {
      scene.configure("events", station, order);
      for (const id of added) {
        const name = order.find(item => item.id === id).name;
        scene.addPortion(name);
        if (guided) scene.markUsed(id);
      }
      buttons = guided ? button("guided-cook", "") : button("clear", "清空工作台");
    } else if (active === "heat") {
      scene.configure("heat", station, []);
      buttons = [1, 2, 3].map(value => button(`heat:${value}`, isPrep ? `${value} 档` : HEAT_NAMES[value])).join("");
    } else if (active === "serve") {
      if (plated) scene.serve(recipe.amounts.map(item => item.name), station === "oven");
      else scene.configure("serve-ready", station, []);
      buttons = plated ? button("restart", "重新练习") : button("plate", "装盘", "primary");
    } else {
      scene.configure("events", station, []);
      scene.skill(drill(), (cuttable ?? recipe.amounts[0]).name);
      buttons = button("gesture", `做一次${gestures[drill()][0]}`);
    }
    if (guided) {
      if (active !== "amount") buttons += button("back", "上一步");
      if (active !== "serve") buttons += button("next", "下一步 →", "primary");
    }
    controls.innerHTML = buttons;
    refresh();
  }

  function jump(id) {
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
      if (id === "station") return;
      const item = order.find(candidate => candidate.id === id);
      if (!item) return;
      if (guided && item !== order[added.length]) {
        status.textContent = `先做「${order[added.length]?.name ?? "下一步"}」。`;
        return;
      }
      if (added.length < 12 || guided) added.push(id);
      scene.motion(id, item.name);
      scene.addPortion(item.name);
      if (guided) scene.markUsed(id);
      status.textContent = `已操作 · ${item.name}`;
      refresh();
    } else if (active === "heat" && id === "station") {
      dial = dial % 3 + 1;
      refresh();
    } else if ((active === "prep" || active === "finish") && id === "gesture") {
      const kind = drill();
      const horizontal = !["cut", "flip"].includes(kind);
      const accepted = !vector || (horizontal ? Math.abs(vector.dx) > Math.abs(vector.dy) :
        (kind === "cut" ? vector.dy : -vector.dy) > Math.abs(vector.dx) * .7);
      scene.skillMove(accepted);
      if (accepted) practiced.add(active);
      status.textContent = accepted ? `${gestures[kind][0]}完成，可以再试一次。` : gestures[kind][1];
      refresh();
    }
  }

  function reset() {
    for (const id of amounts.keys()) amounts.set(id, 0);
    added.length = 0;
    practiced.clear();
    picked = recipe.amounts[0];
    dial = 0;
    plated = false;
    jump("amount");
  }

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
    if (action.startsWith("heat:")) { dial = Number(action.slice(5)); refresh(); return; }
    switch (action) {
      case "plus": changeAmount(1); break;
      case "minus": changeAmount(-1); break;
      case "weigh": weigh(picked.target); break;
      case "guided-cook": interact(order[added.length]?.id); break;
      case "back": jump(stations[stations.indexOf(active) - 1]); break;
      case "next": if (goalReached()) jump(stations[stations.indexOf(active) + 1]); break;
      case "plate": plated = true; render(); break;
      case "restart": reset(); break;
      case "clear": added.length = 0; render(); break;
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
