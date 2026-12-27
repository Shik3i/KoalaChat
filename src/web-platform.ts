import { t } from "./i18n";
import type { Session } from "./matrix";
import type { Platform } from "./platform";

export type KoalaAndroidBridge = {
  vaultLoad(key: string): string | null;
  vaultSave(key: string, value: string): void;
  vaultRemove(key: string): void;
  vaultClearAll(): void;
  notify(title: string, body: string, roomId: string): void;
  copyText(value: string): void;
  openExternal(url: string): void;
};

declare global {
  interface Window { koalaAndroid?: KoalaAndroidBridge }
}

const dbName = "koalachat-web-vault";
const vaultKeyPattern = /^(?:session|extra-sessions|llm-profiles|(?:state|cache|index|llm|semantic)-[0-9a-f]{64}|drafts-[0-9a-f]{64})$/u;
const attachmentId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const maxEntry = 8 * 1024 * 1024;
const maxAttachment = 256 * 1024 * 1024;
const maxAttachmentBytes = 44 * 1024 * 1024;
const maxAttachmentFiles = 64;

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error(t("errors.idbError")));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(dbName, 1);
    open.onupgradeneeded = () => {
      for (const store of ["keys", "kv", "attachments"]) {
        if (!open.result.objectStoreNames.contains(store)) open.result.createObjectStore(store);
      }
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error(t("errors.idbUnavailable")));
  });
}

async function masterKey(db: IDBDatabase): Promise<CryptoKey> {
  const read = db.transaction("keys", "readonly").objectStore("keys");
  const existing = await request(read.get("master")) as CryptoKey | undefined;
  if (existing) return existing;
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await request(db.transaction("keys", "readwrite").objectStore("keys").put(key, "master"));
  return key;
}

async function seal(key: CryptoKey, plain: Uint8Array): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain as BufferSource));
  const out = new Uint8Array(12 + body.byteLength);
  out.set(iv, 0);
  out.set(body, 12);
  return out;
}

async function open(key: CryptoKey, sealed: Uint8Array): Promise<Uint8Array> {
  if (sealed.byteLength < 28) throw new Error(t("errors.corruptedVaultEntry"));
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: sealed.slice(0, 12) }, key, sealed.slice(12));
  return new Uint8Array(plain);
}

function homeserverUrl(value: string): URL {
  const url = new URL(value);
  const lab = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  if ((url.protocol !== "https:" && !lab) || url.username || url.password || url.search || url.hash) {
    throw new Error(t("errors.invalidHomeserverAddress"));
  }
  return url;
}

async function resolveBaseUrl(entered: URL): Promise<string> {
  const fallback = entered.href.replace(/\/$/u, "");
  if (entered.protocol !== "https:" || entered.pathname !== "/") return fallback;
  try {
    const response = await fetch(entered.origin + "/.well-known/matrix/client", {
      redirect: "follow", signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return fallback;
    const text = await response.text();
    if (text.length > 65_536) return fallback;
    const candidate = homeserverUrl(JSON.parse(text)?.["m.homeserver"]?.base_url);
    if (candidate.protocol !== "https:") return fallback;
    const resolved = candidate.href.replace(/\/$/u, "");
    const versions = await fetch(resolved + "/_matrix/client/versions", { redirect: "error", signal: AbortSignal.timeout(5_000) });
    return versions.ok ? resolved : fallback;
  } catch {
    return fallback;
  }
}

async function matrixLogin(server: string, user: string, password: string): Promise<Session> {
  const baseUrl = await resolveBaseUrl(homeserverUrl(server));
  if (!user || user.length > 1024 || !password || password.length > 8192) throw new Error(t("errors.invalidCredentials"));
  const response = await fetch(baseUrl + "/_matrix/client/v3/login", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "m.login.password",
      identifier: { type: "m.id.user", user },
      password,
      initial_device_display_name: window.koalaAndroid ? "KoalaChat Android" : "KoalaChat Web",
    }),
  });
  if (response.status === 429) {
    const data = await response.json().catch(() => ({})) as { retry_after_ms?: unknown };
    throw new Error("RATE_LIMIT:" + Math.max(1, Math.ceil((Number(data?.retry_after_ms) || 60_000) / 1000)));
  }
  if (!response.ok) throw new Error(t("errors.loginFailed"));
  const data = await response.json() as { user_id?: unknown; device_id?: unknown; access_token?: unknown };
  if (typeof data.user_id !== "string" || typeof data.device_id !== "string" || typeof data.access_token !== "string") {
    throw new Error(t("errors.invalidServerResponse"));
  }
  return {
    baseUrl, userId: data.user_id, deviceId: data.device_id, accessToken: data.access_token,
    storagePassword: crypto.randomUUID() + crypto.randomUUID(),
  };
}

export async function acquireWebTabLock(): Promise<boolean> {
  const locks = navigator.locks;
  if (!locks) return true;
  return new Promise<boolean>((resolve) => {
    void locks.request("koalachat-active-client", { ifAvailable: true }, (lock) => {
      if (!lock) {
        resolve(false);
        return undefined;
      }
      resolve(true);
      return new Promise<void>(() => {});
    });
  });
}

const esc = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function showMultiTabGuard(app: HTMLElement) {
  app.innerHTML = `<section class="login" id="multi-tab-guard" role="alert">
    <h1>KoalaChat</h1>
    <p>${esc(t("login.multiTabGuard"))}</p>
  </section>`;
}

export function createWebPlatform(): Platform {
  if (!window.isSecureContext) throw new Error(t("login.insecureContext"));
  const android = window.koalaAndroid;
  const databasePromise = openDatabase();
  const keyPromise = databasePromise.then(masterKey);
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let openRoomHandler: ((roomId: string) => void) | undefined;
  let flush: (() => Promise<boolean>) | undefined;

  async function kvLoad(key: string): Promise<string | null> {
    if (android) return android.vaultLoad(key);
    const db = await databasePromise;
    const sealed = await request(db.transaction("kv", "readonly").objectStore("kv").get(key)) as Uint8Array | undefined;
    if (!sealed) return null;
    return decoder.decode(await open(await keyPromise, sealed));
  }
  async function kvSave(key: string, value: string) {
    if (android) { android.vaultSave(key, value); return; }
    const db = await databasePromise;
    const sealed = await seal(await keyPromise, encoder.encode(value));
    await request(db.transaction("kv", "readwrite").objectStore("kv").put(sealed, key));
  }
  async function kvRemove(key: string) {
    if (android) { android.vaultRemove(key); return; }
    const db = await databasePromise;
    await request(db.transaction("kv", "readwrite").objectStore("kv").delete(key));
  }
  async function kvClear() {
    if (android) android.vaultClearAll();
    else await request((await databasePromise).transaction("kv", "readwrite").objectStore("kv").clear());
    await request((await databasePromise).transaction("attachments", "readwrite").objectStore("attachments").clear());
  }
  function checkKey(key: unknown): asserts key is string {
    if (typeof key !== "string" || !vaultKeyPattern.test(key)) throw new Error(t("errors.invalidVaultKey"));
  }
  function attachmentKey(scope: unknown, id: unknown): string {
    if (typeof scope !== "string" || !/^state-[0-9a-f]{64}$/u.test(scope) || typeof id !== "string" || !attachmentId.test(id)) {
      throw new Error(t("errors.invalidAttachmentRef"));
    }
    return scope + "-" + id;
  }
  async function extraSessions(): Promise<Session[]> {
    try {
      const raw = await kvLoad("extra-sessions");
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  const triggerFlush = () => { void flush?.(); };
  window.addEventListener("pagehide", triggerFlush);
  window.addEventListener("beforeunload", triggerFlush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") triggerFlush();
  });

  return {
    async mapTile(z, x, y) {
      if (![z, x, y].every((v) => Number.isInteger(v) && v >= 0) || z > 19 || x >= 2 ** z || y >= 2 ** z) {
        throw new Error(t("errors.mapTileUnavailable"));
      }
      // The tile service asks browsers to say which site is calling; the origin alone does that.
      const response = await fetch(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`, { referrerPolicy: "origin" });
      if (!response.ok) throw new Error(t("errors.mapTileUnavailable"));
      return new Uint8Array(await response.arrayBuffer());
    },
    async load(key) {
      checkKey(key);
      return kvLoad(key);
    },
    async save(key, value) {
      checkKey(key);
      if (typeof value !== "string" || encoder.encode(value).byteLength > maxEntry) throw new Error(t("errors.invalidVaultValue"));
      await kvSave(key, value);
    },
    async login(server, user, password) {
      const session = await matrixLogin(server, user, password);
      await kvSave("session", JSON.stringify(session));
      return session;
    },
    async listExtraSessions() { return extraSessions(); },
    async addExtraSession(server, user, password) {
      const session = await matrixLogin(server, user, password);
      const existing = await extraSessions();
      await kvSave("extra-sessions", JSON.stringify([...existing.filter((s) => s.userId !== session.userId), session]));
      return session;
    },
    async removeExtraSession(userId) {
      const existing = await extraSessions();
      await kvSave("extra-sessions", JSON.stringify(existing.filter((s) => s.userId !== userId)));
    },
    async forgetSession() {
      await kvRemove("session");
      await kvRemove("extra-sessions");
      setTimeout(() => location.reload(), 0);
    },
    async removeProfile() {
      await kvClear();
      setTimeout(() => location.reload(), 0);
    },
    beforeClose(flushDrafts) { flush = flushDrafts; },
    async copy(value) {
      if (android) { android.copyText(value); return; }
      await navigator.clipboard.writeText(value);
    },
    async openLink(url) {
      const target = new URL(url);
      if (!["http:", "https:"].includes(target.protocol) || target.username || target.password) throw new Error(t("errors.invalidExternalAddress"));
      if (android) android.openExternal(target.href);
      else window.open(target.href, "_blank", "noopener,noreferrer");
    },
    async download(name, bytes) {
      const link = document.createElement("a");
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }));
      link.href = url;
      link.download = name.replace(/[<>:"/\\|?*\x00-\x1f]/gu, "_").slice(0, 180) || t("desktop.downloadFallbackName");
      link.rel = "noopener";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
    async notify(title, body, roomId) {
      if (android) { android.notify(title.slice(0, 120), body.slice(0, 280), roomId ?? ""); return; }
      if (typeof Notification === "undefined") return;
      if (Notification.permission === "default") await Notification.requestPermission().catch(() => {});
      if (Notification.permission !== "granted") return;
      const note = new Notification(title.slice(0, 120), { body: body.slice(0, 280) });
      note.onclick = () => {
        window.focus();
        if (roomId) openRoomHandler?.(roomId);
      };
    },
    onOpenRoom(handler) { openRoomHandler = handler; },
    async storeAttachment(scope, id, bytes) {
      const key = attachmentKey(scope, id);
      if (!bytes.byteLength || bytes.byteLength > maxAttachment) throw new Error(t("errors.invalidAttachmentData"));
      const db = await databasePromise;
      const store = () => db.transaction("attachments", "readwrite").objectStore("attachments");
      const keys = (await request(store().getAllKeys())).filter((k) => typeof k === "string" && k.startsWith(scope + "-") && k !== key);
      let usage = bytes.byteLength + 28;
      for (const existing of keys) {
        const blob = await request(store().get(existing)) as Uint8Array | undefined;
        usage += blob?.byteLength ?? 0;
      }
      const vaultLimit = keys.length === 0 ? Math.ceil(maxAttachment * 1.4) : maxAttachmentBytes;
      if (keys.length >= maxAttachmentFiles || usage > vaultLimit) throw new Error(t("errors.attachmentVaultFull"));
      await request(store().put(await seal(await keyPromise, bytes), key));
    },
    async readAttachment(scope, id) {
      const key = attachmentKey(scope, id);
      const sealed = await request((await databasePromise).transaction("attachments", "readonly").objectStore("attachments").get(key)) as Uint8Array | undefined;
      if (!sealed) throw new Error(t("errors.attachmentNotFound"));
      return open(await keyPromise, sealed);
    },
    async discardAttachment(scope, id) {
      const key = attachmentKey(scope, id);
      await request((await databasePromise).transaction("attachments", "readwrite").objectStore("attachments").delete(key));
    },
    async exportDiagnostics() {
      return JSON.stringify({
        platform: android ? "android-webview" : "web",
        userAgent: navigator.userAgent.slice(0, 120),
        secureContext: window.isSecureContext,
      }, null, 2);
    },
  };
}
