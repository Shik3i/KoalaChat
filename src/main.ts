import "./style.css";
import hljs from "highlight.js/lib/common";
import { expandSlashCommand, matchingSlashCommands } from "./extensions";
import { AttachmentAccessError, InvalidRelation, TooLarge, type Connector, type Contact, type Conversation, type Message, type Operation } from "./connector";
import { matchingMentions } from "./mentions";
import { format } from "./format";
import { clearMediaCache, loadCachedImageUrl, maybeCompressImage } from "./media-cache";
import { MatrixConnector, sessionAccountKey, sessionKey, type Session } from "./matrix";
import { NotificationTracker } from "./notifications";
import { splitLongMessage } from "./message-split";
import type { Platform } from "./platform";
import { applyPreferences, defaultPreferences, parsePreferences, type Preferences } from "./preferences";
import { ProviderRegistry } from "./provider-registry";
import { checkImageDimensions } from "./qr-image-size";
import { AttachmentQueue, type AttachmentDrafts } from "./attachment-queue";
import { directChatActivity, directChats } from "./direct-chats";
import { SearchIndex } from "./search-index";
import { TimelineCache } from "./timeline-cache";
import { createMessageArticle, quickEmojis } from "./timeline-item";
import { VirtualTimeline } from "./virtual-timeline";
import { VoiceRecorder, formatAudioDuration } from "./voice-recorder";
import { acquireWebTabLock, createWebPlatform, showMultiTabGuard } from "./web-platform";
import { bindDeviceSettings } from "./device-settings";
import { bindDeviceVerification, verificationTemplate } from "./device-verification";
import { bindRecoverySettings } from "./recovery-settings";
import { applyAppearance, bindSettings, defaultAppearance, parseAppearance, settingsTemplate, type Appearance } from "./settings";
import { clockLabel, contactRow, roomCaption, roomRow, setAvatar, viewNames, workspace, type View } from "./workspace";

type DraftText = { text: string; markdown: boolean };
type RoomDraft = DraftText & { replyTo?: string; editing?: DraftText & { event: string }; pending?: Operation; fileCaption?: string };
type RoomFolder = { id: string; name: string; rooms: string[] };
type State = {
  selected?: string; theme?: "dark" | "light"; appearance?: Appearance; preferences?: Preferences; view?: View;
  drafts: Record<string, RoomDraft>;
  redactions?: Record<string, string>;
  attachments?: AttachmentDrafts;
  unlockedPlaintextRooms?: string[];
  mutedRooms?: string[];
  pinnedRooms?: string[];
  archivedRooms?: string[];
  folders?: RoomFolder[];
  activeFolder?: string;
};

const app = document.querySelector<HTMLElement>("#app")!;
function resolvePlatform(): Platform | undefined {
  if (window.koalaPlatform) return window.koalaPlatform;
  try { return createWebPlatform(); } catch { return undefined; }
}
const platform = resolvePlatform() as Platform;
const formattedCache = new WeakMap<Message, string>();
const notificationTracker = new NotificationTracker();
let connector: MatrixConnector;
let registry: ProviderRegistry;
let attachmentQueue: AttachmentQueue;
let timelineCache: TimelineCache;
let searchIndex: SearchIndex;
let state: State = { drafts: {} };
let stateKey: string;
let busy = false;
let writeQueue: Promise<void> = Promise.resolve();
let draftTimer: number | undefined;
let draftRevision = 0;
let persistedDraftRevision = 0;
let visibleRoom: string | undefined;
let timeline: VirtualTimeline;
let allowFile = false;
let selected: Conversation | undefined;
let roomList: Conversation[] = [];
let view: View = "recent";
type ActivityFilter = "all" | "unread" | "invites" | "archived";
let activityFilter: ActivityFilter = "all";
let directory: Contact[] = [];
let directoryRequest = 0;
let sidebarRevision = "";
let historiesRevision = "";
let accountAvatarUrl: string | undefined;
let profileSynced = false;
let lastTypingRoom = "";
let lastTypingAt = 0;
let typingStopTimer: number | undefined;
let slashIndex = 0;
let mentionIndex = 0;
let activeSpaceId = "";
let activeThread: { room: string; rootId: string } | undefined;
const voiceRecorder = new VoiceRecorder();
let voiceTimerId: number | undefined;
const loadingHistory = new Set<string>();
const sendingReceipt = new Set<string>();
const changingMembership = new Set<string>();
const changingFavorite = new Set<string>();
const changingUnread = new Set<string>();
const removing = new Set<string>();

app.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const spoiler = event.target.closest<HTMLElement>("[data-mx-spoiler]");
  if (spoiler) {
    spoiler.dataset.revealed = spoiler.dataset.revealed === "true" ? "false" : "true";
    return;
  }
  const link = event.target.closest<HTMLAnchorElement>(".message-body a[href]");
  if (!link) return;
  event.preventDefault();
  if (event.isTrusted) void platform.openLink(link.href).catch(() => status("Link konnte nicht geöffnet werden."));
});

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function status(message: string) { element("send-status").textContent = message; }

function persist(): Promise<void> {
  if (draftTimer !== undefined) {
    clearTimeout(draftTimer);
    draftTimer = undefined;
  }
  const revision = ++draftRevision;
  const snapshot = JSON.stringify(state);
  writeQueue = writeQueue.catch(() => {}).then(async () => {
    await platform.save(stateKey, snapshot);
    persistedDraftRevision = revision;
  });
  return writeQueue;
}

function scheduleDraftWrite() {
  draftRevision++;
  if (draftTimer !== undefined) return;
  draftTimer = window.setTimeout(() => {
    void persist().catch(() => status("Entwurf konnte nicht gespeichert werden."));
  }, 180);
}

function showLogin() {
  app.innerHTML = `
    <section class="login">
      <div class="brand-mark" aria-hidden="true"><span>K</span><i></i></div>
      <h1>KoalaChat</h1>
      <form id="login-form">
        <label>Homeserver<input id="server" type="url" placeholder="https://matrix.example.org" required></label>
        <label>Benutzername<input id="user" autocomplete="username" required></label>
        <label>Passwort<input id="password" type="password" autocomplete="current-password" required></label>
        <button>Anmelden</button>
      </form>
      <p id="login-status" class="login-status" role="status"></p>
    </section>`;
  element<HTMLFormElement>("login-form").onsubmit = async (event) => {
    event.preventDefault();
    const submit = app.querySelector<HTMLButtonElement>("button")!;
    submit.disabled = true;
    try {
      const password = element<HTMLInputElement>("password");
      const request = platform.login(element<HTMLInputElement>("server").value, element<HTMLInputElement>("user").value, password.value);
      password.value = "";
      await open(await request);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const rateMatch = /RATE_LIMIT:(\d+)/.exec(detail);
      element("login-status").textContent = rateMatch
        ? `Zu viele Anmeldeversuche (429). Bitte etwa ${rateMatch[1]} Sekunden warten.`
        : "Anmeldung fehlgeschlagen. Zugangsdaten, Homeserver und lokalen Schlüsselspeicher prüfen.";
    } finally {
      submit.disabled = false;
    }
  };
}

async function open(session: Session) {
  const [deviceKey, accountKey] = await Promise.all([sessionKey(session), sessionAccountKey(session)]);
  stateKey = "state-" + deviceKey;
  const draftsKey = "drafts-" + accountKey;
  timelineCache = new TimelineCache(platform, "cache-" + deviceKey);
  searchIndex = new SearchIndex(platform, "index-" + deviceKey);
  const [saved, restored] = await Promise.all([
    platform.load(stateKey),
    platform.load(draftsKey),
    timelineCache.load(),
    searchIndex.load(),
  ]);
  if (saved) state = JSON.parse(saved);
  if (restored) {
    const recovered: Pick<State, "drafts" | "selected"> | null = JSON.parse(restored);
    if (recovered) {
      state.drafts = { ...recovered.drafts, ...state.drafts };
      state.selected ??= recovered.selected;
      await persist();
      await platform.save(draftsKey, "null");
    }
  }
  state.appearance = parseAppearance(state.appearance) ??
    { ...defaultAppearance, mode: state.theme === "light" ? "light" : defaultAppearance.mode };
  state.preferences = parsePreferences(state.preferences);
  delete state.theme;
  applyAppearance(state.appearance);
  applyPreferences(state.preferences);
  void platform.configureDesktop?.({ closeToTray: state.preferences.closeToTray });
  platform.onOpenRoom?.((roomId) => {
    if (roomList.some((room) => room.id === roomId)) void select(roomId);
  });
  view = state.view && Object.hasOwn(viewNames, state.view) ? state.view : "recent";
  let expired = false;
  let renderFrame: number | undefined;
  const scheduleRender = () => {
    if (!element("rooms") || renderFrame !== undefined) return;
    renderFrame = requestAnimationFrame(() => {
      renderFrame = undefined;
      render();
    });
  };
  const sessionConnector = await MatrixConnector.open(session, stateKey, scheduleRender, () => {
    expired = true;
    if (element("expired-session")) element("expired-session").hidden = false;
  }, platform);
  sessionConnector.setUnlockedPlaintextRooms(state.unlockedPlaintextRooms ?? []);
  sessionConnector.setAllowUnverifiedDevices(state.preferences.allowUnverifiedDevices);
  connector = sessionConnector;
  registry = new ProviderRegistry(sessionConnector, session);
  const extraSessions = await platform.listExtraSessions?.().catch(() => []) ?? [];
  for (const extraSession of extraSessions) {
    void registry.addSession(
      extraSession,
      state.unlockedPlaintextRooms ?? [],
      state.preferences.allowUnverifiedDevices,
      scheduleRender,
      (expiredId) => {
        registry.removeAccount(expiredId);
        render();
      },
      platform,
    ).catch(() => {});
  }
  app.innerHTML = workspace + settingsTemplate + verificationTemplate;
  platform.beforeClose(async () => {
    app.inert = true;
    try {
      await writeQueue.catch(() => {});
      if (draftRevision !== persistedDraftRevision) await persist();
      await searchIndex.flush().catch(() => {});
      return true;
    } catch {
      app.inert = false;
      status("Entwurf konnte nicht gespeichert werden. Das Fenster bleibt geöffnet.");
      return false;
    }
  }, () => { app.inert = false; });
  timeline = new VirtualTimeline(element("timeline"), renderMessage, updateMessageActions, () => {
    if (selected?.canLoadOlder) element<HTMLButtonElement>("load-older").click();
  });
  const trustNotice = element("device-trust-notice");
  trustNotice.querySelector("button")!.onclick = () => {
    element("open-settings").click();
    document.querySelector<HTMLButtonElement>('[data-settings-page="devices"]')!.click();
  };
  async function restartLogin(keepDrafts: boolean) {
    const drafts = Object.fromEntries(Object.entries(state.drafts).filter(([, room]) => room.text.trim()).map(
      ([id, { text, markdown, fileCaption }]) => [id, { text, markdown, fileCaption }],
    ));
    await platform.save(draftsKey, keepDrafts ? JSON.stringify({ drafts, selected: state.selected }) : "null");
    const previousDrafts = state.drafts;
    state.drafts = {};
    try {
      await persist();
    } catch (error) {
      state.drafts = previousDrafts;
      throw error;
    }
    await forgetSession();
  }
  const notice = element("expired-session");
  notice.hidden = !expired;
  notice.querySelector("button")!.onclick = () => void restartLogin(true).catch(() => status("Die lokale Sitzung konnte nicht entfernt werden."));
  const logout = element<HTMLButtonElement>("logout");
  const removeProfile = element<HTMLButtonElement>("remove-profile");
  logout.onclick = async () => {
    if (!window.confirm("Von diesem Gerät abmelden? Die nächste Anmeldung beginnt mit einer neuen Gerätesitzung.")) return;
    logout.disabled = removeProfile.disabled = true;
    try {
      registry.stopAll();
      await sessionConnector.logout();
      await restartLogin(element<HTMLInputElement>("keep-drafts").checked);
    } catch {
      element("settings-status").textContent = "Abmeldung fehlgeschlagen. Verbindung und lokalen Speicher prüfen.";
      logout.disabled = removeProfile.disabled = false;
    }
  };
  removeProfile.onclick = async () => {
    if (!window.confirm("Lokale Profildaten dieses Geräts löschen und abmelden? Entwürfe, gespeicherte Verläufe und lokale Raumschlüssel werden gelöscht.")) return;
    logout.disabled = removeProfile.disabled = true;
    try {
      registry.stopAll();
      await sessionConnector.logout();
      await sessionConnector.clearProfileCrypto();
      clearMediaCache();
      await platform.removeProfile();
    } catch {
      element("settings-status").textContent = "Profildaten konnten nicht entfernt werden. Verbindung und lokalen Speicher prüfen.";
      logout.disabled = removeProfile.disabled = false;
    }
  };
  const routeConnector = {
    get account() { return registry.connectorForRoom(selected?.id).account; },
    get ready() { return registry.anyReady(); },
    send: (op: Operation, cp: () => Promise<void>, t?: Parameters<Connector["send"]>[2]) =>
      registry.connectorForRoom(op.room).send(op, cp, t),
  } as unknown as Connector;
  attachmentQueue = new AttachmentQueue(platform, routeConnector, stateKey, state.attachments ??= {}, persist, updateControls,
    (file) => maybeCompressImage(file, Boolean(state.preferences?.compressImages)));
  element("account").textContent = connector.account;
  setAvatar(element("account-avatar"), connector.account, connector.account, accountAvatarUrl, (u) => loadAvatar(u));
  const startVerification = bindDeviceVerification(sessionConnector);
  bindSettings(platform, () => state.appearance!, () => state.preferences ?? defaultPreferences,
    async (appearance, prefs) => {
      const previousAppearance = state.appearance;
      const previousPrefs = state.preferences;
      state.appearance = appearance;
      state.preferences = prefs;
      registry.setAllowUnverifiedDevices(prefs.allowUnverifiedDevices);
      void platform.configureDesktop?.({ closeToTray: prefs.closeToTray });
      try {
        await persist();
      } catch (error) {
        state.appearance = previousAppearance;
        state.preferences = previousPrefs;
        registry.setAllowUnverifiedDevices(previousPrefs?.allowUnverifiedDevices ?? false);
        throw error;
      }
      render();
    }, session.baseUrl, session.userId, session.deviceId,
    bindDeviceSettings(sessionConnector, session.deviceId, startVerification), bindRecoverySettings(sessionConnector), {
      load: () => sessionConnector.profile(),
      save: async (displayName, avatar) => {
        await sessionConnector.updateProfile(displayName, avatar);
        const info = await sessionConnector.profile().catch(() => undefined);
        if (info) {
          accountAvatarUrl = info.avatarUrl;
          setAvatar(element("account-avatar"), info.displayName || connector.account, connector.account, accountAvatarUrl, (u) => loadAvatar(u));
        }
      },
    }, {
      list: () => registry.accounts(),
      connect: async (serverUrl, username, pw) => {
        if (!platform.addExtraSession) throw new Error("Multi-Account nicht verfügbar.");
        const newSession = await platform.addExtraSession(serverUrl, username, pw);
        await registry.addSession(
          newSession,
          state.unlockedPlaintextRooms ?? [],
          state.preferences?.allowUnverifiedDevices ?? false,
          () => render(),
          (expiredId) => { registry.removeAccount(expiredId); render(); },
          platform,
        );
        render();
      },
      disconnect: async (userId) => {
        await registry.connectorForAccount(userId).logout().catch(() => {});
        registry.removeAccount(userId);
        await platform.removeExtraSession?.(userId);
        render();
      },
    });
  bindWorkspace();
  element<HTMLFormElement>("create").onsubmit = async (event) => {
    event.preventDefault();
    const form = element<HTMLFormElement>("create");
    const submit = form.querySelector("button")!;
    submit.disabled = true;
    try {
      const result = await registry.providerForCreate().openPrivate(element<HTMLInputElement>("invitee").value.trim());
      await select(result.room);
      if (view === "group") changeView("recent");
      form.reset();
      element<HTMLDialogElement>("create-dialog").close();
      status(result.created ? "Einladung gesendet." : "");
    } catch {
      element("create-status").textContent = "Direktchat konnte nicht geöffnet werden. Matrix-ID und Verbindung prüfen.";
    } finally {
      submit.disabled = false;
    }
  };
  element<HTMLFormElement>("create-group").onsubmit = async (event) => {
    event.preventDefault();
    const form = element<HTMLFormElement>("create-group");
    const submit = form.querySelector("button")!;
    submit.disabled = true;
    try {
      const name = element<HTMLInputElement>("group-name").value;
      const invitees = element<HTMLInputElement>("group-invitees").value.split(",").map((id) => id.trim()).filter(Boolean);
      await select(await registry.providerForCreate().createGroup(name, invitees));
      if (view === "contacts") changeView("group");
      form.reset();
      element<HTMLDialogElement>("create-dialog").close();
      status("Gruppe erstellt und Einladungen gesendet.");
    } catch {
      element("create-status").textContent = "Gruppe konnte nicht erstellt werden. Gruppenname, Matrix-IDs und Verbindung prüfen.";
    } finally {
      submit.disabled = false;
    }
  };
  element("join").onclick = async () => {
    if (!state.selected) return;
    try { await registry.connectorForRoom(state.selected).accept(state.selected); } catch { status("Beitritt fehlgeschlagen."); }
  };
  element("favorite").onclick = async () => {
    const room = selected;
    if (!room || room.invited || changingFavorite.has(room.id)) return;
    changingFavorite.add(room.id);
    updateControls();
    try {
      await registry.connectorForRoom(room.id).setFavorite(room.id, !room.favorite);
      if (state.selected === room.id) element<HTMLDetailsElement>("room-actions").open = false;
    } catch {
      if (state.selected === room.id) status("Favorit konnte nicht geändert werden.");
    } finally {
      changingFavorite.delete(room.id);
      updateControls();
    }
  };
  element("leave").onclick = async () => {
    const room = selected;
    if (!room || changingMembership.has(room.id)) return;
    if (!room.invited && !window.confirm("Raum verlassen? Für private Räume kann ein erneuter Beitritt eine Einladung erfordern.")) return;
    changingMembership.add(room.id);
    updateControls();
    try {
      await registry.connectorForRoom(room.id).leave(room.id);
      if (!room.invited) {
        state.pinnedRooms = (state.pinnedRooms ?? []).filter((id) => id !== room.id);
        state.archivedRooms = (state.archivedRooms ?? []).filter((id) => id !== room.id);
        for (const folder of state.folders ?? []) {
          folder.rooms = folder.rooms.filter((id) => id !== room.id);
        }
        searchIndex.removeRoom(room.id);
      }
      if (state.selected === room.id) {
        delete state.selected;
        render();
        status(room.invited ? "Einladung abgelehnt." : "Raum verlassen.");
        await persist();
      } else {
        await persist();
      }
    } catch {
      if (state.selected === room.id) status("Mitgliedschaft konnte nicht geändert werden.");
    } finally {
      changingMembership.delete(room.id);
      updateControls();
    }
  };
  element<HTMLFormElement>("invite-member-form").onsubmit = async (event) => {
    event.preventDefault();
    if (selected?.direct) return;
    await inviteMember(element<HTMLInputElement>("new-member").value.trim());
  };
  element("reinvite-direct").onclick = () => {
    if (selected?.direct && !selected.directMembership) void inviteMember(selected.direct);
  };
  element("start-group-from-direct").onclick = () => {
    if (!selected?.direct) return;
    setComposeMode("group");
    element<HTMLInputElement>("group-invitees").value = selected.direct;
    element<HTMLDetailsElement>("room-actions").open = false;
    element<HTMLDialogElement>("create-dialog").showModal();
    focusCompose();
  };
  async function inviteMember(user: string) {
    const room = selected;
    if (!room?.canSend || changingMembership.has(room.id)) return;
    const form = element<HTMLFormElement>("invite-member-form");
    changingMembership.add(room.id);
    updateControls();
    try {
      await registry.connectorForRoom(room.id).invite(room.id, user);
      if (state.selected === room.id) {
        form.reset();
        element<HTMLDetailsElement>("invite-member").open = false;
        status("Einladung gesendet.");
      }
    } catch {
      if (state.selected === room.id) status("Einladung fehlgeschlagen. Matrix-ID und Raumberechtigungen prüfen.");
    } finally {
      changingMembership.delete(room.id);
      updateControls();
    }
  }
  element("load-older").onclick = async () => {
    const room = selected;
    if (!room?.canLoadOlder || loadingHistory.has(room.id)) return;
    loadingHistory.add(room.id);
    updateControls();
    try {
      await registry.connectorForRoom(room.id).loadOlder(room.id);
    } catch {
      if (state.selected === room.id) status("Ältere Nachrichten konnten nicht geladen werden.");
    } finally {
      loadingHistory.delete(room.id);
      render();
    }
  };
  element("open-room-recovery").onclick = () => {
    element<HTMLButtonElement>("open-settings").click();
    app.querySelector<HTMLButtonElement>('[data-settings-page="recovery"]')!.click();
  };
  element("unlock-plaintext").onclick = async () => {
    const room = selected;
    if (!room || !room.unencrypted) return;
    if (!window.confirm("WARNUNG: Dieser Raum ist unverschlüsselt. Nachrichten werden im Klartext über den Homeserver übertragen. Klartext-Senden für diesen Raum wirklich freigeben?")) {
      return;
    }
    const unlocked = new Set(state.unlockedPlaintextRooms ?? []);
    unlocked.add(room.id);
    state.unlockedPlaintextRooms = Array.from(unlocked);
    registry.setUnlockedPlaintextRooms(state.unlockedPlaintextRooms);
    await persist();
    render();
  };
  element("lock-plaintext").onclick = async () => {
    const room = selected;
    if (!room) return;
    state.unlockedPlaintextRooms = (state.unlockedPlaintextRooms ?? []).filter((id) => id !== room.id);
    registry.setUnlockedPlaintextRooms(state.unlockedPlaintextRooms);
    await persist();
    render();
  };
  element("restore-strict-devices").onclick = async () => {
    state.preferences = { ...(state.preferences ?? defaultPreferences), allowUnverifiedDevices: false };
    registry.setAllowUnverifiedDevices(false);
    await persist();
    render();
  };
  element("mute-room").onclick = async () => {
    const room = selected;
    if (!room) return;
    const muted = new Set(state.mutedRooms ?? []);
    if (muted.has(room.id)) muted.delete(room.id);
    else muted.add(room.id);
    state.mutedRooms = Array.from(muted);
    await persist();
    updateControls();
  };
  element("pin-room").onclick = async () => {
    const room = selected;
    if (!room || room.invited) return;
    const pinned = new Set(state.pinnedRooms ?? []);
    if (pinned.has(room.id)) pinned.delete(room.id);
    else pinned.add(room.id);
    state.pinnedRooms = Array.from(pinned);
    element<HTMLDetailsElement>("room-actions").open = false;
    await persist();
    render();
  };
  element("archive-room").onclick = async () => {
    const room = selected;
    if (!room || room.invited) return;
    const archived = new Set(state.archivedRooms ?? []);
    if (archived.has(room.id)) {
      archived.delete(room.id);
      status("Unterhaltung aus dem Archiv geholt.");
    } else {
      archived.add(room.id);
      status("Unterhaltung archiviert.");
    }
    state.archivedRooms = Array.from(archived);
    element<HTMLDetailsElement>("room-actions").open = false;
    await persist();
    render();
  };
  element<HTMLFormElement>("folder-create-form").onsubmit = async (event) => {
    event.preventDefault();
    const room = selected;
    const input = element<HTMLInputElement>("new-folder-name");
    const name = input.value.trim().slice(0, 40);
    if (!name) return;
    const folders = state.folders ??= [];
    folders.push({ id: crypto.randomUUID(), name, rooms: room && !room.invited ? [room.id] : [] });
    input.value = "";
    await persist();
    render();
  };
  element("toggle-members").onclick = () => {
    if (!selected) return;
    const panel = element("member-panel");
    const open = panel.hidden;
    panel.hidden = !open;
    if (open) {
      element("thread-panel").hidden = true;
      activeThread = undefined;
      renderMemberPanel();
    }
    element("toggle-members").setAttribute("aria-expanded", String(open));
  };
  element("start-audio-call").onclick = () => {
    if (!selected) return;
    void registry.connectorForRoom(selected.id).startCall(selected.id, "audio")
      .catch((error) => status(error instanceof Error ? error.message : "Anruf fehlgeschlagen."));
  };
  element("start-video-call").onclick = () => {
    if (!selected) return;
    void registry.connectorForRoom(selected.id).startCall(selected.id, "video")
      .catch((error) => status(error instanceof Error ? error.message : "Anruf fehlgeschlagen."));
  };
  element("call-accept").onclick = () => {
    const callOwner = registry.activeCallConnector();
    if (callOwner) void callOwner.acceptCall().catch((error) => status(error instanceof Error ? error.message : "Anruf fehlgeschlagen."));
  };
  element("call-reject").onclick = () => {
    void registry.activeCallConnector()?.rejectCall();
  };
  element("call-hangup").onclick = () => {
    void registry.activeCallConnector()?.hangupCall();
  };
  element("call-toggle-mic").onclick = () => {
    void registry.activeCallConnector()?.toggleCallAudio();
  };
  element("call-toggle-cam").onclick = () => {
    void registry.activeCallConnector()?.toggleCallVideo();
  };
  element("call-toggle-screen").onclick = () => {
    void registry.activeCallConnector()?.toggleScreenShare()
      .catch((error) => status(error instanceof Error ? error.message : "Bildschirmfreigabe fehlgeschlagen."));
  };
  element<HTMLSelectElement>("call-audio-input").onchange = (event) => {
    const id = (event.target as HTMLSelectElement).value;
    void registry.activeCallConnector()?.selectAudioInput(id).catch(() => {});
  };
  element("close-members").onclick = () => {
    element("member-panel").hidden = true;
    element("toggle-members").setAttribute("aria-expanded", "false");
  };
  element("close-thread").onclick = () => {
    activeThread = undefined;
    element("thread-panel").hidden = true;
  };
  element<HTMLFormElement>("thread-form").onsubmit = async (event) => {
    event.preventDefault();
    if (!activeThread) return;
    const input = element<HTMLInputElement>("thread-draft");
    const text = input.value.trim();
    if (!text) return;
    const { room, rootId } = activeThread;
    const owner = registry.connectorForRoom(room);
    if (!owner.sendThreadReply) return;
    input.disabled = true;
    try {
      await owner.sendThreadReply(room, rootId, text, true);
      input.value = "";
      renderThreadPanel();
    } catch {
      status("Thread-Antwort konnte nicht gesendet werden.");
    } finally {
      input.disabled = false;
      input.focus();
    }
  };
  element("pinned-jump").onclick = () => {
    const pinnedId = selected?.pinnedEventIds?.[selected.pinnedEventIds.length - 1];
    if (pinnedId) jumpToMessage(pinnedId);
  };
  element("pinned-unpin").onclick = async () => {
    const room = selected;
    const pinnedId = room?.pinnedEventIds?.[room.pinnedEventIds.length - 1];
    if (!room || !pinnedId) return;
    try {
      await registry.connectorForRoom(room.id).togglePin?.(room.id, pinnedId);
      status("Nachricht gelöst.");
    } catch {
      status("Anpinnung konnte nicht geändert werden.");
    }
  };
  element("mark-read").onclick = () => void markRead("public");
  element("mark-read-private").onclick = () => void markRead("private");
  element("save-read-position").onclick = async () => {
    const room = selected;
    if (!room?.readPositionTarget || sendingReceipt.has(room.id)) return;
    sendingReceipt.add(room.id);
    updateControls();
    try {
      await registry.connectorForRoom(room.id).saveReadPosition(room.id, room.readPositionTarget);
      if (state.selected === room.id) status("Leseposition gespeichert.");
    } catch {
      if (state.selected === room.id) status("Leseposition konnte nicht gespeichert werden.");
    } finally {
      sendingReceipt.delete(room.id);
      updateControls();
    }
  };
  element("mark-unread").onclick = () => {
    const room = selected;
    if (room) void setUnread(room, !room.markedUnread);
  };
  async function markRead(visibility: "public" | "private") {
    const room = selected;
    const target = visibility === "private" ? room?.privateReadTarget : room?.readTarget;
    if (!room || !target || sendingReceipt.has(room.id) || changingUnread.has(room.id)) return;
    sendingReceipt.add(room.id);
    updateControls();
    try {
      await registry.connectorForRoom(room.id).markRead(room.id, target, visibility);
      if (state.selected === room.id) {
        status(visibility === "private" ? "Privat als gelesen markiert." : "Öffentliche Lesebestätigung gesendet.");
      }
      if (room.markedUnread) await setUnread(room, false);
    } catch {
      if (state.selected === room.id) status("Lesebestätigung fehlgeschlagen.");
    } finally {
      sendingReceipt.delete(room.id);
      render();
    }
  }
  element("draft").oninput = edit;
  element("markdown").onchange = edit;
  element<HTMLInputElement>("file-caption").oninput = () => {
    const current = draft();
    if (!current || current.pending) return;
    current.fileCaption = element<HTMLInputElement>("file-caption").value;
    scheduleDraftWrite();
  };
  element("file-caption").onkeydown = (event) => {
    if (event.key === "Enter" && !event.isComposing && allowFile) {
      event.preventDefault();
      void submit(true);
    }
  };
  element("preview-button").onclick = () => {
    const preview = element("preview");
    preview.hidden = !preview.hidden;
    element("preview-button").setAttribute("aria-expanded", String(!preview.hidden));
    updatePreview();
  };
  element("insert-emoji").onclick = () => {
    const trigger = element("insert-emoji");
    openEmojiPicker(trigger, (emoji) => {
      const draftInput = element<HTMLTextAreaElement>("draft");
      if (draftInput.readOnly) return;
      const start = draftInput.selectionStart;
      const end = draftInput.selectionEnd;
      draftInput.setRangeText(emoji, start, end, "end");
      draftInput.focus();
      edit();
    });
  };
  element("record-voice").onclick = async () => {
    if (!selected?.canSend || selected.unencrypted || busy || attachmentQueue.busy) return;
    if (voiceRecorder.status !== "idle") {
      resetVoiceRecorder();
      return;
    }
    try {
      await voiceRecorder.start();
      syncVoiceRecorderUi();
      voiceTimerId = window.setInterval(() => {
        if (voiceRecorder.status === "recording") {
          element("voice-timer").textContent = formatAudioDuration(voiceRecorder.currentDurationMs());
        }
      }, 250);
    } catch (error) {
      resetVoiceRecorder();
      status(error instanceof Error ? error.message : "Mikrofonzugriff verweigert oder kein Mikrofon verfügbar.");
    }
  };
  element("voice-pause").onclick = () => {
    if (voiceRecorder.status === "recording") voiceRecorder.pause();
    else if (voiceRecorder.status === "paused") voiceRecorder.resume();
    syncVoiceRecorderUi();
  };
  element("voice-stop").onclick = async () => {
    try {
      await voiceRecorder.finishPreview();
      syncVoiceRecorderUi();
    } catch {
      resetVoiceRecorder();
      status("Aufnahme konnte nicht abgeschlossen werden.");
    }
  };
  element("voice-send").onclick = async () => {
    const room = selected?.id;
    if (!room) return;
    const sendBtn = element<HTMLButtonElement>("voice-send");
    sendBtn.disabled = true;
    try {
      const result = voiceRecorder.status === "recorded" && voiceRecorder.recordingResult()
        ? voiceRecorder.recordingResult()!
        : await voiceRecorder.finishPreview();
      await attachmentQueue.sendVoice(room, result.file, result.durationMs);
      resetVoiceRecorder();
    } catch (error) {
      status(error instanceof Error ? error.message : "Sprachnachricht konnte nicht gesendet werden.");
      sendBtn.disabled = false;
    }
  };
  element("voice-cancel").onclick = () => {
    resetVoiceRecorder();
  };
  element("jump-bottom").onclick = () => {
    const timelineEl = element("timeline");
    timelineEl.scrollTop = timelineEl.scrollHeight;
    updateJumpBottom();
  };
  element("timeline").addEventListener("scroll", updateJumpBottom, { passive: true });
  element<HTMLFormElement>("composer").onsubmit = (event) => {
    event.preventDefault();
    void submit(false);
  };
  element("send-split").onclick = () => void submit(false, true);
  element("send-file").onclick = () => void submit(true);
  element("retry").onclick = () => void submit();
  element("cancel-relation").onclick = () => {
    const current = draft();
    if (!current || current.pending || busy) return;
    if (current.editing) delete current.editing;
    else delete current.replyTo;
    allowFile = false;
    loadComposer(current);
    updateControls();
    element("draft").focus();
    void persist().catch(() => status("Entwurf konnte nicht gespeichert werden."));
  };
  render();
}

function bindWorkspace() {
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
    button.onclick = () => {
      const next = button.dataset.view as View;
      if (next !== view) changeView(next);
    };
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-activity]")) {
    button.onclick = () => {
      activityFilter = button.dataset.activity as ActivityFilter;
      renderSidebar();
    };
  }
  const search = element<HTMLInputElement>("filter");
  search.oninput = () => {
    clearDirectory();
    renderSidebar();
  };
  element<HTMLSelectElement>("folder-filter").onchange = () => {
    state.activeFolder = element<HTMLSelectElement>("folder-filter").value || undefined;
    renderSidebar();
    void persist().catch(() => {});
  };
  for (const filterControl of [element("search-room"), element("search-sender"), element("search-media-only")]) {
    filterControl.oninput = () => renderSidebar();
  }
  element("search-reindex").onclick = async () => {
    searchIndex.rebuild(roomList);
    await searchIndex.flush().catch(() => {});
    renderSidebar();
    status(`Suchindex aktualisiert (${searchIndex.size} Nachrichten).`);
  };
  element<HTMLFormElement>("sidebar-search").onsubmit = async (event) => {
    event.preventDefault();
    const term = search.value.trim();
    if (view !== "contacts" || !term || !registry.anyReady()) return;
    const request = ++directoryRequest;
    const feedback = element("directory-status");
    feedback.hidden = false;
    feedback.textContent = "Homeserver-Suche läuft …";
    try {
      const found = await registry.searchContacts(term);
      if (request !== directoryRequest) return;
      directory = found;
      feedback.textContent = found.length ? "" : "Der Homeserver hat keine Treffer gefunden.";
      feedback.hidden = Boolean(found.length);
      renderSidebar();
    } catch {
      if (request === directoryRequest) feedback.textContent = "Homeserver-Suche fehlgeschlagen.";
    }
  };
  const create = element<HTMLDialogElement>("create-dialog");
  const open = () => {
    setComposeMode(view === "group" ? "group" : "direct");
    create.showModal();
    focusCompose();
  };
  element("compose-room").onclick = open;
  element("empty-compose").onclick = open;
  for (const button of create.querySelectorAll<HTMLButtonElement>("[data-compose]")) {
    button.onclick = () => {
      setComposeMode(button.dataset.compose === "group" ? "group" : "direct");
      focusCompose();
    };
  }
  document.addEventListener("pointerdown", (event) => {
    const menu = element<HTMLDetailsElement>("room-actions");
    if (event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    const picker = element("emoji-picker");
    if (!picker.hidden && event.target instanceof Node && !picker.contains(event.target)) picker.hidden = true;
    const ctx = element("message-context-menu");
    if (!ctx.hidden && event.target instanceof Node && !ctx.contains(event.target)) ctx.hidden = true;
    if (event.target instanceof Node) {
      const folderAssign = element<HTMLDetailsElement>("folder-assign");
      if (!menu.contains(event.target) && folderAssign) folderAssign.open = false;
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      element<HTMLDetailsElement>("room-actions").open = false;
      element("emoji-picker").hidden = true;
      element("message-context-menu").hidden = true;
    }
    if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.shiftKey ||
        event.defaultPrevented || document.querySelector("dialog[open]")) return;
    if (event.key === "k") {
      event.preventDefault();
      search.focus();
      search.select();
    } else if (event.key === ",") {
      event.preventDefault();
      element("open-settings").click();
    }
  });
  const draftInput = element<HTMLTextAreaElement>("draft");
  draftInput.onkeydown = (event) => {
    const slashMenu = element("slash-menu");
    if (!slashMenu.hidden) {
      const buttons = Array.from(slashMenu.querySelectorAll<HTMLButtonElement>("button"));
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        slashIndex = buttons.length ? (slashIndex + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length : 0;
        renderSlashMenu(draftInput.value);
        return;
      }
      if (event.key === "Tab" && buttons[slashIndex]) {
        event.preventDefault();
        buttons[slashIndex].click();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        slashMenu.hidden = true;
        return;
      }
    }
    const mentionMenu = element("mention-menu");
    if (!mentionMenu.hidden) {
      const buttons = Array.from(mentionMenu.querySelectorAll<HTMLButtonElement>("button"));
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        mentionIndex = buttons.length ? (mentionIndex + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length : 0;
        renderMentionMenu(draftInput.value, draftInput.selectionStart);
        return;
      }
      if ((event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) && buttons[mentionIndex]) {
        event.preventDefault();
        buttons[mentionIndex].click();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        mentionMenu.hidden = true;
        return;
      }
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      const wrap = event.key === "b" ? "**" : event.key === "i" ? "*" : event.key === "e" ? "`" : "";
      if (wrap) {
        event.preventDefault();
        const start = draftInput.selectionStart;
        const end = draftInput.selectionEnd;
        const inner = draftInput.value.slice(start, end);
        draftInput.setRangeText(wrap + inner + wrap, start, end, inner ? "select" : "end");
        if (!inner) draftInput.setSelectionRange(start + wrap.length, start + wrap.length);
        edit();
        return;
      }
    }
    if (event.key === "Enter" && !event.isComposing && !element<HTMLButtonElement>("send").disabled) {
      const wantsSend = (event.ctrlKey || event.metaKey) ||
        (state.preferences?.sendKey !== "ctrl-enter" && !event.shiftKey && !event.altKey);
      if (wantsSend) {
        event.preventDefault();
        element<HTMLFormElement>("composer").requestSubmit();
      }
    }
  };
  draftInput.onpaste = (event) => {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (!files.length || !selected?.canSend || selected.unencrypted) return;
    event.preventDefault();
    void attachmentQueue.ingestFiles(selected.id, files);
  };
  const conversationPane = document.querySelector<HTMLElement>(".conversation")!;
  conversationPane.ondragover = (event) => {
    if (!selected?.canSend || selected.unencrypted || !event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    conversationPane.dataset.dropTarget = "true";
  };
  conversationPane.ondragleave = (event) => {
    if (event.relatedTarget instanceof Node && conversationPane.contains(event.relatedTarget)) return;
    delete conversationPane.dataset.dropTarget;
  };
  conversationPane.ondrop = (event) => {
    delete conversationPane.dataset.dropTarget;
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (!files.length || !selected?.canSend || selected.unencrypted) return;
    event.preventDefault();
    void attachmentQueue.ingestFiles(selected.id, files);
  };
}

function setComposeMode(mode: "direct" | "group") {
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-compose]")) {
    button.setAttribute("aria-pressed", String(button.dataset.compose === mode));
  }
  element("create").hidden = mode !== "direct";
  element("create-group").hidden = mode !== "group";
  element("create-status").textContent = "";
}

function focusCompose() {
  element(element("create").hidden ? "group-name" : "invitee").focus();
}

function clearDirectory() {
  directoryRequest++;
  directory = [];
  element("directory-status").hidden = true;
}

function changeView(next: View) {
  view = next;
  state.view = next;
  element<HTMLInputElement>("filter").value = "";
  clearDirectory();
  renderSidebar();
  void persist().catch(() => status("Ansicht konnte nicht gespeichert werden."));
}

function renderSidebar() {
  const search = element<HTMLInputElement>("filter");
  const term = search.value.trim().toLocaleLowerCase("de");
  const contactsView = view === "contacts";
  const searchView = view === "search";
  element("section-title").textContent = viewNames[view];
  const placeholder = searchView ? "Nachrichten durchsuchen" : contactsView ? "Name oder Matrix-ID" :
    view === "group" ? "Gruppen filtern" : "Unterhaltungen filtern";
  search.placeholder = placeholder;
  search.setAttribute("aria-label", placeholder);
  element("directory-search").hidden = !contactsView;
  element("activity-filters").hidden = view !== "recent";
  element("search-filters").hidden = !searchView;
  const folders = state.folders ?? [];
  const folderFilterEl = element<HTMLSelectElement>("folder-filter");
  folderFilterEl.hidden = contactsView || searchView || folders.length === 0;
  if (!folderFilterEl.hidden) {
    const currentFolder = state.activeFolder && folders.some((f) => f.id === state.activeFolder) ? state.activeFolder : "";
    if (state.activeFolder && !currentFolder) delete state.activeFolder;
    folderFilterEl.replaceChildren(
      new Option("Alle Ordner", ""),
      ...folders.map((folder) => new Option(`${folder.name} (${folder.rooms.length})`, folder.id)),
    );
    folderFilterEl.value = currentFolder;
  }
  const spaces = registry.spaces();
  if (activeSpaceId && !spaces.some((space) => space.id === activeSpaceId)) activeSpaceId = "";
  const spaceBar = element("space-filter");
  spaceBar.hidden = contactsView || searchView || spaces.length === 0;
  if (!spaceBar.hidden) {
    const pills = [{ id: "", name: "Alle Spaces" }, ...spaces];
    spaceBar.replaceChildren(...pills.map((space) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.spaceId = space.id;
      button.setAttribute("aria-pressed", String(activeSpaceId === space.id));
      button.textContent = space.name;
      button.onclick = () => {
        activeSpaceId = space.id;
        renderSidebar();
      };
      return button;
    }));
  }
  element<HTMLButtonElement>("directory-search").disabled = !term || !connector.ready;
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
    button.setAttribute("aria-pressed", String(button.dataset.view === view));
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-activity]")) {
    button.setAttribute("aria-pressed", String(button.dataset.activity === activityFilter));
  }
  element("history-search-results").hidden = !searchView;
  if (searchView) {
    renderHistorySearch(term);
    return;
  }
  const contains = (value: string) => value.toLocaleLowerCase("de").includes(term);
  const archivedSet = new Set(state.archivedRooms ?? []);
  const pinnedSet = new Set(state.pinnedRooms ?? []);
  const activeFolderObj = state.activeFolder ? folders.find((f) => f.id === state.activeFolder) : undefined;
  const folderRoomSet = activeFolderObj ? new Set(activeFolderObj.rooms) : undefined;
  const activeSpace = activeSpaceId ? spaces.find((space) => space.id === activeSpaceId) : undefined;
  const spaceRoomSet = activeSpace ? new Set(activeSpace.childIds) : undefined;
  const matchingRooms = roomList.filter((room) => {
    if (view === "group" && room.direct) return false;
    if (view === "direct" && !room.direct) return false;
    if (spaceRoomSet && !spaceRoomSet.has(room.id)) return false;
    if (folderRoomSet && !folderRoomSet.has(room.id)) return false;
    const isArchived = !room.invited && archivedSet.has(room.id);
    if (view === "recent" && activityFilter === "archived") {
      if (!isArchived) return false;
    } else if (isArchived) {
      return false;
    }
    if (view === "recent" && activityFilter === "invites" && !room.invited) return false;
    if (view === "recent" && activityFilter === "unread" && (room.invited || (!room.markedUnread && room.unread < 1))) return false;
    return contains(room.name) || Boolean(room.direct && (contains(room.direct) || contains(room.directName ?? "")));
  });
  const primary = directChats(matchingRooms);
  const unreadView = view === "recent" && activityFilter === "unread";
  const rooms = matchingRooms.filter((room) => !room.direct)
    .concat(Array.from(primary.values(), (histories) => {
      const marked = unreadView ? histories.find((room) => room.markedUnread) : undefined;
      return directChatActivity(marked ?? histories[0], histories);
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name, "de"));
  const localContacts = directChats(roomList);
  const nameCounts = new Map<string, number>();
  for (const [room] of localContacts.values()) {
    const label = room.name.toLocaleLowerCase("de");
    nameCounts.set(label, (nameCounts.get(label) ?? 0) + 1);
  }
  const showIdentity = (room: Conversation) =>
    Boolean(room.direct && (nameCounts.get(room.name.toLocaleLowerCase("de")) ?? 0) > 1);
  const contacts = new Map<string, Contact>(Array.from(localContacts, ([id, [room]]) => [
    id, { id, name: room.directName || id, avatarUrl: room.avatarUrl, accountId: room.accountId },
  ]));
  for (const contact of directory) contacts.set(contact.id, contact);
  const matched = Array.from(contacts.values()).filter((person) =>
    directory.some((match) => match.id === person.id) || contains(person.name) || contains(person.id))
    .sort((a, b) => a.name.localeCompare(b.name, "de"));
  const nav = element("rooms");
  const people = element("contact-list");
  nav.hidden = contactsView;
  people.hidden = !contactsView;
  const heading = element("rooms-label");
  const empty = element("sidebar-empty");
  const length = contactsView ? matched.length : rooms.length;
  heading.hidden = !contactsView || length === 0;
  heading.textContent = contactsView ? (directory.length ? "Kontakte und Suchtreffer" : "Direktkontakte") :
    view === "group" ? "Gruppenräume" : "Unterhaltungen";
  empty.hidden = length > 0;
  empty.textContent = term ? "Keine passenden Einträge." : contactsView ?
    "Suche auf deinem Homeserver oder starte einen Direktchat." : view === "group" ?
      "Hier erscheinen deine Gruppenräume." : activityFilter === "invites" ? "Keine offenen Einladungen." :
        activityFilter === "archived" ? "Keine archivierten Unterhaltungen." :
          activityFilter === "unread" ? "Keine ungelesenen Unterhaltungen." : "Hier erscheinen deine Unterhaltungen.";

  const signature = contactsView ? JSON.stringify([view, registry.accountFilter, matched]) : JSON.stringify([
    view, activityFilter, activeSpaceId, state.activeFolder ?? "", registry.accountFilter, state.selected,
    rooms.map((room) => [
      room.id, room.name, room.accountId, room.direct, showIdentity(room), room.invited, room.favorite,
      pinnedSet.has(room.id), archivedSet.has(room.id), room.updatedAt, room.unread, room.markedUnread,
      roomCaption(room, Boolean(state.drafts[room.id]?.text)),
    ]),
  ]);
  if (sidebarRevision === signature) return;
  sidebarRevision = signature;
  if (contactsView) {
    people.replaceChildren(...matched.map((person) => {
      const button = contactRow(person, (u) => loadAvatar(u, person.accountId));
      button.onclick = () => {
        const existing = directChats(roomList).get(person.id)?.[0];
        if (existing) {
          void select(existing.id).catch(() => status("Raumauswahl konnte nicht gespeichert werden."));
          return;
        }
        setComposeMode("direct");
        element<HTMLInputElement>("invitee").value = person.id;
        element<HTMLDialogElement>("create-dialog").showModal();
        focusCompose();
      };
      return button;
    }));
    return;
  }
  const focused = (document.activeElement as HTMLElement)?.dataset.roomId;
  const sections = [
    { label: "Angepinnt", rooms: rooms.filter((room) => !room.invited && pinnedSet.has(room.id)) },
    { label: "Einladungen", rooms: rooms.filter((room) => room.invited) },
    { label: "Favoriten", rooms: rooms.filter((room) => !room.invited && !pinnedSet.has(room.id) && room.favorite) },
    { label: view === "group" ? "Gruppenräume" : activityFilter === "archived" ? "Archiv" : "Unterhaltungen",
      rooms: rooms.filter((room) => !room.invited && !pinnedSet.has(room.id) && !room.favorite) },
  ];
  let restoreFocus: HTMLButtonElement | undefined;
  nav.replaceChildren(...sections.flatMap(({ label, rooms }) => {
    if (!rooms.length) return [];
    const section = document.createElement("section");
    section.className = "room-list-section";
    section.setAttribute("aria-label", label);
    const heading = document.createElement("h2");
    heading.className = "list-label";
    heading.textContent = label;
    section.append(heading, ...rooms.map((room) => {
      const active = room.id === state.selected || Boolean(room.direct && room.direct === selected?.direct);
      const accountBadge = registry.activeCount >= 2 && registry.accountFilter === "all" ? room.accountId : undefined;
      const button = roomRow(room, active, Boolean(state.drafts[room.id]?.text), showIdentity(room),
        (u) => loadAvatar(u, room.accountId), accountBadge);
      button.onclick = () => void select(room.id).catch(() => status("Raumauswahl konnte nicht gespeichert werden."));
      if (room.id === focused) restoreFocus = button;
      return button;
    }));
    return [section];
  }));
  restoreFocus?.focus({ preventScroll: true });
}

function renderHistorySearch(term: string) {
  const roomSelect = element<HTMLSelectElement>("search-room");
  const prevRoom = roomSelect.value;
  roomSelect.replaceChildren(
    new Option("Alle Räume", ""),
    ...roomList.map((r) => new Option(r.name, r.id)),
  );
  roomSelect.value = roomList.some((r) => r.id === prevRoom) ? prevRoom : "";
  const senderFilter = element<HTMLInputElement>("search-sender").value;
  const mediaOnly = element<HTMLInputElement>("search-media-only").checked;
  element("search-stats").textContent = `${searchIndex.size} Nachrichten verschlüsselt indexiert`;
  const results = searchIndex.query(term, {
    roomId: roomSelect.value || undefined,
    sender: senderFilter || undefined,
    mediaOnly,
  }, 80);
  element("rooms").hidden = element("contact-list").hidden = true;
  element("rooms-label").hidden = false;
  element("rooms-label").textContent = "Verschlüsselter Suchindex";
  const empty = element("sidebar-empty");
  empty.hidden = results.length > 0;
  empty.textContent = (term || senderFilter || roomSelect.value || mediaOnly)
    ? "Keine passenden Nachrichten."
    : "Suche in geladenen und lokal indexierten Nachrichten.";
  const signature = JSON.stringify([view, term, roomSelect.value, senderFilter, mediaOnly, searchIndex.size,
    results.map((m) => [m.roomId, m.eventId, m.snippet])]);
  if (sidebarRevision === signature) return;
  sidebarRevision = signature;
  element("history-search-results").replaceChildren(...results.map((match) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "entry search-result";
    const label = document.createElement("strong");
    label.textContent = `${match.roomName} · ${match.senderName}`;
    const sample = document.createElement("span");
    sample.textContent = match.snippet;
    button.append(label, sample);
    button.onclick = () => {
      void select(match.roomId).then(() => {
        if (!timeline.focusMessage(match.eventId)) {
          status(`Treffer aus dem lokalen Index (${new Date(match.timestamp).toLocaleString("de")}).`);
        }
      }).catch(() => status("Raumauswahl konnte nicht gespeichert werden."));
    };
    return button;
  }));
}

function draft(): RoomDraft | undefined {
  return state.selected ? state.drafts[state.selected] ??= { text: "", markdown: true } : undefined;
}

function senderName(message: Message): string {
  return registry.hasAccount(message.sender) ? "Du" : message.senderName ||
    message.sender.replace(/^@/, "").split(":")[0] || "Unbekannt";
}

function excerpt(message?: Message): string {
  if (!message) return "Bezugsnachricht nicht geladen";
  if (message.missingKeys) return "Verschlüsselte Nachricht";
  return message.attachment?.name || message.body.replace(/\s+/gu, " ").trim().slice(0, 140) || "Nachricht";
}

function reply(room: string, message: Message) {
  const current = draft();
  if (selected?.id !== room || !selected.canSend || !current || current.pending || current.editing || busy) return;
  current.replyTo = message.id;
  updateControls();
  element("draft").focus();
  void persist().catch(() => status("Entwurf konnte nicht gespeichert werden."));
}

function beginEdit(room: string, message: Message) {
  const current = draft();
  if (selected?.id !== room || !selected.canSend || !message.canEdit ||
      !current || current.pending || current.editing || busy) return;
  current.editing = { event: message.id, text: message.body, markdown: Boolean(message.html) };
  allowFile = false;
  loadComposer(current);
  updateControls();
  element("draft").focus();
  void persist().catch(() => status("Bearbeitung konnte nicht gespeichert werden."));
}

async function removeMessage(room: string, message: Message) {
  const current = draft();
  const key = JSON.stringify([room, message.id]);
  if (selected?.id !== room || !selected.canSend || !message.canRemove ||
      current?.pending || current?.editing || busy || removing.has(key)) return;
  if (!window.confirm("Diese Nachricht aus der Unterhaltung entfernen? Die Aktion ist endgültig.")) return;
  const transactions = state.redactions ??= {};
  const transaction = transactions[key] ??= crypto.randomUUID();
  removing.add(key);
  updateControls();
  try {
    await persist();
    await registry.connectorForRoom(room).removeMessage(room, message.id, transaction);
    delete transactions[key];
    await persist();
    if (state.selected === room) status("Nachricht entfernt.");
  } catch {
    transactions[key] = transaction;
    if (state.selected === room) status("Entfernen konnte nicht bestätigt werden. Versuche es erneut.");
  } finally {
    removing.delete(key);
    updateControls();
  }
}

function renderSlashMenu(text: string) {
  const menu = element("slash-menu");
  const matches = matchingSlashCommands(text, state.preferences?.slashSnippets ?? []);
  menu.hidden = !matches.length;
  if (!matches.length) {
    slashIndex = 0;
    return;
  }
  if (slashIndex >= matches.length) slashIndex = 0;
  menu.replaceChildren(...matches.map((cmd, idx) => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", String(idx === slashIndex));
    const name = document.createElement("strong");
    name.textContent = `/${cmd.trigger}`;
    const desc = document.createElement("span");
    desc.textContent = cmd.description;
    button.append(name, desc);
    button.onclick = () => {
      const draftEl = element<HTMLTextAreaElement>("draft");
      draftEl.value = `/${cmd.trigger} `;
      draftEl.focus();
      edit();
    };
    return button;
  }));
}

function renderMentionMenu(text: string, cursor: number) {
  const menu = element("mention-menu");
  const room = selected;
  const selfId = room ? registry.connectorForRoom(room.id).account : connector.account;
  const match = room?.members?.length && element("slash-menu").hidden
    ? matchingMentions(text, cursor, room.members, selfId)
    : undefined;
  menu.hidden = !match;
  if (!match) {
    mentionIndex = 0;
    return;
  }
  if (mentionIndex >= match.items.length) mentionIndex = 0;
  menu.replaceChildren(...match.items.map((member, idx) => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", String(idx === mentionIndex));
    const name = document.createElement("strong");
    name.textContent = member.displayName || member.userId;
    const id = document.createElement("span");
    id.textContent = member.userId;
    button.append(name, id);
    button.onclick = () => {
      const draftEl = element<HTMLTextAreaElement>("draft");
      const label = `@${member.displayName || member.userId} `;
      const currentCursor = draftEl.selectionStart;
      draftEl.setRangeText(label, match.start, currentCursor, "end");
      draftEl.focus();
      menu.hidden = true;
      edit();
    };
    return button;
  }));
}

function loadComposer(current?: RoomDraft) {
  const active = current?.editing ?? current;
  const draftEl = element<HTMLTextAreaElement>("draft");
  draftEl.value = active?.text ?? "";
  element<HTMLInputElement>("markdown").checked = active?.markdown ?? true;
  element<HTMLInputElement>("file-caption").value = current?.pending?.caption ?? current?.fileCaption ?? "";
  renderSlashMenu(active?.text ?? "");
  renderMentionMenu("", 0);
  updatePreview();
}

function edit() {
  const saved = draft();
  const current = saved?.editing ?? saved;
  if (!current) return;
  const hadDraft = Boolean(current.text);
  const draftEl = element<HTMLTextAreaElement>("draft");
  current.text = draftEl.value;
  current.markdown = element<HTMLInputElement>("markdown").checked;
  if (allowFile) {
    allowFile = false;
    status("");
  }
  renderSlashMenu(current.text);
  renderMentionMenu(current.text, draftEl.selectionStart);
  updatePreview();
  updateControls();
  if (!saved?.editing && hadDraft !== Boolean(current.text)) renderSidebar();
  const roomOwner = selected ? registry.connectorForRoom(selected.id) : connector;
  if (!saved?.editing && roomOwner.ready && selected?.canSend && state.preferences?.sendTyping !== false) {
    const typingRoom = selected.id;
    if (current.text.trim()) {
      const now = Date.now();
      if (lastTypingRoom !== typingRoom || now - lastTypingAt > 4000) {
        lastTypingRoom = typingRoom;
        lastTypingAt = now;
        void roomOwner.sendTyping?.(typingRoom, true);
      }
      if (typingStopTimer !== undefined) clearTimeout(typingStopTimer);
      typingStopTimer = window.setTimeout(() => {
        typingStopTimer = undefined;
        if (lastTypingRoom) void registry.connectorForRoom(lastTypingRoom).sendTyping?.(lastTypingRoom, false);
        lastTypingRoom = "";
        lastTypingAt = 0;
      }, 4200);
    } else if (lastTypingRoom === typingRoom) {
      if (typingStopTimer !== undefined) {
        clearTimeout(typingStopTimer);
        typingStopTimer = undefined;
      }
      lastTypingRoom = "";
      lastTypingAt = 0;
      void roomOwner.sendTyping?.(typingRoom, false);
    }
  }
  scheduleDraftWrite();
}

function updatePreview() {
  const preview = element("preview");
  const saved = draft();
  const current = saved?.editing ?? saved;
  if (preview.hidden || !current) return;
  if (current.markdown) {
    preview.innerHTML = format(current.text);
    decorateCode(preview);
  } else {
    preview.textContent = current.text;
  }
  preview.classList.toggle("formatted", current.markdown);
}

async function select(room: string) {
  const opening = room !== state.selected;
  state.selected = room;
  const owner = registry.connectorForRoom(room);
  if (owner.ready) owner.ensureRoomMembers(room);
  render();
  if (opening && selected?.markedUnread) void setUnread(selected, false);
  await persist();
}

async function setUnread(room: Conversation, unread: boolean) {
  const owner = registry.connectorForRoom(room.id);
  if (!owner.ready || room.invited || changingUnread.has(room.id)) return;
  changingUnread.add(room.id);
  updateControls();
  try {
    await owner.setMarkedUnread(room.id, unread);
  } catch {
    if (state.selected === room.id) status("Ungelesen-Markierung konnte nicht geändert werden.");
  } finally {
    changingUnread.delete(room.id);
    updateControls();
  }
}

function loadAvatar(mxcUrl: string, accountId?: string): Promise<string | undefined> {
  const owner = registry.connectorForAccount(accountId);
  return loadCachedImageUrl(`avatar:${owner.account}:${mxcUrl}`,
    () => owner.fetchAvatar?.(mxcUrl) ?? Promise.resolve(undefined));
}

function updateJumpBottom() {
  const button = element("jump-bottom");
  const scroller = element("timeline");
  if (!button || !scroller) return;
  const scrolledUp = Boolean(selected) && (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 160);
  button.hidden = !scrolledUp;
}

function openEmojiPicker(anchor: HTMLElement, onSelect: (emoji: string) => void) {
  const picker = element("emoji-picker");
  element("message-context-menu").hidden = true;
  picker.replaceChildren(...quickEmojis.map((emoji) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = emoji;
    button.onclick = () => {
      picker.hidden = true;
      onSelect(emoji);
    };
    return button;
  }));
  picker.hidden = false;
  const rect = anchor.getBoundingClientRect();
  const top = Math.max(8, Math.min(window.innerHeight - 60, rect.top > 72 ? rect.top - 48 : rect.bottom + 6));
  const left = Math.max(8, Math.min(window.innerWidth - 280, rect.left));
  picker.style.top = `${top}px`;
  picker.style.left = `${left}px`;
}

function openContextMenu(room: string, message: Message, event: MouseEvent) {
  const menu = element("message-context-menu");
  element("emoji-picker").hidden = true;
  const items: Array<{ label: string; danger?: boolean; run: () => void }> = [];
  const owner: Connector = registry.connectorForRoom(room);
  const conv = roomList.find((r) => r.id === room);
  if (message.canReply) items.push({ label: "Antworten", run: () => reply(room, message) });
  if (message.canReply && owner.sendThreadReply) {
    items.push({ label: "Im Thread antworten", run: () => openThread(room, message) });
  }
  if (message.canReply && (connector as Connector).toggleReaction) {
    items.push({
      label: "Reagieren",
      run: () => openEmojiPicker(menu, (emoji) => void toggleReaction(room, message.id, emoji)),
    });
  }
  if (conv?.canPin && owner.togglePin) {
    const pinned = Boolean(conv.pinnedEventIds?.includes(message.id));
    items.push({
      label: pinned ? "Anpinnung lösen" : "Anpinnen",
      run: () => void owner.togglePin?.(room, message.id)
        .then(() => status(pinned ? "Nachricht gelöst." : "Nachricht angepinnt."))
        .catch(() => status("Anpinnung konnte nicht geändert werden.")),
    });
  }
  if (!message.missingKeys && message.body) {
    items.push({
      label: "Weiterleiten",
      run: () => openForwardDialog(room, message),
    });
    items.push({
      label: "Kopieren",
      run: () => void platform.copy(message.body).then(() => status("Nachricht kopiert."))
        .catch(() => status("Kopieren fehlgeschlagen.")),
    });
  }
  if (message.canEdit) items.push({ label: "Bearbeiten", run: () => beginEdit(room, message) });
  if (message.canRemove) items.push({ label: "Entfernen", danger: true, run: () => void removeMessage(room, message) });
  if (!items.length) return;
  menu.replaceChildren(...items.map(({ label, danger, run }) => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "menuitem");
    if (danger) button.className = "danger";
    button.textContent = label;
    button.onclick = () => {
      menu.hidden = true;
      run();
    };
    return button;
  }));
  menu.hidden = false;
  menu.style.left = `${Math.max(8, Math.min(window.innerWidth - 190, event.clientX))}px`;
  menu.style.top = `${Math.max(8, Math.min(window.innerHeight - 200, event.clientY))}px`;
}

async function toggleReaction(room: string, messageId: string, emoji: string) {
  try {
    await registry.connectorForRoom(room).toggleReaction?.(room, messageId, emoji);
  } catch {
    if (state.selected === room) status("Reaktion konnte nicht gesendet werden.");
  }
}

function renderAccountSwitcher() {
  const host = element("account-switcher");
  const accounts = registry.accounts();
  host.hidden = accounts.length < 2;
  if (accounts.length < 2) return;
  const items = [{ id: "all", label: "Alle Konten" }, ...accounts.map((acc) => ({
    id: acc.userId, label: acc.userId.replace(/^@/, "").split(":")[0] || acc.userId,
  }))];
  host.replaceChildren(...items.map((item) => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-pressed", String(registry.accountFilter === item.id));
    button.textContent = item.label;
    button.onclick = () => {
      registry.accountFilter = item.id;
      render();
    };
    return button;
  }));
}

function render() {
  const fresh = registry.anyReady();
  if (connector.ready && !profileSynced) {
    profileSynced = true;
    void connector.profile?.().then((info) => {
      accountAvatarUrl = info.avatarUrl;
      setAvatar(element("account-avatar"), info.displayName || connector.account, connector.account, accountAvatarUrl, (u) => loadAvatar(u));
    }).catch(() => {});
  }
  renderAccountSwitcher();
  roomList = (fresh ? registry.conversations() : timelineCache.rooms.slice()).sort((a, b) =>
    Number(b.invited) - Number(a.invited) || b.updatedAt - a.updatedAt || a.name.localeCompare(b.name, "de"));
  if (fresh) timelineCache.remember(roomList, state.selected);
  searchIndex.ingest(roomList, fresh);
  selected = roomList.find((room) => room.id === state.selected);
  const roomOwner = selected ? registry.connectorForRoom(selected.id) : connector;
  const trustNotice = element("device-trust-notice");
  const changedIdentity = roomOwner.changedIdentityIn(selected?.id);
  const trustMessage = changedIdentity ? "Die Kontosignatur von " + changedIdentity + " hat sich geändert." :
    roomOwner.deviceNeedsVerification ? "Dieses Gerät muss verifiziert werden, um neue Raumschlüssel zu erhalten." : "";
  if (trustNotice.firstElementChild!.textContent !== trustMessage) trustNotice.firstElementChild!.textContent = trustMessage;
  trustNotice.hidden = !trustMessage;
  renderSidebar();
  element("sync").textContent = fresh ? "Verbunden" : roomList.length ? "Offline · gespeicherter Verlauf" : "Synchronisiere …";
  element("sync").dataset.connected = String(fresh);
  element("chat-head").hidden = !selected;
  element("chat-empty").hidden = Boolean(selected || (state.selected && !fresh));
  element("timeline").hidden = !selected;
  element("room-title").textContent = selected?.name ?? "Unterhaltungen";
  if (selected) setAvatar(element("room-avatar"), selected.name, selected.id, selected.avatarUrl, (u) => loadAvatar(u, selected?.accountId));
  const typing = selected?.typingNames ?? [];
  const typingNode = element("typing-indicator");
  typingNode.hidden = !typing.length;
  typingNode.textContent = typing.length === 1 ? `${typing[0]} schreibt …` :
    typing.length > 1 ? `${typing.join(", ")} schreiben …` : "";
  element("room-members").textContent = selected ? selected.direct ? "Direktchat" : `${selected.memberCount} Personen` : "";
  element("direct-user").textContent = selected?.direct ?? "";
  renderDirectHistories();
  element("encryption").textContent = selected?.canSend
    ? selected.unencrypted ? "Unverschlüsselt · Klartext freigegeben" : "Ende-zu-Ende-verschlüsselt"
    : selected?.invited ? "Einladung" : selected ? fresh ?
      selected.unsupportedEncryption ? "Unbekannte Raumverschlüsselung · Lesemodus" :
      selected.unencrypted ? "Unverschlüsselt · Lesemodus" : "Lesemodus" :
      "Gespeicherter Verlauf" : "";
  element("unverified-mode-warning").hidden = !(fresh && state.preferences?.allowUnverifiedDevices);
  const unencryptedWarning = element("unencrypted-room-warning");
  const showUnencryptedWarning = Boolean(fresh && selected && !selected.invited && selected.unencrypted);
  unencryptedWarning.hidden = !showUnencryptedWarning;
  if (showUnencryptedWarning && selected) {
    const unlocked = roomOwner.isPlaintextUnlocked(selected.id);
    const title = unlocked
      ? "WARNUNG: Unverschlüsselter Raum · Klartext-Senden aktiv"
      : "WARNUNG: Unverschlüsselter Raum (Klartext)";
    const text = unlocked
      ? "Nachrichten in diesem Raum werden unverschlüsselt gesendet. Dateianhänge bleiben zum Schutz gesperrt."
      : "Dieser Raum ist nicht Ende-zu-Ende-verschlüsselt. Nachrichten sind für den Homeserver und Dritte im Klartext sichtbar. Das Senden ist standardmäßig gesperrt.";
    if (element("unencrypted-room-title").textContent !== title) element("unencrypted-room-title").textContent = title;
    if (element("unencrypted-room-text").textContent !== text) element("unencrypted-room-text").textContent = text;
    element("unlock-plaintext").hidden = unlocked;
    element("lock-plaintext").hidden = !unlocked;
  }
  element("join").hidden = !selected?.invited;
  if (state.selected !== visibleRoom) {
    visibleRoom = state.selected;
    const current = draft();
    allowFile = false;
    mentionIndex = 0;
    activeThread = undefined;
    resetVoiceRecorder();
    element("member-panel").hidden = true;
    element("toggle-members").setAttribute("aria-expanded", "false");
    element("thread-panel").hidden = true;
    element<HTMLDetailsElement>("room-actions").open = false;
    element<HTMLDetailsElement>("folder-assign").open = false;
    element<HTMLDetailsElement>("invite-member").open = false;
    element<HTMLDetailsElement>("direct-histories").open = false;
    element<HTMLFormElement>("invite-member-form").reset();
    status(current?.pending ? "Wartend · Wiederholung verfügbar" : "");
    loadComposer(current);
  }
  renderPinnedBar();
  renderCallPanel(fresh);
  if (!element("member-panel").hidden) renderMemberPanel();
  if (!element("thread-panel").hidden) renderThreadPanel();
  element("missing-room-keys").hidden = !fresh || !selected?.messages.some((message) => message.missingKeys && !message.trustIssue);
  timeline.set(selected?.id, selected?.messages, selected?.readPosition, fresh);
  updateNotifications(fresh);
  updateControls();
}

let lastAudioDevicesCallId = "";

function renderCallPanel(fresh: boolean) {
  const canStartCall = Boolean(fresh && selected && !selected.invited && !selected.unencrypted);
  element("start-audio-call").hidden = !canStartCall;
  element("start-video-call").hidden = !canStartCall;
  const callOwner = registry.activeCallConnector();
  const call = callOwner?.activeCall();
  const panel = element("call-panel");
  panel.hidden = !call;
  if (!call || !callOwner) {
    lastAudioDevicesCallId = "";
    const remoteVid = element<HTMLVideoElement>("call-remote-video");
    const localVid = element<HTMLVideoElement>("call-local-video");
    remoteVid.srcObject = null;
    localVid.srcObject = null;
    return;
  }
  const roomName = roomList.find((r) => r.id === call.roomId)?.name || call.roomId;
  const phaseLabel = call.phase === "ringing"
    ? call.direction === "incoming" ? `Eingehender Anruf (${call.peerName || roomName})` : `Klingelt (${roomName}) …`
    : call.phase === "connecting" ? `Verbinde (${roomName}) …`
    : call.phase === "connected" ? `Verbunden · ${roomName}` : (call.error || "Anruf beendet");
  element("call-status-label").textContent = phaseLabel;
  element("call-participants").textContent = call.participants.length > 1
    ? `${call.participants.length} Teilnehmende` : "";
  const incomingRinging = call.direction === "incoming" && call.phase === "ringing";
  element("call-accept").hidden = !incomingRinging;
  element("call-reject").hidden = !incomingRinging;
  element("call-hangup").hidden = incomingRinging || call.phase === "ended";
  element("call-toggle-mic").hidden = incomingRinging || call.phase === "ended";
  element("call-toggle-mic").textContent = call.mutedAudio ? "Mikrofon aktivieren" : "Mikrofon stumm";
  element("call-toggle-cam").hidden = incomingRinging || call.phase === "ended" || (call.kind !== "video" && !call.screenSharing);
  element("call-toggle-cam").textContent = call.mutedVideo ? "Kamera ein" : "Kamera aus";
  element("call-toggle-screen").hidden = incomingRinging || call.phase === "ended";
  element("call-toggle-screen").textContent = call.screenSharing ? "Freigabe beenden" : "Bildschirm teilen";
  const streams = callOwner.callStreams();
  const remoteVid = element<HTMLVideoElement>("call-remote-video");
  const localVid = element<HTMLVideoElement>("call-local-video");
  if (streams.remote && remoteVid.srcObject !== streams.remote) remoteVid.srcObject = streams.remote;
  if (streams.local && localVid.srcObject !== streams.local) localVid.srcObject = streams.local;
  const hasVideo = call.kind === "video" || call.screenSharing ||
    Boolean(streams.remote?.getVideoTracks().length || streams.local?.getVideoTracks().length);
  element("call-videos").hidden = !hasVideo;
  const audioSelect = element<HTMLSelectElement>("call-audio-input");
  audioSelect.hidden = incomingRinging || call.phase === "ended";
  if (!audioSelect.hidden && lastAudioDevicesCallId !== call.callId) {
    lastAudioDevicesCallId = call.callId;
    void callOwner.listAudioInputs().then((devices) => {
      audioSelect.replaceChildren(...devices.map((d) => new Option(d.label, d.deviceId)));
      audioSelect.hidden = !devices.length;
    }).catch(() => {});
  }
}

function renderPinnedBar() {
  const bar = element("pinned-bar");
  const pinnedIds = selected?.pinnedEventIds ?? [];
  const latestId = pinnedIds[pinnedIds.length - 1];
  bar.hidden = !selected || !latestId;
  if (bar.hidden || !selected || !latestId) return;
  const pinnedMsg = selected.messages.find((m) => m.id === latestId);
  const countPrefix = pinnedIds.length > 1 ? `(${pinnedIds.length}) ` : "";
  element("pinned-text").textContent = pinnedMsg
    ? `${countPrefix}${senderName(pinnedMsg)}: ${excerpt(pinnedMsg)}`
    : `${countPrefix}Nachricht angepinnt`;
  element("pinned-unpin").hidden = !selected.canPin;
}

function renderMemberPanel() {
  const panel = element("member-panel");
  const room = selected;
  if (!room) {
    panel.hidden = true;
    element("toggle-members").setAttribute("aria-expanded", "false");
    return;
  }
  const topic = element("member-topic");
  topic.hidden = !room.topic;
  topic.textContent = room.topic ?? "";
  const owner = registry.connectorForRoom(room.id);
  const list = element("member-list");
  const roleLabel = { admin: "Admin", mod: "Mod", member: "Mitglied" } as const;
  list.replaceChildren(...(room.members ?? []).map((member) => {
    const li = document.createElement("li");
    const info = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = member.displayName;
    const idSpan = document.createElement("span");
    idSpan.textContent = member.userId;
    info.append(strong, idSpan);
    const badge = document.createElement("span");
    badge.className = "member-role";
    badge.textContent = roleLabel[member.role];
    li.append(info, badge);
    if (room.canManageMembers && member.userId !== owner.account && member.role !== "admin") {
      const actions = document.createElement("div");
      actions.className = "member-actions";
      if (owner.setMemberPowerLevel) {
        const modBtn = document.createElement("button");
        modBtn.type = "button";
        const isMod = member.powerLevel >= 50;
        modBtn.textContent = isMod ? "Mod entziehen" : "Zum Mod";
        modBtn.onclick = () => void owner.setMemberPowerLevel?.(room.id, member.userId, isMod ? 0 : 50)
          .catch(() => status("Berechtigung konnte nicht geändert werden."));
        actions.append(modBtn);
      }
      if (owner.kickMember) {
        const kickBtn = document.createElement("button");
        kickBtn.type = "button";
        kickBtn.className = "danger";
        kickBtn.textContent = "Entfernen";
        kickBtn.onclick = () => void owner.kickMember?.(room.id, member.userId)
          .catch(() => status("Mitglied konnte nicht entfernt werden."));
        actions.append(kickBtn);
      }
      if (actions.childElementCount) li.append(actions);
    }
    return li;
  }));
}

function openThread(room: string, message: Message) {
  const rootId = message.threadRootId ?? message.id;
  activeThread = { room, rootId };
  element("member-panel").hidden = true;
  element("toggle-members").setAttribute("aria-expanded", "false");
  element("thread-panel").hidden = false;
  renderThreadPanel();
  element<HTMLInputElement>("thread-draft").focus();
}

function renderThreadPanel() {
  const panel = element("thread-panel");
  if (!activeThread || activeThread.room !== selected?.id) {
    panel.hidden = true;
    return;
  }
  const { room, rootId } = activeThread;
  const rootMsg = selected.messages.find((m) => m.id === rootId);
  const owner: Connector = registry.connectorForRoom(room);
  const replies = owner.threadMessages?.(room, rootId) ?? [];
  const entries = rootMsg ? [rootMsg, ...replies.filter((r) => r.id !== rootId)] : replies;
  element("thread-messages").replaceChildren(...entries.map((entry) => {
    const item = document.createElement("div");
    item.className = "thread-entry";
    const meta = document.createElement("header");
    const author = document.createElement("strong");
    author.textContent = senderName(entry);
    const time = document.createElement("time");
    time.textContent = clockLabel.format(entry.timestamp);
    meta.append(author, time);
    const body = document.createElement("div");
    body.className = "message-body";
    body.textContent = entry.missingKeys ? "Entschlüsselung nicht möglich." : entry.body;
    item.append(meta, body);
    return item;
  }));
  element("thread-form").hidden = !selected.canSend || !owner.sendThreadReply;
}

function openForwardDialog(sourceRoom: string, message: Message) {
  const dialog = element<HTMLDialogElement>("forward-dialog");
  element("forward-preview").textContent = `${senderName(message)}: ${excerpt(message)}`;
  const targets = roomList.filter((room) => !room.invited && room.canSend && room.id !== sourceRoom);
  const container = element("forward-targets");
  if (!targets.length) {
    const empty = document.createElement("p");
    empty.className = "setting-hint";
    empty.textContent = "Keine weiteren beschreibbaren Räume verfügbar.";
    container.replaceChildren(empty);
  } else {
    container.replaceChildren(...targets.map((target) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = target.name;
      btn.onclick = () => {
        dialog.close();
        const op: Operation = {
          id: crypto.randomUUID(),
          room: target.id,
          text: message.body,
          markdown: Boolean(message.html),
          asFile: false,
        };
        void registry.connectorForRoom(target.id).send(op, persist)
          .then(() => status(`An „${target.name}“ weitergeleitet.`))
          .catch(() => status("Weiterleiten fehlgeschlagen."));
      };
      return btn;
    }));
  }
  dialog.showModal();
}

function updateNotifications(fresh: boolean) {
  notificationTracker.update(
    fresh, roomList, state.mutedRooms ?? [], registry.readyAccounts(),
    state.preferences ?? defaultPreferences, platform,
  );
}

function renderDirectHistories() {
  const histories = selected?.direct ? directChats(roomList).get(selected.direct) ?? [] : [];
  const menu = element<HTMLDetailsElement>("direct-histories");
  menu.hidden = histories.length < 2;
  const alternatives = histories.filter((room) => room.id !== selected?.id);
  const revision = JSON.stringify([histories[0]?.id, alternatives.map((room) =>
    [room.id, room.updatedAt, room.invited, room.unread, room.markedUnread,
      roomCaption(room, Boolean(state.drafts[room.id]?.text))])]);
  if (revision === historiesRevision) return;
  historiesRevision = revision;
  element("direct-history-list").replaceChildren(...alternatives.map((room) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.historyRoom = room.id;
    const label = document.createElement("strong");
    label.textContent = room === histories[0] ? "Aktueller Direktchat" : room.invited ? "Einladung" : "Weiterer Verlauf";
    const details = document.createElement("span");
    const time = room.updatedAt > 0 ? new Date(room.updatedAt).toLocaleString("de") + " · " : "";
    const activity = room.unread > 0 ? ` · ${room.unread} ungelesene Benachrichtigungen` :
      room.markedUnread ? " · Als ungelesen markiert" : "";
    details.textContent = time + roomCaption(room, Boolean(state.drafts[room.id]?.text)) + activity;
    button.append(label, details);
    button.onclick = () => void select(room.id).catch(() => status("Raumauswahl konnte nicht gespeichert werden."));
    return button;
  }));
}

function resetVoiceRecorder() {
  if (voiceTimerId !== undefined) {
    clearInterval(voiceTimerId);
    voiceTimerId = undefined;
  }
  voiceRecorder.cancel();
  const bar = document.getElementById("voice-recorder-bar");
  const preview = document.getElementById("voice-preview") as HTMLAudioElement | null;
  if (preview) {
    preview.pause();
    preview.removeAttribute("src");
    preview.hidden = true;
  }
  if (bar) bar.hidden = true;
}

function syncVoiceRecorderUi() {
  const bar = element("voice-recorder-bar");
  const preview = element<HTMLAudioElement>("voice-preview");
  const pauseBtn = element<HTMLButtonElement>("voice-pause");
  const stopBtn = element<HTMLButtonElement>("voice-stop");
  const sendBtn = element<HTMLButtonElement>("voice-send");
  const timer = element("voice-timer");
  const mode = voiceRecorder.status;
  bar.hidden = mode === "idle";
  if (mode === "idle") return;
  timer.textContent = formatAudioDuration(voiceRecorder.currentDurationMs());
  if (mode === "recording" || mode === "paused") {
    preview.hidden = true;
    pauseBtn.hidden = false;
    pauseBtn.textContent = mode === "paused" ? "Fortsetzen" : "Pausieren";
    stopBtn.hidden = false;
    sendBtn.hidden = false;
    sendBtn.disabled = false;
  } else if (mode === "recorded") {
    const result = voiceRecorder.recordingResult();
    if (result) {
      preview.src = result.previewUrl;
      preview.hidden = false;
    }
    pauseBtn.hidden = true;
    stopBtn.hidden = true;
    sendBtn.hidden = false;
    sendBtn.disabled = false;
  }
}

function updateControls() {
  const room = selected;
  const ownerReady = room ? registry.connectorForRoom(room.id).ready : registry.anyReady();
  const favorite = element<HTMLButtonElement>("favorite");
  favorite.hidden = !ownerReady || !room || room.invited;
  favorite.disabled = Boolean(room && changingFavorite.has(room.id));
  favorite.textContent = room?.favorite ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen";
  const pin = element<HTMLButtonElement>("pin-room");
  pin.hidden = !room || room.invited;
  pin.textContent = room && (state.pinnedRooms ?? []).includes(room.id) ? "Aus Angepinnt lösen" : "Chat anpinnen";
  const archive = element<HTMLButtonElement>("archive-room");
  archive.hidden = !room || room.invited;
  archive.textContent = room && (state.archivedRooms ?? []).includes(room.id) ? "Aus Archiv holen" : "Archivieren";
  const folderAssign = element("folder-assign");
  folderAssign.hidden = !room || room.invited;
  if (!folderAssign.hidden && room) {
    const folders = state.folders ?? [];
    element("folder-assign-list").replaceChildren(...folders.map((folder) => {
      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = folder.rooms.includes(room.id);
      box.onchange = async () => {
        if (box.checked) {
          if (!folder.rooms.includes(room.id)) folder.rooms.push(room.id);
        } else {
          folder.rooms = folder.rooms.filter((id) => id !== room.id);
        }
        await persist();
        renderSidebar();
      };
      label.append(box, document.createTextNode(folder.name));
      return label;
    }));
  }
  const current = draft();
  const active = current?.editing ?? current;
  attachmentQueue.update(room, busy || Boolean(current?.pending || current?.editing || room?.unencrypted));
  const sending = busy || attachmentQueue.busy;
  const membershipBusy = Boolean(room && changingMembership.has(room.id));
  const leave = element<HTMLButtonElement>("leave");
  leave.hidden = !room || !ownerReady;
  leave.disabled = membershipBusy || sending;
  leave.textContent = room?.invited ? "Einladung ablehnen" : "Raum verlassen";
  const mute = element<HTMLButtonElement>("mute-room");
  mute.hidden = !ownerReady || !room || room.invited;
  mute.textContent = room && (state.mutedRooms ?? []).includes(room.id) ? "Stummschaltung aufheben" : "Stummschalten";
  element<HTMLButtonElement>("join").disabled = membershipBusy || !ownerReady;
  element("invite-member").hidden = !room?.canSend || Boolean(room.direct);
  const reinvite = element<HTMLButtonElement>("reinvite-direct");
  reinvite.hidden = !room?.canSend || !room.direct || Boolean(room.directMembership);
  reinvite.disabled = membershipBusy;
  element("start-group-from-direct").hidden = !ownerReady || !room?.direct || room.invited;
  element<HTMLFormElement>("invite-member-form").querySelector("button")!.disabled = membershipBusy;
  element("load-older").hidden = !room?.canLoadOlder;
  element("history-bar").hidden = !room?.canLoadOlder;
  element<HTMLButtonElement>("load-older").disabled = !room || loadingHistory.has(room.id);
  element("mark-read").hidden = !room?.readTarget;
  element<HTMLButtonElement>("mark-read").disabled = !room || sendingReceipt.has(room.id) || changingUnread.has(room.id);
  element("mark-read-private").hidden = !room?.privateReadTarget;
  element<HTMLButtonElement>("mark-read-private").disabled = !room || sendingReceipt.has(room.id) || changingUnread.has(room.id);
  const position = element<HTMLButtonElement>("save-read-position");
  position.hidden = !room?.readPositionTarget;
  position.disabled = Boolean(room && sendingReceipt.has(room.id));
  const unread = element<HTMLButtonElement>("mark-unread");
  unread.hidden = !ownerReady || !room || room.invited;
  unread.disabled = Boolean(room && (changingUnread.has(room.id) || sendingReceipt.has(room.id)));
  unread.textContent = room?.markedUnread ? "Ungelesen-Markierung entfernen" : "Als ungelesen markieren";
  element("composer").hidden = !state.selected || Boolean(room?.invited || (!room && ownerReady));
  element("composer").classList.toggle("plaintext-active", Boolean(room?.unencrypted && room.canSend));
  element<HTMLTextAreaElement>("draft").readOnly = sending || Boolean(current?.pending);
  element<HTMLInputElement>("markdown").disabled = sending || Boolean(current?.pending);
  element<HTMLButtonElement>("record-voice").disabled = sending || !room?.canSend || Boolean(room.unencrypted || current?.pending);
  element<HTMLButtonElement>("send").disabled = sending || !room?.canSend || !active?.text.trim() || Boolean(current?.pending);
  element("send-label").textContent = current?.editing ? "Änderung speichern" : room?.unencrypted ? "Klartext senden" : "Senden";
  element<HTMLButtonElement>("retry").disabled = sending || !room?.canSend;
  element("retry").hidden = !current?.pending;
  element<HTMLButtonElement>("send-split").disabled = sending || !room?.canSend || Boolean(current?.pending);
  element("send-split").hidden = !allowFile;
  element<HTMLButtonElement>("send-file").disabled = sending || !room?.canSend || Boolean(current?.pending || room?.unencrypted);
  element("send-file").hidden = !allowFile || Boolean(room?.unencrypted);
  const lengthBadge = element("draft-length");
  const textLen = active?.text.length ?? 0;
  lengthBadge.hidden = textLen < 20_000;
  if (!lengthBadge.hidden) {
    const kb = Math.ceil(new TextEncoder().encode(active!.text).byteLength / 1024);
    lengthBadge.textContent = `${kb} KB`;
  }
  const caption = element<HTMLInputElement>("file-caption");
  element("file-caption-label").hidden = !allowFile && !current?.pending?.asFile;
  caption.disabled = sending || Boolean(current?.pending);
  const ref = current?.editing?.event ?? current?.replyTo;
  const target = ref ? room?.messages.find((message) => message.id === ref) : undefined;
  element("composer-relation").hidden = !ref;
  element("composer-relation-title").textContent = current?.editing ? "Nachricht bearbeiten" :
    target ? "Antwort an " + senderName(target) : "Antwort";
  element("composer-relation-text").textContent = excerpt(target);
  element<HTMLButtonElement>("cancel-relation").disabled = sending || Boolean(current?.pending);
  element("cancel-relation").setAttribute("aria-label", current?.editing ? "Bearbeitung abbrechen" : "Antwortbezug entfernen");
  updateMessageActions();
}

function updateMessageActions() {
  const current = draft();
  const locked = busy || attachmentQueue.busy || !selected?.canSend || Boolean(current?.pending || current?.editing);
  for (const button of element("timeline").querySelectorAll<HTMLButtonElement>(".message-action")) {
    button.disabled = locked || Boolean(button.dataset.removal && removing.has(button.dataset.removal));
  }
  updateJumpBottom();
}

async function submit(asFile?: boolean, split?: boolean) {
  const current = draft();
  const room = state.selected;
  const active = current?.editing ?? current;
  if (!current || !active || !room || busy || attachmentQueue.busy || (!current.pending && !active.text.trim())) return;
  if (!current.pending && !asFile && !current.editing) {
    const expanded = expandSlashCommand(active.text, state.preferences?.slashSnippets ?? []);
    active.text = expanded.text;
    if (expanded.markdown !== undefined) active.markdown = expanded.markdown;
  }
  const owner = registry.connectorForRoom(room);
  const splitLimit = active.markdown ? 14_000 : 32_000;
  const shouldAutoSplit = !current.pending && !asFile && !current.editing &&
    (split || (state.preferences?.longMessageMode === "split" &&
      new TextEncoder().encode(active.text).byteLength > splitLimit));
  if (shouldAutoSplit) {
    const chunks = splitLongMessage(active.text, splitLimit);
    if (chunks.length > 1) {
      busy = true;
      updateControls();
      status(`Sende ${chunks.length} Teilnachrichten …`);
      try {
        for (let index = 0; index < chunks.length; index++) {
          const partOp: Operation = {
            id: crypto.randomUUID(), room, text: chunks[index], markdown: active.markdown,
            asFile: false, replyTo: index === 0 ? current.replyTo : undefined,
          };
          current.pending = partOp;
          await persist();
          await owner.send(partOp, persist);
          delete current.pending;
          current.text = chunks.slice(index + 1).join("\n\n");
          if (index === 0) delete current.replyTo;
          await persist();
        }
        current.text = "";
        delete current.fileCaption;
        await persist();
        if (state.selected === room) {
          allowFile = false;
          loadComposer(current);
          status(`${chunks.length} Teilnachrichten gesendet`);
        }
      } catch {
        delete current.pending;
        await persist().catch(() => {});
        if (state.selected === room) {
          loadComposer(current);
          status("Teilversand fehlgeschlagen · Resttext bleibt im Entwurf erhalten");
        }
      } finally {
        busy = false;
        updateControls();
        renderSidebar();
      }
      return;
    }
  }
  const operation = current.pending ?? {
    id: crypto.randomUUID(), room, text: active.text, markdown: active.markdown, asFile: Boolean(asFile),
    replyTo: current.editing ? undefined : current.replyTo, editOf: current.editing?.event,
    caption: asFile ? current.fileCaption : undefined,
  };
  busy = true;
  current.pending = operation;
  updateControls();
  status("Wartend");
  try {
    await persist();
    if (state.selected === room) status("In Übertragung");
    await owner.send(operation, persist);
    const before = { ...current };
    if (operation.editOf) delete current.editing;
    else {
      current.text = "";
      delete current.replyTo;
      delete current.fileCaption;
    }
    delete current.pending;
    try {
      await persist();
    } catch {
      Object.assign(current, before);
      throw new Error("Sendestatus konnte nicht gespeichert werden.");
    }
    if (state.selected === room) {
      allowFile = false;
      loadComposer(current);
      status("Vom Server angenommen");
    }
  } catch (error) {
    if (error instanceof InvalidRelation || (error instanceof TooLarge && !operation.asFile)) {
      delete current.pending;
      try {
        await persist();
        if (state.selected === room) {
          allowFile = error instanceof TooLarge && !operation.editOf;
          status(allowFile ? "Nachricht zu groß · Als Textdatei senden" : error instanceof TooLarge ?
            "Bearbeitung zu groß. Kürze den Text." : operation.editOf ?
              "Diese Nachricht lässt sich nicht mehr bearbeiten." : "Bezugsnachricht nicht verfügbar. Der Entwurf bleibt erhalten.");
        }
      } catch {
        current.pending = operation;
        if (state.selected === room) status("Entwurf konnte nicht gespeichert werden.");
      }
    } else if (state.selected === room) {
      status("Fehlgeschlagen · Entwurf bleibt erhalten");
    }
  } finally {
    busy = false;
    updateControls();
    renderSidebar();
  }
}

function decorateCode(parent: HTMLElement) {
  for (const code of parent.querySelectorAll<HTMLElement>("pre > code")) {
    const source = code.textContent ?? "";
    const language = Array.from(code.classList).find((name) => name.startsWith("language-"))?.slice(9);
    if (language && hljs.getLanguage(language)) {
      code.innerHTML = hljs.highlight(source, { language, ignoreIllegals: true }).value;
    }
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "Code kopieren";
    copy.onclick = () => void platform.copy(source).catch(() => status("Kopieren fehlgeschlagen."));
    code.parentElement?.before(copy);
  }
}

function renderMessage(room: string, message: Message, quoted?: Message, grouped?: boolean): HTMLElement {
  return createMessageArticle({
    account: () => registry.connectorForRoom(room).account,
    connectorFor: (targetRoom) => registry.connectorForRoom(targetRoom),
    autoLoadImages: () => state.preferences?.autoLoadImages !== false,
    formattedCache,
    senderName,
    excerpt,
    decorateCode,
    showAttachment,
    jumpToMessage,
    reply,
    beginEdit,
    removeMessage,
    toggleReaction,
    openEmojiPicker,
    openContextMenu,
    openThread,
  }, room, message, quoted, grouped);
}

function jumpToMessage(id: string) {
  if (!timeline.focusMessage(id)) status("Die Bezugsnachricht ist noch nicht geladen.");
}

let mediaRequest = 0;
let mediaUrl: string | undefined;

async function showAttachment(room: string, message: Message, kind: "original" | "preview" = "original") {
  const dialog = element<HTMLDialogElement>("attachment");
  const attachment = message.attachment!;
  const download = element("attachment-download");
  const copy = element("attachment-copy");
  const original = element("attachment-original");
  const image = element<HTMLImageElement>("attachment-image");
  const request = ++mediaRequest;
  const clear = () => {
    download.onclick = null;
    copy.onclick = null;
    image.onload = image.onerror = null;
    image.removeAttribute("src");
    if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    mediaUrl = undefined;
    image.hidden = download.hidden = copy.hidden = true;
    element("attachment-text").textContent = "";
  };
  clear();
  element("attachment-name").textContent = attachment.name;
  const status = element("attachment-status");
  status.textContent = kind === "preview" ? "Vorschau wird geladen" : "Anhang wird geladen";
  original.hidden = kind === "original";
  original.onclick = () => void showAttachment(room, message);
  dialog.onclose = () => { mediaRequest++; clear(); original.onclick = null; };
  if (!dialog.open) dialog.showModal();
  try {
    const bytes = await registry.connectorForRoom(room).download(room, message.id, kind);
    if (!dialog.open || request !== mediaRequest) return;
    if (kind === "original") {
      download.onclick = () => void platform.download(attachment.name, bytes).catch(() => {
        if (request === mediaRequest) status.textContent = "Speichern fehlgeschlagen.";
      });
      download.hidden = false;
    }
    const mime = kind === "preview" ? attachment.previewType : attachment.imageType;
    if (mime) {
      try { checkImageDimensions(bytes); }
      catch {
        status.textContent = "Dieses Bild überschreitet das Sicherheitslimit für die Anzeige.";
        return;
      }
      mediaUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }));
      image.alt = kind === "preview" ? attachment.name + " – Vorschau" : attachment.name;
      image.onload = () => { image.hidden = false; status.textContent = ""; };
      image.onerror = () => {
        status.textContent = kind === "preview" ? "Die Vorschau kann nicht angezeigt werden." :
          "Dieses Bild kann hier nicht angezeigt werden.";
      };
      image.src = mediaUrl;
      return;
    }
    if (attachment.text && kind === "original") {
      const text = new TextDecoder().decode(bytes);
      element("attachment-text").textContent = text;
      copy.hidden = false;
      copy.onclick = () => void platform.copy(text).catch(() => {
        element("attachment-status").textContent = "Kopieren fehlgeschlagen.";
      });
    }
    status.textContent = "";
  } catch (error) {
    if (!dialog.open || request !== mediaRequest) return;
    status.textContent = error instanceof AttachmentAccessError
      ? error.reason === "keys" ? "Anhangsschlüssel fehlen." : "Die Datei konnte nicht entschlüsselt werden."
      : kind === "preview" ? "Vorschau konnte nicht geladen werden." : "Download fehlgeschlagen.";
  }
}

async function forgetSession() {
  resetVoiceRecorder();
  await writeQueue.catch(() => {});
  clearMediaCache();
  await platform.forgetSession();
}

if (!platform) {
  app.innerHTML = `<section class="login" role="alert"><h1>KoalaChat</h1>
    <p>Unsicherer Browserkontext: KoalaChat benötigt HTTPS oder localhost.</p></section>`;
} else if (!window.koalaPlatform && !(await acquireWebTabLock())) {
  showMultiTabGuard(app);
} else try {
  const saved = await platform.load("session");
  if (saved) await open(JSON.parse(saved));
  else showLogin();
} catch {
  app.innerHTML = `<section class="login">
    <p role="status">KoalaChat konnte die lokale verschlüsselte Sitzung nicht öffnen.</p>
    <button id="recover-session" type="button">Anmeldung zurücksetzen</button>
  </section>`;
  element("recover-session").onclick = async () => {
    if (!window.confirm("Die lokale Anmeldung zurücksetzen? Danach ist eine neue Anmeldung erforderlich.")) return;
    try {
      await forgetSession();
    } catch {
      app.querySelector("[role=status]")!.textContent = "Die lokale Anmeldung konnte nicht zurückgesetzt werden.";
    }
  };
}
