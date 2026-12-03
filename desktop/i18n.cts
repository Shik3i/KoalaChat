import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

type TranslationParams = Record<string, string | number>;

const catalogs = new Map<string, Map<string, string>>();
const pluralRulesCache = new Map<string, Intl.PluralRules>();

function flatten(node: Record<string, unknown>, prefix: string, target: Map<string, string>) {
  for (const [key, value] of Object.entries(node)) {
    if (prefix === "" && key === "_meta") continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") target.set(path, value);
    else if (value && typeof value === "object" && !Array.isArray(value)) {
      flatten(value as Record<string, unknown>, path, target);
    }
  }
}

function loadLocales() {
  const dir = resolve(__dirname, "../locales");
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const code = entry.name.slice(0, -5).toLowerCase();
      const raw = JSON.parse(readFileSync(resolve(dir, entry.name), "utf8")) as Record<string, unknown>;
      const flat = new Map<string, string>();
      flatten(raw, "", flat);
      catalogs.set(code, flat);
    }
  } catch {
    // Graceful fallback if locales directory is unavailable in isolated unit tests.
  }
}

loadLocales();

let mainLocale = "de";

export function normalizeMainLocale(raw?: string): string {
  if (!raw) return "de";
  const clean = raw.trim().toLowerCase().replace(/_/g, "-");
  if (catalogs.has(clean)) return clean;
  const base = clean.split("-")[0];
  if (base && catalogs.has(base)) return base;
  return "de";
}

export function setMainLocale(setting?: string): string {
  if (!setting || setting === "system") {
    const sys = Intl.DateTimeFormat().resolvedOptions().locale;
    mainLocale = normalizeMainLocale(sys);
    return mainLocale;
  }
  mainLocale = normalizeMainLocale(setting);
  return mainLocale;
}

export function getMainLocale(): string {
  return mainLocale;
}

function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (full, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : full);
}

function lookupRaw(key: string): string | undefined {
  return catalogs.get(mainLocale)?.get(key) ??
    catalogs.get("en")?.get(key) ??
    catalogs.get("de")?.get(key);
}

export function mt(key: string, params?: TranslationParams): string {
  return interpolate(lookupRaw(key) ?? key, params);
}

export function mtp(baseKey: string, count: number, params?: TranslationParams): string {
  let rules = pluralRulesCache.get(mainLocale);
  if (!rules) {
    rules = new Intl.PluralRules(mainLocale);
    pluralRulesCache.set(mainLocale, rules);
  }
  const cat = rules.select(count);
  const template = lookupRaw(`${baseKey}_${cat}`) ?? lookupRaw(`${baseKey}_other`) ?? baseKey;
  return interpolate(template, { count, ...params });
}
