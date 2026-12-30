/**
 * Local semantic natural-language search for emojis.
 *
 * Uses the user's configured local embedding model (typically the embedded
 * `Qwen3-Embedding-0.6B-Q8_0.gguf`) to rank static emoji catalog descriptions
 * by cosine similarity, merged smoothly with instant lexical + fuzzy results.
 * Never sends any query or data over the network.
 */
import { allEmojiEntries, emojiSemanticText, searchEmojis, type EmojiEntry } from "./emojis";
import { cosine } from "./intent-chips";

export type EmojiEmbedder = (texts: readonly string[], isQuery?: boolean) => Promise<number[][]>;

let activeEmbedder: EmojiEmbedder | undefined;
let cachedVectors: Map<string, number[]> | undefined;
let inflight: Promise<Map<string, number[]>> | undefined;
let lastFailedAt = 0;
const failureCooldownMs = 20_000;

export function clearEmojiSemanticCache(): void {
  cachedVectors = undefined;
  inflight = undefined;
  lastFailedAt = 0;
}

export function wireEmojiSemanticSearch(embed: EmojiEmbedder | undefined): void {
  if (activeEmbedder !== embed) {
    activeEmbedder = embed;
    clearEmojiSemanticCache();
  }
}

export function isEmojiSemanticSearchReady(): boolean {
  return Boolean(activeEmbedder);
}

async function ensureVectors(embed: EmojiEmbedder): Promise<Map<string, number[]> | undefined> {
  if (cachedVectors?.size) return cachedVectors;
  if (Date.now() - lastFailedAt < failureCooldownMs) return undefined;
  if (!inflight) {
    const entries = allEmojiEntries();
    const texts = entries.map(emojiSemanticText);
    const currentEmbed = embed;
    const promise = currentEmbed(texts, false)
      .then((vecs) => {
        const map = new Map<string, number[]>();
        if (vecs.length === entries.length) {
          for (let i = 0; i < entries.length; i++) {
            if (Array.isArray(vecs[i]) && vecs[i].length > 0) map.set(entries[i].char, vecs[i]);
          }
        }
        if (activeEmbedder === currentEmbed && map.size > 0) cachedVectors = map;
        lastFailedAt = 0;
        return map;
      })
      .catch((err) => {
        lastFailedAt = Date.now();
        throw err;
      })
      .finally(() => {
        if (inflight === promise) inflight = undefined;
      });
    inflight = promise;
  }
  try { return await inflight; }
  catch { return undefined; }
}

/**
 * Merges instant lexical/fuzzy matches with semantic cosine matches from the local embedder.
 * Returns `undefined` when no embedder is active or embedding fails, letting the UI keep
 * its instant lexical results untouched.
 */
export async function searchEmojisSemantic(query: string, limit = 36, minSimilarity = 0.28): Promise<EmojiEntry[] | undefined> {
  const embed = activeEmbedder;
  const trimmed = query.trim();
  if (!embed || trimmed.length < 2) return undefined;

  const vectors = await ensureVectors(embed);
  if (!vectors?.size || activeEmbedder !== embed) return undefined;

  let queryVec: number[] | undefined;
  try {
    const [vec] = await embed([trimmed], true);
    if (Array.isArray(vec) && vec.length > 0) queryVec = vec;
  } catch {
    lastFailedAt = Date.now();
    return undefined;
  }
  if (!queryVec || activeEmbedder !== embed) return undefined;

  const lexical = searchEmojis(trimmed);
  const lexicalRank = new Map<string, number>();
  lexical.forEach((entry, idx) => lexicalRank.set(entry.char, idx));

  const semanticScored: Array<{ entry: EmojiEntry; score: number }> = [];
  for (const entry of allEmojiEntries()) {
    const vec = vectors.get(entry.char);
    if (!vec || vec.length !== queryVec.length) continue;
    const sim = cosine(queryVec, vec);
    const lexIdx = lexicalRank.get(entry.char);
    if (lexIdx !== undefined) {
      // Strong boost keeps exact/typo matches pinned near the top while sorting ties semantically.
      semanticScored.push({ entry, score: 1 + sim - lexIdx * 0.015 });
    } else if (sim >= minSimilarity) {
      semanticScored.push({ entry, score: sim });
    }
  }
  if (!semanticScored.length) return undefined;
  semanticScored.sort((a, b) => b.score - a.score);
  return semanticScored.slice(0, limit).map((item) => item.entry);
}
