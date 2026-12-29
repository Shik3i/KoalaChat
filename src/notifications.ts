import { evaluateKeywordRule } from "./bots";
import type { Conversation } from "./connector";
import { t } from "./i18n";
import type { Platform } from "./platform";
import type { NotificationMode, Preferences } from "./preferences";
import { playSound, type SoundId } from "./sounds";

export const notificationProfiles = {
  all: { desktopNotifications: "all", notificationSound: true, quietHoursEnabled: false },
  mentions: { desktopNotifications: "mentions", notificationSound: true, quietHoursEnabled: false },
  focus: { desktopNotifications: "mentions", notificationSound: false, quietHoursEnabled: false },
  quiet: { desktopNotifications: "all", notificationSound: true, quietHoursEnabled: true },
} as const satisfies Record<string, Pick<Preferences, "desktopNotifications" | "notificationSound" | "quietHoursEnabled">>;

export type RoomReadMode = "manual" | "auto-private" | "auto-public" | "silent-unread";

export type RoomNotificationRule = {
  mode?: NotificationMode;
  mutedUntil?: number;
  /** No sound for this room, popups stay. */
  silent?: boolean;
  /** Mentions get through even while the room is muted or off. */
  allowMentions?: boolean;
  /** Custom notification sound for this room. */
  messageSound?: SoundId | "";
  /** Custom ringtone for incoming calls in this room. */
  callSound?: SoundId | "";
  /** F-37: "inline" keeps confirmation requests in the chat instead of the overlay (default "modal"). */
  confirm?: "modal" | "inline";
  /** F-56: mark a group or feed room as a bot room (all non-self senders treated as bots). */
  isBotRoom?: boolean;
  /** F-57: notification axis including keyword-only filtering. */
  notifyMode?: NotificationMode | "keywords";
  /** F-57: read axis (manual, auto-private, auto-public, silent-unread). */
  readMode?: RoomReadMode;
  /** F-58: room-wide keyword include list (OR-matched). */
  includeKeywords?: string;
  /** F-58: room-wide keyword exclude list (wins over include). */
  excludeKeywords?: string;
  /** F-58: match whole words for keyword rules. */
  wholeWords?: boolean;
};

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
  void playSound("chime", volume).catch(() => {});
}

export type NotifyStyle = "off" | "badge" | "popup" | "sound" | "preview";
export const notifyStyles: NotifyStyle[] = ["off", "badge", "popup", "sound", "preview"];

const realEpochMs = 1_600_000_000_000;
const startBacklogGraceMs = 30_000;

export class NotificationTracker {
  private seenIncoming = new Set<string>();
  private primedRooms = new Set<string>();
  private roomWatermark = new Map<string, number>();
  private primed = false;
  private primedAt = 0;
  private lastBadge = -1;

  reset() {
    this.seenIncoming.clear();
    this.primedRooms.clear();
    this.roomWatermark.clear();
    this.primed = false;
    this.primedAt = 0;
    this.lastBadge = -1;
  }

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
    quietSender: (sender: string, roomId: string, body: string) => boolean = () => false,
    soundFor?: (sender: string, roomId: string, mentioned: boolean) => SoundId | undefined,
    selectedRoomId?: string,
    onInApp?: (note: { title: string; body: string; roomId: string; sender: string; mentioned: boolean }) => void,
    resolveAvatar?: (room: Conversation, sender: string) => Promise<string | undefined>,
    onFreshIncoming?: () => void,
    onAutoRead?: (room: Conversation, visibility: "private" | "public") => void,
  ) {
    if (!fresh) return;
    const muted = new Set(mutedRooms);
    const modeFor = (roomId: string, accountId?: string) => muted.has(roomId) ? "off" :
      roomNotificationMode(prefs.accountNotifications[accountId ?? ""] ?? prefs.desktopNotifications, rules[roomId], now.getTime());
    // A message style of "off" keeps ordinary messages out of the badge; rooms with a mention still count.
    // F-57: silent-unread rooms keep their sidebar counter, but stay out of the global app badge.
    const counts = (room: Conversation) => rules[room.id]?.readMode !== "silent-unread" && (
      prefs.badgeMentionsOnly
        ? room.messages.slice(-room.unread).some((message) => message.highlight)
        : (prefs.messageStyle !== "off" ||
          (prefs.mentionStyle !== "off" && room.messages.slice(-room.unread).some((message) => message.highlight)))
    );
    const unreadTotal = roomList.reduce((sum, room) => sum +
      (muted.has(room.id) || room.pushMuted || rules[room.id]?.mode === "off" ||
      (!rules[room.id]?.mode && prefs.accountNotifications[room.accountId ?? ""] === "off") ||
      (rules[room.id]?.mutedUntil ?? 0) > now.getTime() || !room.unread || !counts(room) ? 0 : room.unread), 0);
    if (unreadTotal !== this.lastBadge) {
      this.lastBadge = unreadTotal;
      void platform.setBadge?.(unreadTotal);
    }
    const keyOf = (room: Conversation) => `${room.accountId ?? ""}\u0000${room.id}`;
    if (!this.primed) {
      this.primed = true;
      this.primedAt = now.getTime();
      for (const room of roomList) {
        const key = keyOf(room);
        this.primedRooms.add(key);
        let maxTs = 0;
        for (const message of room.messages) {
          if (message.id) this.seenIncoming.add(message.id);
          if (message.timestamp > maxTs) maxTs = message.timestamp;
        }
        this.roomWatermark.set(key, maxTs);
      }
      return;
    }
    const shortAccounts = Array.from(accounts, (id) => id.split(":")[0]);
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const quiet = prefs.quietHoursEnabled && isWithinQuietHours(nowMinutes, prefs.quietHoursStart, prefs.quietHoursEnd);
    let chimed = false;
    for (const room of roomList) {
      const key = keyOf(room);
      // Late-synced rooms (e.g. a second account finishing initial sync after startup) prime silently.
      if (!this.primedRooms.has(key)) {
        this.primedRooms.add(key);
        let maxTs = 0;
        for (const message of room.messages) {
          if (message.id) this.seenIncoming.add(message.id);
          if (message.timestamp > maxTs) maxTs = message.timestamp;
        }
        this.roomWatermark.set(key, maxTs);
        continue;
      }
      let watermark = this.roomWatermark.get(key) ?? 0;
      const mode = modeFor(room.id, room.accountId);
      const rule = rules[room.id];
      for (const message of room.messages) {
        if (!message.id || this.seenIncoming.has(message.id)) continue;
        this.seenIncoming.add(message.id);
        if (this.seenIncoming.size > 4000) this.seenIncoming.delete(this.seenIncoming.values().next().value!);
        const olderThanWatermark = message.timestamp > 0 && watermark > 0 && message.timestamp < watermark;
        const preStartBacklog = message.timestamp >= realEpochMs && this.primedAt >= realEpochMs &&
          message.timestamp < this.primedAt - startBacklogGraceMs;
        if (message.timestamp > watermark) {
          watermark = message.timestamp;
          this.roomWatermark.set(key, watermark);
        }
        if (olderThanWatermark || preStartBacklog) continue;
        if (!locked && !room.invited && !accounts.has(message.sender) &&
            Math.abs(now.getTime() - message.timestamp) < 30_000) onFreshIncoming?.();
        // F-57: auto-read triggers without needing to open the room (private/local by default).
        if (!locked && !room.invited && !accounts.has(message.sender) &&
            (rule?.readMode === "auto-private" || rule?.readMode === "auto-public")) {
          onAutoRead?.(room, rule.readMode === "auto-public" ? "public" : "private");
        }
        const focusedOnRoom = Boolean(globalThis.document?.hasFocus?.()) && Boolean(selectedRoomId && room.id === selectedRoomId);
        if (locked || focusedOnRoom || room.invited || room.pushMuted || accounts.has(message.sender) ||
            message.missingKeys) continue;
        if (rule?.readMode === "silent-unread") continue;
        const mentioned = message.highlight === true || Array.from(accounts).some((id) => message.body.includes(id)) ||
          shortAccounts.some((short) => new RegExp(`${short.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_.-])`, "iu").test(message.body));
        if (quiet && !(mentioned && prefs.quietHoursAllowMentions)) continue;
        // F-57/F-58: explicit mute / mutedUntil always win over notifyMode; direct mention beats keyword filter unless room is completely off.
        const isMuted = muted.has(room.id) || (rule?.mutedUntil ?? 0) > now.getTime();
        const effectiveRoomNotify = isMuted ? "off" : (rule?.notifyMode ?? mode);
        if (effectiveRoomNotify === "off" && !(mentioned && rule?.allowMentions)) continue;
        const botDecision = quietSender(message.sender, room.id, message.body);
        if (!mentioned && botDecision) continue;
        if (!mentioned && (effectiveRoomNotify === "keywords" || rule?.includeKeywords?.trim() || rule?.excludeKeywords?.trim())) {
          const matchesRoomKw = evaluateKeywordRule(message.body, {
            include: rule?.includeKeywords ?? "",
            exclude: rule?.excludeKeywords ?? "",
            wholeWords: Boolean(rule?.wholeWords),
          });
          if (!matchesRoomKw) continue;
        }
        const effective = effectiveRoomNotify === "off" && mentioned && rule?.allowMentions ? "mentions" : effectiveRoomNotify;
        if (effective === "off" || (effective === "mentions" && !mentioned)) continue;
        if (prefs.streamerMode) continue;
        const style = mentioned ? prefs.mentionStyle : prefs.messageStyle;
        if (style === "off" || style === "badge") continue;
        const previewMode = prefs.notificationPreviewMode ?? (prefs.notificationPreview === false ? "none" : "full");
        const preview = style !== "preview" || previewMode !== "full"
          ? t("notifications.newMessage")
          : message.attachment?.name || message.body.replace(/\s+/gu, " ").trim().slice(0, 180) || t("notifications.newMessage");
        const title = style !== "preview" || previewMode === "none" ? t("common.appName") : room.name;
        if (style !== "popup" && prefs.notificationSound && !rule?.silent && !chimed) {
          chimed = true;
          const choice = prefs.sounds[mentioned ? "mention" : "message"];
          const custom = soundFor?.(message.sender, room.id, mentioned);
          const soundId = custom ?? choice.sound;
          if (soundId !== "none") {
            void playSound(soundId, prefs.notificationVolume / 100 * choice.volume / 100).catch(() => {});
          }
        }
        onInApp?.({ title, body: preview, roomId: room.id, sender: message.sender, mentioned });
        const words = title.replace(/^@/, "").split(":")[0].trim().split(/\s+/u);
        const letters = words.length > 1 ? words.map((w) => Array.from(w)[0]).slice(0, 2) : Array.from(words[0] ?? "").slice(0, 2);
        const initials = letters.join("").toUpperCase() || "?";
        if (resolveAvatar && platform.notify && previewMode !== "none") {
          void Promise.race([
            resolveAvatar(room, message.sender).catch(() => undefined),
            new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 800)),
          ]).then((avatar) => void platform.notify?.(title, preview, room.id, { avatar, initials }));
        } else {
          void platform.notify?.(title, preview, room.id, { initials });
        }
      }
    }
  }
}
