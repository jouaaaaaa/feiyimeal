// First-party aggregate measurements. The server may issue an anonymous visitor
// cookie; JS never reads or creates it and sends no location, inputs or chat text.
// Session + X-Account guard against attributing an old tab to the wrong account.
const BEAT_MS = 15_000, MAX_GAP_MS = 20_000;
const routes = {
  festivals:"atlas", festival:"atlas", topics:"atlas",
  home:"home", map:"map", atlas:"atlas", dish:"atlas", support:"atlas", contribute:"atlas", coverage:"map", fun:"fun",
  kitchen:"kitchen", cook:"kitchen", cards:"cards", guess:"guess", account:"account", settings:"account",
  shop:"other", buy:"other", checkout:"account", places:"map", place:"map", other:"other", admin:"admin",
};
const actions = {cooking_start:"kitchen", shop_start:"kitchen", guess_answer:"guess", cards_draw:"cards"};

export function createAnalytics(win, doc) {
  let owner, ownerRole, scope, timer, lastTick, lastWall, since, guestInit, guestReady, viewInFlight;
  const dwell = new Map(); // Only the current 15-second window, keyed by coarse section.
  let route, item, pendingView, assistant = false, away = false;
  const allowed = () => win.navigator.globalPrivacyControl !== true &&
    ![win.navigator.doNotTrack, win.doNotTrack].includes("1");
  const measuring = () => !away && allowed();
  const now = () => win.performance.now();
  const section = () => route && (assistant ? "assistant" : routes[route]);

  function send(event, area) {
    if (!scope || !area || !measuring()) return;
    const active = scope, actor = owner;
    const deliver = () => {
      if (scope !== active || !measuring()) return Promise.resolve(false);
      try {
        return win.fetch("/api/analytics", {
          method:"POST", mode:"same-origin", credentials:"same-origin", redirect:"error",
          referrerPolicy:"no-referrer", cache:"no-store", signal:active.signal,
          headers:{"Content-Type":"application/json", "X-Account":String(actor)},
          body:JSON.stringify({event, section:area}),
        }).then(r => {
          if (scope === active && (r.status === 401 || r.status === 403)) stop();
          return r.ok ?? r.status === 200;
        }).catch(() => false);
      } catch { return Promise.resolve(false); }
    };
    if (actor !== "guest" || guestReady) return deliver();
    if (!guestInit) {
      if (event !== "view") return;
      const locks = win.navigator.locks;
      // Where available, serialize first visits across tabs before they mint a cookie.
      const init = locks?.request ? Promise.resolve().then(() => locks.request("xunwei-metrics-init", deliver))
        : deliver();
      guestInit = init.catch(() => false).then(ok => {
        if (scope === active) { guestInit = undefined; guestReady = ok; }
        return ok;
      });
      return guestInit;
    } else {
      return guestInit.then(ok => ok && deliver());
    }
  }

  function showView() {
    if (!pendingView || viewInFlight === pendingView || !measuring()) return;
    const view = viewInFlight = pendingView;
    const active = scope;
    const result = send("view", view.area);
    if (view.dish && !view.retried) send("dish_open", "atlas");
    view.retried = true;
    Promise.resolve(result).then(ok => {
      if (scope !== active) return;
      if (viewInFlight === view) viewInFlight = undefined;
      if (ok && pendingView === view) pendingView = undefined;
    });
  }
  function pause() {
    if (timer != null) win.clearInterval(timer);
    timer = lastTick = lastWall = since = undefined;
    dwell.clear();
  }
  function start() {
    if (!scope || !section() || !measuring()) return;
    showView();
    if (timer != null) return;
    lastTick = since = now();
    lastWall = win.Date.now();
    timer = win.setInterval(tick, 1000);
  }
  function tick() {
    const area = section();
    if (!area || !measuring()) return pause();
    const t = now(), wall = win.Date.now();
    // Short timer delays are normal in background tabs. Do not backfill time
    // when a tab or device was suspended; resume automatically on the next tick.
    if (t - lastTick > MAX_GAP_MS || wall - lastWall > MAX_GAP_MS) {
      dwell.clear();
      since = t;
    } else {
      dwell.set(area, (dwell.get(area) || 0) + t - lastTick);
    }
    lastTick = t;
    lastWall = wall;
    if (t - since >= BEAT_MS) {
      let longest = area;
      for (const [key, ms] of dwell) if (ms > dwell.get(longest)) longest = key;
      showView(); // retry the last view if a transient network error prevented it
      send("engaged", longest);
      dwell.clear();
      since = t;
    }
  }
  function stop() {
    scope?.abort();
    scope = owner = ownerRole = route = item = guestInit = pendingView = viewInFlight = undefined;
    assistant = away = guestReady = false;
    pause();
  }
  function setUser(user) {
    const next = allowed() ? (!user ? "guest" : ["user","admin"].includes(user.role) ? user.id : undefined) : undefined;
    if (owner === next) return;
    stop();
    if (next == null) return;
    owner = next;
    ownerRole = user?.role;
    scope = new AbortController();
    const opt = {signal:scope.signal, capture:true, passive:true};
    const resume = () => { away = false; start(); };
    const suspend = () => { away = true; pause(); };
    doc.addEventListener("visibilitychange", start, opt);
    doc.addEventListener("freeze", suspend, opt);
    doc.addEventListener("resume", resume, opt);
    win.addEventListener("pagehide", suspend, opt);
    win.addEventListener("pageshow", resume, opt);
  }
  return {
    setUser, stop,
    visit(name, subject) {
      if (!scope) return;
      if (timer != null) tick();
      // Credential pages are never measured. The admin screen is recorded only
      // by the authenticated admin; the server checks the role for this section.
      // Unrecognised paths are collapsed, and queries/IDs are not sent.
      if (["login", "register"].includes(name) || (name === "admin" && ownerRole !== "admin")) {
        route = item = pendingView = undefined; assistant = false; pause(); return;
      }
      name = Object.hasOwn(routes, name) ? name : "other";
      if (name !== "dish" && name !== "cook") subject = undefined;
      if (name === route && subject === item) return;
      route = name; item = subject; pendingView = {area:routes[name], dish:name === "dish"}; start();
    },
    action(event, user) {
      if (scope && section() && (user?.id ?? "guest") === owner && Object.hasOwn(actions, event)) send(event, actions[event]);
    },
    assistant(open) {
      if (!scope || !route || assistant === open) return;
      if (timer != null) tick();
      assistant = open;
      if (open) send("assistant_open", "assistant");
    },
  };
}

export const analytics = typeof window !== "undefined" ? createAnalytics(window, document) : null;
