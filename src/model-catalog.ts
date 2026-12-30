/**
 * Curated local model catalog with clear recommendations, size/RAM hints, and verified upstream links.
 * Embedded one-click downloads only point to pinned, SHA-256-verified catalog entries (never unverified URLs).
 */

import type { TranslationKey } from "./i18n";

export type ModelCategory = "embedded" | "whisper" | "ollama" | "embedding";

export type ModelCatalogEntry = {
  id: string;
  category: ModelCategory;
  name: string;
  badgeKey: "recommended" | "fast" | "quality" | "compact" | "embedding" | "multilingual";
  summaryKey: TranslationKey;
  sizeLabel: string;
  ramLabel: string;
  sourceLabel: string;
  sourceUrl: string;
  /** Exact Ollama model tag for one-click copy/profile setup (when category is ollama/embedding). */
  ollamaTag?: string;
  /** Whisper quality key when this card maps to the built-in verified Whisper model installer. */
  whisperQuality?: "base" | "small" | "turbo";
  /** True when the entry maps directly to the SHA-256-verified embedded mini-LLM installer. */
  embeddedDefault?: boolean;
  /** True when the entry maps directly to the SHA-256-verified embedded embedding model installer. */
  embeddedEmbedding?: boolean;
};

export const modelCatalog: readonly ModelCatalogEntry[] = [
  // Embedded mini-LLM (direct SHA-256-verified one-click bundle download)
  {
    id: "embedded-qwen3-1.7b",
    category: "embedded",
    name: "Qwen3 1.7B (Q4_K_M)",
    badgeKey: "recommended",
    summaryKey: "modelCatalog.qwen17b",
    sizeLabel: "1,1 GB",
    ramLabel: "≥ 2 GB RAM",
    sourceLabel: "Hugging Face · unsloth/Qwen3-1.7B-GGUF",
    sourceUrl: "https://huggingface.co/unsloth/Qwen3-1.7B-GGUF",
    embeddedDefault: true,
  },
  // Whisper speech-to-text models (direct SHA-256-verified one-click downloads)
  {
    id: "whisper-base",
    category: "whisper",
    name: "Whisper Base (Q5_1)",
    badgeKey: "fast",
    summaryKey: "modelCatalog.whisperBase",
    sizeLabel: "60 MB",
    ramLabel: "≥ 1 GB RAM",
    sourceLabel: "Hugging Face · ggerganov/whisper.cpp",
    sourceUrl: "https://huggingface.co/ggerganov/whisper.cpp/blob/f281eb45af861ab5e5297d23694b7d46e090c02c/ggml-base-q5_1.bin",
    whisperQuality: "base",
  },
  {
    id: "whisper-small",
    category: "whisper",
    name: "Whisper Small (Q5_1) + VAD",
    badgeKey: "recommended",
    summaryKey: "modelCatalog.whisperSmall",
    sizeLabel: "191 MB",
    ramLabel: "≥ 2 GB RAM",
    sourceLabel: "Hugging Face · ggerganov/whisper.cpp",
    sourceUrl: "https://huggingface.co/ggerganov/whisper.cpp/blob/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin",
    whisperQuality: "small",
  },
  {
    id: "whisper-turbo",
    category: "whisper",
    name: "Whisper Large v3 Turbo (Q5_0) + VAD",
    badgeKey: "quality",
    summaryKey: "modelCatalog.whisperTurbo",
    sizeLabel: "575 MB",
    ramLabel: "≥ 4 GB RAM",
    sourceLabel: "Hugging Face · ggerganov/whisper.cpp",
    sourceUrl: "https://huggingface.co/ggerganov/whisper.cpp/blob/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo-q5_0.bin",
    whisperQuality: "turbo",
  },
  // Curated local Ollama / Hugging Face alternatives (one-click command copy + source link)
  {
    id: "ollama-qwen3-4b",
    category: "ollama",
    name: "Qwen3 4B",
    badgeKey: "recommended",
    summaryKey: "modelCatalog.ollamaQwen4b",
    sizeLabel: "2,5 GB",
    ramLabel: "≥ 6 GB RAM",
    sourceLabel: "Hugging Face · Qwen/Qwen3-4B-GGUF",
    sourceUrl: "https://huggingface.co/Qwen/Qwen3-4B-GGUF",
    ollamaTag: "qwen3:4b",
  },
  {
    id: "ollama-gemma3-4b",
    category: "ollama",
    name: "Gemma 3 4B",
    badgeKey: "multilingual",
    summaryKey: "modelCatalog.ollamaGemma4b",
    sizeLabel: "3,3 GB",
    ramLabel: "≥ 6 GB RAM",
    sourceLabel: "Ollama Library · gemma3:4b",
    sourceUrl: "https://ollama.com/library/gemma3",
    ollamaTag: "gemma3:4b",
  },
  {
    id: "ollama-llama32-1b",
    category: "ollama",
    name: "Llama 3.2 1B",
    badgeKey: "compact",
    summaryKey: "modelCatalog.ollamaLlama1b",
    sizeLabel: "1,3 GB",
    ramLabel: "≥ 2 GB RAM",
    sourceLabel: "Ollama Library · llama3.2:1b",
    sourceUrl: "https://ollama.com/library/llama3.2",
    ollamaTag: "llama3.2:1b",
  },
  {
    id: "ollama-qwen25-7b",
    category: "ollama",
    name: "Qwen2.5 7B Instruct",
    badgeKey: "quality",
    summaryKey: "modelCatalog.ollamaQwen7b",
    sizeLabel: "4,7 GB",
    ramLabel: "≥ 10 GB RAM",
    sourceLabel: "Hugging Face · Qwen/Qwen2.5-7B-Instruct-GGUF",
    sourceUrl: "https://huggingface.co/Qwen/Qwen2.5-7B-Instruct-GGUF",
    ollamaTag: "qwen2.5:7b",
  },
  // Local embedding models for semantic chat, emoji & settings search
  {
    id: "embedded-qwen3-embedding-0.6b",
    category: "embedding",
    name: "Qwen3-Embedding 0.6B (Q8_0)",
    badgeKey: "recommended",
    summaryKey: "modelCatalog.qwenEmbedding",
    sizeLabel: "639 MB",
    ramLabel: "≥ 1,5 GB RAM",
    sourceLabel: "Hugging Face · Qwen/Qwen3-Embedding-0.6B-GGUF",
    sourceUrl: "https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF",
    embeddedEmbedding: true,
  },
  {
    id: "embed-nomic",
    category: "embedding",
    name: "nomic-embed-text",
    badgeKey: "embedding",
    summaryKey: "modelCatalog.embedNomic",
    sizeLabel: "274 MB",
    ramLabel: "≥ 1 GB RAM",
    sourceLabel: "Hugging Face · nomic-ai/nomic-embed-text-v1.5-GGUF",
    sourceUrl: "https://huggingface.co/nomic-ai/nomic-embed-text-v1.5-GGUF",
    ollamaTag: "nomic-embed-text",
  },
  {
    id: "embed-bge-m3",
    category: "embedding",
    name: "bge-m3 (DE/EN & mehrsprachig)",
    badgeKey: "multilingual",
    summaryKey: "modelCatalog.embedBgeM3",
    sizeLabel: "1,2 GB",
    ramLabel: "≥ 2 GB RAM",
    sourceLabel: "Ollama Library · bge-m3",
    sourceUrl: "https://ollama.com/library/bge-m3",
    ollamaTag: "bge-m3",
  },
];

export function modelsByCategory(category: ModelCategory): ModelCatalogEntry[] {
  return modelCatalog.filter((entry) => entry.category === category);
}
