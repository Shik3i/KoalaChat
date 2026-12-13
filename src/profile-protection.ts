import { t } from "./i18n";
import type { Platform } from "./platform";

export function renderProfileProtection() {
  return `<section id="profile-protection" hidden>
    <h3 data-i18n="vault.title">${t("vault.title")}</h3>
    <div class="settings-card">
      <p class="setting-hint" data-i18n="vault.about">${t("vault.about")}</p>
      <div class="settings-actions"><button id="profile-protection-lock" type="button" data-i18n="vault.lock" hidden>${t("vault.lock")}</button></div>
      <details id="profile-protection-setup" class="settings-disclosure">
        <summary data-i18n="vault.setup">${t("vault.setup")}</summary>
        <form id="profile-protection-form" class="dialog-form">
          <label><span data-i18n="vault.passphrase">${t("vault.passphrase")}</span>
            <input id="profile-protection-passphrase" type="password" autocomplete="new-password" minlength="12" maxlength="1024" required>
          </label>
          <label><span data-i18n="vault.repeat">${t("vault.repeat")}</span>
            <input id="profile-protection-repeat" type="password" autocomplete="new-password" minlength="12" maxlength="1024" required>
          </label>
          <p class="setting-hint" data-i18n="vault.recoveryHint">${t("vault.recoveryHint")}</p>
          <label><span data-i18n="vault.recovery">${t("vault.recovery")}</span>
            <input id="profile-protection-recovery" type="text" readonly autocomplete="off">
          </label>
          <label class="setting-checkbox"><input id="profile-protection-backed-up" type="checkbox" required>
            <span data-i18n="vault.backedUp">${t("vault.backedUp")}</span>
          </label>
          <div class="settings-actions"><button class="primary" data-i18n="vault.enable">${t("vault.enable")}</button></div>
        </form>
      </details>
    </div>
  </section>`;
}

export function bindProfileProtection(platform: Platform, enabled: boolean, lock: () => void, beforeEnable: () => Promise<void>) {
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const root = get("profile-protection");
  if (!platform.enableProfileProtection) return;
  root.hidden = false;
  const setup = get<HTMLDetailsElement>("profile-protection-setup");
  const lockButton = get<HTMLButtonElement>("profile-protection-lock");
  lockButton.hidden = !enabled;
  lockButton.onclick = lock;
  setup.hidden = enabled;
  if (enabled) return;

  const form = get<HTMLFormElement>("profile-protection-form");
  const recovery = get<HTMLInputElement>("profile-protection-recovery");
  const settings = get<HTMLDialogElement>("settings");
  const status = get("settings-status");
  const reset = () => {
    setup.open = false;
    form.reset();
    recovery.value = "";
  };
  settings.addEventListener("close", reset);
  setup.ontoggle = () => {
    if (setup.open && !recovery.value) {
      recovery.value = [...crypto.getRandomValues(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    }
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    const passphrase = get<HTMLInputElement>("profile-protection-passphrase").value;
    if (passphrase !== get<HTMLInputElement>("profile-protection-repeat").value) {
      status.textContent = t("vault.mismatch");
      return;
    }
    const button = form.querySelector("button")!;
    button.disabled = true;
    status.textContent = t("vault.settingUp");
    try {
      await beforeEnable();
      await platform.enableProfileProtection!(passphrase, recovery.value);
      reset();
    } catch {
      status.textContent = t("vault.setupFailed");
    } finally {
      button.disabled = false;
    }
  };
}

const esc = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function showVaultUnlock(app: HTMLElement, platform: Platform) {
  app.innerHTML = `<section class="login" aria-labelledby="vault-title">
    <h1 id="vault-title">${esc(t("vault.title"))}</h1>
    <form id="private-vault-unlock">
      <label id="private-vault-credential-label"><span>${esc(t("vault.passphrase"))}</span>
        <input id="private-vault-credential" type="password" autocomplete="current-password" maxlength="1024" required autofocus>
      </label>
      <label><input id="private-vault-use-recovery" type="checkbox">
        <span>${esc(t("vault.useRecovery"))}</span>
      </label>
      <button class="primary">${esc(t("vault.unlock"))}</button>
      <p role="status" id="private-vault-status"></p>
    </form>
  </section>`;
  const form = app.querySelector<HTMLFormElement>("#private-vault-unlock")!;
  const credential = app.querySelector<HTMLInputElement>("#private-vault-credential")!;
  const recovery = app.querySelector<HTMLInputElement>("#private-vault-use-recovery")!;
  const status = app.querySelector<HTMLElement>("#private-vault-status")!;
  const button = form.querySelector("button")!;
  recovery.onchange = () => {
    app.querySelector("#private-vault-credential-label span")!.textContent = t(recovery.checked ? "vault.recovery" : "vault.passphrase");
    credential.value = "";
    credential.focus();
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    const value = recovery.checked ? credential.value.trim() : credential.value;
    credential.value = "";
    button.disabled = recovery.disabled = credential.disabled = true;
    status.textContent = t("vault.unlocking");
    try {
      if (await platform.unlockProfile!(value, recovery.checked)) return;
    } catch {
      // The vault remains closed when authentication or its storage fails.
    }
    status.textContent = t("vault.unlockFailed");
    button.disabled = recovery.disabled = credential.disabled = false;
    credential.focus();
  };
}
