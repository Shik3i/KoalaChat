/**
 * A small in-memory record of recent warnings and errors for bug reports. It never stores message
 * contents: free text is limited to static labels, and identifiers, addresses, quoted passages and
 * token-like strings are removed. Nothing is written to disk until the user exports a report.
 */

export type Problem = { time: string; source: "console" | "uncaught" | "rejection" | "ui"; level: "warn" | "error"; text: string };

const limit = 100;
const problems: Problem[] = [];
let lastSyncRequestMs: number | undefined;
let installed = false;

export function redact(text: string): string {
  return text
    .replace(/\b(?:https?|mxc|wss?|file|koala):\/\/\S+/giu, "<url>")
    .replace(/[@!#$][^\s:"'()]+(?::[\w.-]+(?::\d+)?)/gu, "<id>")
    .replace(/\$[\w+/=-]{20,}/gu, "<id>")
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/gu, "<mail>")
    .replace(/(?:[a-z]:\\|\/(?:home|Users)\/)[^\s"')]+/giu, "<path>")
    .replace(/(["'`„“»])(?:(?!\1)[^\n]){1,400}?(["'`“”«])/gu, "<quoted>")
    .replace(/\b[A-Za-z0-9_+/=-]{24,}\b/gu, "<token>")
    .replace(/\s+/gu, " ").trim().slice(0, 160);
}

/** Errors are reduced to type, protocol codes and code location; their free text may quote content. */
export function describeError(error: unknown): string {
  if (!error || typeof error !== "object") return typeof error;
  const value = error as { name?: unknown; errcode?: unknown; httpStatus?: unknown; stack?: unknown };
  const frame = typeof value.stack === "string" ? /([\w.-]+\.(?:js|ts|cjs|mjs):\d+:\d+)/u.exec(value.stack)?.[1] : undefined;
  return [typeof value.name === "string" ? value.name : "Error",
    typeof value.errcode === "string" && /^[A-Z_.]{1,60}$/iu.test(value.errcode) ? value.errcode : "",
    typeof value.httpStatus === "number" ? `HTTP ${value.httpStatus}` : "", frame ? `at ${frame}` : ""]
    .filter(Boolean).join(" ");
}

export function recordProblem(source: Problem["source"], level: Problem["level"], parts: readonly unknown[]) {
  // Only the leading string is a label written by code; later strings are interpolated values.
  const label = typeof parts[0] === "string" ? redact(parts[0]) : "";
  const errors = parts.filter((part) => part && typeof part === "object").slice(0, 3).map(describeError);
  const text = [label, ...errors].filter(Boolean).join(" | ");
  if (!text) return;
  problems.push({ time: new Date().toISOString(), source, level, text });
  if (problems.length > limit) problems.splice(0, problems.length - limit);
}

export function recentProblems(): Problem[] {
  return [...problems];
}

export function syncRequestMs(): number | undefined {
  return lastSyncRequestMs;
}

export function installDiagnostics() {
  if (installed) return;
  installed = true;
  for (const level of ["warn", "error"] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      recordProblem("console", level, args);
      original(...args);
    };
  }
  window.addEventListener("error", (event) => recordProblem("uncaught", "error", ["Uncaught", event.error]));
  window.addEventListener("unhandledrejection", (event) => recordProblem("rejection", "error", ["Unhandled rejection", event.reason]));
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (/\/_matrix\/client\/[^/]+\/sync\b/u.test(entry.name)) lastSyncRequestMs = Math.round(entry.duration);
      }
    }).observe({ type: "resource" });
  } catch { /* Resource timing is optional. */ }
}

export type AudioDeviceSummary = { kind: string; label: string };

export async function audioDevices(): Promise<AudioDeviceSummary[]> {
  const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => []) ?? [];
  return devices.filter((device) => device.kind !== "videoinput")
    .map((device) => ({ kind: device.kind, label: redact(device.label) }));
}

export function diagnosticsFileName(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `koalachat-diagnose-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${
    pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.json`;
}
