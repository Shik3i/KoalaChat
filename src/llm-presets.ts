import type { LlmProfileKind } from "./platform";

/**
 * Starting points for the AI endpoint form. They only prefill fields; nothing is contacted until the
 * owner saves a profile or loads its model list. Keys are entered by the owner and stay in the main
 * process. URLs are the providers' OpenAI-compatible bases.
 */
export type LlmPresetId = "hermesAgent" | "ollama" | "lmstudio" | "deepseek" | "openrouter" | "openai" | "mistral" | "custom";

export type LlmPreset = {
  id: LlmPresetId;
  /** i18n key under "ai.presets.<id>" for the name, "ai.presets.<id>Hint" for the hint. */
  baseUrl: string;
  model: string;
  alias: string;
  kind: LlmProfileKind;
  local: boolean;
  needsKey: boolean;
  embeddingModel?: string;
};

export const llmPresets: readonly LlmPreset[] = [
  // Hermes Agent gateway with the api_server platform enabled. The port comes from the owner's Hermes
  // config (platforms.api_server); 8642 is only the prefill and must be checked there.
  { id: "hermesAgent", baseUrl: "http://127.0.0.1:8642/v1", model: "hermes-agent", alias: "hermes", kind: "agent", local: true, needsKey: true },
  { id: "ollama", baseUrl: "http://127.0.0.1:11434/v1", model: "", alias: "", kind: "model", local: true, needsKey: false, embeddingModel: "nomic-embed-text" },
  { id: "lmstudio", baseUrl: "http://127.0.0.1:1234/v1", model: "", alias: "", kind: "model", local: true, needsKey: false },
  { id: "deepseek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", alias: "ds", kind: "model", local: false, needsKey: true },
  { id: "openrouter", baseUrl: "https://openrouter.ai/api/v1", model: "nousresearch/hermes-3-llama-3.1-70b", alias: "", kind: "model", local: false, needsKey: true },
  { id: "openai", baseUrl: "https://api.openai.com/v1", model: "", alias: "gpt", kind: "model", local: false, needsKey: true },
  { id: "mistral", baseUrl: "https://api.mistral.ai/v1", model: "mistral-small-latest", alias: "", kind: "model", local: false, needsKey: true },
  { id: "custom", baseUrl: "", model: "", alias: "", kind: "model", local: false, needsKey: false },
];
