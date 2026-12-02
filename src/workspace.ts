import type { Contact, Conversation } from "./connector";

const paths = {
  direct: '<path d="M4 5h16v11h-6l-4 3v-3H4z"/><path d="M8 9h8m-8 3h5"/>',
  recent: '<path d="M3 8a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H9l-5 3v-4a3 3 0 0 1-1-2Z"/><path d="M8 10h8m-8 4h5"/>',
  group: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-15a3 3 0 0 1 0 6m4 9v-2a4 4 0 0 0-3-4"/>',
  contacts: '<rect x="5" y="3" width="15" height="18" rx="3"/><path d="M3 8h4m-4 4h4m-4 4h4"/><circle cx="13" cy="9" r="2"/><path d="M10 16a3 3 0 0 1 6 0"/>',
  settings: '<path d="M4 6h16M4 12h16M4 18h16"/><path d="M8 3v6m8 0v6m-6 0v6"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  send: '<path d="m3 11 17-7-7 17-2.5-7.5L3 11Zm7.5 2.5L20 4"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  paperclip: '<path d="m8 13 7-7a2.8 2.8 0 0 1 4 4l-9 9a4 4 0 1 1-6-6l8-8m-6 10 8-8"/>',
  mic: '<rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4m-4 0h8"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.6a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.5-1.3a2 2 0 0 1 2.1-.4c.8.3 1.7.6 2.6.7A2 2 0 0 1 22 16.9Z"/>',
  video: '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-3v10l-6-3Z"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-5-5-6 6-3-3-4 4"/>',
  ai: '<path d="m12 3 1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3Z"/><path d="M5 18.5 6 21l2.5-1L6 19l-1-.5ZM18.5 16l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2Z"/>',
  note: '<path d="M5 4h10l4 4v12H5z"/><path d="M15 4v4h4M8 12h8m-8 4h5"/>',
  command: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m8 9 3 3-3 3m5 0h3"/>',
} as const;

export const icon = (name: keyof typeof paths) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;

export type View = "recent" | "direct" | "group" | "contacts" | "search" | "ai";
export const viewNames: Record<View, string> = {
  recent: "Zuletzt", direct: "Unterhaltungen", group: "Gruppen", contacts: "Kontakte", search: "Suche", ai: "KI",
};

export const workspace = `
  <aside class="sidebar">
    <header class="sidebar-head">
      <div class="sidebar-brand">
        <div class="brand-mark" aria-label="KoalaChat"><span>K</span><i></i></div>
        <div><span class="wordmark">KoalaChat</span><h1 id="section-title">Zuletzt</h1></div>
      </div>
      <div class="sidebar-actions">
        <button id="open-command-palette" class="icon-button" type="button" aria-label="Schnellbefehle (Strg+P)" title="Schnellbefehle (Strg+P)" aria-keyshortcuts="Control+p Meta+p">${icon("command")}</button>
        <button id="open-settings" class="icon-button" type="button" aria-label="Einstellungen" title="Einstellungen" aria-keyshortcuts="Control+, Meta+,">${icon("settings")}</button>
        <button id="compose-room" class="icon-button primary" type="button" aria-label="Unterhaltung erstellen" title="Unterhaltung erstellen">${icon("add")}</button>
      </div>
    </header>
    <div class="sidebar-tools">
      <form id="sidebar-search" class="search">
        ${icon("search")}<label class="sr-only" for="filter">Unterhaltungen filtern</label>
        <input id="filter" type="search" placeholder="Unterhaltungen filtern" maxlength="128" autocomplete="off" aria-keyshortcuts="Control+k Meta+k">
        <button id="directory-search" type="submit" hidden>Suchen</button>
      </form>
      <nav id="workspace-nav" class="view-tabs" aria-label="Chatnavigation">
        ${(Object.keys(viewNames) as View[]).map((view) =>
          `<button type="button" data-view="${view}" aria-label="${viewNames[view]}" aria-pressed="false">${icon(view)}<span>${viewNames[view]}</span></button>`).join("")}
      </nav>
      <div id="activity-filters" aria-label="Aktivitätsfilter">
        <button type="button" data-activity="all" aria-pressed="true">Alle</button>
        <button type="button" data-activity="unread" aria-pressed="false">Ungelesen</button>
        <button type="button" data-activity="invites" aria-pressed="false">Einladungen</button>
        <button type="button" data-activity="archived" aria-pressed="false">Archiv</button>
        <button type="button" data-activity="bookmarks" aria-pressed="false">Lesezeichen</button>
      </div>
      <div id="space-filter" class="space-filter" role="group" aria-label="Spaces" hidden></div>
      <select id="folder-filter" class="folder-filter" aria-label="Ordnerfilter" hidden></select>
      <div id="search-filters" class="search-filters" hidden>
        <select id="search-room" aria-label="Raumfilter"><option value="">Alle Räume</option></select>
        <input id="search-sender" type="search" placeholder="Absender filtern" aria-label="Absenderfilter" maxlength="128" autocomplete="off">
        <div class="search-filter-row">
          <input id="search-date-from" type="date" aria-label="Von Datum">
          <input id="search-date-to" type="date" aria-label="Bis Datum">
        </div>
        <div class="search-filter-row">
          <label class="setting-checkbox"><input id="search-media-only" type="checkbox"> Nur Dateien</label>
          <button id="search-reindex" type="button">Neu aufbauen</button>
        </div>
        <span id="search-stats" class="search-stats" role="status"></span>
      </div>
    </div>
    <div id="sidebar-scroll" class="sidebar-scroll">
      <div id="rooms-label" class="list-label" hidden></div>
      <nav aria-label="Räume" id="rooms"></nav>
      <div id="ai-threads-pane" hidden></div>
      <div id="contact-list" hidden></div>
      <div id="history-search-results" aria-label="Nachrichtentreffer" hidden></div>
      <p id="directory-status" class="list-feedback" role="status" hidden></p>
      <p id="sidebar-empty" class="list-feedback" hidden></p>
    </div>
    <footer class="account-footer">
      <span id="account-avatar" class="avatar" aria-hidden="true"></span>
      <div>
        <strong id="account"></strong>
        <span id="sync" role="status"></span>
        <div id="account-switcher" class="account-switcher" role="group" aria-label="Aktive Konten" hidden></div>
      </div>
    </footer>
  </aside>
  <section class="conversation">
    <div id="expired-session" class="history-bar" hidden>
      <span>Deine Sitzung ist abgelaufen. Melde dich erneut an.</span>
      <button type="button">Erneut anmelden</button>
    </div>
    <div id="device-trust-notice" class="history-bar" hidden>
      <span role="status"></span>
      <button type="button">Geräteeinstellungen öffnen</button>
    </div>
    <header class="chat-head" id="chat-head" hidden>
      <span class="avatar" id="room-avatar" aria-hidden="true"></span>
      <div class="chat-heading"><h2 id="room-title"></h2><div class="chat-subtitle">${icon("lock")}<span id="encryption"></span><span id="room-members"></span><span id="direct-user"></span></div></div>
      <button id="start-audio-call" class="icon-button" type="button" aria-label="Sprachanruf starten" title="Sprachanruf starten" hidden>${icon("phone")}</button>
      <button id="start-video-call" class="icon-button" type="button" aria-label="Videoanruf starten" title="Videoanruf starten" hidden>${icon("video")}</button>
      <button id="summarize-room" class="icon-button" type="button" aria-label="Verlauf lokal zusammenfassen (TL;DR)" title="Verlauf zusammenfassen (TL;DR)" hidden>${icon("ai")}</button>
      <button id="toggle-scratchpad" class="icon-button" type="button" aria-label="Gemeinsame Raum-Notizen" title="Gemeinsame Raum-Notizen" aria-expanded="false" hidden>${icon("note")}</button>
      <button id="toggle-media" class="icon-button" type="button" aria-label="Geteilte Medien und Links" title="Geteilte Medien und Links" aria-expanded="false">${icon("image")}</button>
      <button id="toggle-members" class="icon-button" type="button" aria-label="Mitglieder und Rauminfo" title="Mitglieder und Rauminfo" aria-expanded="false">${icon("group")}</button>
      <button id="join" class="primary" hidden>Beitreten</button>
      <details id="room-actions" class="room-actions">
        <summary class="icon-button" aria-label="Raumaktionen" title="Raumaktionen">${icon("more")}</summary>
        <div class="room-action-list">
          <button id="favorite" hidden>Zu Favoriten hinzufügen</button>
          <button id="pin-room" hidden>Chat anpinnen</button>
          <button id="archive-room" hidden>Archivieren</button>
          <details id="folder-assign" hidden>
            <summary>Ordner</summary>
            <div id="folder-assign-list"></div>
            <form id="folder-create-form">
              <label class="sr-only" for="new-folder-name">Ordnername</label>
              <input id="new-folder-name" placeholder="Neuer Ordner" maxlength="40" required>
              <button>Anlegen</button>
            </form>
          </details>
          <details id="direct-histories" hidden>
            <summary>Direktchat-Verläufe</summary>
            <div id="direct-history-list"></div>
          </details>
          <button id="reinvite-direct" hidden>Erneut einladen</button>
          <button id="start-group-from-direct" hidden>Neue Gruppe mit diesem Kontakt</button>
          <details id="invite-member" hidden>
            <summary>Person hinzufügen</summary>
            <form id="invite-member-form">
              <label>Matrix-ID<input id="new-member" placeholder="@name:server" required></label>
              <button>Einladung senden</button>
            </form>
          </details>
          <button id="mark-read" hidden>Öffentlich als gelesen markieren</button>
          <button id="mark-read-private" hidden>Privat als gelesen markieren</button>
          <button id="mark-unread" hidden>Als ungelesen markieren</button>
          <button id="save-read-position" hidden>Leseposition am Verlaufsende speichern</button>
          <button id="export-chat" type="button" hidden>Verlauf als Markdown exportieren</button>
          <button id="mute-room" hidden>Stummschalten</button>
          <button id="leave" class="danger" hidden>Raum verlassen</button>
        </div>
      </details>
    </header>
    <div id="chat-empty" class="chat-empty">
      <div class="empty-icon">${icon("recent")}</div>
      <h2>Deine Unterhaltungen</h2>
      <p>Wähle einen Chat oder starte eine verschlüsselte Unterhaltung.</p>
      <button id="empty-compose" class="primary" type="button">Unterhaltung erstellen</button>
    </div>
    <section id="call-panel" class="call-panel" aria-label="Anruf" hidden>
      <div class="call-header"><strong id="call-status-label"></strong><span id="call-participants"></span></div>
      <div id="call-videos" class="call-videos" hidden>
        <video id="call-remote-video" autoplay playsinline></video>
        <video id="call-local-video" autoplay muted playsinline></video>
      </div>
      <div class="call-controls">
        <button id="call-accept" type="button" class="primary" hidden>Annehmen</button>
        <button id="call-reject" type="button" class="danger" hidden>Ablehnen</button>
        <button id="call-toggle-mic" type="button" hidden>Mikrofon stumm</button>
        <button id="call-toggle-cam" type="button" hidden>Kamera aus</button>
        <button id="call-toggle-screen" type="button" hidden>Bildschirm teilen</button>
        <select id="call-audio-input" aria-label="Mikrofonauswahl" hidden></select>
        <button id="call-hangup" type="button" class="danger" hidden>Auflegen</button>
      </div>
    </section>
    <div id="multiselect-bar" class="pinned-bar" hidden>
      <strong id="multiselect-count"></strong>
      <button id="multiselect-copy" type="button">Kopieren</button>
      <button id="multiselect-forward" type="button">Weiterleiten</button>
      <button id="multiselect-delete" type="button" class="danger">Entfernen</button>
      <button id="multiselect-cancel" type="button">Abbrechen</button>
    </div>
    <div id="pinned-bar" class="pinned-bar" hidden>
      <strong id="pinned-label">Angepinnt:</strong>
      <span id="pinned-text"></span>
      <button id="pinned-jump" type="button">Anzeigen</button>
      <button id="pinned-unpin" type="button" hidden>Lösen</button>
    </div>
    <div id="unverified-mode-warning" class="security-banner warn" role="alert" hidden>
      <div>
        <strong>WARNUNG: Unverifizierte Geräte zugelassen</strong>
        <p>Neue Raumschlüssel werden auch mit nicht verifizierten Sitzungen geteilt. Prüfe Geräte unter Einstellungen → Geräte.</p>
      </div>
      <div class="security-banner-actions">
        <button id="restore-strict-devices" type="button">Strikten Modus aktivieren</button>
      </div>
    </div>
    <div id="unencrypted-room-warning" class="security-banner danger" role="alert" hidden>
      <div>
        <strong id="unencrypted-room-title">WARNUNG: Unverschlüsselter Raum (Klartext)</strong>
        <p id="unencrypted-room-text">Dieser Raum ist nicht Ende-zu-Ende-verschlüsselt. Nachrichten sind für den Homeserver und Dritte im Klartext sichtbar. Das Senden ist standardmäßig gesperrt.</p>
      </div>
      <div class="security-banner-actions">
        <button id="unlock-plaintext" type="button">Klartext-Senden für diesen Raum freigeben</button>
        <button id="lock-plaintext" type="button" hidden>Wieder sperren</button>
      </div>
    </div>
    <div id="missing-room-keys" class="history-bar" hidden>
      <button id="open-room-recovery" type="button">Fehlende Raumschlüssel wiederherstellen</button>
    </div>
    <div id="history-bar" class="history-bar" hidden><button id="load-older" hidden>Ältere Nachrichten laden</button></div>
    <div id="timeline" role="region" aria-label="Nachrichten" tabindex="0" hidden></div>
    <section id="ai-workspace" class="ai-workspace" aria-label="KI-Workspace" hidden>
      <header class="ai-head">
        <strong>KI-Assistent</strong>
        <select id="ai-profile-select" aria-label="KI-Profil auswählen"></select>
        <button id="ai-manage-endpoints" type="button">Endpunkte</button>
        <span class="ai-head-spacer"></span>
        <button id="ai-export-md" type="button">Export (.md)</button>
        <button id="ai-delete-thread" type="button" class="danger">Chat löschen</button>
      </header>
      <div id="ai-messages" class="ai-messages"></div>
      <form id="ai-form" class="ai-composer">
        <label class="sr-only" for="ai-draft">KI-Nachricht</label>
        <textarea id="ai-draft" placeholder="Frage an dein Modell (Enter zum Senden, Shift+Enter Zeilenumbruch)" rows="2" maxlength="100000"></textarea>
        <div class="actions">
          <span class="setting-hint">Läuft direkt über deinen eingetragenen Endpunkt (SSE-Streaming).</span>
          <button id="ai-stop" type="button" class="danger" hidden>Stopp</button>
          <button id="ai-send" class="primary">Senden</button>
        </div>
      </form>
    </section>
    <div id="ai-room-assist" class="ai-summary-card" hidden>
      <div class="ai-summary-head">
        <strong id="ai-room-assist-title">KI-Zusammenfassung</strong>
        <div>
          <button id="ai-room-assist-post" type="button" hidden>In Raum posten</button>
          <button id="ai-room-assist-close" type="button" aria-label="Schließen">${icon("close")}</button>
        </div>
      </div>
      <div id="ai-room-assist-body" class="ai-summary-body message-body formatted"></div>
    </div>
    <button id="jump-bottom" class="jump-bottom" type="button" aria-label="Zum Ende springen" hidden>↓ Nach unten</button>
    <div id="typing-indicator" class="typing-indicator" role="status" hidden></div>
    <form id="composer" hidden>
      <div id="composer-relation" class="composer-relation" hidden>
        <div><strong id="composer-relation-title"></strong><span id="composer-relation-text"></span></div>
        <button type="button" id="cancel-relation" class="icon-button" aria-label="Antwortbezug entfernen">${icon("close")}</button>
      </div>
      <div id="slash-menu" class="slash-menu" role="listbox" aria-label="Slash-Befehle" hidden></div>
      <div id="mention-menu" class="slash-menu" role="listbox" aria-label="Person erwähnen" hidden></div>
      <label class="sr-only" for="draft">Nachricht</label>
      <textarea id="draft" placeholder="Nachricht schreiben" rows="2" maxlength="1000000"></textarea>
      <div id="preview" class="message-body" hidden></div>
      <label id="file-caption-label" hidden>Begleittext zur Textdatei (optional)
        <input id="file-caption" type="text" maxlength="640">
      </label>
      <input id="attachment-picker" type="file" multiple hidden aria-label="Anhänge auswählen">
      <ul id="attachment-queue" aria-label="Dateiübertragungen" hidden></ul>
      <p id="attachment-queue-status" role="status"></p>
      <div id="voice-recorder-bar" class="voice-recorder-bar" hidden>
        <span id="voice-timer" class="voice-timer">00:00</span>
        <audio id="voice-preview" controls hidden></audio>
        <button type="button" id="voice-pause">Pausieren</button>
        <button type="button" id="voice-stop">Vorhören</button>
        <button type="button" id="voice-send" class="primary" hidden>Sprachnachricht senden</button>
        <button type="button" id="voice-cancel" class="danger">Verwerfen</button>
      </div>
      <div id="outbox-bar" class="pinned-bar" hidden></div>
      <input id="schedule-at" type="datetime-local" aria-label="Geplanter Sendezeitpunkt" hidden>
      <div class="actions">
        <button type="button" id="add-attachments" class="icon-button" aria-label="Anhänge auswählen" title="Anhänge auswählen">${icon("paperclip")}</button>
        <button type="button" id="record-voice" class="icon-button" aria-label="Sprachnachricht aufnehmen" title="Sprachnachricht aufnehmen">${icon("mic")}</button>
        <button type="button" id="open-poll" class="icon-button" aria-label="Umfrage erstellen" title="Umfrage erstellen">📊</button>
        <button type="button" id="open-checklist" class="icon-button" aria-label="Checkliste erstellen" title="Gemeinsame Checkliste">☑</button>
        <button type="button" id="insert-emoji" class="icon-button" aria-label="Emoji einfügen" title="Emoji einfügen">☺</button>
        <button type="button" id="ai-polish-draft" class="icon-button" aria-label="Entwurf mit KI verbessern" title="Entwurf mit KI verbessern" hidden>${icon("ai")}</button>
        <select id="ephemeral-ttl" class="ephemeral-select" aria-label="Selbstlösch-Timer" title="Selbstlösch-Timer">
          <option value="0">Kein Timer</option>
          <option value="60000">1 Min.</option>
          <option value="3600000">1 Std.</option>
          <option value="86400000">24 Std.</option>
        </select>
        <button type="button" id="toggle-schedule" class="icon-button" aria-label="Nachricht planen" title="Später senden">🕒</button>
        <button type="button" id="send-attachments" hidden>Wartende Dateien senden</button>
        <label><input type="checkbox" id="markdown"> Markdown</label>
        <button type="button" id="preview-button" aria-expanded="false">Vorschau</button>
        <button type="button" id="send-split" hidden>In Teilnachrichten aufteilen</button>
        <button type="button" id="send-file" hidden>Als Textdatei senden</button>
        <button type="button" id="retry" hidden>Erneut versuchen</button>
        <span id="draft-length" class="draft-length" hidden></span>
        <button id="send" class="primary" aria-keyshortcuts="Control+Enter Meta+Enter"><span id="send-label">Senden</span> ${icon("send")}</button>
      </div>
    </form>
    <div id="send-status" role="status"></div>
    <aside id="member-panel" class="side-panel" aria-label="Mitglieder und Rauminfo" hidden>
      <header class="dialog-head"><h3>Mitglieder &amp; Raum</h3><button id="close-members" type="button" class="icon-button" aria-label="Mitgliederliste schließen">${icon("close")}</button></header>
      <p id="member-topic" class="setting-hint" hidden></p>
      <form id="room-edit-form" class="dialog-form" hidden>
        <label>Raumname<input id="edit-room-name" maxlength="128" required></label>
        <label>Thema<input id="edit-room-topic" maxlength="500"></label>
        <label>Beitritt<select id="edit-join-rule"><option value="invite">Nur mit Einladung</option><option value="public">Öffentlich</option></select></label>
        <label>Verlaufssichtbarkeit<select id="edit-history-vis"><option value="shared">Seit Erstellung (shared)</option><option value="joined">Ab Beitritt (joined)</option><option value="invited">Ab Einladung (invited)</option></select></label>
        <button class="primary">Raum speichern</button>
      </form>
      <div id="direct-contact-tools" hidden>
        <button id="toggle-ignore-user" type="button"></button>
        <h4 class="list-label">Gemeinsame Räume</h4>
        <ul id="mutual-rooms-list" class="member-list"></ul>
      </div>
      <ul id="member-list" class="member-list"></ul>
      <div id="banned-section" hidden>
        <h4 class="list-label">Gesperrte Konten</h4>
        <ul id="banned-list" class="member-list"></ul>
      </div>
      <div id="room-ai-host-section" class="dialog-form" hidden>
        <h4 class="list-label">Geteilter Raum-KI-Host (@ki)</h4>
        <label class="setting-checkbox"><input id="room-ai-host-toggle" type="checkbox"> Auf <code>@ki</code> / <code>/ki</code> verschlüsselt über meinen Endpunkt antworten</label>
        <select id="room-ai-host-profile" aria-label="KI-Profil für diesen Raum"></select>
      </div>
    </aside>
    <aside id="scratchpad-panel" class="side-panel" aria-label="Gemeinsame Raum-Notizen" hidden>
      <header class="dialog-head"><h3>Raum-Notizen (E2EE)</h3><button id="close-scratchpad" type="button" class="icon-button" aria-label="Notizen schließen">${icon("close")}</button></header>
      <p id="scratchpad-meta" class="setting-hint">Geteilt &amp; Ende-zu-Ende-verschlüsselt im Raum synchronisiert.</p>
      <form id="scratchpad-form" class="dialog-form" style="flex:1">
        <label>Titel<input id="scratchpad-title" maxlength="120" value="Raum-Notizen"></label>
        <textarea id="scratchpad-body" class="scratchpad-textarea" placeholder="Gemeinsame Notizen, Links, Snippets …" maxlength="28000"></textarea>
        <button class="primary">Verschlüsselt speichern</button>
      </form>
    </aside>
    <aside id="media-panel" class="side-panel" aria-label="Geteilte Medien" hidden>
      <header class="dialog-head"><h3>Geteilte Medien</h3><button id="close-media" type="button" class="icon-button" aria-label="Medienbibliothek schließen">${icon("close")}</button></header>
      <div id="media-tabs" class="segmented" aria-label="Medienfilter">
        <button type="button" data-media-tab="images" aria-pressed="true">Bilder</button>
        <button type="button" data-media-tab="files" aria-pressed="false">Dateien</button>
        <button type="button" data-media-tab="audio" aria-pressed="false">Audio</button>
        <button type="button" data-media-tab="links" aria-pressed="false">Links</button>
      </div>
      <div id="media-list" class="member-list"></div>
    </aside>
    <aside id="thread-panel" class="side-panel" aria-label="Thread" hidden>
      <header class="dialog-head"><h3>Thread</h3><button id="close-thread" type="button" class="icon-button" aria-label="Thread schließen">${icon("close")}</button></header>
      <button id="thread-load-older" type="button">Ältere Thread-Antworten laden</button>
      <div id="thread-messages" class="thread-messages"></div>
      <form id="thread-form" class="thread-form">
        <label class="sr-only" for="thread-draft">Thread-Antwort</label>
        <input id="thread-draft" placeholder="Im Thread antworten …" maxlength="16000" required>
        <button class="primary">Senden</button>
      </form>
    </aside>
    <div id="emoji-picker" class="emoji-picker" role="dialog" aria-label="Emoji auswählen" hidden></div>
    <div id="message-context-menu" class="context-menu" role="menu" hidden></div>
  </section>
  <dialog id="forward-dialog" aria-labelledby="forward-title">
    <header class="dialog-head"><h2 id="forward-title">Nachricht weiterleiten</h2><form method="dialog"><button class="icon-button" aria-label="Schließen">${icon("close")}</button></form></header>
    <p id="forward-preview" class="setting-hint"></p>
    <div id="forward-targets" class="forward-targets"></div>
  </dialog>
  <dialog id="poll-dialog" aria-labelledby="poll-dialog-title">
    <header class="dialog-head"><h2 id="poll-dialog-title">Verschlüsselte Umfrage</h2><form method="dialog"><button class="icon-button" aria-label="Schließen">${icon("close")}</button></form></header>
    <form id="poll-form" class="dialog-form">
      <label>Frage<input id="poll-question" maxlength="300" required></label>
      <label>Antwort 1<input class="poll-opt-input" maxlength="140" required></label>
      <label>Antwort 2<input class="poll-opt-input" maxlength="140" required></label>
      <label>Antwort 3 (optional)<input class="poll-opt-input" maxlength="140"></label>
      <label>Antwort 4 (optional)<input class="poll-opt-input" maxlength="140"></label>
      <button class="primary">Umfrage senden</button>
    </form>
  </dialog>
  <dialog id="checklist-dialog" aria-labelledby="checklist-dialog-title">
    <header class="dialog-head"><h2 id="checklist-dialog-title">Gemeinsame Checkliste (E2EE)</h2><form method="dialog"><button class="icon-button" aria-label="Schließen">${icon("close")}</button></form></header>
    <form id="checklist-form" class="dialog-form">
      <label>Titel<input id="checklist-title" maxlength="180" required placeholder="z. B. Release-Check"></label>
      <label>Punkte (einer pro Zeile)<textarea id="checklist-items" class="checklist-items-input" required placeholder="Build prüfen&#10;Tests starten&#10;Tag setzen"></textarea></label>
      <button class="primary">Checkliste senden</button>
    </form>
  </dialog>
  <dialog id="llm-settings-dialog" aria-labelledby="llm-settings-title">
    <header class="dialog-head"><h2 id="llm-settings-title">KI-Endpunkte (Hermes / Ollama / OpenAI)</h2><form method="dialog"><button class="icon-button" aria-label="Schließen">${icon("close")}</button></form></header>
    <div class="preset-list" style="margin-bottom:.75rem">
      <button type="button" data-llm-preset="hermes">Hermes / OpenRouter</button>
      <button type="button" data-llm-preset="ollama">Ollama Lokal</button>
      <button type="button" data-llm-preset="lmstudio">LM Studio</button>
      <button type="button" data-llm-preset="custom">Eigener Endpunkt</button>
    </div>
    <ul id="llm-profile-list" class="snippet-list"></ul>
    <form id="llm-profile-form" class="dialog-form">
      <input id="llm-id" type="hidden">
      <label>Profilname<input id="llm-name" required maxlength="80" placeholder="Mein Hermes"></label>
      <label>Endpunkt-URL (OpenAI-kompatibel /v1)<input id="llm-url" type="url" required placeholder="http://127.0.0.1:11434/v1"></label>
      <div class="accent-picker-row">
        <label style="flex:1">API-Key (optional, sicher im Tresor)<input id="llm-key" type="password" placeholder="Optionaler Bearer Key"></label>
        <button id="llm-clear-key" type="button" hidden>Key löschen</button>
      </div>
      <div class="accent-picker-row">
        <label style="flex:1">Modell-ID<input id="llm-model" required maxlength="200" placeholder="hermes-3-llama-3.1-70b"></label>
        <button id="llm-fetch-models" type="button">Modelle laden</button>
      </div>
      <select id="llm-model-select" aria-label="Geladene Modelle" hidden></select>
      <div class="custom-appearance-grid">
        <label>Whisper-Modell (optional)<input id="llm-whisper-model" maxlength="120" placeholder="whisper-1"></label>
        <label>Temperatur<input id="llm-temp" type="number" min="0" max="2" step="0.1" value="0.7"></label>
      </div>
      <label>Max. Tokens<input id="llm-max-tokens" type="number" min="64" max="32768" step="64" value="2048"></label>
      <label>System-Prompt<textarea id="llm-system-prompt" rows="2" maxlength="8000" placeholder="Optionaler Standard-Prompt …"></textarea></label>
      <button class="primary">Endpunkt speichern</button>
    </form>
    <p id="llm-settings-status" class="setting-hint" role="status"></p>
  </dialog>
  <dialog id="command-palette" aria-label="Schnellbefehle">
    <input id="command-palette-input" type="text" placeholder="Raum, Kontakt, KI-Chat oder Befehl suchen …" autocomplete="off">
    <div id="command-palette-list"></div>
  </dialog>
  <dialog id="image-editor-dialog" aria-labelledby="image-editor-title">
    <header class="dialog-head"><h2 id="image-editor-title">Bild bearbeiten</h2><form method="dialog"><button class="icon-button" aria-label="Schließen">${icon("close")}</button></form></header>
    <div class="segmented" aria-label="Werkzeuge">
      <button type="button" data-editor-tool="pixelate" aria-pressed="true">Verpixeln</button>
      <button type="button" data-editor-tool="draw" aria-pressed="false">Markieren</button>
      <button type="button" data-editor-tool="crop" aria-pressed="false">Zuschneiden</button>
    </div>
    <div class="image-editor-stage"><canvas id="image-editor-canvas"></canvas></div>
    <div class="actions">
      <button id="image-editor-undo" type="button">Rückgängig</button>
      <span class="ai-head-spacer"></span>
      <button id="image-editor-save" type="button" class="primary">Änderung übernehmen</button>
    </div>
  </dialog>
  <div id="app-lock-overlay" class="app-lock-overlay" hidden>
    <form id="app-lock-form" class="app-lock-card">
      <h2>KoalaChat gesperrt</h2>
      <p class="setting-hint">Gib deine lokale PIN ein, um die Oberfläche zu entsperren.</p>
      <label>PIN<input id="app-lock-pin" type="password" inputmode="numeric" required placeholder="PIN eingeben"></label>
      <button class="primary">Entsperren</button>
      <p id="app-lock-error" class="login-status" role="status"></p>
    </form>
  </div>
  <dialog id="create-dialog" aria-labelledby="compose-title">
    <header class="dialog-head"><h2 id="compose-title">Unterhaltung öffnen</h2><button id="open-self-chat" type="button">Notizen an mich</button><form method="dialog"><button class="icon-button" aria-label="Schließen">${icon("close")}</button></form></header>
    <div id="compose-tabs" class="segmented" aria-label="Unterhaltungsart">
      <button type="button" data-compose="direct" aria-pressed="true">Direktchat</button>
      <button type="button" data-compose="group" aria-pressed="false">Neue Gruppe</button>
      <button type="button" data-compose="directory" aria-pressed="false">Beitreten / Verzeichnis</button>
    </div>
    <form id="create" class="dialog-form">
      <label>Matrix-ID<input id="invitee" placeholder="@name:server" required></label>
      <button class="primary">Chat öffnen</button>
    </form>
    <form id="create-group" class="dialog-form" hidden>
      <label>Gruppenname<input id="group-name" required maxlength="128"></label>
      <label>Matrix-IDs, durch Komma getrennt<input id="group-invitees" placeholder="@name:server, @name:server" required></label>
      <button class="primary">Gruppe erstellen</button>
    </form>
    <div id="join-directory-pane" class="dialog-form" hidden>
      <form id="join-room-form" class="dialog-form">
        <label>Raum-Alias oder ID<input id="join-target" placeholder="#raum:server oder !id:server" required></label>
        <button class="primary">Beitreten</button>
      </form>
      <form id="public-search-form" class="dialog-form">
        <label>Öffentliches Raumverzeichnis<input id="public-room-search" placeholder="Suchbegriff …"></label>
        <button type="submit">Räume suchen</button>
      </form>
      <div id="public-room-results" class="forward-targets"></div>
    </div>
    <p id="create-status" role="status"></p>
  </dialog>
  <dialog id="attachment" aria-labelledby="attachment-name">
    <header class="dialog-head"><h2 id="attachment-name"></h2><form method="dialog"><button class="icon-button" aria-label="Schließen">${icon("close")}</button></form></header>
    <div id="attachment-zoom-bar" class="accent-picker-row" hidden>
      <button id="attachment-zoom-out" type="button" aria-label="Verkleinern">−</button>
      <button id="attachment-zoom-reset" type="button">100%</button>
      <button id="attachment-zoom-in" type="button" aria-label="Vergrößern">+</button>
    </div>
    <p role="status" id="attachment-status"></p><img id="attachment-image" alt="" hidden><pre id="attachment-text"></pre>
    <button id="attachment-original" class="primary" hidden>Original öffnen</button>
    <button id="attachment-copy" hidden>Kopieren</button><button id="attachment-download" class="primary" hidden>Herunterladen</button>
  </dialog>`;

export const clockLabel = new Intl.DateTimeFormat("de", { hour: "2-digit", minute: "2-digit" });
const dayLabel = new Intl.DateTimeFormat("de", { day: "2-digit", month: "2-digit" });

export type AvatarLoader = (mxcUrl: string) => Promise<string | undefined>;

export function setAvatar(avatar: HTMLElement, name: string, key = name, avatarUrl?: string, loadAvatar?: AvatarLoader) {
  const words = name.replace(/^@/, "").split(":")[0].trim().split(/\s+/u);
  const letters = words.length > 1 ? words.map((word) => Array.from(word)[0]).slice(0, 2) : Array.from(words[0]).slice(0, 2);
  let fallback = avatar.querySelector<HTMLElement>(".avatar-initials");
  if (!fallback) {
    avatar.textContent = "";
    fallback = document.createElement("span");
    fallback.className = "avatar-initials";
    avatar.append(fallback);
  }
  fallback.textContent = letters.join("").toLocaleUpperCase("de") || "?";
  let color = 0;
  for (const character of key) color = (color + (character.codePointAt(0) ?? 0)) % 5;
  avatar.dataset.color = String(color);
  avatar.dataset.avatarUrl = avatarUrl ?? "";
  const existingImg = avatar.querySelector<HTMLImageElement>(".avatar-img");
  if (!avatarUrl || !loadAvatar) {
    existingImg?.remove();
    return;
  }
  void loadAvatar(avatarUrl).then((objectUrl) => {
    if (avatar.dataset.avatarUrl !== avatarUrl) return;
    if (!objectUrl) {
      avatar.querySelector(".avatar-img")?.remove();
      return;
    }
    let img = avatar.querySelector<HTMLImageElement>(".avatar-img");
    if (!img) {
      img = document.createElement("img");
      img.className = "avatar-img";
      img.alt = "";
      avatar.append(img);
    }
    if (img.src !== objectUrl) img.src = objectUrl;
  });
}

function row(name: string, key: string, caption: string, identity?: string, avatarUrl?: string, loadAvatar?: AvatarLoader): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "entry";
  const avatar = document.createElement("span");
  avatar.className = "avatar";
  avatar.setAttribute("aria-hidden", "true");
  setAvatar(avatar, name, key, avatarUrl, loadAvatar);
  const text = document.createElement("span");
  text.className = "entry-text";
  const title = document.createElement("strong");
  title.textContent = name;
  const detail = document.createElement("span");
  detail.className = "entry-caption";
  detail.textContent = caption;
  text.append(title);
  if (identity) {
    const address = document.createElement("span");
    address.className = "entry-caption";
    address.textContent = identity;
    text.append(address);
  }
  text.append(detail);
  button.append(avatar, text);
  return button;
}

export function roomCaption(room: Conversation, draft: boolean): string {
  const latest = room.messages.at(-1);
  return draft ? "Entwurf" : room.invited ? "Einladung ausstehend" :
    latest?.missingKeys ? "Verschlüsselte Nachricht" : latest?.attachment?.name ||
    latest?.body.replace(/\s+/g, " ").trim().slice(0, 140) || "Noch keine Nachrichten";
}

export function roomRow(room: Conversation, active: boolean, draft: boolean, showIdentity: boolean, loadAvatar?: AvatarLoader, accountBadge?: string): HTMLButtonElement {
  const subtitle = showIdentity && accountBadge ? `${room.direct} · ${accountBadge}` :
    showIdentity ? room.direct : accountBadge;
  const button = row(room.name, room.id, roomCaption(room, draft), subtitle, room.avatarUrl, loadAvatar);
  button.dataset.roomId = room.id;
  if (room.direct) {
    button.dataset.directUser = room.direct;
    button.title = room.direct;
  }
  button.setAttribute("aria-current", String(active));
  const metadata = document.createElement("span");
  metadata.className = "entry-meta";
  if (Number.isFinite(room.updatedAt) && room.updatedAt > 0) {
    const date = new Date(room.updatedAt);
    if (Number.isFinite(date.getTime())) metadata.textContent =
      date.toDateString() === new Date().toDateString() ? clockLabel.format(date) : dayLabel.format(date);
  }
  if (room.unread > 0) {
    const badge = document.createElement("span");
    badge.className = "unread";
    badge.textContent = room.unread > 99 ? "99+" : String(room.unread);
    badge.setAttribute("aria-label", `${room.unread} ungelesene Benachrichtigungen`);
    metadata.append(badge);
  }
  if (room.markedUnread) {
    const marker = document.createElement("span");
    marker.className = "unread-marker";
    marker.setAttribute("role", "img");
    marker.setAttribute("aria-label", "Als ungelesen markiert");
    metadata.append(marker);
  }
  button.append(metadata);
  return button;
}

export function contactRow(contact: Contact, loadAvatar?: AvatarLoader): HTMLButtonElement {
  const button = row(contact.name, contact.id, contact.id, undefined, contact.avatarUrl, loadAvatar);
  button.dataset.contactId = contact.id;
  return button;
}
