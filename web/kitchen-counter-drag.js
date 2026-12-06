export function bindCounterDrag(stage, { onDrop, onDragStart, signal }) {
  const surface = stage.closest(".cook-player-surface") ?? stage;
  let gesture;
  let activeTarget;
  let handledClick;
  let frame;

  function clear() {
    gesture?.ghost?.remove();
    activeTarget?.removeAttribute("data-drag-over");
    stage.removeAttribute("data-dragging");
    cancelAnimationFrame(frame);
    frame = undefined;
    activeTarget = undefined;
    gesture = undefined;
  }

  function destination(x, y) {
    const node = document.elementFromPoint(x, y)?.closest("[data-counter-target]");
    return stage.contains(node) ? node : null;
  }

  function update() {
    frame = undefined;
    if (!gesture?.ghost) return;
    const { x, y, ghost } = gesture;
    const rect = surface.getBoundingClientRect();
    const rotated = surface.closest(".cook-touch") && matchMedia("(orientation: portrait)").matches;
    const localX = rotated ? y - rect.top : x - rect.left;
    const localY = rotated ? rect.right - x : y - rect.top;
    ghost.style.transform = `translate3d(${localX}px, ${localY}px, 0)`;
    const next = destination(x, y);
    if (next !== activeTarget) {
      activeTarget?.removeAttribute("data-drag-over");
      activeTarget = next;
      activeTarget?.setAttribute("data-drag-over", "");
    }
  }

  stage.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    handledClick = undefined;
    const grab = event.target.closest("[data-counter-grab]");
    const button = event.target.closest("button");
    if (button?.disabled || (!grab && (event.pointerType !== "touch" || !button))) return;
    gesture = { grab, button, id: event.pointerId, startX: event.clientX, startY: event.clientY,
      origin: grab?.closest("[data-counter-target]")?.dataset.counterTarget };
  }, { signal });

  stage.addEventListener("pointermove", event => {
    if (gesture?.id !== event.pointerId || !gesture.grab) return;
    const { grab, startX, startY } = gesture;
    if (!gesture.ghost && Math.hypot(event.clientX - startX, event.clientY - startY) > 9) {
      const art = onDragStart(grab);
      if (!art) return;
      stage.setPointerCapture(event.pointerId);
      gesture.ghost = document.createElement("div");
      gesture.ghost.className = "counter-drag-ghost";
      gesture.ghost.innerHTML = art;
      surface.append(gesture.ghost);
      stage.dataset.dragging = grab.dataset.counterGrab;
    }
    if (gesture.ghost) {
      gesture.x = event.clientX;
      gesture.y = event.clientY;
      frame ??= requestAnimationFrame(update);
    }
  }, { signal });

  stage.addEventListener("pointerup", event => {
    if (gesture?.id !== event.pointerId) return;
    const { grab, button, ghost, startX, startY, origin } = gesture;
    clear();
    if (ghost) {
      handledClick = event.pointerId;
      onDrop(grab, origin, destination(event.clientX, event.clientY)?.dataset.counterTarget);
    } else if (event.pointerType === "touch" && button && Math.hypot(event.clientX - startX, event.clientY - startY) <= 9) {
      handledClick = event.pointerId;
      button.click();
    }
  }, { signal });

  stage.addEventListener("click", event => {
    if (event.detail && handledClick !== undefined && (event.pointerId === handledClick || event.target === stage)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      handledClick = undefined;
    }
  }, { signal, capture: true });

  stage.addEventListener("pointercancel", event => { if (gesture?.id === event.pointerId) clear(); }, { signal });
  stage.addEventListener("lostpointercapture", event => {
    if (event.target === stage && gesture?.id === event.pointerId) clear();
  }, { signal });
  signal.addEventListener("abort", clear, { once: true });
}
