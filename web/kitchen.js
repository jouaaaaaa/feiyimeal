import { uuid } from "./common.js";
import { showResult } from "./game-result.js";
import { createKitchenScene, stationNames } from "./kitchen-scene.js";
import { HEAT_NAMES } from "./rules.js";

const phases = [0, 4, 1, 2, 5, 3];
const labels = ["备料", "下厨", "火候", "上桌", "备料手法", "收尾手法"];
const techniques = {
  cut: ["落刀", "在砧板上往下划", "↓"],
  press: ["揉压", "在面团或原料上横划", "↔"],
  flip: ["颠锅", "从锅里向上划", "↑"],
  stir: ["翻拌", "在锅里左右来回划", "↔"],
  mix: ["拌料", "沿备料碗横划", "↔"],
  brush: ["刷面", "在烤盘前横划", "↔"],
};
const goal = 5;
const oldStations = {
  luosifen: "pot", lanzhou: "pot", guilin: "pot", xiaolong: "steam", duck: "oven",
  shaobing: "oven", mooncake: "oven", huotui: "prep", fensi: "pot", dezhou: "pot", shaxian: "pot",
};

export function mountKitchen(root, dish, recipe, catalog, fallback) {
  const stage = root.querySelector("#game-stage");
  const stepBar = root.querySelector(".steps");
  stage.classList.add("game-immersive");
  stage.innerHTML = `<div class="kitchen-view">
      <div class="kitchen-pins" aria-label="厨房里的可操作物件"></div>
      <span class="kitchen-station"></span>
      <div class="kitchen-bubble" data-scene-label hidden></div>
      <output class="kitchen-counter" aria-live="off"></output>
    </div>
    <div class="kitchen-interface"><div class="kitchen-controls"></div>
      <details class="kitchen-help"><summary>操作提示</summary><p></p></details>
      <p class="kitchen-status small" role="status"></p></div>
    <section class="panel kitchen-result" hidden></section>`;

  const view = stage.querySelector(".kitchen-view");
  const controls = stage.querySelector(".kitchen-controls");
  const counter = stage.querySelector(".kitchen-counter");
  const help = stage.querySelector(".kitchen-help");
  const status = stage.querySelector(".kitchen-status");
  const result = stage.querySelector(".kitchen-result");
  const stationName = stage.querySelector(".kitchen-station");
  const station = recipe.station ?? oldStations[dish.id] ?? "wok";
  const prep = station === "prep";
  let scene;
  try {
    scene = createKitchenScene(view, interact, tick, fallback);
  } catch (error) {
    stage.classList.remove("game-immersive");
    throw error;
  }

  let phase, answers, attempt, picked, heatIndex, dial, start, elapsed, manual;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let drill, skillResults, feedbackUntil;
  let lastSecond;
  let active = true;
  const seconds = () => Math.floor(elapsed);
  const setStatus = text => { status.textContent = text; };

  function reset() {
    phase = 0;
    skillResults = [];
    drill = null;
    attempt = uuid();
    answers = { amounts: Object.fromEntries(recipe.amounts.map(rule => [rule.id, 0])), events: [], heat: {} };
    picked = recipe.amounts[0];
    heatIndex = 0;
    dial = 1;
    start = null;
    elapsed = 0;
    manual = false;
    result.hidden = true;
    result.replaceChildren();
    render();
  }

  function enter(next) {
    phase = next;
    drill = null;
    start = null;
    elapsed = 0;
    lastSecond = -1;
    render();
    stepBar.querySelector('[aria-current="step"]').focus({ preventScroll: true });
  }

  function amountDelta() {
    return Math.max(1, Math.min(picked.tolerance || 1, Math.round(picked.target / 4)));
  }
  function setAmount(delta) {
    const total = Math.min(picked.max, Math.max(0, answers.amounts[picked.id] + delta));
    if (total === answers.amounts[picked.id]) return;
    answers.amounts[picked.id] = total;
    scene.setSample(picked.name, total);
    if (delta > 0) scene.motion(picked.id, picked.name);
    updateAmount();
  }
  function updateAmount() {
    const unit = picked.unit ?? "克";
    const delta = amountDelta();
    const amount = answers.amounts[picked.id];
    counter.textContent = `${amount} ${unit}`;
    scene.setLabel(picked.name);
    controls.querySelector("[data-minus]").textContent = `− ${delta}`;
    controls.querySelector("[data-plus]").textContent = `＋ ${delta}`;
    controls.querySelector("[data-minus]").disabled = amount === 0;
    controls.querySelector("[data-plus]").disabled = amount === picked.max;
    setStatus(`${picked.name} ${amount} ${unit} · 已备 ${Object.values(answers.amounts).filter(Boolean).length}/${recipe.amounts.length}`);
  }

  function updateClock() {
    if (phase === 1) {
      counter.textContent = `${seconds()} / ${recipe.duration} 秒`;
      controls.querySelector("progress").value = elapsed;
    } else if (phase === 2) {
      counter.textContent = `${seconds()} 秒`;
      controls.querySelector("progress").value = Math.min(60, elapsed);
    }
  }

  function beat(now) {
    return ((now - drill.began) % 1250) / 1250;
  }

  function playGesture(vector) {
    if (!drill || drill.hits >= goal) return;
    const now = performance.now();
    if (now < feedbackUntil) return;
    const [name] = techniques[drill.kind];
    const position = beat(now);
    const horizontal = ["press", "stir", "brush", "mix"].includes(drill.kind);
    const direction = !vector || (horizontal ? Math.abs(vector.dx) > Math.abs(vector.dy) :
      (drill.kind === "cut" ? vector.dy : -vector.dy) > Math.abs(vector.dx) * .7);
    const accurate = position >= .38 && position <= .70;
    const hit = direction && (reducedMotion || !vector || (position >= .24 && position <= .84));
    drill.combo = hit ? drill.combo + 1 : 0;
    if (hit) {
      drill.hits++;
      if (accurate || reducedMotion) drill.perfect++;
    } else drill.misses++;
    drill.best = Math.max(drill.best, drill.combo);
    feedbackUntil = now + 340;
    scene.skillMove(hit);
    scene.setLabel(hit ? (accurate ? "精准！" : `${name}成功`) : direction ? "跟着节拍再试一次" : "试试箭头方向");
    counter.textContent = `${drill.hits} / ${goal}`;
    setStatus(`连击 ${drill.combo} · 精准 ${drill.perfect}`);
    if (drill.hits === goal) {
      skillResults.push({ name, ...drill });
      controls.querySelector("[data-gesture]").disabled = true;
      controls.querySelector("[data-forward]").disabled = false;
      scene.setLabel(`${name}完成`);
    }
  }

  function tick(now) {
    if (drill && drill.hits < goal) {
      const position = beat(now);
      drill.meter.style.setProperty("--beat", `${position * 100}%`);
      drill.meter.classList.toggle("ready", position >= .38 && position <= .70);
      if (feedbackUntil && now >= feedbackUntil) {
        feedbackUntil = 0;
        scene.setLabel(techniques[drill.kind][1]);
      }
    }
    if (start === null) return;
    const limit = phase === 1 ? recipe.duration : 60;
    elapsed = Math.min(limit, Math.max(0, (now - start) / 1000));
    if (lastSecond !== seconds()) {
      lastSecond = seconds();
      updateClock();
    }
    if (elapsed < limit) return;
    start = null;
    scene.turn(dial, false);
    if (phase === 1) {
      controls.querySelector("[data-clock]").disabled = true;
      setStatus("计时结束，仍可补做操作或重来。");
    } else {
      controls.querySelector("[data-fire]").textContent = "✓ 完成当前工序";
      setStatus("本段计时已到上限。");
    }
  }

  function toggleClock() {
    if (elapsed >= recipe.duration) return;
    const button = controls.querySelector("[data-clock]");
    if (manual) {
      if (start === null && !button.dataset.ready) button.dataset.ready = "1";
      else elapsed = Math.min(recipe.duration, elapsed + 1);
      button.textContent = "＋ 1 秒";
      button.disabled = elapsed >= recipe.duration;
      updateClock();
    } else if (start === null) {
      start = performance.now() - elapsed * 1000;
      button.dataset.ready = "1";
      button.textContent = "Ⅱ 暂停";
      scene.turn(station === "prep" ? 0 : 2, station !== "prep");
    } else {
      tick(performance.now());
      start = null;
      button.textContent = "▶ 继续";
      scene.turn(0, false);
    }
    controls.querySelector("[data-mode]").disabled = true;
    scene.setLabel(answers.events.length ? "" : "点食材或拖到工作区");
  }

  function finishHeat() {
    const section = recipe.heat[heatIndex];
    answers.heat[section.id] = { level: dial, seconds: Math.max(1, seconds()) };
    scene.turn(0, false);
    heatIndex += 1;
    enter(heatIndex === recipe.heat.length ? 5 : 2);
  }

  function fire() {
    if (start !== null || elapsed >= 60) {
      tick(performance.now());
      finishHeat();
      return;
    }
    if (manual) {
      if (elapsed === 0) {
        elapsed = 1;
        scene.turn(dial, true);
        controls.querySelector("[data-heat-tick]").disabled = false;
        controls.querySelector("[data-fire]").textContent = "✓ 完成当前工序";
        controls.querySelector("[data-dial]").disabled = true;
        updateClock();
      } else finishHeat();
      return;
    }
    start = performance.now();
    controls.querySelector("[data-fire]").textContent = "✓ 完成当前工序";
    controls.querySelector("[data-dial]").disabled = true;
    scene.turn(dial, true);
  }

  function interact(id, dropped = false) {
    if (id === "gesture") { playGesture(dropped); return; }
    if (phase === 0) {
      if (id === "scale") {
        setAmount(amountDelta());
        return;
      }
      const option = recipe.amounts.find(rule => rule.id === id);
      if (!option) return;
      const same = picked === option;
      picked = option;
      scene.select(id);
      scene.setSample(picked.name, answers.amounts[id]);
      if (dropped || same) setAmount(amountDelta());
      else updateAmount();
      return;
    }
    if (phase === 1) {
      if (id === "station") {
        toggleClock();
        return;
      }
      if (!controls.querySelector("[data-clock]").dataset.ready) toggleClock();
      tick(performance.now());
      if (answers.events.some(event => event.id === id)) return;
      const action = recipe.seasonings.find(rule => rule.id === id);
      if (!action) return;
      answers.events.push({ id, time: seconds() });
      scene.motion(id, action.name);
      scene.markUsed(id);
      scene.setLabel(action.name);
      setStatus(`已完成 ${answers.events.length}/${recipe.seasonings.length} 道操作`);
      return;
    }
    if (phase === 2 && id === "station" && start === null && elapsed === 0) {
      dial = dial % 3 + 1;
      scene.turn(dial, false);
      controls.querySelector("[data-dial]").textContent = prep ? `${dial} 档` : HEAT_NAMES[dial];
      scene.setLabel(prep ? `工序拨盘 ${dial} 档` : HEAT_NAMES[dial]);
    }
  }

  function render() {
    help.open = false;
    help.hidden = phase === 3;
    view.dataset.phase = labels[phase];
    stepBar.innerHTML = phases.map(index =>
      `<li${index === phase ? ' aria-current="step" tabindex="-1"' : ""}>${index === 2 && prep ? "工序" : labels[index]}</li>`).join("");
    controls.innerHTML = "";
    setStatus("");
    counter.textContent = "";
    stationName.textContent = phase === 0 ? "备料台" : phase === 3 ? "出菜口" : stationNames[station];
    const hint = help.querySelector("p");
    if (phase === 0) {
      scene.configure("amount", station, recipe.amounts);
      scene.select(picked.id);
      controls.innerHTML = '<button type="button" class="button" data-minus aria-label="减量"></button><button type="button" class="button" data-plus aria-label="加量"></button><button type="button" class="button primary" data-forward>去下厨 →</button>';
      hint.textContent = "点碗选择食材，再点秤加量。也可以把碗拖到秤上。目标用量：" +
        recipe.amounts.map(rule => `${rule.name} ${rule.target} ${rule.unit ?? "克"}`).join(" · ");
      updateAmount();
      return;
    }
    if (phase === 1) {
      const shuffled = [...recipe.seasonings].sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
      scene.configure("events", station, shuffled);
      for (const event of answers.events) scene.markUsed(event.id);
      scene.setLabel("点碗或拖到工作区");
      controls.innerHTML = `<progress max="${recipe.duration}" aria-label="做菜时间"></progress>
        <button type="button" class="button" data-clock${answers.events.length ? ' data-ready="1"' : ""}>${manual ? "＋ 1 秒" : "▶ 开始计时"}</button>
        <button type="button" class="button" data-mode>${manual ? "实时计时" : "手动计时"}</button>
        <button type="button" class="button" data-clear>重来</button><button type="button" class="button primary" data-forward>${prep ? "调工序" : "调火候"} →</button>`;
      hint.textContent = recipe.seasonings.map(rule => `${rule.name} ${rule.start}–${rule.end} 秒`).join(" → ");
      updateClock();
      return;
    }
    if (phase === 2) {
      const part = recipe.heat[heatIndex];
      scene.configure("heat", station, []);
      scene.turn(dial, false);
      scene.setLabel(`${heatIndex + 1} / ${recipe.heat.length} · ${part.name}`);
      controls.innerHTML = `<progress max="60" aria-label="当前阶段计时"></progress>
        <button type="button" class="button" data-dial>${prep ? `${dial} 档` : HEAT_NAMES[dial]}</button>
        ${manual ? '<button type="button" class="button" data-heat-tick disabled>＋ 1 秒</button>' : ""}
        <button type="button" class="button primary" data-fire>${prep ? "▶ 开始工序" : "▶ 开始加热"}</button>`;
      hint.textContent = `${prep ? `${part.level} 档` : HEAT_NAMES[part.level]} · 约 ${part.seconds} 秒。点场景里的旋钮切换档位，计时结束后点完成。`;
      updateClock();
      return;
    }
    if (phase === 4 || phase === 5) {
      const cuttable = recipe.amounts.find(ingredient => /肉|鱼|姜|葱|蒜|豆腐|笋|菜|芋|萝卜/.test(ingredient.name));
      const kind = phase === 4 ? (["oven", "steam", "prep"].includes(station) ? "press" : cuttable ? "cut" : "mix") :
        ({ wok: "flip", oven: "brush", prep: "press" }[station] ?? "stir");
      const [name, instruction, arrow] = techniques[kind];
      scene.skill(kind, kind === "cut" ? cuttable.name : recipe.amounts[0].name);
      stationName.textContent = name;
      scene.setLabel(instruction);
      counter.textContent = `0 / ${goal}`;
      controls.innerHTML = `<div class="kitchen-beat" aria-hidden="true"><span>${arrow}</span></div>
        <button type="button" class="button" data-gesture>${name}（按键）</button>
        <button type="button" class="button primary" data-forward disabled>${phase === 4 ? "下厨" : "上桌"} →</button>`;
      hint.textContent = `${instruction}。节拍进入绿色区时出手可获得精准。移动鼠标或用一根手指操作，也可按键。`;
      drill = { kind, began: performance.now(), hits: 0, perfect: 0, misses: 0, combo: 0, best: 0,
        meter: controls.querySelector(".kitchen-beat") };
      feedbackUntil = 0;
      return;
    }
    scene.serve(recipe.amounts.map(rule => rule.name), station === "oven");
    scene.setLabel("完成 · 请上桌");
    result.hidden = false;
    const key = attempt;
    showResult(result, dish, recipe, catalog, answers, key, () => active && attempt === key, reset);
    const skills = document.createElement("p");
    skills.className = "kitchen-skill-results";
    skills.textContent = skillResults.map(({ name, perfect, best }) => `${name}：精准 ${perfect}/${goal}，最高 ${best} 连击`).join(" · ");
    result.querySelector(".scoreline").after(skills);
    result.scrollIntoView({ block: "nearest", behavior: "instant" });
  }

  const events = new AbortController();
  controls.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-minus")) setAmount(-amountDelta());
    if (button.hasAttribute("data-plus")) setAmount(amountDelta());
    if (button.hasAttribute("data-forward")) enter(phases[phases.indexOf(phase) + 1]);
    if (button.hasAttribute("data-gesture")) playGesture();
    if (button.hasAttribute("data-clock")) toggleClock();
    if (button.hasAttribute("data-mode")) { manual = !manual; render(); }
    if (button.hasAttribute("data-clear")) { answers.events = []; enter(1); }
    if (button.hasAttribute("data-dial")) interact("station");
    if (button.hasAttribute("data-fire")) fire();
    if (button.hasAttribute("data-heat-tick")) {
      elapsed = Math.min(60, elapsed + 1);
      button.disabled = elapsed >= 60;
      updateClock();
    }
  }, { signal: events.signal });

  reset();
  return () => {
    active = false;
    events.abort();
    scene.dispose();
    stage.classList.remove("game-immersive");
  };
}
