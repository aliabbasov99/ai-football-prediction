/**
 * The single place where a crawled match becomes a `fixtures` row.
 *
 * Every prediction crawler used to do the same thing by hand: load the whole
 * `fixtures` collection, walk it, and `$set` its own sub-document on whichever
 * document had the same two team names. That design could only ever *enrich*
 * matches that were already in the database, so a source that reports today's
 * international fixtures wrote nothing at all while the collection held
 * nothing but a seeded set of 2027 English lower-league games. All five
 * crawlers reported `0 matched` and were, correctly, not at fault.
 *
 * This module inverts it. A source is now the authority on the matches it
 * lists: the crawler hands over what it scraped and this module attaches each
 * one to an existing fixture, or creates that fixture. Sources then enrich one
 * another, and the collection follows the fixtures that are actually being
 * bet on.
 */
import type { AnyBulkWriteOperation } from "mongodb";
import { bulkWriteInBatches, collections } from "../db";
import {
  addToTeamMatchIndex,
  buildTeamMatchIndex,
  ensureAliasMap,
  findTeamMatch,
  isPlausibleAlias,
  registerTeamAliases,
  resolveTeamName,
  warmAliasMap,
} from "./alias";
import { normalizeText, slugify } from "./normalize";
import { isoDayDiff, shiftIsoDate, toDateParts, type DateParts } from "./dates";

/** What a crawler has to know about a match it read off a source. */
export interface ScrapedMatch {
  homeTeam: string;
  awayTeam: string;
  /**
   * Kickoff, in any form `toDateParts` understands: epoch seconds, epoch
   * milliseconds, an ISO string, or a `Date`. Sources that publish no kickoff
   * may omit it, but then a created fixture has no date and will not appear in
   * date-filtered queries.
   */
  kickoff?: string | number | Date | null;
  /** Competition name, for fixtures this module has to create. */
  leagueName?: string;
  /** Fixture-level fields this source knows better than the database does. */
  extra?: Record<string, unknown>;
}

export interface SyncResult {
  /** Rows attached to a fixture that already existed. */
  matched: number;
  /** Rows for which a new fixture was created. */
  created: number;
  /** Rows skipped because the source produced no prediction for them. */
  skipped: number;
  totalScraped: number;
  newAliases: number;
  /** Distinct competitions touched, for the pipeline log. */
  leagues: number;
  elapsedMs: number;
}

export interface SyncOptions<T> {
  /** Sub-document to write, e.g. `predictions.misli_odds`. */
  predictionField: string;
  /**
   * The value stored under `predictionField`. Returning `undefined` or `null`
   * skips the row, which is how a source says "I listed this match but had no
   * price for it".
   */
  buildPrediction: (match: T) => unknown;
  /** Source name for the log line. */
  label: string;
  /**
   * How far apart a fixture's date and the crawled kickoff may be and still
   * count as the same match. Sources and fixtures occasionally disagree by a
   * day because of timezone reporting, so the default allows for that.
   */
  toleranceDays?: number;
  /**
   * Adapts a crawled row into the shape this module needs.
   *
   * Each crawler has its own row type and usually spells its own fields, so
   * rather than forcing all of them to implement `ScrapedMatch` they hand
   * over a mapping. Defaults to using the row as-is.
   */
  map?: (match: T) => ScrapedMatch;
  /**
   * Whether a match with no existing fixture may create one.
   *
   * Defaults to true. A source that publishes no kickoff should pass `false`:
   * the fixture it creates would have no date, so it could not be sorted, and
   * `isFutureOrToday` treats an empty date as "today" and surfaces it anyway.
   */
  createMissing?: boolean;
}

/**
 * How far outside the crawled dates to look for an existing fixture. Sized to
 * absorb the tolerance plus a day of slack, so a source that reports a whole
 * round of matches only ever reads the slice of the collection that could
 * possibly match it.
 */
const windowPad = (toleranceDays: number): number => Math.max(1, Math.ceil(toleranceDays) + 1);

/**
 * Writes a dotted path into a plain object as real nesting.
 *
 * `{ ["predictions.misli_odds"]: value }` looks equivalent but is not: on
 * `insertMany` MongoDB keeps the dot as part of the field *name*, storing a
 * document whose keys are `predictions.misli_odds` rather than one nested
 * under `predictions`. Every reader then sees `predictions` as undefined and
 * the whole row looks like it has no predictions. `$set` is unaffected,
 * because there MongoDB reads the same string as a path.
 */
const setPath = (target: Record<string, unknown>, path: string, value: unknown): void => {
  const parts = path.split(".");
  let node = target;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (typeof node[parts[i]] !== "object" || node[parts[i]] === null) node[parts[i]] = {};
    node = node[parts[i]] as Record<string, unknown>;
  }
  node[parts[parts.length - 1]] = value;
};

const minMax = (values: string[]): { lo: string; hi: string } => {  let lo = values[0];
  let hi = values[0];
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return { lo, hi };
};

export async function syncScrapedMatches<T>(
  matches: T[],
  opts: SyncOptions<T>,
): Promise<SyncResult> {
  const startedAt = Date.now();
  const tolerance = opts.toleranceDays ?? 2;

  await ensureAliasMap();

  // Keep each row next to its mapped shape, so `buildPrediction` still sees the
  // crawler's own type rather than the reduced view.
  const shaped = matches
    .map((item) => ({ item, meta: opts.map ? opts.map(item) : (item as unknown as ScrapedMatch) }))
    .filter(({ meta }) => meta.homeTeam && meta.awayTeam);

  const empty: SyncResult = {
    matched: 0,
    created: 0,
    skipped: matches.length,
    totalScraped: matches.length,
    newAliases: 0,
    leagues: 0,
    elapsedMs: Date.now() - startedAt,
  };
  if (!shaped.length) return empty;

  const parts: Array<DateParts | undefined> = shaped.map(({ meta }) => toDateParts(meta.kickoff));

  // Read only the slice of fixtures that could match. When a source publishes
  // no kickoff at all there is no window to compute, so the whole collection is
  // read and matching falls back to team names alone.
  const dates = parts.map((p) => p?.date).filter((d): d is string => Boolean(d));
  const fixtures = dates.length
    ? await (() => {
        const { lo, hi } = minMax(dates);
        const pad = windowPad(tolerance);
        return collections.fixtures
          .find({ date: { $gte: shiftIsoDate(lo, -pad), $lte: shiftIsoDate(hi, pad) } })
          .toArray();
      })()
    : await collections.fixtures.find({}).toArray();

  const index = buildTeamMatchIndex(
    fixtures,
    (f) => String(f.home_team ?? ""),
    (f) => String(f.away_team ?? ""),
  );

  // Team names are resolved once per distinct spelling, because
  // `resolveTeamName` falls back to a fuzzy scan of the whole alias map and
  // there are far fewer distinct clubs than matches.
  const nameCache = new Map<string, string>();
  const canonical = (raw: string): string => {
    const hit = nameCache.get(raw);
    if (hit !== undefined) return hit;
    const value = resolveTeamName(raw) || raw.trim();
    nameCache.set(raw, value);
    return value;
  };

  const updates: AnyBulkWriteOperation<any>[] = [];
  const inserts: Record<string, unknown>[] = [];
  const aliasPairs: Array<{ canonical: string; alias: string }> = [];
  /** canonical team name -> competitions it was seen in, so `teams` rows are not fanned out. */
  const teamLeagues = new Map<string, Set<string>>();
  const leagueNames = new Set<string>();
  const createdKeys = new Set<string>();

  let matched = 0;
  let created = 0;
  let skipped = 0;

  for (let i = 0; i < shaped.length; i += 1) {
    const { item, meta } = shaped[i];
    const p = parts[i];

    const prediction = opts.buildPrediction(item);
    if (prediction === undefined || prediction === null) {
      skipped += 1;
      continue;
    }

    // Both the lookup and the insert have to speak the same name. A fixture is
    // stored under its canonical spelling, so matching on the crawled one means
    // a source that renames a club can never find the fixture it wrote itself:
    // "Benfika (Q)" was stored as "Benfica", then looked up as "Benfika (Q)"
    // and missed, which re-inserted the same match on every single run.
    const homeName = canonical(meta.homeTeam);
    const awayName = canonical(meta.awayTeam);
    const found = findTeamMatch(index, homeName, awayName);

    if (found) {
      // A team pair can appear more than once in the window - replays, or two
      // legs of a tie. Refuse the match when the nearest one is further away
      // than the tolerance, so a 2027 fixture is never handed today's odds.
      if (p?.date && found.date && Math.abs(isoDayDiff(p.date, String(found.date))) > tolerance) {
        continue;
      }

      const set: Record<string, unknown> = { [opts.predictionField]: prediction, updated_at: new Date() };

      // Only fill gaps. A source must never overwrite a date, kickoff or
      // league that another source recorded more precisely.
      if (p?.date && !found.date) {
        set.date = p.date;
        set.timestamp = p.timestamp;
      }
      if (p?.time && !found.time) set.time = p.time;
      if (meta.leagueName && !found.league_name) {
        set.league_name = meta.leagueName;
        leagueNames.add(meta.leagueName);
      }
      if (meta.extra) {
        for (const [k, v] of Object.entries(meta.extra)) {
          if (v !== undefined && v !== null && v !== "" && (found as any)[k] === undefined) {
            set[k] = v;
          }
        }
      }

      updates.push({ updateOne: { filter: { _id: found._id }, update: { $set: set } } });
      aliasPairs.push({ canonical: String(found.home_team), alias: meta.homeTeam });
      aliasPairs.push({ canonical: String(found.away_team), alias: meta.awayTeam });
      matched += 1;
      continue;
    }

    // No fixture for this match, so create one. Sources differ in how they
    // spell a club ("Man City" vs "Manchester City"), so the name is resolved
    // through the alias map and the crawled spelling is kept as an alias. That
    // is what lets the next source find the fixture this run just create
    // instead of inserting a duplicate.
    if (opts.createMissing === false) continue;

    const leagueName = meta.leagueName?.trim() ?? "";

    // Two rows for the same match in one source must not become two fixtures.
    const key = `${normalizeText(homeName)}|${normalizeText(awayName)}|${p?.date ?? ""}`;
    if (createdKeys.has(key)) {
      skipped += 1;
      continue;
    }
    createdKeys.add(key);

    const now = new Date();
    const doc: Record<string, unknown> = {
      league_name: leagueName,
      home_team: homeName,
      away_team: awayName,
      date: p?.date ?? "",
      time: p?.time ?? "",
      match_status: "incomplete",
      score: "",
      home_odds: "",
      draw_odds: "",
      away_odds: "",
      created_at: now,
      updated_at: now,
    };
    setPath(doc, opts.predictionField, prediction);
    if (p?.timestamp) doc.timestamp = p.timestamp;
    if (leagueName) leagueNames.add(leagueName);
    if (meta.extra) Object.assign(doc, meta.extra);

    inserts.push(doc);

    // Index it so a later row in this same batch, spelled slightly
    // differently, resolves to the fixture just created.
    const pending = { ...doc, _id: `pending:${createdKeys.size}` };
    addToTeamMatchIndex(index, pending, (x) => x.home_team as string, (x) => x.away_team as string);

    if (homeName) noteTeamLeague(teamLeagues, homeName, leagueName);
    if (awayName) noteTeamLeague(teamLeagues, awayName, leagueName);
    if (isPlausibleAlias(homeName, meta.homeTeam)) {
      aliasPairs.push({ canonical: homeName, alias: meta.homeTeam });
    }
    if (isPlausibleAlias(awayName, meta.awayTeam)) {
      aliasPairs.push({ canonical: awayName, alias: meta.awayTeam });
    }

    created += 1;
  }

  // Teams have to exist before aliases can be attached, because
  // `registerTeamAliases` resolves a canonical name against the collection and
  // silently drops pairs whose team is missing.
  await ensureTeamsExist(teamLeagues);
  // The alias map is cached for minutes and only warmed for the spellings that
  // had to be stored, so a club this run introduced would be invisible to every
  // source that follows it and each would insert its own copy of the fixture.
  warmAliasMap(teamLeagues.keys());
  const newAliases = await registerTeamAliases(aliasPairs);

  await bulkWriteInBatches(collections.fixtures, updates);
  if (inserts.length) await collections.fixtures.insertMany(inserts, { ordered: false });

  const result: SyncResult = {
    matched,
    created,
    skipped,
    totalScraped: shaped.length,
    newAliases,
    leagues: leagueNames.size,
    elapsedMs: Date.now() - startedAt,
  };

  console.log(
    `[${opts.label}] ${matched} mövcud oyuna yazıldı, ${created} yeni oyun yaradıldı, ` +
      `${skipped} keçildi (${(result.elapsedMs / 1000).toFixed(1)}s, ${newAliases} yeni alias).`,
  );

  return result;
}

const noteTeamLeague = (map: Map<string, Set<string>>, team: string, leagueName: string): void => {
  let set = map.get(team);
  if (!set) {
    set = new Set<string>();
    map.set(team, set);
  }
  set.add(leagueName);
};

/**
 * Inserts a `teams` row for every club a created fixture introduced.
 *
 * `teams` is keyed by `{name, league_id}`, matching what `games.ts` and
 * `engine.ts` already write, so the logo and last-five lookups in
 * `dataService` keep working for fixtures this module created.
 *
 * A club with no known competition is stored under an empty `league_id` so the
 * row still exists and stays findable by name - the alias map and the logo
 * lookup both address teams by name alone.
 */
async function ensureTeamsExist(teamLeagues: Map<string, Set<string>>): Promise<void> {
  if (!teamLeagues.size) return;

  const ops: AnyBulkWriteOperation<any>[] = [];
  for (const [name, leagues] of teamLeagues) {
    for (const leagueName of leagues.size ? leagues : [""]) {
      const leagueId = slugify(leagueName);
      ops.push({
        updateOne: {
          filter: { name, league_id: leagueId },
          update: {
            $setOnInsert: { name, league_id: leagueId, aliases: [], created_at: new Date() },
          },
          upsert: true,
        },
      });
    }
  }

  try {
    await bulkWriteInBatches(collections.teams, ops);
  } catch (error) {
    console.error(`[sync] Failed to create ${ops.length} team rows:`, error);
  }
}
