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
  hasApiKey: boolean;
};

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
  load(key: string): Promise<string | null>;
  save(key: string, value: string): Promise<void>;
  login(server: string, user: string, password: string): Promise<Session>;
  forgetSession(): Promise<void>;
  removeProfile(): Promise<void>;
  beforeClose(flush: () => Promise<boolean>, cancel: () => void): void;
  copy(value: string): Promise<void>;
  openLink(url: string): Promise<void>;
  download(name: string, bytes: Uint8Array): Promise<void>;
  downloadMedia?(url: string): Promise<Uint8Array>;
  listExtraSessions?(): Promise<Session[]>;
  addExtraSession?(server: string, user: string, password: string): Promise<Session>;
  removeExtraSession?(userId: string): Promise<void>;
  notify?(title: string, body: string, roomId?: string): Promise<void>;
  onOpenRoom?(handler: (roomId: string) => void): void;
  configureDesktop?(config: { closeToTray: boolean; launchAtLogin?: boolean; startMinimized?: boolean }): Promise<void>;
  setBadge?(count: number): Promise<void>;
  loginFlows?(server: string): Promise<{ baseUrl: string; password: boolean; sso: boolean }>;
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
