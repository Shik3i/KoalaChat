import "./style.css";
import hljs from "highlight.js/lib/common";
import { TooLarge, type Connector, type Conversation, type Message, type Operation } from "./connector";
import { format, safeHtml } from "./format";
import { login, MatrixConnector, sessionKey, type Session } from "./matrix";
import type { Platform } from "./platform";

type RoomDraft = { text: string; markdown: boolean; pending?: Operation };
type State = { selected?: string; theme?: "dark" | "light"; drafts: Record<string, RoomDraft> };

const app = document.querySelector<HTMLElement>("#app")!;
const platform: Platform = window.koalaPlatform;
let connector: Connector;
let state: State = { drafts: {} };
let stateKey: string;
let busy = false;
let writeQueue: Promise<void> = Promise.resolve();
let visibleRoom: string | undefined;
let timelineRevision = "";
let timelineRoom: string | undefined;
let allowFile = false;
let selected: Conversation | undefined;
const loadingHistory = new Set<string>();
const sendingReceipt = new Set<string>();
const changingMembership = new Set<string>();

app.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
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
  const snapshot = JSON.stringify(state);
  writeQueue = writeQueue.catch(() => {}).then(() => platform.save(stateKey, snapshot));
  return writeQueue;
}

function showLogin() {
  app.innerHTML = `
    <section class="login">
      <h1>KoalaChat</h1>
      <form id="login-form">
        <label>Homeserver<input id="server" type="url" placeholder="https://matrix.example.org" required></label>
        <label>Benutzername<input id="user" autocomplete="username" required></label>
        <label>Passwort<input id="password" type="password" autocomplete="current-password" required></label>
        <button>Anmelden</button>
      </form>
      <p id="login-status" role="status"></p>
    </section>`;
  element<HTMLFormElement>("login-form").onsubmit = async (event) => {
    event.preventDefault();
    const submit = app.querySelector<HTMLButtonElement>("button")!;
    submit.disabled = true;
    try {
      const password = element<HTMLInputElement>("password");
      const request = login(element<HTMLInputElement>("server").value, element<HTMLInputElement>("user").value, password.value);
      password.value = "";
      const session = await request;
      await platform.save("session", JSON.stringify(session));
      await open(session);
    } catch {
      element("login-status").textContent = "Anmeldung fehlgeschlagen. Zugangsdaten, Homeserver und lokalen Schlüsselspeicher prüfen.";
    } finally {
      submit.disabled = false;
    }
  };
}

async function open(session: Session) {
  stateKey = "state-" + await sessionKey(session);
  const saved = await platform.load(stateKey);
  if (saved) state = JSON.parse(saved);
  connector = await MatrixConnector.open(session, stateKey, () => {
    if (element("rooms")) render();
  });
  app.innerHTML = `
    <aside class="sidebar">
      <header><h1>KoalaChat</h1><button id="theme" type="button">Farbschema wechseln</button></header>
      <div id="account"></div>
      <div id="sync" role="status"></div>
      <form id="create">
        <label>Verschlüsselter Chat<input id="invitee" placeholder="@name:server" pattern="@[^\\s:]+:[^\\s]+" required></label>
        <button>Einladen</button>
      </form>
      <details class="group">
        <summary>Neue Gruppe</summary>
        <form id="create-group">
          <label>Gruppenname<input id="group-name" required maxlength="128"></label>
          <label>Matrix-IDs, durch Komma getrennt<input id="group-invitees" placeholder="@name:server, @name:server" required></label>
          <button>Gruppe erstellen</button>
        </form>
      </details>
      <nav aria-label="Räume" id="rooms"></nav>
    </aside>
    <section class="conversation">
      <header>
        <h2 id="room-title"></h2><span id="encryption"></span>
        <button id="join" hidden>Beitreten</button>
        <button id="leave" hidden>Raum verlassen</button>
        <details id="invite-member" hidden>
          <summary>Person hinzufügen</summary>
          <form id="invite-member-form">
            <label>Matrix-ID<input id="new-member" placeholder="@name:server" required></label>
            <button>Einladung senden</button>
          </form>
        </details>
        <button id="load-older" hidden>Ältere Nachrichten laden</button>
        <button id="mark-read" hidden>Öffentlich als gelesen markieren</button>
        <button id="mark-read-private" hidden>Privat als gelesen markieren</button>
      </header>
      <div id="timeline" aria-label="Nachrichten"></div>
      <form id="composer">
        <label class="sr-only" for="draft">Nachricht</label>
        <textarea id="draft" placeholder="Nachricht schreiben" rows="4" maxlength="1000000"></textarea>
        <div id="preview" class="message-body" hidden></div>
        <div class="actions">
          <label><input type="checkbox" id="markdown"> Markdown</label>
          <button type="button" id="preview-button" aria-expanded="false">Vorschau</button>
          <button type="button" id="send-file" hidden>Als Textdatei senden</button>
          <button type="button" id="retry" hidden>Erneut versuchen</button>
          <button id="send">Senden</button>
        </div>
      </form>
      <div id="send-status" role="status"></div>
    </section>
    <dialog id="attachment">
      <form method="dialog"><button>Schließen</button></form>
      <h2 id="attachment-name"></h2>
      <p role="status" id="attachment-status"></p><pre id="attachment-text"></pre>
      <button id="attachment-copy" hidden>Kopieren</button><button id="attachment-download" hidden>Herunterladen</button>
    </dialog>`;
  element("account").textContent = connector.account;
  document.documentElement.dataset.theme = state.theme ?? "dark";
  element("theme").onclick = () => {
    state.theme = state.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = state.theme;
    void persist().catch(() => status("Darstellung konnte nicht gespeichert werden."));
  };
  element<HTMLFormElement>("create").onsubmit = async (event) => {
    event.preventDefault();
    const form = element<HTMLFormElement>("create");
    const submit = form.querySelector("button")!;
    submit.disabled = true;
    try {
      await select(await connector.createPrivate(element<HTMLInputElement>("invitee").value));
      form.reset();
      status("Einladung gesendet.");
    } catch {
      status("Verschlüsselter Chat konnte nicht erstellt werden.");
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
      await select(await connector.createGroup(name, invitees));
      form.reset();
      form.closest("details")!.open = false;
      status("Gruppe erstellt und Einladungen gesendet.");
    } catch {
      status("Gruppe konnte nicht erstellt werden. Gruppenname, Matrix-IDs und Verbindung prüfen.");
    } finally {
      submit.disabled = false;
    }
  };
  element("join").onclick = async () => {
    if (!state.selected) return;
    try { await connector.accept(state.selected); } catch { status("Beitritt fehlgeschlagen."); }
  };
  element("leave").onclick = async () => {
    const room = selected;
    if (!room || changingMembership.has(room.id)) return;
    if (!room.invited && !window.confirm("Raum verlassen? Für private Räume kann ein erneuter Beitritt eine Einladung erfordern.")) return;
    changingMembership.add(room.id);
    updateControls();
    try {
      await connector.leave(room.id);
      if (state.selected === room.id) {
        delete state.selected;
        render();
        status(room.invited ? "Einladung abgelehnt." : "Raum verlassen.");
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
    const room = selected;
    if (!room?.canSend || changingMembership.has(room.id)) return;
    const form = element<HTMLFormElement>("invite-member-form");
    const user = element<HTMLInputElement>("new-member").value.trim();
    changingMembership.add(room.id);
    updateControls();
    try {
      await connector.invite(room.id, user);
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
  };
  element("load-older").onclick = async () => {
    const room = selected;
    if (!room?.canLoadOlder || loadingHistory.has(room.id)) return;
    loadingHistory.add(room.id);
    updateControls();
    try {
      await connector.loadOlder(room.id);
    } catch {
      if (state.selected === room.id) status("Ältere Nachrichten konnten nicht geladen werden.");
    } finally {
      loadingHistory.delete(room.id);
      render();
    }
  };
  element("mark-read").onclick = () => void markRead("public");
  element("mark-read-private").onclick = () => void markRead("private");
  async function markRead(visibility: "public" | "private") {
    const room = selected;
    const target = visibility === "private" ? room?.privateReadTarget : room?.readTarget;
    if (!room || !target || sendingReceipt.has(room.id)) return;
    sendingReceipt.add(room.id);
    updateControls();
    try {
      await connector.markRead(room.id, target, visibility);
      if (state.selected === room.id) {
        status(visibility === "private" ? "Privat als gelesen markiert." : "Öffentliche Lesebestätigung gesendet.");
      }
    } catch {
      if (state.selected === room.id) status("Lesebestätigung fehlgeschlagen.");
    } finally {
      sendingReceipt.delete(room.id);
      render();
    }
  }
  element("draft").oninput = edit;
  element("markdown").onchange = edit;
  element("preview-button").onclick = () => {
    const preview = element("preview");
    preview.hidden = !preview.hidden;
    element("preview-button").setAttribute("aria-expanded", String(!preview.hidden));
    updatePreview();
  };
  element<HTMLFormElement>("composer").onsubmit = (event) => {
    event.preventDefault();
    void submit(false);
  };
  element("send-file").onclick = () => void submit(true);
  element("retry").onclick = () => void submit();
  render();
}

function draft(): RoomDraft | undefined {
  return state.selected ? state.drafts[state.selected] ??= { text: "", markdown: true } : undefined;
}

function edit() {
  const current = draft();
  if (!current) return;
  current.text = element<HTMLTextAreaElement>("draft").value;
  current.markdown = element<HTMLInputElement>("markdown").checked;
  if (allowFile) {
    allowFile = false;
    status("");
  }
  updatePreview();
  updateControls();
  void persist().catch(() => status("Entwurf konnte nicht gespeichert werden."));
}

function updatePreview() {
  const preview = element("preview");
  const current = draft();
  if (preview.hidden || !current) return;
  if (current.markdown) {
    preview.innerHTML = format(current.text);
    decorateCode(preview);
  } else {
    preview.textContent = current.text;
  }
}

async function select(room: string) {
  state.selected = room;
  render();
  await persist();
}

function render() {
  const rooms = connector.conversations();
  selected = rooms.find((room) => room.id === state.selected);
  const nav = element("rooms");
  nav.replaceChildren(...rooms.map((room) => {
    const button = document.createElement("button");
    button.textContent = room.name;
    button.dataset.roomId = room.id;
    if (room.invited) button.textContent += " · Einladung";
    button.setAttribute("aria-current", String(room.id === state.selected));
    button.onclick = () => void select(room.id).catch(() => status("Raumauswahl konnte nicht gespeichert werden."));
    return button;
  }));
  element("sync").textContent = connector.ready ? "Verbunden" : "Synchronisiere …";
  element("room-title").textContent = selected?.name ?? "Unterhaltungen";
  element("encryption").textContent = selected?.canSend ? "Ende-zu-Ende-verschlüsselt" :
    selected && !selected.invited ? "Lesemodus · Verschlüsselung nicht sendebereit" : "";
  element("join").hidden = !selected?.invited;
  if (state.selected !== visibleRoom) {
    visibleRoom = state.selected;
    const current = draft();
    allowFile = false;
    element<HTMLDetailsElement>("invite-member").open = false;
    element<HTMLFormElement>("invite-member-form").reset();
    status(current?.pending ? "Wartend · Wiederholung verfügbar" : "");
    element<HTMLTextAreaElement>("draft").value = current?.text ?? "";
    element<HTMLInputElement>("markdown").checked = current?.markdown ?? true;
    updatePreview();
  }
  const messages = selected?.messages ?? [];
  const revision = JSON.stringify([selected?.id, messages]);
  if (revision !== timelineRevision) {
    const timeline = element("timeline");
    const nearBottom = timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 100;
    const first = timeline.firstElementChild as HTMLElement | null;
    const sameRoom = timelineRoom === selected?.id;
    const older = sameRoom && first?.dataset.eventId && messages[0]?.id !== first.dataset.eventId;
    const firstOffset = first?.offsetTop ?? 0;
    const scroll = timeline.scrollTop;
    timeline.replaceChildren(...messages.map((message) => renderMessage(selected!.id, message)));
    const anchor = older && Array.from(timeline.children).find((child) =>
      (child as HTMLElement).dataset.eventId === first?.dataset.eventId) as HTMLElement | undefined;
    if (anchor) timeline.scrollTop = scroll + anchor.offsetTop - firstOffset;
    else if (!sameRoom || nearBottom) timeline.scrollTop = timeline.scrollHeight;
    timelineRevision = revision;
    timelineRoom = selected?.id;
  }
  updateControls();
}

function updateControls() {
  const room = selected;
  const current = draft();
  const membershipBusy = Boolean(room && changingMembership.has(room.id));
  const leave = element<HTMLButtonElement>("leave");
  leave.hidden = !room || !connector.ready;
  leave.disabled = membershipBusy || busy;
  leave.textContent = room?.invited ? "Einladung ablehnen" : "Raum verlassen";
  element<HTMLButtonElement>("join").disabled = membershipBusy || !connector.ready;
  element("invite-member").hidden = !room?.canSend;
  element<HTMLFormElement>("invite-member-form").querySelector("button")!.disabled = membershipBusy;
  element("load-older").hidden = !room?.canLoadOlder;
  element<HTMLButtonElement>("load-older").disabled = !room || loadingHistory.has(room.id);
  element("mark-read").hidden = !room?.readTarget;
  element<HTMLButtonElement>("mark-read").disabled = !room || sendingReceipt.has(room.id);
  element("mark-read-private").hidden = !room?.privateReadTarget;
  element<HTMLButtonElement>("mark-read-private").disabled = !room || sendingReceipt.has(room.id);
  element("composer").hidden = !state.selected || Boolean(room?.invited);
  element<HTMLTextAreaElement>("draft").readOnly = busy || Boolean(current?.pending);
  element<HTMLInputElement>("markdown").disabled = busy || Boolean(current?.pending);
  element<HTMLButtonElement>("send").disabled = busy || !room?.canSend || !current?.text.trim() || Boolean(current.pending);
  element<HTMLButtonElement>("retry").disabled = busy || !room?.canSend;
  element("retry").hidden = !current?.pending;
  element<HTMLButtonElement>("send-file").disabled = busy || !room?.canSend || Boolean(current?.pending);
  element("send-file").hidden = !allowFile;
}

async function submit(asFile?: boolean) {
  const current = draft();
  const room = state.selected;
  if (!current || !room || busy || (!current.pending && !current.text.trim())) return;
  const operation = current.pending ?? {
    id: crypto.randomUUID(), room, text: current.text, markdown: current.markdown, asFile: Boolean(asFile),
  };
  busy = true;
  current.pending = operation;
  updateControls();
  status("Wartend");
  try {
    await persist();
    if (state.selected === room) status("In Übertragung");
    await connector.send(operation, persist);
    current.text = "";
    delete current.pending;
    try {
      await persist();
    } catch {
      current.text = operation.text;
      current.pending = operation;
      throw new Error("Sendestatus konnte nicht gespeichert werden.");
    }
    if (state.selected === room) {
      allowFile = false;
      element<HTMLTextAreaElement>("draft").value = "";
      updatePreview();
      status("Vom Server angenommen");
    }
  } catch (error) {
    if (error instanceof TooLarge && !operation.asFile) {
      delete current.pending;
      try {
        await persist();
        if (state.selected === room) {
          allowFile = true;
          status("Nachricht zu groß · Als Textdatei senden");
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

function renderMessage(room: string, message: Message): HTMLElement {
  const item = document.createElement("article");
  item.dataset.eventId = message.id;
  const sender = document.createElement("strong");
  sender.textContent = message.sender;
  item.append(sender);
  const body = document.createElement("div");
  body.className = "message-body";
  if (message.missingKeys) {
    body.textContent = "Nicht entschlüsselt · Schlüssel fehlen oder werden noch geladen";
  } else if (message.html) {
    body.innerHTML = safeHtml(message.html);
    decorateCode(body);
  } else {
    body.textContent = message.body;
  }
  item.append(body);
  if (message.attachment) {
    const open = document.createElement("button");
    open.textContent = "Öffnen: " + message.attachment.name;
    open.onclick = () => void showAttachment(room, message);
    item.append(open);
  }
  if (message.readBy?.length) {
    const seen = document.createElement("small");
    seen.className = "read-receipt";
    seen.textContent = "Gelesen von " + message.readBy.join(", ");
    item.append(seen);
  }
  return item;
}

let mediaRequest = 0;

async function showAttachment(room: string, message: Message) {
  const dialog = element<HTMLDialogElement>("attachment");
  const download = element("attachment-download");
  const copy = element("attachment-copy");
  const request = ++mediaRequest;
  element("attachment-name").textContent = message.attachment!.name;
  element("attachment-status").textContent = "Anhang wird geladen";
  element("attachment-text").textContent = "";
  download.hidden = copy.hidden = true;
  dialog.showModal();
  dialog.addEventListener("close", () => {
    download.onclick = null;
    copy.onclick = null;
    element("attachment-text").textContent = "";
  }, { once: true });
  try {
    const bytes = await connector.download(room, message.id);
    if (!dialog.open || request !== mediaRequest) return;
    download.onclick = () => void platform.download(message.attachment!.name, bytes).catch(() => {
      element("attachment-status").textContent = "Speichern fehlgeschlagen.";
    });
    download.hidden = false;
    if (message.attachment!.text) {
      const text = new TextDecoder().decode(bytes);
      element("attachment-text").textContent = text;
      copy.hidden = false;
      copy.onclick = () => void platform.copy(text).catch(() => {
        element("attachment-status").textContent = "Kopieren fehlgeschlagen.";
      });
    }
    element("attachment-status").textContent = "";
  } catch {
    if (dialog.open && request === mediaRequest) element("attachment-status").textContent = "Download oder Entschlüsselung fehlgeschlagen.";
  }
}

try {
  const saved = await platform.load("session");
  if (saved) await open(JSON.parse(saved));
  else showLogin();
} catch {
  app.textContent = "KoalaChat konnte die lokale verschlüsselte Sitzung nicht öffnen.";
}
