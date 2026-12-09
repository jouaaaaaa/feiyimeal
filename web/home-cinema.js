// The approved VEX-inspired first screen, using our own food artwork and
// real internal routes. It owns only its own controls and media lifecycle.
const tallQuery = "(max-aspect-ratio: 1/1)";
const cinemaSrc = (portrait, format) => `/assets/home-cinema-${portrait ? "tall" : "wide"}-v2.${format}`;

export function cinemaMarkup(hasFeaturedDish) {
  const caption = `<span class="xwc-caption-eyebrow">本期风味　广西柳州</span><strong>柳州螺蛳粉</strong>`;
  return `<section class="xwc-hero" aria-labelledby="new-hero-title">
    <div class="xwc-media" aria-hidden="true">
      <picture>
        <source media="${tallQuery}" srcset="${cinemaSrc(true, "webp")}">
        <img src="${cinemaSrc(false, "webp")}" width="1440" height="810" fetchpriority="high" alt="">
      </picture>
      <video muted playsinline loop preload="none" disablepictureinpicture></video>
    </div>
    <div class="xwc-hero-bottom">
      <div class="xwc-intro">
        <p class="xwc-label"><span>中国饮食技艺档案</span></p>
        <h1 id="new-hero-title"><span>从一味，</span><span>识一方。</span></h1>
        <p class="xwc-description">循一张地图，遇见地方风味和代代相传的手艺。</p>
        <div class="xwc-actions">
          <a class="xwc-primary" href="#map">探索美食地图</a>
          <a class="xwc-secondary xwc-glass" href="#atlas">浏览美食档案</a>
        </div>
      </div>
      <aside class="xwc-caption-area" aria-label="画面里的美食">
        ${hasFeaturedDish ? `<a class="xwc-caption xwc-glass" href="#dish/luosifen">${caption}</a>` :
          `<div class="xwc-caption xwc-glass">${caption}</div>`}
        <button class="xwc-pause xwc-glass" type="button" aria-label="播放背景动效" title="播放背景动效" hidden>
          <svg class="play" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M8 5.75 18 12 8 18.25Z" fill="currentColor"/></svg>
          <svg class="stop" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M9 6v12m6-12v12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        </button>
      </aside>
    </div>
  </section>`;
}

export function mountCinema(root) {
  const media = root.querySelector(".xwc-media");
  if (!media) return () => {};
  const video = media.querySelector("video"), poster = media.querySelector("img");
  const control = root.querySelector(".xwc-pause");
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const tall = matchMedia(tallQuery);
  const abort = new AbortController(), options = { signal: abort.signal };
  const supportsObserver = "IntersectionObserver" in window;
  const auto = () => !still.matches && !navigator.connection?.saveData &&
    document.documentElement.dataset.backgroundMotion !== "off";
  let requested = auto(), visible = !supportsObserver, source, pending = 0;

  control.hidden = false;
  function label() {
    const text = requested ? "暂停背景动效" : "播放背景动效";
    control.toggleAttribute("data-playing", requested);
    control.setAttribute("aria-label", text);
    control.title = text;
  }
  function update(force = false) {
    label();
    const attempt = ++pending;
    if (!requested || !visible || document.hidden || (!force && !poster.complete)) {
      video.pause();
      return;
    }
    const next = cinemaSrc(tall.matches, "mp4");
    if (source !== next) {
      media.removeAttribute("data-playing");
      video.src = source = next;
    }
    video.play().catch(() => {
      if (attempt === pending && !abort.signal.aborted) {
        requested = false;
        label();
      }
    });
  }
  function resetPreference() {
    requested = auto();
    if (!requested) {
      media.removeAttribute("data-playing");
      if (video.readyState > 0) video.currentTime = 0;
    }
    update();
  }

  video.muted = true;
  video.addEventListener("playing", () => {
    // Ignore a stale playing event after rotation or an immediate route change.
    if (requested && source === cinemaSrc(tall.matches, "mp4") && visible && !document.hidden) {
      media.setAttribute("data-playing", "");
    }
  }, options);
  video.addEventListener("error", () => {
    source = undefined;
    requested = false;
    media.removeAttribute("data-playing");
    label();
  }, options);
  poster.addEventListener("load", () => update(), options);
  poster.addEventListener("error", () => update(), options);
  control.addEventListener("click", () => { requested = !requested; update(true); }, options);
  still.addEventListener?.("change", resetPreference, options);
  tall.addEventListener?.("change", () => {
    // Even when paused, never leave a frozen widescreen movie over the new
    // portrait poster (or vice versa). Drop the old decoder without fetching
    // the other movie unless playback is currently requested.
    pending++;
    media.removeAttribute("data-playing");
    video.pause();
    if (video.hasAttribute("src")) { video.removeAttribute("src"); video.load(); }
    source = undefined;
    update();
  }, options);
  document.addEventListener("visibilitychange", () => update(), options);
  const preference = new MutationObserver(resetPreference);
  preference.observe(document.documentElement, { attributes: true, attributeFilter: ["data-background-motion"] });
  const observer = supportsObserver ? new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    update();
  }, { threshold: .12 }) : null;
  observer?.observe(media);
  update();

  return () => {
    pending++;
    abort.abort();
    observer?.disconnect();
    preference.disconnect();
    video.pause();
    if (source) {
      video.removeAttribute("src");
      video.load();
    }
  };
}
