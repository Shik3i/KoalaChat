/**
 * Strictly local auto-discovery for running OpenAI-compatible AI servers on 127.0.0.1.
 * No data ever leaves this machine; each probe uses a short timeout and never reads API keys
 * from external config files.
 */

import { readBoundedText } from "./llm.cjs";

export type DiscoveredLlmKind = "ollama" | "hermesAgent" | "lmstudio" | "llamacpp" | "jan" | "local";

export type DiscoveredLlmEndpoint = {
  id: DiscoveredLlmKind;
  name: string;
  baseUrl: string;
  kind: "model" | "agent";
  alias: string;
  models: string[];
  recommendedModel: string;
  recommendedEmbeddingModel: string;
  needsApiKey: boolean;
  authRequired: boolean;
};

const embeddingPattern = /(?:embed|bge|e5|nomic|minilm|gte-|mxbai)/iu;
const smallModelPattern = /(?:^|[^0-9.])(?:0\.5b|0\.6b|1b|1\.5b|1\.7b|2b|3b|4b|mini|small|tiny)\b/iu;

export function pickRecommendedModels(models: readonly string[]): { chat: string; embedding: string } {
  const embedding = models.find((name) => embeddingPattern.test(name)) ?? "";
  const chatModels = models.filter((name) => !embeddingPattern.test(name));
  const preferredSmall = chatModels.find((name) => smallModelPattern.test(name));
  return { chat: preferredSmall ?? chatModels[0] ?? models[0] ?? "", embedding };
}

type ProbeTarget = {
  id: DiscoveredLlmKind;
  name: string;
  baseUrl: string;
  kind: "model" | "agent";
  alias: string;
  needsApiKey: boolean;
  defaultModel?: string;
  ollamaTagsUrl?: string;
};

const defaultTargets: readonly ProbeTarget[] = [
  { id: "ollama", name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", kind: "model", alias: "", needsApiKey: false, ollamaTagsUrl: "http://127.0.0.1:11434/api/tags" },
  { id: "hermesAgent", name: "Hermes Agent", baseUrl: "http://127.0.0.1:8642/v1", kind: "agent", alias: "hermes", needsApiKey: true, defaultModel: "hermes-agent" },
  { id: "lmstudio", name: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1", kind: "model", alias: "", needsApiKey: false },
  { id: "llamacpp", name: "llama.cpp", baseUrl: "http://127.0.0.1:8080/v1", kind: "model", alias: "", needsApiKey: false },
  { id: "jan", name: "Jan", baseUrl: "http://127.0.0.1:1337/v1", kind: "model", alias: "", needsApiKey: false },
  { id: "local", name: "Lokaler KI-Server", baseUrl: "http://127.0.0.1:8000/v1", kind: "model", alias: "", needsApiKey: false },
];

async function probeJson(url: string, timeoutMs: number): Promise<{ status: number; json?: unknown }> {
  const response = await fetch(url, {
    method: "GET",
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel().catch(() => {});
    return { status: response.status };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return { status: response.status };
  }
  const contentLength = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 512_000) {
    await response.body?.cancel().catch(() => {});
    return { status: response.status };
  }
  let text: string;
  try { text = await readBoundedText(response, 512_000); }
  catch { return { status: response.status }; }
  try { return { status: response.status, json: JSON.parse(text) }; }
  catch { return { status: response.status }; }
}

function extractModels(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const obj = payload as { data?: Array<{ id?: unknown }>; models?: Array<{ id?: unknown; name?: unknown }> };
  const ids = new Set<string>();
  for (const item of obj.data ?? []) {
    if (typeof item?.id === "string" && item.id.trim()) ids.add(item.id.trim());
  }
  for (const item of obj.models ?? []) {
    const candidate = typeof item?.id === "string" ? item.id : typeof item?.name === "string" ? item.name : "";
    if (candidate.trim()) ids.add(candidate.trim());
  }
  return Array.from(ids).slice(0, 64);
}

async function probeTarget(target: ProbeTarget, timeoutMs: number): Promise<DiscoveredLlmEndpoint | undefined> {
  // Ollama reports exact local models (including embeddings) on /api/tags.
  if (target.ollamaTagsUrl) {
    const tags = await probeJson(target.ollamaTagsUrl, timeoutMs).catch(() => undefined);
    if (tags && tags.status >= 200 && tags.status < 300) {
      const models = extractModels(tags.json);
      const picked = pickRecommendedModels(models);
      return {
        id: target.id,
        name: target.name,
        baseUrl: target.baseUrl,
        kind: target.kind,
        alias: target.alias,
        models,
        recommendedModel: picked.chat,
        recommendedEmbeddingModel: picked.embedding,
        needsApiKey: false,
        authRequired: false,
      };
    }
  }
  const res = await probeJson(`${target.baseUrl}/models`, timeoutMs).catch(() => undefined);
  if (!res) return undefined;
  if (res.status === 401 || res.status === 403) {
    return {
      id: target.id,
      name: target.name,
      baseUrl: target.baseUrl,
      kind: target.kind,
      alias: target.alias,
      models: target.defaultModel ? [target.defaultModel] : [],
      recommendedModel: target.defaultModel ?? "",
      recommendedEmbeddingModel: "",
      needsApiKey: true,
      authRequired: true,
    };
  }
  if (res.status < 200 || res.status >= 300) return undefined;
  const models = extractModels(res.json);
  const picked = pickRecommendedModels(models);
  // Ignore unrelated HTTP servers that happen to return 200 without an OpenAI-style model payload.
  const hasOpenAiShape = Boolean(
    res.json && typeof res.json === "object" &&
    (Array.isArray((res.json as { data?: unknown }).data) || Array.isArray((res.json as { models?: unknown }).models)),
  );
  if (!models.length && !(target.id === "hermesAgent" && hasOpenAiShape)) return undefined;
  return {
    id: target.id,
    name: target.name,
    baseUrl: target.baseUrl,
    kind: target.kind,
    alias: target.alias,
    models,
    recommendedModel: picked.chat || target.defaultModel || "",
    recommendedEmbeddingModel: picked.embedding,
    needsApiKey: target.needsApiKey,
    authRequired: false,
  };
}

/** Discovers all reachable local OpenAI-compatible AI servers in parallel. */
export async function discoverLocalLlmEndpoints(
  timeoutMs = 700,
  extraTargets: readonly ProbeTarget[] = [],
  includeDefaults = true,
): Promise<DiscoveredLlmEndpoint[]> {
  const targets = includeDefaults ? [...defaultTargets, ...extraTargets] : [...extraTargets];
  const results = await Promise.all(targets.map((target) => probeTarget(target, timeoutMs)));
  return results.filter((item): item is DiscoveredLlmEndpoint => Boolean(item));
}
