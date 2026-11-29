import type { Platform } from "./platform";
import { icon } from "./workspace";

const choices = {
  mode: ["system", "dark", "light"],
  accent: ["violet", "mint", "blue", "rose", "amber"],
  density: ["comfortable", "compact"],
  text: ["small", "normal", "large"],
  bubbles: ["rounded", "square"],
  font: ["system", "serif"],
  width: ["reading", "wide"],
} as const;

type Choice = keyof typeof choices;
export type Appearance = { [K in Choice]: typeof choices[K][number] };

export const defaultAppearance: Appearance = {
  mode: "dark", accent: "violet", density: "comfortable", text: "normal",
  bubbles: "rounded", font: "system", width: "reading",
};

const labels: { [K in Choice]: { title: string; values: readonly string[] } } = {
  mode: { title: "Farbschema", values: ["System", "Dunkel", "Hell"] },
  accent: { title: "Akzentfarbe", values: ["Violett", "Minze", "Blau", "Rosé", "Bernstein"] },
  density: { title: "Dichte", values: ["Geräumig", "Kompakt"] },
  text: { title: "Schriftgröße", values: ["Klein", "Standard", "Groß"] },
  bubbles: { title: "Nachrichtenform", values: ["Rund", "Kantig"] },
  font: { title: "Schrift in Nachrichten", values: ["Systemschrift", "Serifenschrift"] },
  width: { title: "Verlaufbreite", values: ["Lesebreite", "Fensterbreite"] },
};

const keys = Object.keys(choices) as Choice[];

export function parseAppearance(value: unknown): Appearance | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return;
  const input = value as Record<string, unknown>;
  if (Object.keys(input).length !== keys.length || !keys.every((key) =>
    Object.hasOwn(input, key) && (choices[key] as readonly unknown[]).includes(input[key]))) return;
  return Object.fromEntries(keys.map((key) => [key, input[key]])) as Appearance;
}

export function applyAppearance(appearance: Appearance) {
  for (const field of keys) document.documentElement.dataset[field] = appearance[field];
}

const fields = keys.map((field) => `<label class="setting-field"><span>${labels[field].title}</span>
  <select name="${field}">${choices[field].map((value, i) =>
    `<option value="${value}">${labels[field].values[i]}</option>`).join("")}</select></label>`).join("");

export const settingsTemplate = `
  <dialog id="settings" class="settings" aria-labelledby="settings-title">
    <header class="dialog-head"><h2 id="settings-title">Einstellungen</h2><form method="dialog"><button class="icon-button" aria-label="Schließen">${icon("close")}</button></form></header>
    <div class="settings-layout">
      <nav id="settings-nav" aria-label="Einstellungsbereiche">
        <button type="button" data-settings-page="appearance" aria-current="true">Darstellung</button>
        <button type="button" data-settings-page="profiles" aria-current="false">Profile</button>
        <button type="button" data-settings-page="account" aria-current="false">Konto</button>
        <button type="button" data-settings-page="devices" aria-current="false">Geräte</button>
        <button type="button" data-settings-page="recovery" aria-current="false">Schlüsselsicherung</button>
      </nav>
      <section id="settings-appearance" class="settings-content" aria-label="Darstellung">
        <div class="appearance-preview" aria-label="Live-Vorschau">
          <span class="list-label">Vorschau</span>
          <div class="sample-message">Wie sieht dein Chat aus?</div>
          <div class="sample-message outgoing">So sieht er aus.</div>
        </div>
        <form id="appearance-form">${fields}</form>
        <button id="appearance-reset" type="button">Standard wiederherstellen</button>
      </section>
      <section id="settings-profiles" class="settings-content" aria-label="Profile" hidden>
        <h3>Vorlagen</h3>
        <div class="preset-list">
          <button type="button" data-preset="night"><span class="preset-swatch night"></span> Nachtviolett</button>
          <button type="button" data-preset="paper"><span class="preset-swatch paper"></span> Papier</button>
          <button type="button" data-preset="native"><span class="preset-swatch native"></span> System</button>
        </div>
        <h3>Profildatei</h3>
        <div class="profile-actions">
          <button id="profile-import-button" type="button">Importieren</button>
          <input id="profile-import" type="file" accept=".json,application/json" hidden>
          <button id="profile-export" type="button">Exportieren</button>
        </div>
      </section>
      <section id="settings-account" class="settings-content" aria-label="Konto" hidden>
        <dl class="account-details">
          <dt>Matrix-ID</dt><dd id="settings-user"></dd>
          <dt>Homeserver</dt><dd id="settings-homeserver"></dd>
          <dt>Geräte-ID</dt><dd id="settings-device"></dd>
        </dl>
        <button id="settings-copy-id" type="button">Matrix-ID kopieren</button>
        <label><input id="keep-drafts" type="checkbox" checked> Textentwürfe für die nächste Anmeldung behalten</label>
        <button id="logout" type="button">Von diesem Gerät abmelden</button>
        <button id="remove-profile" type="button" class="danger">Lokale Profildaten entfernen</button>
      </section>
      <section id="settings-devices" class="settings-content" aria-label="Geräte" hidden>
        <h3>Geräteidentität</h3>
        <p id="identity-status" role="status"></p>
        <button id="identity-start" type="button" hidden>Geräteidentität einrichten</button>
        <form id="identity-setup" class="dialog-form" hidden>
          <label>Passwort zur Einrichtung<input id="identity-password" type="password" autocomplete="current-password" required></label>
          <button type="submit">Einrichtung bestätigen</button>
          <button id="identity-cancel" type="button">Einrichtung abbrechen</button>
        </form>
        <button id="refresh-devices" type="button">Geräte aktualisieren</button>
        <p id="device-status" role="status"></p>
        <ul id="device-list"></ul>
      </section>
      <section id="settings-recovery" class="settings-content" aria-label="Schlüsselsicherung" hidden>
        <p id="recovery-status" role="status"></p>
        <button id="recovery-generate" type="button" hidden>Wiederherstellungsschlüssel erzeugen</button>
        <form id="recovery-activate" class="dialog-form" hidden>
          <label>Neuer Wiederherstellungsschlüssel<input id="recovery-generated" type="password" autocomplete="off" readonly></label>
          <button id="recovery-show" type="button" aria-pressed="false">Schlüssel anzeigen</button>
          <label><input id="recovery-saved" type="checkbox" required> Ich habe den Schlüssel separat gesichert.</label>
          <button type="submit">Sicherung aktivieren</button>
        </form>
        <form id="recovery-restore" class="dialog-form" hidden>
          <label>Wiederherstellungsschlüssel<input id="recovery-input" type="password" autocomplete="off" required></label>
          <button type="submit">Sicherung wiederherstellen</button>
        </form>
        <button id="recovery-refresh" type="button">Status aktualisieren</button>
      </section>
    </div>
    <footer class="settings-footer">
      <p id="settings-status" role="status"></p>
      <form method="dialog"><button>Abbrechen</button></form>
      <button id="settings-save" class="primary" type="button">Übernehmen</button>
    </footer>
  </dialog>`;

const presets: Record<string, Appearance> = {
  night: defaultAppearance,
  paper: { ...defaultAppearance, mode: "light", accent: "blue" },
  native: { ...defaultAppearance, mode: "system", accent: "mint" },
};

export function bindSettings(platform: Platform, current: () => Appearance,
  save: (value: Appearance) => Promise<void>, homeserver: string, user: string, device: string,
  showDevices: () => void, showRecovery: () => void) {
  const dialog = document.querySelector<HTMLDialogElement>("#settings")!;
  const $ = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const form = $<HTMLFormElement>("#appearance-form");
  const fields = Array.from(form.querySelectorAll("select"));
  const status = $<HTMLElement>("#settings-status");
  const submit = $<HTMLButtonElement>("#settings-save");
  const file = $<HTMLInputElement>("#profile-import");
  const navigation = Array.from(dialog.querySelectorAll<HTMLButtonElement>("[data-settings-page]"));
  let draft = current();
  let saving = false;
  let importRequest = 0;

  function showPage(page: string) {
    for (const button of navigation) {
      const name = button.dataset.settingsPage!;
      button.setAttribute("aria-current", String(name === page));
      $(`#settings-${name}`).hidden = name !== page;
    }
    if (page === "devices") showDevices();
    if (page === "recovery") showRecovery();
  }

  function preview(value: Appearance) {
    draft = value;
    for (const select of fields) select.value = value[select.name as Choice];
    applyAppearance(value);
  }

  document.querySelector<HTMLButtonElement>("#open-settings")!.onclick = () => {
    status.textContent = "";
    preview(current());
    showPage("appearance");
    dialog.showModal();
  };
  dialog.oncancel = (event) => { if (saving) event.preventDefault(); };
  dialog.onclose = () => { importRequest++; applyAppearance(current()); };
  for (const button of navigation) button.onclick = () => showPage(button.dataset.settingsPage!);
  form.onchange = () => {
    const value = parseAppearance(Object.fromEntries(new FormData(form)));
    if (value) preview(value);
  };
  $<HTMLButtonElement>("#appearance-reset").onclick = () => preview(defaultAppearance);
  for (const button of dialog.querySelectorAll<HTMLButtonElement>("[data-preset]")) {
    button.onclick = () => { preview(presets[button.dataset.preset!]); showPage("appearance"); };
  }
  $<HTMLButtonElement>("#profile-import-button").onclick = () => file.click();
  file.onchange = async () => {
    const request = ++importRequest;
    const selected = file.files?.[0];
    file.value = "";
    if (!selected) return;
    try {
      if (selected.size > 16_384) throw new Error("Profile file too large");
      const profile = JSON.parse(await selected.text());
      if (request !== importRequest || !dialog.open || saving) return;
      const appearance = profile?.format === "koalachat.appearance" && profile.version === 1 &&
        parseAppearance(profile.appearance);
      if (!appearance) throw new Error("Invalid profile");
      preview(appearance);
      showPage("appearance");
      status.textContent = "Profil geladen. Mit Übernehmen speichern.";
    } catch {
      if (request === importRequest && dialog.open) status.textContent = "Diese Datei ist kein gültiges KoalaChat-Profil.";
    }
  };
  $<HTMLButtonElement>("#profile-export").onclick = () => {
    const content = JSON.stringify({ format: "koalachat.appearance", version: 1, appearance: draft }, null, 2);
    void platform.download("KoalaChat-Darstellung.json", new TextEncoder().encode(content)).catch(() => {
      status.textContent = "Profil konnte nicht exportiert werden.";
    });
  };
  $("#settings-user").textContent = user;
  $("#settings-homeserver").textContent = homeserver;
  $("#settings-device").textContent = device;
  $<HTMLButtonElement>("#settings-copy-id").onclick = async () => {
    try { await platform.copy(user); status.textContent = "Matrix-ID kopiert."; }
    catch { status.textContent = "Matrix-ID konnte nicht kopiert werden."; }
  };
  submit.onclick = async () => {
    saving = true;
    const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>("button"));
    for (const input of [...buttons, ...fields, file]) input.disabled = true;
    try {
      await save(draft);
      dialog.close();
    } catch {
      status.textContent = "Darstellung konnte nicht gespeichert werden.";
    } finally {
      saving = false;
      for (const input of [...buttons, ...fields, file]) input.disabled = false;
    }
  };
}
