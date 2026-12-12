let dialog;

export function confirmAction({ title, message, action, trigger }) {
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.className = "action-dialog";
    dialog.setAttribute("aria-labelledby", "action-dialog-title");
    dialog.setAttribute("aria-describedby", "action-dialog-description");
    dialog.innerHTML = `<form method="dialog">
      <span class="dragon-float" data-dragon="guess" aria-hidden="true"></span>
      <h2 id="action-dialog-title"></h2>
      <p id="action-dialog-description"></p>
      <div class="actions">
        <button class="button" value="cancel" autofocus>取消</button>
        <button class="button primary destructive" value="confirm"></button>
      </div>
    </form>`;
    document.body.append(dialog);
  }
  if (dialog.open) return Promise.resolve(false);
  dialog.querySelector("h2").textContent = title;
  dialog.querySelector("p").textContent = message;
  dialog.querySelector("[value=confirm]").textContent = action;
  dialog.returnValue = "cancel";
  return new Promise(resolve => {
    dialog.addEventListener("close", () => {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      resolve(dialog.returnValue === "confirm");
    }, { once: true });
    dialog.showModal();
  });
}
