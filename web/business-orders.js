// Local interaction state only. Real ticket acceptance and rewards always belong to the server.
export function practiceTicket(recipe) {
  const steps = recipe.workshop || [];
  const step = steps.find(s => s.action !== "put" && s.ingredients?.length) || steps.find(s => s.ingredients?.length);
  if (!step) return null;
  const ingredients = [...new Set(step.ingredients)].slice(0, 3);
  return { ingredients, tool: step.tool, action: step.action, price: 4 + 2 * ingredients.length };
}
export function counterShelf(order, recipe, ticket) {
  const desired = [...new Set(order.ingredients)];
  const pantry = [...new Set([...(recipe.amounts || []).map(s => s.name),
    ...recipe.workshop.flatMap(s => s.ingredients)])].filter(n => n && !desired.includes(n));
  if (!pantry.length) return desired;
  desired.splice(ticket % (desired.length + 1), 0, pantry[ticket % pantry.length]);
  return desired;
}
export function ticketPlate(order, selected, cooked) {
  if (!cooked) return [];
  return [...new Set(order.ingredients)].filter(name => selected.has(name)).map(name => [name, order.action]);
}
export function ticketPrice(order, selected) {
  const count = ticketPlate(order, selected, true).length;
  return count ? Math.max(1, Math.floor(order.price * count / order.ingredients.length)) : 0;
}

const otherTechnique = {
  bake: "steam", boil: "simmer", brush: "pour", cut: "mix", dry: "shake",
  filter: "mix", flip: "simmer", fry: "steam", grind: "press", knead: "roll",
  mix: "pound", pound: "grind", pour: "mix", press: "grind", pull: "roll",
  put: "mix", roll: "knead", shake: "dry", simmer: "boil", steam: "bake", wrap: "press",
};

export function techniquePuzzle(order, recipe, ticket) {
  const steps = recipe.workshop || [];
  const match = steps.find(step => step.tool === order.tool && step.action === order.action &&
    order.ingredients.every(name => step.ingredients.includes(name)));
  // Another step from this station makes a more believable choice than a random verb.
  const alternative = steps.find(step => step.tool === order.tool && step.action !== order.action &&
    step.action !== "put" && otherTechnique[step.action])?.action || otherTechnique[order.action];
  // Some techniques have a strongly suggested tool. No test if the workshop has no reliable clue.
  if (!match?.name || !alternative) return { clue: "", choices: [order.action] };
  const choices = [order.action, alternative];
  if ((ticket + order.ingredients.join("").length) % 2) choices.reverse();
  return { clue: match.name, choices };
}

export function updateOrderStreak({ current, best }, { fullPrice, firstTry }) {
  const next = fullPrice && firstTry ? current + 1 : 0;
  return { current: next, best: Math.max(best, next) };
}
