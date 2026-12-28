import { getLocale, t } from "./i18n";
import type { Platform } from "./platform";

export type ChangelogEntry = {
  version: string;
  date: string;
  items: { de: string[]; en: string[] };
};

/** Concise highlights shown automatically after an update and on demand from Settings. */
export const changelogEntries: readonly ChangelogEntry[] = [
  {
    version: "0.14.0",
    date: "2026-12-28",
    items: {
      de: [
        "19 Farbpaletten, 10 Design-Packs, Akzent-Verläufe & Avatar-Formen.",
        "Anpassbare Animationen mit reparierter Vorschau und neuen Tipp-Indikatoren (Balken, Lauflicht, Cursor, Ring).",
        "Aufgeräumte Einstellungen mit eigener Gruppe „Daten & Profile“, einklappbaren Bereichen & Versions-Link.",
        "Bot-/Feed-Räume, vereinfachte Raumregeln (Stiller Unread, Auto-Gelesen) & Keyword-Filter.",
        "Smarte Settings-Suche, minimalistische Medienansicht & optionale private GIF-Suche.",
      ],
      en: [
        "19 palettes, 10 design packs, accent gradients & avatar shapes.",
        "Custom animations with fixed live preview and diversified typing indicators (bars, shimmer bar, cursor, ring).",
        "Decluttered settings with new “Data & Profiles” group, collapsible sections & version link.",
        "Bot/feed rooms, simplified room rules (silent unread, auto-read) & keyword filters.",
        "Smart settings search, minimalist media lightbox & optional private GIF search.",
      ],
    },
  },
  {
    version: "0.13.9",
    date: "2026-12-27",
    items: {
      de: [
        "Datei-Uploads folgen dem Matrix-Server-Limit (`m.upload.size`, bis 256 MiB).",
        "Anhang-Warnleiste im Composer ist wegklickbar und blendet automatisch aus.",
      ],
      en: [
        "File uploads follow the Matrix server limit (`m.upload.size`, up to 256 MiB).",
        "Attachment warning bar in the composer is dismissible and auto-hides.",
      ],
    },
  },
];

export function appVersion(): string {
  return typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.14.0";
}

function parseSemverParts(version: string): [number, number, number] | undefined {
  const m = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/u.exec(version.trim());
  if (!m) return undefined;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function isNewerVersion(current: string, previous: string): boolean {
  const a = parseSemverParts(current);
  const b = parseSemverParts(previous);
  if (!a || !b) return current !== previous;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

/**
 * Decides whether to show the "What's new" popup:
 * - "silent-init": first install (no lastSeenVersion yet) → store silently, do not pop up.
 * - "show": updated from an older version → show once and store current version.
 * - "none": already seen or downgraded.
 */
export function changelogStartupAction(current: string, lastSeen?: string): "silent-init" | "show" | "none" {
  const cleanCurrent = current.trim();
  const cleanLast = (lastSeen ?? "").trim();
  if (!cleanCurrent) return "none";
  if (!cleanLast) return "silent-init";
  if (cleanLast === cleanCurrent) return "none";
  return isNewerVersion(cleanCurrent, cleanLast) ? "show" : "none";
}

function renderEntryList(entry: ChangelogEntry, lang: "de" | "en"): HTMLUListElement {
  const ul = document.createElement("ul");
  ul.className = "changelog-list";
  for (const text of entry.items[lang]) {
    const li = document.createElement("li");
    li.textContent = text;
    ul.append(li);
  }
  return ul;
}

export function openChangelogDialog(platform: Pick<Platform, "openLink">, onDismiss?: () => void) {
  let dialog = document.getElementById("changelog-dialog") as HTMLDialogElement | null;
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "changelog-dialog";
    dialog.className = "changelog-dialog";
    dialog.setAttribute("aria-labelledby", "changelog-title");
    document.body.append(dialog);
  }

  const lang: "de" | "en" = getLocale().startsWith("en") ? "en" : "de";
  const current = appVersion();
  const [latest, ...older] = changelogEntries;

  const head = document.createElement("header");
  head.className = "dialog-head";
  const h2 = document.createElement("h2");
  h2.id = "changelog-title";
  h2.textContent = t("changelog.title", { version: current });
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "icon-button";
  closeBtn.setAttribute("aria-label", t("common.close"));
  closeBtn.textContent = "×";
  closeBtn.onclick = () => dialog!.close();
  head.append(h2, closeBtn);

  const body = document.createElement("div");
  body.className = "changelog-body";
  if (latest) {
    const meta = document.createElement("p");
    meta.className = "setting-hint changelog-meta";
    meta.textContent = `${latest.version} · ${latest.date}`;
    body.append(meta, renderEntryList(latest, lang));
  }
  if (older.length) {
    const details = document.createElement("details");
    details.className = "settings-disclosure changelog-older";
    const summary = document.createElement("summary");
    summary.textContent = t("changelog.olderVersions");
    details.append(summary);
    for (const entry of older) {
      const heading = document.createElement("h4");
      heading.className = "changelog-subhead";
      heading.textContent = `v${entry.version} · ${entry.date}`;
      details.append(heading, renderEntryList(entry, lang));
    }
    body.append(details);
  }

  const footer = document.createElement("footer");
  footer.className = "changelog-footer";
  const releasesBtn = document.createElement("button");
  releasesBtn.type = "button";
  releasesBtn.textContent = t("changelog.allReleases");
  releasesBtn.onclick = () => void platform.openLink("https://github.com/Shik3i/KoalaChat/releases");
  const okBtn = document.createElement("button");
  okBtn.type = "button";
  okBtn.className = "primary";
  okBtn.textContent = t("changelog.dismiss");
  okBtn.onclick = () => dialog!.close();
  footer.append(releasesBtn, okBtn);

  dialog.replaceChildren(head, body, footer);
  dialog.onclose = () => onDismiss?.();
  if (!dialog.open) dialog.showModal();
  okBtn.focus({ preventScroll: true });
}
