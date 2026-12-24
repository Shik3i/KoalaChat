import { t } from "./i18n";

export type ConfirmOptions = {
  /** Label of the confirming button. Defaults to "Continue". */
  confirmLabel?: string;
  /** Destructive actions get the danger styling and focus starts on "Cancel". */
  danger?: boolean;
  title?: string;
};

const warningIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 3.9 2.4 17.6A2 2 0 0 0 4.1 20.6h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 4h.01"/></svg>';
const questionIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.2a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.3-2.5 3.9m0 3h.01"/></svg>';

let pending: ((value: boolean) => void) | undefined;

/**
 * Themed replacement for `window.confirm`. Resolves `true` only when the user picks the
 * confirming button; Escape, the backdrop and "Cancel" resolve `false`.
 */
export function confirmAction(message: string, options: ConfirmOptions = {}): Promise<boolean> {
  pending?.(false);
  let dialog = document.getElementById("confirm-dialog") as HTMLDialogElement | null;
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "confirm-dialog";
    dialog.className = "confirm-dialog";
    dialog.setAttribute("aria-labelledby", "confirm-dialog-title");
    dialog.setAttribute("aria-describedby", "confirm-dialog-message");
    dialog.innerHTML = `
      <div class="confirm-dialog-icon"></div>
      <div class="confirm-dialog-text">
        <h2 id="confirm-dialog-title"></h2>
        <p id="confirm-dialog-message"></p>
      </div>
      <div class="confirm-dialog-actions">
        <button type="button" data-confirm-cancel></button>
        <button type="button" data-confirm-accept></button>
      </div>`;
    document.body.append(dialog);
  }
  const current = dialog;
  const accept = current.querySelector<HTMLButtonElement>("[data-confirm-accept]")!;
  const cancel = current.querySelector<HTMLButtonElement>("[data-confirm-cancel]")!;
  current.classList.toggle("danger", Boolean(options.danger));
  current.querySelector(".confirm-dialog-icon")!.innerHTML = options.danger ? warningIcon : questionIcon;
  current.querySelector("#confirm-dialog-title")!.textContent = options.title ?? t("common.confirmTitle");
  current.querySelector("#confirm-dialog-message")!.textContent = message;
  cancel.textContent = t("common.cancel");
  accept.textContent = options.confirmLabel ?? t("common.continue");
  accept.className = options.danger ? "danger-solid" : "primary";
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  return new Promise<boolean>((resolve) => {
    const finish = (value: boolean) => {
      if (pending !== settle) return;
      pending = undefined;
      current.onclose = null;
      current.oncancel = null;
      current.onclick = null;
      if (current.open) current.close();
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
      resolve(value);
    };
    const settle = finish;
    pending = settle;
    accept.onclick = () => finish(true);
    cancel.onclick = () => finish(false);
    current.oncancel = (event) => { event.preventDefault(); finish(false); };
    current.onclose = () => finish(false);
    current.onclick = (event) => {
      if (event.target !== current) return;
      const box = current.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) {
        finish(false);
      }
    };
    current.showModal();
    (options.danger ? cancel : accept).focus();
  });
}
