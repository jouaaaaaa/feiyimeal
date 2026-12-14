// Orders use active play time, in milliseconds. Replay the same compact journal
// after a pause or reload; the server validates it again when closing the shop.
export function openDay(shop, saved) {
  const { plan, orders, owned } = shop;
  const day = {
    plan, owned, now: 0, events: [], stock: Array(3).fill(plan.capacity),
    orders: orders.map((order, id) => ({ ...order, id, done: false })),
    prepUntil: 0, finishing: false, shelf: Array(plan.slots ?? 0).fill(null),
    pan: null, ready: null, tray: null, pending: 0, revenue: 0,
    threat: null, stolen: 0, sold: 0, lost: 0,
  };
  if (saved?.id === shop.revision) {
    for (const [at, action, key] of saved.events) {
      advance(day, at);
      operate(day, action, key);
    }
    advance(day, saved.elapsed);
  }
  return day;
}

export function customers(day) {
  return day.orders.filter(order => !order.done && order.at <= day.now);
}

export function nextOrder(day) {
  return day.orders.find(order => order.at > day.now);
}

export function isDone(day) {
  return day.now >= day.plan.duration || (!day.pending && day.orders.every(order => order.done));
}

export function advance(day, time) {
  day.now = Math.min(day.plan.duration, Math.max(day.now, Math.floor(time)));
  for (const order of day.orders) {
    if (!order.done && day.now >= order.at + order.patience) {
      order.done = true;
      day.lost++;
    }
  }
  if (day.threat !== null && day.now >= day.threat + 4000) {
    day.stolen += day.pending;
    day.pending = 0;
    day.threat = null;
  }
  if (day.owned.includes("pack") && day.finishing && day.tray === null && day.ready !== null && day.now >= day.ready) {
    pack(day);
  }
}

function startCooking(day, at) {
  const finishMs = day.plan.finishMs ?? 0;
  day.finishing = !finishMs || day.owned.includes("chef");
  day.ready = at + day.plan.cookMs + (day.finishing ? finishMs : 0);
}

export function panPhase({ now, pan, prepUntil, ready, finishing, plan }) {
  if (pan === null) return { action: "empty" };
  if (now < prepUntil) return { action: "preparing", until: prepUntil, duration: plan.prepMs };
  if (ready === null) return { action: "cook" };
  if (now >= ready) return { action: finishing ? "pack" : "season" };
  const end = ready - (finishing ? plan.finishMs ?? 0 : 0);
  return now < end ? { action: "cooking", until: end, duration: plan.cookMs } :
    { action: "finishing", until: ready, duration: plan.finishMs };
}

function pack(day) {
  day.tray = day.pan;
  day.pan = day.ready = null;
}

export function operate(day, action, key = 0) {
  const { now, pan, tray, plan, owned, ready, stock } = day;
  if (now >= plan.duration) return "今日已打烊";
  if (day.events.length >= 2048) return "本轮操作已满，请在暂停菜单打烊";
  switch (action) {
    case "pick":
      if (pan !== null) return "灶台上还有一份，先装盘或回收";
      if (!stock[key]) return "食材用完了，点空篮补货";
      stock[key]--;
      if (!stock[key] && owned.includes("restock")) stock[key] = plan.capacity;
      day.pan = key;
      day.prepUntil = now + (plan.prepMs ?? 0);
      day.finishing = false;
      if (owned.includes("start")) startCooking(day, day.prepUntil);
      break;
    case "fill":
      if (stock[key] >= plan.capacity) return "料篮已满";
      stock[key] = plan.capacity;
      break;
    case "cook":
      if (pan === null) return "先点下方的食材篮取料";
      if (now < day.prepUntil) return "还在备料，请稍候";
      if (ready !== null) return "正在制作，趁现在可以收钱";
      startCooking(day, now);
      break;
    case "season":
      if (ready === null || now < ready || day.finishing) return "请等烹饪完成再收尾";
      day.finishing = true;
      day.ready = now + plan.finishMs;
      break;
    case "shelve":
      if (!Number.isInteger(key) || key < 0 || key >= day.shelf.length) return "没有这个位置";
      if (tray === null && day.shelf[key] === null) return "装盘后点这里暂存成品";
      [day.tray, day.shelf[key]] = [day.shelf[key], tray];
      break;
    case "pack":
      if (!day.finishing || pan === null || ready === null || now < ready) return "做好后再装盘";
      if (tray !== null) return "先把盘里的菜送给客人或放到成品区";
      pack(day);
      break;
    case "clear": {
      const item = tray ?? pan;
      if (item === null) return "没有需要回收的菜";
      stock[item] = Math.min(plan.capacity, stock[item] + 1);
      if (tray !== null) day.tray = null;
      else day.pan = day.ready = null;
      break;
    }
    case "invite":
      if (customers(day).length || nextOrder(day)?.id !== key) return "客人已经到了";
      day.orders[key].at = now;
      break;
    case "serve": {
      const order = day.orders[key];
      if (!order || order.done || order.at > now) return "这位客人已经离开了";
      if (tray === null) return "先做好菜，装盘后点客人或拖给客人";
      order.done = true;
      if (tray !== order.item) {
        day.lost++;
        break; // The plate is still available to serve or recycle.
      }
      day.sold++;
      day.tray = null;
      if (owned.includes("cashier")) day.revenue += plan.prices[tray];
      else {
        day.pending += plan.prices[tray];
        if (order.risk && day.threat === null) day.threat = now + (plan.safeMs ?? 2500);
      }
      break;
    }
    case "cash":
      if (!day.pending) return "客人付款后，点这里收金币";
      day.revenue += day.pending;
      day.pending = 0;
      day.threat = null;
      break;
    case "guard":
      if (day.threat === null || now < day.threat) return "钱箱很安全";
      day.threat = null;
      break;
    default:
      return "请选择工作台上的物品";
  }
  day.events.push([now, action, key]);
  advance(day, now);
  return "";
}
