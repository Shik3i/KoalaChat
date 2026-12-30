import type { Session } from "./matrix";
import type { DesktopPetSettings, KoalaActivity } from "../desktop/pet-contract.cjs";

export type MiniLlmStatusPayload = {
  id: "mini-llm";
  available: boolean;
  supported: boolean;
  installed: boolean;
  version: string;
  size: number;
  running: boolean;
  embeddingRunning?: boolean;
  enabled?: boolean;
  lowMemory: boolean;
  crashLimited?: boolean;
  lastError?: string;
  modelName?: string;
  backend?: "gpu" | "cpu";
  tier?: "eco" | "balanced" | "quality";
  hasEmbeddingModel?: boolean;
  embeddingInstalled?: boolean;
  embeddingSize?: number;
};

export type PublicLlmProfile = {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  transcriptionModel: string;
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  /** Composer shortcut without "@" ("hermes" → "@hermes …"); empty when unset. */
  alias: string;
  kind: LlmProfileKind;
  embeddingModel: string;
  hasApiKey: boolean;
};

export type LlmProfileKind = "model" | "agent";

export type SaveLlmProfileInput = {
  id?: string;
  name: string;
  baseUrl: string;
  apiKey?: string;
  clearApiKey?: boolean;
  model: string;
  transcriptionModel?: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  alias?: string;
  kind?: LlmProfileKind;
  embeddingModel?: string;
};

export type LlmChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type LlmStreamEvent =
  | { requestId: string; type: "delta"; text: string }
  | { requestId: string; type: "done"; durationMs: number; totalChars: number }
  | { requestId: string; type: "error"; error: string };

export type UpdateState = {
  phase: "unsupported" | "idle" | "checking" | "current" | "available" | "downloading" | "ready" | "error";
  current: string;
  version?: string;
  percent?: number;
  /** False where the app cannot replace itself; the release page is offered instead. */
  canInstall: boolean;
  failed?: "check" | "download";
};
export type RegistrationStep =
  | { kind: "available"; username: string }
  | { kind: "email"; email: string; clientSecret: string; attempt: number }
  | { kind: "register"; username: string; password: string; auth?: Record<string, unknown> };
export type RegistrationReply = { baseUrl: string; status: number; data: Record<string, unknown>; session?: Session };
export type QuickReply = { roomId: string; accountId?: string; eventId: string; threadRootId?: string; text: string };
export type QuickReplyContext = Omit<QuickReply, "text"> & {
  title: string; excerpt: string; placeholder: string; send: string; close: string; failed: string;
};

/** F-46: files of transcribed calls, as the desktop folder lists them (front matter in `head`). */
export type TranscriptListing = {
  files: { name: string; size: number; modified: number; head: string }[];
  trash: { name: string; trashedAt: number; head: string }[];
  /** KoalaChat files without a profile tag (written before the tag existed); nobody's until claimed. */
  unassigned: { name: string; trashed: boolean; modified: number; head: string }[];
};

/** F-46: one section waiting in the spool; `info` holds speaker and time, written before the audio. */
export type TranscriptSpoolEntry = { session: string; meta: string | null; chunks: { seq: number; info: string }[]; audio: number[] };

export type DiscoveredLlmEndpoint = {
  id: "ollama" | "hermesAgent" | "lmstudio" | "llamacpp" | "jan" | "local";
  name: string;
  baseUrl: string;
  kind: LlmProfileKind;
  alias: string;
  models: string[];
  recommendedModel: string;
  recommendedEmbeddingModel: string;
  needsApiKey: boolean;
  authRequired: boolean;
};

export interface Platform {
  whisperStatus?(): Promise<{ id: string; version: string; size: number; supported: boolean; installed: boolean; enabled: boolean }>;
  installWhisper?(): Promise<void>;
  whisperQualityStatus?(): Promise<{ vad: boolean; small: boolean; turbo: boolean }>;
  installWhisperQuality?(quality: "base" | "small" | "turbo"): Promise<void>;
  whisperCudaStatus?(): Promise<{ id: "whisper-cuda"; available: boolean; supported: boolean; installed: boolean; enabled: boolean; version: string; size: number; license: string }>;
  installWhisperCuda?(): Promise<{ id: "whisper-cuda"; available: boolean; supported: boolean; installed: boolean; enabled: boolean; version: string; size: number; license: string }>;
  enableWhisperCuda?(enabled: boolean): Promise<{ id: "whisper-cuda"; available: boolean; supported: boolean; installed: boolean; enabled: boolean; version: string; size: number; license: string }>;
  uninstallWhisperCuda?(): Promise<{ id: "whisper-cuda"; available: boolean; supported: boolean; installed: boolean; enabled: boolean; version: string; size: number; license: string }>;
  enableWhisper?(enabled: boolean): Promise<void>;
  transcribeWhisper?(bytes: Uint8Array, language?: "auto" | "de" | "en", format?: "text" | "srt",
    options?: { quality?: "base" | "small" | "turbo"; vad?: boolean; prompt?: string }): Promise<string>;
  cancelWhisper?(): Promise<void>;
  uninstallWhisper?(): Promise<void>;
  /** F-46 call transcripts: Markdown files in a folder of the owner's choice. */
  transcriptsStatus?(): Promise<{ folder: string; custom: boolean; profile: string }>;
  /** Opens a folder picker; `reset` goes back to the default folder. Resolves the folder in use. */
  chooseTranscriptFolder?(reset?: boolean): Promise<string>;
  listTranscripts?(): Promise<TranscriptListing>;
  readTranscript?(name: string): Promise<string>;
  /** `create` picks a free name (`-2`, `-3` …) and resolves it; otherwise only an own transcript is replaced. */
  writeTranscript?(name: string, text: string, create: boolean): Promise<string>;
  trashTranscript?(name: string): Promise<void>;
  restoreTranscript?(name: string): Promise<string>;
  purgeTranscript?(name: string): Promise<void>;
  /** Gives a file without profile tag to the open profile; only on the owner's request or with spool proof. */
  claimTranscript?(name: string, trashed: boolean): Promise<void>;
  /** Opens one transcript in the system's Markdown app, or the folder without a name. */
  openTranscript?(name?: string): Promise<void>;
  /** Speech sections wait encrypted in the profile until Whisper has turned them into text. */
  spoolTranscriptAudio?(session: string, seq: number, wav: Uint8Array, info: string): Promise<void>;
  spoolTranscriptMeta?(session: string, meta: string, expectedFolder?: string): Promise<void>;
  listTranscriptSpool?(): Promise<TranscriptSpoolEntry[]>;
  transcribeSpooled?(session: string, seq: number, language: "auto" | "de" | "en", quality?: "base" | "small" | "turbo", vad?: boolean, prompt?: string): Promise<string>;
  startCallRecording?(room: string, start?: number): Promise<{ id: string; file: string; folder: string }>;
  appendCallRecording?(id: string, pcm16: Uint8Array): Promise<void>;
  finishCallRecording?(id: string): Promise<{ file: string; folder: string; bytes: number }>;
  openCallRecordingsFolder?(): Promise<void>;
  cancelSpooledTranscription?(): Promise<void>;
  /** Without `seq` the whole session leaves the spool. */
  dropTranscriptSpool?(session: string, seq?: number): Promise<void>;
  /** F-46 M3: keeps the audio of a transcribed section (only when the owner switched audio retention on). */
  keepTranscriptAudio?(session: string, seq: number, file: string): Promise<void>;
  listTranscriptAudio?(files: string[]): Promise<Record<string, { sections: number; bytes: number; oldest: number; refinable?: number }>>;
  listTranscriptAudioSegments?(file: string): Promise<Array<{ session: string; seq: number; at: number; speaker: string; source: string; bytes: number; durationMs: number }>>;
  readTranscriptAudioSegment?(file: string, session: string, seq: number): Promise<Uint8Array>;
  saveTranscriptAudio?(file: string, speaker?: string): Promise<{ saved: boolean; durationMs?: number; sections?: number }>;
  refineTranscriptAudio?(file: string, language: "de" | "en" | "auto", quality: "base" | "small" | "turbo"):
    Promise<{ at: number; speaker: string; srt: string }[]>;
  dropTranscriptAudio?(file: string): Promise<void>;
  /** Deletes kept audio older than `days`; 0 deletes all of it. Resolves how many sections went. */
  sweepTranscriptAudio?(days: number): Promise<number>;
  ocrStatus?(): Promise<{ installed: boolean; enabled: boolean; size: number; version: string }>;
  installOcr?(): Promise<void>;
  enableOcr?(enabled: boolean): Promise<void>;
  uninstallOcr?(): Promise<void>;
  canUpdateExtensions?(): Promise<boolean>;
  updateExtensions?(): Promise<boolean>;
  checkExtensionUpdates?(): Promise<{
    hasUpdate: boolean;
    revision: number;
    expiresAt: number;
    totalDownloadBytes: number;
    changes: Array<{ id: string; fromVersion: string; toVersion: string; size: number; changelog?: string }>;
  }>;
  applyExtensionUpdates?(): Promise<boolean>;
  extensionCatalogSnapshot?(): Promise<{ revision: number; expiresAt: number; catalog: Record<string, unknown> }>;
  onExtensionCatalogUpdated?(listener: (snapshot: { revision: number; expiresAt: number; catalog: Record<string, unknown> }) => void): () => void;
  whisperServerStatus?(): Promise<{ running: boolean; modelLoadCount: number; activeModel: string }>;
  whisperServerStart?(opts: { language?: string; quality?: "base" | "small" | "turbo"; greedy?: boolean; threads?: number; useGpu?: boolean; vad?: boolean; owner?: "call" | "dictation" }): Promise<{ running: boolean; modelLoadCount: number; quality?: "base" | "small" | "turbo"; modelName?: string; backend?: "gpu" | "cpu" }>;
  whisperServerInfer?(wavBytes: Uint8Array, opts?: { language?: string; prompt?: string }): Promise<{ text?: string; segments?: Array<{ start: number; end: number; text: string; avg_logprob?: number; words?: Array<{ word: string; start: number; end: number }> }> }>;
  whisperServerStop?(owner?: "call" | "dictation"): Promise<{ running: boolean }>;
  cancelExtensionInstall?(id: "whisper" | "whisper-cuda" | "ocr" | "mini-llm" | "mini-llm-embedding"): Promise<void>;
  onExtensionDownloadProgress?(handler: (id: "whisper" | "whisper-cuda" | "ocr" | "mini-llm" | "mini-llm-embedding", received: number, total: number, bytesPerSec?: number) => void): void;
  profileProtectionStatus?(): Promise<{ enabled: boolean; locked: boolean }>;
  enableProfileProtection?(passphrase: string, recoveryCode: string): Promise<void>;
  unlockProfile?(credential: string, recovery: boolean): Promise<boolean>;
  lockProfile?(): Promise<void>;
  load(key: string): Promise<string | null>;
  save(key: string, value: string): Promise<void>;
  login(server: string, user: string, password: string): Promise<Session>;
  forgetSession(): Promise<void>;
  removeProfile(): Promise<void>;
  beforeClose(flush: () => Promise<boolean>, cancel: () => void): void;
  copy(value: string): Promise<void>;
  /** Puts a PNG image on the system clipboard. */
  copyImage?(png: Uint8Array): Promise<void>;
  /** Current clipboard image as PNG, or null when the clipboard holds no image. */
  readClipboardImage?(): Promise<Uint8Array | null>;
  gifSearch?(config: { enabled: boolean; endpoint: string; apiKey: string }, query: string): Promise<Array<{ id: string; title: string; previewUrl: string; fullUrl: string }>>;
  gifFetch?(url: string, kind: "preview" | "full"): Promise<{ bytes: Uint8Array; mime: string }>;
  openLink(url: string): Promise<void>;
  download(name: string, bytes: Uint8Array): Promise<void>;
  downloadMedia?(url: string, userId: string, deviceId: string, priority?: "high"): Promise<Uint8Array>;
  /** Streams an encrypted attachment into a file picked in a save dialog; false when cancelled. */
  saveMedia?(url: string, userId: string, deviceId: string, name: string,
    file: { key: string; iv: string; sha256: string }, limit: number): Promise<boolean>;
  listExtraSessions?(): Promise<Session[]>;
  addExtraSession?(server: string, user: string, password: string): Promise<Session>;
  /** Adds an account through the server's sign-in page (OAuth 2.0 or SSO) in the system browser. */
  addExtraSessionBrowser?(server: string): Promise<Session>;
  /** OAuth 2.0 sessions: the main process refreshes; the renderer never sees the refresh token. */
  refreshSession?(userId: string): Promise<{ accessToken: string; expiresAt?: number }>;
  /** Revokes an OAuth 2.0 session at the server. Returns false for classic sessions. */
  revokeSession?(userId: string): Promise<boolean>;
  /** MatrixRTC: LiveKit SFU URL and token for a call transport (desktop main process). */
  rtcToken?(userId: string, request: { roomId: string; memberId: string; transport: Record<string, unknown> }): Promise<{ url: string; jwt: string }>;
  /** Ends the renderer's access to an SFU that `rtcToken` opened, once the call is over. */
  rtcRelease?(url: string): Promise<void>;
  /** What answers at an entered call token service address. */
  rtcCheck?(service: string): Promise<"ok" | "sfu-only" | "other" | "unreachable" | "invalid">;
  /** LiveKit transports announced in the well-known file of the user's domain. */
  rtcWellKnown?(userId: string): Promise<{ type: "livekit"; livekit_service_url: string }[]>;
  /** Opens the account page of an OAuth 2.0 server for an action the client cannot do itself. */
  openAccountPage?(userId: string, action: "org.matrix.session_end" | "org.matrix.sessions_list" | "org.matrix.profile",
    deviceId?: string): Promise<string | null>;
  removeExtraSession?(userId: string): Promise<void>;
  notify?(title: string, body: string, roomId?: string, options?: { avatar?: string; initials?: string }): Promise<void>;
  /** Desktop: a toast for a found release; a click opens the update section. */
  announceUpdate?(version: string, canInstall?: boolean): Promise<void>;
  /** Monitors as the system reports them, for the notification placement. */
  displays?(): Promise<{ id: string; label: string; primary: boolean; width: number; height: number }[]>;
  onOpenRoom?(handler: (roomId: string) => void): void;
  onOpenUpdate?(handler: () => void): void;
  /** Window position (screen pixels) while the user moves the window; undefined unsubscribes. Drives the koala's shake reaction. */
  onWindowMove?(handler: ((x: number, y: number) => void) | undefined): void;
  configureDesktop?(config: { closeToTray?: boolean; launchAtLogin?: boolean; startMinimized?: boolean; locale?: string;
    spellcheck?: boolean; spellcheckLanguages?: string[]; disableGpu?: boolean; contentProtection?: boolean; proxyRules?: string;
    /** Corner, monitor and lifetime of the desktop toasts. */
    toast?: { corner?: string; display?: string; durationMs?: number } }): Promise<void>;
  saveCustomWallpaper?(bytes: Uint8Array, scope?: string): Promise<{ file: string; url: string }>;
  removeCustomWallpaper?(file: string): Promise<void>;
  saveCustomSound?(name: string, bytes: Uint8Array): Promise<{ id: string; name: string; file: string; url: string }>;
  removeCustomSound?(file: string): Promise<void>;
  saveCustomCss?(css: string): Promise<string>;
  configureOverlay?(config: {
    enabled: boolean; corner: string; display: string; opacity: number; scale: number;
    speakingOnly: boolean; showAvatars: boolean; locked: boolean; compact: boolean;
  }): Promise<void>;
  updateOverlayState?(state: {
    active: boolean; roomName: string; muted: boolean; deafened: boolean;
    participants: Array<{ id: string; name: string; initials: string; avatar?: string; speaking: boolean; muted: boolean; deafened: boolean; self: boolean; koala?: boolean }>;
  }): Promise<void>;
  toggleOverlay?(): Promise<boolean>;
  toggleOverlayLock?(): Promise<boolean>;
  onOverlayEnabledChanged?(handler: ((enabled: boolean) => void) | undefined): void;
  onDeepLink?(handler: ((link: string) => void) | undefined): void;
  consumeDeepLinks?(): Promise<string[]>;
  /** Capabilities supported by the running desktop environment (excludes portable/dev autostart). */
  desktopCapabilities?(): Promise<{ autostart: boolean; startMinimized: boolean; closeToTray: boolean; portable: boolean; platform?: string }>;
  /** Available and active Electron spellchecker dictionary languages. */
  spellcheckLanguages?(): Promise<{ available: string[]; active: string[] }>;
  configureDesktopPet?(settings: DesktopPetSettings): Promise<void>;
  setKoalaActivity?(activity: KoalaActivity, locked: boolean): Promise<void>;
  onDesktopPetEnabled?(handler: ((enabled: boolean) => void) | undefined): void;
  /** Whether the operating system starts the app at login; null where this does not apply. */
  launchAtLogin?(): Promise<boolean | null>;
  setBadge?(count: number): Promise<void>;
  /** One OpenStreetMap tile (PNG) for the map of a shared location. */
  mapTile?(z: number, x: number, y: number): Promise<Uint8Array>;
  /** Self-update of the installed desktop app from the signed GitHub releases. */
  updateStatus?(): Promise<UpdateState>;
  checkForUpdate?(): Promise<UpdateState>;
  /** Downloads, verifies and installs the found update, restarting the app. */
  installUpdate?(): Promise<void>;
  onUpdateState?(handler: (state: UpdateState) => void): void;
  /** System-wide shortcuts (desktop only); reports which ones the system accepted. */
  setGlobalShortcuts?(combos: Record<string, string>): Promise<Record<string, boolean>>;
  onGlobalCommand?(handler: (name: "focus-mention" | "reply-mention" | "toggle-mute" | "toggle-deafen" | "toggle-overlay" | "toggle-camera" | "toggle-screen-share" | "hangup" | "ptt-toggle") => void): void;
  /** Opens the small reply window for a mention; without a context the main window comes forward. */
  openQuickReply?(context: QuickReplyContext | null): Promise<void>;
  /** Sends what was typed into the reply window; resolves false when it could not be sent. */
  onQuickReply?(handler: (reply: QuickReply) => Promise<boolean>): void;
  /** Zoom of the whole window in percent; the web build leaves this to the browser. */
  setZoom?(percent: number): void;
  loginFlows?(server: string): Promise<{ baseUrl: string; password: boolean; sso: boolean; oauth?: boolean; register?: boolean }>;
  /** Signs in on the server's own page; `create` opens its account creation there. */
  loginSso?(server: string, create?: boolean): Promise<Session>;
  /** Account creation requests; a reply with a session is already signed in. */
  registration?(server: string, step: RegistrationStep): Promise<RegistrationReply>;
  exportDiagnostics?(): Promise<string>;
  llmListProfiles?(): Promise<PublicLlmProfile[]>;
  /** Probes strictly local loopback endpoints (Ollama, Hermes Agent, LM Studio, llama.cpp, Jan). */
  llmDiscover?(): Promise<DiscoveredLlmEndpoint[]>;
  llmSaveProfile?(input: SaveLlmProfileInput): Promise<PublicLlmProfile[]>;
  llmDeleteProfile?(id: string): Promise<PublicLlmProfile[]>;
  llmFetchModels?(opts: { profileId?: string; baseUrl?: string; apiKey?: string }): Promise<string[]>;
  llmStream?(opts: {
    requestId: string;
    profileId: string;
    expectedTarget?: { baseUrl: string; model: string };
    messages: LlmChatMessage[];
    temperature?: number;
    maxTokens?: number;
  }): Promise<void>;
  llmAbort?(requestId: string): Promise<void>;
  /** Short non-streaming completion for local mini-model helpers (no stream event, latest-wins per channel). */
  llmQuick?(opts: {
    channel?: string;
    profileId: string;
    messages: LlmChatMessage[];
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    jsonObject?: boolean;
    /** Optional allowlisted grammar ID enforced when running on the embedded llama.cpp server. */
    grammar?: "yesNo" | "smartReplies" | "wordSuggestions" | "awayState" | "actionItems" | "topicSummary" | "contactNote";
    disableThinking?: boolean;
    requireLocal?: boolean;
  }): Promise<{ text: string; durationMs: number }>;
  llmQuickAbort?(channel: string): Promise<void>;
  /** Probes latency and JSON support of a configured AI endpoint. */
  llmProbe?(opts: { profileId: string }): Promise<{ ok: boolean; local: boolean; latencyMs: number; jsonOk: boolean; fastEnough: boolean; error?: string }>;
  /** Embeddings from a local endpoint only; the main process refuses remote endpoints. */
  llmEmbed?(opts: { profileId: string; inputs: string[]; priority?: "high" | "background" }): Promise<number[][]>;
  /** Status of the optional embedded mini-LLM extension package. */
  miniLlmStatus?(): Promise<MiniLlmStatusPayload>;
  miniLlmEnable?(enabled: boolean): Promise<MiniLlmStatusPayload>;
  miniLlmInstall?(): Promise<MiniLlmStatusPayload>;
  miniLlmInstallEmbedding?(): Promise<MiniLlmStatusPayload>;
  miniLlmUninstall?(): Promise<MiniLlmStatusPayload>;
  miniLlmStart?(): Promise<MiniLlmStatusPayload>;
  miniLlmStop?(): Promise<MiniLlmStatusPayload>;
  onMiniLlmStatusChanged?(handler: (status: MiniLlmStatusPayload) => void): () => void;
  /** True when the desktop device is currently running on battery power. */
  isOnBattery?(): Promise<boolean>;
  llmTranscribe?(opts: { profileId: string; audioBytes: Uint8Array; mimeType: string; fileName: string }): Promise<{ text: string }>;
  onLlmStreamEvent?(handler: (event: LlmStreamEvent) => void): void;
  storeAttachment(scope: string, id: string, bytes: Uint8Array): Promise<void>;
  readAttachment(scope: string, id: string): Promise<Uint8Array>;
  discardAttachment(scope: string, id: string): Promise<void>;
  /** Encrypted, profile-scoped persistent cache for already-decrypted media. */
  mediaCachePut?(key: string, mime: string, bytes: Uint8Array): Promise<void>;
  mediaCacheGet?(key: string): Promise<{ mime: string; bytes: Uint8Array } | null>;
  mediaCacheClear?(): Promise<void>;
  mediaCacheStats?(): Promise<{ count: number; bytes: number; limitBytes: number }>;
}

declare global {
  interface Window {
    koalaPlatform: Platform;
  }
}
