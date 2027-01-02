import { makeRoute, techniques } from "./card-trail-rules.js";

// Practice only: the account wallet and rewarded questions never depend on browser data.
export function makePractice(dishes, day, saved) {
  const lap = saved?.day === day && Number.isSafeInteger(saved.lap) && saved.lap >= 0 ? saved.lap : 0;
  const stops = makeRoute([...dishes].filter(dish => dish?.verified !== "待核实"), `practice:${day}:${lap}`);
  const signature = JSON.stringify(stops.map(({target, choices}) => [target.id, ...choices.map(dish => dish.id)]));
  const picks = [];
  if (saved?.signature === signature && saved.day === day && Array.isArray(saved.picks)) {
    for (const pick of saved.picks.slice(0, stops.length)) {
      if (!pick || typeof pick.hinted !== "boolean" || !stops[picks.length].choices.some(d => d.id === pick.choice)) break;
      picks.push({choice: pick.choice, hinted: pick.hinted});
    }
  }
  const run = { day, lap, signature, picks, hinted: saved?.signature === signature && saved.day === day &&
    saved?.hinted === true && picks.length === saved.picks?.length };
  const id = i => `practice:${day}:${lap}:${i}`;
  return {
    run,
    act(action, choice) {
      const stop = stops[picks.length];
      if (!stop) return;
      if (action === "hint") run.hinted = true;
      if (action === "answer" && stop.choices.some(dish => dish.id === choice)) {
        picks.push({choice, hinted: run.hinted});
        run.hinted = false;
      }
    },
    view() {
      const index = picks.length;
      const stop = stops[index];
      const d = stop?.target;
      const hint = run.hinted && d ? {text: `菜名以「${Array.from(d.name)[0]}」开头。`} : null;
      return { day, total: stops.length, earned: 0, balance: null,
        current: d ? {id: id(index), index, level:d.level, originalLevel:d.related ? "相关示例" : d.registry?.originalLevel, province:d.province, city:d.city, category:d.category,
          ingredients:d.ingredients || [], techniques:techniques(d), hint,
          choices:stop.choices.map(({id,name}) => ({id,name}))} : null,
        results:picks.map(({choice, hinted}, i) => ({id:id(i), index:i, correct:choice === stops[i].target.id,
          answer:stops[i].target.id, name:stops[i].target.name, choice, points:0, hinted})) };
    },
  };
}
