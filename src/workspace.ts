import type { Contact, Conversation } from "./connector";
import { formatClock, formatShortDay, getLocale, t, tp } from "./i18n";

const paths = {
  direct: '<path d="M4 5h16v11h-6l-4 3v-3H4z"/><path d="M8 9h8m-8 3h5"/>',
  recent: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  group: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-15a3 3 0 0 1 0 6m4 9v-2a4 4 0 0 0-3-4"/>',
  contacts: '<rect x="5" y="3" width="15" height="18" rx="3"/><path d="M3 8h4m-4 4h4m-4 4h4"/><circle cx="13" cy="9" r="2"/><path d="M10 16a3 3 0 0 1 6 0"/>',
  settings: '<path d="M4 6h16M4 12h16M4 18h16"/><path d="M8 3v6m8 0v6m-6 0v6"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  chats: '<path d="M8 15H6.5L4 17v-2.5A3.5 3.5 0 0 1 2.5 12V7A3.5 3.5 0 0 1 6 3.5h7A3.5 3.5 0 0 1 16.5 7v.5"/><path d="M11 10.5h7a3.5 3.5 0 0 1 3.5 3.5v3.5a3.5 3.5 0 0 1-1.5 2.9V22l-2.5-2H11a3.5 3.5 0 0 1-3.5-3.5V14a3.5 3.5 0 0 1 3.5-3.5Z"/>',
  unread: '<path d="M20 11.5V15a3 3 0 0 1-3 3H9l-5 3v-4a3 3 0 0 1-1-2V8a3 3 0 0 1 3-3h7.5"/><circle cx="18.5" cy="5.5" r="2.5"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
  envelope: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7 8 6 8-6"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4"/>',
  lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 7.6-1.7"/>',
  collapse: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16m7-11-3 3 3 3"/>',
  expand: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16m4-11 3 3-3 3"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  send: '<path d="m3 11 17-7-7 17-2.5-7.5L3 11Zm7.5 2.5L20 4"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  paperclip: '<path d="m8 13 7-7a2.8 2.8 0 0 1 4 4l-9 9a4 4 0 1 1-6-6l8-8m-6 10 8-8"/>',
  mic: '<rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4m-4 0h8"/>',
  dictate: '<path d="M3 10v4M6.5 7v10M10 10v4"/><path d="M14 8h7M14 12h7M14 16h4.5"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.6a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.5-1.3a2 2 0 0 1 2.1-.4c.8.3 1.7.6 2.6.7A2 2 0 0 1 22 16.9Z"/>',
  video: '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-3v10l-6-3Z"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-5-5-6 6-3-3-4 4"/>',
  ai: '<path d="m12 3 1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3Z"/><path d="M5 18.5 6 21l2.5-1L6 19l-1-.5ZM18.5 16l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2Z"/>',
  note: '<path d="M5 4h10l4 4v12H5z"/><path d="M15 4v4h4M8 12h8m-8 4h5"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14a4 4 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>',
  command: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m8 9 3 3-3 3m5 0h3"/>',
  micOff: '<path d="M15 9.5V5a3 3 0 0 0-5.7-1.3M9 9v1a3 3 0 0 0 4.7 2.5M5 10a7 7 0 0 0 11.3 5.5M19 10a7 7 0 0 1-.6 2.8M12 17v4m-4 0h8M3 3l18 18"/>',
  videoOff: '<path d="M10.5 6H14a2 2 0 0 1 2 2v3.5l6-3.5v9.5M16 16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2M3 3l18 18"/>',
  screen: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 21h8m-4-4v4m-2.5-10.5L12 8l2.5 2.5M12 8v5"/>',
  chevronUp: '<path d="m6 15 6-6 6 6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  pip: '<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="11" y="11" width="8" height="7" rx="1"/>',
  maximize: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
  fullscreen: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
} as const;

export const icon = (name: keyof typeof paths) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;

export type View = "recent" | "direct" | "group" | "contacts" | "search" | "ai";
const viewKeys: Record<View, `sidebar.views.${View}`> = {
  recent: "sidebar.views.recent",
  direct: "sidebar.views.direct",
  group: "sidebar.views.group",
  contacts: "sidebar.views.contacts",
  search: "sidebar.views.search",
  ai: "sidebar.views.ai",
};
export const viewNames: Record<View, string> = {
  get recent() { return t("sidebar.views.recent"); },
  get direct() { return t("sidebar.views.direct"); },
  get group() { return t("sidebar.views.group"); },
  get contacts() { return t("sidebar.views.contacts"); },
  get search() { return t("sidebar.views.search"); },
  get ai() { return t("sidebar.views.ai"); },
};

/** One chat list, filtered by chips (redesign task 2). Order and icons as in the handoff. */
export type ChatChip = "all" | "unread" | "direct" | "group" | "bots" | "invites" | "archived";
export const chatChips: ReadonlyArray<{ chip: ChatChip; icon: keyof typeof paths; label: `sidebar.chips.${ChatChip}` }> = [
  { chip: "all", icon: "chats", label: "sidebar.chips.all" },
  { chip: "unread", icon: "unread", label: "sidebar.chips.unread" },
  { chip: "direct", icon: "person", label: "sidebar.chips.direct" },
  { chip: "group", icon: "group", label: "sidebar.chips.group" },
  { chip: "bots", icon: "ai", label: "sidebar.chips.bots" },
  { chip: "invites", icon: "envelope", label: "sidebar.chips.invites" },
  { chip: "archived", icon: "archive", label: "sidebar.chips.archived" },
];

export function renderWorkspaceTemplate(): string {
  return `
  <aside class="sidebar">
    <header class="sidebar-head">
      <div class="sidebar-brand">
        <img class="brand-mark" src="/brand/icon.png" alt="" width="28" height="28">
        <h1 id="section-title">${t("sidebar.chatsTitle")}</h1>
      </div>
      <div class="sidebar-actions">
        <button id="sidebar-collapse" class="icon-button" type="button" data-i18n-aria-label="sidebar.collapse" data-i18n-title="sidebar.collapse" aria-label="${t("sidebar.collapse")}" title="${t("sidebar.collapse")}">${icon("collapse")}</button>
        <button id="open-search" class="icon-button" type="button" data-i18n-aria-label="sidebar.views.search" data-i18n-title="sidebar.views.search" aria-label="${t("sidebar.views.search")}" title="${t("sidebar.views.search")}" aria-pressed="false">${icon("search")}</button>
        <button id="compose-room" class="icon-button accent-outline" type="button" data-i18n-aria-label="chat.openConversation" data-i18n-title="chat.openConversation" aria-label="${t("chat.openConversation")}" title="${t("chat.openConversation")}">${icon("add")}</button>
      </div>
    </header>
    <div class="sidebar-tools">
      <nav id="workspace-nav" class="chat-chips" data-i18n-aria-label="sidebar.chatNavigation" aria-label="${t("sidebar.chatNavigation")}">
        ${chatChips.map(({ chip, icon: name, label }) =>
          `<button type="button" class="chat-chip" data-chip="${chip}" data-i18n-aria-label="${label}" aria-label="${t(label)}" data-i18n-title="${label}" title="${t(label)}" aria-pressed="false">${icon(name)}<span class="chip-label" data-i18n="${label}">${t(label)}</span><span class="chip-dot" aria-hidden="true" hidden></span></button>`).join("")}
      </nav>
      <div id="chip-subviews" class="chip-subviews" role="group" hidden></div>
      <form id="sidebar-search" class="search" hidden>
        ${icon("search")}<label class="sr-only" for="filter" data-i18n="sidebar.filterRooms">${t("sidebar.filterRooms")}</label>
        <input id="filter" type="search" data-i18n-placeholder="sidebar.filterRooms" placeholder="${t("sidebar.filterRooms")}" maxlength="128" autocomplete="off" aria-keyshortcuts="Control+k Meta+k">
        <button id="directory-search" type="submit" data-i18n="common.search" hidden>${t("common.search")}</button>
      </form>
      <div id="space-filter" class="space-filter" role="group" data-i18n-aria-label="sidebar.spaces" aria-label="${t("sidebar.spaces")}" hidden></div>
      <div id="space-nav" class="space-nav" role="navigation" data-i18n-aria-label="sidebar.spaceNavigation" aria-label="${t("sidebar.spaceNavigation")}" hidden></div>
      <select id="folder-filter" class="folder-filter" data-i18n-aria-label="sidebar.folderFilter" aria-label="${t("sidebar.folderFilter")}" hidden></select>
      <div id="search-scope" class="search-scope" hidden>
        <button id="search-scope-all" type="button" aria-pressed="true" data-i18n="sidebar.allRooms">${t("sidebar.allRooms")}</button>
        <button id="search-scope-current" type="button" aria-pressed="false" data-i18n="sidebar.thisChat">${t("sidebar.thisChat")}</button>
      </div>
      <details id="search-filters" class="search-disclosure" hidden>
        <summary><span data-i18n="sidebar.filters">${t("sidebar.filters")}</span><span id="search-filter-count" class="filter-count" hidden></span></summary>
        <div class="search-filters">
          <select id="search-room" data-i18n-aria-label="sidebar.roomFilter" aria-label="${t("sidebar.roomFilter")}"><option value="" data-i18n="sidebar.allRooms">${t("sidebar.allRooms")}</option></select>
          <input id="search-sender" type="search" data-i18n-placeholder="sidebar.senderPlaceholder" data-i18n-aria-label="sidebar.senderFilter" placeholder="${t("sidebar.senderPlaceholder")}" aria-label="${t("sidebar.senderFilter")}" maxlength="128" autocomplete="off">
          <div class="search-filter-row">
            <label class="search-date-field"><span data-i18n="sidebar.dateFrom">${t("sidebar.dateFrom")}</span><input id="search-date-from" type="date"></label>
            <label class="search-date-field"><span data-i18n="sidebar.dateTo">${t("sidebar.dateTo")}</span><input id="search-date-to" type="date"></label>
          </div>
          <div class="search-filter-row">
            <label class="setting-checkbox"><input id="search-media-only" type="checkbox"> <span data-i18n="sidebar.mediaOnly">${t("sidebar.mediaOnly")}</span></label>
            <button id="search-reset-filters" type="button" data-i18n="sidebar.clearFilters">${t("sidebar.clearFilters")}</button>
          </div>
          <details class="settings-disclosure">
            <summary data-i18n="sidebar.searchIndexSettings">${t("sidebar.searchIndexSettings")}</summary>
            <div class="search-index-controls">
              <span id="search-stats" class="search-stats" role="status"></span>
              <button id="search-reindex" type="button" data-i18n="sidebar.reindex">${t("sidebar.reindex")}</button>
            </div>
          </details>
        </div>
      </details>
    </div>
    <div id="search-active-filters" class="search-active-filters" hidden></div>
    <div id="sidebar-scroll" class="sidebar-scroll">
      <div id="rooms-label" class="list-label" hidden></div>
      <nav data-i18n-aria-label="sidebar.roomsAria" aria-label="${t("sidebar.roomsAria")}" id="rooms"></nav>
      <div id="ai-threads-pane" hidden></div>
      <div id="contact-list" hidden></div>
      <div id="history-search-results" data-i18n-aria-label="sidebar.resultsAria" aria-label="${t("sidebar.resultsAria")}" hidden></div>
      <p id="directory-status" class="list-feedback" role="status" hidden></p>
      <div id="sidebar-empty" class="list-feedback empty-state" role="status" hidden>
        <span id="sidebar-empty-icon" class="empty-state-icon" aria-hidden="true"></span>
        <p id="sidebar-empty-text"></p>
        <button id="sidebar-empty-action" type="button" hidden></button>
      </div>
    </div>
    <button id="update-pill" type="button" hidden></button>
    <footer class="account-footer">
      <span id="account-avatar" class="avatar" aria-hidden="true"></span>
      <div>
        <strong id="account"></strong>
        <span id="sync" role="status"></span>
        <div id="account-switcher" class="account-switcher" role="group" data-i18n-aria-label="sidebar.activeAccounts" aria-label="${t("sidebar.activeAccounts")}" hidden></div>
      </div>
      <div class="footer-actions">
        <button id="open-call-history" class="icon-button" type="button" data-i18n-aria-label="callHistory.open" data-i18n-title="callHistory.open" aria-label="${t("callHistory.open")}" title="${t("callHistory.open")}">${icon("phone")}</button>
        <button id="open-command-palette" class="icon-button" type="button" data-i18n-aria-label="commands.openPaletteAria" data-i18n-title="commands.openPaletteAria" aria-label="${t("commands.openPaletteAria")}" title="${t("commands.openPaletteAria")}" aria-keyshortcuts="Control+p Meta+p">${icon("command")}</button>
        <button id="open-settings" class="icon-button" type="button" data-i18n-aria-label="commands.openSettingsAria" data-i18n-title="commands.openSettingsAria" aria-label="${t("commands.openSettingsAria")}" title="${t("commands.openSettingsAria")}" aria-keyshortcuts="Control+, Meta+,">${icon("settings")}</button>
      </div>
    </footer>
    <div id="sidebar-resize" role="separator" aria-orientation="vertical" tabindex="0" data-i18n-aria-label="sidebar.resize" data-i18n-title="sidebar.resize" aria-label="${t("sidebar.resize")}" title="${t("sidebar.resize")}"></div>
  </aside>
  <section class="conversation">
    <button id="sidebar-expand" class="icon-button" type="button" data-i18n-aria-label="sidebar.expand" data-i18n-title="sidebar.expand" aria-label="${t("sidebar.expand")}" title="${t("sidebar.expand")}">${icon("expand")}</button>
    <div id="expired-session" class="history-bar" hidden>
      <span data-i18n="sidebar.sessionExpired">${t("sidebar.sessionExpired")}</span>
      <button type="button" data-i18n="sidebar.relogin">${t("sidebar.relogin")}</button>
    </div>
    <div id="zoom-hud" class="zoom-hud" role="status" aria-live="polite" hidden></div>
    <div id="trust-slot" class="trust-slot">
      <div id="trust-wrap" class="trust-wrap">
        <button id="trust-chip" class="trust-chip" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="trust-popover" hidden></button>
        <div id="trust-popover" class="trust-popover" role="dialog" aria-labelledby="trust-popover-title" hidden>
          <h3 id="trust-popover-title"></h3>
          <p id="trust-popover-text"></p>
          <div id="trust-popover-body"></div>
        </div>
      </div>
    </div>
    <header class="chat-head" id="chat-head" hidden>
      <span class="avatar" id="room-avatar" aria-hidden="true"></span>
      <div class="chat-heading"><h2 id="room-title"></h2><div class="chat-subtitle"><span id="encryption-icon" class="chat-encryption-icon" aria-hidden="true">${icon("lock")}</span><span id="encryption"></span><span id="room-members"></span><span id="bot-silence" class="bot-silence" role="status" hidden></span></div></div>
      <div id="trust-head-slot" class="trust-head-slot"></div>
      <button id="start-audio-call" class="icon-button" type="button" data-i18n-aria-label="chat.startAudioCall" data-i18n-title="chat.startAudioCall" aria-label="${t("chat.startAudioCall")}" title="${t("chat.startAudioCall")}" hidden>${icon("phone")}</button>
      <button id="start-video-call" class="icon-button" type="button" data-i18n-aria-label="chat.startVideoCall" data-i18n-title="chat.startVideoCall" aria-label="${t("chat.startVideoCall")}" title="${t("chat.startVideoCall")}" hidden>${icon("video")}</button>
      <button id="join-group-call" type="button" data-i18n="calls.joinGroup" hidden>${t("calls.joinGroup")}</button>
      <button id="toggle-threads" class="icon-button" type="button" data-i18n-aria-label="panels.threadsOpen" data-i18n-title="panels.threadsOpen" aria-label="${t("panels.threadsOpen")}" title="${t("panels.threadsOpen")}" aria-expanded="false" aria-controls="threads-panel" hidden><span data-icon="thread" aria-hidden="true"></span></button>
      <button id="toggle-ai-panel" class="icon-button" type="button" data-i18n-aria-label="assistant.openPanel" data-i18n-title="assistant.openPanel" aria-label="${t("assistant.openPanel")}" title="${t("assistant.openPanel")}" aria-expanded="false" aria-controls="ai-panel" hidden>${icon("ai")}</button>
      <button id="toggle-members" class="icon-button" type="button" data-i18n-aria-label="chat.membersInfoBtn" data-i18n-title="chat.membersInfoBtn" aria-label="${t("chat.membersInfoBtn")}" title="${t("chat.membersInfoBtn")}" aria-expanded="false">${icon("group")}</button>
      <button id="join" class="primary" data-i18n="chat.join" hidden>${t("chat.join")}</button>
      <details id="room-actions" class="room-actions">
        <summary class="icon-button" data-i18n-aria-label="chat.roomActions" data-i18n-title="chat.roomActions" aria-label="${t("chat.roomActions")}" title="${t("chat.roomActions")}">${icon("more")}</summary>
        <div class="room-action-list menu-panel" data-subview="main" role="menu">
          <div class="menu-view" data-view="main">
            <button id="direct-user" type="button" class="menu-context-id" title="${t("common.copy")}"></button>
            <div class="menu-group">
              <button class="menu-row" data-close-room-actions id="summarize-room" type="button" data-i18n-aria-label="chat.summarizeRoomTitle" data-i18n-title="chat.summarizeRoomTitle" aria-label="${t("chat.summarizeRoomTitle")}" title="${t("chat.summarizeRoomTitle")}" hidden data-i18n="chat.summarizeRoom">${t("chat.summarizeRoom")}</button>
              <button class="menu-row" data-close-room-actions id="toggle-scratchpad" type="button" data-i18n-aria-label="chat.sharedNotesBtnTitle" data-i18n-title="chat.sharedNotesBtnTitle" aria-label="${t("chat.sharedNotesBtnTitle")}" title="${t("chat.sharedNotesBtnTitle")}" aria-expanded="false" hidden data-i18n="chat.sharedNotesBtn">${t("chat.sharedNotesBtn")}</button>
              <button class="menu-row" data-close-room-actions id="toggle-media" type="button" data-i18n-aria-label="chat.sharedMediaBtnTitle" data-i18n-title="chat.sharedMediaBtnTitle" aria-label="${t("chat.sharedMediaBtnTitle")}" title="${t("chat.sharedMediaBtnTitle")}" aria-expanded="false" data-i18n="chat.sharedMediaBtn">${t("chat.sharedMediaBtn")}</button>
              <button class="menu-row" data-close-room-actions id="open-stats" type="button" data-icon="stats" data-i18n="stats.open">${t("stats.open")}</button>
            </div>
            <div class="menu-group">
              <button class="menu-row" id="favorite" type="button" hidden>${t("chat.addFavorite")}</button>
              <button class="menu-row" id="pin-room" type="button" hidden>${t("chat.pinChat")}</button>
              <button class="menu-row" id="archive-room" type="button" hidden>${t("chat.archive")}</button>
              <details id="folder-assign" class="menu-disclosure" hidden>
                <summary class="menu-row" data-i18n="chat.folders">${t("chat.folders")}</summary>
                <div id="folder-assign-list"></div>
                <form id="folder-create-form">
                  <label class="sr-only" for="new-folder-name" data-i18n="chat.folderName">${t("chat.folderName")}</label>
                  <input id="new-folder-name" data-i18n-placeholder="chat.newFolder" placeholder="${t("chat.newFolder")}" maxlength="40" required>
                  <button data-i18n="chat.createFolder">${t("chat.createFolder")}</button>
                </form>
              </details>
              <details id="direct-histories" class="menu-disclosure" hidden>
                <summary class="menu-row" data-i18n="chat.directHistories">${t("chat.directHistories")}</summary>
                <div id="direct-history-list"></div>
              </details>
              <button class="menu-row" id="reinvite-direct" type="button" data-i18n="chat.reinviteDirect" hidden>${t("chat.reinviteDirect")}</button>
              <button class="menu-row" id="start-group-from-direct" type="button" data-i18n="chat.startGroupFromDirect" hidden>${t("chat.startGroupFromDirect")}</button>
              <details id="invite-member" class="menu-disclosure" hidden>
                <summary class="menu-row" data-i18n="chat.addPerson">${t("chat.addPerson")}</summary>
                <form id="invite-member-form">
                  <label><span data-i18n="chat.matrixId">${t("chat.matrixId")}</span><input id="new-member" data-i18n-placeholder="chat.matrixIdPlaceholder" placeholder="${t("chat.matrixIdPlaceholder")}" required></label>
                  <button data-i18n="chat.sendInvite">${t("chat.sendInvite")}</button>
                </form>
              </details>
              <button class="menu-row" id="mute-room" type="button" hidden>${t("chat.mute")}</button>
            </div>
            <div class="menu-group menu-read-group" id="room-read-actions-group">
              <span class="menu-section-label" data-i18n="chat.readStatusSection">${t("chat.readStatusSection")}</span>
              <div class="menu-chip-grid">
                <button class="menu-chip-btn" id="mark-read" type="button" data-icon="eye" data-i18n-aria-label="chat.markReadPublic" data-i18n-title="chat.markReadPublic" aria-label="${t("chat.markReadPublic")}" title="${t("chat.markReadPublic")}" data-i18n="chat.markReadPublicShort" hidden>${t("chat.markReadPublicShort")}</button>
                <button class="menu-chip-btn" id="mark-read-private" type="button" data-icon="eye-off" data-i18n-aria-label="chat.markReadPrivate" data-i18n-title="chat.markReadPrivate" aria-label="${t("chat.markReadPrivate")}" title="${t("chat.markReadPrivate")}" data-i18n="chat.markReadPrivateShort" hidden>${t("chat.markReadPrivateShort")}</button>
                <button class="menu-chip-btn" id="mark-unread" type="button" data-icon="dot" data-i18n-title="chat.markUnread" title="${t("chat.markUnread")}" hidden>${t("chat.markUnread")}</button>
                <button class="menu-chip-btn" id="save-read-position" type="button" data-icon="marker" data-i18n-aria-label="chat.saveReadPosition" data-i18n-title="chat.saveReadPosition" aria-label="${t("chat.saveReadPosition")}" title="${t("chat.saveReadPosition")}" data-i18n="chat.saveReadPositionShort" hidden>${t("chat.saveReadPositionShort")}</button>
              </div>
            </div>
            <div class="menu-group" id="room-submenus-group">
              <button class="menu-row menu-row-nav" id="open-room-settings-sub" type="button" data-icon="sliders" data-open-subview="settings"><span data-i18n="chat.roomSettingsMenu">${t("chat.roomSettingsMenu")}</span><span class="menu-chevron" data-icon="chevron-right" aria-hidden="true"></span></button>
              <button class="menu-row menu-row-nav" id="open-room-appearance-sub" type="button" data-icon="palette" data-open-subview="appearance"><span data-i18n="chat.appearanceAndExportMenu">${t("chat.appearanceAndExportMenu")}</span><span class="menu-chevron" data-icon="chevron-right" aria-hidden="true"></span></button>
            </div>
            <div class="menu-group menu-group-danger">
              <button class="menu-row danger" id="leave" type="button" hidden>${t("chat.leaveRoom")}</button>
            </div>
          </div>
          <div class="menu-view" data-view="settings" hidden>
            <div class="menu-subhead">
              <button type="button" class="menu-back" data-subview-back="main" data-icon="chevron-left" data-i18n-aria-label="chat.menuBack" aria-label="${t("chat.menuBack")}"><span data-i18n="chat.menuBack">${t("chat.menuBack")}</span></button>
              <span class="menu-subhead-title" data-i18n="chat.roomSettingsMenu">${t("chat.roomSettingsMenu")}</span>
            </div>
            <div class="menu-form">
              <label id="room-notifications-field" class="setting-field menu-field" hidden>
                <span data-i18n="chat.roomNotifications">${t("chat.roomNotifications")}</span>
                <select id="room-notifications" aria-describedby="room-notification-effective">
                  <option value="" data-i18n="chat.notificationDefault">${t("chat.notificationDefault")}</option>
                  <option value="all" data-i18n="settings.notifyAll">${t("settings.notifyAll")}</option>
                  <option value="mentions" data-i18n="settings.notifyMentions">${t("settings.notifyMentions")}</option>
                  <option value="keywords" data-i18n="roomRules.notifyKeywords">${t("roomRules.notifyKeywords")}</option>
                  <option value="off" data-i18n="settings.notifyOff">${t("settings.notifyOff")}</option>
                </select>
                <small id="room-notification-effective" class="setting-hint"></small>
              </label>
              <div id="room-mute-field" class="setting-field menu-field" hidden>
                <span data-i18n="chat.roomMuteUntil">${t("chat.roomMuteUntil")}</span>
                <div id="room-mute-chips" class="ttl-chips menu-mute-chips" role="group" data-i18n-aria-label="chat.roomMuteUntil" aria-label="${t("chat.roomMuteUntil")}">
                  <button type="button" class="ttl-chip" data-mute-ms="0" data-i18n="chat.roomMuteShortOff">${t("chat.roomMuteShortOff")}</button>
                  <button type="button" class="ttl-chip" data-mute-ms="3600000" data-i18n="chat.roomMuteShort1h">${t("chat.roomMuteShort1h")}</button>
                  <button type="button" class="ttl-chip" data-mute-ms="28800000" data-i18n="chat.roomMuteShort8h">${t("chat.roomMuteShort8h")}</button>
                  <button type="button" class="ttl-chip" data-mute-ms="86400000" data-i18n="chat.roomMuteShort24h">${t("chat.roomMuteShort24h")}</button>
                </div>
                <small id="room-mute-active-hint" class="setting-hint" hidden></small>
                <select id="room-mute-duration" hidden aria-hidden="true" tabindex="-1">
                  <option value="0" data-i18n="chat.roomMuteOff">${t("chat.roomMuteOff")}</option>
                  <option value="3600000" data-i18n="chat.roomMuteHour">${t("chat.roomMuteHour")}</option>
                  <option value="28800000" data-i18n="chat.roomMuteEightHours">${t("chat.roomMuteEightHours")}</option>
                  <option value="86400000" data-i18n="chat.roomMuteDay">${t("chat.roomMuteDay")}</option>
                  <option id="room-mute-current" value="current" hidden></option>
                </select>
              </div>
              <label id="room-read-mode-field" class="setting-field menu-field" hidden>
                <span data-i18n="roomRules.readMode">${t("roomRules.readMode")}</span>
                <select id="room-read-mode">
                  <option value="" data-i18n="roomRules.readDefault">${t("roomRules.readDefault")}</option>
                  <option value="manual" data-i18n="roomRules.readManual">${t("roomRules.readManual")}</option>
                  <option value="auto-private" data-i18n="roomRules.readAutoPrivate">${t("roomRules.readAutoPrivate")}</option>
                  <option value="auto-public" data-i18n="roomRules.readAutoPublic">${t("roomRules.readAutoPublic")}</option>
                  <option value="silent-unread" data-i18n="roomRules.readSilentUnread">${t("roomRules.readSilentUnread")}</option>
                </select>
              </label>
              <label id="room-bot-field" class="menu-row menu-check" hidden>
                <input id="room-bot-toggle" type="checkbox">
                <span class="menu-check-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></span>
                <span data-i18n="roomRules.markBotRoom">${t("roomRules.markBotRoom")}</span>
              </label>
            </div>
            <hr class="menu-sep">
            <details id="room-keywords-disclosure" class="menu-disclosure room-keywords-disclosure" hidden>
              <summary class="menu-row" data-icon="filter" data-i18n="roomRules.keywordsTitle">${t("roomRules.keywordsTitle")}</summary>
              <div class="menu-keywords-body">
                <label class="setting-field menu-field"><span data-i18n="roomRules.keywordsInclude">${t("roomRules.keywordsInclude")}</span>
                  <input id="room-kw-include" type="text" maxlength="500" placeholder="koalachat, uptime">
                </label>
                <label class="setting-field menu-field"><span data-i18n="roomRules.keywordsExclude">${t("roomRules.keywordsExclude")}</span>
                  <input id="room-kw-exclude" type="text" maxlength="500" placeholder="test, werbung">
                </label>
                <label class="menu-row menu-check"><input id="room-kw-whole-words" type="checkbox">
                  <span class="menu-check-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></span>
                  <span data-i18n="roomRules.wholeWords">${t("roomRules.wholeWords")}</span>
                </label>
                <p id="room-kw-preview" class="setting-hint" role="status"></p>
              </div>
            </details>
          </div>
          <div class="menu-view" data-view="appearance" hidden>
            <div class="menu-subhead">
              <button type="button" class="menu-back" data-subview-back="main" data-icon="chevron-left" data-i18n-aria-label="chat.menuBack" aria-label="${t("chat.menuBack")}"><span data-i18n="chat.menuBack">${t("chat.menuBack")}</span></button>
              <span class="menu-subhead-title" data-i18n="chat.appearanceAndExportMenu">${t("chat.appearanceAndExportMenu")}</span>
            </div>
            <div class="menu-group" id="room-appearance-group">
              <span class="menu-section-label" data-i18n="chat.appearanceSection">${t("chat.appearanceSection")}</span>
              <div id="room-avatar-field" hidden>
                <button class="menu-row" id="room-avatar-set" type="button" data-icon="user-circle" data-i18n="optionA.roomAvatarSet">${t("optionA.roomAvatarSet")}</button>
                <input id="room-avatar-input" type="file" accept="image/png,image/jpeg,image/webp" hidden>
              </div>
              <div id="room-wallpaper-field" class="menu-form" hidden>
                <span class="menu-sublabel" data-i18n="phase1.roomWallpaper">${t("phase1.roomWallpaper")}</span>
                <div class="room-wallpaper-row">
                  <button class="menu-chip-btn" id="room-wallpaper-set" type="button" data-icon="image" data-i18n="phase1.roomWallpaperSet">${t("phase1.roomWallpaperSet")}</button>
                  <button class="menu-chip-btn" id="room-wallpaper-reset" type="button" data-i18n="phase1.roomWallpaperReset" hidden>${t("phase1.roomWallpaperReset")}</button>
                  <input id="room-wallpaper-input" type="file" accept="image/png,image/jpeg,image/webp" hidden>
                </div>
              </div>
            </div>
            <div class="menu-group">
              <span class="menu-section-label" data-i18n="chat.exportSection">${t("chat.exportSection")}</span>
              <div id="room-export-row" class="menu-export-grid">
                <button class="menu-chip-btn" id="export-chat" type="button" data-icon="download" data-i18n-aria-label="chat.exportMarkdown" aria-label="${t("chat.exportMarkdown")}" data-i18n="chat.exportMarkdownShort" hidden>${t("chat.exportMarkdownShort")}</button>
                <button class="menu-chip-btn" id="room-export-json" type="button" data-icon="download" data-i18n-aria-label="roadmap.exportJson" aria-label="${t("roadmap.exportJson")}" data-i18n="chat.exportJsonShort">${t("chat.exportJsonShort")}</button>
                <button class="menu-chip-btn" id="room-export-html" type="button" data-icon="download" data-i18n-aria-label="roadmap.exportHtml" aria-label="${t("roadmap.exportHtml")}" data-i18n="chat.exportHtmlShort">${t("chat.exportHtmlShort")}</button>
                <button class="menu-chip-btn" id="room-export-txt" type="button" data-icon="download" data-i18n-aria-label="roadmap.exportTxt" aria-label="${t("roadmap.exportTxt")}" data-i18n="chat.exportTxtShort">${t("chat.exportTxtShort")}</button>
              </div>
            </div>
          </div>
        </div>
      </details>
    </header>
    <div id="chat-empty" class="chat-empty">
      <div class="empty-icon">${icon("direct")}</div>
      <button id="koala-pet" class="koala-pet" type="button" data-i18n-aria-label="koala.petLabel" data-i18n-title="koala.petLabel" aria-label="${t("koala.petLabel")}" title="${t("koala.petLabel")}"><span class="koala" data-koala="idle" aria-hidden="true"></span></button>
      <h2 data-i18n="chat.yourConversations">${t("chat.yourConversations")}</h2>
      <p data-i18n="chat.emptyStateHint">${t("chat.emptyStateHint")}</p>
      <button id="empty-compose" class="primary" type="button" data-i18n="chat.openConversation">${t("chat.openConversation")}</button>
      <section id="onboarding" class="onboarding" aria-labelledby="onboarding-title" hidden>
        <header>
          <div><h3 id="onboarding-title" data-i18n="onboarding.title">${t("onboarding.title")}</h3><p data-i18n="onboarding.intro">${t("onboarding.intro")}</p></div>
          <button id="onboarding-dismiss" class="link-button" type="button" data-i18n="onboarding.dismiss">${t("onboarding.dismiss")}</button>
        </header>
        <div class="onboarding-progress"><span id="onboarding-bar"></span></div>
        <p id="onboarding-count" class="setting-hint"></p>
        <ol id="onboarding-steps"></ol>
      </section>
    </div>
    <section id="call-panel" class="call-panel" data-i18n-aria-label="calls.ariaLabel" aria-label="${t("calls.ariaLabel")}" hidden>
      <header class="call-header">
        <span class="call-state-dot" aria-hidden="true"></span>
        <strong id="call-status-label" aria-live="polite"></strong>
        <span id="call-duration" class="call-duration" hidden></span>
        <span id="call-participants" class="call-count"></span>
        <span id="call-transcript-badge" class="call-transcript-badge" role="status" hidden></span>
        <span id="call-record-badge" class="call-record-badge" role="status" hidden></span>
        <div class="call-header-actions">
          <button id="call-jump-room" type="button" class="call-head-btn call-jump-btn" data-i18n="calls.jumpToRoom" hidden>${t("calls.jumpToRoom")}</button>
          <button id="call-toggle-stats" type="button" class="call-head-btn" aria-pressed="false" data-i18n-aria-label="callStats.show" data-i18n-title="callStats.show" aria-label="${t("callStats.show")}" title="${t("callStats.show")}" hidden>${icon("activity")}</button>
          <button id="call-toggle-collapse" type="button" class="call-head-btn" data-i18n-aria-label="calls.collapse" data-i18n-title="calls.collapse" aria-label="${t("calls.collapse")}" title="${t("calls.collapse")}">${icon("chevronUp")}${icon("chevronDown")}</button>
          <button id="call-toggle-float" type="button" class="call-head-btn" data-i18n-aria-label="calls.float" data-i18n-title="calls.float" aria-label="${t("calls.float")}" title="${t("calls.float")}">${icon("pip")}</button>
          <button id="call-toggle-expand" type="button" class="call-head-btn" data-i18n-aria-label="calls.largeView" data-i18n-title="calls.largeView" aria-label="${t("calls.largeView")}" title="${t("calls.largeView")}">${icon("maximize")}</button>
          <button id="call-toggle-fullscreen" type="button" class="call-head-btn" data-i18n-aria-label="calls.fullscreen" data-i18n-title="calls.fullscreen" aria-label="${t("calls.fullscreen")}" title="${t("calls.fullscreen")}">${icon("fullscreen")}</button>
        </div>
      </header>
      <section id="call-stats" class="call-stats" data-i18n-aria-label="callStats.title" aria-label="${t("callStats.title")}" hidden>
        <div class="call-stats-columns" aria-hidden="true">
          <span data-i18n="callStats.colName">${t("callStats.colName")}</span><span data-i18n="callStats.colState">${t("callStats.colState")}</span><span data-i18n="callStats.ping">${t("callStats.ping")}</span><span data-i18n="callStats.loss">${t("callStats.loss")}</span><span data-i18n="callStats.colBitrate">${t("callStats.colBitrate")}</span>
        </div>
        <div id="call-stats-peers" class="call-stats-peers"></div>
        <p id="call-stats-empty" class="setting-hint" data-i18n="callStats.waiting">${t("callStats.waiting")}</p>
        <div class="call-stats-actions">
          <label class="call-stats-option"><input id="call-stats-addresses" type="checkbox"> <span data-i18n="callStats.includeAddresses">${t("callStats.includeAddresses")}</span></label>
          <button id="call-stats-copy" type="button" class="call-head-btn" data-i18n="callStats.copy">${t("callStats.copy")}</button>
          <span id="call-stats-copied" class="call-stats-copied" role="status"></span>
        </div>
      </section>
      <audio id="call-remote-audio" autoplay></audio>
      <div class="call-stage">
        <figure id="call-screen-tile" class="call-tile call-tile-screen" hidden>
          <video id="call-screen-video" autoplay muted playsinline></video>
          <figcaption id="call-screen-label" class="call-tile-name"></figcaption>
          <div class="call-screen-tools" role="toolbar" data-i18n-aria-label="calls.screenToolsAria" aria-label="${t("calls.screenToolsAria")}">
            <button id="call-screen-zoom-reset" type="button" class="call-head-btn" data-i18n-aria-label="calls.screenZoomReset" data-i18n-title="calls.screenZoomReset" aria-label="${t("calls.screenZoomReset")}" title="${t("calls.screenZoomReset")}" hidden></button>
            <button id="call-screen-pip" type="button" class="call-head-btn" data-i18n-aria-label="calls.screenPip" data-i18n-title="calls.screenPip" aria-label="${t("calls.screenPip")}" title="${t("calls.screenPip")}">${icon("pip")}</button>
            <button id="call-screen-fullscreen" type="button" class="call-head-btn" data-i18n-aria-label="calls.screenFullscreen" data-i18n-title="calls.screenFullscreen" aria-label="${t("calls.screenFullscreen")}" title="${t("calls.screenFullscreen")}">${icon("fullscreen")}</button>
          </div>
          <div id="call-screen-own" class="call-screen-own" hidden>
            <span data-i18n="calls.screenOwnHint">${t("calls.screenOwnHint")}</span>
            <button id="call-screen-own-stop" type="button" data-i18n="calls.screenStop">${t("calls.screenStop")}</button>
          </div>
        </figure>
        <div id="call-group-participants" class="call-group-participants" hidden></div>
        <div id="call-videos" class="call-videos" hidden>
          <figure class="call-tile call-tile-main">
            <div id="call-koala" class="call-koala" hidden><span class="koala" data-koala="calling" aria-hidden="true"></span></div>
            <span id="call-koala-sign" class="koala-sign" data-i18n="transcripts.koalaSign" hidden>${t("transcripts.koalaSign")}</span>
            <video id="call-remote-video" autoplay muted playsinline></video>
            <figcaption id="call-remote-name" class="call-tile-name"></figcaption>
          </figure>
        </div>
        <figure id="call-self-tile" class="call-tile call-self-view" hidden>
          <video id="call-local-video" autoplay muted playsinline></video>
          <figcaption class="call-tile-name" data-i18n="calls.you">${t("calls.you")}</figcaption>
        </figure>
      </div>
      <div id="call-voice-rail" class="call-voice-rail" role="group" data-i18n-aria-label="calls.voiceAvatars" aria-label="${t("calls.voiceAvatars")}" hidden></div>
      <div id="call-live-chips" class="call-live-chips" role="group" data-i18n-aria-label="chips.groupAria" aria-label="${t("chips.groupAria")}" hidden></div>
      <div id="call-transcript-live" class="call-transcript-live" hidden>
        <details open>
          <summary>${icon("chevronDown")}<span data-i18n="transcripts.liveTitle">${t("transcripts.liveTitle")}</span></summary>
          <p id="call-transcript-live-status" class="setting-hint" role="status"></p>
          <div class="call-transcript-scroll" id="call-transcript-scroll" tabindex="0" role="region" aria-label="${t("transcripts.liveTitle")}" data-i18n-aria-label="transcripts.liveTitle">
            <ol id="call-transcript-lines"></ol>
          </div>
          <button id="call-transcript-jump" type="button" class="link-button" data-i18n="transcripts.jumpLive" hidden>${t("transcripts.jumpLive")}</button>
        </details>
        <button id="call-transcript-live-hide" type="button" class="call-head-btn" data-i18n-aria-label="transcripts.liveHide" data-i18n-title="transcripts.liveHide" aria-label="${t("transcripts.liveHide")}" title="${t("transcripts.liveHide")}">${icon("close")}</button>
      </div>
      <div class="call-controls" role="toolbar" data-i18n-aria-label="calls.controlsAria" aria-label="${t("calls.controlsAria")}">
        <button id="call-toggle-mic" type="button" class="call-round" hidden>${icon("mic")}${icon("micOff")}<span class="sr-only">${t("calls.micMute")}</span></button>
        <button id="call-toggle-cam" type="button" class="call-round" hidden>${icon("video")}${icon("videoOff")}<span class="sr-only">${t("calls.camOff")}</span></button>
        <button id="call-toggle-screen" type="button" class="call-round" hidden>${icon("screen")}<span class="sr-only">${t("calls.screenShare")}</span></button>
        <details id="call-device-menu" class="call-device-menu" hidden>
          <summary class="call-round" data-i18n-aria-label="calls.devicesAria" data-i18n-title="calls.devicesAria" aria-label="${t("calls.devicesAria")}" title="${t("calls.devicesAria")}">${icon("more")}</summary>
          <div class="call-device-popover">
            <label id="call-audio-input-row" hidden><span data-i18n="calls.micSelectAria">${t("calls.micSelectAria")}</span><select id="call-audio-input"></select></label>
            <label><span data-i18n="calls.screenQuality">${t("calls.screenQuality")}</span><select id="call-screen-mode">
              <option value="detail" data-i18n="calls.screenQualityDetail">${t("calls.screenQualityDetail")}</option>
              <option value="motion" data-i18n="calls.screenQualityMotion">${t("calls.screenQualityMotion")}</option>
            </select></label>
            <label class="setting-checkbox"><input id="call-screen-audio" type="checkbox"> <span data-i18n="calls.screenAudio">${t("calls.screenAudio")}</span></label>
          </div>
        </details>
        <details id="call-transcript-menu" class="call-device-menu call-transcript-menu" hidden>
          <summary class="call-round" data-i18n-aria-label="transcripts.menu" data-i18n-title="transcripts.menu" aria-label="${t("transcripts.menu")}" title="${t("transcripts.menu")}">${icon("note")}</summary>
          <div class="call-device-popover call-transcript-popover">
            <strong data-i18n="transcripts.menu">${t("transcripts.menu")}</strong>
            <p id="call-transcript-state" class="setting-hint" aria-live="polite"></p>
            <label id="call-transcript-language-row"><span data-i18n="transcripts.language">${t("transcripts.language")}</span><select id="call-transcript-language">
              <option value="de" data-i18n="transcripts.languageDe">${t("transcripts.languageDe")}</option>
              <option value="en" data-i18n="transcripts.languageEn">${t("transcripts.languageEn")}</option>
              <option value="auto" data-i18n="transcripts.languageAuto">${t("transcripts.languageAuto")}</option>
            </select></label>
            <div class="call-transcript-actions">
              <button id="call-transcript-toggle" type="button"></button>
              <button id="call-transcript-pause" type="button" hidden></button>
              <button id="call-transcript-mark" type="button" data-i18n="transcripts.mark" data-i18n-title="transcripts.markHint" title="${t("transcripts.markHint")}" hidden>${t("transcripts.mark")}</button>
              <button id="call-transcript-live-toggle" type="button" hidden></button>
            </div>
            <p id="call-transcript-hint" class="setting-hint"></p>
          </div>
        </details>
        <button id="call-record-toggle" type="button" class="call-round call-record-btn" aria-pressed="false" data-i18n-aria-label="recordings.start" data-i18n-title="recordings.start" aria-label="${t("recordings.start")}" title="${t("recordings.start")}" hidden><span class="call-record-dot" aria-hidden="true"></span></button>
        <button id="call-reject" type="button" class="call-round call-round-wide call-danger" data-i18n-title="calls.reject" title="${t("calls.reject")}" hidden>${icon("phone")}<span data-i18n="calls.reject">${t("calls.reject")}</span></button>
        <button id="call-accept" type="button" class="call-round call-round-wide call-accept" data-i18n-title="calls.accept" title="${t("calls.accept")}" hidden>${icon("phone")}<span data-i18n="calls.accept">${t("calls.accept")}</span></button>
        <button id="call-hangup" type="button" class="call-round call-danger" data-i18n-aria-label="calls.hangup" data-i18n-title="calls.hangup" aria-label="${t("calls.hangup")}" title="${t("calls.hangup")}" hidden>${icon("phone")}<span class="sr-only" data-i18n="calls.hangup">${t("calls.hangup")}</span></button>
      </div>
    </section>
    <div id="call-transcript-result" class="pinned-bar" hidden>
      <span id="call-transcript-result-status" role="status"></span>
      <button id="call-transcript-result-open" type="button" data-i18n="transcripts.openDocument">${t("transcripts.openDocument")}</button>
      <button id="call-transcript-result-close" type="button" data-i18n="common.close">${t("common.close")}</button>
    </div>
    <div id="call-record-result" class="pinned-bar" hidden>
      <span id="call-record-result-status" role="status"></span>
      <button id="call-record-result-open" type="button" data-i18n="recordings.openFolder">${t("recordings.openFolder")}</button>
      <button id="call-record-result-close" type="button" data-i18n="common.close">${t("common.close")}</button>
    </div>
    <div id="multiselect-bar" class="pinned-bar" hidden>
      <strong id="multiselect-count"></strong>
      <button id="multiselect-copy" type="button" data-i18n="common.copy">${t("common.copy")}</button>
      <button id="multiselect-forward" type="button" data-i18n="chat.forward">${t("chat.forward")}</button>
      <button id="multiselect-delete" type="button" class="danger" data-i18n="common.remove">${t("common.remove")}</button>
      <button id="multiselect-cancel" type="button" data-i18n="common.cancel">${t("common.cancel")}</button>
    </div>
    <div id="pinned-bar" class="pinned-bar" hidden>
      <strong id="pinned-label" data-i18n="chat.pinnedPrefix">${t("chat.pinnedPrefix")}</strong>
      <span id="pinned-text"></span>
      <button id="pinned-jump" type="button" data-i18n="chat.showPinned">${t("chat.showPinned")}</button>
      <button id="pinned-unpin" type="button" data-i18n="chat.unpin" hidden>${t("chat.unpin")}</button>
    </div>
    <div id="unencrypted-room-warning" class="security-banner danger security-banner-compact" role="alert" hidden>
      <div class="security-banner-copy">
        <strong id="unencrypted-room-title">${t("chat.plaintextWarningTitle")}</strong>
        <p id="unencrypted-room-text" title="${t("chat.plaintextWarningText")}">${t("chat.plaintextWarningText")}</p>
      </div>
      <div class="security-banner-actions">
        <button id="unlock-plaintext" type="button" data-i18n="chat.unlockPlaintext">${t("chat.unlockPlaintext")}</button>
        <button id="lock-plaintext" type="button" data-i18n="chat.lockPlaintext" hidden>${t("chat.lockPlaintext")}</button>
      </div>
    </div>
    <div id="missing-room-keys" class="history-bar" hidden>
      <button id="open-room-recovery" type="button" data-i18n="chat.missingRoomKeys">${t("chat.missingRoomKeys")}</button>
    </div>
    <div id="topic-digest" class="topic-digest" role="region" data-i18n-aria-label="smart.digestAria" aria-label="${t("smart.digestAria")}" hidden></div>
    <div id="history-bar" class="history-bar" hidden><button id="load-older" data-i18n="chat.loadOlder" hidden>${t("chat.loadOlder")}</button></div>
    <div id="timeline" role="region" data-i18n-aria-label="chat.messagesRegion" aria-label="${t("chat.messagesRegion")}" tabindex="0" hidden></div>
    <section id="ai-workspace" class="ai-workspace" data-i18n-aria-label="ai.workspaceAria" aria-label="${t("ai.workspaceAria")}" hidden>
      <header class="ai-head">
        <strong data-i18n="ai.assistant">${t("ai.assistant")}</strong>
        <select id="ai-profile-select" data-i18n-aria-label="ai.selectProfile" aria-label="${t("ai.selectProfile")}"></select>
        <button id="ai-manage-endpoints" type="button" data-i18n="ai.endpoints">${t("ai.endpoints")}</button>
        <span class="ai-head-spacer"></span>
        <button id="ai-export-md" type="button" data-i18n="ai.exportMd">${t("ai.exportMd")}</button>
        <button id="ai-delete-thread" type="button" class="danger" data-i18n="ai.deleteChat">${t("ai.deleteChat")}</button>
      </header>
      <div id="ai-messages" class="ai-messages"></div>
      <form id="ai-form" class="ai-composer">
        <label class="sr-only" for="ai-draft" data-i18n="ai.draftLabel">${t("ai.draftLabel")}</label>
        <textarea id="ai-draft" data-i18n-placeholder="ai.draftPlaceholder" placeholder="${t("ai.draftPlaceholder")}" rows="2" maxlength="100000"></textarea>
        <div class="actions">
          <span class="setting-hint" data-i18n="ai.directHint">${t("ai.directHint")}</span>
          <button id="ai-stop" type="button" class="danger" data-i18n="ai.stop" hidden>${t("ai.stop")}</button>
          <button id="ai-send" class="primary" data-i18n="ai.send">${t("ai.send")}</button>
        </div>
      </form>
    </section>
    <button id="jump-bottom" class="jump-bottom" type="button" data-icon="arrow-down" data-i18n="chat.jumpBottom" data-i18n-aria-label="chat.jumpBottomAria" aria-label="${t("chat.jumpBottomAria")}" hidden>${t("chat.jumpBottom")}</button>
    <div id="composer-dock" class="composer-dock">
    <div id="pending-send" class="pending-send" role="status" hidden></div>
    <div id="typing-indicator" class="typing-indicator" hidden></div>
    <form id="composer" hidden>
      <!-- All suggestions, previews, menus, queues and toolbars sit ABOVE the textbox (mobile-keyboard style). -->
      <div id="composer-relation" class="composer-relation" hidden>
        <div><strong id="composer-relation-title"></strong><span id="composer-relation-text"></span></div>
        <button type="button" id="cancel-relation" class="icon-button" data-i18n-aria-label="composer.removeReplyRef" aria-label="${t("composer.removeReplyRef")}">${icon("close")}</button>
      </div>
      <div id="slash-menu" class="slash-menu" role="listbox" data-i18n-aria-label="composer.slashMenuAria" aria-label="${t("composer.slashMenuAria")}" hidden></div>
      <div id="mention-menu" class="slash-menu" role="listbox" data-i18n-aria-label="composer.mentionMenuAria" aria-label="${t("composer.mentionMenuAria")}" hidden></div>
      <div id="outbox-bar" class="pinned-bar" hidden></div>
      <div id="preview" class="message-body" hidden></div>
      <label id="file-caption-label" hidden><span data-i18n="composer.captionLabel">${t("composer.captionLabel")}</span>
        <input id="file-caption" type="text" maxlength="640">
      </label>
      <ul id="attachment-queue" data-i18n-aria-label="composer.fileQueueAria" aria-label="${t("composer.fileQueueAria")}" hidden></ul>
      <p id="attachment-queue-status" role="status"></p>
      <div id="voice-recorder-bar" class="voice-bar" data-state="recording" role="group" data-i18n-aria-label="voice.barAria" aria-label="${t("voice.barAria")}" hidden>
        <button type="button" id="voice-cancel" class="icon-button voice-discard" data-i18n-aria-label="voice.discard" data-i18n-title="voice.discard" aria-label="${t("voice.discard")}" title="${t("voice.discard")}" data-icon="trash"></button>
        <div class="voice-live">
          <span class="voice-rec-dot" aria-hidden="true"></span>
          <span id="voice-timer" class="voice-timer" role="timer" aria-live="off">0:00</span>
          <div id="voice-live-wave" class="voice-wave live" aria-hidden="true"></div>
        </div>
        <div id="voice-review" class="voice-review" hidden></div>
        <audio id="voice-preview" hidden></audio>
        <button type="button" id="voice-pause" class="icon-button" data-i18n-aria-label="voice.pause" aria-label="${t("voice.pause")}" title="${t("voice.pause")}"></button>
        <button type="button" id="voice-stop" class="icon-button" data-i18n-aria-label="voice.preview" data-i18n-title="voice.preview" aria-label="${t("voice.preview")}" title="${t("voice.preview")}"></button>
        <button type="button" id="voice-send" class="icon-button primary voice-send" data-i18n-aria-label="voice.send" data-i18n-title="voice.send" aria-label="${t("voice.send")}" title="${t("voice.send")}">${icon("send")}</button>
      </div>
      <input id="schedule-at" type="datetime-local" data-i18n-aria-label="composer.scheduleInputLabel" aria-label="${t("composer.scheduleInputLabel")}" hidden>
      <div class="actions">
        <button id="composer-timer-state" type="button" class="composer-state" data-i18n-aria-label="composer.ephemeralLabel" aria-label="${t("composer.ephemeralLabel")}" hidden></button>
        <button type="button" id="send-attachments" data-i18n="composer.sendPendingFiles" hidden>${t("composer.sendPendingFiles")}</button>
        <button type="button" id="send-split" data-i18n="composer.splitSend" hidden>${t("composer.splitSend")}</button>
        <button type="button" id="send-file" class="primary" data-i18n="composer.sendAsFile" hidden>${t("composer.sendAsFile")}</button>
        <button type="button" id="retry" data-i18n="common.retry" hidden>${t("common.retry")}</button>
        <span id="draft-length" class="draft-length" hidden></span>
      </div>
      <div id="composer-extra" class="composer-extra">
      <div id="format-bar" class="format-bar" role="toolbar" data-i18n-aria-label="composer.format.toolbar" aria-label="${t("composer.format.toolbar")}">
        <button type="button" class="format-button" data-format="bold" tabindex="0" aria-keyshortcuts="Control+b" data-i18n-aria-label="composer.format.bold" data-i18n-title="composer.format.bold" aria-label="${t("composer.format.bold")}" title="${t("composer.format.bold")}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zm0 7h7a3.5 3.5 0 0 1 0 7H7z"/></svg></button>
        <button type="button" class="format-button" data-format="italic" tabindex="-1" aria-keyshortcuts="Control+i" data-i18n-aria-label="composer.format.italic" data-i18n-title="composer.format.italic" aria-label="${t("composer.format.italic")}" title="${t("composer.format.italic")}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 5h8M6 19h8M14 5l-4 14"/></svg></button>
        <button type="button" class="format-button" data-format="strike" tabindex="-1" data-i18n-aria-label="composer.format.strike" data-i18n-title="composer.format.strike" aria-label="${t("composer.format.strike")}" title="${t("composer.format.strike")}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16M16 7.5A4 3.5 0 0 0 12 5c-2.5 0-4 1.3-4 3 0 1 .5 1.8 1.5 2.4M8 16.5c.6 1.5 2.1 2.5 4 2.5 2.5 0 4-1.3 4-3 0-.6-.2-1.2-.5-1.6"/></svg></button>
        <button type="button" class="format-button" data-format="spoiler" tabindex="-1" data-i18n-aria-label="composer.format.spoiler" data-i18n-title="composer.format.spoiler" aria-label="${t("composer.format.spoiler")}" title="${t("composer.format.spoiler")}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 6.2A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a17 17 0 0 1-2.6 3.2M6.1 7.7A17 17 0 0 0 3 12s4 6 9 6a8.7 8.7 0 0 0 3.6-.8"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg></button>
        <span class="format-sep" aria-hidden="true"></span>
        <button type="button" class="format-button" data-format="code" tabindex="-1" aria-keyshortcuts="Control+e" data-i18n-aria-label="composer.format.code" data-i18n-title="composer.format.code" aria-label="${t("composer.format.code")}" title="${t("composer.format.code")}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 8-4 4 4 4m8-8 4 4-4 4"/></svg></button>
        <button type="button" class="format-button" data-format="codeblock" tabindex="-1" data-i18n-aria-label="composer.format.codeblock" data-i18n-title="composer.format.codeblock" aria-label="${t("composer.format.codeblock")}" title="${t("composer.format.codeblock")}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m9 10-2 2 2 2m6-4 2 2-2 2"/></svg></button>
        <button type="button" class="format-button" data-format="list" tabindex="-1" data-i18n-aria-label="composer.format.list" data-i18n-title="composer.format.list" aria-label="${t("composer.format.list")}" title="${t("composer.format.list")}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r=".8" fill="currentColor"/><circle cx="4.5" cy="12" r=".8" fill="currentColor"/><circle cx="4.5" cy="18" r=".8" fill="currentColor"/></svg></button>
        <button type="button" class="format-button" data-format="quote" tabindex="-1" data-i18n-aria-label="composer.format.quote" data-i18n-title="composer.format.quote" aria-label="${t("composer.format.quote")}" title="${t("composer.format.quote")}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 6v12M9 8h10M9 12h10M9 16h6"/></svg></button>
        <button type="button" class="format-button" data-format="link" tabindex="-1" data-i18n-aria-label="composer.format.link" data-i18n-title="composer.format.link" aria-label="${t("composer.format.link")}" title="${t("composer.format.link")}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg></button>
      </div>
          <button type="button" id="dictate-draft" class="icon-button dictate-trigger" data-i18n-aria-label="optionA.dictateDraft" data-i18n-title="optionA.dictateDraft" aria-label="${t("optionA.dictateDraft")}" title="${t("optionA.dictateDraft")}" hidden>${icon("dictate")}</button>
          <button type="button" id="record-voice" class="icon-button" data-i18n-aria-label="composer.recordVoice" data-i18n-title="composer.recordVoice" aria-label="${t("composer.recordVoice")}" title="${t("composer.recordVoice")}">${icon("mic")}</button>
        <details id="composer-options" class="composer-options">
          <summary class="icon-button" data-i18n-aria-label="composer.moreOptions" data-i18n-title="composer.moreOptions" aria-label="${t("composer.moreOptions")}" title="${t("composer.moreOptions")}">${icon("more")}</summary>
          <div class="room-action-list">
            <button type="button" id="open-poll" class="menu-row" data-icon="poll" data-i18n-aria-label="composer.createPoll" data-i18n-title="composer.createPoll" aria-label="${t("composer.createPoll")}" title="${t("composer.createPoll")}" data-i18n="composer.createPoll">${t("composer.createPoll")}</button>
            <button type="button" id="open-koala-party" class="menu-row" data-icon="video" data-i18n-aria-label="composer.openKoalaParty" data-i18n-title="composer.openKoalaParty" aria-label="${t("composer.openKoalaParty")}" title="${t("composer.openKoalaParty")}" hidden data-i18n="composer.openKoalaParty">${t("composer.openKoalaParty")}</button>
            <button type="button" id="open-checklist" class="menu-row" data-icon="checklist" data-i18n-aria-label="composer.createChecklist" data-i18n-title="composer.createChecklistTitle" aria-label="${t("composer.createChecklist")}" title="${t("composer.createChecklistTitle")}" data-i18n="composer.createChecklist">${t("composer.createChecklist")}</button>
            <button type="button" id="ai-polish-draft" class="menu-row" data-icon="sparkle" data-i18n-aria-label="composer.aiPolishDraft" data-i18n-title="composer.aiPolishDraft" aria-label="${t("composer.aiPolishDraft")}" title="${t("composer.aiPolishDraft")}" hidden data-i18n="composer.aiPolishDraft">${t("composer.aiPolishDraft")}</button>
            <button type="button" id="toggle-schedule" class="menu-row" data-icon="clock" data-i18n-aria-label="composer.scheduleAria" data-i18n-title="composer.scheduleTitle" aria-label="${t("composer.scheduleAria")}" title="${t("composer.scheduleTitle")}" data-i18n="composer.scheduleTitle">${t("composer.scheduleTitle")}</button>
            <button type="button" id="toggle-ephemeral" class="menu-row" data-icon="timer" aria-expanded="false" aria-controls="ttl-chips"><span data-i18n="composer.ephemeralLabel">${t("composer.ephemeralLabel")}</span><span id="ephemeral-current" class="menu-row-value"></span></button>
            <div id="ttl-chips" class="ttl-chips" role="group" data-i18n-aria-label="composer.ephemeralLabel" aria-label="${t("composer.ephemeralLabel")}" hidden>
              <button type="button" class="ttl-chip" data-ttl="0" data-i18n="composer.ephemeralOff">${t("composer.ephemeralOff")}</button>
              <button type="button" class="ttl-chip" data-ttl="60000" data-i18n="composer.ephemeral1m">${t("composer.ephemeral1m")}</button>
              <button type="button" class="ttl-chip" data-ttl="3600000" data-i18n="composer.ephemeral1h">${t("composer.ephemeral1h")}</button>
              <button type="button" class="ttl-chip" data-ttl="86400000" data-i18n="composer.ephemeral24h">${t("composer.ephemeral24h")}</button>
            </div>
            <label class="composer-option" hidden><span data-i18n="composer.ephemeralLabel">${t("composer.ephemeralLabel")}</span><select id="ephemeral-ttl" class="ephemeral-select" data-i18n-aria-label="composer.ephemeralLabel" data-i18n-title="composer.ephemeralLabel" aria-label="${t("composer.ephemeralLabel")}" title="${t("composer.ephemeralLabel")}">
              <option value="0" data-i18n="composer.ephemeralNone">${t("composer.ephemeralNone")}</option>
              <option value="60000" data-i18n="composer.ephemeral1m">${t("composer.ephemeral1m")}</option>
              <option value="3600000" data-i18n="composer.ephemeral1h">${t("composer.ephemeral1h")}</option>
              <option value="86400000" data-i18n="composer.ephemeral24h">${t("composer.ephemeral24h")}</option>
            </select></label>
            <hr class="menu-sep">
            <label class="menu-row menu-check"><input type="checkbox" id="markdown"><span class="menu-check-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></span><span data-i18n="composer.markdown">${t("composer.markdown")}</span></label>
            <button type="button" id="preview-button" class="menu-row" data-icon="eye" aria-expanded="false" data-i18n="composer.preview">${t("composer.preview")}</button>
            <div id="composer-ext-actions" hidden></div>
          </div>
        </details>
      </div>
      <div id="followup-radar-bar" class="followup-radar-bar" role="region" data-i18n-aria-label="auditUi.radarQuestion" aria-label="${t("auditUi.radarQuestion")}" hidden></div>
      <div id="smart-strip" class="smart-strip" hidden></div>
      <div id="bot-command-chips" class="bot-command-chips" hidden></div>
      <div id="dictation-dock" class="dictation-dock" role="status" aria-live="polite" hidden></div>
      <input id="attachment-picker" type="file" multiple hidden data-i18n-aria-label="composer.pickAttachments" aria-label="${t("composer.pickAttachments")}">
      <label class="sr-only" for="draft" data-i18n="composer.messageLabel">${t("composer.messageLabel")}</label>
      <div class="composer-row">
        <button type="button" id="add-attachments" class="icon-button" data-i18n-aria-label="composer.pickAttachments" data-i18n-title="composer.pickAttachments" aria-label="${t("composer.pickAttachments")}" title="${t("composer.pickAttachments")}">${icon("paperclip")}</button>
        <textarea id="draft" data-i18n-placeholder="composer.placeholder" placeholder="${t("composer.placeholder")}" rows="1" maxlength="1000000"></textarea>
        <button type="button" id="insert-emoji" class="icon-button" data-i18n-aria-label="composer.insertEmoji" data-i18n-title="composer.insertEmoji" aria-label="${t("composer.insertEmoji")}" title="${t("composer.insertEmoji")}">${icon("smile")}</button>
        <button type="button" id="composer-ai-toggle" class="icon-button" aria-expanded="false" aria-controls="smart-strip" data-i18n-aria-label="smart.aiStripToggle" data-i18n-title="smart.aiStripToggle" aria-label="${t("smart.aiStripToggle")}" title="${t("smart.aiStripToggle")}">${icon("ai")}</button>
        <button type="button" id="composer-expand" class="icon-button" aria-expanded="false" aria-controls="composer-extra" data-i18n-aria-label="composer.expand" data-i18n-title="composer.expand" aria-label="${t("composer.expand")}" title="${t("composer.expand")}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 18 5-12 5 12M4.8 14h6.4"/><path d="M21 12.5v5.5m0-2.7c0-1.6-1.2-2.8-2.8-2.8s-2.7 1.2-2.7 2.8 1.1 2.7 2.7 2.7 2.8-1.1 2.8-2.7Z"/></svg></button>
        <button type="button" id="bot-stop" class="bot-stop" data-i18n="bots.stop" data-i18n-title="bots.stopHint" title="${t("bots.stopHint")}" hidden>${t("bots.stop")}</button>
        <button id="send" class="send-outline" aria-keyshortcuts="Control+Enter Meta+Enter"><span id="send-label">${t("composer.send")}</span> ${icon("send")}</button>
      </div>
    </form>
    <div id="send-status" role="status"></div>
    </div>
    <aside id="member-panel" class="side-panel" data-i18n-aria-label="panels.membersAria" aria-label="${t("panels.membersAria")}" hidden>
      <header class="dialog-head"><h3 data-i18n="panels.membersTitle">${t("panels.membersTitle")}</h3><button id="close-members" type="button" class="icon-button" data-i18n-aria-label="panels.closeMembers" aria-label="${t("panels.closeMembers")}">${icon("close")}</button></header>
      <p id="member-topic" class="setting-hint" hidden></p>
      <form id="room-edit-form" class="dialog-form" hidden>
        <label><span data-i18n="panels.roomName">${t("panels.roomName")}</span><input id="edit-room-name" maxlength="128" required></label>
        <label><span data-i18n="panels.roomTopic">${t("panels.roomTopic")}</span><input id="edit-room-topic" maxlength="500"></label>
        <label><span data-i18n="panels.joinRule">${t("panels.joinRule")}</span><select id="edit-join-rule"><option value="invite" data-i18n="panels.joinInvite">${t("panels.joinInvite")}</option><option value="public" data-i18n="panels.joinPublic">${t("panels.joinPublic")}</option></select></label>
        <label><span data-i18n="panels.historyVisibility">${t("panels.historyVisibility")}</span><select id="edit-history-vis"><option value="shared" data-i18n="panels.visShared">${t("panels.visShared")}</option><option value="joined" data-i18n="panels.visJoined">${t("panels.visJoined")}</option><option value="invited" data-i18n="panels.visInvited">${t("panels.visInvited")}</option></select></label>
        <button class="primary" data-i18n="panels.saveRoom">${t("panels.saveRoom")}</button>
      </form>
      <div id="direct-contact-tools" hidden>
        <button id="open-person" type="button" data-i18n="person.openProfile">${t("person.openProfile")}</button>
        <button id="toggle-ignore-user" type="button"></button>
        <h4 class="list-label" data-i18n="panels.mutualRooms">${t("panels.mutualRooms")}</h4>
        <ul id="mutual-rooms-list" class="member-list"></ul>
      </div>
      <ul id="member-list" class="member-list"></ul>
      <div id="banned-section" hidden>
        <h4 class="list-label" data-i18n="panels.bannedHeading">${t("panels.bannedHeading")}</h4>
        <ul id="banned-list" class="member-list"></ul>
      </div>
    </aside>
    <aside id="scratchpad-panel" class="side-panel" data-i18n-aria-label="panels.scratchpadAria" aria-label="${t("panels.scratchpadAria")}" hidden>
      <header class="dialog-head"><h3 data-i18n="panels.scratchpadHeading">${t("panels.scratchpadHeading")}</h3><button id="close-scratchpad" type="button" class="icon-button" data-i18n-aria-label="panels.closeScratchpad" aria-label="${t("panels.closeScratchpad")}">${icon("close")}</button></header>
      <p id="scratchpad-meta" class="setting-hint">${t("panels.scratchpadDefaultMeta")}</p>
      <form id="scratchpad-form" class="dialog-form">
        <label><span data-i18n="panels.scratchpadTitleLabel">${t("panels.scratchpadTitleLabel")}</span><input id="scratchpad-title" maxlength="120" value="${t("common.notesDefaultTitle")}"></label>
        <textarea id="scratchpad-body" class="scratchpad-textarea" data-i18n-placeholder="panels.scratchpadBodyPlaceholder" placeholder="${t("panels.scratchpadBodyPlaceholder")}" maxlength="28000"></textarea>
        <button class="primary" data-i18n="panels.scratchpadSave">${t("panels.scratchpadSave")}</button>
      </form>
    </aside>
    <aside id="media-panel" class="side-panel" data-i18n-aria-label="panels.mediaAria" aria-label="${t("panels.mediaAria")}" hidden>
      <header class="dialog-head"><h3 data-i18n="panels.mediaHeading">${t("panels.mediaHeading")}</h3><button id="close-media" type="button" class="icon-button" data-i18n-aria-label="panels.closeMedia" aria-label="${t("panels.closeMedia")}">${icon("close")}</button></header>
      <div id="media-tabs" class="segmented" data-i18n-aria-label="panels.mediaTabsAria" aria-label="${t("panels.mediaTabsAria")}">
        <button type="button" data-media-tab="images" data-i18n="panels.mediaImages" aria-pressed="true">${t("panels.mediaImages")}</button>
        <button type="button" data-media-tab="files" data-i18n="panels.mediaFiles" aria-pressed="false">${t("panels.mediaFiles")}</button>
        <button type="button" data-media-tab="audio" data-i18n="panels.mediaAudio" aria-pressed="false">${t("panels.mediaAudio")}</button>
        <button type="button" data-media-tab="links" data-i18n="panels.mediaLinks" aria-pressed="false">${t("panels.mediaLinks")}</button>
      </div>
      <div id="media-list" class="member-list"></div>
    </aside>
    <aside id="threads-panel" class="side-panel" data-i18n-aria-label="panels.threadsTitle" aria-label="${t("panels.threadsTitle")}" hidden>
      <header class="dialog-head"><h3 data-i18n="panels.threadsTitle">${t("panels.threadsTitle")}</h3><button id="close-threads" type="button" class="icon-button" data-i18n-aria-label="common.close" aria-label="${t("common.close")}">${icon("close")}</button></header>
      <ul id="threads-list" class="threads-list"></ul>
    </aside>
    <section id="thread-panel" class="thread-view" data-i18n-aria-label="panels.threadAria" aria-label="${t("panels.threadAria")}" hidden>
      <header class="chat-head thread-head">
        <button id="close-thread" type="button" class="icon-button" data-i18n-aria-label="panels.closeThread" data-i18n-title="panels.closeThread" aria-label="${t("panels.closeThread")}" title="${t("panels.closeThread")}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5m6-6-6 6 6 6"/></svg></button>
        <div class="chat-heading"><h2 id="thread-title"></h2><div class="chat-subtitle"><span id="thread-info"></span></div></div>
      </header>
      <div class="history-bar"><button id="thread-load-older" type="button" data-i18n="panels.threadLoadOlder">${t("panels.threadLoadOlder")}</button></div>
      <div id="thread-messages" class="thread-messages" role="region" data-i18n-aria-label="chat.messagesRegion" aria-label="${t("chat.messagesRegion")}" tabindex="0"></div>
      <div id="thread-relation" class="composer-relation" hidden>
        <span id="thread-relation-text"></span>
        <button id="thread-relation-cancel" type="button" class="icon-button" data-i18n-aria-label="common.cancel" aria-label="${t("common.cancel")}">${icon("close")}</button>
      </div>
      <form id="thread-form" class="thread-composer">
        <label class="sr-only" for="thread-draft" data-i18n="panels.threadReplyLabel">${t("panels.threadReplyLabel")}</label>
        <textarea id="thread-draft" data-i18n-placeholder="panels.threadPlaceholder" placeholder="${t("panels.threadPlaceholder")}" rows="1" maxlength="16000" required></textarea>
        <button type="submit" class="send-outline"><span data-i18n="composer.send">${t("composer.send")}</span> ${icon("send")}</button>
      </form>
    </section>
    <aside id="ai-panel" class="side-panel ai-panel" data-i18n-aria-label="assistant.panelAria" aria-label="${t("assistant.panelAria")}" hidden>
      <header class="dialog-head ai-panel-head"><span id="ai-panel-koala" class="koala" data-koala="idle" aria-hidden="true"></span><h3 data-i18n="assistant.panelTitle">${t("assistant.panelTitle")}</h3><button id="close-ai-panel" type="button" class="icon-button" data-i18n-aria-label="assistant.closePanel" aria-label="${t("assistant.closePanel")}">${icon("close")}</button></header>
      <div class="ai-panel-settings">
        <label><span data-i18n="assistant.profileLabel">${t("assistant.profileLabel")}</span><select id="ai-panel-profile"></select></label>
        <label><span data-i18n="smart.fastModelLabel">${t("smart.fastModelLabel")}</span><select id="ai-panel-fast-profile"></select></label>
        <div class="ai-panel-fast-actions">
          <button id="ai-panel-probe-fast" type="button" data-i18n="smart.fastModelProbe">${t("smart.fastModelProbe")}</button>
          <button id="ai-panel-unload-fast" type="button" data-i18n="smart.fastModelUnload" hidden>${t("smart.fastModelUnload")}</button>
          <span id="ai-panel-probe-status" class="setting-hint"></span>
        </div>
        <label class="setting-checkbox ai-panel-span-2"><input id="ai-panel-ghost-toggle" type="checkbox"> <span data-i18n="smart.ghostToggle">${t("smart.ghostToggle")}</span></label>
        <label class="ai-panel-span-2"><span data-i18n="assistant.scopeLabel">${t("assistant.scopeLabel")}</span><select id="ai-panel-scope">
          <option value="related" data-i18n="assistant.scopeRelated">${t("assistant.scopeRelated")}</option>
          <option value="recent" data-i18n="assistant.scopeRecent">${t("assistant.scopeRecent")}</option>
          <option value="none" data-i18n="assistant.scopeNone">${t("assistant.scopeNone")}</option>
        </select></label>
      </div>
      <p id="ai-panel-privacy" class="setting-hint"></p>
      <div id="ai-panel-entries" class="ai-panel-entries"></div>
      <form id="ai-panel-form" class="thread-form">
        <label class="sr-only" for="ai-panel-input" data-i18n="assistant.inputLabel">${t("assistant.inputLabel")}</label>
        <input id="ai-panel-input" maxlength="4000" autocomplete="off" data-i18n-placeholder="assistant.inputPlaceholder" placeholder="${t("assistant.inputPlaceholder")}" required>
        <button id="ai-panel-ask" class="primary" data-i18n="assistant.ask">${t("assistant.ask")}</button>
        <button id="ai-panel-stop" type="button" class="danger" data-i18n="ai.stop" hidden>${t("ai.stop")}</button>
      </form>
      <details class="ai-panel-more">
        <summary data-i18n="assistant.moreOptions">${t("assistant.moreOptions")}</summary>
        <label class="setting-checkbox"><input id="ai-panel-label-shared" type="checkbox"> <span data-i18n="assistant.labelShared">${t("assistant.labelShared")}</span></label>
        <div id="ai-panel-semantic" class="dialog-form">
          <label class="setting-checkbox"><input id="ai-panel-semantic-toggle" type="checkbox"> <span data-i18n="assistant.semanticToggle">${t("assistant.semanticToggle")}</span></label>
          <p id="ai-panel-semantic-status" class="setting-hint"></p>
          <fieldset id="ai-panel-smart" class="ai-panel-smart">
            <legend data-i18n="smart.featuresTitle">${t("smart.featuresTitle")}</legend>
            <label class="setting-checkbox"><input type="checkbox" data-smart-feature="similar"> <span data-i18n="smart.featureSimilar">${t("smart.featureSimilar")}</span></label>
            <label class="setting-checkbox"><input type="checkbox" data-smart-feature="answered"> <span data-i18n="smart.featureAnswered">${t("smart.featureAnswered")}</span></label>
            <label class="setting-checkbox"><input type="checkbox" data-smart-feature="digest"> <span data-i18n="smart.featureDigest">${t("smart.featureDigest")}</span></label>
            <label class="setting-checkbox"><input type="checkbox" data-smart-feature="suggest"> <span data-i18n="smart.featureSuggest">${t("smart.featureSuggest")}</span></label>
            <p id="ai-panel-suggest-hint" class="setting-hint"></p>
          </fieldset>
          <fieldset id="ai-panel-topics" class="ai-panel-smart">
            <legend data-i18n="smart.topicsTitle">${t("smart.topicsTitle")}</legend>
            <p class="setting-hint" data-i18n="smart.topicsHint">${t("smart.topicsHint")}</p>
            <form id="ai-panel-topic-form" class="thread-form">
              <label class="sr-only" for="ai-panel-topic-input" data-i18n="smart.topicsInputLabel">${t("smart.topicsInputLabel")}</label>
              <input id="ai-panel-topic-input" maxlength="120" autocomplete="off" data-i18n-placeholder="smart.topicsPlaceholder" placeholder="${t("smart.topicsPlaceholder")}">
              <button data-i18n="smart.topicsAdd">${t("smart.topicsAdd")}</button>
            </form>
            <div id="ai-panel-topic-list" class="topic-chips"></div>
            <label><span data-i18n="smart.sensitivity">${t("smart.sensitivity")}</span><select id="ai-panel-topic-sensitivity">
              <option value="low" data-i18n="smart.sensitivityLow">${t("smart.sensitivityLow")}</option>
              <option value="medium" data-i18n="smart.sensitivityMedium">${t("smart.sensitivityMedium")}</option>
              <option value="high" data-i18n="smart.sensitivityHigh">${t("smart.sensitivityHigh")}</option>
            </select></label>
          </fieldset>
        </div>
        <div id="ai-panel-consents" class="dialog-form"></div>
      </details>
    </aside>
    <div id="emoji-picker" class="emoji-picker" role="dialog" data-i18n-aria-label="composer.emojiPickerAria" aria-label="${t("composer.emojiPickerAria")}" hidden></div>
    <div id="message-context-menu" class="context-menu" role="menu" hidden></div>
    <dialog id="dev-json-dialog" class="modal" data-i18n-aria-label="phase1.devSourceTitle" aria-label="${t("phase1.devSourceTitle")}">
      <div class="dialog-header">
        <h2 data-i18n="phase1.devSourceTitle">${t("phase1.devSourceTitle")}</h2>
        <button id="dev-json-close" type="button" data-i18n="common.close">${t("common.close")}</button>
      </div>
      <pre id="dev-json-pre" class="dev-json-pre"></pre>
    </dialog>
    <dialog id="drafts-dialog" class="modal" data-i18n-aria-label="optionA.draftsTitle" aria-label="${t("optionA.draftsTitle")}">
      <div class="dialog-header">
        <h2 data-i18n="optionA.draftsTitle">${t("optionA.draftsTitle")}</h2>
        <button id="drafts-close" type="button" data-i18n="common.close">${t("common.close")}</button>
      </div>
      <ul id="drafts-list" class="person-list"></ul>
      <p id="drafts-empty" class="setting-hint" data-i18n="optionA.draftsEmpty" hidden>${t("optionA.draftsEmpty")}</p>
    </dialog>
  </section>
  <dialog id="forward-dialog" aria-labelledby="forward-title">
    <header class="dialog-head"><h2 id="forward-title" data-i18n="chat.forwardTitle">${t("chat.forwardTitle")}</h2><form method="dialog"><button class="icon-button" data-i18n-aria-label="common.close" aria-label="${t("common.close")}">${icon("close")}</button></form></header>
    <p id="forward-preview" class="setting-hint"></p>
    <div id="forward-targets" class="forward-targets"></div>
  </dialog>
  <dialog id="poll-dialog" aria-labelledby="poll-dialog-title">
    <header class="dialog-head"><h2 id="poll-dialog-title" data-i18n="panels.pollDialogTitle">${t("panels.pollDialogTitle")}</h2><form method="dialog"><button class="icon-button" data-i18n-aria-label="common.close" aria-label="${t("common.close")}">${icon("close")}</button></form></header>
    <form id="poll-form" class="dialog-form">
      <label><span data-i18n="panels.pollQuestion">${t("panels.pollQuestion")}</span><input id="poll-question" maxlength="300" required></label>
      <label><span data-i18n="panels.pollOpt1">${t("panels.pollOpt1")}</span><input class="poll-opt-input" maxlength="140" required></label>
      <label><span data-i18n="panels.pollOpt2">${t("panels.pollOpt2")}</span><input class="poll-opt-input" maxlength="140" required></label>
      <label><span data-i18n="panels.pollOpt3">${t("panels.pollOpt3")}</span><input class="poll-opt-input" maxlength="140"></label>
      <label><span data-i18n="panels.pollOpt4">${t("panels.pollOpt4")}</span><input class="poll-opt-input" maxlength="140"></label>
      <button class="primary" data-i18n="panels.pollSend">${t("panels.pollSend")}</button>
    </form>
  </dialog>
  <dialog id="checklist-dialog" aria-labelledby="checklist-dialog-title">
    <header class="dialog-head"><h2 id="checklist-dialog-title" data-i18n="panels.checklistDialogTitle">${t("panels.checklistDialogTitle")}</h2><form method="dialog"><button class="icon-button" data-i18n-aria-label="common.close" aria-label="${t("common.close")}">${icon("close")}</button></form></header>
    <form id="checklist-form" class="dialog-form">
      <label><span data-i18n="panels.checklistTitle">${t("panels.checklistTitle")}</span><input id="checklist-title" maxlength="180" required data-i18n-placeholder="panels.checklistTitlePlaceholder" placeholder="${t("panels.checklistTitlePlaceholder")}"></label>
      <label><span data-i18n="panels.checklistItems">${t("panels.checklistItems")}</span><textarea id="checklist-items" class="checklist-items-input" required data-i18n-placeholder="panels.checklistItemsPlaceholder" placeholder="${t("panels.checklistItemsPlaceholder")}"></textarea></label>
      <button class="primary" data-i18n="panels.checklistSend">${t("panels.checklistSend")}</button>
    </form>
  </dialog>
  <dialog id="llm-settings-dialog" aria-labelledby="llm-settings-title">
    <header class="dialog-head"><h2 id="llm-settings-title" data-i18n="ai.settingsTitle">${t("ai.settingsTitle")}</h2><form method="dialog"><button class="icon-button" data-i18n-aria-label="common.close" aria-label="${t("common.close")}">${icon("close")}</button></form></header>
    <section id="llm-discover-box" class="settings-card">
      <div class="accent-picker-row">
        <strong data-i18n="ai.discoverTitle">${t("ai.discoverTitle")}</strong>
        <button id="llm-discover-refresh" type="button" data-i18n="ai.discoverRefresh">${t("ai.discoverRefresh")}</button>
        <button id="llm-discover-all" type="button" class="primary" data-i18n="ai.discoverSetupAll" hidden>${t("ai.discoverSetupAll")}</button>
      </div>
      <p id="llm-discover-status" class="setting-hint" role="status"></p>
      <ul id="llm-discover-list" class="snippet-list"></ul>
    </section>
    <ul id="llm-profile-list" class="snippet-list"></ul>
    <details id="llm-manual-details" class="ai-panel-more" open>
      <summary data-i18n="ai.manualSetupSummary">${t("ai.manualSetupSummary")}</summary>
      <p class="setting-hint" data-i18n="ai.presetIntro">${t("ai.presetIntro")}</p>
      <div id="llm-presets" class="preset-list"></div>
      <form id="llm-profile-form" class="dialog-form">
        <input id="llm-id" type="hidden">
        <label><span data-i18n="ai.profileName">${t("ai.profileName")}</span><input id="llm-name" required maxlength="80" data-i18n-placeholder="ai.profileNamePlaceholder" placeholder="${t("ai.profileNamePlaceholder")}"></label>
        <label><span data-i18n="ai.endpointUrl">${t("ai.endpointUrl")}</span><input id="llm-url" type="url" required data-i18n-placeholder="ai.endpointUrlPlaceholder" placeholder="${t("ai.endpointUrlPlaceholder")}"></label>
        <div class="field-action-row">
          <label><span data-i18n="ai.apiKeyLabel">${t("ai.apiKeyLabel")}</span><input id="llm-key" type="password" placeholder="${t("ai.apiKeyDefaultPlaceholder")}"></label>
          <button id="llm-clear-key" type="button" data-i18n="ai.clearKey" hidden>${t("ai.clearKey")}</button>
        </div>
        <div class="field-action-row">
          <label><span data-i18n="ai.modelId">${t("ai.modelId")}</span><input id="llm-model" required maxlength="200" data-i18n-placeholder="ai.modelPlaceholder" placeholder="${t("ai.modelPlaceholder")}"></label>
          <button id="llm-fetch-models" type="button" data-i18n="ai.fetchModels">${t("ai.fetchModels")}</button>
        </div>
        <select id="llm-model-select" data-i18n-aria-label="ai.loadedModelsAria" aria-label="${t("ai.loadedModelsAria")}" hidden></select>
        <div class="custom-appearance-grid">
          <label><span data-i18n="ai.whisperModel">${t("ai.whisperModel")}</span><input id="llm-whisper-model" maxlength="120" data-i18n-placeholder="ai.whisperPlaceholder" placeholder="${t("ai.whisperPlaceholder")}"></label>
          <label><span data-i18n="ai.temperature">${t("ai.temperature")}</span><input id="llm-temp" type="number" min="0" max="2" step="0.1" value="0.7"></label>
        </div>
        <div class="custom-appearance-grid">
          <label><span data-i18n="ai.aliasLabel">${t("ai.aliasLabel")}</span><input id="llm-alias" maxlength="25" autocomplete="off" spellcheck="false" data-i18n-placeholder="ai.aliasPlaceholder" placeholder="${t("ai.aliasPlaceholder")}"></label>
          <label><span data-i18n="ai.kindLabel">${t("ai.kindLabel")}</span><select id="llm-kind"><option value="model" data-i18n="ai.kindModelOption">${t("ai.kindModelOption")}</option><option value="agent" data-i18n="ai.kindAgentOption">${t("ai.kindAgentOption")}</option></select></label>
        </div>
        <p class="setting-hint" data-i18n="ai.aliasHint">${t("ai.aliasHint")}</p>
        <label><span data-i18n="ai.embeddingModelLabel">${t("ai.embeddingModelLabel")}</span><input id="llm-embedding-model" maxlength="200" autocomplete="off" spellcheck="false" data-i18n-placeholder="ai.embeddingModelPlaceholder" placeholder="${t("ai.embeddingModelPlaceholder")}"></label>
        <p class="setting-hint" data-i18n="ai.embeddingModelHint">${t("ai.embeddingModelHint")}</p>
        <label><span data-i18n="ai.maxTokens">${t("ai.maxTokens")}</span><input id="llm-max-tokens" type="number" min="64" max="32768" step="64" value="2048"></label>
        <label><span data-i18n="ai.systemPrompt">${t("ai.systemPrompt")}</span><textarea id="llm-system-prompt" rows="2" maxlength="8000" data-i18n-placeholder="ai.systemPromptPlaceholder" placeholder="${t("ai.systemPromptPlaceholder")}"></textarea></label>
        <button class="primary" data-i18n="ai.saveEndpoint">${t("ai.saveEndpoint")}</button>
      </form>
    </details>
    <p id="llm-settings-status" class="setting-hint" role="status"></p>
  </dialog>
  <dialog id="call-history" aria-labelledby="call-history-title">
    <header class="dialog-head">
      <h2 id="call-history-title" data-i18n="callHistory.title">${t("callHistory.title")}</h2>
      <form method="dialog"><button class="icon-button" data-i18n-aria-label="common.close" aria-label="${t("common.close")}">${icon("close")}</button></form>
    </header>
    <ul id="call-history-list" class="call-history-list"></ul>
    <p id="call-history-empty" class="setting-hint" data-i18n="callHistory.empty">${t("callHistory.empty")}</p>
    <footer class="dialog-foot"><button id="call-history-clear" type="button" data-i18n="callHistory.clear">${t("callHistory.clear")}</button></footer>
  </dialog>
  <dialog id="command-palette" data-i18n-aria-label="commands.ariaLabel" aria-label="${t("commands.ariaLabel")}">
    <div class="palette-head">
      <input id="command-palette-input" type="text" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="command-palette-list" data-i18n-placeholder="commands.placeholder" placeholder="${t("commands.placeholder")}" autocomplete="off">
      <form method="dialog"><button class="icon-button" data-i18n-aria-label="common.close" data-i18n-title="common.close" aria-label="${t("common.close")}" title="${t("common.close")}">${icon("close")}</button></form>
    </div>
    <div id="command-palette-list" role="listbox"></div>
  </dialog>
  <dialog id="image-editor-dialog" aria-labelledby="image-editor-title">
    <header class="dialog-head"><h2 id="image-editor-title" data-i18n="panels.imageEditorTitle">${t("panels.imageEditorTitle")}</h2><form method="dialog"><button class="icon-button" data-i18n-aria-label="common.close" aria-label="${t("common.close")}">${icon("close")}</button></form></header>
    <div class="segmented" data-i18n-aria-label="panels.imageEditorToolsAria" aria-label="${t("panels.imageEditorToolsAria")}">
      <button type="button" data-editor-tool="pixelate" data-i18n="panels.toolPixelate" aria-pressed="true">${t("panels.toolPixelate")}</button>
      <button type="button" data-editor-tool="draw" data-i18n="panels.toolDraw" aria-pressed="false">${t("panels.toolDraw")}</button>
      <button type="button" data-editor-tool="crop" data-i18n="panels.toolCrop" aria-pressed="false">${t("panels.toolCrop")}</button>
    </div>
    <div class="image-editor-stage"><canvas id="image-editor-canvas"></canvas></div>
    <div class="actions">
      <button id="image-editor-undo" type="button" data-i18n="panels.undo">${t("panels.undo")}</button>
      <span class="ai-head-spacer"></span>
      <button id="image-editor-save" type="button" class="primary" data-i18n="panels.applyChanges">${t("panels.applyChanges")}</button>
    </div>
  </dialog>
  <div id="in-app-notifications" class="in-app-notifications" aria-live="polite"></div>
  <div id="app-lock-overlay" class="app-lock-overlay" role="dialog" aria-modal="true" data-i18n-aria-label="auditUi.lockOverlayLabel" aria-label="${t("auditUi.lockOverlayLabel")}" hidden>
    <p id="vault-lock-error" class="app-lock-card" role="alert" hidden></p>
    <form id="app-lock-form" class="app-lock-card">
      <h2 data-i18n="settings.lockTitle">${t("settings.lockTitle")}</h2>
      <p class="setting-hint" data-i18n="settings.lockHint">${t("settings.lockHint")}</p>
      <label><span data-i18n="settings.lockPinLabel">${t("settings.lockPinLabel")}</span><input id="app-lock-pin" type="password" inputmode="numeric" required data-i18n-placeholder="settings.lockPinPlaceholder" placeholder="${t("settings.lockPinPlaceholder")}"></label>
      <button class="primary" data-i18n="settings.unlock">${t("settings.unlock")}</button>
      <p id="app-lock-error" class="login-status" role="status"></p>
    </form>
  </div>
  <dialog id="create-dialog" aria-labelledby="compose-title">
    <header class="dialog-head"><h2 id="compose-title" data-i18n="chat.createTitle">${t("chat.createTitle")}</h2><button id="open-self-chat" type="button" data-i18n="chat.selfChat">${t("chat.selfChat")}</button><form method="dialog"><button class="icon-button" data-i18n-aria-label="common.close" aria-label="${t("common.close")}">${icon("close")}</button></form></header>
    <div id="compose-tabs" class="segmented" data-i18n-aria-label="chat.composeTypeAria" aria-label="${t("chat.composeTypeAria")}">
      <button type="button" data-compose="direct" data-i18n="chat.directChat" aria-pressed="true">${t("chat.directChat")}</button>
      <button type="button" data-compose="group" data-i18n="chat.newGroup" aria-pressed="false">${t("chat.newGroup")}</button>
      <button type="button" data-compose="directory" data-i18n="chat.joinDirectory" aria-pressed="false">${t("chat.joinDirectory")}</button>
    </div>
    <form id="create" class="dialog-form">
      <label><span data-i18n="chat.matrixId">${t("chat.matrixId")}</span><input id="invitee" data-i18n-placeholder="chat.matrixIdPlaceholder" placeholder="${t("chat.matrixIdPlaceholder")}" required></label>
      <button class="primary" data-i18n="chat.openChat">${t("chat.openChat")}</button>
    </form>
    <form id="create-group" class="dialog-form" hidden>
      <label><span data-i18n="chat.groupName">${t("chat.groupName")}</span><input id="group-name" required maxlength="128"></label>
      <label><span data-i18n="chat.groupInvitees">${t("chat.groupInvitees")}</span><input id="group-invitees" data-i18n-placeholder="chat.groupInviteesPlaceholder" placeholder="${t("chat.groupInviteesPlaceholder")}" required></label>
      <button class="primary" data-i18n="chat.createGroup">${t("chat.createGroup")}</button>
    </form>
    <div id="join-directory-pane" class="dialog-form" hidden>
      <form id="join-room-form" class="dialog-form">
        <label><span data-i18n="chat.joinAliasOrId">${t("chat.joinAliasOrId")}</span><input id="join-target" data-i18n-placeholder="chat.joinTargetPlaceholder" placeholder="${t("chat.joinTargetPlaceholder")}" required></label>
        <button class="primary" data-i18n="chat.join">${t("chat.join")}</button>
      </form>
      <form id="public-search-form" class="dialog-form">
        <label><span data-i18n="chat.publicDirectory">${t("chat.publicDirectory")}</span><input id="public-room-search" data-i18n-placeholder="chat.publicSearchPlaceholder" placeholder="${t("chat.publicSearchPlaceholder")}"></label>
        <button type="submit" data-i18n="chat.searchRooms">${t("chat.searchRooms")}</button>
      </form>
      <div id="public-room-results" class="forward-targets"></div>
    </div>
    <p id="create-status" role="status"></p>
  </dialog>
  <dialog id="attachment" aria-labelledby="attachment-name">
    <header class="dialog-head attachment-head"><h2 id="attachment-name"></h2><div class="attachment-head-tools"><button id="attachment-chrome-toggle" type="button" class="icon-button attachment-chrome-toggle" data-i18n-aria-label="panels.attachmentToggleControls" aria-label="${t("panels.attachmentToggleControls")}" aria-pressed="false">${icon("more")}</button><form method="dialog"><button class="icon-button" data-i18n-aria-label="common.close" aria-label="${t("common.close")}">${icon("close")}</button></form></div></header>
    <div id="attachment-stage" class="attachment-stage">
      <p role="status" id="attachment-status"></p>
      <img id="attachment-image" alt="" hidden>
      <video id="attachment-video" controls playsinline hidden></video>
      <div id="attachment-pdf" tabindex="0" data-i18n-aria-label="pdf.aria" aria-label="${t("pdf.aria")}" hidden></div>
      <pre id="attachment-text"></pre>
      <div id="attachment-markdown" class="attachment-markdown formatted" hidden></div>
    </div>
    <div class="attachment-actions">
      <div id="attachment-zoom-bar" class="accent-picker-row" hidden>
        <button id="attachment-zoom-out" type="button" data-i18n-aria-label="panels.attachmentZoomOut" aria-label="${t("panels.attachmentZoomOut")}">−</button>
        <button id="attachment-zoom-reset" type="button">100%</button>
        <button id="attachment-zoom-in" type="button" data-i18n-aria-label="panels.attachmentZoomIn" aria-label="${t("panels.attachmentZoomIn")}">+</button>
      </div>
      <button id="attachment-mode-toggle" type="button" hidden></button>
      <button id="attachment-original" class="primary" data-i18n="panels.attachmentOpenOriginal" hidden>${t("panels.attachmentOpenOriginal")}</button>
      <button id="attachment-ocr" type="button" data-i18n="extensions.ocrStart" hidden>${t("extensions.ocrStart")}</button>
      <button id="attachment-copy" data-i18n="common.copy" hidden>${t("common.copy")}</button>
      <button id="attachment-download" class="primary" data-i18n="panels.attachmentDownload" hidden>${t("panels.attachmentDownload")}</button>
    </div>
  </dialog>`;
}

export const clockLabel = { format: (date: number | Date) => formatClock(date) };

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
  fallback.textContent = letters.join("").toLocaleUpperCase(getLocale()) || "?";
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
  return draft ? t("sidebar.draftCaption") : room.invited ? t("sidebar.invitePendingCaption") :
    latest?.missingKeys ? t("sidebar.encryptedCaption") : latest?.attachment?.name ||
    latest?.body.replace(/\s+/g, " ").trim().slice(0, 140) || t("sidebar.noMessagesCaption");
}

export function roomRow(room: Conversation, active: boolean, draft: boolean, showIdentity: boolean, loadAvatar?: AvatarLoader, accountBadge?: string): HTMLButtonElement {
  const subtitle = showIdentity && accountBadge ? `${room.direct} · ${accountBadge}` :
    showIdentity ? room.direct : accountBadge;
  const button = row(room.name, room.id, roomCaption(room, draft), subtitle, room.avatarUrl, loadAvatar);
  button.dataset.roomId = room.id;
  button.title = room.direct ? `${room.name} (${room.direct})` : room.name;
  if (room.direct) {
    button.dataset.directUser = room.direct;
  }
  button.setAttribute("aria-current", String(active));
  const metadata = document.createElement("span");
  metadata.className = "entry-meta";
  if (Number.isFinite(room.updatedAt) && room.updatedAt > 0) {
    const date = new Date(room.updatedAt);
    if (Number.isFinite(date.getTime())) metadata.textContent =
      date.toDateString() === new Date().toDateString() ? formatClock(date) : formatShortDay(date);
  }
  if (room.unread > 0) {
    const badge = document.createElement("span");
    badge.className = "unread";
    badge.textContent = room.unread > 99 ? "99+" : String(room.unread);
    badge.setAttribute("aria-label", tp("sidebar.unreadCountAria", room.unread));
    metadata.append(badge);
  }
  if (room.markedUnread) {
    const marker = document.createElement("span");
    marker.className = "unread-marker";
    marker.setAttribute("role", "img");
    marker.setAttribute("aria-label", t("sidebar.markedUnreadAria"));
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
