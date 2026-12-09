// Lightweight, opt-in picture loops. A still image remains available for
// reduced-motion users and GIF bytes are never part of the homepage startup.
const images = [
  { id: "longjing", title: "龙井茶叶与炒锅", region: "浙江 · 杭州", note: "炒锅和扁平茶叶，带你近看龙井的手艺。" },
  { id: "duck", title: "挂炉烤鸭上桌", region: "北京 · 西城", note: "片鸭、薄饼与葱丝，是这份档案里的上桌线索。" },
];

export function homeDetailsMarkup(byId) {
  const visible = images.filter(image => byId.has(image.id));
  if (!visible.length) return "";
  return `<section class="edition-details" aria-labelledby="edition-details-title">
    <header class="edition-chapter-intro">
      <p class="edition-overline"><i aria-hidden="true"></i>风味近照</p>
      <h2 id="edition-details-title">再看近一点。</h2>
      <p>两张新配图，点按可看短循环动图。图像为风味示意，不是实拍工艺记录。</p>
    </header>
    <div class="edition-detail-grid">${visible.map(image => `<figure class="edition-detail" data-detail-loop>
        <div class="edition-detail-visual">
          <img src="/assets/home-detail-${image.id}.webp" width="512" height="384" loading="lazy" decoding="async"
            alt="${image.title}示意图" data-detail-poster>
          <img width="512" height="384" alt="" aria-hidden="true" data-detail-gif="/assets/home-detail-${image.id}.gif" hidden>
        </div>
        <figcaption>
          <p class="edition-detail-region">${image.region}</p>
          <h3>${image.title}</h3><p>${image.note}</p>
          <div class="edition-detail-actions">
            <button class="edition-detail-switch" type="button" data-detail-action data-title="${image.title}" hidden>播放动图</button>
            <a class="edition-more" href="#dish/${image.id}">查看非遗档案</a>
          </div>
          <p class="edition-detail-feedback" aria-live="polite" hidden>动图暂时无法加载，仍可查看图片。</p>
        </figcaption>
      </figure>`).join("")}</div>
    </section>`;
}

export function mountHomeDetails(root) {
  const cards = [...root.querySelectorAll("[data-detail-loop]")];
  if (!cards.length) return () => {};
  const abort = new AbortController();
  const opts = { signal: abort.signal };
  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  const state = new Map();
  for (const card of cards) {
    const button = card.querySelector("[data-detail-action]");
    const poster = card.querySelector("[data-detail-poster]");
    const gif = card.querySelector("[data-detail-gif]");
    const message = card.querySelector(".edition-detail-feedback");
    let active = false;
    function buttonText(label) {
      button.textContent = label;
      button.setAttribute("aria-label", `${label}：${button.dataset.title}`);
    }
    function stop() {
      if (!active) return;
      active = false;
      poster.hidden = false;
      gif.hidden = true;
      gif.removeAttribute("src");
      buttonText("播放动图");
    }
    gif.addEventListener("load", () => {
      if (!active || !gif.hasAttribute("src")) return;
      poster.hidden = true;
      gif.hidden = false;
      buttonText("停止动图");
    }, opts);
    gif.addEventListener("error", () => {
      if (!active) return;
      stop();
      message.hidden = false;
    }, opts);
    button.addEventListener("click", () => {
      message.hidden = true;
      if (active) { stop(); return; }
      // An explicit tap works even when reduced motion is set. It never autoplays.
      active = true;
      buttonText("取消播放");
      gif.src = gif.dataset.detailGif;
    }, opts);
    buttonText("播放动图");
    button.hidden = false;
    state.set(card, stop);
  }
  const stopAll = () => { for (const stop of state.values()) stop(); };
  preference.addEventListener?.("change", e => { if (e.matches) stopAll(); }, opts);
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopAll(); }, opts);
  const viewObserver = "IntersectionObserver" in window ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) state.get(entry.target)?.();
    }
  }, { threshold: .02 }) : null;
  for (const card of cards) viewObserver?.observe(card);
  return () => { abort.abort(); viewObserver?.disconnect(); stopAll(); };
}
