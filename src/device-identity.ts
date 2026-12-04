import { t } from "./i18n";
import type { MatrixConnector } from "./matrix";

function identityStatusMessage(identity: "absent" | "remote" | "local"): string {
  return identity === "absent" ? t("devices.absent") : identity === "remote" ? t("devices.remote") : t("devices.local");
}

export function bindDeviceIdentity(connector: MatrixConnector) {
  const dialog = document.querySelector<HTMLDialogElement>("#settings")!;
  const form = document.querySelector<HTMLFormElement>("#identity-setup")!;
  const password = document.querySelector<HTMLInputElement>("#identity-password")!;
  const status = document.querySelector<HTMLElement>("#identity-status")!;
  const start = document.querySelector<HTMLButtonElement>("#identity-start")!;
  const cancel = document.querySelector<HTMLButtonElement>("#identity-cancel")!;
  let revision = 0;
  let saving = false;
  let challenge: { resolve: (password: string) => void; reject: (error: Error) => void } | undefined;
  const cancelled = new Error("setup-cancelled");

  async function refresh() {
    if (saving) return;
    const current = ++revision;
    start.hidden = true;
    status.textContent = t("devices.checkingIdentity");
    try {
      const identity = await connector.deviceIdentity();
      if (current !== revision) return;
      start.hidden = identity !== "absent";
      status.textContent = identityStatusMessage(identity);
    } catch {
      if (current === revision) status.textContent = t("devices.identityCheckFailed");
    }
  }

  function endChallenge() {
    password.value = "";
    form.hidden = true;
    const pending = challenge;
    challenge = undefined;
    return pending;
  }

  function requestPassword() {
    if (!dialog.open || form.closest<HTMLElement>("section")?.hidden) throw cancelled;
    form.hidden = false;
    status.textContent = t("devices.passwordPrompt");
    password.focus();
    return new Promise<string>((resolve, reject) => { challenge = { resolve, reject }; });
  }

  form.onsubmit = (event) => {
    event.preventDefault();
    const value = password.value;
    endChallenge()?.resolve(value);
    status.textContent = t("devices.settingUpIdentity");
  };
  cancel.onclick = () => endChallenge()?.reject(cancelled);
  dialog.addEventListener("close", () => endChallenge()?.reject(cancelled));
  for (const button of dialog.querySelectorAll<HTMLButtonElement>("[data-settings-page]")) {
    if (button.dataset.settingsPage !== "security") {
      button.addEventListener("click", () => endChallenge()?.reject(cancelled));
    }
  }

  start.onclick = async () => {
    if (saving || start.hidden) return;
    saving = true;
    ++revision;
    start.hidden = true;
    status.textContent = t("devices.settingUpIdentity");
    let failure: string | undefined;
    try {
      await connector.setupDeviceIdentity(requestPassword);
    } catch (error) {
      failure = error === cancelled ? t("devices.setupCancelled") : t("devices.setupFailed");
    } finally {
      saving = false;
      await refresh();
      if (failure && !start.hidden) status.textContent = failure;
    }
  };
  return refresh;
}
