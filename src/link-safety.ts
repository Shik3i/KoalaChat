/**
 * Pure link safety assessor (#48): flags IDN/punycode homographs, direct IP URLs,
 * and deceptive display text whose claimed host differs from the actual destination.
 */
export type LinkSafetyIssue = "punycode" | "raw-ip" | "host-mismatch";

export type LinkSafetyReport = {
  safe: boolean;
  host: string;
  issues: LinkSafetyIssue[];
};

const ipV4Pattern = /^\d{1,3}(?:\.\d{1,3}){3}$/u;

function isRawIp(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/gu, "").trim();
  if (!clean) return false;
  if (ipV4Pattern.test(clean)) return true;
  return clean.includes(":");
}

function isLoopbackHost(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/gu, "").toLowerCase();
  return clean === "localhost" || clean === "127.0.0.1" || clean === "::1";
}

export function assessLinkSafety(rawUrl: string, displayText?: string): LinkSafetyReport {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { safe: true, host: "", issues: [] };
  }
  const host = parsed.hostname.toLowerCase();
  const issues: LinkSafetyIssue[] = [];
  if (host.split(".").some((label) => label.startsWith("xn--"))) {
    issues.push("punycode");
  }
  if (isRawIp(host) && !isLoopbackHost(host)) {
    issues.push("raw-ip");
  }
  if (displayText) {
    const trimmed = displayText.trim();
    if (/^https?:\/\//iu.test(trimmed)) {
      try {
        const shown = new URL(trimmed).hostname.toLowerCase();
        if (shown && host && shown !== host && !host.endsWith(`.${shown}`)) {
          issues.push("host-mismatch");
        }
      } catch { /* ignore unparseable display text */ }
    }
  }
  return { safe: issues.length === 0, host, issues };
}
