import { BrowserWindow, ipcMain, powerMonitor, screen, type IpcMainInvokeEvent, type Point } from "electron";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { testBackground } from "./test-background.cjs";

/**
 * In-Game Voice Overlay (Layer 1: always-on-top transparent click-through window).
 * Displays active speakers, mute/deafen status, and optional avatars over borderless/windowed games.
 * True fullscreen DirectX/Vulkan Present hooks are designed as an optional native companion daemon
 * (see `desktop/native/overlay/`).
 */

export type OverlayCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export type OverlayConfig = {
  enabled: boolean;
  corner: OverlayCorner;
  display: string;
  opacity: number;
  scale: number;
  speakingOnly: boolean;
  showAvatars: boolean;
  locked: boolean;
  compact: boolean;
};

export type OverlayParticipant = {
  id: string;
  name: string;
  initials: string;
  avatar?: string;
  speaking: boolean;
  muted: boolean;
  deafened: boolean;
  self: boolean;
  koala?: boolean;
  /** True when the local user speaks into a muted microphone (#101). */
  mutedSpeaking?: boolean;
  /** Transient local away status from live transcript (#100). */
  away?: { reason: string; since: number };
};

export type OverlayState = {
  active: boolean;
  roomName: string;
  deafened: boolean;
  muted: boolean;
  participants: OverlayParticipant[];
};

const defaultConfig: OverlayConfig = {
  enabled: false,
  corner: "top-left",
  display: "primary",
  opacity: 90,
  scale: 100,
  speakingOnly: false,
  showAvatars: true,
  locked: true,
  compact: false,
};

const corners = new Set<OverlayCorner>(["top-left", "top-right", "bottom-left", "bottom-right"]);
const baseWidth = 260;
const baseHeight = 320;
const margin = 16;

export function parseOverlayConfig(raw: unknown): OverlayConfig {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return {
    enabled: obj.enabled === true,
    corner: corners.has(obj.corner as OverlayCorner) ? obj.corner as OverlayCorner : defaultConfig.corner,
    display: typeof obj.display === "string" && (["primary", "cursor", "window"].includes(obj.display) || /^\d{1,20}$/u.test(obj.display))
      ? obj.display : defaultConfig.display,
    opacity: typeof obj.opacity === "number" && Number.isFinite(obj.opacity)
      ? Math.max(30, Math.min(100, Math.round(obj.opacity))) : defaultConfig.opacity,
    scale: typeof obj.scale === "number" && Number.isFinite(obj.scale)
      ? Math.max(75, Math.min(150, Math.round(obj.scale))) : defaultConfig.scale,
    speakingOnly: obj.speakingOnly === true,
    showAvatars: obj.showAvatars !== false,
    locked: obj.locked !== false,
    compact: obj.compact === true,
  };
}

function clampPosition(pos: Point, area: Electron.Rectangle, width: number, height: number): Point {
  const maxX = Math.max(area.x, area.x + area.width - width);
  const maxY = Math.max(area.y, area.y + area.height - height);
  return {
    x: Math.round(Math.min(maxX, Math.max(area.x, pos.x))),
    y: Math.round(Math.min(maxY, Math.max(area.y, pos.y))),
  };
}

function cornerPosition(area: Electron.Rectangle, corner: OverlayCorner, width: number, height: number): Point {
  return {
    x: corner.endsWith("right") ? area.x + area.width - width - margin : area.x + margin,
    y: corner.startsWith("bottom") ? area.y + area.height - height - margin : area.y + margin,
  };
}

type Options = {
  owner: BrowserWindow;
  origin: string;
  preload: string;
  positionFile: string;
  validateSender(event: IpcMainInvokeEvent): void;
  onStateChange?(state: OverlayState, config: OverlayConfig): void;
};

export function setupOverlayWindow({ owner, origin, preload, positionFile, validateSender, onStateChange }: Options) {
  const page = origin + "/overlay.html";
  let win: BrowserWindow | undefined;
  let config: OverlayConfig = { ...defaultConfig };
  let state: OverlayState = { active: false, roomName: "", deafened: false, muted: false, participants: [] };
  let ready = false;
  let customPos: Point | undefined;
  let grab: { cursor: Point; start: Point } | undefined;

  try {
    const parsed = JSON.parse(readFileSync(positionFile, "utf8")) as Partial<Point>;
    if (typeof parsed.x === "number" && typeof parsed.y === "number" && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
      customPos = { x: parsed.x, y: parsed.y };
    }
  } catch { /* first run */ }

  const displayFor = () => {
    if (customPos) {
      const { width, height } = dims();
      return screen.getDisplayNearestPoint({ x: customPos.x + Math.round(width / 2), y: customPos.y + Math.round(height / 2) });
    }
    if (config.display === "cursor") return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    if (config.display === "window" && !owner.isDestroyed()) return screen.getDisplayMatching(owner.getBounds());
    if (/^\d{1,20}$/u.test(config.display)) {
      const found = screen.getAllDisplays().find((d) => String(d.id) === config.display);
      if (found) return found;
    }
    return screen.getPrimaryDisplay();
  };

  const dims = () => {
    const factor = config.scale / 100;
    const width = Math.round((config.compact ? 220 : baseWidth) * factor);
    const height = Math.round((config.compact ? 180 : baseHeight) * factor);
    return { width, height };
  };

  const layout = () => {
    if (!win || win.isDestroyed()) return;
    const { width, height } = dims();
    const { workArea } = displayFor();
    const pos = customPos
      ? clampPosition(customPos, workArea, width, height)
      : cornerPosition(workArea, config.corner, width, height);
    win.setBounds({ x: pos.x, y: pos.y, width, height });
  };

  const pushState = () => {
    onStateChange?.(state, config);
    if (!ready || !win || win.isDestroyed()) return;
    win.webContents.send("overlay:update", { config, state });
  };

  const applyHit = () => {
    if (!win || win.isDestroyed()) return;
    win.setIgnoreMouseEvents(config.locked || testBackground, { forward: true });
    win.setAlwaysOnTop(true, "screen-saver");
  };

  const ensureVisibility = () => {
    const shouldShow = config.enabled && state.active && !screenLocked;
    if (!shouldShow) {
      grab = undefined;
      if (win && !win.isDestroyed()) win.hide();
      return;
    }
    if (!win || win.isDestroyed()) open();
    else {
      layout();
      applyHit();
      if (!win.isVisible()) {
        if (testBackground) win.show();
        else win.showInactive();
      }
    }
  };

  const open = () => {
    if (win && !win.isDestroyed()) return;
    const { width, height } = dims();
    const popup = new BrowserWindow({
      width, height, show: false, transparent: true, backgroundColor: "#00000000",
      frame: false, skipTaskbar: true, hasShadow: false, focusable: false,
      resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      alwaysOnTop: true,
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win = popup;
    popup.setMenu(null);
    popup.setAlwaysOnTop(true, "screen-saver");
    popup.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    popup.webContents.on("will-navigate", (event) => event.preventDefault());
    popup.webContents.on("will-attach-webview", (event) => event.preventDefault());
    popup.once("ready-to-show", () => {
      if (popup.isDestroyed()) return;
      layout();
      applyHit();
      if (config.enabled && state.active && !screenLocked) {
        if (testBackground) popup.show();
        else popup.showInactive();
      }
      pushState();
    });
    popup.once("closed", () => {
      if (win === popup) {
        win = undefined;
        ready = false;
        grab = undefined;
      }
    });
    void popup.loadURL(page).catch(() => { if (!popup.isDestroyed()) popup.destroy(); });
  };

  const validateOverlay = (event: IpcMainInvokeEvent) => {
    if (!win || win.isDestroyed() || event.sender !== win.webContents ||
        event.senderFrame?.parent !== null || event.senderFrame.url !== page) {
      throw new Error("Invalid overlay request");
    }
    return win;
  };

  const savePosition = () => {
    if (!customPos) return;
    const tmp = `${positionFile}.${process.pid}.part`;
    try {
      writeFileSync(tmp, JSON.stringify(customPos), { mode: 0o600, flush: true });
      renameSync(tmp, positionFile);
    } catch { /* keep in memory */ }
  };

  ipcMain.handle("overlay:configure", (event, raw: unknown) => {
    validateSender(event);
    const next = parseOverlayConfig(raw);
    const cornerChanged = next.corner !== config.corner || next.display !== config.display;
    config = next;
    if (cornerChanged) customPos = undefined;
    if (config.locked) grab = undefined;
    ensureVisibility();
    pushState();
  });

  ipcMain.handle("overlay:state", (event, raw: unknown) => {
    validateSender(event);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const obj = raw as Record<string, unknown>;
    const participants: OverlayParticipant[] = Array.isArray(obj.participants)
      ? obj.participants.slice(0, 32).map((item) => {
        const p = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
        return {
          id: typeof p.id === "string" ? p.id.slice(0, 256) : "",
          name: typeof p.name === "string" ? p.name.slice(0, 64) : "",
          initials: typeof p.initials === "string" ? p.initials.slice(0, 4) : "",
          ...(typeof p.avatar === "string" && p.avatar.length <= 2048 && /^(?:blob:|koala:\/\/app\/)/u.test(p.avatar) ? { avatar: p.avatar } : {}),
          speaking: p.speaking === true,
          muted: p.muted === true,
          deafened: p.deafened === true,
          self: p.self === true,
          koala: p.koala === true,
        };
      }).filter((p) => p.id && p.name)
      : [];
    state = {
      active: obj.active === true,
      roomName: typeof obj.roomName === "string" ? obj.roomName.slice(0, 80) : "",
      muted: obj.muted === true,
      deafened: obj.deafened === true,
      participants,
    };
    ensureVisibility();
    pushState();
  });

  ipcMain.handle("overlay:ready", (event) => {
    validateOverlay(event);
    ready = true;
    return { config, state };
  });

  ipcMain.handle("overlay:drag", (event, phase: unknown) => {
    const popup = validateOverlay(event);
    if (config.locked) return;
    if (phase === "start") {
      const { x, y } = popup.getBounds();
      grab = { cursor: screen.getCursorScreenPoint(), start: { x, y } };
    } else if (phase === "move" && grab) {
      const cur = screen.getCursorScreenPoint();
      const { width, height } = dims();
      const area = screen.getDisplayNearestPoint(cur).workArea;
      customPos = clampPosition(
        { x: grab.start.x + cur.x - grab.cursor.x, y: grab.start.y + cur.y - grab.cursor.y },
        area, width, height,
      );
      popup.setBounds({ x: customPos.x, y: customPos.y, width, height });
    } else if (phase === "end") {
      grab = undefined;
      savePosition();
    }
  });

  let screenLocked = false;
  const clearOverlay = () => {
    grab = undefined;
    state = { active: false, roomName: "", muted: false, deafened: false, participants: [] };
    if (win && !win.isDestroyed()) {
      win.hide();
      if (ready) win.webContents.send("overlay:update", { config, state });
    }
  };
  const onLockScreen = () => { screenLocked = true; clearOverlay(); };
  const onUnlockScreen = () => { screenLocked = false; };
  powerMonitor.on("lock-screen", onLockScreen);
  powerMonitor.on("unlock-screen", onUnlockScreen);
  const relayout = () => { if (!grab) layout(); };
  screen.on("display-added", relayout);
  screen.on("display-removed", relayout);
  screen.on("display-metrics-changed", relayout);
  owner.once("closed", () => {
    win?.destroy();
    powerMonitor.off("lock-screen", onLockScreen);
    powerMonitor.off("unlock-screen", onUnlockScreen);
    screen.off("display-added", relayout);
    screen.off("display-removed", relayout);
    screen.off("display-metrics-changed", relayout);
  });

  return {
    toggleEnabled() {
      config = { ...config, enabled: !config.enabled };
      ensureVisibility();
      pushState();
      return config.enabled;
    },
    toggleLocked() {
      config = { ...config, locked: !config.locked };
      if (config.locked) grab = undefined;
      applyHit();
      pushState();
      return config.locked;
    },
    clear: clearOverlay,
    getConfig: () => config,
    destroy: () => win?.destroy(),
  };
}
