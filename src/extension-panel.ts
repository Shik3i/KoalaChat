import { t } from "./i18n";
import type { PanelAction } from "./extension-host";

/**
 * The one dialog extensions draw into. Content comes from the extension as DOM nodes (never HTML
 * strings from outside), actions are buttons. Escape and "Close" dismiss it; focus returns to where it was.
 */
export function showExtensionPanel(options: { title: string; body: HTMLElement; actions?: PanelAction[] }): { close(): void } {
  let dialog = document.getElementById("extension-panel") as HTMLDialogElement | null;
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "extension-panel";
    dialog.className = "extension-panel";
    dialog.setAttribute("aria-labelledby", "extension-panel-title");
    dialog.innerHTML = `
      <header class="dialog-head"><h2 id="extension-panel-title"></h2></header>
      <div class="extension-panel-body"></div>
      <div class="extension-panel-actions"></div>`;
    document.body.append(dialog);
  }
  const current = dialog;
  const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  current.querySelector("#extension-panel-title")!.textContent = options.title;
  current.querySelector(".extension-panel-body")!.replaceChildren(options.body);
  const close = () => {
    if (current.open) current.close();
  };
  current.onclose = () => returnFocus?.focus({ preventScroll: true });
  const buttons = (options.actions ?? []).map((action) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = action.primary ? "primary" : "";
    button.textContent = action.label;
    button.onclick = async () => {
      button.disabled = true;
      try {
        if (await action.run() !== false) close();
      } finally {
        button.disabled = false;
      }
    };
    return button;
  });
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.textContent = t("common.close");
  dismiss.onclick = close;
  current.querySelector(".extension-panel-actions")!.replaceChildren(dismiss, ...buttons);
  if (!current.open) current.showModal();
  (buttons.find((button) => button.classList.contains("primary")) ?? dismiss).focus();
  return { close };
}
