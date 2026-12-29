/**
 * Declarative Community Asset-Pack validator (no executable code allowed).
 * Supports theme token overrides, slash snippets, font-pack metadata, and sound-pack descriptors.
 */
export type AssetPackKind = "theme" | "snippets" | "font-pack" | "sound-pack";

export type AssetPackSnippet = {
  trigger: string;
  label: string;
  text: string;
};

export type ValidatedAssetPack = {
  schemaVersion: 1;
  id: string;
  name: string;
  version: string;
  license: string;
  kind: AssetPackKind;
  author?: string;
  homepage?: string;
  variables?: Record<string, string>;
  snippets?: AssetPackSnippet[];
};

const MAX_PACK_BYTES = 256 * 1024;
const SEMVER = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/u;
const SAFE_ID = /^[a-z0-9][a-z0-9._-]{1,48}$/iu;
const SAFE_VAR_NAME = /^--koala-[a-z0-9-]{1,48}$/u;
const UNSAFE_CSS_VALUE = /(?:url\s*\(|image-set\s*\(|expression\s*\(|@import|javascript:|data:|behavior\s*:|\/\*|\\|;|\{|\}|<|>)/iu;
const VALID_KINDS = new Set<AssetPackKind>(["theme", "snippets", "font-pack", "sound-pack"]);

export function validateAssetPack(raw: string): { ok: true; pack: ValidatedAssetPack } | { ok: false; error: string } {
  if (new TextEncoder().encode(raw).byteLength > MAX_PACK_BYTES) {
    return { ok: false, error: "Asset pack exceeds 256 KiB limit." };
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: "Invalid JSON format." };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "Asset pack root must be a JSON object." };
  }
  const obj = data as Record<string, unknown>;
  if (obj.schemaVersion !== 1) return { ok: false, error: "Unsupported schemaVersion (expected 1)." };
  if (typeof obj.id !== "string" || !SAFE_ID.test(obj.id)) return { ok: false, error: "Invalid pack id." };
  if (typeof obj.name !== "string" || !obj.name.trim() || obj.name.length > 80) return { ok: false, error: "Invalid pack name." };
  if (typeof obj.version !== "string" || !SEMVER.test(obj.version)) return { ok: false, error: "Invalid semver version." };
  if (typeof obj.license !== "string" || !obj.license.trim() || obj.license.length > 64) {
    return { ok: false, error: "Missing SPDX/license identifier." };
  }
  if (typeof obj.kind !== "string" || !VALID_KINDS.has(obj.kind as AssetPackKind)) {
    return { ok: false, error: "Invalid asset pack kind." };
  }

  let homepage: string | undefined;
  if (obj.homepage !== undefined) {
    try {
      const parsed = new URL(String(obj.homepage));
      if (parsed.protocol !== "https:") return { ok: false, error: "homepage must use HTTPS." };
      homepage = parsed.toString();
    } catch {
      return { ok: false, error: "Invalid homepage URL." };
    }
  }

  let variables: Record<string, string> | undefined;
  if (obj.variables !== undefined) {
    if (!obj.variables || typeof obj.variables !== "object" || Array.isArray(obj.variables)) {
      return { ok: false, error: "variables must be an object." };
    }
    const entries = Object.entries(obj.variables as Record<string, unknown>);
    if (entries.length > 120) return { ok: false, error: "Too many CSS variables (max 120)." };
    variables = {};
    for (const [key, value] of entries) {
      if (!SAFE_VAR_NAME.test(key)) return { ok: false, error: `Disallowed variable name: ${key}` };
      if (typeof value !== "string" || !value.trim() || value.length > 120 || UNSAFE_CSS_VALUE.test(value)) {
        return { ok: false, error: `Disallowed value for ${key}` };
      }
      variables[key] = value.trim();
    }
  }

  let snippets: AssetPackSnippet[] | undefined;
  if (obj.snippets !== undefined) {
    if (!Array.isArray(obj.snippets) || obj.snippets.length > 100) {
      return { ok: false, error: "snippets must be an array (max 100)." };
    }
    snippets = [];
    for (const entry of obj.snippets) {
      if (!entry || typeof entry !== "object") return { ok: false, error: "Invalid snippet entry." };
      const s = entry as Record<string, unknown>;
      if (typeof s.trigger !== "string" || !/^[a-z0-9_-]{2,24}$/iu.test(s.trigger) ||
          typeof s.label !== "string" || !s.label.trim() || s.label.length > 60 ||
          typeof s.text !== "string" || !s.text.trim() || s.text.length > 1000) {
        return { ok: false, error: "Invalid snippet fields." };
      }
      snippets.push({ trigger: s.trigger, label: s.label.trim(), text: s.text });
    }
  }

  return {
    ok: true,
    pack: {
      schemaVersion: 1,
      id: obj.id,
      name: obj.name.trim(),
      version: obj.version,
      license: obj.license.trim(),
      kind: obj.kind as AssetPackKind,
      ...(typeof obj.author === "string" && obj.author.trim() ? { author: obj.author.trim().slice(0, 80) } : {}),
      ...(homepage ? { homepage } : {}),
      ...(variables ? { variables } : {}),
      ...(snippets ? { snippets } : {}),
    },
  };
}
