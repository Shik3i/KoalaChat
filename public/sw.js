"use strict";
// Offline shell for the web build. Only the application's own static files are cached: never
// homeserver traffic, never media, never anything of a chat.
const cacheName = "koalachat-shell-v2";
const staticPath = /^\/(?:assets|brand|icons|fonts|koala|pdfjs)\/|^\/manifest\.webmanifest$/u;
const maxEntries = 250;

async function put(request, response) {
  const cache = await caches.open(cacheName);
  await cache.put(request, response);
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - maxEntries))) {
    if (new URL(key.url).pathname !== "/") await cache.delete(key);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    const page = await fetch("/", { cache: "reload" });
    const html = await page.clone().text();
    await cache.put("/", page);
    const files = new Set(["/manifest.webmanifest", "/brand/icon-192.png"]);
    for (const match of html.matchAll(/(?:src|href)="(\/(?:assets|brand)\/[^"]+)"/gu)) files.add(match[1]);
    await Promise.all([...files].map((file) => cache.add(file).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith("koalachat-shell-") && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).then((response) => {
      if (response.ok) event.waitUntil(put("/", response.clone()));
      return response;
    }).catch(async () => await caches.match("/") ?? Response.error()));
    return;
  }
  if (!staticPath.test(url.pathname)) return;
  // File names under /assets/ carry a content hash; everything else is refreshed when online.
  const fromNetwork = () => fetch(request).then((response) => {
    if (response.ok) event.waitUntil(put(request, response.clone()));
    return response;
  });
  event.respondWith(url.pathname.startsWith("/assets/")
    ? caches.match(request).then((hit) => hit ?? fromNetwork())
    : fromNetwork().catch(async () => await caches.match(request) ?? Response.error()));
});

// A push only announces that something arrived. No sender or content is taken from the payload.
self.addEventListener("push", (event) => {
  event.waitUntil(self.registration.showNotification("KoalaChat", {
    body: self.navigator.language.startsWith("de") ? "Neue Nachricht" : "New message",
    icon: "/brand/icon-192.png", tag: "koalachat-push",
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (open) await open.focus();
    else await self.clients.openWindow("/?source=push");
  })());
});
