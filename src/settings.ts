import { playNotificationChime } from "./notifications";
import type { Platform } from "./platform";
import { applyPreferences, defaultPreferences, parsePreferences, type Preferences } from "./preferences";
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
        <button type="button" data-settings-page="behavior" aria-current="false">Bedienung</button>
        <button type="button" data-settings-page="profiles" aria-current="false">Profile</button>
        <button type="button" data-settings-page="security" aria-current="false">Sicherheit</button>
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
        <div class="custom-appearance-grid">
          <label class="setting-field"><span>Chat-Stil</span>
            <select id="pref-chat-style">
              <option value="bubbles">Sprechblasen (Eigene rechts)</option>
              <option value="bubbles-left">Sprechblasen (Alle links)</option>
              <option value="flat">Kompakt / Flach (Discord-Stil)</option>
            </select>
          </label>
          <label class="setting-field"><span>Seitenleiste</span>
            <select id="pref-sidebar-width">
              <option value="compact">Schmal</option>
              <option value="normal">Standard</option>
              <option value="wide">Breit</option>
            </select>
          </label>
          <label class="setting-field"><span>Freier Farbton</span>
            <div class="accent-picker-row">
              <input id="pref-custom-accent" type="color" value="#8c7ae6" aria-label="Freier Farbton">
              <button id="pref-clear-accent" type="button">Preset nutzen</button>
            </div>
          </label>
          <label class="setting-checkbox"><input id="pref-group-messages" type="checkbox" checked> Aufeinanderfolgende Nachrichten gruppieren</label>
        </div>
        <button id="appearance-reset" type="button">Standard wiederherstellen</button>
      </section>
      <section id="settings-behavior" class="settings-content" aria-label="Bedienung" hidden>
        <div class="preferences-form">
          <label class="setting-field"><span>Sendetaste</span>
            <select id="pref-send-key">
              <option value="enter">Enter sendet (Shift+Enter für Zeilenumbruch)</option>
              <option value="ctrl-enter">Strg+Enter sendet (Enter für Zeilenumbruch)</option>
            </select>
          </label>
          <label class="setting-field"><span>Sehr lange Nachrichten (&gt; 42 KB)</span>
            <select id="pref-long-mode">
              <option value="ask">Nachfragen (Aufteilen oder Textdatei)</option>
              <option value="split">Automatisch in Teilnachrichten aufteilen</option>
              <option value="file">Hinweis für Textdatei-Versand</option>
            </select>
          </label>
          <label class="setting-field"><span>Desktop-Benachrichtigungen</span>
            <select id="pref-notifications">
              <option value="all">Alle neuen Nachrichten</option>
              <option value="mentions">Nur Erwähnungen</option>
              <option value="off">Aus</option>
            </select>
          </label>
          <label class="setting-checkbox"><input id="pref-notification-preview" type="checkbox" checked> Nachrichtentext in System-Benachrichtigungen anzeigen</label>
          <div class="accent-picker-row">
            <label class="setting-checkbox"><input id="pref-notification-sound" type="checkbox" checked> Benachrichtigungston abspielen</label>
            <button id="pref-test-sound" type="button">Ton testen</button>
          </div>
          <label class="setting-checkbox"><input id="pref-quiet-hours" type="checkbox"> Ruhezeiten (Nicht stören) aktivieren</label>
          <div class="custom-appearance-grid">
            <label class="setting-field"><span>Ruhezeit Beginn</span><input id="pref-quiet-start" type="time" value="22:00"></label>
            <label class="setting-field"><span>Ruhezeit Ende</span><input id="pref-quiet-end" type="time" value="07:00"></label>
          </div>
          <label class="setting-checkbox"><input id="pref-close-tray" type="checkbox" checked> Beim Schließen in das System-Tray minimieren</label>
          <label class="setting-checkbox"><input id="pref-auto-load-images" type="checkbox" checked> Vorschau-Bilder direkt im Chatverlauf laden</label>
          <label class="setting-checkbox"><input id="pref-compress-images" type="checkbox"> Große Bilder vor dem Versand automatisch auf max. 1920 px verkleinern</label>
          <label class="setting-checkbox"><input id="pref-send-typing" type="checkbox" checked> Tipp-Indikator („schreibt …“) senden</label>
        </div>
        <p class="setting-hint">Tastenkürzel im Textfeld: Strg+B (Fett), Strg+I (Kursiv), Strg+E (Code), Strg+V (Bilder einfügen), Drag &amp; Drop auf den Chat für Dateien bis 25 MiB.</p>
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
      <section id="settings-security" class="settings-content" aria-label="Sicherheit" hidden>
        <div class="security-banner warn">
          <div>
            <strong>Geräte- und Raum-Richtlinien</strong>
            <p>Standardmäßig teilt KoalaChat Raumschlüssel nur mit verifizierten Geräten und blockiert das Senden in unverschlüsselten Räumen bis zur ausdrücklichen Freigabe pro Raum.</p>
          </div>
        </div>
        <label class="setting-checkbox"><input id="pref-allow-unverified" type="checkbox"> Raumschlüssel auch an unverifizierte Geräte senden (reduzierte Sicherheit, zeigt große Warnung im Chat)</label>
      </section>
      <section id="settings-account" class="settings-content" aria-label="Konto" hidden>
        <dl class="account-details">
          <dt>Matrix-ID</dt><dd id="settings-user"></dd>
          <dt>Homeserver</dt><dd id="settings-homeserver"></dd>
          <dt>Geräte-ID</dt><dd id="settings-device"></dd>
        </dl>
        <button id="settings-copy-id" type="button">Matrix-ID kopieren</button>
        <h3>Profil bearbeiten</h3>
        <div class="dialog-form">
          <label>Anzeigename<input id="profile-displayname" maxlength="128" placeholder="Dein Name"></label>
          <label>Neues Profilbild (optional, max. 5 MiB)<input id="profile-avatar-input" type="file" accept="image/png,image/jpeg,image/webp,image/gif"></label>
          <button id="profile-save" type="button">Profil speichern</button>
        </div>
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

export type ProfileHandler = {
  load(): Promise<{ displayName: string }>;
  save(displayName: string, avatar?: { bytes: Uint8Array; mime: string; name: string }): Promise<void>;
};

export function bindSettings(platform: Platform, current: () => Appearance,
  currentPrefs: () => Preferences,
  save: (value: Appearance, prefs: Preferences) => Promise<void>, homeserver: string, user: string, device: string,
  showDevices: () => void, showRecovery: () => void, profileHandler?: ProfileHandler) {
  const dialog = document.querySelector<HTMLDialogElement>("#settings")!;
  const $ = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const form = $<HTMLFormElement>("#appearance-form");
  const fields = Array.from(form.querySelectorAll("select"));
  const status = $<HTMLElement>("#settings-status");
  const submit = $<HTMLButtonElement>("#settings-save");
  const file = $<HTMLInputElement>("#profile-import");
  const navigation = Array.from(dialog.querySelectorAll<HTMLButtonElement>("[data-settings-page]"));
  const chatStyle = $<HTMLSelectElement>("#pref-chat-style");
  const sidebarWidth = $<HTMLSelectElement>("#pref-sidebar-width");
  const customAccent = $<HTMLInputElement>("#pref-custom-accent");
  const clearAccent = $<HTMLButtonElement>("#pref-clear-accent");
  const groupMessages = $<HTMLInputElement>("#pref-group-messages");
  const sendKey = $<HTMLSelectElement>("#pref-send-key");
  const longMode = $<HTMLSelectElement>("#pref-long-mode");
  const notifications = $<HTMLSelectElement>("#pref-notifications");
  const notificationPreview = $<HTMLInputElement>("#pref-notification-preview");
  const notificationSound = $<HTMLInputElement>("#pref-notification-sound");
  const quietHoursEnabled = $<HTMLInputElement>("#pref-quiet-hours");
  const quietHoursStart = $<HTMLInputElement>("#pref-quiet-start");
  const quietHoursEnd = $<HTMLInputElement>("#pref-quiet-end");
  const closeToTray = $<HTMLInputElement>("#pref-close-tray");
  const autoLoadImages = $<HTMLInputElement>("#pref-auto-load-images");
  const compressImages = $<HTMLInputElement>("#pref-compress-images");
  const sendTyping = $<HTMLInputElement>("#pref-send-typing");
  const allowUnverified = $<HTMLInputElement>("#pref-allow-unverified");
  const profileName = $<HTMLInputElement>("#profile-displayname");
  const profileAvatar = $<HTMLInputElement>("#profile-avatar-input");
  const profileSave = $<HTMLButtonElement>("#profile-save");

  let draft = current();
  let prefDraft = currentPrefs();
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
    if (page === "account" && profileHandler) {
      void profileHandler.load().then((info) => {
        if (dialog.open) profileName.value = info.displayName;
      }).catch(() => {});
    }
  }

  function preview(value: Appearance, prefs = prefDraft) {
    draft = value;
    prefDraft = prefs;
    for (const select of fields) select.value = value[select.name as Choice];
    chatStyle.value = prefs.chatStyle;
    sidebarWidth.value = prefs.sidebarWidth;
    customAccent.value = prefs.customAccent || "#8c7ae6";
    clearAccent.disabled = !prefs.customAccent;
    groupMessages.checked = prefs.groupMessages;
    sendKey.value = prefs.sendKey;
    longMode.value = prefs.longMessageMode;
    notifications.value = prefs.desktopNotifications;
    notificationPreview.checked = prefs.notificationPreview;
    notificationSound.checked = prefs.notificationSound;
    quietHoursEnabled.checked = prefs.quietHoursEnabled;
    quietHoursStart.value = prefs.quietHoursStart;
    quietHoursEnd.value = prefs.quietHoursEnd;
    closeToTray.checked = prefs.closeToTray;
    autoLoadImages.checked = prefs.autoLoadImages;
    compressImages.checked = prefs.compressImages;
    sendTyping.checked = prefs.sendTyping;
    allowUnverified.checked = prefs.allowUnverifiedDevices;
    applyAppearance(value);
    applyPreferences(prefs);
  }

  function readPrefs(): Preferences {
    return parsePreferences({
      chatStyle: chatStyle.value,
      sidebarWidth: sidebarWidth.value,
      groupMessages: groupMessages.checked,
      customAccent: prefDraft.customAccent,
      sendKey: sendKey.value,
      longMessageMode: longMode.value,
      desktopNotifications: notifications.value,
      notificationPreview: notificationPreview.checked,
      notificationSound: notificationSound.checked,
      quietHoursEnabled: quietHoursEnabled.checked,
      quietHoursStart: quietHoursStart.value,
      quietHoursEnd: quietHoursEnd.value,
      closeToTray: closeToTray.checked,
      autoLoadImages: autoLoadImages.checked,
      compressImages: compressImages.checked,
      sendTyping: sendTyping.checked,
      allowUnverifiedDevices: allowUnverified.checked,
    });
  }

  document.querySelector<HTMLButtonElement>("#open-settings")!.onclick = () => {
    status.textContent = "";
    preview(current(), currentPrefs());
    showPage("appearance");
    dialog.showModal();
  };
  dialog.oncancel = (event) => { if (saving) event.preventDefault(); };
  dialog.onclose = () => {
    importRequest++;
    applyAppearance(current());
    applyPreferences(currentPrefs());
  };
  for (const button of navigation) button.onclick = () => showPage(button.dataset.settingsPage!);
  form.onchange = () => {
    const value = parseAppearance(Object.fromEntries(new FormData(form)));
    if (value) preview(value, prefDraft);
  };
  for (const input of [chatStyle, sidebarWidth, groupMessages, sendKey, longMode, notifications, notificationPreview,
      notificationSound, quietHoursEnabled, quietHoursStart, quietHoursEnd, closeToTray,
      autoLoadImages, compressImages, sendTyping, allowUnverified]) {
    input.onchange = () => preview(draft, readPrefs());
  }
  $<HTMLButtonElement>("#pref-test-sound").onclick = () => playNotificationChime();
  profileSave.onclick = async () => {
    if (!profileHandler) return;
    profileSave.disabled = true;
    try {
      const selected = profileAvatar.files?.[0];
      const avatar = selected ? {
        bytes: new Uint8Array(await selected.arrayBuffer()),
        mime: selected.type || "application/octet-stream",
        name: selected.name,
      } : undefined;
      await profileHandler.save(profileName.value, avatar);
      profileAvatar.value = "";
      status.textContent = "Profil aktualisiert.";
    } catch {
      status.textContent = "Profil konnte nicht gespeichert werden.";
    } finally {
      profileSave.disabled = false;
    }
  };
  customAccent.oninput = () => preview(draft, { ...readPrefs(), customAccent: customAccent.value });
  clearAccent.onclick = () => preview(draft, { ...readPrefs(), customAccent: "" });
  $<HTMLButtonElement>("#appearance-reset").onclick = () => preview(defaultAppearance, { ...defaultPreferences });
  for (const button of dialog.querySelectorAll<HTMLButtonElement>("[data-preset]")) {
    button.onclick = () => { preview(presets[button.dataset.preset!], prefDraft); showPage("appearance"); };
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
      preview(appearance, prefDraft);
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
    const allInputs = Array.from(dialog.querySelectorAll<HTMLButtonElement | HTMLSelectElement | HTMLInputElement>("button, select, input"));
    for (const input of allInputs) input.disabled = true;
    try {
      await save(draft, prefDraft);
      dialog.close();
    } catch {
      status.textContent = "Darstellung konnte nicht gespeichert werden.";
    } finally {
      saving = false;
      for (const input of allInputs) input.disabled = false;
      clearAccent.disabled = !prefDraft.customAccent;
    }
  };
}
