import { rtcOverride } from "./rtc-override";
import { parseScreenShareMode, setScreenShareOptions, type ScreenShareMode } from "./screen-share";
import { defaultHeadSections, headSections, retentionChoices, audioRetentionChoices, type HeadSections } from "./call-transcript-doc";
import type { DesktopPetSettings, PetLevel, PetSize } from "../desktop/pet-contract.cjs";
import { parseSlashSnippets, type SlashSnippet } from "./extensions";
import { foldCase, getLocale, isSupportedLanguageSetting, setDateTimeFormats, type DateFormat, type TimeFormat } from "./i18n";
import {
  accentGradientIds, animChatSwitchIds, animMessageDeleteIds, animMessageEditIds,
  animMessageEnterIds, animMessageSendIds, animModalIds, animReactionIds, animReplyJumpIds,
  animScrollIds, animTypingIds, avatarShapeIds, motionScaleIds, paletteIds,
  type AccentGradientId, type AvatarShapeId, type MotionScaleId, type PaletteId,
} from "./designs";
import { noiseGateRange } from "./noise-gate";
import { notifyStyles, type NotifyStyle } from "./notifications";
import { defaultSounds, parseSounds, setCustomSoundLibrary, type CustomSound, type SoundSettings } from "./sounds";
import { parseSavedProfiles, type SavedProfile } from "./profiles";
import { applyThemeV2 } from "./theme-engine";
import { defaultShortcuts, parseShortcuts, type Shortcuts, defaultGlobalShortcuts, parseGlobalShortcuts, type GlobalShortcuts } from "./shortcuts";

export type SendKey = "enter" | "ctrl-enter";
export type LongMessageMode = "ask" | "split" | "file";
export type ImageZoomAnchor = "center" | "cursor";
export type ChatStyle = "bubbles" | "flat" | "irc";
/** Which side own messages sit on, in bubbles and in the flat style. */
export type OwnSide = "right" | "left";
export type OwnBubble = "accent" | "neutral";
export type MetaPlacement = "in" | "out";
export type MessageSpacing = "compact" | "normal" | "relaxed";
export type SidebarWidth = "compact" | "normal" | "wide";
export type NotificationMode = "all" | "mentions" | "off";
/** Corner of the monitor where a desktop notification appears. */
export type ToastCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type ChatWallpaper = "none" | "aurora" | "dots" | "warm" | "grid" | "mesh" | "custom";
export type WallpaperFit = "cover" | "contain" | "tile";
export type PowerSavingMode = "off" | "auto" | "on";
export type CallInputMode = "vad" | "ptt";
export type OverlayCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type OverlayHookMode = "auto" | "window" | "native";
export type ModalBackdropStyle = "frost" | "blur" | "dim";
export type FontFamilyChoice = "default" | "system" | "rounded" | "humanist" | "serif" | "verdana" | "mono";
export type CodeFontChoice = "mono-system" | "cascadia" | "consolas" | "courier" | "fira" | "jetbrains";

export type TranscriptLiveView = "open" | "collapsed" | "hidden";
export type NotificationPreviewMode = "full" | "name" | "none";

export type Preferences = {
  language: string;
  callAudioInput: string;
  callAudioOutput: string;
  callCamera: string;
  callOutputVolume: number;
  callSpeechCompression: boolean;
  callSpeechClarity: boolean;
  callVoiceKoalaUsers: string[];
  callRing: boolean;
  screenShareMode: ScreenShareMode;
  screenShareAudio: boolean;
  callNoiseSuppression: boolean;
  callEchoCancellation: boolean;
  callAutomaticGain: boolean;
  callNoiseGate: boolean;
  /** Level in dBFS from which the gate opens. */
  callNoiseGateThreshold: number;
  /** TeamSpeak-style "speaking while muted" warnings (#101). */
  callMutedSpeakingNotify: boolean;
  callMutedSpeakingSound: boolean;
  callMutedSpeakingOverlay: boolean;
  callFloatX: number;
  callFloatY: number;
  shortcuts: Shortcuts;
  globalShortcuts: GlobalShortcuts;
  /** Desktop: look for a newer release shortly after the start and every few hours. */
  autoUpdateCheck: boolean;
  /** Website previews for links, built by the homeserver; separately for encrypted chats. */
  /** Own LiveKit token service for calls; empty follows the homeserver. */
  rtcServiceUrl: string;
  linkPreviews: boolean;
  linkPreviewsEncrypted: boolean;
  /** Map picture for shared locations, loaded from OpenStreetMap. */
  mapPreviews: boolean;
  readOnOpen: "manual" | "private" | "public";
  /** 1 once `readOnOpen` defaults to `public` (F-38); older profiles still on `manual` are moved over once. */
  readDefaultsVersion: number;
  defaultMessageTtl: number;
  sendKey: SendKey;
  longMessageMode: LongMessageMode;
  chatStyle: ChatStyle;
  ownSide: OwnSide;
  /** Own bubbles in the accent colour or neutral. */
  ownBubble: OwnBubble;
  /** Time and send state inside the bubble or next to it. */
  metaPlacement: MetaPlacement;
  sidebarWidth: SidebarWidth;
  /** Dragged sidebar width in pixels; 0 follows the preset. */
  sidebarPx: number;
  sidebarCollapsed: boolean;
  sidebarRail: boolean;
  groupMessages: boolean;
  customAccent: string;
  allowUnverifiedDevices: boolean;
  desktopNotifications: NotificationMode;
  notificationPreview: boolean;
  /** Three-level toast/notification privacy: full text, sender/room name only, or neutral label. */
  notificationPreviewMode: NotificationPreviewMode;
  /** Desktop notifications: which corner of which monitor, and how long they stay. */
  toastCorner: ToastCorner;
  /** "primary", "cursor", "window" or the id of one monitor as text. */
  toastDisplay: string;
  toastSeconds: number;
  /** Version whose update banner the owner put away; a newer release shows up again. */
  dismissedUpdate: string;
  autoLoadImages: boolean;
  compressImages: boolean;
  imageZoomAnchor: ImageZoomAnchor;
  sendTyping: boolean;
  closeToTray: boolean;
  launchAtLogin: boolean;
  startMinimized: boolean;
  notificationSound: boolean;
  notificationVolume: number;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  customOwnBubble: string;
  customOtherBubble: string;
  customBg: string;
  chatWallpaper: ChatWallpaper;
  wallpaperDim: number;
  modalBackdropStyle: ModalBackdropStyle;
  modalBackdropBlur: number;
  modalBackdropDim: number;
  fontFamily: FontFamilyChoice;
  codeFont: CodeFontChoice;
  bubbleRadius: number;
  reduceMotion: boolean;
  /** Colour palette of the design (see designs.ts). */
  palette: PaletteId;
  accentGradient: AccentGradientId;
  avatarShape: AvatarShapeId;
  motionScale: MotionScaleId;
  animMessageEnter: typeof animMessageEnterIds[number];
  animMessageSend: typeof animMessageSendIds[number];
  animMessageDelete: typeof animMessageDeleteIds[number];
  animMessageEdit: typeof animMessageEditIds[number];
  animReplyJump: typeof animReplyJumpIds[number];
  animScroll: typeof animScrollIds[number];
  animChatSwitch: typeof animChatSwitchIds[number];
  animReaction: typeof animReactionIds[number];
  animModal: typeof animModalIds[number];
  animTyping: typeof animTypingIds[number];
  /** Font of the interface itself; messages follow `fontFamily`. */
  uiFont: FontFamilyChoice;
  /** Sizes in px and line height in percent; 0 follows the design. */
  uiFontSize: number;
  messageFontSize: number;
  lineHeight: number;
  codeFontSize: number;
  /** Zoom of the whole desktop window in percent. */
  uiZoom: number;
  timeFormat: TimeFormat;
  dateFormat: DateFormat;
  showAllTimestamps: boolean;
  messageSpacing: MessageSpacing;
  bubbleWidth: number;
  showReadAvatars: boolean;
  showTypingIndicator: boolean;
  spellcheck: boolean;
  /** F-48: optional private GIF search (disabled by default; user supplies own endpoint/key). */
  gifSearchEnabled: boolean;
  gifSearchEndpoint: string;
  gifSearchApiKey: string;
  /** Last app version whose "What's new" changelog the user has seen on this device. */
  lastSeenVersion: string;
  sounds: SoundSettings;
  messageStyle: NotifyStyle;
  mentionStyle: NotifyStyle;
  callStyle: NotifyStyle;
  quietHoursAllowMentions: boolean;
  /** Notification rule given to rooms joined from now on. */
  newRoomMode: NotificationMode | "inherit";
  /** Formatting bar and occasional composer tools unfolded. */
  composerExpanded: boolean;
  /** Pixel koala companion in the empty chat view. */
  koalaPet: boolean;
  desktopPet: boolean;
  desktopPetSize: PetSize;
  desktopPetAlwaysOnTop: boolean;
  desktopPetLevel: PetLevel;
  keywordHighlights: string;
  lockPinHash: string;
  autoLockMinutes: number;
  customCssVars: string;
  customCssEnabled: boolean;
  customCss: string;
  customWallpaperFile: string;
  customWallpaperBlur: number;
  customWallpaperFit: WallpaperFit;
  powerLevelColors: boolean;
  pauseAnimatedAvatars: boolean;
  powerSavingMode: PowerSavingMode;
  disableGpu: boolean;
  customSounds: CustomSound[];
  savedProfiles: SavedProfile[];
  callInputMode: CallInputMode;
  callPttKey: string;
  callPttReleaseDelayMs: number;
  callInputGain: number;
  callStereoMode: boolean;
  callUserVolumes: Record<string, number>;
  callUserMuted: string[];
  overlayEnabled: boolean;
  overlayCorner: OverlayCorner;
  overlayDisplay: string;
  overlayOpacity: number;
  overlayScale: number;
  overlaySpeakingOnly: boolean;
  overlayShowAvatars: boolean;
  overlayLocked: boolean;
  overlayCompact: boolean;
  overlayHookMode: OverlayHookMode;
  slashSnippets: SlashSnippet[];
  /** Bundled extensions switched on or off by the owner; missing ids use the extension's default. */
  extensions: Record<string, boolean>;
  /** Message notifications per account; a missing account follows `desktopNotifications`. */
  accountNotifications: Record<string, NotificationMode>;
  /** Privacy & Power-User controls (Phase 1 roadmap). */
  forceTurnRelay: boolean;
  stripMediaMetadata: boolean;
  contentProtection: boolean;
  blurOnUnfocus: boolean;
  developerMode: boolean;
  spellcheckLanguages: string[];
  /** Optional per-room custom wallpaper asset filenames (keyed by roomId). */
  roomWallpapers: Record<string, string>;
  /** Phase 2-4 roadmap controls: accessibility, calls, badges, battery, streamer, sync, proxy, cache. */
  uiSaturation: number;
  focusRingBoost: boolean;
  autoplayGifs: "always" | "hover" | "never";
  mirrorLocalVideo: boolean;
  badgeIgnoreMuted: boolean;
  badgeMentionsOnly: boolean;
  flashFrameOnMessage: boolean;
  pausePetOnBattery: boolean;
  streamerMode: boolean;
  syncPreferencesEnabled: boolean;
  mediaCacheLimitMb: number;
  onboardingDismissed: boolean;
  proxyRules: string;
  quickReactions: string[];
  contactNotes: Record<string, string>;
  /** F-46: start the transcript by itself once a call is connected. */
  transcriptAuto: boolean;
  /** Language Whisper is told for the whole call; `auto` jumps between languages on short sections. */
  transcriptLanguage: "de" | "en" | "auto";
  transcriptQuality: "base" | "small" | "turbo";
  transcriptVad: boolean;
  /** Optional comma-separated glossary passed to Whisper as --prompt (names, jargon, product terms). */
  transcriptGlossary: string;
  dictationVoiceCommands: boolean;
  /** Days before a transcript goes to the trash; 0 keeps them. */
  transcriptRetentionDays: number;
  /** F-46 M3: days to keep the audio of transcribed sections; 0 (default) keeps none. Over 7 only by explicit choice. */
  transcriptAudioDays: number;
  /** F-46 M4: live suggestions (chips) while a transcript runs; they never act without a click. */
  transcriptChips: boolean;
  /** The live text in the call panel: open, folded to its heading, or hidden until the transcript menu shows it again. */
  transcriptLiveView: TranscriptLiveView;
  /** AI profile that writes the head; empty writes none. */
  transcriptSummaryProfile: string;
  /** Sections of the head, in the fixed order of the template. */
  transcriptSections: HeadSections;
};

export const defaultPreferences: Preferences = {
  language: "de",
  callAudioInput: "",
  callAudioOutput: "",
  callCamera: "",
  callOutputVolume: 100,
  callSpeechCompression: false,
  callSpeechClarity: false,
  callVoiceKoalaUsers: [],
  callRing: true,
  screenShareMode: "detail",
  screenShareAudio: false,
  callNoiseSuppression: true,
  callEchoCancellation: true,
  callAutomaticGain: true,
  callNoiseGate: true,
  callNoiseGateThreshold: -50,
  callMutedSpeakingNotify: true,
  callMutedSpeakingSound: true,
  callMutedSpeakingOverlay: true,
  callFloatX: -1,
  callFloatY: -1,
  shortcuts: defaultShortcuts,
  globalShortcuts: { ...defaultGlobalShortcuts },
  autoUpdateCheck: true,
  rtcServiceUrl: "",
  linkPreviews: true,
  linkPreviewsEncrypted: true,
  mapPreviews: true,
  readOnOpen: "public",
  readDefaultsVersion: 1,
  defaultMessageTtl: 0,
  sendKey: "enter",
  longMessageMode: "ask",
  chatStyle: "bubbles",
  ownSide: "right",
  ownBubble: "accent",
  metaPlacement: "in",
  sidebarWidth: "normal",
  sidebarPx: 0,
  sidebarCollapsed: false,
  sidebarRail: false,
  groupMessages: true,
  customAccent: "",
  allowUnverifiedDevices: false,
  desktopNotifications: "all",
  notificationPreview: true,
  notificationPreviewMode: "full",
  toastCorner: "bottom-right",
  toastDisplay: "primary",
  toastSeconds: 6,
  dismissedUpdate: "",
  autoLoadImages: true,
  compressImages: false,
  imageZoomAnchor: "center",
  sendTyping: true,
  closeToTray: true,
  launchAtLogin: false,
  startMinimized: false,
  notificationSound: true,
  notificationVolume: 100,
  quietHoursEnabled: false,
  quietHoursStart: "22:00",
  quietHoursEnd: "07:00",
  customOwnBubble: "",
  customOtherBubble: "",
  customBg: "",
  chatWallpaper: "none",
  wallpaperDim: 0,
  modalBackdropStyle: "frost",
  modalBackdropBlur: 12,
  modalBackdropDim: 52,
  fontFamily: "default",
  codeFont: "mono-system",
  bubbleRadius: 0,
  reduceMotion: false,
  palette: "koala",
  accentGradient: "none",
  avatarShape: "circle",
  motionScale: "normal",
  animMessageEnter: "glide",
  animMessageSend: "flight",
  animMessageDelete: "dissolve",
  animMessageEdit: "highlight",
  animReplyJump: "glow",
  animScroll: "smooth",
  animChatSwitch: "crossfade",
  animReaction: "pop",
  animModal: "spring",
  animTyping: "dots",
  uiFont: "default",
  uiFontSize: 0,
  messageFontSize: 0,
  lineHeight: 0,
  codeFontSize: 0,
  uiZoom: 100,
  timeFormat: "system",
  dateFormat: "system",
  showAllTimestamps: false,
  messageSpacing: "normal",
  bubbleWidth: 0,
  showReadAvatars: true,
  showTypingIndicator: true,
  spellcheck: true,
  gifSearchEnabled: false,
  gifSearchEndpoint: "",
  gifSearchApiKey: "",
  lastSeenVersion: "",
  sounds: defaultSounds,
  messageStyle: "preview",
  mentionStyle: "preview",
  callStyle: "preview",
  quietHoursAllowMentions: false,
  newRoomMode: "inherit",
  composerExpanded: false,
  koalaPet: true,
  desktopPet: false,
  desktopPetSize: "medium",
  desktopPetAlwaysOnTop: true,
  desktopPetLevel: "floating",
  keywordHighlights: "",
  lockPinHash: "",
  autoLockMinutes: 0,
  customCssVars: "",
  customCssEnabled: false,
  customCss: "",
  customWallpaperFile: "",
  customWallpaperBlur: 0,
  customWallpaperFit: "cover",
  powerLevelColors: false,
  pauseAnimatedAvatars: false,
  powerSavingMode: "auto",
  disableGpu: false,
  customSounds: [],
  savedProfiles: [],
  callInputMode: "vad",
  callPttKey: "Space",
  callPttReleaseDelayMs: 120,
  callInputGain: 100,
  callStereoMode: false,
  callUserVolumes: {},
  callUserMuted: [],
  overlayEnabled: false,
  overlayCorner: "top-left",
  overlayDisplay: "primary",
  overlayOpacity: 90,
  overlayScale: 100,
  overlaySpeakingOnly: false,
  overlayShowAvatars: true,
  overlayLocked: true,
  overlayCompact: false,
  overlayHookMode: "auto",
  slashSnippets: [],
  extensions: {},
  accountNotifications: {},
  forceTurnRelay: false,
  stripMediaMetadata: true,
  contentProtection: false,
  blurOnUnfocus: false,
  developerMode: false,
  spellcheckLanguages: [],
  roomWallpapers: {},
  uiSaturation: 100,
  focusRingBoost: false,
  autoplayGifs: "always",
  mirrorLocalVideo: true,
  badgeIgnoreMuted: false,
  badgeMentionsOnly: false,
  flashFrameOnMessage: false,
  pausePetOnBattery: true,
  streamerMode: false,
  syncPreferencesEnabled: false,
  mediaCacheLimitMb: 256,
  onboardingDismissed: false,
  proxyRules: "",
  quickReactions: ["👍", "❤️", "😂", "😮", "😢"],
  contactNotes: {},
  transcriptAuto: false,
  transcriptLanguage: "de",
  transcriptQuality: "base",
  transcriptVad: false,
  transcriptGlossary: "",
  dictationVoiceCommands: true,
  transcriptRetentionDays: 30,
  transcriptAudioDays: 0,
  transcriptChips: true,
  transcriptLiveView: "open",
  transcriptSummaryProfile: "",
  transcriptSections: { ...defaultHeadSections },
};

export const sidebarMinPx = 230;
export const sidebarMaxPx = 560;
export const sidebarRailPx = 72;
export const sidebarRailSnapPx = 150;
const sendKeys = new Set<SendKey>(["enter", "ctrl-enter"]);
const longModes = new Set<LongMessageMode>(["ask", "split", "file"]);
const chatStyles = new Set<ChatStyle>(["bubbles", "flat", "irc"]);
const sidebarWidths = new Set<SidebarWidth>(["compact", "normal", "wide"]);
const notifyModes = new Set<NotificationMode>(["all", "mentions", "off"]);
const toastCornerChoices: readonly ToastCorner[] = ["top-right", "top-left", "bottom-right", "bottom-left"];
const wallpapers = new Set<ChatWallpaper>(["none", "aurora", "dots", "warm", "grid", "mesh", "custom"]);
const modalBackdropStyles = new Set<ModalBackdropStyle>(["frost", "blur", "dim"]);
const fontFamilies = new Set<FontFamilyChoice>(["default", "system", "rounded", "humanist", "serif", "verdana", "mono"]);
const codeFonts = new Set<CodeFontChoice>(["mono-system", "cascadia", "consolas", "courier", "fira", "jetbrains"]);

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? value as T : fallback;
}

function truncateUtf8(text: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(text).byteLength <= maxBytes) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (encoder.encode(text.slice(0, mid)).byteLength <= maxBytes) low = mid;
    else high = mid - 1;
  }
  return text.slice(0, low);
}
function sized(value: unknown, min: number, max: number, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(Math.min(max, Math.max(min, value))) : fallback;
}
const autoLockChoices = new Set([0, 5, 15, 30]);

function parseHexColor(value: unknown): string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : "";
}

/** https, or http on the local lab; anything else counts as not set. */
export function parseRtcService(value: unknown): string {
  if (typeof value !== "string" || value.length > 2048) return "";
  try {
    const url = new URL(value.trim());
    const lab = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if ((url.protocol !== "https:" && !lab) || url.username || url.password || url.search || url.hash) return "";
    return url.href.replace(/\/+$/u, "");
  } catch { return ""; }
}

function parseAccountNotifications(value: unknown): Record<string, NotificationMode> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, NotificationMode] =>
    entry[0].startsWith("@") && ["all", "mentions", "off"].includes(entry[1] as string)).slice(0, 50));
}

export function parsePreferences(value: unknown): Preferences {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { ...defaultPreferences };
  const input = value as Record<string, unknown>;
  const rawLang = typeof input.language === "string" ? input.language.trim().toLowerCase() : "";
  return {
    language: isSupportedLanguageSetting(rawLang) ? rawLang : defaultPreferences.language,
    callAudioInput: typeof input.callAudioInput === "string" ? input.callAudioInput.slice(0, 256) : "",
    callAudioOutput: typeof input.callAudioOutput === "string" ? input.callAudioOutput.slice(0, 256) : "",
    callCamera: typeof input.callCamera === "string" ? input.callCamera.slice(0, 256) : "",
    callOutputVolume: typeof input.callOutputVolume === "number" && Number.isFinite(input.callOutputVolume)
      ? Math.min(300, Math.max(1, Math.round(input.callOutputVolume))) : defaultPreferences.callOutputVolume,
    callSpeechCompression: input.callSpeechCompression === true,
    callSpeechClarity: input.callSpeechClarity === true,
    callVoiceKoalaUsers: Array.isArray(input.callVoiceKoalaUsers)
      ? [...new Set(input.callVoiceKoalaUsers.filter((id): id is string => typeof id === "string" && /^@[^\s:]+:[^\s]+$/u.test(id) && id.length <= 255))].slice(0, 256)
      : [],
    callRing: input.callRing !== false,
    screenShareMode: parseScreenShareMode(input.screenShareMode),
    screenShareAudio: input.screenShareAudio === true,
    callNoiseSuppression: input.callNoiseSuppression !== false,
    callEchoCancellation: input.callEchoCancellation !== false,
    callAutomaticGain: input.callAutomaticGain !== false,
    callNoiseGate: input.callNoiseGate !== false,
    callNoiseGateThreshold: typeof input.callNoiseGateThreshold === "number" && Number.isFinite(input.callNoiseGateThreshold)
      ? Math.min(noiseGateRange.max, Math.max(noiseGateRange.min, Math.round(input.callNoiseGateThreshold))) : defaultPreferences.callNoiseGateThreshold,
    callMutedSpeakingNotify: input.callMutedSpeakingNotify !== false,
    callMutedSpeakingSound: input.callMutedSpeakingSound !== false,
    callMutedSpeakingOverlay: input.callMutedSpeakingOverlay !== false,
    callFloatX: typeof input.callFloatX === "number" && Number.isFinite(input.callFloatX) && input.callFloatX >= -1 && input.callFloatX <= 10_000
      ? Math.round(input.callFloatX) : -1,
    callFloatY: typeof input.callFloatY === "number" && Number.isFinite(input.callFloatY) && input.callFloatY >= -1 && input.callFloatY <= 10_000
      ? Math.round(input.callFloatY) : -1,
    shortcuts: parseShortcuts(input.shortcuts),
    globalShortcuts: parseGlobalShortcuts(input.globalShortcuts),
    autoUpdateCheck: typeof input.autoUpdateCheck === "boolean" ? input.autoUpdateCheck : defaultPreferences.autoUpdateCheck,
    rtcServiceUrl: parseRtcService(input.rtcServiceUrl),
    linkPreviews: typeof input.linkPreviews === "boolean" ? input.linkPreviews : defaultPreferences.linkPreviews,
    linkPreviewsEncrypted: typeof input.linkPreviewsEncrypted === "boolean" ? input.linkPreviewsEncrypted : defaultPreferences.linkPreviewsEncrypted,
    mapPreviews: typeof input.mapPreviews === "boolean" ? input.mapPreviews : defaultPreferences.mapPreviews,
    // Profiles saved before 0.6.3 stored `manual` as the default, not as a choice: they move to `public`.
    readOnOpen: input.readOnOpen === "private" || input.readOnOpen === "public" ? input.readOnOpen
      : input.readOnOpen === "manual" && input.readDefaultsVersion === 1 ? "manual" : "public",
    readDefaultsVersion: 1,
    defaultMessageTtl: typeof input.defaultMessageTtl === "number" &&
      [60_000, 3_600_000, 86_400_000].includes(input.defaultMessageTtl) ? input.defaultMessageTtl : 0,
    sendKey: sendKeys.has(input.sendKey as SendKey) ? input.sendKey as SendKey : defaultPreferences.sendKey,
    longMessageMode: longModes.has(input.longMessageMode as LongMessageMode)
      ? input.longMessageMode as LongMessageMode : defaultPreferences.longMessageMode,
    // "bubbles-left" was a chat style before the side became its own choice; it is now bubbles on the left.
    chatStyle: input.chatStyle === "bubbles-left" ? "bubbles" : chatStyles.has(input.chatStyle as ChatStyle)
      ? input.chatStyle as ChatStyle : defaultPreferences.chatStyle,
    // Profiles from before the choice keep what they showed: own messages on the left in bubbles-left and flat.
    ownSide: input.ownSide === "left" || input.ownSide === "right" ? input.ownSide
      : input.chatStyle === "bubbles-left" || input.chatStyle === "flat" ? "left" : defaultPreferences.ownSide,
    sidebarWidth: sidebarWidths.has(input.sidebarWidth as SidebarWidth)
      ? input.sidebarWidth as SidebarWidth : defaultPreferences.sidebarWidth,
    sidebarPx: typeof input.sidebarPx === "number" && Number.isFinite(input.sidebarPx) && input.sidebarPx > 0
      ? Math.round(Math.min(sidebarMaxPx, Math.max(sidebarMinPx, input.sidebarPx))) : 0,
    sidebarCollapsed: input.sidebarCollapsed === true,
    sidebarRail: input.sidebarRail === true,
    ownBubble: input.ownBubble === "neutral" ? "neutral" : "accent",
    metaPlacement: input.metaPlacement === "out" ? "out" : "in",
    groupMessages: typeof input.groupMessages === "boolean" ? input.groupMessages : defaultPreferences.groupMessages,
    customAccent: parseHexColor(input.customAccent),
    allowUnverifiedDevices: typeof input.allowUnverifiedDevices === "boolean"
      ? input.allowUnverifiedDevices : defaultPreferences.allowUnverifiedDevices,
    desktopNotifications: notifyModes.has(input.desktopNotifications as NotificationMode)
      ? input.desktopNotifications as NotificationMode : defaultPreferences.desktopNotifications,
    notificationPreview: typeof input.notificationPreview === "boolean"
      ? input.notificationPreview : defaultPreferences.notificationPreview,
    notificationPreviewMode: input.notificationPreviewMode === "full" || input.notificationPreviewMode === "name" || input.notificationPreviewMode === "none"
      ? input.notificationPreviewMode
      : (input.notificationPreview === false ? "none" : "full"),
    toastCorner: oneOf(input.toastCorner, toastCornerChoices, defaultPreferences.toastCorner),
    toastDisplay: typeof input.toastDisplay === "string" && /^(?:primary|cursor|window|\d{1,20})$/u.test(input.toastDisplay)
      ? input.toastDisplay : defaultPreferences.toastDisplay,
    toastSeconds: typeof input.toastSeconds === "number" && Number.isFinite(input.toastSeconds)
      ? Math.min(30, Math.max(3, Math.round(input.toastSeconds))) : defaultPreferences.toastSeconds,
    dismissedUpdate: typeof input.dismissedUpdate === "string" && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/u.test(input.dismissedUpdate)
      ? input.dismissedUpdate : "",
    autoLoadImages: typeof input.autoLoadImages === "boolean"
      ? input.autoLoadImages : defaultPreferences.autoLoadImages,
    compressImages: typeof input.compressImages === "boolean"
      ? input.compressImages : defaultPreferences.compressImages,
    imageZoomAnchor: oneOf(input.imageZoomAnchor, ["center", "cursor"], defaultPreferences.imageZoomAnchor),
    sendTyping: typeof input.sendTyping === "boolean"
      ? input.sendTyping : defaultPreferences.sendTyping,
    closeToTray: typeof input.closeToTray === "boolean"
      ? input.closeToTray : defaultPreferences.closeToTray,
    launchAtLogin: typeof input.launchAtLogin === "boolean"
      ? input.launchAtLogin : defaultPreferences.launchAtLogin,
    startMinimized: typeof input.startMinimized === "boolean"
      ? input.startMinimized : defaultPreferences.startMinimized,
    notificationSound: typeof input.notificationSound === "boolean"
      ? input.notificationSound : defaultPreferences.notificationSound,
    notificationVolume: typeof input.notificationVolume === "number" && Number.isFinite(input.notificationVolume)
      ? Math.min(100, Math.max(0, Math.round(input.notificationVolume))) : defaultPreferences.notificationVolume,
    quietHoursEnabled: typeof input.quietHoursEnabled === "boolean"
      ? input.quietHoursEnabled : defaultPreferences.quietHoursEnabled,
    quietHoursStart: typeof input.quietHoursStart === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(input.quietHoursStart)
      ? input.quietHoursStart : defaultPreferences.quietHoursStart,
    quietHoursEnd: typeof input.quietHoursEnd === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(input.quietHoursEnd)
      ? input.quietHoursEnd : defaultPreferences.quietHoursEnd,
    customOwnBubble: parseHexColor(input.customOwnBubble),
    customOtherBubble: parseHexColor(input.customOtherBubble),
    customBg: parseHexColor(input.customBg),
    chatWallpaper: wallpapers.has(input.chatWallpaper as ChatWallpaper)
      ? input.chatWallpaper as ChatWallpaper : defaultPreferences.chatWallpaper,
    wallpaperDim: typeof input.wallpaperDim === "number" && Number.isFinite(input.wallpaperDim)
      ? Math.max(0, Math.min(80, Math.round(input.wallpaperDim))) : defaultPreferences.wallpaperDim,
    modalBackdropStyle: modalBackdropStyles.has(input.modalBackdropStyle as ModalBackdropStyle)
      ? input.modalBackdropStyle as ModalBackdropStyle : defaultPreferences.modalBackdropStyle,
    modalBackdropBlur: typeof input.modalBackdropBlur === "number" && Number.isFinite(input.modalBackdropBlur)
      ? Math.max(0, Math.min(32, Math.round(input.modalBackdropBlur))) : defaultPreferences.modalBackdropBlur,
    modalBackdropDim: typeof input.modalBackdropDim === "number" && Number.isFinite(input.modalBackdropDim)
      ? Math.max(0, Math.min(90, Math.round(input.modalBackdropDim))) : defaultPreferences.modalBackdropDim,
    fontFamily: fontFamilies.has(input.fontFamily as FontFamilyChoice)
      ? input.fontFamily as FontFamilyChoice : defaultPreferences.fontFamily,
    codeFont: codeFonts.has(input.codeFont as CodeFontChoice)
      ? input.codeFont as CodeFontChoice : defaultPreferences.codeFont,
    bubbleRadius: typeof input.bubbleRadius === "number" && Number.isFinite(input.bubbleRadius) && input.bubbleRadius >= 4
      ? Math.max(4, Math.min(22, Math.round(input.bubbleRadius))) : 0,
    reduceMotion: typeof input.reduceMotion === "boolean" ? input.reduceMotion : defaultPreferences.reduceMotion,
    palette: oneOf(input.palette, paletteIds, "koala"),
    accentGradient: oneOf(input.accentGradient, accentGradientIds, "none"),
    avatarShape: oneOf(input.avatarShape, avatarShapeIds, "circle"),
    motionScale: oneOf(input.motionScale, motionScaleIds, "normal"),
    animMessageEnter: oneOf(input.animMessageEnter, animMessageEnterIds, "glide"),
    animMessageSend: oneOf(input.animMessageSend, animMessageSendIds, "flight"),
    animMessageDelete: oneOf(input.animMessageDelete, animMessageDeleteIds, "dissolve"),
    animMessageEdit: oneOf(input.animMessageEdit, animMessageEditIds, "highlight"),
    animReplyJump: oneOf(input.animReplyJump, animReplyJumpIds, "glow"),
    animScroll: oneOf(input.animScroll, animScrollIds, "smooth"),
    animChatSwitch: oneOf(input.animChatSwitch, animChatSwitchIds, "crossfade"),
    animReaction: oneOf(input.animReaction, animReactionIds, "pop"),
    animModal: oneOf(input.animModal, animModalIds, "spring"),
    animTyping: input.animTyping === "wave" ? "bars"
      : input.animTyping === "pulse" ? "bar"
      : oneOf(input.animTyping, animTypingIds, "dots"),
    uiFont: fontFamilies.has(input.uiFont as FontFamilyChoice) ? input.uiFont as FontFamilyChoice : "default",
    uiFontSize: sized(input.uiFontSize, 12, 18),
    messageFontSize: sized(input.messageFontSize, 12, 22),
    lineHeight: sized(input.lineHeight, 120, 200),
    codeFontSize: sized(input.codeFontSize, 11, 20),
    uiZoom: sized(input.uiZoom, 70, 200, 100),
    timeFormat: oneOf(input.timeFormat, ["system", "24h", "12h"], "system"),
    dateFormat: oneOf(input.dateFormat, ["system", "dmy", "mdy", "iso"], "system"),
    showAllTimestamps: input.showAllTimestamps === true,
    messageSpacing: oneOf(input.messageSpacing, ["compact", "normal", "relaxed"], "normal"),
    bubbleWidth: sized(input.bubbleWidth, 55, 95),
    showReadAvatars: input.showReadAvatars !== false,
    showTypingIndicator: input.showTypingIndicator !== false,
    spellcheck: input.spellcheck !== false,
    gifSearchEnabled: input.gifSearchEnabled === true,
    gifSearchEndpoint: typeof input.gifSearchEndpoint === "string" ? input.gifSearchEndpoint.trim().slice(0, 300) : "",
    gifSearchApiKey: typeof input.gifSearchApiKey === "string" ? input.gifSearchApiKey.trim().slice(0, 200) : "",
    lastSeenVersion: typeof input.lastSeenVersion === "string" ? input.lastSeenVersion.trim().slice(0, 32) : "",
    sounds: parseSounds(input.sounds),
    messageStyle: oneOf(input.messageStyle, notifyStyles, "preview"),
    mentionStyle: oneOf(input.mentionStyle, notifyStyles, "preview"),
    callStyle: oneOf(input.callStyle, notifyStyles, "preview"),
    quietHoursAllowMentions: input.quietHoursAllowMentions === true,
    newRoomMode: oneOf(input.newRoomMode, ["inherit", "all", "mentions", "off"], "inherit"),
    composerExpanded: input.composerExpanded === true,
    koalaPet: typeof input.koalaPet === "boolean" ? input.koalaPet : defaultPreferences.koalaPet,
    desktopPet: typeof input.desktopPet === "boolean" ? input.desktopPet : defaultPreferences.desktopPet,
    desktopPetSize: oneOf(input.desktopPetSize, ["small", "medium", "large"], defaultPreferences.desktopPetSize),
    desktopPetAlwaysOnTop: typeof input.desktopPetAlwaysOnTop === "boolean" ? input.desktopPetAlwaysOnTop : defaultPreferences.desktopPetAlwaysOnTop,
    desktopPetLevel: oneOf(input.desktopPetLevel, ["floating", "screen-saver"], defaultPreferences.desktopPetLevel),
    keywordHighlights: typeof input.keywordHighlights === "string" ? input.keywordHighlights.slice(0, 500) : "",
    lockPinHash: typeof input.lockPinHash === "string" && (/^[0-9a-f]{64}$/iu.test(input.lockPinHash) ||
      /^pbkdf2\$\d{5,7}\$[A-Za-z0-9+/=]{16,64}\$[0-9a-f]{64}$/u.test(input.lockPinHash))
      ? (input.lockPinHash.startsWith("pbkdf2$") ? input.lockPinHash : input.lockPinHash.toLowerCase()) : "",
    autoLockMinutes: typeof input.autoLockMinutes === "number" && autoLockChoices.has(input.autoLockMinutes)
      ? input.autoLockMinutes : 0,
    customCssVars: typeof input.customCssVars === "string" ? input.customCssVars.slice(0, 4_000) : "",
    customCssEnabled: input.customCssEnabled === true,
    customCss: typeof input.customCss === "string" ? truncateUtf8(input.customCss, 64 * 1024) : "",
    customWallpaperFile: typeof input.customWallpaperFile === "string" && /^[a-z0-9][a-z0-9._-]{0,80}$/iu.test(input.customWallpaperFile)
      ? input.customWallpaperFile : "",
    customWallpaperBlur: typeof input.customWallpaperBlur === "number" && Number.isFinite(input.customWallpaperBlur)
      ? Math.max(0, Math.min(30, Math.round(input.customWallpaperBlur))) : 0,
    customWallpaperFit: oneOf(input.customWallpaperFit, ["cover", "contain", "tile"], "cover"),
    powerLevelColors: input.powerLevelColors === true,
    pauseAnimatedAvatars: input.pauseAnimatedAvatars === true,
    powerSavingMode: oneOf(input.powerSavingMode, ["off", "auto", "on"], "auto"),
    disableGpu: input.disableGpu === true,
    customSounds: parseCustomSounds(input.customSounds),
    savedProfiles: parseSavedProfiles(input.savedProfiles),
    callInputMode: oneOf(input.callInputMode, ["vad", "ptt"], "vad"),
    callPttKey: typeof input.callPttKey === "string" && input.callPttKey.length <= 24 ? input.callPttKey : "Space",
    callPttReleaseDelayMs: typeof input.callPttReleaseDelayMs === "number" && Number.isFinite(input.callPttReleaseDelayMs)
      ? Math.max(0, Math.min(500, Math.round(input.callPttReleaseDelayMs))) : 120,
    callInputGain: typeof input.callInputGain === "number" && Number.isFinite(input.callInputGain)
      ? Math.max(0, Math.min(200, Math.round(input.callInputGain))) : 100,
    callStereoMode: input.callStereoMode === true,
    callUserVolumes: parseUserVolumes(input.callUserVolumes),
    callUserMuted: Array.isArray(input.callUserMuted)
      ? input.callUserMuted.filter((id): id is string => typeof id === "string" && id.startsWith("@") && id.length <= 255).slice(0, 128) : [],
    overlayEnabled: input.overlayEnabled === true,
    overlayCorner: oneOf(input.overlayCorner, ["top-left", "top-right", "bottom-left", "bottom-right"], "top-left"),
    overlayDisplay: typeof input.overlayDisplay === "string" && (["primary", "cursor", "window"].includes(input.overlayDisplay) || /^\d{1,20}$/u.test(input.overlayDisplay))
      ? input.overlayDisplay : "primary",
    overlayOpacity: typeof input.overlayOpacity === "number" && Number.isFinite(input.overlayOpacity)
      ? Math.max(30, Math.min(100, Math.round(input.overlayOpacity))) : 90,
    overlayScale: typeof input.overlayScale === "number" && Number.isFinite(input.overlayScale)
      ? Math.max(75, Math.min(150, Math.round(input.overlayScale))) : 100,
    overlaySpeakingOnly: input.overlaySpeakingOnly === true,
    overlayShowAvatars: input.overlayShowAvatars !== false,
    overlayLocked: input.overlayLocked !== false,
    overlayCompact: input.overlayCompact === true,
    overlayHookMode: oneOf(input.overlayHookMode, ["auto", "window", "native"], "auto"),
    slashSnippets: parseSlashSnippets(input.slashSnippets),
    extensions: parseExtensionSwitches(input.extensions),
    accountNotifications: parseAccountNotifications(input.accountNotifications),
    forceTurnRelay: input.forceTurnRelay === true,
    stripMediaMetadata: input.stripMediaMetadata !== false,
    contentProtection: input.contentProtection === true,
    blurOnUnfocus: input.blurOnUnfocus === true,
    developerMode: input.developerMode === true,
    spellcheckLanguages: Array.isArray(input.spellcheckLanguages)
      ? input.spellcheckLanguages.filter((l): l is string => typeof l === "string" && /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/u.test(l)).slice(0, 8)
      : [],
    roomWallpapers: parseRoomWallpapers(input.roomWallpapers),
    uiSaturation: typeof input.uiSaturation === "number" && Number.isFinite(input.uiSaturation)
      ? Math.max(0, Math.min(100, Math.round(input.uiSaturation))) : 100,
    focusRingBoost: input.focusRingBoost === true,
    autoplayGifs: oneOf(input.autoplayGifs, ["always", "hover", "never"], "always"),
    mirrorLocalVideo: input.mirrorLocalVideo !== false,
    badgeIgnoreMuted: input.badgeIgnoreMuted === true,
    badgeMentionsOnly: input.badgeMentionsOnly === true,
    flashFrameOnMessage: input.flashFrameOnMessage === true,
    pausePetOnBattery: input.pausePetOnBattery !== false,
    streamerMode: input.streamerMode === true,
    syncPreferencesEnabled: input.syncPreferencesEnabled === true,
    mediaCacheLimitMb: typeof input.mediaCacheLimitMb === "number" && Number.isFinite(input.mediaCacheLimitMb)
      ? Math.max(64, Math.min(1024, Math.round(input.mediaCacheLimitMb))) : 256,
    onboardingDismissed: input.onboardingDismissed === true,
    proxyRules: typeof input.proxyRules === "string" && (input.proxyRules.trim() === "" || /^(?:https?|socks(?:4a?|5h?)):\/\/(?:[^\s/@]+@)?[a-z0-9._\-\[\]:]+$/iu.test(input.proxyRules.trim()))
      ? input.proxyRules.trim().slice(0, 256) : "",
    quickReactions: Array.isArray(input.quickReactions)
      ? input.quickReactions.filter((r): r is string => typeof r === "string" && r.trim().length > 0 && r.length <= 16).slice(0, 5)
      : ["👍", "❤️", "😂", "😮", "😢"],
    contactNotes: parseContactNotes(input.contactNotes),
    transcriptAuto: input.transcriptAuto === true,
    transcriptLanguage: oneOf(input.transcriptLanguage, ["de", "en", "auto"], "de"),
    transcriptQuality: oneOf(input.transcriptQuality, ["base", "small", "turbo"], "base"),
    transcriptVad: input.transcriptVad === true,
    transcriptGlossary: typeof input.transcriptGlossary === "string"
      ? input.transcriptGlossary.replace(/[\r\n\t]+/gu, " ").trim().slice(0, 220)
      : "",
    dictationVoiceCommands: input.dictationVoiceCommands !== false,
    transcriptRetentionDays: typeof input.transcriptRetentionDays === "number" &&
      (retentionChoices as readonly number[]).includes(input.transcriptRetentionDays) ? input.transcriptRetentionDays : 30,
    transcriptAudioDays: typeof input.transcriptAudioDays === "number" &&
      (audioRetentionChoices as readonly number[]).includes(input.transcriptAudioDays) ? input.transcriptAudioDays : 0,
    transcriptChips: input.transcriptChips !== false,
    transcriptLiveView: oneOf(input.transcriptLiveView, ["open", "collapsed", "hidden"], "open"),
    transcriptSummaryProfile: typeof input.transcriptSummaryProfile === "string" ? input.transcriptSummaryProfile.slice(0, 200) : "",
    transcriptSections: Object.fromEntries(headSections.map((section) => {
      const saved = (input.transcriptSections as Record<string, unknown> | undefined)?.[section];
      return [section, typeof saved === "boolean" ? saved : defaultHeadSections[section]];
    })) as HeadSections,
  };
}

let lastKeywordRaw: string | undefined;
let lastKeywordLocale: string | undefined;
let lastKeywordList: string[] = [];

export function parseKeywordTerms(raw: string): string[] {
  const locale = getLocale();
  if (raw === lastKeywordRaw && locale === lastKeywordLocale) return lastKeywordList;
  lastKeywordRaw = raw;
  lastKeywordLocale = locale;
  lastKeywordList = raw.split(",").map((s) => foldCase(s.trim())).filter((s) => s.length >= 2).slice(0, 24);
  return lastKeywordList;
}

function contrastInk(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) > 155 ? "#14151e" : "#ffffff";
}

let appliedZoom: number | undefined;
let appliedToast: string | undefined;

/** What the main process needs for the desktop toasts; also used by the settings live preview. */
export function toastSettings(prefs: Pick<Preferences, "toastCorner" | "toastDisplay" | "toastSeconds">) {
  return {
    corner: prefs.toastCorner,
    display: prefs.toastDisplay,
    durationMs: Math.min(30_000, Math.max(3_000, Math.round(prefs.toastSeconds * 1000))),
  };
}

export function desktopPetSettings(prefs: Preferences): DesktopPetSettings {
  return {
    enabled: prefs.desktopPet, size: prefs.desktopPetSize,
    alwaysOnTop: prefs.desktopPetAlwaysOnTop, level: prefs.desktopPetLevel, reduceMotion: prefs.reduceMotion,
  };
}

export function applyPreferences(prefs: Preferences) {
  rtcOverride.serviceUrl = prefs.rtcServiceUrl;
  setScreenShareOptions({ mode: prefs.screenShareMode, audio: prefs.screenShareAudio });
  if (setDateTimeFormats(prefs.timeFormat, prefs.dateFormat)) document.dispatchEvent(new CustomEvent("koala:formats"));
  const root = document.documentElement;
  root.dataset.chatStyle = prefs.chatStyle;
  root.dataset.ownSide = prefs.ownSide;
  root.dataset.sidebar = prefs.sidebarWidth;
  const rail = Boolean(prefs.sidebarRail && !prefs.sidebarCollapsed);
  root.toggleAttribute("data-sidebar-rail", rail);
  if (rail) {
    root.dataset.sidebarCustom = "true";
    root.style.setProperty("--sidebar-col", `${sidebarRailPx}px`);
  } else if (prefs.sidebarPx) {
    root.dataset.sidebarCustom = "true";
    root.style.setProperty("--sidebar-col", `${prefs.sidebarPx}px`);
  } else {
    delete root.dataset.sidebarCustom;
    root.style.removeProperty("--sidebar-col");
  }
  root.toggleAttribute("data-sidebar-collapsed", prefs.sidebarCollapsed);
  root.dataset.grouped = String(prefs.groupMessages);
  root.dataset.palette = prefs.palette;
  root.dataset.uiFont = prefs.uiFont;
  for (const [name, value, unit, scale] of [
    ["message-size", prefs.messageFontSize, "px", 1], ["message-leading", prefs.lineHeight, "", 100], ["code-size", prefs.codeFontSize, "px", 1],
  ] as const) {
    if (value) root.style.setProperty(`--${name}`, `${value / scale}${unit}`);
    else root.style.removeProperty(`--${name}`);
    root.toggleAttribute(`data-${name}`, Boolean(value));
  }
  root.style.fontSize = prefs.uiFontSize ? `${prefs.uiFontSize}px` : "";
  setCustomSoundLibrary(prefs.customSounds);
  void window.koalaPlatform?.setGlobalShortcuts?.(prefs.globalShortcuts).then((accepted) => {
    if (Object.values(accepted).some((ok) => !ok)) document.dispatchEvent(new Event("koala:shortcut-rejected"));
  }).catch(() => {});
  // Only on a change of the setting, so a zoom chosen elsewhere is not overridden by unrelated updates.
  if (prefs.uiZoom !== appliedZoom) {
    appliedZoom = prefs.uiZoom;
    window.koalaPlatform?.setZoom?.(prefs.uiZoom);
  }
  // A new corner or monitor takes effect right away, including the settings preview.
  const toast = toastSettings(prefs);
  const toastKey = `${toast.corner}|${toast.display}|${toast.durationMs}`;
  if (toastKey !== appliedToast) {
    appliedToast = toastKey;
    void window.koalaPlatform?.configureDesktop?.({ toast }).catch(() => {});
  }
  const draft = document.getElementById("draft");
  if (draft) draft.spellcheck = prefs.spellcheck;
  root.dataset.ownBubble = prefs.ownBubble;
  root.dataset.composer = prefs.composerExpanded ? "expanded" : "compact";
  document.getElementById("composer-expand")?.setAttribute("aria-expanded", String(prefs.composerExpanded));
  root.dataset.meta = prefs.metaPlacement;
  root.dataset.timestamps = prefs.showAllTimestamps ? "all" : "last";
  root.dataset.msgSpacing = prefs.messageSpacing;
  if (prefs.bubbleWidth) root.style.setProperty("--bubble-max-width", `${prefs.bubbleWidth}%`);
  else root.style.removeProperty("--bubble-max-width");
  root.dataset.readAvatars = String(prefs.showReadAvatars);
  root.dataset.typingIndicator = String(prefs.showTypingIndicator);
  if (prefs.customAccent) {
    root.style.setProperty("--accent", prefs.customAccent);
    root.style.setProperty("--accent-ink", contrastInk(prefs.customAccent));
    root.dataset.customAccent = "true";
  } else {
    root.style.removeProperty("--accent");
    root.style.removeProperty("--accent-ink");
    delete root.dataset.customAccent;
  }
  applyThemeV2(prefs);
  root.dataset.blurUnfocus = String(prefs.blurOnUnfocus);
  root.dataset.devMode = String(prefs.developerMode);
  root.dataset.focusRingBoost = String(prefs.focusRingBoost);
  root.dataset.mirrorLocalVideo = String(prefs.mirrorLocalVideo);
  root.dataset.streamerMode = String(prefs.streamerMode);
  root.dataset.autoplayGifs = prefs.autoplayGifs;
  if (prefs.uiSaturation < 100) root.style.setProperty("--ui-saturation", `${prefs.uiSaturation}%`);
  else root.style.removeProperty("--ui-saturation");
}

function parseContactNotes(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [uid, note] of Object.entries(value as Record<string, unknown>).slice(0, 200)) {
    if (uid.startsWith("@") && uid.length <= 255 && typeof note === "string") {
      const clean = note.trim().slice(0, 500);
      if (clean) out[uid] = clean;
    }
  }
  return out;
}

function parseRoomWallpapers(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [roomId, file] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
    if (typeof roomId === "string" && roomId.length <= 255 && typeof file === "string" && file.length <= 160 && /^[a-z0-9._-]+$/iu.test(file)) {
      out[roomId] = file;
    }
  }
  return out;
}

function parseCustomSounds(value: unknown): CustomSound[] {
  if (!Array.isArray(value)) return [];
  const out: CustomSound[] = [];
  for (const item of value.slice(0, 20)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" && /^[a-z0-9]{4,24}$/iu.test(obj.id) ? obj.id : "";
    const file = typeof obj.file === "string" && /^[a-z0-9][a-z0-9._-]{0,80}$/iu.test(obj.file) ? obj.file : "";
    const name = typeof obj.name === "string" ? obj.name.trim().slice(0, 48) : "";
    if (id && file && name) out.push({ id, file, name });
  }
  return out;
}

function parseUserVolumes(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, number> = {};
  for (const [uid, vol] of Object.entries(value as Record<string, unknown>).slice(0, 128)) {
    if (uid.startsWith("@") && uid.length <= 255 && typeof vol === "number" && Number.isFinite(vol)) {
      out[uid] = Math.max(0, Math.min(300, Math.round(vol)));
    }
  }
  return out;
}

function parseExtensionSwitches(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, boolean> = {};
  for (const [id, enabled] of Object.entries(value as Record<string, unknown>).slice(0, 32)) {
    if (/^[a-z0-9-]{2,40}$/u.test(id) && typeof enabled === "boolean") result[id] = enabled;
  }
  return result;
}
