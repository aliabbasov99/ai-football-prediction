/**
 * Text normalisation and fuzzy matching.
 *
 * Ported from backend/services.py + backend/scripts/update_prediction_links.py.
 * The Python versions each had their own copy with subtly different rules
 * (`normalize_text` stripped accents via NFKD in one and via ascii-encode in
 * another; `fuzzy_match` had a `is_team` flag only one caller set). One
 * implementation here removes that class of bug.
 */

const TEAM_SUFFIXES = [
  "fc", "sc", "cf", "afc", "fk", "sk", "ac", "as", "ss", "ssc",
  "us", "ud", "cd", "sv", "vfl", "tsv", "bsc", "rc", "rcd", "united",
  "city", "real", "club", "deportivo",
];

const STOP_WORDS = new Set([
  "fc", "sc", "cf", "afc", "fk", "sk", "ac", "as", "ss", "ssc",
  "the", "de", "of", "a", "1", "2", "3",
]);

/** Lowercase, strip diacritics, drop everything but a-z0-9. */
export function normalizeText(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** Loose key used to group the same club across spellings. */
export function teamKey(input: string | null | undefined): string {
  let key = normalizeText(input);
  for (const suffix of TEAM_SUFFIXES) {
    if (key.endsWith(suffix) && key.length > suffix.length + 2) {
      key = key.slice(0, -suffix.length);
      break;
    }
  }
  return key;
}

export function tokens(input: string | null | undefined): Set<string> {
  if (!input) return new Set();
  const cleaned = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return new Set(
    cleaned
      .split(/\s+/)
      .filter((t) => t.length > 1 && !STOP_WORDS.has(t)),
  );
}

/** Ratio from a longest-common-subsequence style comparison (0..1). */
function sequenceRatio(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  if (a.length > b.length) [a, b] = [b, a];

  // Trim the common prefix/suffix first; league names share a lot of it.
  let start = 0;
  while (start < a.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  a = a.slice(start, endA);
  b = b.slice(start, endB);
  if (!a.length) return 0;
  if (!b.length) return 1;

  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i += 1) {
    const next = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = a[i - 1] === b[j - 1]
        ? prev[j - 1] + 1
        : Math.max(prev[j], next[j - 1]);
    }
    prev = next;
  }
  return prev[b.length] / Math.max(a.length, b.length);
}

/** How likely two league names denote the same competition (0..1). */
export function matchRatio(a: string, b: string): number {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.95;

  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size && ta.size === tb.size) {
    let same = true;
    for (const t of ta) {
      if (!tb.has(t)) {
        same = false;
        break;
      }
    }
    if (same) return 0.92;
  }

  let overlap = 0;
  if (ta.size && tb.size) {
    let shared = 0;
    for (const t of ta) if (tb.has(t)) shared += 1;
    overlap = shared / (ta.size + tb.size - shared);
  }
  return Math.max(overlap, sequenceRatio(na, nb) * 0.85);
}

/** Team matcher. Mirrors the Python `fuzzy_match(..., is_team=True)`. */
export function teamMatch(a: string, b: string, threshold = 0.7): boolean {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return false;
  if (na.includes(nb) || nb.includes(na)) return true;

  const ka = teamKey(a);
  const kb = teamKey(b);
  if (ka && kb) {
    if (ka === kb) return true;
    if (ka.includes(kb) || kb.includes(ka)) return true;
    if (sequenceRatio(ka, kb) >= threshold) return true;
  }
  return false;
}

/** URL slug. MUST stay byte-identical to slugify() in fetch_logos.py. */
export function slugify(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
