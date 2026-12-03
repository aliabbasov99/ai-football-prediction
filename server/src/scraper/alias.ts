import { collections } from "../db";
import { normalizeText, matchRatio } from "./normalize";

/**
 * Built-in Azerbaijani -> English common football team transliterations.
 */
export const AZ_TO_EN_TEAMS: Record<string, string> = {
  "mancester siti": "Manchester City",
  "mancester yunayted": "Manchester United",
  "kristal pelas": "Crystal Palace",
  liverpul: "Liverpool",
  celsi: "Chelsea",
  tottenhem: "Tottenham Hotspur",
  arsenal: "Arsenal",
  "aston villa": "Aston Villa",
  nyukasl: "Newcastle United",
  "nyukasl yunayted": "Newcastle United",
  "nottinqem forest": "Nottingham Forest",
  "vest hem": "West Ham United",
  "vest hem yunayted": "West Ham United",
  fulhem: "Fulham",
  brayton: "Brighton & Hove Albion",
  brentford: "Brentford",
  vulverhempton: "Wolverhampton Wanderers",
  bornmut: "AFC Bournemouth",
  everton: "Everton",
  sanderlend: "Sunderland",
  lester: "Leicester City",
  "lester siti": "Leicester City",
  bavariya: "Bayern Munich",
  "borussiya dortmund": "Borussia Dortmund",
  "borussiya m": "Borussia Monchengladbach",
  bayer: "Bayer Leverkusen",
  "bayer leverkuzen": "Bayer Leverkusen",
  laypciq: "RB Leipzig",
  ayntraxt: "Eintracht Frankfurt",
  yuventus: "Juventus",
  milan: "AC Milan",
  inter: "Inter Milan",
  napoli: "Napoli",
  roma: "AS Roma",
  latsio: "Lazio",
  atalanta: "Atalanta",
  fiorentina: "Fiorentina",
  barselona: "Barcelona",
  "real madrid": "Real Madrid",
  "atletiko madrid": "Atletico Madrid",
  sevilya: "Sevilla",
  valensiya: "Valencia",
  "real sosyedad": "Real Sociedad",
  "atletik bilbao": "Athletic Club",
  vilyarreal: "Villarreal",
  psj: "Paris Saint-Germain",
  marsel: "Marseille",
  monako: "Monaco",
  lion: "Lyon",
  lill: "Lille",
  ayaks: "Ajax",
  feyenoord: "Feyenoord",
  psv: "PSV Eindhoven",
  benfika: "Benfica",
  sportinq: "Sporting CP",
  portu: "FC Porto",
  qalatasaray: "Galatasaray",
  fenerbaxca: "Fenerbahce",
  besiktas: "Besiktas",
  trabzonspor: "Trabzonspor",
  qarabag: "Qarabag FK",
  neftci: "Neftchi Baku",
  sabah: "Sabah FK",
};

/** Suffixes that differ between sites (e.g. Arsenal vs Arsenal FC) */
const COMMON_SUFFIXES = [
  "fc",
  "sc",
  "cf",
  "fk",
  "afc",
  "sk",
  "ac",
  "as",
  "ss",
  "ssc",
  "us",
  "ud",
  "cd",
  "sv",
  "vfl",
  "tsv",
  "bsc",
  "rc",
  "rcd",
  "united",
  "city",
  "town",
  "wanderers",
  "rovers",
  "hotspur",
  "albion",
];

const COMMON_PREFIXES = [
  "fc",
  "cf",
  "fk",
  "ac",
  "as",
  "ss",
  "real",
  "club",
  "deportivo",
  "atletico",
  "athletic",
  "sporting",
];

/** In-memory alias dictionary: aliasKey -> canonicalName */
const aliasMap = new Map<string, string>();
let lastAliasLoaded = 0;

/** Load and refresh alias map from MongoDB `teams` collection */
export async function ensureAliasMap(force = false): Promise<Map<string, string>> {
  const now = Date.now();
  if (!force && aliasMap.size > 0 && now - lastAliasLoaded < 600_000) {
    return aliasMap;
  }

  try {
    const teams = await collections.teams
      .find({}, { projection: { name: 1, aliases: 1 } })
      .toArray();

    aliasMap.clear();

    // 1. Built-in translations
    for (const [az, en] of Object.entries(AZ_TO_EN_TEAMS)) {
      aliasMap.set(normalizeText(az), en);
    }

    // 2. Teams from DB
    for (const team of teams) {
      const canonical = String(team.name || "").trim();
      if (!canonical) continue;

      const norm = normalizeText(canonical);
      aliasMap.set(norm, canonical);
      aliasMap.set(stripTeamFixes(norm), canonical);

      for (const alias of team.aliases ?? []) {
        if (alias) {
          const aNorm = normalizeText(String(alias));
          aliasMap.set(aNorm, canonical);
          aliasMap.set(stripTeamFixes(aNorm), canonical);
        }
      }
    }

    lastAliasLoaded = now;
  } catch (error) {
    console.error("[alias] Failed to load team aliases from DB:", error);
  }

  return aliasMap;
}

/**
 * Teaches the in-memory alias map about clubs it does not know yet.
 *
 * `ensureAliasMap` caches for ten minutes, and `registerTeamAliases` only warms
 * the map for the spellings it actually had to store. A crawler that creates a
 * brand new club therefore leaves the map blind to it, so the next source in
 * the same run resolves that club's name to nothing, finds no fixture, and
 * inserts a duplicate. Called with the names a run just created so the sources
 * that follow reconcile against them.
 */
export function warmAliasMap(names: Iterable<string>): void {
  for (const raw of names) {
    const name = String(raw ?? "").trim();
    if (!name) continue;
    const norm = normalizeText(name);
    if (!norm) continue;
    // Only fill gaps: an existing entry is the result of a real match and must
    // not be overwritten by a fresh spelling.
    if (!aliasMap.has(norm)) aliasMap.set(norm, name);
    const strip = stripTeamFixes(norm);
    if (strip.length >= 3 && !aliasMap.has(strip)) aliasMap.set(strip, name);
  }
}

/** Strips common football prefixes and suffixes for resilient matching */
export function stripTeamFixes(normName: string): string {
  let s = normName.trim();
  for (const p of COMMON_PREFIXES) {
    if (s.startsWith(p) && s.length > p.length + 2) {
      s = s.slice(p.length).trim();
      break;
    }
  }
  for (const suf of COMMON_SUFFIXES) {
    if (s.endsWith(suf) && s.length > suf.length + 2) {
      s = s.slice(0, -suf.length).trim();
      break;
    }
  }
  return s;
}

/** Threshold for the fuzzy fallback in `resolveTeamName`. Deliberately high. */
const FUZZY_MIN = 0.9;

/**
 * Rejects the fuzzy fallback's worst failure mode.
 *
 * `matchRatio` is a similarity score, not an identity test: it returns 0.95
 * whenever one name contains the other. So "burytownfc" scored 0.95 against
 * "shrewsburytownfc" - which contains it - and Bury Town got renamed
 * Shrewsbury Town. Once stored as an alias the error became permanent, and
 * every later run reproduced it.
 *
 * Containment is only credible when the shorter name covers most of the longer
 * one, the same guard `includesEither` applies.
 */
function credibleMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (!a || !b) return false;

  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (longer.includes(shorter) && shorter.length / longer.length < 0.8) return false;

  return true;
}

/**
 * Whether a crawled spelling is close enough to the canonical name to be worth
 * storing as its alias.
 *
 * `resolveTeamName` is allowed to *guess*, and a guess that gets written down
 * becomes permanent: the next run reads it back as a direct map hit and
 * reproduces it. That is how "Bury Town FC" became a permanent alias of
 * "Shrewsbury Town FC". So a name is only recorded when the two genuinely look
 * like the same club - a transliteration or a suffix apart - and anything more
 * speculative is left as its own name, where it is at least visible.
 */
export function isPlausibleAlias(canonical: string, alias: string): boolean {
  const a = normalizeText(alias);
  const b = normalizeText(canonical);
  if (!a || !b) return false;
  if (a === b) return false;
  if (!credibleMatch(a, b)) return false;
  return matchRatio(a, b) >= 0.85;
}

/** Resolves an input team name to its canonical team name in DB */export function resolveTeamName(rawName: string): string {
  if (!rawName) return "";
  const norm = normalizeText(rawName);
  if (!norm) return rawName;

  // Direct map hit
  if (aliasMap.has(norm)) return aliasMap.get(norm)!;

  // Stripped fixes hit
  const stripped = stripTeamFixes(norm);
  if (aliasMap.has(stripped)) return aliasMap.get(stripped)!;

  // Normalized without common prefixes/suffixes like "fc"
  const clean = normalizeText(rawName.replace(/\b(FC|SC|CF|FK|AFC|AC|AS)\b/gi, ""));
  if (clean && aliasMap.has(clean)) return aliasMap.get(clean)!;

  let bestCanonical = "";
  let bestScore = FUZZY_MIN;

  for (const [key, canonical] of aliasMap.entries()) {
    if (key.length < 4) continue;
    if (!credibleMatch(norm, key)) continue;
    const ratio = matchRatio(norm, key);
    if (ratio > bestScore) {
      bestScore = ratio;
      bestCanonical = canonical;
    }
  }

  if (bestCanonical) return bestCanonical;

  return rawName.trim();
}

/**
 * Registers many (canonicalName, alias) pairs with two round-trips total
 * instead of two per pair.
 *
 * The previous per-pair `registerTeamAlias` issued a `findOne` + `updateOne`
 * for every single match, which meant ~4 Atlas round-trips per matched
 * fixture (~300ms each against a distant cluster).
 *
 * Returns the number of aliases that were actually added.
 */
export async function registerTeamAliases(
  pairs: Array<{ canonical: string; alias: string }>,
): Promise<number> {
  // Drop pairs that are no-ops, then de-duplicate on normalized names.
  const wanted = new Map<string, { canonical: string; alias: string }>();
  for (const { canonical, alias } of pairs) {
    const normAlias = normalizeText(alias);
    const normCanonical = normalizeText(canonical);
    if (!normAlias || !normCanonical || normAlias === normCanonical) continue;
    wanted.set(`${normCanonical}${normAlias}`, { canonical, alias });
  }
  if (!wanted.size) return 0;

  const unique = [...wanted.values()];
  const canonicals = [...new Set(unique.map((p) => p.canonical))];

  try {
    // One exact-name lookup. `canonical` always comes straight out of a
    // fixture document, so the stored name matches byte for byte.
    let teams = await collections.teams
      .find({ name: { $in: canonicals } })
      .toArray();

    // Anything missed is retried case-insensitively in a single extra query.
    const foundNames = new Set(teams.map((t) => String(t.name)));
    const missing = canonicals.filter((n) => !foundNames.has(n));
    if (missing.length) {
      const alt = await collections.teams
        .find({ name: { $in: missing.map((n) => new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i")) } })
        .toArray();
      teams = teams.concat(alt);
    }

    const byName = new Map<string, { _id: unknown; aliases: string[] }>();
    for (const t of teams) {
      byName.set(String(t.name).toLowerCase(), t as unknown as { _id: unknown; aliases: string[] });
    }

    const ops: Array<{ updateOne: { filter: { _id: unknown }; update: { $addToSet: { aliases: string } } } }> = [];
    const added: Array<{ alias: string; canonical: string }> = [];

    for (const { canonical, alias } of unique) {
      const team = byName.get(canonical.toLowerCase());
      if (!team) continue;

      const current = new Set((team.aliases ?? []).map((a) => normalizeText(String(a))));
      const normAlias = normalizeText(alias);
      if (current.has(normAlias)) continue;

      // `$addToSet` is idempotent, so duplicates in `ops` are harmless.
      ops.push({
        updateOne: {
          filter: { _id: team._id },
          update: { $addToSet: { aliases: alias.trim() } },
        },
      });
      added.push({ alias, canonical });
    }

    if (ops.length) {
      await collections.teams.bulkWrite(ops, { ordered: false });
    }

    // Keep the in-memory map warm so the next crawler run resolves these.
    for (const { alias, canonical } of added) {
      const norm = normalizeText(alias);
      aliasMap.set(norm, canonical);
      aliasMap.set(stripTeamFixes(norm), canonical);
    }

    return added.length;
  } catch (error) {
    console.error(`[alias] Failed to register ${unique.length} aliases:`, error);
    return 0;
  }
}

/**
 * Every form under which a name can be considered "the same team", mirroring
 * the equality rules the crawlers used to apply pairwise via `matchTeamNames`:
 * exact case-insensitive, normalized, and prefix/suffix-stripped equality.
 *
 * The fuzzy `resolveTeamName` fallback is deliberately excluded here: it walks
 * the entire alias map, which is unusable inside a per-fixture loop. Alias
 * equivalence is instead covered by the loader, which indexes both the
 * normalized and the stripped form of every known alias.
 */
export function nameKeys(raw: string): string[] {
  if (!raw) return [];
  const keys: string[] = [];
  const push = (k: string) => {
    if (k && !keys.includes(k)) keys.push(k);
  };

  push(raw.toLowerCase());
  const norm = normalizeText(raw);
  if (!norm) return keys;
  push(norm);
  // A stripped match was only accepted when it was at least 3 chars.
  const strip = stripTeamFixes(norm);
  if (strip.length >= 3) push(strip);
  return keys;
}

export interface TeamMatchIndex<T> {
  /** item lookup by any equivalent form of the home name */
  home: Map<string, T[]>;
  /** item lookup by any equivalent form of the away name */
  away: Map<string, T[]>;
  /** stripped forms, kept for the substring fallback */
  substrings: Array<{ h: string; a: string; item: T }>;
}

/**
 * Pre-indexes scraped items so matching a DB fixture against them is O(1)
 * instead of O(items).
 *
 * The crawlers used to do a linear `scrapedItems.find(...)` for every
 * fixture. With ~6000 fixtures and ~450 scraped items that is 2.6M pairs,
 * and the old pairwise comparison could trigger `resolveTeamName`, whose
 * fuzzy fallback walks the entire alias map - the real reason those steps
 * appeared to hang.
 */
export function buildTeamMatchIndex<T>(
  items: T[],
  homeOf: (item: T) => string,
  awayOf: (item: T) => string,
): TeamMatchIndex<T> {
  const home = new Map<string, T[]>();
  const away = new Map<string, T[]>();
  const substrings: Array<{ h: string; a: string; item: T }> = [];

  const add = (map: Map<string, T[]>, key: string, item: T) => {
    const bucket = map.get(key);
    if (bucket) bucket.push(item);
    else map.set(key, [item]);
  };

  for (const item of items) {
    for (const k of nameKeys(homeOf(item))) add(home, k, item);
    for (const k of nameKeys(awayOf(item))) add(away, k, item);
    substrings.push({
      h: stripTeamFixes(normalizeText(homeOf(item))),
      a: stripTeamFixes(normalizeText(awayOf(item))),
      item,
    });
  }

  return { home, away, substrings };
}

/**
 * Adds one item to an index built by `buildTeamMatchIndex`.
 *
 * The fixture sync needs this: a source that creates a fixture part-way
 * through a run must be able to match the rows that follow it, otherwise the
 * same fixture gets inserted twice under two spellings of the same club.
 */
export function addToTeamMatchIndex<T>(
  index: TeamMatchIndex<T>,
  item: T,
  homeOf: (item: T) => string,
  awayOf: (item: T) => string,
): void {
  const add = (map: Map<string, T[]>, key: string) => {
    const bucket = map.get(key);
    if (bucket) bucket.push(item);
    else map.set(key, [item]);
  };

  for (const k of nameKeys(homeOf(item))) add(index.home, k);
  for (const k of nameKeys(awayOf(item))) add(index.away, k);
  index.substrings.push({
    h: stripTeamFixes(normalizeText(homeOf(item))),
    a: stripTeamFixes(normalizeText(awayOf(item))),
    item,
  });
}

/**
 * Whether two team names are close enough to be the same club.
 *
 * The original rule was a bare `includes`, which is far too loose for club
 * names: a Chilean side literally called "Wanderers" matched
 * "Wycombe Wanderers FC", and "Albion FC" matched both "Burton Albion FC" and
 * "West Bromwich Albion FC". Every one of those produced a wrong prediction
 * on a real fixture.
 *
 * Two guards now apply: the shorter name must cover most of the longer one,
 * and the first word must be identical (so "Athletic Club Bilbao" still pairs
 * with "Athletic Bilbao", but "Wanderers" no longer pairs with
 * "Wycombe Wanderers").
 */
const includesEither = (a: string, b: string): boolean => {
  if (a.length < 4 || b.length < 4) return false;

  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (!longer.includes(shorter)) return false;
  if (shorter.length / longer.length < 0.6) return false;

  return shorter.split(" ")[0] === longer.split(" ")[0];
};

/**
 * Finds the scraped item matching a DB fixture, using a prebuilt index.
 *
 * Equivalent names are preferred over substring matches; the original linear
 * scan could return a substring match that appeared earlier in the array.
 */
export function findTeamMatch<T>(
  index: TeamMatchIndex<T>,
  dbHome: string,
  dbAway: string,
): T | undefined {
  if (!dbHome || !dbAway) return undefined;

  const homeKeys = new Set(nameKeys(dbHome));
  const awayKeys = nameKeys(dbAway);

  // Exact pass: a candidate must match on BOTH sides, the same requirement the
  // old per-side comparison enforced.
  if (homeKeys.size && awayKeys.length) {
    const seen = new Set<T>();
    for (const k of homeKeys) {
      const bucket = index.home.get(k);
      if (!bucket) continue;
      for (const item of bucket) {
        if (seen.has(item)) continue;
        seen.add(item);
        if (awayKeys.some((ak) => index.away.get(ak)?.includes(item))) return item;
      }
    }
  }

  // Substring fallback for names that only differ by a prefix/suffix.
  const dbHS = stripTeamFixes(normalizeText(dbHome));
  const dbAS = stripTeamFixes(normalizeText(dbAway));
  for (const { h, a, item } of index.substrings) {
    if (includesEither(dbHS, h) && includesEither(dbAS, a)) return item;
  }

  return undefined;
}
