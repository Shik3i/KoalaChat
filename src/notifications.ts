import type { Conversation } from "./connector";
import { t } from "./i18n";
import type { Platform } from "./platform";
import type { NotificationMode, Preferences } from "./preferences";

export const notificationProfiles = {
  all: { desktopNotifications: "all", notificationSound: true, quietHoursEnabled: false },
  mentions: { desktopNotifications: "mentions", notificationSound: true, quietHoursEnabled: false },
  focus: { desktopNotifications: "mentions", notificationSound: false, quietHoursEnabled: false },
  quiet: { desktopNotifications: "all", notificationSound: true, quietHoursEnabled: true },
} as const satisfies Record<string, Pick<Preferences, "desktopNotifications" | "notificationSound" | "quietHoursEnabled">>;

export type RoomNotificationRule = { mode?: NotificationMode; mutedUntil?: number };

export function roomNotificationMode(globalMode: NotificationMode, rule?: RoomNotificationRule, now = Date.now()): NotificationMode {
  if ((rule?.mutedUntil ?? 0) > now) return "off";
  return rule?.mode ?? globalMode;
}

export function parseClockMinutes(value: string): number | undefined {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return undefined;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isWithinQuietHours(nowMinutes: number, start: string, end: string): boolean {
  const startMin = parseClockMinutes(start);
  const endMin = parseClockMinutes(end);
  if (startMin === undefined || endMin === undefined || startMin === endMin) return false;
  return startMin < endMin
    ? (nowMinutes >= startMin && nowMinutes < endMin)
    : (nowMinutes >= startMin || nowMinutes < endMin);
}

export function playNotificationChime(volume = 1) {
  if (volume <= 0) return;
  try {
    const AudioCtx = globalThis.AudioContext || (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const playNote = (freq: number, offset: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.linearRampToValueAtTime(0.08 * volume, now + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + duration + 0.02);
    };
    playNote(784, 0, 0.14);
    playNote(1046.5, 0.09, 0.2);
    setTimeout(() => void ctx.close().catch(() => {}), 500);
  } catch {
    // Web Audio may be disabled or unavailable in headless runs.
  }
}

export class NotificationTracker {
  private readonly seenIncoming = new Set<string>();
  private primed = false;
  private lastBadge = -1;

  update(
    fresh: boolean,
    roomList: Conversation[],
    mutedRooms: readonly string[],
    accounts: ReadonlySet<string>,
    prefs: Preferences,
    platform: Platform,
    now = new Date(),
    rules: Readonly<Record<string, RoomNotificationRule>> = {},
    locked = false,
  ) {
    if (!fresh) return;
    const muted = new Set(mutedRooms);
    const modeFor = (roomId: string) => muted.has(roomId) ? "off" :
      roomNotificationMode(prefs.desktopNotifications, rules[roomId], now.getTime());
    const unreadTotal = roomList.reduce((sum, room) =>
      sum + (muted.has(room.id) || (rules[room.id]?.mutedUntil ?? 0) > now.getTime() ? 0 : room.unread), 0);
    if (unreadTotal !== this.lastBadge) {
      this.lastBadge = unreadTotal;
      void platform.setBadge?.(unreadTotal);
    }
    if (!this.primed) {
      for (const room of roomList) {
        for (const message of room.messages) if (message.id) this.seenIncoming.add(message.id);
      }
      this.primed = true;
      return;
    }
    const shortAccounts = Array.from(accounts, (id) => id.split(":")[0]);
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const quiet = prefs.quietHoursEnabled && isWithinQuietHours(nowMinutes, prefs.quietHoursStart, prefs.quietHoursEnd);
    let chimed = false;
    for (const room of roomList) {
      const mode = modeFor(room.id);
      for (const message of room.messages) {
        if (!message.id || this.seenIncoming.has(message.id)) continue;
        this.seenIncoming.add(message.id);
        if (this.seenIncoming.size > 4000) this.seenIncoming.delete(this.seenIncoming.values().next().value!);
        if (locked || mode === "off" || quiet || document.hasFocus() || room.invited ||
            accounts.has(message.sender) || message.missingKeys ||
            message.notify === false) continue;
        if (mode === "mentions") {
          const mentioned = message.highlight === true || Array.from(accounts).some((id) => message.body.includes(id)) ||
            shortAccounts.some((short) => message.body.includes(short));
          if (!mentioned) continue;
        }
        const preview = prefs.notificationPreview === false
          ? t("notifications.newMessage")
          : message.attachment?.name || message.body.replace(/\s+/gu, " ").trim().slice(0, 180) || t("notifications.newMessage");
        if (prefs.notificationSound && !chimed) {
          chimed = true;
          playNotificationChime(prefs.notificationVolume / 100);
        }
        void platform.notify?.(room.name, preview, room.id);
      }
    }
  }
}
