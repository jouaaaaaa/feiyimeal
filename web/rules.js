export const HEAT_NAMES = ["", "小火", "中火", "大火"];

function section(points, maximum) {
  return Math.round(maximum * points.reduce((a, b) => a + b, 0) / points.length);
}

function amountPoints(rules, amounts, mark) {
  return rules.map(rule => {
    const value = amounts[rule.id];
    const distance = Math.abs(value - rule.target);
    if (distance <= rule.tolerance) return 1;
    const unit = rule.unit ?? "克";
    mark("称量", `${rule.name}称了 ${value} ${unit}，练习范围是 ${rule.target - rule.tolerance}–${rule.target + rule.tolerance} ${unit}。`);
    return Math.max(0, 1 - (distance - rule.tolerance) / Math.max(1, rule.target));
  });
}

// Keep these rules aligned with rules.py. The server independently scores the attempt.
export function score(recipe, answers) {
  const feedback = [];
  const mark = (stage, text) => feedback.push({ stage, text });
  const amounts = amountPoints(recipe.amounts, answers.amounts, mark);
  const events = recipe.seasonings.map((rule, index) => {
    const at = answers.events.findIndex(event => event.id === rule.id);
    if (at < 0) {
      mark("投放", `漏掉了「${rule.name}」这一步。`);
      return 0;
    }
    const time = answers.events[at].time;
    const ordered = at === index;
    const onTime = time >= rule.start && time <= rule.end;
    if (!ordered) mark("投放", `「${rule.name}」应放在第 ${index + 1} 步。`);
    if (!onTime) mark("投放", `「${rule.name}」在第 ${time} 秒操作，练习窗口是 ${rule.start}–${rule.end} 秒。`);
    return 0.5 * (Number(ordered) + Number(onTime));
  });
  const heat = recipe.heat.map(rule => {
    const picked = answers.heat[rule.id];
    const rightLevel = picked.level === rule.level;
    const rightTime = Math.abs(picked.seconds - rule.seconds) <= rule.tolerance;
    if (!rightLevel || !rightTime) {
      mark("火候", `「${rule.name}」练习设置为${HEAT_NAMES[rule.level]}、${rule.seconds - rule.tolerance}–${rule.seconds + rule.tolerance} 秒。`);
    }
    return 0.5 * (Number(rightLevel) + Number(rightTime));
  });
  const breakdown = { amounts: section(amounts, 35), events: section(events, 35), heat: section(heat, 30) };
  return { breakdown, feedback, total: Object.values(breakdown).reduce((a, b) => a + b, 0) };
}

export const EXPLORATION_VERSION = 2;

export function scoreExploration(recipe, answers) {
  const feedback = [];
  const mark = (stage, text) => feedback.push({ stage, text });
  const amounts = amountPoints(recipe.amounts, answers.amounts, mark);
  const order = new Map(answers.actions.map((id, index) => [id, index]));
  const events = recipe.seasonings.map((rule, index) => {
    const at = order.get(rule.id);
    if (at === undefined) {
      mark("烹调", `这次没有做「${rule.name}」。`);
      return 0;
    }
    if (at === index) return 1;
    mark("烹调", `参考顺序中，「${rule.name}」在第 ${index + 1} 步。`);
    return .5;
  });
  const cold = recipe.station === "prep";
  let technique = answers.prepared ? (cold ? 15 : 10) : 0;
  if (answers.finished) technique += 10;
  if (!answers.prepared) mark("手法", "可以先练一次切配、拌料或揉压。");
  if (!answers.finished) mark("手法", "试试在烹调台对已下料的食材完成一次收尾手法。");
  if (!cold) {
    if (answers.usedHeat) technique += 5;
    else mark("手法", "下料后可以开火、启用蒸锅或打开烤箱，再练一次锅里的操作。");
  }
  const breakdown = { amounts: section(amounts, 35), events: section(events, 40), technique };
  return { total: Object.values(breakdown).reduce((sum, value) => sum + value, 0), breakdown, feedback, mode: "exploration" };
}

export const WORKSHOP_VERSION = 3;

export function scoreWorkshop(recipe, answers) {
  const feedback = [];
  const amounts = amountPoints(recipe.amounts, answers.amounts, (stage, text) => feedback.push({ stage, text }));
  const steps = recipe.workshop;
  const expected = new Map(steps.map((step, index) => [step.id, index]));
  const done = new Set(answers.steps);
  let furthest = -1;
  const order = answers.steps.map(id => {
    const index = expected.get(id);
    if (index < furthest) {
      feedback.push({ stage: "工序", text: `「${steps[index].name}」要在「${steps[furthest].name}」之前。` });
      return .5;
    }
    furthest = index;
    return 1;
  });
  for (const step of steps) {
    if (!done.has(step.id)) feedback.push({ stage: "工序", text: `这次没有完成「${step.name}」。` });
  }
  const technique = steps.filter(step => step.action !== "put").map(step => Number(done.has(step.id)));
  const breakdown = {
    amounts: section(amounts, 35),
    events: Math.round(40 * order.reduce((sum, value) => sum + value, 0) / steps.length),
    technique: section(technique, 25),
  };
  return { total: Object.values(breakdown).reduce((sum, value) => sum + value, 0), breakdown, feedback, mode: "exploration" };
}

export function ruleComment(dish, result) {
  return {
    kind: "rules",
    text: (result.feedback[0]?.text ?? (result.mode === "exploration" ? "这轮的配比、烹调顺序和手法都完成得很好。" : "这一轮的称量、操作和火候都在练习范围内。")) + " " + dish.note,
  };
}
