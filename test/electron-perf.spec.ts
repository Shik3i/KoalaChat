import { expect, test } from "@playwright/test";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { StatsAccumulator } from "../src/room-stats";

const requireCjs = createRequire(import.meta.url);

type MockWin = EventEmitter & {
  destroyed: boolean;
  visible: boolean;
  bounds: { x: number; y: number; width: number; height: number };
  sent: Array<{ channel: string; payload: unknown }>;
  webContents: EventEmitter & { send(channel: string, payload: unknown): void; setWindowOpenHandler(): void };
  isDestroyed(): boolean;
  isVisible(): boolean;
  setMenu(): void;
  setAlwaysOnTop(): void;
  setBounds(rect: { x: number; y: number; width: number; height: number }): void;
  showInactive(): void;
  hide(): void;
  destroy(): void;
  loadURL(): Promise<void>;
};

function loadToastWindowWithMock() {
  const createdWindows: MockWin[] = [];
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const powerMonitor = new EventEmitter();
  const screen = {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
    getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
    getAllDisplays: () => [],
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
  };

  class FakeBrowserWindow extends EventEmitter {
    destroyed = false;
    visible = false;
    bounds = { x: 0, y: 0, width: 0, height: 0 };
    sent: Array<{ channel: string; payload: unknown }> = [];
    webContents = Object.assign(new EventEmitter(), {
      send: (channel: string, payload: unknown) => { this.sent.push({ channel, payload }); },
      setWindowOpenHandler: () => {},
    });
    constructor() {
      super();
      createdWindows.push(this as unknown as MockWin);
    }
    isDestroyed() { return this.destroyed; }
    isVisible() { return this.visible; }
    setMenu() {}
    setAlwaysOnTop() {}
    setBounds(rect: { x: number; y: number; width: number; height: number }) { this.bounds = rect; }
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.visible = false;
      this.emit("closed");
    }
    loadURL() { return Promise.resolve(); }
  }

  const electronMock = {
    BrowserWindow: FakeBrowserWindow,
    ipcMain: {
      handle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => {
        handlers.set(channel, fn);
      },
    },
    powerMonitor,
    screen,
  };

  const Module = requireCjs("node:module") as { _load: (...args: unknown[]) => unknown };
  const originalLoad = Module._load;
  const targetPath = requireCjs.resolve("../dist-main/toast-window.cjs");
  delete requireCjs.cache[targetPath];
  Module._load = function (request: unknown, parent: unknown, isMain: unknown) {
    if (request === "electron") return electronMock;
    return originalLoad.call(this, request, parent, isMain);
  };
  let mod: typeof import("../desktop/toast-window.cts");
  try {
    mod = requireCjs(targetPath) as typeof import("../desktop/toast-window.cts");
  } finally {
    Module._load = originalLoad;
  }
  return { mod, createdWindows, handlers, powerMonitor };
}

test("toast window reuses a single BrowserWindow, resolves roomId server-side, and hides on lock-screen", () => {
  const { mod, createdWindows, handlers, powerMonitor } = loadToastWindowWithMock();
  const owner = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    getBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
    webContents: {
      sent: [] as Array<{ channel: string; payload: unknown }>,
      send(channel: string, payload: unknown) { this.sent.push({ channel, payload }); },
    },
  });
  let restored = 0;
  const toasts = mod.setupToastWindow({
    window: owner as never,
    restoreWindow: () => { restored++; },
    origin: "app://koala",
    preload: "/preload.cjs",
    config: { corner: "bottom-right", display: "primary", durationMs: 30_000 },
  });

  toasts.show({ title: "A", body: "1", roomId: "!one:e" });
  toasts.show({ title: "B", body: "2", roomId: "!two:e" });
  toasts.show({ title: "C", body: "3", roomId: "!three:e" });
  toasts.show({ title: "D", body: "4", roomId: "!four:e" });

  // Only one renderer window is ever created, holding at most 3 toasts (drops oldest "A").
  expect(createdWindows).toHaveLength(1);
  expect(toasts.count()).toBe(3);

  const host = createdWindows[0]!;
  host.emit("ready-to-show");
  expect(host.visible).toBe(true);
  expect(host.bounds.height).toBe(3 * 92 + 2 * 8);

  const lastData = host.sent.at(-1)?.payload as { corner: string; items: Array<{ id: number; roomId: string }> };
  expect(lastData.corner).toBe("bottom-right");
  expect(lastData.items.map((item) => item.roomId)).toEqual(["!two:e", "!three:e", "!four:e"]);

  // Opening toast by id uses the server-stored roomId (any forged roomId argument is ignored).
  const openHandler = handlers.get("toast:open")!;
  openHandler(
    { sender: host.webContents, senderFrame: { parent: null, url: "app://koala/toast.html" } },
    lastData.items[1]!.id,
    "!evil:attacker",
  );
  expect(restored).toBe(1);
  expect(owner.webContents.sent).toEqual([{ channel: "notification:open-room", payload: "!three:e" }]);
  expect(host.bounds.height).toBe(2 * 92 + 8);

  // Locking the screen destroys the toast window and blocks new toasts until unlock.
  powerMonitor.emit("lock-screen");
  expect(host.destroyed).toBe(true);
  expect(toasts.count()).toBe(0);
  toasts.show({ title: "Hidden", body: "secret", roomId: "!five:e" });
  expect(createdWindows).toHaveLength(1);

  powerMonitor.emit("unlock-screen");
  toasts.show({ title: "After", body: "ok", roomId: "!six:e" });
  expect(createdWindows).toHaveLength(2);
  expect(toasts.count()).toBe(1);

  owner.emit("closed");
  expect(createdWindows[1]!.destroyed).toBe(true);
});

test("StatsAccumulator deferred word pruning keeps repeated words accurate above soft limit", () => {
  const acc = new StatsAccumulator();
  const baseTs = 1_700_000_000_000;
  // Insert >105k unique words (all count 1) plus a repeated word that must survive pruning.
  const events = [];
  for (let i = 0; i < 3_600; i++) {
    const uniq = Array.from({ length: 30 }, (_, j) => `uniqword_${i}_${j}`).join(" ");
    events.push({
      id: `$m${i}`,
      sender: "@alice:example.org",
      body: i < 5 ? `koalakeep ${uniq}` : uniq,
      timestamp: baseTs + i * 1000,
      own: false,
    });
  }
  acc.addBatch(events);
  const stats = acc.snapshot({ complete: true });
  expect(stats.words.find((entry) => entry.key === "koalakeep")?.count).toBe(5);
});
