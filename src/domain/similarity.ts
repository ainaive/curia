/**
 * Duplicate detection for Chinese/English requirement titles.
 *
 * Chinese has no word boundaries, so text is compared as sets of character
 * bigrams (Latin words and numbers stay whole tokens) with the Sørensen–Dice
 * coefficient. A small synonym table folds the platform's common aliases
 * ("合并请求" / "MR" / "PR") together so they count as the same token.
 *
 * At Curia's scale (thousands of requirements) comparing in memory is cheap;
 * swap this for pgvector embeddings when it isn't.
 */

/** Alias → canonical token, applied after normalisation. Longest aliases first. */
const SYNONYMS: ReadonlyArray<[RegExp, string]> = [
  [/合并请求|拉取请求|pull ?request|merge ?request|\bpr\b/g, " mr "],
  [/代码仓库|代码仓|仓库/g, " repo "],
  [/流水线|pipeline|ci ?\/ ?cd/g, " pipeline "],
  [/制品库|制品/g, " artifact "],
  [/限流|速率限制/g, " ratelimit "],
];

/** Weight of the title vs. the description when both are present. */
const TITLE_WEIGHT = 0.7;
const DESCRIPTION_CHARS = 200;

/** Score at which the submit page suggests "+1 instead". */
export const SUGGEST_THRESHOLD = 0.3;
/** Score at which an Excel import row is flagged as a likely duplicate. */
export const IMPORT_DUPLICATE_THRESHOLD = 0.5;

export function normalize(text: string): string {
  let s = text.normalize("NFKC").toLowerCase();
  for (const [pattern, canonical] of SYNONYMS) s = s.replace(pattern, canonical);
  return s;
}

/** Character bigrams for Han runs, whole tokens for Latin/digit runs. */
export function tokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const [run] of normalize(text).matchAll(/\p{Script=Han}+|[\p{L}\p{N}]+/gu)) {
    if (/^\p{Script=Han}/u.test(run)) {
      if (run.length === 1) out.add(run);
      for (let i = 0; i < run.length - 1; i++) out.add(run.slice(i, i + 2));
    } else {
      out.add(run);
    }
  }
  return out;
}

export function dice(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return (2 * shared) / (a.size + b.size);
}

export interface Comparable {
  title: string;
  description?: string | null;
}

/**
 * Similarity in [0, 1]. The description can raise the score (when both sides
 * have one) but never lower it below the title-only score.
 */
export function similarity(a: Comparable, b: Comparable): number {
  const titleScore = dice(tokens(a.title), tokens(b.title));
  const da = a.description?.slice(0, DESCRIPTION_CHARS).trim();
  const db = b.description?.slice(0, DESCRIPTION_CHARS).trim();
  if (!da || !db) return titleScore;
  const descScore = dice(tokens(da), tokens(db));
  // A near-identical title is a duplicate however differently it is described.
  return Math.max(titleScore, TITLE_WEIGHT * titleScore + (1 - TITLE_WEIGHT) * descScore);
}

export interface Match<T> {
  item: T;
  score: number;
}

/** Candidates scoring at least `threshold`, best first. */
export function findSimilar<T extends Comparable>(
  query: Comparable,
  candidates: readonly T[],
  { threshold = SUGGEST_THRESHOLD, limit = 3 }: { threshold?: number; limit?: number } = {},
): Match<T>[] {
  // Tokenise the query once rather than per candidate.
  const qTitle = tokens(query.title);
  if (qTitle.size === 0) return [];
  const qDesc = query.description?.slice(0, DESCRIPTION_CHARS).trim();
  const qDescTokens = qDesc ? tokens(qDesc) : null;

  const matches: Match<T>[] = [];
  for (const item of candidates) {
    const titleScore = dice(qTitle, tokens(item.title));
    const cDesc = item.description?.slice(0, DESCRIPTION_CHARS).trim();
    const score =
      qDescTokens && cDesc
        ? Math.max(
            titleScore,
            TITLE_WEIGHT * titleScore + (1 - TITLE_WEIGHT) * dice(qDescTokens, tokens(cDesc)),
          )
        : titleScore;
    if (score >= threshold) matches.push({ item, score });
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, limit);
}
