// First-party aggregate measurements. The server may issue an anonymous visitor
// cookie; JS never reads or creates it and sends no location, inputs or chat text.
// Session + X-Account guard against attributing an old tab to the wrong account.
const BEAT_MS = 15_000, IDLE_MS = 60_000;
const routes = {
  map:"map", atlas:"atlas", dish:"atlas", contribute:"atlas", coverage:"map", fun:"fun",
  kitchen:"kitchen", cook:"kitchen", cards:"cards", guess:"guess", account:"account", other:"other", admin:"admin",
};
const actions = {cooking_start:"kitchen", shop_start:"kitchen", guess_answer:"guess", cards_draw:"cards"};

export function createAnalytics(win, doc) {
  let owner, ownerRole, scope, timer, lastInput, lastTick, since, guestInit, guestReady;
  const dwell = new Map(); // Only the current 15-second window, keyed by coarse section.
  let route, item, pendingView, assistant = false, away = false;
  const allowed = () => win.navigator.globalPrivacyControl !== true &&
    ![win.navigator.doNotTrack, win.doNotTrack].includes("1");
  const foreground = () => !away && doc.visibilityState === "visible" && doc.hasFocus();
  const now = () => win.performance.now();
  const section = () => route && (assistant ? "assistant" : routes[route]);

  function send(event, area) {
    if (!scope || !area || !allowed() || !foreground()) return;
    const active = scope, actor = owner;
    const deliver = () => {
      if (scope !== active || !allowed() || !foreground()) return Promise.resolve(false);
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
    if (actor !== "guest" || guestReady) { deliver(); return; }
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
    } else {
      guestInit.then(ok => { if (ok) deliver(); });
    }
  }

  function showView() {
    if (!pendingView || !foreground() || !allowed()) return;
    pendingView = false;
    send("view", routes[route]);
    if (route === "dish") send("dish_open", "atlas");
  }
  function pause() {
    if (timer != null) win.clearInterval(timer);
    timer = lastTick = since = lastInput = undefined;
    dwell.clear();
  }
  function tick() {
    const t = now();
    // A suspended tab or sleeping machine must not report elapsed wall time.
    if (!foreground() || !allowed() || t - lastInput > IDLE_MS || t - lastTick > 3500) return pause();
    const area = section();
    if (!area) return pause();
    dwell.set(area, (dwell.get(area) || 0) + t - lastTick);
    lastTick = t;
    if (t - since >= BEAT_MS) {
      // Credit the section used most during this slice, not necessarily the one
      // visible on its final tick. No per-page time or navigation sequence is sent.
      let longest = area;
      for (const [key, ms] of dwell) if (ms > dwell.get(longest)) longest = key;
      send("engaged", longest);
      dwell.clear();
      since = t; // Never replay missed ticks.
    }
  }
  function interact(e) {
    if (!e.isTrusted || !section() || !allowed() || !foreground()) return;
    const t = now();
    if (timer != null && (t - lastInput >= IDLE_MS || t - lastTick > 3500)) pause();
    if (timer == null) {
      lastTick = since = t;
      timer = win.setInterval(tick, 1000);
    }
    lastInput = t; // Only the fact of interaction; never inspect the input or its target.
  }
  function stop() {
    scope?.abort();
    scope = owner = ownerRole = route = item = guestInit = undefined;
    assistant = away = pendingView = guestReady = false;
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
    for (const type of ["pointerdown", "pointermove", "keydown", "wheel", "click"]) doc.addEventListener(type, interact, opt);
    doc.addEventListener("visibilitychange", () => { if (foreground()) showView(); else pause(); }, opt);
    win.addEventListener("blur", e => { if (e.target === win) pause(); }, {signal:scope.signal});
    win.addEventListener("focus", showView, {signal:scope.signal});
    win.addEventListener("pagehide", () => { away = true; pause(); }, opt);
    win.addEventListener("pageshow", () => { away = false; showView(); }, opt);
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
        route = item = undefined; pendingView = assistant = false; pause(); return;
      }
      name = Object.hasOwn(routes, name) ? name : "other";
      if (name !== "dish" && name !== "cook") subject = undefined;
      if (name === route && subject === item) return;
      route = name; item = subject; pendingView = true; showView();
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
