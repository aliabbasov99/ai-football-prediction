import { normalizeText, matchRatio, teamKey } from "./normalize";
import { stripTeamFixes } from "./alias";
import { pool } from "./pool";
import { fetchPage } from "./http";
import { config } from "../config";
import { LINK_FIELDS, type LinkField } from "../types";
import { discover, discoverFootyStatsTeams, type SourceName, type DiscoveredLeague, type LeagueHit } from "./sources";
import { emptyLeague } from "./sources/types";

/**
 * Divergences between how the same competition is named on different sites.
 * Consulted only after exact-normalised and token-overlap matching both fail.
 */
const NAME_HINTS: Record<string, Record<string, string>> = {
  england: { premierleague: "Premier League", eflchampionship: "Championship" },
  brazil: { brasileirao: "Serie A", seriea: "Serie A" },
  turkey: { superlig: "Super Lig", trkiyesuperligi: "Super Lig" },
  portugal: { primeiraliga: "Primeira Liga" },
  usa: { majorleaguesoccer: "MLS" },
  scotland: { scottishpremierleague: "Premiership" },
  france: { ligue1: "Ligue 1" },
  spain: { laliga: "La Liga" },
  italy: { seria: "Serie A", seriea: "Serie A" },
  germany: { bundesliga: "Bundesliga" },
};

/* ------------------------------------------------------------------ *
 * Merging
 * ------------------------------------------------------------------ */

export interface MergeResult {
  leagues: DiscoveredLeague[];
  unmatchedBySource: Record<string, number>;
}

export function mergeSources(hitsBySource: Record<string, LeagueHit[]>): MergeResult {
  const merged: DiscoveredLeague[] = [];
  const index = new Map<string, DiscoveredLeague>();
  const unmatchedBySource: Record<string, number> = {};

  // FootyStats is the canonical spine: it is the only source that publishes a
  // complete, stable country/league index, and it is the source the fixtures
  // come from, so its spelling is the one the database is keyed on.
  for (const hit of hitsBySource.footystats ?? []) {
    const league = emptyLeague(hit.name, hit.country, hit.slug);
    if (hit.link) league.links.footystats_link = hit.link;
    league.sources.add("footystats");
    merged.push(league);
    index.set(normalizeText(hit.name), league);
  }

  for (const [source, hits] of Object.entries(hitsBySource)) {
    if (source === "footystats") continue;
    let unmatched = 0;
    for (const hit of hits) {
      const target = findTarget(merged, index, hit);
      if (target) {
        if (hit.link) target.links[`${source}_link`] = hit.link;
        if (!target.country && hit.country) target.country = hit.country;
        if (!target.slug && hit.slug) target.slug = hit.slug;
        target.sources.add(source);
        for (const name of hit.teams) {
          if (!target.teams.includes(name)) target.teams.push(name);
        }
        Object.assign(target.crests, hit.crest);
      } else {
        // A league only one site knows about is still worth keeping.
        const league = emptyLeague(hit.name, hit.country, hit.slug);
        if (hit.link) league.links[`${source}_link`] = hit.link;
        league.sources.add(source);
        merged.push(league);
        index.set(normalizeText(hit.name), league);
        unmatched += 1;
      }
    }
    unmatchedBySource[source] = unmatched;
  }

  return { leagues: merged, unmatchedBySource };
}

function findTarget(
  merged: DiscoveredLeague[],
  index: Map<string, DiscoveredLeague>,
  hit: LeagueHit,
): DiscoveredLeague | undefined {
  const key = normalizeText(hit.name);
  const direct = index.get(key);
  if (direct) return direct;

  // Only compare against the canonical spine, never against other strays.
  const spine = merged.filter((l) => l.sources.has("footystats"));
  let best: { league: DiscoveredLeague; score: number } | undefined;

  for (const league of spine) {
    if (hit.country && league.country) {
      const sameCountry = normalizeText(hit.country) === normalizeText(league.country);
      if (!sameCountry && normalizeText(hit.name) !== normalizeText(league.name)) continue;
    }
    const score = matchRatio(hit.name, league.name);
    if (score >= 0.88 && (!best || score > best.score)) best = { league, score };
  }
  if (best) return best.league;

  const hints = NAME_HINTS[normalizeText(hit.country)] ?? {};
  const hint = hints[key];
  return hint ? index.get(normalizeText(hint)) : undefined;
}

/* ------------------------------------------------------------------ *
 * Team harvest
 * ------------------------------------------------------------------ */

/**
 * Walk each league's standings table and record its teams and crests.
 * Runs through the bounded pool, so 300 leagues take the wall-clock time of
 * the slowest single page instead of the sum of all of them.
 */
export async function harvestTeams(
  leagues: DiscoveredLeague[],
  limit?: number,
): Promise<void> {
  const targets = leagues.filter((l) => l.links.footystats_link);
  const selected = limit ? targets.slice(0, limit) : targets;
  console.log(`\n[teams] ${selected.length} ligin heyeti oxunur...`);

  let done = 0;
  await pool(
    selected,
    async (league) => {
      const { teams, crests } = await discoverFootyStatsTeams(league.links.footystats_link!);
      for (const name of teams) {
        if (!league.teams.includes(name)) league.teams.push(name);
        if (crests[name]) league.crests[name] = crests[name];
        const key = teamKey(name);
        if (key) league.aliases.add(key);
      }
      done += 1;
      if (done % 25 === 0 || done === selected.length) {
        console.log(`  [teams] ${done}/${selected.length} (${league.name}: ${teams.length})`);
      }
    },
    { concurrency: config.crawl.concurrency },
  );
}

/** Add any alias spellings a source contributed for a league's teams. */
export function buildTeamAliases(leagues: DiscoveredLeague[]): void {
  for (const league of leagues) {
    for (const name of league.teams) {
      const key = teamKey(name);
      if (key) league.aliases.add(key);
    }
  }
  console.log(`[aliases] ${leagues.length} liga alias toplandirildi`);
}

/* ------------------------------------------------------------------ *
 * Snapshot
 * ------------------------------------------------------------------ */

export interface LeagueSnapshot {
  generated_by: string;
  generated_at: string;
  db: string;
  leagues: Array<{
    name: string;
    slug: string;
    country: string;
    links: Record<string, string>;
    teams: Array<{ name: string; logo: string }>;
    aliases: string[];
    sources: string[];
  }>;
}

export function toSnapshot(leagues: DiscoveredLeague[]): LeagueSnapshot {
  return {
    generated_by: "server/src/cli/crawlLeagues.ts",
    generated_at: new Date().toISOString(),
    db: "football_prediction",
    leagues: leagues.map((lg) => ({
      name: lg.name,
      slug: lg.slug,
      country: lg.country,
      links: Object.fromEntries(
        Object.entries(lg.links).filter(([, v]) => Boolean(v)).sort(([a], [b]) => a.localeCompare(b)),
      ),
      teams: lg.teams.map((name) => ({ name, logo: lg.crests[name] ?? "" })),
      aliases: [...lg.aliases].sort(),
      sources: [...lg.sources].sort(),
    })),
  };
}

export function fromSnapshot(snapshot: LeagueSnapshot): DiscoveredLeague[] {
  return snapshot.leagues.map((entry) => {
    const league = emptyLeague(entry.name, entry.country, entry.slug);
    league.links = { ...entry.links };
    league.sources = new Set(entry.sources);
    league.aliases = new Set(entry.aliases);
    for (const team of entry.teams) {
      league.teams.push(team.name);
      if (team.logo) league.crests[team.name] = team.logo;
    }
    return league;
  });
}

/* ------------------------------------------------------------------ *
 * Mongo writer
 * ------------------------------------------------------------------ */

export interface ApplyStats {
  leagues_new: number;
  leagues_updated: number;
  teams_new: number;
  teams_preserved: number;
  teams_aliases: number;
}

/**
 * Upsert leagues and teams.
 *
 * Two deliberate safety rules:
 *  - a link is only written when the crawler actually found one, so a manual
 *    correction made in the admin UI survives a re-crawl;
 *  - teams are never deleted unless `replaceTeams` is set.
 */
export async function applyToMongo(
  leagues: DiscoveredLeague[],
  replaceTeams = false,
): Promise<ApplyStats> {
  const { collections } = await import("../db");
  const stats: ApplyStats = {
    leagues_new: 0,
    leagues_updated: 0,
    teams_new: 0,
    teams_preserved: 0,
    teams_aliases: 0,
  };

  for (const [order, league] of leagues.entries()) {
    const slug = league.slug || league.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const doc: Record<string, unknown> = {
      name: league.name,
      slug,
      country: league.country,
      sort_order: order,
    };
    for (const field of LINK_FIELDS) doc[field] = league.links[field] ?? "";

    const existing =
      (await collections.leaguesConfig.findOne({ slug })) ??
      (await collections.leaguesConfig.findOne({ name: league.name }));

    let leagueId: string;
    if (existing) {
      const changes: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(doc)) {
        if (key === "slug" || key === "name") continue;
        if (value !== "" && value !== undefined) changes[key] = value;
      }
      if (Object.keys(changes).length) {
        await collections.leaguesConfig.updateOne({ _id: existing._id }, { $set: changes });
      }
      stats.leagues_updated += 1;
      leagueId = String(existing._id);
    } else {
      const result = await collections.leaguesConfig.insertOne(doc as any);
      stats.leagues_new += 1;
      leagueId = String(result.insertedId);
    }

    for (const teamName of league.teams) {
      const logo = league.crests[teamName] ?? "";
      const found = await collections.teams.findOne({ name: teamName, league_id: leagueId });
      if (!found) {
        await collections.teams.insertOne({
          name: teamName,
          league_id: leagueId,
          logo,
          aliases: [],
        } as any);
        stats.teams_new += 1;
      } else {
        if (logo && !found.logo) {
          await collections.teams.updateOne({ _id: found._id }, { $set: { logo } });
        }
        stats.teams_preserved += 1;
      }
    }

    // Ensure each team has its own variations and stripped affixes as aliases
    const stored = await collections.teams.find({ league_id: leagueId }).toArray();
    for (const team of stored) {
      const ownKey = teamKey(team.name);
      const known = new Set<string>();
      if (ownKey) known.add(ownKey);

      const stripped = stripTeamFixes(ownKey);
      if (stripped && stripped.length >= 3) known.add(stripped);

      const clean = team.name.replace(/\b(FC|SC|CF|FK|AFC|AC|AS)\b/gi, "").trim();
      const cleanKey = teamKey(clean);
      if (cleanKey && cleanKey.length >= 3) known.add(cleanKey);

      const next = [...known].sort();
      await collections.teams.updateOne({ _id: team._id }, { $set: { aliases: next } });
      stats.teams_aliases += 1;
    }

    if (replaceTeams && league.teams.length) {
      await collections.teams.deleteMany({
        league_id: leagueId,
        name: { $nin: league.teams },
      });
    }
  }

  return stats;
}

/* ------------------------------------------------------------------ *
 * Report
 * ------------------------------------------------------------------ */

export function report(leagues: DiscoveredLeague[], verbose = false): void {
  const total = leagues.length;
  const line = "=".repeat(68);
  console.log(`\n${line}`);
  console.log(`CRAWL XULOSESI: ${total} liga`);
  console.log(line);

  console.log("\nMənbə üzrə örtmə:");
  for (const field of LINK_FIELDS) {
    const count = leagues.filter((l) => l.links[field]).length;
    const bar = total ? "#".repeat(Math.round((28 * count) / total)) : "";
    console.log(`  ${field.padEnd(22)} ${String(count).padStart(4)}/${total}  ${bar}`);
  }

  const bare = leagues.filter((l) => !LINK_FIELDS.some((f) => l.links[f]));
  console.log("\nHeç bir linki olmayan liqalar:");
  if (!bare.length) console.log("  yoxdur");
  for (const l of bare.slice(0, 20)) console.log(`  - ${l.country} / ${l.name}`);
  if (bare.length > 20) console.log(`  ... və daha ${bare.length - 20}`);

  console.log(`\nKomanda sayı: ${leagues.reduce((n, l) => n + l.teams.length, 0)}`);
  console.log(`Crest tapılan: ${leagues.reduce((n, l) => n + Object.keys(l.crests).length, 0)}`);
  console.log(`Alias tapılan: ${leagues.reduce((n, l) => n + l.aliases.size, 0)}`);

  if (verbose) {
    console.log("\nƏn çox linki olan liqalar:");
    for (const l of [...leagues]
      .sort((a, b) => Object.keys(b.links).length - Object.keys(a.links).length)
      .slice(0, 25)) {
      const have = LINK_FIELDS.filter((f) => l.links[f]).map((f) => f.replace("_link", ""));
      console.log(`  ${l.name.padEnd(34)} ${l.country.padEnd(16)} ${have.length}: ${have.join(",")}`);
    }
  }
  console.log(line);
}

/* ------------------------------------------------------------------ *
 * Orchestrator
 * ------------------------------------------------------------------ */

export interface CrawlOptions {
  sources: SourceName[];
  countries?: string[];
  /** Skip the standings crawl. Much faster, but yields no teams. */
  noTeams?: boolean;
  /** Only harvest the first N leagues. */
  limit?: number;
  /** Drop leagues fewer than this many sources know about. */
  minSources?: number;
}

export interface CrawlResult {
  leagues: DiscoveredLeague[];
  merged: MergeResult;
}

export async function crawl(options: CrawlOptions): Promise<CrawlResult> {
  const countries = options.countries ?? [];
  const hitsBySource: Record<string, LeagueHit[]> = {};

  await pool(
    options.sources,
    async (source) => {
      hitsBySource[source] = await discover(source, { countries });
    },
    { concurrency: 2 },
  );

  const { leagues, unmatchedBySource } = mergeSources(hitsBySource);

  if (options.sources.includes("footystats") && !options.noTeams) {
    let scoped = leagues;
    if (countries.length) {
      const wanted = new Set(countries.map(normalizeText));
      scoped = leagues.filter((l) => wanted.has(normalizeText(l.country)));
    }
    await harvestTeams(scoped, options.limit);
  }

  buildTeamAliases(leagues);

  if ((options.minSources ?? 1) > 1) {
    const before = leagues.length;
    const kept = leagues.filter((l) => l.sources.size >= (options.minSources ?? 1));
    console.log(
      `[filter] --min-sources ${options.minSources}: ${before} -> ${kept.length} liga`,
    );
    leagues.length = 0;
    leagues.push(...kept);
  }

  console.log(`\n[merge] unmatched per source: ${JSON.stringify(unmatchedBySource)}`);
  return { leagues, merged: { leagues, unmatchedBySource } };
}

export { fetchPage, normalizeText, matchRatio, teamKey };
export type { SourceName, DiscoveredLeague, LeagueHit };
