import { t } from "./i18n";
import type { Platform, UpdateState } from "./platform";

/** Desktop self-update: a quiet button above the account bar and a section in the settings. */

const interval = 6 * 60 * 60 * 1000;
const firstCheck = 15_000;
const listeners = new Set<(state: UpdateState) => void>();
let platform: Platform | undefined;
let state: UpdateState | undefined;
let started = false;

/** Called once for every version that turns up, so it can be announced where people look. */
let onFound: ((found: { version: string; canInstall: boolean }) => void) | undefined;
let announced = "";

export function onUpdateFound(listener: (found: { version: string; canInstall: boolean }) => void) { onFound = listener; }

function publish(next: UpdateState) {
  state = next;
  const open = next.phase === "available" || next.phase === "ready" || next.phase === "downloading";
  document.getElementById("open-settings")?.toggleAttribute("data-update", open);
  document.getElementById("update-pill")?.toggleAttribute("data-update", open);
  document.getElementById("settings-version-link")?.toggleAttribute("data-update", open);
  if (next.phase === "available" && next.version && announced !== next.version) {
    announced = next.version;
    onFound?.({ version: next.version, canInstall: next.canInstall });
  }
  for (const listener of listeners) listener(next);
}

/** Every change of the update state, including the one the window starts with. Returns an unsubscribe function. */
export function watchUpdates(listener: (state: UpdateState) => void): () => void {
  listeners.add(listener);
  if (state) listener(state);
  return () => { listeners.delete(listener); };
}

/** Current snapshot of the desktop updater state, if started. */
export function getUpdateState(): UpdateState | undefined {
  return state;
}

/** Runs an on-demand update check via the desktop updater bridge. */
export function checkForUpdateNow() {
  return platform?.checkForUpdate?.().catch(() => undefined);
}

export function updateActionLabel(current: UpdateState): string {
  const version = current.version;
  if (!version) return "";
  if (current.phase === "downloading") return t("update.downloading", { percent: current.percent ?? 0 });
  if (current.phase === "ready") return t("update.restart", { version });
  if (current.phase === "error") return t("update.retry");
  if (current.phase !== "available") return "";
  return current.canInstall ? t("update.install", { version }) : t("update.view", { version });
}

export function describeUpdateState(current: UpdateState): string {
  if (current.phase === "checking") return t("update.checking");
  if (current.phase === "current") return t("update.current", { version: current.current });
  if (current.phase === "error") return t(current.failed === "download" ? "update.downloadFailed" : "update.checkFailed");
  if (current.version) return t("update.available", { version: current.version });
  return t("update.installed", { version: current.current });
}

let installing = false;
async function install() {
  if (!state?.version || installing) return;
  installing = true;
  try {
    // A failed download is retried from a fresh look at the releases: the manifest may have changed.
    if (state.phase === "error") {
      const next = await platform?.checkForUpdate?.().catch(() => undefined);
      if (next?.phase !== "available") return;
    }
    await platform?.installUpdate?.().catch(() => {});
  } finally {
    installing = false;
  }
}

/** The same action the pill and the settings offer, for the banner in the chat head. */
export function installUpdateNow() { return install(); }

function renderAction(button: HTMLButtonElement, current: UpdateState) {
  const text = updateActionLabel(current);
  button.hidden = !text;
  button.textContent = text;
  button.disabled = current.phase === "downloading";
  button.onclick = () => void install();
}

let listenerBound = false;
let timersStarted = false;
export function startUpdates(target: Platform, pill: () => HTMLButtonElement | null, enabled: () => boolean) {
  if (!target.updateStatus || !target.checkForUpdate) return;
  // A rebuilt workspace has a new button; it takes over the current state.
  if (started) return void (state && publish(state));
  started = true;
  platform = target;
  if (!listenerBound) {
    listenerBound = true;
    target.onUpdateState?.(publish);
    watchUpdates((current) => {
      const button = pill();
      if (button) renderAction(button, current);
    });
  }
  void target.updateStatus().then((current) => {
    publish(current);
    if (current.phase === "unsupported" || timersStarted) return;
    timersStarted = true;
    const check = () => { if (enabled()) void target.checkForUpdate!().catch(() => {}); };
    setTimeout(check, firstCheck);
    setInterval(check, interval);
  }).catch(() => {
    started = false;
  });
}

export function bindUpdateSettings(
  section: HTMLElement, text: HTMLElement, check: HTMLButtonElement, apply: HTMLButtonElement, signal?: AbortSignal,
): () => void {
  const manualHint = section.querySelector<HTMLElement>("#update-manual-hint");
  const listener = (current: UpdateState) => {
    section.hidden = current.phase === "unsupported";
    if (manualHint) manualHint.hidden = current.phase === "unsupported" || current.canInstall;
    text.textContent = describeUpdateState(current);
    check.disabled = current.phase === "checking" || current.phase === "downloading";
    renderAction(apply, current);
  };
  listeners.add(listener);
  if (state) listener(state);
  const cleanup = () => { listeners.delete(listener); };
  signal?.addEventListener("abort", cleanup, { once: true });
  check.onclick = () => void platform?.checkForUpdate?.().catch(() => {});
  return cleanup;
}
