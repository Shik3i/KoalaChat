import { t } from "./i18n";
import type { MatrixConnector } from "./matrix";

export function bindRecoverySettings(connector: MatrixConnector) {
  const dialog = document.querySelector<HTMLDialogElement>("#settings")!;
  const get = <T extends HTMLElement>(id: string) => dialog.querySelector<T>("#" + id)!;
  const status = get("recovery-status");
  const generate = get<HTMLButtonElement>("recovery-generate");
  const activate = get<HTMLFormElement>("recovery-activate");
  const generated = get<HTMLInputElement>("recovery-generated");
  const show = get<HTMLButtonElement>("recovery-show");
  const saved = get<HTMLInputElement>("recovery-saved");
  const restore = get<HTMLFormElement>("recovery-restore");
  const input = get<HTMLInputElement>("recovery-input");
  const refreshButton = get<HTMLButtonElement>("recovery-refresh");
  const action = restore.querySelector("button")!;
  const activateButton = activate.querySelector("button")!;
  let revision = 0;
  let busy = false;
  let resume = false;

  function clear() {
    ++revision;
    generated.value = input.value = "";
    generated.type = "password";
    show.textContent = t("recovery.showKey");
    show.setAttribute("aria-pressed", "false");
    saved.checked = false;
    activate.hidden = true;
  }

  async function refresh() {
    if (busy) return;
    clear();
    const current = revision;
    generate.hidden = restore.hidden = true;
    status.textContent = t("recovery.checking");
    try {
      const { defaultKey, backupVersion, backupReady, localIdentity, canResume } = await connector.recoveryStatus();
      if (current !== revision) return;
      resume = canResume;
      generate.hidden = Boolean(defaultKey || backupVersion || !localIdentity);
      restore.hidden = !(backupReady || resume);
      action.textContent = resume ? t("recovery.finishSetup") : t("recovery.restoreBackup");
      if (backupReady) status.textContent = t("recovery.present");
      else if (resume) status.textContent = t("recovery.canResume");
      else if (backupVersion || defaultKey) status.textContent = t("recovery.incomplete");
      else status.textContent = localIdentity ? t("recovery.noneSetup") : t("recovery.needsIdentity");
    } catch {
      if (current === revision) status.textContent = t("recovery.loadFailed");
    }
  }

  async function run(operation: () => Promise<void>, failure: string) {
    if (busy) return;
    busy = true;
    generate.disabled = input.disabled = action.disabled = activateButton.disabled = refreshButton.disabled = true;
    try {
      await operation();
    } catch {
      status.textContent = failure;
    } finally {
      busy = false;
      generate.disabled = input.disabled = action.disabled = activateButton.disabled = refreshButton.disabled = false;
    }
  }

  generate.onclick = () => {
    const current = revision;
    void run(async () => {
      const key = await connector.generateRecoveryKey();
      if (current !== revision || !dialog.open) return;
      generated.value = key;
      generate.hidden = false;
      activate.hidden = false;
      status.textContent = t("recovery.saveKeyPrompt");
    }, t("recovery.generateFailed"));
  };
  activate.onsubmit = (event) => {
    event.preventDefault();
    const key = generated.value;
    if (!key || !saved.checked) return;
    void run(async () => {
      status.textContent = t("recovery.activating");
      await connector.setupRecovery(key, false);
      clear();
      generate.hidden = true;
      restore.hidden = false;
      resume = false;
      action.textContent = t("recovery.restoreBackup");
      status.textContent = t("recovery.activated");
    }, t("recovery.activateFailed"));
  };
  restore.onsubmit = (event) => {
    event.preventDefault();
    const key = input.value;
    input.value = "";
    void run(async () => {
      status.textContent = resume ? t("recovery.activating") : t("recovery.restoring");
      if (resume) {
        await connector.setupRecovery(key, true);
        resume = false;
        action.textContent = t("recovery.restoreBackup");
        status.textContent = t("recovery.activated");
      } else {
        const { imported, total } = await connector.restoreRecovery(key);
        status.textContent = t("recovery.restored", { imported, total });
      }
    }, t("recovery.restoreFailed"));
  };
  refreshButton.onclick = () => void refresh();
  show.onclick = () => {
    const visible = generated.type === "password";
    generated.type = visible ? "text" : "password";
    show.textContent = visible ? t("recovery.hideKey") : t("recovery.showKey");
    show.setAttribute("aria-pressed", String(visible));
  };
  dialog.addEventListener("close", clear);
  for (const button of dialog.querySelectorAll<HTMLButtonElement>("[data-settings-page]")) {
    if (button.dataset.settingsPage !== "security") button.addEventListener("click", clear);
  }
  return () => void refresh();
}
