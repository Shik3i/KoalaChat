import type { MatrixConnector } from "./matrix";

const messages = {
  absent: "Für dieses Konto ist noch keine Geräteidentität eingerichtet.",
  remote: "Geräteidentität vorhanden. Die privaten Identitätsschlüssel fehlen auf diesem Gerät.",
  local: "Geräteidentität eingerichtet. Die Identitätsschlüssel sind auf diesem Gerät verfügbar.",
};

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
  const cancelled = new Error("Einrichtung abgebrochen");

  async function refresh() {
    if (saving) return;
    const current = ++revision;
    start.hidden = true;
    status.textContent = "Geräteidentität wird geprüft …";
    try {
      const identity = await connector.deviceIdentity();
      if (current !== revision) return;
      start.hidden = identity !== "absent";
      status.textContent = messages[identity];
    } catch {
      if (current === revision) status.textContent = "Geräteidentität konnte nicht geprüft werden.";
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
    status.textContent = "Der Homeserver verlangt dein Passwort.";
    password.focus();
    return new Promise<string>((resolve, reject) => { challenge = { resolve, reject }; });
  }

  form.onsubmit = (event) => {
    event.preventDefault();
    const value = password.value;
    endChallenge()?.resolve(value);
    status.textContent = "Geräteidentität wird eingerichtet …";
  };
  cancel.onclick = () => endChallenge()?.reject(cancelled);
  dialog.addEventListener("close", () => endChallenge()?.reject(cancelled));
  for (const button of dialog.querySelectorAll<HTMLButtonElement>("[data-settings-page]")) {
    if (button.dataset.settingsPage !== "devices") {
      button.addEventListener("click", () => endChallenge()?.reject(cancelled));
    }
  }

  start.onclick = async () => {
    if (saving || start.hidden) return;
    saving = true;
    ++revision;
    start.hidden = true;
    status.textContent = "Geräteidentität wird eingerichtet …";
    let failure: string | undefined;
    try {
      await connector.setupDeviceIdentity(requestPassword);
    } catch (error) {
      failure = error === cancelled ? "Einrichtung abgebrochen." : "Einrichtung fehlgeschlagen. Bestätigung und Verbindung prüfen.";
    } finally {
      saving = false;
      await refresh();
      if (failure && !start.hidden) status.textContent = failure;
    }
  };
  return refresh;
}
