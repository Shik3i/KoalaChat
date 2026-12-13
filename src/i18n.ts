import deCatalog from "../locales/de.json" with { type: "json" };
import enCatalog from "../locales/en.json" with { type: "json" };

export type LocaleMeta = {
  code: string;
  name: string;
  englishName: string;
  dir: "ltr" | "rtl";
};

type LeafKeys<T, Prefix extends string = ""> = {
  [K in keyof T & string]: K extends "_meta"
    ? never
    : T[K] extends string
      ? `${Prefix}${K}`
      : T[K] extends Record<string, unknown>
        ? LeafKeys<T[K], `${Prefix}${K}.`>
        : never;
}[keyof T & string];

export type TranslationKey = LeafKeys<typeof deCatalog>;
export type TranslationParams = Record<string, string | number>;

type CatalogEntry = {
  meta: LocaleMeta;
  flat: Map<string, string>;
};

const fallbackLocale = "de";
const secondaryFallbackLocale = "en";
const preLoginStorageKey = "koala.uiLocale";

const catalogs = new Map<string, CatalogEntry>();

function flattenObject(node: Record<string, unknown>, prefix: string, target: Map<string, string>) {
  for (const [key, value] of Object.entries(node)) {
    if (prefix === "" && key === "_meta") continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      target.set(path, value);
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      flattenObject(value as Record<string, unknown>, path, target);
    }
  }
}

function registerCatalog(raw: unknown, fileHint?: string) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const obj = raw as Record<string, unknown>;
  const metaObj = obj._meta as Partial<LocaleMeta> | undefined;
  const derivedCode = fileHint?.replace(/^.*\/([^/]+)\.json$/u, "$1");
  const code = (typeof metaObj?.code === "string" ? metaObj.code : derivedCode ?? "").trim().toLowerCase();
  if (!code || !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/u.test(code)) return;
  const meta: LocaleMeta = {
    code,
    name: typeof metaObj?.name === "string" && metaObj.name.trim() ? metaObj.name.trim() : code,
    englishName: typeof metaObj?.englishName === "string" && metaObj.englishName.trim() ? metaObj.englishName.trim() : code,
    dir: metaObj?.dir === "rtl" ? "rtl" : "ltr",
  };
  const flat = new Map<string, string>();
  flattenObject(obj, "", flat);
  catalogs.set(code, { meta, flat });
}

// Register statically imported core catalogs (also guarantees Node/unit-test compatibility).
registerCatalog(deCatalog, "de.json");
registerCatalog(enCatalog, "en.json");

// Auto-discover any additional contributor locale JSON files in Vite builds.
if (import.meta.env) {
  const discovered = import.meta.glob("../locales/*.json", { eager: true, import: "default" });
  for (const [path, catalog] of Object.entries(discovered)) registerCatalog(catalog, path);
}

let currentLocale = fallbackLocale;
const listeners = new Set<(locale: string) => void>();

let cachedClockFmt: Intl.DateTimeFormat | undefined;
let cachedShortDayFmt: Intl.DateTimeFormat | undefined;
let cachedLongDayFmt: Intl.DateTimeFormat | undefined;
let cachedDateTimeFmt: Intl.DateTimeFormat | undefined;
let cachedPluralRules: Intl.PluralRules | undefined;
let cachedCollator: Intl.Collator | undefined;

export type TimeFormat = "system" | "24h" | "12h";
export type DateFormat = "system" | "dmy" | "mdy" | "iso";
let timeFormat: TimeFormat = "system";
let dateFormat: DateFormat = "system";

/** The owner's clock and date notation; returns true when it changed and views need a new render. */
export function setDateTimeFormats(time: TimeFormat, date: DateFormat): boolean {
  if (time === timeFormat && date === dateFormat) return false;
  timeFormat = time;
  dateFormat = date;
  resetFormatters();
  return true;
}

const clockOptions = (): Intl.DateTimeFormatOptions => ({
  hour: "2-digit", minute: "2-digit",
  ...(timeFormat === "system" ? {} : { hourCycle: timeFormat === "24h" ? "h23" : "h12" }),
});

function numericDate(value: number | Date, year: boolean): string {
  const date = new Date(value);
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  if (dateFormat === "iso") return (year ? `${date.getFullYear()}-` : "") + `${month}-${day}`;
  if (dateFormat === "mdy") return `${month}/${day}` + (year ? `/${date.getFullYear()}` : "");
  return `${day}.${month}.` + (year ? String(date.getFullYear()) : "");
}

function resetFormatters() {
  cachedClockFmt = undefined;
  cachedShortDayFmt = undefined;
  cachedLongDayFmt = undefined;
  cachedDateTimeFmt = undefined;
  cachedPluralRules = undefined;
  cachedCollator = undefined;
}

export function availableLocales(): LocaleMeta[] {
  return Array.from(catalogs.values(), (entry) => entry.meta)
    .sort((a, b) => {
      if (a.code === "de") return -1;
      if (b.code === "de") return 1;
      if (a.code === "en") return -1;
      if (b.code === "en") return 1;
      return a.code.localeCompare(b.code);
    });
}

export function isSupportedLanguageSetting(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const norm = value.trim().toLowerCase();
  return norm === "system" || catalogs.has(norm);
}

export function normalizeLocaleTag(tag?: string): string | undefined {
  if (!tag) return undefined;
  const clean = tag.trim().toLowerCase().replace(/_/g, "-");
  if (!clean) return undefined;
  if (catalogs.has(clean)) return clean;
  const base = clean.split("-")[0];
  if (base && catalogs.has(base)) return base;
  return undefined;
}

export function systemPreferredLocale(): string {
  if (typeof navigator !== "undefined") {
    const list = Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages
      : [navigator.language];
    for (const candidate of list) {
      const matched = normalizeLocaleTag(candidate);
      if (matched) return matched;
    }
  }
  return fallbackLocale;
}

export function resolveLocale(setting?: string): string {
  if (!setting || setting === "system") return systemPreferredLocale();
  return normalizeLocaleTag(setting) ?? fallbackLocale;
}

export function getLocale(): string {
  return currentLocale;
}

export function getLocaleDir(): "ltr" | "rtl" {
  return catalogs.get(currentLocale)?.meta.dir ?? "ltr";
}

export function getLocaleMeta(code = currentLocale): LocaleMeta {
  return catalogs.get(code)?.meta ?? catalogs.get(fallbackLocale)!.meta;
}

export function detectPreLoginLanguageSetting(): string {
  try {
    const stored = typeof localStorage !== "undefined" ? localStorage.getItem(preLoginStorageKey) : null;
    if (stored && isSupportedLanguageSetting(stored)) return stored.trim().toLowerCase();
  } catch {
    // Ignore storage access errors.
  }
  return fallbackLocale;
}

export function savePreLoginLanguageSetting(setting: string) {
  try {
    if (typeof localStorage !== "undefined" && isSupportedLanguageSetting(setting)) {
      localStorage.setItem(preLoginStorageKey, setting.trim().toLowerCase());
    }
  } catch {
    // Ignore storage access errors.
  }
}

export function setLocale(setting?: string): string {
  const next = resolveLocale(setting);
  const changed = next !== currentLocale;
  currentLocale = next;
  if (changed) resetFormatters();
  if (typeof document !== "undefined") {
    const dir = getLocaleDir();
    if (document.documentElement.lang !== next) document.documentElement.lang = next;
    if (document.documentElement.dir !== dir) document.documentElement.dir = dir;
  }
  if (changed) {
    for (const fn of listeners) fn(next);
  }
  return next;
}

export function onLocaleChange(listener: (locale: string) => void, signal?: AbortSignal): () => void {
  if (signal?.aborted) return () => {};
  listeners.add(listener);
  const unsubscribe = () => listeners.delete(listener);
  signal?.addEventListener("abort", unsubscribe, { once: true });
  return unsubscribe;
}

function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (full, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : full);
}

/** True for a message that is a fixed catalog string, so it cannot contain names or content. */
export function isCatalogText(message: string): boolean {
  for (const value of catalogs.get(currentLocale)?.flat.values() ?? []) if (value === message) return true;
  return false;
}

function lookupRaw(key: string): string | undefined {
  return catalogs.get(currentLocale)?.flat.get(key) ??
    catalogs.get(secondaryFallbackLocale)?.flat.get(key) ??
    catalogs.get(fallbackLocale)?.flat.get(key);
}

/** Key hints are written for Windows; on a Mac the same shortcuts use the Command key. */
const onMac = typeof navigator !== "undefined" && Boolean(navigator.platform?.startsWith("Mac"));
function platformKeys(template: string) {
  return onMac ? template.replace(/(?:Strg|Ctrl)\+/gu, "⌘+") : template;
}

export function t(key: TranslationKey, params?: TranslationParams): string {
  const template = platformKeys(lookupRaw(key) ?? key);
  return interpolate(template, params);
}

export function tDynamic(key: string, params?: TranslationParams): string {
  const template = platformKeys(lookupRaw(key) ?? key);
  return interpolate(template, params);
}

export function tp(baseKey: string, count: number, params?: TranslationParams): string {
  cachedPluralRules ??= new Intl.PluralRules(currentLocale);
  const category = cachedPluralRules.select(count);
  const template = lookupRaw(`${baseKey}_${category}`) ?? lookupRaw(`${baseKey}_other`) ?? baseKey;
  return interpolate(template, { count, ...params });
}

export function translateDom(root: ParentNode = document) {
  for (const el of root.querySelectorAll<HTMLElement>("[data-i18n]")) {
    const key = el.dataset.i18n;
    if (key) el.textContent = tDynamic(key);
  }
  for (const el of root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-i18n-placeholder]")) {
    const key = el.dataset.i18nPlaceholder;
    if (key) el.placeholder = tDynamic(key);
  }
  for (const el of root.querySelectorAll<HTMLElement>("[data-i18n-aria-label]")) {
    const key = el.dataset.i18nAriaLabel;
    if (key) el.setAttribute("aria-label", tDynamic(key));
  }
  for (const el of root.querySelectorAll<HTMLElement>("[data-i18n-title]")) {
    const key = el.dataset.i18nTitle;
    if (key) el.title = tDynamic(key);
  }
}

export function formatClock(value: number | Date): string {
  cachedClockFmt ??= new Intl.DateTimeFormat(currentLocale, clockOptions());
  return cachedClockFmt.format(value);
}

export function formatShortDay(value: number | Date): string {
  if (dateFormat !== "system") return numericDate(value, false);
  cachedShortDayFmt ??= new Intl.DateTimeFormat(currentLocale, { day: "2-digit", month: "2-digit" });
  return cachedShortDayFmt.format(value);
}

export function formatLongDay(value: number | Date): string {
  if (dateFormat !== "system") {
    return `${new Intl.DateTimeFormat(currentLocale, { weekday: "short" }).format(value)} ${numericDate(value, true)}`;
  }
  cachedLongDayFmt ??= new Intl.DateTimeFormat(currentLocale, {
    weekday: "short", day: "numeric", month: "long", year: "numeric",
  });
  return cachedLongDayFmt.format(value);
}

export function formatDateTime(value: number | Date, opts?: Intl.DateTimeFormatOptions): string {
  if (opts) return new Intl.DateTimeFormat(currentLocale, opts).format(value);
  if (dateFormat !== "system") return `${numericDate(value, true)} ${formatClock(value)}`;
  cachedDateTimeFmt ??= new Intl.DateTimeFormat(currentLocale, timeFormat === "system"
    ? { dateStyle: "short", timeStyle: "short" } : { year: "2-digit", month: "2-digit", day: "2-digit", ...clockOptions() });
  return cachedDateTimeFmt.format(value);
}

export function foldCase(value: string): string {
  return value.toLocaleLowerCase(currentLocale);
}

export function compareText(a: string, b: string): number {
  cachedCollator ??= new Intl.Collator(currentLocale);
  return cachedCollator.compare(a, b);
}
