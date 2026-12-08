// A route is built only from public cards. It does not read or change the player's wallet.
const levels = ["省级", "市级", "县级"];
const registered = new Set([...levels, "国家级"]);
export const trailDay = (now = Date.now()) => new Date(now + 8 * 3600000).toISOString().slice(0, 10);
const fresh = () => ({ picks: [], hinted: false, index: 0 });

function random(seed) {
  let state = 2166136261;
  for (const char of seed) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function shuffle(items, rand) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function techniques(dish) {
  return (dish.techniques || []).filter(tag => tag && !["制作", "技艺", "习俗"].includes(tag));
}

export function makeRoute(dishes, seed) {
  const rand = random(seed);
  const pool = shuffle([...dishes].filter(d => d?.id && d.name && d.province && d.city && registered.has(d.level))
    .sort((a, b) => (a.id > b.id) - (a.id < b.id)), rand);
  const stops = [];
  const used = new Set();
  for (const level of levels) {
    const byProvince = new Map();
    for (const card of pool) {
      if (card.level !== level) continue;
      if (!byProvince.has(card.province)) byProvince.set(card.province, []);
      byProvince.get(card.province).push(card);
    }
    const provinces = shuffle(byProvince.keys(), rand);
    // Balance provinces rather than favouring the largest archive batch. Prefer a
    // record with concrete ingredient or process clues within the chosen province.
    const province = provinces.find(p => !used.has(p)) ?? provinces[0];
    if (!province) continue;
    const group = byProvince.get(province);
    const target = group.find(d => d.ingredients?.length || techniques(d).length) ?? group[0];
    const choices = [target];
    const distractors = shuffle(pool.filter(d => d.province !== province), rand);
    for (const card of [...distractors.filter(d => d.category === target.category), ...distractors]) {
      if (choices.some(c => c.name === card.name || c.province === card.province)) continue;
      choices.push(card);
      if (choices.length === 3) break;
    }
    // With fewer than three distinct names and provinces the clues would be ambiguous.
    if (choices.length !== 3) continue;
    used.add(province);
    stops.push({ target, choices: shuffle(choices, rand) });
  }
  return stops;
}

export function restoreRun(stops, saved) {
  if (!saved || !Number.isInteger(saved.index) || saved.index < 0 || saved.index > stops.length ||
      !Array.isArray(saved.picks) || !(saved.picks.length === saved.index ||
      (saved.index < stops.length && saved.picks.length === saved.index + 1))) return fresh();
  for (const [i, pick] of saved.picks.entries()) {
    if (!pick || typeof pick.hinted !== "boolean" || !stops[i].choices.some(c => c.id === pick.id)) return fresh();
  }
  return { index: saved.index, picks: [...saved.picks], hinted: saved.hinted === true };
}

export function choose(stops, state, id) {
  const stop = stops[state.index];
  if (!stop || state.picks.length !== state.index || !stop.choices.some(c => c.id === id)) return state;
  return { ...state, picks: [...state.picks, { id, hinted: state.hinted }] };
}

export function advance(stops, state) {
  if (state.index >= stops.length || !state.picks[state.index]) return state;
  return { ...state, index: state.index + 1, hinted: false };
}

export function stamps(stop, pick) {
  return pick?.id === stop.target.id ? (pick.hinted ? 1 : 2) : 0;
}
