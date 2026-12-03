export const HEAT_NAMES = ["", "小火", "中火", "大火"];

function section(points, maximum) {
  return Math.round(maximum * points.reduce((a, b) => a + b, 0) / points.length);
}

// Keep these rules aligned with rules.py. The server independently scores the attempt.
export function score(recipe, answers) {
  const feedback = [];
  const mark = (stage, text) => feedback.push({ stage, text });
  const amounts = recipe.amounts.map(rule => {
    const value = answers.amounts[rule.id];
    const distance = Math.abs(value - rule.target);
    if (distance <= rule.tolerance) return 1;
    const unit = rule.unit ?? "克";
    mark("称量", `${rule.name}称了 ${value} ${unit}，练习范围是 ${rule.target - rule.tolerance}–${rule.target + rule.tolerance} ${unit}。`);
    return Math.max(0, 1 - (distance - rule.tolerance) / Math.max(1, rule.target));
  });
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

export function ruleComment(dish, result) {
  return {
    kind: "rules",
    text: (result.feedback[0]?.text ?? "这一轮的称量、操作和火候都在练习范围内。") + " " + dish.note,
  };
}
