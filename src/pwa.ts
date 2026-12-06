/** Installable web app: manifest, offline shell and the browser's install prompt. Desktop skips all of it. */

type InstallPrompt = Event & { prompt(): Promise<void> };

let prompt: InstallPrompt | undefined;
const listeners = new Set<() => void>();

export function registerWebApp() {
  if (window.koalaPlatform || !window.isSecureContext || !location.protocol.startsWith("http")) return;
  const link = document.createElement("link");
  link.rel = "manifest";
  link.href = "/manifest.webmanifest";
  const color = document.createElement("meta");
  color.name = "theme-color";
  color.content = "#14151e";
  document.head.append(link, color);
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    prompt = event as InstallPrompt;
    for (const listener of listeners) listener();
  });
  window.addEventListener("appinstalled", () => {
    prompt = undefined;
    for (const listener of listeners) listener();
  });
  // The dev server serves modules that must not be cached.
  if (import.meta.env?.PROD) void navigator.serviceWorker?.register("/sw.js").catch((error) => console.warn("Service worker registration failed", error));
}

export function bindInstallButton(button: HTMLButtonElement) {
  const sync = () => { button.hidden = !prompt; };
  listeners.add(sync);
  button.onclick = () => void prompt?.prompt().finally(() => { prompt = undefined; sync(); });
  sync();
}
