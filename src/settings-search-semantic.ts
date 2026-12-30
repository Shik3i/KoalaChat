/**
 * F-55: Cached local embedding scorer adapter for settings search.
 * Lazily embeds only static UI metadata (label, section, description) — never user data —
 * and falls back silently to M1 fuzzy/synonym matching whenever no local embedder is active.
 */
import { cosine } from "./intent-chips";
import { registerSettingsSemanticScorer, type SemanticScorer, type SettingsSearchEntry } from "./settings-search";

export type SettingsEmbedder = (texts: readonly string[], isQuery?: boolean) => Promise<number[][]>;

type CacheEntry = {
  key: string;
  vectors: Map<string, number[]>;
};

let cache: CacheEntry | undefined;

export function clearSettingsSemanticCache(): void {
  cache = undefined;
}

function buildEntryText(entry: SettingsSearchEntry): string {
  return [entry.section, entry.label, entry.description].filter(Boolean).join(" — ");
}

function hashText(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function cacheKey(locale: string, entries: readonly SettingsSearchEntry[]): string {
  const sig = entries.map((e) => `${e.id}:${hashText(buildEntryText(e)).toString(36)}`).join("|");
  return `${locale}:${entries.length}:${sig}`;
}

export function createSettingsSemanticScorer(
  embed: SettingsEmbedder,
  getLocale: () => string,
  minSimilarity = 0.35,
  failureCooldownMs = 20_000,
): SemanticScorer {
  let inflight: Promise<Map<string, number[]>> | undefined;
  let inflightKey = "";
  let lastFailedAt = 0;

  return async (query: string, entries: readonly SettingsSearchEntry[]) => {
    const trimmed = query.trim();
    if (trimmed.length < 3 || !entries.length) return undefined;
    const key = cacheKey(getLocale(), entries);
    let vectors = cache?.key === key ? cache.vectors : undefined;

    if (!vectors) {
      if (Date.now() - lastFailedAt < failureCooldownMs) return undefined;
      if (!inflight || inflightKey !== key) {
        inflightKey = key;
        const texts = entries.map(buildEntryText);
        const promise = embed(texts, false)
          .then((result) => {
            const map = new Map<string, number[]>();
            if (result.length === entries.length) {
              for (let i = 0; i < entries.length; i++) {
                if (Array.isArray(result[i]) && result[i].length > 0) map.set(entries[i].id, result[i]);
              }
            }
            if (inflightKey === key) cache = { key, vectors: map };
            lastFailedAt = 0;
            return map;
          })
          .catch((err) => {
            lastFailedAt = Date.now();
            throw err;
          })
          .finally(() => {
            if (inflight === promise) {
              inflight = undefined;
              inflightKey = "";
            }
          });
        inflight = promise;
      }
      try { vectors = await inflight; } catch { return undefined; }
    }

    if (!vectors || !vectors.size) return undefined;
    let queryVec: number[] | undefined;
    try {
      const [vec] = await embed([trimmed], true);
      if (Array.isArray(vec) && vec.length > 0) queryVec = vec;
    } catch {
      return undefined;
    }
    if (!queryVec) return undefined;

    const scores = new Map<string, number>();
    for (const [id, vec] of vectors) {
      if (vec.length !== queryVec.length) continue;
      const sim = cosine(queryVec, vec);
      if (sim >= minSimilarity) scores.set(id, sim);
    }
    return scores.size ? scores : undefined;
  };
}

export function wireSettingsSemanticSearch(embed: SettingsEmbedder | undefined, getLocale: () => string): void {
  clearSettingsSemanticCache();
  registerSettingsSemanticScorer(embed ? createSettingsSemanticScorer(embed, getLocale) : undefined);
}
