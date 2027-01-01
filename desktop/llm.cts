import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { BlockList, isIP } from "node:net";
import { httpFetch } from "./http-client.cjs";
import { mt } from "./i18n.cjs";
import { isDisallowedHost } from "./net-guard.cjs";

function isLanOrLocalLlmEndpoint(url: string): boolean {
  if (isLocalLlmEndpoint(url)) return true;
  try {
    const parsed = new URL(url);
    return isDisallowedHost(parsed.hostname) && !isUnsafeHttpLlmHost(parsed.hostname);
  } catch {
    return false;
  }
}

let ollamaStartAttempt = 0;

/** Ollama is started on demand, only for the default loopback endpoint and only via its own fixed command. */
function isDefaultOllamaUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "http:" && u.port === "11434" && (u.hostname === "127.0.0.1" || u.hostname === "localhost");
  } catch { return false; }
}

async function ollamaReachable(): Promise<boolean> {
  for (const host of ["127.0.0.1", "localhost"]) {
    try {
      const res = await fetch(`http://${host}:11434/api/version`, { signal: AbortSignal.timeout(1_000) });
      await res.body?.cancel().catch(() => {});
      return true;
    } catch { /* try next */ }
  }
  return false;
}

async function tryStartOllama(signal?: AbortSignal): Promise<boolean> {
  if (Date.now() - ollamaStartAttempt < 120_000) return false;
  ollamaStartAttempt = Date.now();
  if (await ollamaReachable()) return true;
  const local = process.env.LOCALAPPDATA;
  // Not detached: on Windows a detached child gets its own visible console and its helper processes flash dozens of terminal windows.
  // windowsHide without detached starts it console-less (measured: 0 windows vs. 37). The child outlives the app on its own.
  const cli = process.platform === "win32" && local ? join(local, "Programs", "Ollama", "ollama.exe") : "";
  const command = cli && existsSync(cli) ? cli : "ollama";
  const started = await new Promise<boolean>((resolve) => {
    try {
      const child = spawn(command, ["serve"], { stdio: "ignore", windowsHide: true });
      child.once("error", () => resolve(false));
      child.once("spawn", () => { child.unref(); resolve(true); });
    } catch { resolve(false); }
  });
  if (!started) return false;
  for (let i = 0; i < 40 && !signal?.aborted; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await ollamaReachable()) return true;
  }
  return false;
}

async function llmFetch(url: string, init: { method?: string; headers?: Record<string, string>; body?: string | FormData; signal?: AbortSignal }): Promise<Response> {
  try {
    return await llmFetchRaw(url, init);
  } catch (err) {
    if (init.signal?.aborted || !(err instanceof TypeError) || err.message !== "fetch failed") throw err;
    if ((err as { cause?: { code?: unknown } }).cause?.code === "ECONNREFUSED" && isDefaultOllamaUrl(url) && await tryStartOllama(init.signal)) {
      try { return await llmFetchRaw(url, init); } catch (retryErr) {
        // Ollama is up but the request itself timed out or was aborted (model still loading): report that, not "unreachable".
        if (!(retryErr instanceof TypeError) || (retryErr as Error).message !== "fetch failed") throw retryErr;
        err = retryErr;
      }
    }
    const cause = (err as { cause?: { code?: unknown; message?: unknown } }).cause;
    const reason = String(cause?.code ?? cause?.message ?? "fetch failed");
    let origin = url;
    try { origin = new URL(url).origin; } catch { /* keep raw */ }
    throw new Error(mt("ai.endpointUnreachable", { url: origin, reason }));
  }
}

async function llmFetchRaw(url: string, init: { method?: string; headers?: Record<string, string>; body?: string | FormData; signal?: AbortSignal }): Promise<Response> {
  if (isLanOrLocalLlmEndpoint(url)) {
    return fetch(url, { ...init, redirect: "error" });
  }
  if (init.body instanceof FormData) {
    const encoded = new Response(init.body);
    const body = new Uint8Array(await encoded.arrayBuffer());
    const contentType = encoded.headers.get("content-type");
    return httpFetch(url, {
      method: init.method,
      headers: { ...(init.headers ?? {}), ...(contentType ? { "content-type": contentType } : {}) },
      body,
      signal: init.signal,
      redirect: "error",
    });
  }
  return httpFetch(url, { ...init, body: init.body, redirect: "error" });
}
export type StoredLlmProfile = {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  transcriptionModel: string;
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  /** Composer shortcut without "@", e.g. "hermes" for "@hermes …". Empty: only the default "@ki". */
  alias: string;
  /** "agent" endpoints can use tools and memory with what they receive; shown in consent texts. */
  kind: LlmProfileKind;
  /** Embedding model for local semantic search. Only used for endpoints on this machine. */
  embeddingModel: string;
};

export type LlmProfileKind = "model" | "agent";

export type PublicLlmProfile = Omit<StoredLlmProfile, "apiKey"> & {
  hasApiKey: boolean;
};

export type LlmChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

const apiSuffixes = ["/chat/completions", "/models", "/audio/transcriptions", "/embeddings"] as const;
const reservedAliases = new Set(["ki", "ai", "location", "poll", "todo", "here", "room", "everyone"]);
const maxEmbeddingInputs = 64;
const maxEmbeddingChars = 2_000;
const maxEmbeddingResponseBytes = 8 * 1024 * 1024;
const loopbackIpv4 = new BlockList();
loopbackIpv4.addSubnet("127.0.0.0", 8, "ipv4");
const loopbackIpv6 = new BlockList();
loopbackIpv6.addAddress("::1", "ipv6");

/** True when the hostname resolves strictly to this machine (localhost, *.localhost, 127/8, ::1, ::ffff:127/8). */
export function isLocalLlmHostname(rawHostname: string): boolean {
  const clean = rawHostname.trim().toLowerCase().replace(/^\[|\]$/gu, "").split("%")[0];
  if (!clean) return false;
  if (clean === "localhost" || clean.endsWith(".localhost")) return true;
  const kind = isIP(clean);
  if (kind === 4) return loopbackIpv4.check(clean, "ipv4");
  if (kind === 6) {
    if (loopbackIpv6.check(clean, "ipv6")) return true;
    const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/u.exec(clean);
    if (mapped && isIP(mapped[1]) === 4) return loopbackIpv4.check(mapped[1], "ipv4");
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/u.exec(clean);
    if (mappedHex) {
      const hi = Number.parseInt(mappedHex[1], 16);
      return (hi >> 8) === 127;
    }
  }
  return false;
}

/** True when the endpoint runs on this machine, so request data never leaves the device. */
export function isLocalLlmEndpoint(baseUrl: string): boolean {
  try { return isLocalLlmHostname(new URL(baseUrl).hostname); } catch { return false; }
}

/** Lowercase letters, digits, "-" and "_", 2–24 characters, not a built-in command. */
export function normalizeLlmAlias(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const alias = raw.trim().replace(/^@/u, "").toLowerCase();
  return /^[a-z0-9_-]{2,24}$/u.test(alias) && !reservedAliases.has(alias) ? alias : "";
}

export function normalizeLlmKind(raw: unknown): LlmProfileKind {
  return raw === "agent" ? "agent" : "model";
}
const maxJsonResponseBytes = 1_048_576;
const maxNonStreamCompletionBytes = 2 * 1024 * 1024;
const maxSseLineBufferChars = 256_000;
const maxStreamTotalChars = 512_000;

export async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let result = "";
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    totalBytes += chunk.value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error(mt("ai.invalidResponseSize"));
    }
    result += decoder.decode(chunk.value, { stream: true });
  }
  result += decoder.decode();
  return result;
}

export function normalizeLlmBaseUrl(raw: unknown): string {
  if (typeof raw !== "string") throw new Error(mt("ai.invalidUrl"));
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) throw new Error(mt("ai.invalidUrl"));
  const parsed = new URL(trimmed);
  if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(mt("ai.invalidUrl"));
  }
  let href = parsed.href.replace(/\/+$/u, "");
  for (const suffix of apiSuffixes) {
    if (href.toLowerCase().endsWith(suffix)) {
      href = href.slice(0, -suffix.length);
      break;
    }
  }
  return href.replace(/\/+$/u, "");
}

const unsafeHttpLlmIpv4 = new BlockList();
unsafeHttpLlmIpv4.addSubnet("0.0.0.0", 8, "ipv4");
unsafeHttpLlmIpv4.addSubnet("169.254.0.0", 16, "ipv4");
const unsafeHttpLlmIpv6 = new BlockList();
unsafeHttpLlmIpv6.addSubnet("::", 128, "ipv6");
unsafeHttpLlmIpv6.addSubnet("fe80::", 10, "ipv6");
unsafeHttpLlmIpv6.addAddress("fd00:ec2::254", "ipv6");
const blockedMetadataHosts = new Set([
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
]);

function isUnsafeHttpLlmHost(hostname: string): boolean {
  let clean = hostname.replace(/^\[|\]$/gu, "").split("%")[0].toLowerCase().replace(/\.+$/u, "");
  if (blockedMetadataHosts.has(clean)) return true;
  const mappedDotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/u.exec(clean);
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/u.exec(clean);
  if (mappedDotted && isIP(mappedDotted[1]) === 4) {
    clean = mappedDotted[1];
  } else if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    clean = `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
  }
  const kind = isIP(clean);
  if (kind === 4) return unsafeHttpLlmIpv4.check(clean, "ipv4");
  if (kind === 6) return unsafeHttpLlmIpv6.check(clean, "ipv6");
  return false;
}

/**
 * Plain http only to this machine or the local network (S-05): API keys and chat excerpts must not
 * cross foreign networks unencrypted. Metadata/link-local addresses are also blocked for https.
 */
export function secureLlmBaseUrl(raw: unknown): string {
  const baseUrl = normalizeLlmBaseUrl(raw);
  const url = new URL(baseUrl);
  if (isUnsafeHttpLlmHost(url.hostname)) {
    throw new Error(mt("ai.insecureRemoteUrl"));
  }
  if (url.protocol === "http:" && !isDisallowedHost(url.hostname)) {
    throw new Error(mt("ai.insecureRemoteUrl"));
  }
  return baseUrl;
}

export function toPublicLlmProfile(profile: StoredLlmProfile): PublicLlmProfile {
  return {
    id: profile.id,
    name: profile.name,
    baseUrl: profile.baseUrl,
    model: profile.model,
    transcriptionModel: profile.transcriptionModel,
    systemPrompt: profile.systemPrompt,
    temperature: profile.temperature,
    maxTokens: profile.maxTokens,
    alias: profile.alias,
    kind: profile.kind,
    embeddingModel: profile.embeddingModel,
    hasApiKey: Boolean(profile.apiKey),
  };
}

export function parseStoredLlmProfiles(raw: string | null): StoredLlmProfile[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: StoredLlmProfile[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const obj = item as Record<string, unknown>;
      if (typeof obj.id !== "string" || !obj.id || typeof obj.name !== "string") continue;
      let baseUrl: string;
      try { baseUrl = normalizeLlmBaseUrl(obj.baseUrl); } catch { continue; }
      const temp = typeof obj.temperature === "number" && Number.isFinite(obj.temperature)
        ? Math.max(0, Math.min(2, obj.temperature)) : 0.7;
      const maxTokens = typeof obj.maxTokens === "number" && Number.isFinite(obj.maxTokens)
        ? Math.max(64, Math.min(32768, Math.round(obj.maxTokens))) : 2048;
      result.push({
        id: obj.id.slice(0, 80),
        name: (obj.name || mt("ai.defaultProfileName")).trim().slice(0, 80),
        baseUrl,
        apiKey: typeof obj.apiKey === "string" ? obj.apiKey.slice(0, 4096) : "",
        model: typeof obj.model === "string" ? obj.model.trim().slice(0, 200) : "",
        transcriptionModel: typeof obj.transcriptionModel === "string" ? obj.transcriptionModel.trim().slice(0, 200) : "",
        systemPrompt: typeof obj.systemPrompt === "string" ? obj.systemPrompt.slice(0, 8000) : "",
        temperature: temp,
        maxTokens,
        alias: result.some((p) => p.alias && p.alias === normalizeLlmAlias(obj.alias)) ? "" : normalizeLlmAlias(obj.alias),
        kind: normalizeLlmKind(obj.kind),
        embeddingModel: typeof obj.embeddingModel === "string" ? obj.embeddingModel.trim().slice(0, 200) : "",
      });
      if (result.length >= 16) break;
    }
    return result;
  } catch {
    return [];
  }
}

export async function fetchLlmModels(rawBaseUrl: unknown, apiKey: string): Promise<string[]> {
  const baseUrl = secureLlmBaseUrl(rawBaseUrl);
  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const response = await llmFetch(`${baseUrl}/models`, {
    method: "GET",
    headers,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(mt("ai.modelsHttpError", { status: response.status }));
  }
  const data = JSON.parse(await readBoundedText(response, maxJsonResponseBytes)) as {
    data?: Array<{ id?: unknown }>;
    models?: Array<{ id?: unknown; name?: unknown }>;
  };
  const ids = new Set<string>();
  for (const item of data.data ?? []) {
    if (typeof item?.id === "string" && item.id.trim()) ids.add(item.id.trim());
  }
  for (const item of data.models ?? []) {
    const candidate = typeof item?.id === "string" ? item.id : typeof item?.name === "string" ? item.name : "";
    if (candidate.trim()) ids.add(candidate.trim());
  }
  return Array.from(ids).slice(0, 200);
}

export async function streamLlmCompletion(opts: {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: LlmChatMessage[];
  temperature: number;
  maxTokens: number;
  signal: AbortSignal;
  onDelta: (chunk: string) => void;
}): Promise<{ totalChars: number; durationMs: number }> {
  const started = Date.now();
  const baseUrl = secureLlmBaseUrl(opts.baseUrl);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.apiKey) headers.Authorization = `Bearer ${opts.apiKey}`;
  const signal = AbortSignal.any([opts.signal, AbortSignal.timeout(180_000)]);
  const response = await llmFetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    signal,
    body: JSON.stringify({
      model: opts.model,
      messages: opts.messages,
      temperature: opts.temperature,
      max_tokens: opts.maxTokens,
      stream: true,
    }),
  });
  if (!response.ok) {
    const errText = await readBoundedText(response, 8192).catch(() => "");
    throw new Error(mt("ai.httpError", { status: response.status, detail: errText ? ": " + errText.slice(0, 180) : "" }));
  }
  let totalChars = 0;
  let thinkingOpen = false;
  const emit = (text: string) => {
    if (!text) return;
    totalChars += text.length;
    opts.onDelta(text);
  };
  const handleDelta = (reasoning?: string, content?: string) => {
    if (reasoning) {
      if (!thinkingOpen) {
        thinkingOpen = true;
        emit("<think>");
      }
      emit(reasoning);
    }
    if (content) {
      if (thinkingOpen) {
        thinkingOpen = false;
        emit("</think>\n\n");
      }
      emit(content);
    }
  };
  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("application/json") || !response.body) {
    const payload = JSON.parse(await readBoundedText(response, maxNonStreamCompletionBytes)) as {
      choices?: Array<{ message?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown } }>;
    };
    const msg = payload.choices?.[0]?.message;
    const reasoning = typeof msg?.reasoning_content === "string"
      ? msg.reasoning_content : typeof msg?.reasoning === "string" ? msg.reasoning : "";
    const content = typeof msg?.content === "string" ? msg.content : "";
    handleDelta(reasoning, content);
    if (thinkingOpen) emit("</think>");
    return { totalChars, durationMs: Date.now() - started };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const processLine = (line: string): boolean => {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.startsWith("data:")) return false;
    const raw = trimmed.slice(5).trim();
    if (raw === "[DONE]") return true;
    try {
      const parsed = JSON.parse(raw) as {
        choices?: Array<{ delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown } }>;
      };
      const delta = parsed.choices?.[0]?.delta;
      if (!delta) return false;
      const reasoning = typeof delta.reasoning_content === "string"
        ? delta.reasoning_content : typeof delta.reasoning === "string" ? delta.reasoning : "";
      const content = typeof delta.content === "string" ? delta.content : "";
      handleDelta(reasoning, content);
    } catch {
      // Ignore malformed SSE comment/heartbeat chunks
    }
    return false;
  };
  let done = false;
  while (!done) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    if (buffer.length > maxSseLineBufferChars) {
      await reader.cancel().catch(() => {});
      throw new Error(mt("ai.streamLineLimit"));
    }
    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex >= 0) {
      const line = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      if (processLine(line)) {
        done = true;
        break;
      }
      if (totalChars > maxStreamTotalChars) {
        await reader.cancel().catch(() => {});
        throw new Error(mt("ai.streamSizeLimit"));
      }
      newlineIndex = buffer.indexOf("\n");
    }
  }
  if (!done && buffer.trim()) processLine(buffer);
  if (thinkingOpen) emit("</think>");
  return { totalChars, durationMs: Date.now() - started };
}

export async function transcribeLlmAudio(opts: {
  baseUrl: string;
  apiKey: string;
  model: string;
  audioBytes: Uint8Array;
  mimeType: string;
  fileName: string;
  signal?: AbortSignal;
}): Promise<string> {
  if (!opts.audioBytes.byteLength || opts.audioBytes.byteLength > 25 * 1024 * 1024) {
    throw new Error(mt("ai.transcribeInvalidSize"));
  }
  const baseUrl = secureLlmBaseUrl(opts.baseUrl);
  const form = new FormData();
  const cleanMime = (opts.mimeType || "audio/webm").split(";")[0].trim() || "audio/webm";
  const blob = new Blob([Buffer.from(opts.audioBytes)], { type: cleanMime });
  form.set("file", blob, opts.fileName || "voice.webm");
  form.set("model", opts.model || "whisper-1");
  const headers: Record<string, string> = {};
  if (opts.apiKey) headers.Authorization = `Bearer ${opts.apiKey}`;
  const response = await llmFetch(`${baseUrl}/audio/transcriptions`, {
    method: "POST",
    headers,
    body: form,
    signal: AbortSignal.any([AbortSignal.timeout(30_000), ...(opts.signal ? [opts.signal] : [])]),
  });
  if (!response.ok) {
    throw new Error(mt("ai.transcribeFailed", { status: response.status }));
  }
  const ct = (response.headers.get("content-type") ?? "").toLowerCase();
  const bodyText = await readBoundedText(response, maxJsonResponseBytes);
  if (ct.includes("application/json")) {
    const data = JSON.parse(bodyText) as { text?: unknown };
    return typeof data.text === "string" ? data.text.trim() : "";
  }
  return bodyText.trim();
}

/**
 * Requests a short, non-streaming completion (smart replies, yes/no classifiers, rewrites, triage).
 * Allows maxTokens down to 1 and disables thinking where OpenAI-compatible servers support it.
 */
export async function completeLlmQuick(opts: {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: LlmChatMessage[];
  temperature: number;
  maxTokens: number;
  timeoutMs?: number;
  jsonObject?: boolean;
  /** Optional validated GBNF grammar string (supplied only by main process for embedded llama-server). */
  grammar?: string;
  /** Optional stop sequences for concise completions (rewrites, ghost text). */
  stop?: string[];
  disableThinking?: boolean;
  signal: AbortSignal;
}): Promise<{ text: string; durationMs: number }> {
  const started = Date.now();
  const baseUrl = secureLlmBaseUrl(opts.baseUrl);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.apiKey) headers.Authorization = `Bearer ${opts.apiKey}`;
  const timeoutMs = Math.max(500, Math.min(30_000, Math.round(opts.timeoutMs ?? 6_000)));
  const maxTokens = Math.max(1, Math.min(2048, Math.round(opts.maxTokens)));
  const temperature = Math.max(0, Math.min(2, opts.temperature));
  const local = isLocalLlmEndpoint(baseUrl);
  const body: Record<string, unknown> = {
    model: opts.model,
    messages: opts.messages,
    temperature,
    max_tokens: maxTokens,
    stream: false,
    ...(local ? { cache_prompt: true } : {}),
    ...(Array.isArray(opts.stop) && opts.stop.length > 0 ? { stop: opts.stop.slice(0, 8) } : {}),
  };
  if (opts.grammar) body.grammar = opts.grammar;
  else if (opts.jsonObject) body.response_format = { type: "json_object" };
  if (opts.disableThinking !== false) {
    // Ollama ignores `think: false` on OpenAI-compatible /v1/chat/completions and expects `reasoning_effort: "none"`.
    // vLLM / llama.cpp honor `chat_template_kwargs.enable_thinking`.
    body.reasoning_effort = "none";
    body.chat_template_kwargs = { enable_thinking: false };
    body.think = false;
  }
  let response = await llmFetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    signal: AbortSignal.any([opts.signal, AbortSignal.timeout(timeoutMs)]),
    body: JSON.stringify(body),
  });
  if (response.status === 400 && !local && opts.disableThinking !== false) {
    const errDetail = await readBoundedText(response, 4096).catch(() => "");
    if (/reasoning_effort|chat_template_kwargs|unknown.*(?:field|param)|extra.*forbidden|\bthink\b/iu.test(errDetail)) {
      const retryBody = { ...body };
      delete retryBody.reasoning_effort;
      delete retryBody.chat_template_kwargs;
      delete retryBody.think;
      response = await llmFetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        signal: AbortSignal.any([opts.signal, AbortSignal.timeout(timeoutMs)]),
        body: JSON.stringify(retryBody),
      });
    } else {
      throw new Error(mt("ai.httpError", { status: 400, detail: errDetail ? ": " + errDetail.slice(0, 180) : "" }));
    }
  }
  if (!response.ok) {
    const errText = await readBoundedText(response, 4096).catch(() => "");
    throw new Error(mt("ai.httpError", { status: response.status, detail: errText ? ": " + errText.slice(0, 180) : "" }));
  }
  const payload = JSON.parse(await readBoundedText(response, maxNonStreamCompletionBytes)) as {
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const raw = typeof payload.choices?.[0]?.message?.content === "string" ? payload.choices[0].message.content : "";
  const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gu, "").replace(/<think>[\s\S]*$/gu, "").trim();
  return { text: cleaned, durationMs: Date.now() - started };
}

/**
 * Lightweight latency and capability probe for the configured endpoint.
 */
export async function probeLlmEndpoint(opts: {
  baseUrl: string;
  apiKey: string;
  model: string;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; local: boolean; latencyMs: number; jsonOk: boolean; fastEnough: boolean; error?: string }> {
  const local = isLocalLlmEndpoint(opts.baseUrl);
  const started = Date.now();
  try {
    const res = await completeLlmQuick({
      baseUrl: opts.baseUrl,
      apiKey: opts.apiKey,
      model: opts.model,
      messages: [
        { role: "system", content: 'Respond with JSON only: {"ok":true}' },
        { role: "user", content: "ping" },
      ],
      temperature: 0,
      maxTokens: 24,
      timeoutMs: 8_000,
      jsonObject: true,
      disableThinking: true,
      signal: opts.signal ?? AbortSignal.timeout(8_000),
    });
    const latencyMs = Date.now() - started;
    let jsonOk = false;
    try {
      const parsed = JSON.parse(res.text) as { ok?: unknown };
      jsonOk = parsed?.ok === true;
    } catch {
      jsonOk = /"ok"\s*:\s*true/iu.test(res.text);
    }
    return { ok: true, local, latencyMs, jsonOk, fastEnough: latencyMs <= 1_500 };
  } catch (err) {
    return {
      ok: false,
      local,
      latencyMs: Date.now() - started,
      jsonOk: false,
      fastEnough: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Requests embeddings from a local OpenAI-compatible endpoint (`/embeddings`). Remote endpoints are
 * refused: semantic indexing runs continuously over chat history and must not leave the device.
 */
export async function embedLlmTexts(opts: {
  baseUrl: string;
  apiKey: string;
  model: string;
  inputs: readonly string[];
  signal?: AbortSignal;
}): Promise<number[][]> {
  const baseUrl = normalizeLlmBaseUrl(opts.baseUrl);
  if (!isLocalLlmEndpoint(baseUrl)) throw new Error(mt("ai.embeddingLocalOnly"));
  if (!opts.model) throw new Error(mt("ai.embeddingModelMissing"));
  const inputs = opts.inputs.slice(0, maxEmbeddingInputs).map((text) => String(text).slice(0, maxEmbeddingChars));
  if (!inputs.length) return [];
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.apiKey) headers.Authorization = `Bearer ${opts.apiKey}`;
  const response = await llmFetch(`${baseUrl}/embeddings`, {
    method: "POST",
    headers,
    body: JSON.stringify({ model: opts.model, input: inputs }),
    signal: AbortSignal.any([AbortSignal.timeout(60_000), ...(opts.signal ? [opts.signal] : [])]),
  });
  if (!response.ok) throw new Error(mt("ai.embeddingHttpError", { status: response.status }));
  const data = JSON.parse(await readBoundedText(response, maxEmbeddingResponseBytes)) as {
    data?: Array<{ embedding?: unknown; index?: unknown }>;
  };
  const rows = Array.isArray(data.data) ? data.data : [];
  if (rows.length !== inputs.length) throw new Error(mt("ai.embeddingInvalidResponse"));
  const vectors: number[][] = new Array(inputs.length);
  for (const [position, row] of rows.entries()) {
    const index = typeof row?.index === "number" && Number.isInteger(row.index) ? row.index : position;
    const embedding = row?.embedding;
    if (index < 0 || index >= inputs.length || vectors[index] || !Array.isArray(embedding) ||
        embedding.length < 8 || embedding.length > 4096 || !embedding.every((v) => typeof v === "number" && Number.isFinite(v))) {
      throw new Error(mt("ai.embeddingInvalidResponse"));
    }
    vectors[index] = embedding as number[];
  }
  const dimension = vectors[0].length;
  if (vectors.some((vector) => !vector || vector.length !== dimension)) throw new Error(mt("ai.embeddingInvalidResponse"));
  return vectors;
}
