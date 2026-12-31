import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

function walk(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

test("all CSS mask icons, data-icon attributes, and room menu icon bindings resolve to real SVGs", () => {
  const iconDir = path.resolve("public/icons");
  const svgs = new Set(
    fs.readdirSync(iconDir).filter((f) => f.endsWith(".svg")).map((f) => f.slice(0, -4)),
  );
  const css = fs.readFileSync(path.resolve("src/style.css"), "utf8");

  // 1. Defensive fallback so an unset --icon never renders a solid filled square.
  expect(css, "Missing defensive `--icon: none;` default in src/style.css").toMatch(/--icon\s*:\s*none\s*;/);

  // 2. Every --i-* variable pointing at /icons/*.svg must resolve to an existing file.
  const iDefs = new Set([...css.matchAll(/(--i-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  const iRefs = new Set([...css.matchAll(/var\((--i-[a-z0-9-]+)\)/g)].map((m) => m[1]));
  for (const ref of iRefs) {
    expect(iDefs.has(ref), `CSS references undefined icon variable: ${ref}`).toBe(true);
  }
  for (const match of css.matchAll(/(--i-[a-z0-9-]+)\s*:\s*url\([^)]*?\/icons\/([^)/]+)\.svg\)/g)) {
    const [, varName, svgName] = match;
    expect(svgs.has(svgName), `CSS ${varName} references missing icon file public/icons/${svgName}.svg`).toBe(true);
  }

  // 3. Every [data-icon="..."] rule must match a real SVG file, and every static/literal usage must have CSS + SVG.
  const dataIconCss = new Set([...css.matchAll(/\[data-icon=["']([^"']+)["']\]/g)].map((m) => m[1]));
  const srcFiles = [
    ...walk(path.resolve("src"), [".ts", ".css", ".js"]),
    ...["index.html", "pet.html", "overlay.html"].map((f) => path.resolve(f)).filter((f) => fs.existsSync(f)),
  ];
  for (const file of srcFiles) {
    const text = fs.readFileSync(file, "utf8");
    const rel = path.relative(process.cwd(), file);
    for (const match of text.matchAll(/data-icon=["']([a-z0-9-]+)["']|dataset\.icon\s*=\s*["']([a-z0-9-]+)["']|setAttribute\(["']data-icon["']\s*,\s*["']([a-z0-9-]+)["']\)/g)) {
      const name = match[1] || match[2] || match[3];
      expect(dataIconCss.has(name), `${rel} uses data-icon="${name}" without a CSS [data-icon="${name}"] rule`).toBe(true);
      expect(svgs.has(name), `${rel} uses data-icon="${name}" without public/icons/${name}.svg`).toBe(true);
    }
    for (const match of text.matchAll(/icons\/([a-z0-9_-]+)\.svg/gi)) {
      expect(svgs.has(match[1]), `${rel} references missing public/icons/${match[1]}.svg`).toBe(true);
    }
  }

  // 4. Every ID bound in the defensive mask selector list must assign an --icon variable.
  const maskIds = [
    "summarize-room", "toggle-scratchpad", "toggle-media", "open-stats",
    "favorite", "pin-room", "archive-room", "reinvite-direct", "start-group-from-direct",
    "mark-read", "mark-read-private", "mark-unread", "save-read-position",
    "export-chat", "mute-room", "leave",
  ];
  for (const id of maskIds) {
    const hasIdRule = new RegExp(`#${id}\\s*\\{[^}]*--icon\\s*:\\s*var\\(--i-[a-z0-9-]+\\)`).test(css);
    expect(hasIdRule, `Room menu control #${id} is missing an --icon CSS binding`).toBe(true);
  }
  for (const summaryId of ["folder-assign", "direct-histories", "invite-member", "room-keywords-disclosure"]) {
    const hasSummaryRule = new RegExp(`#${summaryId}\\s*>\\s*summary\\s*\\{[^}]*--icon\\s*:\\s*var\\(--i-[a-z0-9-]+\\)`).test(css);
    expect(hasSummaryRule, `Room menu disclosure #${summaryId} > summary is missing an --icon CSS binding`).toBe(true);
  }
});

test("sibling controls in the same toolbar or menu group use distinct icons", () => {
  const ws = fs.readFileSync(path.resolve("src/workspace.ts"), "utf8");
  const main = fs.readFileSync(path.resolve("src/main.ts"), "utf8");
  const css = fs.readFileSync(path.resolve("src/style.css"), "utf8");

  // 1. Speech-to-text (#dictate-draft) and voice message (#record-voice) must never share an icon.
  const dictateIcon = /id="dictate-draft"[^>]*>\$\{icon\("([^"]+)"\)\}/.exec(ws)?.[1];
  const recordIcon = /id="record-voice"[^>]*>\$\{icon\("([^"]+)"\)\}/.exec(ws)?.[1];
  expect(dictateIcon, "Expected #dictate-draft to use icon()").toBeTruthy();
  expect(recordIcon, "Expected #record-voice to use icon()").toBeTruthy();
  expect(dictateIcon).not.toBe(recordIcon);

  // 2. Room menu appearance actions (#room-avatar-set vs #room-wallpaper-set) must be distinct.
  const avatarIcon = /id="room-avatar-set"[^>]*data-icon="([^"]+)"/.exec(ws)?.[1];
  const wallpaperIcon = /id="room-wallpaper-set"[^>]*data-icon="([^"]+)"/.exec(ws)?.[1];
  expect(avatarIcon).toBeTruthy();
  expect(wallpaperIcon).toBeTruthy();
  expect(avatarIcon).not.toBe(wallpaperIcon);

  // 3. Always-co-visible room menu main-view controls must have distinct CSS icons.
  const roomMainIds = [
    "summarize-room", "toggle-scratchpad", "toggle-media", "open-stats",
    "favorite", "pin-room", "archive-room", "mute-room",
    "mark-read", "mark-read-private", "mark-unread", "save-read-position",
    "open-room-settings-sub", "open-room-appearance-sub", "leave",
  ];
  const iconOfId = new Map<string, string>();
  for (const id of roomMainIds) {
    const dataIcon = new RegExp(`id="${id}"[^>]*data-icon="([^"]+)"`).exec(ws)?.[1];
    const cssIcon = new RegExp(`#${id}\\s*\\{[^}]*--icon\\s*:\\s*var\\(--i-([a-z0-9-]+)\\)`).exec(css)?.[1];
    const resolved = dataIcon ?? cssIcon;
    expect(resolved, `Missing icon binding for #${id}`).toBeTruthy();
    const existing = [...iconOfId.entries()].find(([, v]) => v === resolved);
    expect(existing, `Duplicate icon "${resolved}" shared by #${existing?.[0]} and #${id}`).toBeUndefined();
    iconOfId.set(id, resolved!);
  }

  // 4. Context menu actions that appear simultaneously on a message must use distinct icons.
  const mapBody = /const iconFor = new Map<string, string>\(\[([\s\S]*?)\]\);/.exec(main)?.[1] ?? "";
  const pair = (key: string) => new RegExp(`\\[t\\("${key.replace(/\./g, "\\.")}"\\)\\s*,\\s*"([^"]+)"\\]`).exec(mapBody)?.[1];
  const simultaneousContextKeys = [
    "timeline.reply", "timeline.replyInThread", "timeline.react", "timeline.pin",
    "timeline.bookmarkAdd", "chat.forward", "bots.markQuick", "common.copy",
    "bots.copySource", "smart.translateAction", "timeline.aiExplain",
    "timeline.aiContinueInTab", "timeline.copyLink", "timeline.selectMessage",
    "timeline.reportMessage", "common.edit", "common.remove",
  ];
  const seenCtx = new Map<string, string>();
  for (const key of simultaneousContextKeys) {
    const iconName = pair(key);
    expect(iconName, `Missing context menu icon for ${key}`).toBeTruthy();
    expect(seenCtx.has(iconName!), `Duplicate context menu icon "${iconName}" for ${seenCtx.get(iconName!)} and ${key}`).toBe(false);
    seenCtx.set(iconName!, key);
  }
});
