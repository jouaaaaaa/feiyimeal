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
