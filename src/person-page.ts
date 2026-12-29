import type { ToastKind } from "./toast";
import { botWaitChoices, defaultBot, looksLikeBot, type BotSettings } from "./bots";
import type { Conversation } from "./connector";
import { directChats } from "./direct-chats";
import { confirmAction } from "./confirm-dialog";
import { t } from "./i18n";
import type { MatrixConnector } from "./matrix";
import { soundIds, type SoundId } from "./sounds";
import { icon, setAvatar, type AvatarLoader } from "./workspace";

export type ContactSoundSettings = {
  messageSound?: SoundId | "";
  callSound?: SoundId | "";
};

export type ContactSounds = Record<string, ContactSoundSettings>;

/**
 * Person page (redesign 2o/2p): who someone is, what you share with them and whether their devices
 * are trusted. Built only from data KoalaChat has: room membership, direct chats, the crypto store.
 * There is no call history per person, so the page shows none.
 */

export type PersonPageDeps = {
  rooms(): Conversation[];
  connector(accountId?: string): MatrixConnector;
  select(roomId: string, accountId?: string): Promise<void>;
  call(room: Conversation, kind: "audio" | "video"): void;
  describe(room: Conversation): string;
  loadAvatar: AvatarLoader;
  status(message: string, kind?: ToastKind): void;
  onIgnoreChanged?(userId: string, accountId: string | undefined, ignored: boolean): void;
  bot(userId: string): BotSettings | undefined;
  setBot(userId: string, settings: BotSettings | undefined): void;
  contactSound?(userId: string): ContactSoundSettings | undefined;
  setContactSound?(userId: string, change: ContactSoundSettings): void;
  previewSound?(sound: SoundId, isCall: boolean): void;
  contactNote?(userId: string): string;
  setContactNote?(userId: string, note: string): void;
};

type Trust = Awaited<ReturnType<MatrixConnector["personTrust"]>>;

export function renderPersonPageTemplate() {
  return `
    <section id="person-page" class="person-page" data-i18n-aria-label="person.pageAria" aria-label="${t("person.pageAria")}" hidden>
      <header class="person-head">
        <nav class="person-crumbs" data-i18n-aria-label="person.breadcrumb" aria-label="${t("person.breadcrumb")}">
          <button id="person-back" type="button" data-i18n="person.chats">${t("person.chats")}</button>
          <span aria-hidden="true">›</span>
          <span id="person-crumb-name" aria-current="page"></span>
        </nav>
        <button id="person-close" type="button" class="icon-button" data-i18n-aria-label="common.close" aria-label="${t("common.close")}">${icon("close")}</button>
      </header>
      <div class="person-body">
        <div class="person-main">
          <div class="person-identity">
            <span id="person-avatar" class="avatar person-avatar" aria-hidden="true"></span>
            <div>
              <h2 id="person-name"></h2>
              <p id="person-id" class="person-mxid"></p>
              <span id="person-trust" class="person-chip" data-trust="unknown"></span>
            </div>
          </div>
          <div class="person-actions">
            <button id="person-message" type="button" class="person-action primary">${icon("chats")}<span data-i18n="person.message">${t("person.message")}</span></button>
            <button id="person-audio" type="button" class="person-action">${icon("phone")}<span data-i18n="person.call">${t("person.call")}</span></button>
            <button id="person-video" type="button" class="person-action">${icon("video")}<span data-i18n="person.video">${t("person.video")}</span></button>
          </div>
          <section class="person-section">
            <h3 data-i18n="panels.mutualRooms">${t("panels.mutualRooms")}</h3>
            <ul id="person-rooms" class="person-list"></ul>
            <p id="person-rooms-empty" class="setting-hint" data-i18n="person.noSharedRooms" hidden>${t("person.noSharedRooms")}</p>
          </section>
          <section id="person-direct-section" class="person-section">
            <h3 data-i18n="person.directHistories">${t("person.directHistories")}</h3>
            <ul id="person-direct" class="person-list"></ul>
          </section>
          <section id="person-bot-section" class="person-section">
            <h3 data-i18n="bots.heading">${t("bots.heading")}</h3>
            <label class="setting-checkbox"><input id="person-bot" type="checkbox"> <span data-i18n="bots.mark">${t("bots.mark")}</span></label>
            <p class="setting-hint" data-i18n="bots.markHint">${t("bots.markHint")}</p>
            <p id="person-bot-suggestion" class="setting-hint" data-i18n="bots.suggestion" hidden>${t("bots.suggestion")}</p>
            <div id="person-bot-options" class="person-bot-options" hidden>
              <label><span data-i18n="bots.format">${t("bots.format")}</span><select id="person-bot-format">
                <option value="rich" data-i18n="bots.formatRich">${t("bots.formatRich")}</option>
                <option value="markdown" data-i18n="bots.formatMarkdown">${t("bots.formatMarkdown")}</option>
                <option value="plain" data-i18n="bots.formatPlain">${t("bots.formatPlain")}</option>
              </select></label>
              <label><span data-i18n="bots.wait">${t("bots.wait")}</span><select id="person-bot-wait">
                ${botWaitChoices.map((minutes) => `<option value="${minutes}">${minutes || "–"}</option>`).join("")}
              </select></label>
              ${(["card", "collapseStatus", "quiet", "notifyDone", "subdued"] as const).map((key) =>
                `<label class="setting-checkbox"><input id="person-bot-${key}" type="checkbox"> <span data-i18n="bots.${key}">${t(`bots.${key}`)}</span></label>`).join("")}
              <label><span data-i18n="bots.notifyFilter">${t("bots.notifyFilter")}</span><input id="person-bot-filter" type="text" maxlength="500" data-i18n-placeholder="bots.notifyFilterPlaceholder" placeholder="${t("bots.notifyFilterPlaceholder")}"></label>
              <p class="setting-hint" data-i18n="bots.notifyFilterHint">${t("bots.notifyFilterHint")}</p>
              <label><span data-i18n="bots.commands">${t("bots.commands")}</span><input id="person-bot-commands" type="text" maxlength="1000" placeholder="/new, /model, /reset"></label>
              <label><span data-i18n="bots.stopCommand">${t("bots.stopCommand")}</span><input id="person-bot-stop" type="text" maxlength="100" placeholder="/stop"></label>
              <p class="setting-hint" data-i18n="bots.stopCommandHint">${t("bots.stopCommandHint")}</p>
            </div>
          </section>
          <section id="person-sounds-section" class="person-section" hidden>
            <h3 data-i18n="person.soundsHeading">${t("person.soundsHeading")}</h3>
            <div class="person-bot-options">
              <div class="person-sound-row">
                <label for="person-message-sound" data-i18n="person.messageSound">${t("person.messageSound")}</label>
                <select id="person-message-sound">
                  <option value="" data-i18n="person.soundDefault">${t("person.soundDefault")}</option>
                  ${soundIds.map((id) => `<option value="${id}" data-i18n="extras.sound.${id}">${t(`extras.sound.${id}`)}</option>`).join("")}
                </select>
                <button id="person-message-sound-preview" type="button" data-i18n="extras.listen">${t("extras.listen")}</button>
              </div>
              <div class="person-sound-row">
                <label for="person-call-sound" data-i18n="person.callSound">${t("person.callSound")}</label>
                <select id="person-call-sound">
                  <option value="" data-i18n="person.soundDefault">${t("person.soundDefault")}</option>
                  ${soundIds.map((id) => `<option value="${id}" data-i18n="extras.sound.${id}">${t(`extras.sound.${id}`)}</option>`).join("")}
                </select>
                <button id="person-call-sound-preview" type="button" data-i18n="extras.listen">${t("extras.listen")}</button>
              </div>
            </div>
          </section>
          <section id="person-note-section" class="person-section" hidden>
            <h3 data-i18n="optionA.contactNoteHeading">${t("optionA.contactNoteHeading")}</h3>
            <p class="setting-hint" data-i18n="optionA.contactNoteHint">${t("optionA.contactNoteHint")}</p>
            <textarea id="person-note" rows="3" maxlength="500" data-i18n-placeholder="optionA.contactNotePlaceholder" placeholder="${t("optionA.contactNotePlaceholder")}"></textarea>
          </section>
          <button id="person-ignore" type="button" class="person-ignore"></button>
        </div>
        <div class="person-side">
          <div id="person-warning" class="person-warning" hidden>
            <strong data-i18n="person.identityChangedTitle">${t("person.identityChangedTitle")}</strong>
            <p id="person-warning-text"></p>
            <button id="person-accept-identity" type="button" data-i18n="person.acceptIdentity">${t("person.acceptIdentity")}</button>
          </div>
          <section class="person-section">
            <h3 data-i18n="person.devices">${t("person.devices")}</h3>
            <ul id="person-devices" class="person-list"></ul>
            <p id="person-devices-status" class="setting-hint"></p>
          </section>
          <p class="setting-hint" data-i18n="person.trustHint">${t("person.trustHint")}</p>
        </div>
      </div>
    </section>`;
}

export function bindPersonPage(deps: PersonPageDeps) {
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const page = get("person-page");
  let person: { userId: string; accountId?: string } | undefined;
  let trust: Trust | undefined;
  let request = 0;
  let returnFocus: HTMLElement | null = null;

  function sharedRooms(userId: string) {
    return deps.rooms().filter((room) => !room.invited && room.members?.some((member) => member.userId === userId));
  }

  function profile(userId: string) {
    for (const room of deps.rooms()) {
      const member = room.members?.find((entry) => entry.userId === userId);
      if (member) return member;
      if (room.direct === userId && room.directName) return { userId, displayName: room.directName, avatarUrl: room.avatarUrl };
    }
    return { userId, displayName: userId, avatarUrl: undefined };
  }

  function roomButton(room: Conversation, label: string, detail: string, open?: string) {
    const item = document.createElement("li");
    const text = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = label;
    const span = document.createElement("span");
    span.textContent = detail;
    text.append(strong, span);
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = open ?? t("person.open");
    button.onclick = () => { close(false); void deps.select(room.id, room.accountId); };
    item.append(text, button);
    return item;
  }

  function renderTrust() {
    const chip = get("person-trust");
    const state = !trust ? "unknown" : trust.changed ? "identity" : trust.verified ? "verified" : trust.known ? "unverified" : "unknown";
    chip.dataset.trust = state;
    chip.textContent = state === "verified" ? t("person.verified") : state === "identity" ? t("person.identityChanged") :
      state === "unverified" ? t("person.notVerified") : t("person.trustUnknown");
    get("person-warning").hidden = state !== "identity";
    if (person) get("person-warning-text").textContent = t("person.identityChangedText", { name: profile(person.userId).displayName });
    const list = get("person-devices");
    const devices = trust?.devices ?? [];
    list.replaceChildren(...devices.map((device) => {
      const item = document.createElement("li");
      const text = document.createElement("div");
      const strong = document.createElement("strong");
      strong.textContent = device.name || device.id;
      const span = document.createElement("span");
      span.textContent = device.id;
      span.className = "mono";
      text.append(strong, span);
      const badge = document.createElement("span");
      badge.className = "person-chip small";
      badge.dataset.trust = device.verified ? "verified" : "unverified";
      badge.textContent = device.verified ? t("person.verified") : t("person.notVerified");
      item.append(text, badge);
      return item;
    }));
    get("person-devices-status").textContent = !trust ? t("person.loadingDevices") : devices.length ? "" : t("person.noDevices");
  }

  const botFlags = ["card", "collapseStatus", "quiet", "notifyDone", "subdued"] as const;

  function renderBot() {
    if (!person) return;
    const { userId } = person;
    const settings = deps.bot(userId);
    get("person-bot-section").hidden = userId === deps.connector(person.accountId).account;
    get<HTMLInputElement>("person-bot").checked = Boolean(settings);
    get("person-bot-suggestion").hidden = Boolean(settings) || !looksLikeBot(userId, profile(userId).displayName);
    get("person-bot-options").hidden = !settings;
    if (!settings) return;
    get<HTMLSelectElement>("person-bot-format").value = settings.format;
    get<HTMLSelectElement>("person-bot-wait").value = String(settings.waitMinutes);
    get<HTMLInputElement>("person-bot-filter").value = settings.notifyFilter ?? "";
    get<HTMLInputElement>("person-bot-commands").value = settings.commands;
    get<HTMLInputElement>("person-bot-stop").value = settings.stopCommand;
    for (const key of botFlags) get<HTMLInputElement>(`person-bot-${key}`).checked = settings[key];
  }

  get("person-bot-section").addEventListener("change", () => {
    if (!person) return;
    const current = deps.bot(person.userId);
    if (!get<HTMLInputElement>("person-bot").checked) deps.setBot(person.userId, undefined);
    else if (!current) deps.setBot(person.userId, { ...defaultBot });
    else deps.setBot(person.userId, {
      format: get<HTMLSelectElement>("person-bot-format").value as BotSettings["format"],
      waitMinutes: Number(get<HTMLSelectElement>("person-bot-wait").value),
      card: get<HTMLInputElement>("person-bot-card").checked,
      collapseStatus: get<HTMLInputElement>("person-bot-collapseStatus").checked,
      quiet: get<HTMLInputElement>("person-bot-quiet").checked,
      subdued: get<HTMLInputElement>("person-bot-subdued").checked,
      notifyFilter: get<HTMLInputElement>("person-bot-filter").value.slice(0, 500),
      notifyDone: get<HTMLInputElement>("person-bot-notifyDone").checked,
      stopCommand: get<HTMLInputElement>("person-bot-stop").value.trim(),
      commands: get<HTMLInputElement>("person-bot-commands").value.trim(),
    });
    renderBot();
  });

  function renderSounds() {
    if (!person) return;
    const self = person.userId === deps.connector(person.accountId).account;
    const section = get("person-sounds-section");
    section.hidden = self || !deps.contactSound || !deps.setContactSound;
    if (section.hidden) return;
    const current = deps.contactSound!(person.userId);
    get<HTMLSelectElement>("person-message-sound").value = current?.messageSound ?? "";
    get<HTMLSelectElement>("person-call-sound").value = current?.callSound ?? "";
  }

  get("person-message-sound").addEventListener("change", () => {
    if (!person || !deps.setContactSound) return;
    const val = get<HTMLSelectElement>("person-message-sound").value as SoundId | "";
    deps.setContactSound(person.userId, { ...deps.contactSound?.(person.userId), messageSound: val || undefined });
  });
  get("person-call-sound").addEventListener("change", () => {
    if (!person || !deps.setContactSound) return;
    const val = get<HTMLSelectElement>("person-call-sound").value as SoundId | "";
    deps.setContactSound(person.userId, { ...deps.contactSound?.(person.userId), callSound: val || undefined });
  });
  get("person-message-sound-preview").onclick = () => {
    const val = get<HTMLSelectElement>("person-message-sound").value as SoundId | "";
    if (val) deps.previewSound?.(val, false);
  };
  get("person-call-sound-preview").onclick = () => {
    const val = get<HTMLSelectElement>("person-call-sound").value as SoundId | "";
    if (val) deps.previewSound?.(val, true);
  };

  function renderNote() {
    if (!person) return;
    const section = get("person-note-section");
    const self = person.userId === deps.connector(person.accountId).account;
    section.hidden = self || !deps.contactNote || !deps.setContactNote;
    if (section.hidden) return;
    const input = get<HTMLTextAreaElement>("person-note");
    if (document.activeElement !== input) input.value = deps.contactNote!(person.userId);
  }
  get<HTMLTextAreaElement>("person-note").onchange = () => {
    if (!person || !deps.setContactNote) return;
    deps.setContactNote(person.userId, get<HTMLTextAreaElement>("person-note").value);
  };

  let revision = "";
  /** Rebuilds only when something visible changed, so a sync tick keeps focus and scroll in the lists. */
  function render() {
    if (!person) return;
    const { userId } = person;
    const info = profile(userId);
    const owner = deps.connector(person.accountId);
    const self = userId === owner.account;
    const shared = sharedRooms(userId).filter((room) => room.direct !== userId);
    const histories = directChats(deps.rooms()).get(userId) ?? [];
    const ignored = owner.ignoredUsers().includes(userId);
    const key = JSON.stringify([userId, info.displayName, info.avatarUrl, self, ignored, t("person.open"),
      shared.map((room) => [room.id, room.name, deps.describe(room)]),
      histories.map((room) => [room.id, room.invited, deps.describe(room)])]);
    if (key === revision) return;
    revision = key;
    get("person-crumb-name").textContent = info.displayName;
    get("person-name").textContent = info.displayName;
    get("person-id").textContent = userId;
    setAvatar(get("person-avatar"), info.displayName, userId, info.avatarUrl, deps.loadAvatar);
    get("person-rooms").replaceChildren(...shared.map((room) => roomButton(room, room.name, deps.describe(room))));
    get("person-rooms-empty").hidden = shared.length > 0;
    get("person-direct-section").hidden = histories.length === 0;
    get("person-direct").replaceChildren(...histories.map((room, index) => roomButton(room,
      index === 0 ? t("chat.currentDirectChat") : room.invited ? t("chat.invitationLabel") : t("chat.anotherHistory"),
      deps.describe(room))));
    const direct = histories.find((room) => !room.invited);
    // Your own page has no message, call or ignore actions.
    get("person-message").hidden = self;
    for (const id of ["person-audio", "person-video"]) {
      const button = get<HTMLButtonElement>(id);
      button.hidden = self;
      button.disabled = !direct;
    }
    const ignore = get<HTMLButtonElement>("person-ignore");
    ignore.textContent = ignored ? t("panels.unignoreUser") : t("person.ignore");
    ignore.dataset.ignored = String(ignored);
    ignore.hidden = self;
    renderBot();
    renderSounds();
    renderNote();
    renderTrust();
  }

  async function loadTrust() {
    if (!person) return;
    const current = ++request;
    trust = undefined;
    renderTrust();
    try {
      const result = await deps.connector(person.accountId).personTrust(person.userId);
      if (current === request) { trust = result; renderTrust(); }
    } catch {
      if (current === request) get("person-devices-status").textContent = t("person.devicesFailed");
    }
  }

  function open(userId: string, accountId?: string) {
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    person = { userId, accountId };
    revision = "";
    page.hidden = false;
    render();
    void loadTrust();
    get("person-back").focus();
  }

  function close(restoreFocus = true) {
    if (page.hidden) return;
    page.hidden = true;
    person = undefined;
    revision = "";
    request++;
    if (restoreFocus) returnFocus?.focus({ preventScroll: true });
  }

  get("person-back").onclick = () => close();
  get("person-close").onclick = () => close();
  page.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.stopPropagation(); close(); }
  });
  get("person-message").onclick = async () => {
    if (!person) return;
    const { userId, accountId } = person;
    try {
      const result = await deps.connector(accountId).openPrivate(userId);
      close(false);
      await deps.select(result.room, accountId);
      if (result.created) deps.status(t("chat.inviteSent"), "success");
    } catch (error) {
      deps.status(error instanceof Error ? error.message : t("chat.openChatError"), "error");
    }
  };
  for (const kind of ["audio", "video"] as const) {
    get(`person-${kind}`).onclick = async () => {
      if (!person) return;
      const room = (directChats(deps.rooms()).get(person.userId) ?? []).find((entry) => !entry.invited);
      if (!room) return;
      close(false);
      await deps.select(room.id, room.accountId);
      deps.call(room, kind);
    };
  }
  get("person-ignore").onclick = async () => {
    if (!person) return;
    const target = person;
    const owner = deps.connector(target.accountId);
    const ignored = owner.ignoredUsers().includes(target.userId);
    const label = ignored ? t("person.unignore") : t("person.ignore");
    const msg = t(ignored ? "person.confirmUnignore" : "person.confirmIgnore", { user: target.userId });
    if (!await confirmAction(msg, { confirmLabel: label, danger: !ignored })) return;
    void owner.setUserIgnored(target.userId, !ignored)
      .then(() => {
        deps.onIgnoreChanged?.(target.userId, owner.account, !ignored);
        deps.status(ignored ? t("panels.userUnignored") : t("panels.userIgnored"), "success");
        if (person?.userId === target.userId && person?.accountId === target.accountId) render();
      })
      .catch(() => deps.status(t("panels.ignoreFailed"), "error"));
  };
  get("person-accept-identity").onclick = async () => {
    if (!person) return;
    const target = person;
    if (!await confirmAction(t("person.confirmAcceptIdentity", { user: target.userId }),
      { confirmLabel: t("person.acceptIdentity"), danger: true })) return;
    void deps.connector(target.accountId).acceptIdentity(target.userId)
      .then(() => {
        deps.status(t("person.identityAccepted"), "success");
        if (person?.userId === target.userId && person?.accountId === target.accountId) return loadTrust();
      })
      .catch(() => deps.status(t("person.identityAcceptFailed"), "error"));
  };

  return {
    open,
    close,
    /** Re-renders the lists after a sync while the page is open. */
    refresh() { if (person) render(); },
  };
}

export type PersonPage = ReturnType<typeof bindPersonPage>;
