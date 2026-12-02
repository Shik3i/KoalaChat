import { builtinSlashCommands, parseSlashSnippets, type SlashSnippet } from "./extensions";
import { clearMediaCache, mediaCacheStats } from "./media-cache";
import { playNotificationChime } from "./notifications";
import type { Platform } from "./platform";
import { applyPreferences, defaultPreferences, parsePreferences, type Preferences } from "./preferences";
import { parseThemePack, serializeThemePack } from "./theme-engine";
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

export async function hashPin(pin: string): Promise<string> {
  const bytes = new TextEncoder().encode("koala-lock:" + pin);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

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
        <button type="button" data-settings-page="extensions" aria-current="false">Extensions</button>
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
              <option value="irc">IRC / Entwickler (Einzeilig)</option>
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
          <label class="setting-field"><span>Schriftstil</span>
            <select id="pref-font-family">
              <option value="default">Standard</option>
              <option value="rounded">Weich / Modern</option>
              <option value="mono">Monospace</option>
            </select>
          </label>
          <label class="setting-field"><span>Code-Schrift</span>
            <select id="pref-code-font">
              <option value="mono-system">System-Monospace</option>
              <option value="cascadia">Cascadia Mono</option>
              <option value="fira">Fira Code</option>
              <option value="jetbrains">JetBrains Mono</option>
            </select>
          </label>
          <label class="setting-field"><span>Chat-Hintergrund</span>
            <select id="pref-wallpaper">
              <option value="none">Keiner</option>
              <option value="aurora">Aurora-Schimmer</option>
              <option value="dots">Dezentes Punktraster</option>
              <option value="grid">Feines Gitter</option>
              <option value="mesh">Tiefen-Mesh</option>
              <option value="warm">Warmer Verlauf</option>
            </select>
          </label>
          <label class="setting-field"><span>Hintergrund-Abdunkelung (%)</span>
            <input id="pref-wallpaper-dim" type="range" min="0" max="80" step="5" value="0">
          </label>
          <label class="setting-field"><span>Blasen-Rundung (px, 0 = Standard)</span>
            <input id="pref-bubble-radius" type="range" min="0" max="22" step="1" value="0">
          </label>
          <label class="setting-checkbox"><input id="pref-reduce-motion" type="checkbox"> Animationen reduzieren (Sanfter Modus)</label>
          <div class="accent-picker-row">
            <label class="setting-field"><span>Hintergrundfarbe</span><input id="pref-custom-bg" type="color" value="#14151e"></label>
            <label class="setting-field"><span>Eigene Blase</span><input id="pref-custom-own-bubble" type="color" value="#2c284a"></label>
            <label class="setting-field"><span>Fremde Blase</span><input id="pref-custom-other-bubble" type="color" value="#1b1c28"></label>
            <button id="pref-clear-theme-colors" type="button">Farben zurücksetzen</button>
          </div>
        </div>
        <label class="setting-field"><span>Eigene CSS-Variablen (--koala-*: Wert, eine pro Zeile)</span>
          <textarea id="pref-custom-css-vars" rows="2" placeholder="--koala-custom: 1"></textarea>
        </label>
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
          <label class="setting-checkbox"><input id="pref-launch-at-login" type="checkbox"> KoalaChat automatisch bei Systemanmeldung starten</label>
          <label class="setting-checkbox"><input id="pref-start-minimized" type="checkbox"> Beim Start im Tray minimiert bleiben</label>
          <label class="setting-checkbox"><input id="pref-auto-load-images" type="checkbox" checked> Vorschau-Bilder direkt im Chatverlauf laden</label>
          <label class="setting-checkbox"><input id="pref-compress-images" type="checkbox"> Große Bilder vor dem Versand automatisch auf max. 1920 px verkleinern</label>
          <label class="setting-checkbox"><input id="pref-send-typing" type="checkbox" checked> Tipp-Indikator („schreibt …“) senden</label>
          <label class="setting-field"><span>Schlüsselwort-Highlights (kommagetrennt, löst Markierung &amp; Hinweis aus)</span>
            <input id="pref-keywords" type="text" maxlength="500" placeholder="z. B. dringend, server, release">
          </label>
          <div class="accent-picker-row">
            <span id="media-cache-stats" class="setting-hint"></span>
            <button id="clear-media-cache" type="button">Medien-Cache leeren</button>
          </div>
        </div>
        <h3>Tastenkürzel-Übersicht</h3>
        <ul class="builtin-commands">
          <li><code>Strg+P</code> · Schnellbefehle / Command Palette</li>
          <li><code>Strg+K</code> · Suche / Filter fokussieren</li>
          <li><code>Strg+,</code> · Einstellungen öffnen</li>
          <li><code>Strg+L</code> · App sofort per PIN sperren</li>
          <li><code>Strg+B / I / E</code> · Fett / Kursiv / Inline-Code</li>
          <li><code>Strg+V</code> · Bilder aus Zwischenablage anhängen</li>
          <li><code>Enter / Strg+Enter</code> · Nachricht senden</li>
          <li><code>Pfeil hoch / runter</code> · Durch Nachrichten navigieren</li>
          <li><code>Esc</code> · Geöffnete Menüs und Auswahl schließen</li>
        </ul>
      </section>
      <section id="settings-extensions" class="settings-content" aria-label="Extensions" hidden>
        <h3>Eingebaute Slash-Befehle</h3>
        <ul class="builtin-commands">
          ${builtinSlashCommands.map((cmd) => `<li><code>/${cmd.trigger}</code> · ${cmd.description}</li>`).join("")}
        </ul>
        <h3>Eigene Textbausteine (/kürzel)</h3>
        <div class="dialog-form">
          <label>Kürzel (ohne /)<input id="snippet-trigger" maxlength="32" placeholder="z. B. hallo"></label>
          <label>Text-Ersetzung<input id="snippet-expansion" maxlength="4000" placeholder="Hallo zusammen!"></label>
          <button id="snippet-add" type="button">Textbaustein hinzufügen</button>
        </div>
        <ul id="snippet-list" class="snippet-list"></ul>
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
        <h3>Theme-Paket (v2 inkl. Farben &amp; Snippets)</h3>
        <div class="profile-actions">
          <button id="theme-pack-import-button" type="button">Theme-Paket importieren</button>
          <input id="theme-pack-import" type="file" accept=".json,application/json" hidden>
          <button id="theme-pack-export" type="button">Theme-Paket exportieren</button>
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
        <h3>Lokale App-Sperre (PIN)</h3>
        <div class="dialog-form">
          <div class="accent-picker-row">
            <input id="lock-pin-input" type="password" inputmode="numeric" maxlength="32" placeholder="Neue PIN (mind. 4 Zeichen)">
            <button id="save-lock-pin" type="button">PIN setzen</button>
            <button id="clear-lock-pin" type="button">PIN entfernen</button>
          </div>
          <label class="setting-field"><span>Automatisch sperren nach Inaktivität</span>
            <select id="pref-autolock-minutes">
              <option value="0">Aus</option>
              <option value="5">5 Minuten</option>
              <option value="15">15 Minuten</option>
              <option value="30">30 Minuten</option>
            </select>
          </label>
          <span id="lock-pin-status" class="setting-hint"></span>
        </div>
        <p class="setting-hint">Der Diagnosebericht enthält nur Versions- und Zählerangaben, keine Konten, Tokens, Server oder Nachrichten.</p>
        <button id="copy-diagnostics" type="button" hidden>Diagnosebericht kopieren</button>
      </section>
      <section id="settings-account" class="settings-content" aria-label="Konto" hidden>
        <dl class="account-details">
          <dt>Matrix-ID</dt><dd id="settings-user"></dd>
          <dt>Homeserver</dt><dd id="settings-homeserver"></dd>
          <dt>Geräte-ID</dt><dd id="settings-device"></dd>
        </dl>
        <button id="settings-copy-id" type="button">Matrix-ID kopieren</button>
        <h3>Weitere Konten (parallel verbunden)</h3>
        <ul id="extra-account-list" class="snippet-list"></ul>
        <div id="extra-account-form" class="dialog-form">
          <label>Server des Zusatzkontos<input id="extra-server" type="url" placeholder="https://matrix.example.org"></label>
          <label>Zusatzkonto Benutzername<input id="extra-user" autocomplete="off"></label>
          <label>Zusatzkonto Passwort<input id="extra-password" type="password" autocomplete="off"></label>
          <button id="extra-connect" type="button">Weiteres Konto verbinden</button>
        </div>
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

export type ExtraAccountsHandler = {
  list(): Array<{ userId: string; baseUrl: string; primary: boolean; ready: boolean }>;
  connect(server: string, user: string, password: string): Promise<void>;
  disconnect(userId: string): Promise<void>;
};

export function bindSettings(platform: Platform, current: () => Appearance,
  currentPrefs: () => Preferences,
  save: (value: Appearance, prefs: Preferences) => Promise<void>, homeserver: string, user: string, device: string,
  showDevices: () => void, showRecovery: () => void, profileHandler?: ProfileHandler,
  extraAccountsHandler?: ExtraAccountsHandler) {
  const dialog = document.querySelector<HTMLDialogElement>("#settings")!;
  const $ = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const form = $<HTMLFormElement>("#appearance-form");
  const fields = Array.from(form.querySelectorAll("select"));
  const status = $<HTMLElement>("#settings-status");
  const submit = $<HTMLButtonElement>("#settings-save");
  const file = $<HTMLInputElement>("#profile-import");
  const themeFile = $<HTMLInputElement>("#theme-pack-import");
  const navigation = Array.from(dialog.querySelectorAll<HTMLButtonElement>("[data-settings-page]"));
  const chatStyle = $<HTMLSelectElement>("#pref-chat-style");
  const sidebarWidth = $<HTMLSelectElement>("#pref-sidebar-width");
  const customAccent = $<HTMLInputElement>("#pref-custom-accent");
  const clearAccent = $<HTMLButtonElement>("#pref-clear-accent");
  const customBg = $<HTMLInputElement>("#pref-custom-bg");
  const customOwnBubble = $<HTMLInputElement>("#pref-custom-own-bubble");
  const customOtherBubble = $<HTMLInputElement>("#pref-custom-other-bubble");
  const clearThemeColors = $<HTMLButtonElement>("#pref-clear-theme-colors");
  const wallpaper = $<HTMLSelectElement>("#pref-wallpaper");
  const wallpaperDim = $<HTMLInputElement>("#pref-wallpaper-dim");
  const bubbleRadius = $<HTMLInputElement>("#pref-bubble-radius");
  const reduceMotion = $<HTMLInputElement>("#pref-reduce-motion");
  const fontFamily = $<HTMLSelectElement>("#pref-font-family");
  const codeFont = $<HTMLSelectElement>("#pref-code-font");
  const customCssVars = $<HTMLTextAreaElement>("#pref-custom-css-vars");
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
  const launchAtLogin = $<HTMLInputElement>("#pref-launch-at-login");
  const startMinimized = $<HTMLInputElement>("#pref-start-minimized");
  const keywordHighlights = $<HTMLInputElement>("#pref-keywords");
  const lockPinInput = $<HTMLInputElement>("#lock-pin-input");
  const saveLockPinBtn = $<HTMLButtonElement>("#save-lock-pin");
  const clearLockPinBtn = $<HTMLButtonElement>("#clear-lock-pin");
  const autoLockMinutes = $<HTMLSelectElement>("#pref-autolock-minutes");
  const lockPinStatus = $<HTMLElement>("#lock-pin-status");
  const mediaCacheStatsEl = $<HTMLElement>("#media-cache-stats");
  const clearMediaCacheBtn = $<HTMLButtonElement>("#clear-media-cache");
  const refreshMediaCacheStats = () => {
    const stats = mediaCacheStats();
    mediaCacheStatsEl.textContent = `Medien-Cache: ${stats.count} Dateien (${(stats.bytes / (1024 * 1024)).toFixed(1)} MiB)`;
  };
  clearMediaCacheBtn.onclick = () => {
    clearMediaCache();
    refreshMediaCacheStats();
    status.textContent = "Medien-Cache geleert.";
  };
  const autoLoadImages = $<HTMLInputElement>("#pref-auto-load-images");
  const compressImages = $<HTMLInputElement>("#pref-compress-images");
  const sendTyping = $<HTMLInputElement>("#pref-send-typing");
  const allowUnverified = $<HTMLInputElement>("#pref-allow-unverified");
  const profileName = $<HTMLInputElement>("#profile-displayname");
  const profileAvatar = $<HTMLInputElement>("#profile-avatar-input");
  const profileSave = $<HTMLButtonElement>("#profile-save");
  const snippetTrigger = $<HTMLInputElement>("#snippet-trigger");
  const snippetExpansion = $<HTMLInputElement>("#snippet-expansion");
  const snippetAdd = $<HTMLButtonElement>("#snippet-add");
  const snippetList = $<HTMLElement>("#snippet-list");
  const extraAccountList = $<HTMLElement>("#extra-account-list");
  const extraServer = $<HTMLInputElement>("#extra-server");
  const extraUser = $<HTMLInputElement>("#extra-user");
  const extraPassword = $<HTMLInputElement>("#extra-password");
  const extraConnect = $<HTMLButtonElement>("#extra-connect");
  const copyDiagnostics = $<HTMLButtonElement>("#copy-diagnostics");
  copyDiagnostics.hidden = !platform.exportDiagnostics;
  copyDiagnostics.onclick = async () => {
    try {
      const report = await platform.exportDiagnostics!();
      await platform.copy(report);
      status.textContent = "Diagnosebericht kopiert.";
    } catch {
      status.textContent = "Diagnosebericht konnte nicht erstellt werden.";
    }
  };

  let draft = current();
  let prefDraft = currentPrefs();
  let saving = false;
  let importRequest = 0;

  function renderSnippets() {
    snippetList.replaceChildren(...prefDraft.slashSnippets.map((item) => {
      const li = document.createElement("li");
      const text = document.createElement("span");
      text.textContent = `/${item.trigger} → ${item.expansion.slice(0, 80)}`;
      const del = document.createElement("button");
      del.type = "button";
      del.textContent = "Entfernen";
      del.onclick = () => {
        prefDraft = { ...prefDraft, slashSnippets: prefDraft.slashSnippets.filter((s) => s.trigger !== item.trigger) };
        renderSnippets();
      };
      li.append(text, del);
      return li;
    }));
  }

  function renderExtraAccounts() {
    if (!extraAccountsHandler) return;
    const extras = extraAccountsHandler.list().filter((acc) => !acc.primary);
    extraAccountList.replaceChildren(...extras.map((acc) => {
      const li = document.createElement("li");
      const text = document.createElement("span");
      text.textContent = `${acc.userId} (${acc.ready ? "Verbunden" : "Verbindet …"})`;
      const del = document.createElement("button");
      del.type = "button";
      del.className = "danger";
      del.textContent = "Trennen";
      del.onclick = async () => {
        del.disabled = true;
        try {
          await extraAccountsHandler.disconnect(acc.userId);
          renderExtraAccounts();
          status.textContent = `${acc.userId} getrennt.`;
        } catch {
          status.textContent = "Konto konnte nicht getrennt werden.";
          del.disabled = false;
        }
      };
      li.append(text, del);
      return li;
    }));
  }

  function showPage(page: string) {
    for (const button of navigation) {
      const name = button.dataset.settingsPage!;
      button.setAttribute("aria-current", String(name === page));
      $(`#settings-${name}`).hidden = name !== page;
    }
    if (page === "devices") showDevices();
    if (page === "recovery") showRecovery();
    if (page === "extensions") renderSnippets();
    if (page === "account") {
      renderExtraAccounts();
      if (profileHandler) {
        void profileHandler.load().then((info) => {
          if (dialog.open) profileName.value = info.displayName;
        }).catch(() => {});
      }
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
    customBg.value = prefs.customBg || "#14151e";
    customOwnBubble.value = prefs.customOwnBubble || "#2c284a";
    customOtherBubble.value = prefs.customOtherBubble || "#1b1c28";
    clearThemeColors.disabled = !prefs.customBg && !prefs.customOwnBubble && !prefs.customOtherBubble;
    wallpaper.value = prefs.chatWallpaper;
    wallpaperDim.value = String(prefs.wallpaperDim);
    bubbleRadius.value = String(prefs.bubbleRadius);
    reduceMotion.checked = prefs.reduceMotion;
    fontFamily.value = prefs.fontFamily;
    codeFont.value = prefs.codeFont;
    customCssVars.value = prefs.customCssVars;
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
    launchAtLogin.checked = prefs.launchAtLogin;
    startMinimized.checked = prefs.startMinimized;
    keywordHighlights.value = prefs.keywordHighlights;
    autoLockMinutes.value = String(prefs.autoLockMinutes);
    clearLockPinBtn.disabled = !prefs.lockPinHash;
    lockPinStatus.textContent = prefs.lockPinHash ? "PIN aktiv (Strg+L zum Sofortsperren)." : "Keine PIN gesetzt.";
    refreshMediaCacheStats();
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
      customBg: prefDraft.customBg,
      customOwnBubble: prefDraft.customOwnBubble,
      customOtherBubble: prefDraft.customOtherBubble,
      chatWallpaper: wallpaper.value,
      wallpaperDim: Number(wallpaperDim.value),
      bubbleRadius: Number(bubbleRadius.value),
      reduceMotion: reduceMotion.checked,
      fontFamily: fontFamily.value,
      codeFont: codeFont.value,
      customCssVars: customCssVars.value,
      slashSnippets: prefDraft.slashSnippets,
      sendKey: sendKey.value,
      longMessageMode: longMode.value,
      desktopNotifications: notifications.value,
      notificationPreview: notificationPreview.checked,
      notificationSound: notificationSound.checked,
      quietHoursEnabled: quietHoursEnabled.checked,
      quietHoursStart: quietHoursStart.value,
      quietHoursEnd: quietHoursEnd.value,
      closeToTray: closeToTray.checked,
      launchAtLogin: launchAtLogin.checked,
      startMinimized: startMinimized.checked,
      keywordHighlights: keywordHighlights.value,
      lockPinHash: prefDraft.lockPinHash,
      autoLockMinutes: Number(autoLockMinutes.value),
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
  for (const input of [chatStyle, sidebarWidth, wallpaper, fontFamily, codeFont, groupMessages, reduceMotion, sendKey, longMode, notifications,
      notificationPreview, notificationSound, quietHoursEnabled, quietHoursStart, quietHoursEnd, closeToTray,
      launchAtLogin, startMinimized, autoLoadImages, compressImages, sendTyping, allowUnverified, keywordHighlights, autoLockMinutes]) {
    input.onchange = () => preview(draft, readPrefs());
  }
  wallpaperDim.oninput = () => preview(draft, readPrefs());
  bubbleRadius.oninput = () => preview(draft, readPrefs());
  saveLockPinBtn.onclick = async () => {
    const raw = lockPinInput.value.trim();
    if (raw.length < 4) {
      status.textContent = "PIN muss mindestens 4 Zeichen lang sein.";
      return;
    }
    const lockPinHash = await hashPin(raw);
    lockPinInput.value = "";
    preview(draft, { ...readPrefs(), lockPinHash });
    status.textContent = "PIN vorbereitet. Mit Übernehmen speichern.";
  };
  clearLockPinBtn.onclick = () => {
    lockPinInput.value = "";
    preview(draft, { ...readPrefs(), lockPinHash: "", autoLockMinutes: 0 });
    status.textContent = "PIN entfernt. Mit Übernehmen speichern.";
  };
  customCssVars.onchange = () => preview(draft, readPrefs());
  customBg.oninput = () => preview(draft, { ...readPrefs(), customBg: customBg.value });
  customOwnBubble.oninput = () => preview(draft, { ...readPrefs(), customOwnBubble: customOwnBubble.value });
  customOtherBubble.oninput = () => preview(draft, { ...readPrefs(), customOtherBubble: customOtherBubble.value });
  clearThemeColors.onclick = () => preview(draft, { ...readPrefs(), customBg: "", customOwnBubble: "", customOtherBubble: "" });
  snippetAdd.onclick = () => {
    const nextList = parseSlashSnippets([...prefDraft.slashSnippets, {
      trigger: snippetTrigger.value, expansion: snippetExpansion.value,
    }]);
    if (nextList.length === prefDraft.slashSnippets.length) {
      status.textContent = "Gültiges Kürzel (a-z, 0-9, -, _) und Text eingeben.";
      return;
    }
    prefDraft = { ...prefDraft, slashSnippets: nextList };
    snippetTrigger.value = "";
    snippetExpansion.value = "";
    renderSnippets();
    status.textContent = "Textbaustein hinzugefügt. Mit Übernehmen speichern.";
  };
  extraConnect.onclick = async () => {
    if (!extraAccountsHandler) return;
    extraConnect.disabled = true;
    try {
      const pw = extraPassword.value;
      extraPassword.value = "";
      await extraAccountsHandler.connect(extraServer.value, extraUser.value, pw);
      extraUser.value = "";
      renderExtraAccounts();
      status.textContent = "Weiteres Konto verbunden.";
    } catch {
      status.textContent = "Weiteres Konto konnte nicht verbunden werden.";
    } finally {
      extraConnect.disabled = false;
    }
  };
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
  $<HTMLButtonElement>("#theme-pack-import-button").onclick = () => themeFile.click();
  themeFile.onchange = async () => {
    const request = ++importRequest;
    const selected = themeFile.files?.[0];
    themeFile.value = "";
    if (!selected) return;
    try {
      if (selected.size > 32_768) throw new Error("Theme file too large");
      const raw = JSON.parse(await selected.text());
      if (request !== importRequest || !dialog.open || saving) return;
      const pack = parseThemePack(raw, prefDraft);
      if (!pack) throw new Error("Invalid theme pack");
      preview(pack.appearance, pack.preferences);
      renderSnippets();
      showPage("appearance");
      status.textContent = "Theme-Paket geladen. Mit Übernehmen speichern.";
    } catch {
      if (request === importRequest && dialog.open) status.textContent = "Diese Datei ist kein gültiges KoalaChat-Theme-Paket.";
    }
  };
  $<HTMLButtonElement>("#theme-pack-export").onclick = () => {
    const content = serializeThemePack(draft, prefDraft);
    void platform.download("KoalaChat-Theme.koalatheme.json", new TextEncoder().encode(content)).catch(() => {
      status.textContent = "Theme-Paket konnte nicht exportiert werden.";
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
    const allInputs = Array.from(dialog.querySelectorAll<HTMLButtonElement | HTMLSelectElement | HTMLInputElement | HTMLTextAreaElement>("button, select, input, textarea"));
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
      clearThemeColors.disabled = !prefDraft.customBg && !prefDraft.customOwnBubble && !prefDraft.customOtherBubble;
    }
  };
}
