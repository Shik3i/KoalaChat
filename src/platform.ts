import type { Session } from "./matrix";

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

export interface Platform {
  whisperStatus?(): Promise<{ id: string; version: string; size: number; supported: boolean; installed: boolean; enabled: boolean }>;
  installWhisper?(): Promise<void>;
  enableWhisper?(enabled: boolean): Promise<void>;
  transcribeWhisper?(bytes: Uint8Array, language?: "auto" | "de" | "en", format?: "text" | "srt"): Promise<string>;
  cancelWhisper?(): Promise<void>;
  uninstallWhisper?(): Promise<void>;
  ocrStatus?(): Promise<{ installed: boolean; enabled: boolean; size: number; version: string }>;
  installOcr?(): Promise<void>;
  enableOcr?(enabled: boolean): Promise<void>;
  uninstallOcr?(): Promise<void>;
  canUpdateExtensions?(): Promise<boolean>;
  updateExtensions?(): Promise<boolean>;
  cancelExtensionInstall?(id: "whisper" | "ocr"): Promise<void>;
  onExtensionDownloadProgress?(handler: (id: "whisper" | "ocr", received: number, total: number) => void): void;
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
  openLink(url: string): Promise<void>;
  download(name: string, bytes: Uint8Array): Promise<void>;
  downloadMedia?(url: string, userId: string, deviceId: string): Promise<Uint8Array>;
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
  /** Opens the account page of an OAuth 2.0 server for an action the client cannot do itself. */
  openAccountPage?(userId: string, action: "org.matrix.session_end" | "org.matrix.sessions_list" | "org.matrix.profile",
    deviceId?: string): Promise<string | null>;
  removeExtraSession?(userId: string): Promise<void>;
  notify?(title: string, body: string, roomId?: string): Promise<void>;
  onOpenRoom?(handler: (roomId: string) => void): void;
  /** Window position (screen pixels) while the user moves the window; undefined unsubscribes. Drives the koala's shake reaction. */
  onWindowMove?(handler: ((x: number, y: number) => void) | undefined): void;
  configureDesktop?(config: { closeToTray?: boolean; launchAtLogin?: boolean; startMinimized?: boolean; locale?: string }): Promise<void>;
  setBadge?(count: number): Promise<void>;
  loginFlows?(server: string): Promise<{ baseUrl: string; password: boolean; sso: boolean; oauth?: boolean }>;
  loginSso?(server: string): Promise<Session>;
  exportDiagnostics?(): Promise<string>;
  llmListProfiles?(): Promise<PublicLlmProfile[]>;
  llmSaveProfile?(input: SaveLlmProfileInput): Promise<PublicLlmProfile[]>;
  llmDeleteProfile?(id: string): Promise<PublicLlmProfile[]>;
  llmFetchModels?(opts: { profileId?: string; baseUrl?: string; apiKey?: string }): Promise<string[]>;
  llmStream?(opts: {
    requestId: string;
    profileId: string;
    messages: LlmChatMessage[];
    temperature?: number;
    maxTokens?: number;
  }): Promise<void>;
  llmAbort?(requestId: string): Promise<void>;
  /** Embeddings from a local endpoint only; the main process refuses remote endpoints. */
  llmEmbed?(opts: { profileId: string; inputs: string[] }): Promise<number[][]>;
  llmTranscribe?(opts: { profileId: string; audioBytes: Uint8Array; mimeType: string; fileName: string }): Promise<{ text: string }>;
  onLlmStreamEvent?(handler: (event: LlmStreamEvent) => void): void;
  storeAttachment(scope: string, id: string, bytes: Uint8Array): Promise<void>;
  readAttachment(scope: string, id: string): Promise<Uint8Array>;
  discardAttachment(scope: string, id: string): Promise<void>;
}

declare global {
  interface Window {
    koalaPlatform: Platform;
  }
}
