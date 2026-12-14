import { animateEntrance, esc, uuid } from "./common.js";
import { showExplorationResult } from "./exploration-result.js";
import { bindCounterDrag } from "./kitchen-counter-drag.js";
import { foodSprite, pantryTile, recipeDishSprite, toolSprite } from "./kitchen-sprites.js";
import { stepProduct } from "./kitchen-art.js";
import { mountKitchenShop } from "./kitchen-shop.js";
import { stationNames, usesHeat } from "./workshop-tools.js";

const extraActions = {
  basket: ["boil"], board: ["cut", "mix"], bowl: ["mix"], claypot: ["simmer"],
  copperpot: ["boil", "simmer"], griddle: ["flip"], grill: ["bake", "flip"], mixbowl: ["mix", "knead"],
  oven: ["bake"], saucepot: ["boil", "simmer"], skillet: ["fry", "flip"],
  steamer: ["steam"], stockpot: ["boil", "simmer"], wok: ["flip", "fry", "mix"],
};
const actionNames = {
  bake: "烤", boil: "煮", brush: "刷", cut: "切配", dry: "摊晾", filter: "过滤",
  flip: "翻炒", fry: "煎炸", grind: "磨", knead: "揉", mix: "拌", pound: "捶打",
  pour: "淋入", press: "压制", pull: "拉伸", put: "装入", roll: "擀", shake: "抖散",
  simmer: "炖煮", steam: "蒸", wrap: "包裹",
};

export function mountFreeKitchen(stage, dishId, recipe, { title, user, business = false } = {}) {
  const steps = recipe.workshop;
  const tools = [...new Set(["board", ...steps.map(step => step.tool), "wok", "stockpot", "bowl", "plate"])];
  const pantry = [...new Set([...recipe.amounts.map(item => item.name), ...steps.flatMap(step => step.ingredients)])];
  const stations = new Map(tools.map(tool => {
    const actions = [...new Set([...steps.filter(step => step.tool === tool).map(step => step.action), ...(extraActions[tool] ?? [])])]
      .filter(action => action !== "put");
    return [tool, { portions: [], actions, action: actions[0], heat: 0, job: undefined }];
  }));
  const completed = [];
  const dishArt = recipeDishSprite(dishId, title, recipe);
  const products = steps.map((_, i) => stepProduct(dishId, i, recipe));
  const productArt = i => products[i].length ? products[i].map(name => foodSprite(name)).join("") : dishArt;
  let reference;
  const cookerTools = tools.filter(tool => !["board", "plate"].includes(tool));
  const defaultCooker = cookerTools.find(tool => stations.get(tool).actions.some(action => usesHeat({ action, tool }))) ?? cookerTools[0];
  const events = new AbortController();
  const { signal } = events;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let selected = "board";
  let cooker = defaultCooker;
  let portionId = 0;
  let carried = false;
  let feedbackRequest;
  let shop;
  let guest = 0;

  const zone = key => `<section class="counter-zone" data-counter-zone="${key}">
    <strong class="counter-zone-label" data-counter-label></strong>
    <button class="counter-surface" type="button" data-counter-grab="station">
      <span class="counter-tool-art"></span><span class="counter-food"></span>
      <span class="counter-vapor" aria-hidden="true"></span>
    </button>
    <span class="counter-zone-hint" data-counter-hint></span>
    ${key === "cooker" ? `<button class="counter-dial" type="button" data-counter-heat aria-label="调节火候" hidden>
       <span class="counter-dial-face" aria-hidden="true"></span><span data-counter-heat-text></span></button>` : ""}
    ${key === "plate" ? '<span class="counter-plate-tag">拖盘或点窗口</span>' : ""}
  </section>`;

  stage.classList.add("game-immersive", "counter-kitchen");
  stage.innerHTML = `<div class="counter-game">
    <div class="counter-room">
      <div class="counter-tickets">${business ? '<div class="kitchen-shop counter-shop" data-kitchen-shop></div>' :
        `<button type="button" class="counter-practice-ticket" data-counter-next>
          <strong>${esc(title)}</strong><small data-progress></small></button>`}</div>
      <div class="counter-queue" aria-hidden="true">
        <span class="counter-guest-art counter-waiter" data-counter-waiter></span>
        <span class="counter-guest-art counter-waiter" data-counter-waiter></span>
      </div>
      <button class="counter-window" type="button" data-counter-target="serve" aria-label="出餐窗口">
        <span class="counter-guest-art" data-counter-customer></span>
        <span class="counter-window-label">出餐窗口</span>
      </button>
    </div>
    <div class="counter-worktop">
      <div class="counter-workstations">
        ${zone("board")} ${zone("cooker")} ${zone("plate")}
      </div>
      <div class="counter-tools" role="group" aria-label="切换用具">
        ${cookerTools.map(tool => `<button class="counter-tool-switch" type="button" data-counter-tool="${tool}"
          aria-label="${esc(stationNames[tool])}" title="${esc(stationNames[tool])}">${toolSprite(tool)}<span>${esc(stationNames[tool])}</span></button>`).join("")}
        <div class="counter-methods" data-counter-methods></div>
      </div>
      <section class="counter-pantry" aria-label="取料架">${pantry.map(pantryTile).join("")}</section>
    </div>
    <footer class="counter-status-bar">
      <output data-counter-status role="status">点左上角选工序，或直接拖入食材。</output>
      <button class="counter-reference" type="button" data-counter-clear>清空当前</button>
      <button class="counter-reference" type="button" data-counter-move hidden></button>
      <button class="counter-reference" type="button" data-counter-transfer>装盘</button>
      <button class="counter-reference" type="button" data-counter-reference>菜谱</button>
    </footer>
  </div>
  <dialog class="action-dialog cook-feedback" aria-label="出餐记录">
    <form method="dialog"><button class="button" type="submit">返回厨房</button></form>
    <span class="dragon-float" data-dragon="steam" aria-hidden="true"></span>
    <div class="counter-served-art"></div>
    <section class="exploration-result" tabindex="-1" hidden></section>
  </dialog>
  <dialog class="action-dialog counter-recipe" aria-label="参照菜谱">
    <form method="dialog"><button class="button" type="submit">返回厨房</button></form>
    <span class="dragon-float" data-dragon="book" aria-hidden="true"></span>
    <h3>${esc(title)}</h3>
    <p>${recipe.amounts.map(item => `${esc(item.name)} ${esc(item.target)} ${esc(item.unit ?? "克")}`).join(" · ")}</p>
    <p>选择工序可切换用具并标出所需原料。</p>
    <ol>${steps.map((step, i) => `<li><button type="button" data-recipe-step="${i}">
      <strong>${esc(step.name)} · ${esc(stationNames[step.tool])}</strong>
      <span class="counter-recipe-art">${step.ingredients.map(name => `<span>${foodSprite(name)}${esc(name)}</span>`).join("")}
        → <span>${productArt(i)}${esc(products[i].join("、") || title)}</span></span>
    </button></li>`).join("")}</ol>
  </dialog>`;
  const query = selector => stage.querySelector(selector);
  const zones = Object.fromEntries([...stage.querySelectorAll("[data-counter-zone]")].map(el => [el.dataset.counterZone, el]));
  const status = query("[data-counter-status]");
  const pass = query(".counter-window");
  const recipeDialog = query(".counter-recipe");
  const feedbackDialog = query(".cook-feedback");
  const heatDial = query("[data-counter-heat]");
  const methods = query("[data-counter-methods]");
  const methodLabels = ["关火", "小火", "中火", "大火"];

  const say = message => { status.textContent = message; };
  const keysOnCounter = () => ["board", cooker, "plate"];
  const plate = () => stations.get("plate").portions;
  const heatAllowed = tool => stations.get(tool).actions.some(action => usesHeat({ action, tool }));
  const canEdit = tool => tool !== "plate" || !shop?.isSelling();

  function paintGuests() {
    const visible = [query("[data-counter-customer]"), ...stage.querySelectorAll("[data-counter-waiter]")];
    for (const [offset, item] of visible.entries()) {
      const index = (guest + offset) % 8;
      item.style.setProperty("--guest-x", (index % 4) * 100 / 3 + "%");
      item.style.setProperty("--guest-y", index < 4 ? "0%" : "100%");
    }
  }

  const artFor = piece => piece.step == null ? foodSprite(piece.name) : productArt(piece.step);
  const isDish = piece => piece?.step === steps.length - 1;

  function paintFood(portions, interactive = true) {
    const visible = portions.slice(-8);
    return visible.map((piece, index) => `<span class="counter-piece" data-preparation="${esc(piece.action)}"
      ${interactive ? `data-counter-grab="portion" data-portion="${piece.id}" title="${esc(piece.name)}"` : ""}
      style="--piece:${index}">${artFor(piece)}</span>`).join("");
  }

  function displayZone(zoneElement, tool) {
    const state = stations.get(tool);
    const face = zoneElement.querySelector(".counter-surface");
    zoneElement.dataset.counterTarget = tool;
    zoneElement.dataset.current = String(selected === tool);
    zoneElement.toggleAttribute("data-cooking", Boolean(state.job));
    zoneElement.querySelector("[data-counter-label]").textContent = tool === "plate" ? "成品盘" : stationNames[tool];
    face.dataset.counterToolKey = tool;
    face.setAttribute("aria-label", tool === "plate" ? "成品盘，拖到出餐窗口" : stationNames[tool] + "，点按处理");
    face.toggleAttribute("data-finished", state.portions.length === 1 && isDish(state.portions[0]));
    if (face.dataset.paint !== tool) {
      face.querySelector(".counter-tool-art").innerHTML = toolSprite(tool);
      face.dataset.paint = tool;
    }
    const art = face.querySelector(".counter-food");
    const food = paintFood(state.portions);
    if (art.dataset.food !== food) {
      art.innerHTML = food;
      art.dataset.food = food;
    }
    const hint = state.job ? actionNames[state.job.action] + "中…" :
      !state.portions.length ? "放入食材" : state.portions.length === 1 && state.portions[0].step != null ?
        state.portions[0].name : state.action ? "点按" + actionNames[state.action] : "已装入";
    zoneElement.querySelector("[data-counter-hint]").textContent = hint;
  }

  function updateWindow() {
    pass.toggleAttribute("data-plate-ready", plate().length > 0);
    pass.toggleAttribute("data-carried", carried);
    pass.toggleAttribute("data-accepted", plate().length > 0 && (!shop || shop.canSell()));
  }

  function render() {
    const state = stations.get(selected);
    const empty = !state.portions.length || !!state.job || !canEdit(selected);
    query("[data-counter-clear]").disabled = empty;
    const transfer = query("[data-counter-transfer]");
    transfer.disabled = empty;
    transfer.textContent = selected === "plate" ? "出餐" : "装盘";
    const moveButton = query("[data-counter-move]");
    moveButton.hidden = empty || selected !== "board";
    moveButton.textContent = "移到" + stationNames[cooker];
    const progress = query("[data-progress]");
    if (progress) {
      const next = steps.find(step => !completed.includes(step.id));
      progress.textContent = `${completed.length} / ${steps.length} 步 · ${next ? next.name + " ›" : "查看菜谱"}`;
    }
    for (const tile of stage.querySelectorAll("[data-free-ingredient]")) {
      tile.toggleAttribute("data-needed", !!reference?.ingredients.includes(pantry[tile.dataset.freeIngredient]));
    }
    for (const option of recipeDialog.querySelectorAll("[data-recipe-step]")) {
      option.toggleAttribute("data-complete", completed.includes(steps[option.dataset.recipeStep].id));
    }
    displayZone(zones.board, "board");
    displayZone(zones.cooker, cooker);
    displayZone(zones.plate, "plate");
    for (const button of stage.querySelectorAll("[data-counter-tool]")) {
      button.setAttribute("aria-pressed", String(button.dataset.counterTool === cooker));
    }
    const current = stations.get(cooker);
    heatDial.hidden = !heatAllowed(cooker);
    heatDial.dataset.level = current.heat;
    heatDial.querySelector("[data-counter-heat-text]").textContent = methodLabels[current.heat];
    heatDial.setAttribute("aria-label", "火候：" + methodLabels[current.heat] + "，轻点调节");
    const variants = state.actions;
    const markup = variants.length > 1 ? variants.map(action =>
      `<button class="counter-method" type="button" data-counter-method="${action}" aria-pressed="${stations.get(selected).action === action}">${esc(actionNames[action])}</button>`).join("") : "";
    if (methods.dataset.options !== markup) {
      methods.innerHTML = markup;
      methods.dataset.options = markup;
    }
    shop?.updatePlate();
    updateWindow();
  }

  function choose(tool) {
    if (!["plate", "board"].includes(tool)) cooker = tool;
    selected = tool;
    carried = false;
  }

  function record(tool, action) {
    const state = stations.get(tool);
    // Keep the original quantities for scoring, but let later steps use the processed names too.
    const raw = state.portions.flatMap(piece => piece.raw ?? [piece.name]);
    const names = new Set([...raw, ...state.portions.flatMap(piece => piece.aliases ?? [])]);
    const matches = step => step.tool === tool && step.action === action && step.ingredients.every(name => names.has(name));
    const step = (reference && matches(reference) ? reference : null)
      ?? steps.find(entry => !completed.includes(entry.id) && matches(entry))
      ?? steps.find(entry => matches(entry) && !state.portions.some(piece => steps[piece.step] === entry));
    if (!step) return;
    const index = steps.indexOf(step);
    if (!completed.includes(step.id)) completed.push(step.id);
    if (reference === step) reference = null;
    const name = products[index].join("、") || title;
    state.portions = [{ id: ++portionId, name, raw, action, step: index,
      aliases: [...new Set([...names, ...products[index], name])] }];
  }

  function add(index, tool) {
    const name = pantry[index];
    const destination = stations.get(tool);
    if (!name || !destination || !canEdit(tool)) return;
    if (destination.job) return say("这份还在加热，请稍候。");
    destination.portions.push({ id: ++portionId, name, action: "" });
    record(tool, "put");
    choose(tool);
    say(isDish(destination.portions[0]) ? (tool === "plate" ? "已装盘，点窗口出餐。" : "成品已做好，点装盘出餐。") :
      name + "已放入" + stationNames[tool] + "。");
    render();
    const item = stage.querySelector('.counter-piece[data-portion="' + portionId + '"]');
    animateEntrance(item, { distance: -10, duration: 180, opacity: .6 });
  }

  function stopJob(state) {
    if (!state.job) return;
    clearTimeout(state.job.timer);
    state.job = undefined;
  }

  function process(tool) {
    choose(tool);
    const state = stations.get(tool);
    const action = state.action;
    if (tool === "plate" && !action) {
      say(plate().length ? "端起整盘，拖到顾客面前。" : "把食材拖到这里装盘。");
      render();
      return;
    }
    if (!state.portions.length || !action || state.job) {
      if (!state.portions.length) say("先从食材架拖入食材。");
      render();
      return;
    }
    const hot = usesHeat({ tool, action });
    if (hot && !state.heat) {
      state.heat = 2;
      say("已开中火，正在" + actionNames[action] + "。");
    } else say(hot ? actionNames[action] + "中，可以继续在旁边备料。" : "已" + actionNames[action] + "。");
    function finish() {
      state.job = undefined;
      for (const piece of state.portions) piece.action = action;
      record(tool, action);
      if (hot) say(stationNames[tool] + "里的食材已" + actionNames[action] + "，可以装盘。");
      render();
    }
    if (hot) {
      state.job = { action, timer: setTimeout(finish, 2900 - state.heat * 350) };
      render();
    } else finish();
    const work = tool === "board" ? zones.board : zones.cooker;
    if (!motion.matches) work.querySelector(".counter-food").animate([
      { transform: "none" }, { transform: action === "cut" ? "scale(.94)" : "translateY(-14%) rotate(-8deg)" }, { transform: "none" },
    ], { duration: 235, easing: "ease-out" });
  }

  function move(source, destination, id) {
    const from = stations.get(source);
    const to = stations.get(destination);
    if (source === destination) {
      process(source);
      return;
    }
    if (!from || !to || !canEdit(source) || !canEdit(destination)) return;
    if (from.job || to.job) return say("请先等这份加热完成。");
    const pieces = id ? from.portions.filter(item => item.id === id) : from.portions;
    if (!pieces.length) return;
    from.portions = id ? from.portions.filter(item => item.id !== id) : [];
    if (!from.portions.length) stopJob(from);
    to.portions.push(...pieces);
    record(destination, "put");
    choose(destination);
    say(destination === "plate" ? "已装盘，可继续加工或点窗口出餐。" : "已移到" + stationNames[destination] + "。");
    render();
  }

  function serve() {
    carried = false;
    if (!plate().length) {
      say("先把做好的食材放进成品盘，再把盘子拖给顾客。");
      updateWindow();
      return;
    }
    if (shop) {
      shop.deliver();
      updateWindow();
      return;
    }
    feedbackDialog.querySelector(".counter-served-art").innerHTML = plate().length === 1 && isDish(plate()[0]) ?
      dishArt : `<div class="counter-ghost-plate">${toolSprite("plate")}<span class="counter-food">${paintFood(plate(), false)}</span></div>`;
    const raw = plate().flatMap(piece => piece.raw ?? [piece.name]);
    const amounts = Object.fromEntries(recipe.amounts.map(item => {
      const count = raw.filter(name => name === item.name).length;
      return [item.id, Math.min(item.max, count * Math.max(1, Math.round(item.target / 4)))];
    }));
    const answers = { amounts, steps: completed.splice(0) };
    reference = null;
    stations.get("plate").portions = [];
    choose("board");
    guest++;
    paintGuests();
    say("顾客已经收到了，正在保存这道菜。");
    render();
    feedbackRequest?.abort();
    feedbackRequest = new AbortController();
    const result = feedbackDialog.querySelector(".exploration-result");
    showExplorationResult(result, recipe, dishId, uuid(), answers, feedbackRequest.signal);
    if (!feedbackDialog.open) feedbackDialog.showModal();
    result.focus({ preventScroll: true });
  }

  bindCounterDrag(stage, {
    signal,
    onDragStart(source) {
      if (source.dataset.freeIngredient !== undefined) return foodSprite(pantry[Number(source.dataset.freeIngredient)]);
      const tool = source.closest("[data-counter-target]")?.dataset.counterTarget;
      if (!stations.has(tool) || !canEdit(tool)) return "";
      const portions = stations.get(tool).portions;
      if (portions.length === 1 && isDish(portions[0])) return dishArt;
      if (tool === "plate" && portions.length) {
        return `<div class="counter-ghost-plate">${toolSprite("plate")}<span class="counter-food">${paintFood(portions, false)}</span></div>`;
      }
      const piece = portions.find(item => item.id === Number(source.dataset.portion));
      return piece ? artFor(piece) : toolSprite(tool);
    },
    onDrop(source, from, target) {
      if (!target) return;
      const ingredient = source.dataset.freeIngredient;
      if (target === "serve") {
        if (from === "plate") serve();
        else say("先装盘，再把整盘拖给顾客。");
      } else if (ingredient !== undefined) add(Number(ingredient), target);
      else if (from) move(from, target, Number(source.dataset.portion));
    },
  });

  stage.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    const { freeIngredient, counterTool, counterToolKey, counterMethod } = button.dataset;
    if (freeIngredient !== undefined) add(Number(freeIngredient), selected);
    else if (counterTool) { choose(counterTool); render(); }
    else if (counterToolKey) process(counterToolKey);
    else if (counterMethod) { stations.get(selected).action = counterMethod; render(); }
    else if (button === heatDial) {
      choose(cooker);
      const state = stations.get(cooker);
      state.heat = [2, 0, 3, 1][state.heat];
      if (!state.heat) stopJob(state);
      say(methodLabels[state.heat] + "。");
      render();
    } else if (button.hasAttribute("data-counter-reference")) recipeDialog.showModal();
    else if (button.dataset.recipeStep !== undefined || button.hasAttribute("data-counter-next")) {
      reference = steps[button.dataset.recipeStep] ?? steps.find(step => !completed.includes(step.id));
      if (!reference) return recipeDialog.showModal();
      choose(reference.tool);
      if (reference.action !== "put") stations.get(selected).action = reference.action;
      recipeDialog.close();
      render();
      query("[data-needed]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
      say(reference.name + " · " + stationNames[selected]);
    } else if (button.hasAttribute("data-counter-clear")) {
      stations.get(selected).portions = [];
      say("已清空" + stationNames[selected] + "。");
      render();
    } else if (button.hasAttribute("data-counter-move")) {
      move("board", cooker);
    } else if (button.hasAttribute("data-counter-transfer")) {
      if (selected === "plate") serve();
      else move(selected, "plate");
    } else if (button === pass) serve();
  }, { signal });
  stage.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (event.target.dataset.counterToolKey === "plate" && !stations.get("plate").action && plate().length) {
      event.preventDefault();
      carried = true;
      updateWindow();
      pass.focus();
      say("已端起成品盘。按确认键给顾客。");
    } else if (event.target === pass && carried) {
      event.preventDefault();
      serve();
    }
  }, { signal });

  paintGuests();
  if (business) shop = mountKitchenShop(query("[data-kitchen-shop]"), {
    dishId, title, recipe, user, methods: actionNames,
    onStart() {
      for (const state of stations.values()) {
        state.portions = [];
        state.heat = 0;
        stopJob(state);
      }
      render();
    },
    readPlate: () => plate().flatMap(piece => (piece.raw ?? [piece.name]).map(name => [name, piece.action])),
    onStation(order) { if (order && stations.has(order.tool)) { choose(order.tool); render(); } },
    onPaid() {
      stations.get("plate").portions = [];
      choose("board");
      guest++;
      paintGuests();
      say("已把菜交给顾客。");
      render();
    },
    onUpdate: updateWindow,
  });
  render();
  return () => {
    events.abort();
    feedbackRequest?.abort();
    for (const state of stations.values()) stopJob(state);
    shop?.dispose();
    if (feedbackDialog.open) feedbackDialog.close();
    if (recipeDialog.open) recipeDialog.close();
    stage.classList.remove("game-immersive", "counter-kitchen");
  };
}
