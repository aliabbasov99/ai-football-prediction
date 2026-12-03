import { collections, toObjectId } from "../db";
import type {
  GameStats,
  Last5Game,
  League,
  Match,
  TeamXGStats,
} from "../types";

/* ------------------------------------------------------------------ *
 * Legacy slug table
 *
 * The Python version hardcoded 25 leagues in backend/services.py, while the
 * live set of leagues actually comes from the `leagues_config` collection.
 * This table is only a fallback for leagues that predate that collection, and
 * the crawler's output supersedes it. Kept verbatim so nothing silently
 * changes for old data.
 * ------------------------------------------------------------------ */
export const LEAGUE_SLUGS: Record<string, { name: string; country: string; logo: string }> = {
  PL: { name: "Premier League", country: "England", logo: "/logos/leagues/premier_league.svg" },
  LaLiga: { name: "La Liga", country: "Spain", logo: "/logos/leagues/laliga.png" },
  BL: { name: "Bundesliga", country: "Germany", logo: "/logos/leagues/bundlesliga.png" },
  SA: { name: "Serie A", country: "Italy", logo: "/logos/leagues/seria.png" },
  L1: { name: "Ligue 1", country: "France", logo: "/logos/leagues/ligue1.svg" },
  ED: { name: "Eredivisie", country: "Netherlands", logo: "/logos/leagues/eredivisie.svg" },
  Brasileirao: { name: "Brasileirao", country: "Brazil", logo: "/logos/leagues/default.png" },
  PrimL: { name: "Primeira Liga", country: "Portugal", logo: "/logos/leagues/default.png" },
  PriD: { name: "Primera Division", country: "Argentina", logo: "/logos/leagues/default.png" },
  ProL: { name: "Pro League", country: "Belgium", logo: "/logos/leagues/default.png" },
  SL: { name: "Super Lig", country: "Turkey", logo: "/logos/leagues/default.png" },
  EFL: { name: "EFL Championship", country: "England", logo: "/logos/leagues/default.png" },
  SPL: { name: "Saudi Pro League", country: "Saudi Arabia", logo: "/logos/leagues/default.png" },
  MLS: { name: "MLS", country: "USA", logo: "/logos/leagues/default.png" },
  CFL: { name: "Czech First League", country: "Czech Republic", logo: "/logos/leagues/default.png" },
  SLG: { name: "Super League Greece", country: "Greece", logo: "/logos/leagues/default.png" },
  LPE: { name: "Liga Pro Ecuador", country: "Ecuador", logo: "/logos/leagues/default.png" },
  DSL: { name: "Danish Superliga", country: "Denmark", logo: "/logos/leagues/default.png" },
  EKS: { name: "Ekstraklasa", country: "Poland", logo: "/logos/leagues/default.png" },
  J1L: { name: "J1 League", country: "Japan", logo: "/logos/leagues/default.png" },
  ELI: { name: "Eliteserien", country: "Norway", logo: "/logos/leagues/default.png" },
  CSL: { name: "Chinese Super League", country: "China", logo: "/logos/leagues/default.png" },
  ML: { name: "Meistriliiga", country: "Estonia", logo: "/logos/leagues/default.png" },
  VL: { name: "Vysheyshaya Liga", country: "Belarus", logo: "/logos/leagues/default.png" },
  SLQ: { name: "Super Liqa", country: "Turkey", logo: "/logos/leagues/default.png" },
};

const NAME_TO_SLUG: Record<string, string> = Object.fromEntries(
  Object.entries(LEAGUE_SLUGS).map(([slug, meta]) => [meta.name, slug]),
);

/* ------------------------------------------------------------------ *
 * In-process cache
 *
 * Only useful for `npm run dev` and a long-lived self-hosted process. On
 * Vercel every invocation is a fresh isolate, so the cache is a no-op there
 * and MongoDB is the only real cache. Harmless either way.
 * ------------------------------------------------------------------ */
const CACHE_TTL_MS = 600_000;
const cache = new Map<string, { at: number; value: unknown }>();

function cached<T>(key: string): T | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return undefined;
  }
  return hit.value as T;
}

function setCache(key: string, value: unknown): void {
  cache.set(key, { at: Date.now(), value });
}

export function clearCache(): void {
  cache.clear();
}

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

export function calculateXgFromResults(results: any[]): Record<string, {
  xG_for: number; xG_against: number; goals_for: number; goals_against: number; games: number;
}> {
  const out: Record<string, {
    xG_for: number; xG_against: number; goals_for: number; goals_against: number; games: number;
  }> = {};
  for (const match of results) {
    const home = match.home_team;
    const away = match.away_team;
    const hs = Number(match.home_score ?? 0);
    const as = Number(match.away_score ?? 0);
    const hXg = hs * 0.9 + 0.1;
    const aXg = as * 0.9 + 0.1;

    const pairs: Array<[string, number, number, number, number]> = [
      [home, hXg, aXg, hs, as],
      [away, aXg, hXg, as, hs],
    ];
    for (const [team, xf, xa, gf, ga] of pairs) {
      if (!team) continue;
      if (!out[team]) {
        out[team] = { xG_for: 0, xG_against: 0, goals_for: 0, goals_against: 0, games: 0 };
      }
      out[team].xG_for += xf;
      out[team].xG_against += xa;
      out[team].goals_for += gf;
      out[team].goals_against += ga;
      out[team].games += 1;
    }
  }
  return out;
}

/**
 * Parse the "Monday, May 12 2026" date strings the scrapers write.
 * Returns undefined when the string is not a date, matching the Python code,
 * which treated a parse failure as "keep the fixture".
 */
export function parseFixtureDate(value: string): Date | undefined {
  if (!value) return undefined;
  const direct = new Date(value);
  if (!Number.isNaN(direct.getTime())) {
    direct.setHours(0, 0, 0, 0);
    return direct;
  }
  // "12 May 2026" / "May 12, 2026"
  const m = value.match(/(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})|([A-Za-z]{3,})\s+(\d{1,2}),?\s+(\d{4})/);
  if (!m) return undefined;
  const parsed = m[0].includes(",")
    ? new Date(`${m[4]} ${m[5]}, ${m[6]}`)
    : new Date(`${m[1]} ${m[2]} ${m[3]}`);
  if (Number.isNaN(parsed.getTime())) return undefined;
  parsed.setHours(0, 0, 0, 0);
  return parsed;
}

function isFutureOrToday(value: string): boolean {
  const parsed = parseFixtureDate(value.trim());
  if (!parsed) return true;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return parsed >= today;
}

function toInt(value: unknown, fallback = 0): number {
  const n = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(n) ? n : fallback;
}

function emptyStats(): GameStats {
  return { games: 0, xg_for: 0, xg_against: 0, goals_for: 0, goals_against: 0 };
}

/* ------------------------------------------------------------------ *
 * Reads
 * ------------------------------------------------------------------ */

export async function getLeagues(): Promise<League[]> {
  const hit = cached<League[]>("leagues");
  if (hit) return hit;

  const configs = await collections.leaguesConfig.find({}).toArray();
  const leagues: League[] = configs.map((c: any) => {
    const name = c.name ?? "";
    const slug = c.slug || NAME_TO_SLUG[name] || name;
    return {
      id: slug,
      name,
      country: c.country ?? "",
      logo: c.logo || LEAGUE_SLUGS[slug]?.logo || "",
    };
  });

  setCache("leagues", leagues);
  return leagues;
}

export async function resolveLeagueName(leagueId: string): Promise<string | undefined> {
  const legacy = LEAGUE_SLUGS[leagueId]?.name;
  if (legacy) return legacy;

  const conf = await collections.leaguesConfig.findOne({
    $or: [{ slug: leagueId }, { name: leagueId }],
  });
  return conf?.name;
}

export async function getTeamsStats(leagueId: string): Promise<TeamXGStats[]> {
  const key = `teams_${leagueId}`;
  const hit = cached<TeamXGStats[]>(key);
  if (hit) return hit;

  const leagueName = await resolveLeagueName(leagueId);
  if (!leagueName) return [];

  const [standings, results, config] = await Promise.all([
    collections.standings.find({ league_name: leagueName }).toArray(),
    collections.matches.find({ league_name: leagueName }).limit(300).toArray(),
    collections.leaguesConfig.findOne({ slug: leagueId }),
  ]);

  if (!standings.length) return [];
  standings.sort((a: any, b: any) => toInt(a.rank) - toInt(b.rank));

  const xgData = calculateXgFromResults(results);

  const teamLookup = new Map<string, any>();
  const teamLeagueIds = [leagueId];
  if (config) teamLeagueIds.push(String(config._id));
  for (const tid of teamLeagueIds) {
    for (const t of await collections.teams.find({ league_id: tid }).toArray()) {
      teamLookup.set(String(t.name).toLowerCase(), t);
      for (const alias of t.aliases ?? []) {
        if (alias) teamLookup.set(String(alias).toLowerCase(), t);
      }
    }
  }
  for (const t of await collections.teams.find({}).toArray()) {
    const key2 = String(t.name).toLowerCase();
    if (!teamLookup.has(key2)) {
      teamLookup.set(key2, t);
      for (const alias of t.aliases ?? []) {
        if (alias) teamLookup.set(String(alias).toLowerCase(), t);
      }
    }
  }

  const teams: TeamXGStats[] = standings.map((standing: any) => {
    const teamName = standing.team || standing.team_name || "Unknown Team";
    const pos = toInt(standing.rank);
    const teamData = teamLookup.get(teamName.toLowerCase());

    let teamLogo = standing.team_logo ?? "";
    if (teamData?.logo) teamLogo = teamData.logo;

    const raw = (standing.last_games ?? []).map((g: unknown) => String(g).toUpperCase());
    let form = raw.slice(0, 5).join("");
    if (form.length < 5) form = form.padEnd(5, "D");

    const played = toInt(standing.played);
    const stats: GameStats = {
      games: played,
      xg_for: toInt(standing.goals_for),
      xg_against: toInt(standing.goals_against),
      goals_for: toInt(standing.goals_for),
      goals_against: toInt(standing.goals_against),
    };

    return {
      team_id: String(pos),
      team_name: teamName,
      team_logo: teamLogo,
      position: pos,
      points: toInt(standing.points),
      won: toInt(standing.won),
      drawn: toInt(standing.drawn),
      lost: toInt(standing.lost),
      goal_difference: String(standing.goal_difference ?? "0"),
      form,
      last_30_games: stats,
      league_games: { ...stats },
      cup_games: emptyStats(),
    };
  });

  teams.sort((a, b) => a.position - b.position);
  setCache(key, teams);
  return teams;
}

export async function getAllTeamsWithPositions(): Promise<Record<string, any[]>> {
  const hit = cached<Record<string, any[]>>("all_teams_positions");
  if (hit) return hit;

  const activeLeagueNames = await collections.standings.distinct("league_name");
  if (!activeLeagueNames.length) {
    setCache("all_teams_positions", {});
    return {};
  }

  const allConfigs = await collections.leaguesConfig.find({}).toArray();
  const nameToSlug: Record<string, string> = { ...NAME_TO_SLUG };
  for (const c of allConfigs) {
    if (c.name) nameToSlug[c.name] = c.slug || c.name;
  }

  const targetLeagueIds = new Set<string>();
  for (const name of activeLeagueNames) {
    if (name) targetLeagueIds.add(nameToSlug[name] ?? name);
  }

  const result: Record<string, any[]> = {};
  await Promise.all(
    Array.from(targetLeagueIds).map(async (leagueId) => {
      const teams = await getTeamsStats(leagueId);
      if (teams.length) {
        result[leagueId] = teams.map((t) => ({
          team_id: t.team_id,
          team_name: t.team_name,
          position: t.position,
          league_id: leagueId,
          team_logo: t.team_logo,
          xg_for: t.last_30_games.xg_for,
          xg_against: t.last_30_games.xg_against,
          played: t.last_30_games.games,
        }));
      }
    }),
  );

  setCache("all_teams_positions", result);
  return result;
}

export async function getTopBottomTeams(): Promise<{ top: any[]; bottom: any[] }> {
  const allTeams = await getAllTeamsWithPositions();
  const top: any[] = [];
  const bottom: any[] = [];
  for (const teams of Object.values(allTeams)) {
    const sorted = [...teams].sort((a, b) => a.position - b.position);
    if (sorted.length >= 5) {
      top.push(...sorted.slice(0, 5));
      bottom.push(...sorted.slice(-5));
    }
  }
  return { top, bottom };
}

export async function getTeamLast5Games(
  teamName: string,
  leagueName: string,
): Promise<Last5Game[]> {
  const escaped = teamName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const standing =
    (await collections.standings.findOne({
      league_name: leagueName,
      $or: [{ team: teamName }, { team_name: teamName }],
    })) ??
    (await collections.standings.findOne({
      league_name: leagueName,
      $or: [{ team: { $regex: escaped } }, { team_name: { $regex: escaped } }],
    }));
  if (!standing) return [];
  const lastGames: unknown[] = standing.last_games ?? [];
  if (!lastGames.length) return [];
  return lastGames.slice(0, 6).map((result) => {
    const upper = String(result).toUpperCase();
    const display = upper === "W" ? "W" : upper === "L" ? "L" : "D";
    return {
      opponent: "",
      opponent_logo: "",
      home_away: display,
      score: null,
      xg_for: 0,
      xg_against: 0,
      date: "",
    };
  });
}

export async function getTopBottomMatches(limit = 100): Promise<Match[]> {
  const allTeams = await getAllTeamsWithPositions();

  const posMap: Record<string, Record<string, number>> = {};
  const sizes: Record<string, number> = {};
  for (const [leagueId, teams] of Object.entries(allTeams)) {
    posMap[leagueId] = Object.fromEntries(teams.map((t) => [t.team_name, t.position]));
    sizes[leagueId] = teams.length;
  }

  const nameToId: Record<string, string> = { ...NAME_TO_SLUG };
  for (const c of await collections.leaguesConfig.find({}, { projection: { name: 1, slug: 1 } }).toArray()) {
    if (c.name && !nameToId[c.name]) nameToId[c.name] = c.slug || c.name;
  }

  const TOP_N = 3;
  const BOTTOM_N = 3;
  const matches: Match[] = [];
  let matchId = 1;

  for (const fixture of await collections.fixtures.find({}).toArray()) {
    const leagueName = fixture.league_name ?? "";
    const leagueId = nameToId[leagueName];
    if (!leagueId) continue;

    const map = posMap[leagueId] ?? {};
    const total = sizes[leagueId] ?? 0;
    if (!total) continue;

    const homeName = fixture.home_team ?? "";
    const awayName = fixture.away_team ?? "";
    if (!isFutureOrToday(String(fixture.date ?? "").trim())) continue;

    let homePos = map[homeName];
    let awayPos = map[awayName];
    if (homePos === undefined || awayPos === undefined) {
      for (const [dbName, pos] of Object.entries(map)) {
        if (homePos === undefined && homeName && (homeName.includes(dbName) || dbName.includes(homeName))) {
          homePos = pos;
        }
        if (awayPos === undefined && awayName && (awayName.includes(dbName) || dbName.includes(awayName))) {
          awayPos = pos;
        }
      }
    }
    if (homePos === undefined || awayPos === undefined) continue;

    const interesting =
      (homePos <= TOP_N && awayPos > total - BOTTOM_N) ||
      (homePos > total - BOTTOM_N && awayPos <= TOP_N);
    if (!interesting) continue;

    const leagueTeams = allTeams[leagueId] ?? [];
    const homeData = leagueTeams.find((t) => t.team_name === homeName || homeName.includes(t.team_name));
    const awayData = leagueTeams.find((t) => t.team_name === awayName || awayName.includes(t.team_name));

    const [homeLast5, awayLast5] = await Promise.all([
      getTeamLast5Games(homeName, leagueName),
      getTeamLast5Games(awayName, leagueName),
    ]);

    const date = `${fixture.date ?? ""} ${fixture.time ?? ""}`.trim();

    matches.push({
      id: `m${matchId++}`,
      home_team: homeName,
      home_team_id: "",
      home_team_position: homePos,
      away_team: awayName,
      away_team_id: "",
      away_team_position: awayPos,
      home_logo: homeData?.team_logo ?? "",
      away_logo: awayData?.team_logo ?? "",
      home_xg: homeData && homeData.played > 0 ? homeData.xg_for / homeData.played : 0,
      away_xg: awayData && awayData.played > 0 ? awayData.xg_for / awayData.played : 0,
      score: null,
      date: date || "Sıradakı",
      league: leagueId,
      league_name: leagueName,
      home_last5: homeLast5,
      away_last5: awayLast5,
    });
  }

  return matches.slice(0, limit);
}

export async function getTeamStats(teamId: string): Promise<TeamXGStats | undefined> {
  const slugIds = new Set(Object.keys(LEAGUE_SLUGS));
  for (const c of await collections.leaguesConfig.find({}, { projection: { slug: 1 } }).toArray()) {
    if (c.slug) slugIds.add(c.slug);
  }
  for (const leagueId of slugIds) {
    for (const team of await getTeamsStats(leagueId)) {
      if (team.team_id === teamId) return team;
    }
  }
  return undefined;
}

export async function getLiveMatches(): Promise<Match[]> {
  return [];
}

export async function getFootystatsPages(): Promise<any[]> {
  const hit = cached<any[]>("footystats_pages_list");
  if (hit) return hit;
  const pages = await collections.footystatsPages
    .find({}, { projection: { _id: 0, page: 1, page_title: 1, url: 1 } })
    .toArray();
  setCache("footystats_pages_list", pages);
  return pages;
}

export async function getFootystatsPage(slug: string): Promise<any | undefined> {
  const page = await collections.footystatsPages.findOne({ page: slug }, { projection: { _id: 0 } });
  return page ?? undefined;
}

export async function getPredictions(): Promise<any[]> {
  const hit = cached<any[]>("predictions");
  if (hit) return hit;

  const logoMap = new Map<string, string>();
  for (const t of await collections.teams.find({}, { projection: { name: 1, aliases: 1, logo: 1 } }).toArray()) {
    if (!t.logo) continue;
    for (const name of [t.name, ...(t.aliases ?? [])]) {
      if (name) logoMap.set(String(name).toLowerCase(), t.logo);
    }
  }

  const fixtures = await collections.fixtures.find({}).toArray();
  const result = fixtures
    .filter((f: any) => isFutureOrToday(String(f.date ?? "").trim()))
    .map((f: any) => {
      const home = f.home_team ?? "";
      const away = f.away_team ?? "";
      return {
        league_name: f.league_name ?? "",
        home_team: home,
        away_team: away,
        date: f.date ?? "",
        date_az: f.date_az ?? "",
        time: f.time ?? "",
        time_az: f.time_az ?? "",
        home_logo: f.home_logo || logoMap.get(home.toLowerCase()) || "",
        away_logo: f.away_logo || logoMap.get(away.toLowerCase()) || "",
        predictions: f.predictions,
      };
    });

  setCache("predictions", result);
  return result;
}

/* ------------------------------------------------------------------ *
 * Top / Bottom predictions
 * ------------------------------------------------------------------ */

/** league_name -> {lowercased team name: rank}, straight off the standings. */
async function standingsPositions(): Promise<Map<string, Map<string, number>>> {
  const byLeague = new Map<string, Map<string, number>>();
  const rows = await collections.standings
    .find({}, { projection: { league_name: 1, team: 1, team_name: 1, rank: 1 } })
    .toArray();
  for (const row of rows) {
    const league = row.league_name;
    const team = row.team || row.team_name;
    if (!league || !team) continue;
    const rank = toInt(row.rank, 0);
    if (rank <= 0) continue;
    if (!byLeague.has(league)) byLeague.set(league, new Map());
    byLeague.get(league)!.set(String(team).toLowerCase(), rank);
  }
  return byLeague;
}

/**
 * Look a fixture's team name up in the standings.
 *
 * The scrapers spell clubs differently from the standings table
 * ("Hull" vs "Hull City AFC"), so an exact match is tried first and a
 * containment match after. Among the containment candidates the closest one
 * wins — picking the first hit made "West Ham" resolve to whichever
 * longer club name happened to come first in the map.
 */
function resolvePosition(posMap: Map<string, number>, teamName: string): number | null {
  if (!teamName) return null;
  const target = teamName.toLowerCase();
  const direct = posMap.get(target);
  if (direct !== undefined) return direct;

  let best: { rank: number; distance: number } | null = null;
  for (const [dbName, rank] of posMap) {
    if (!dbName.includes(target) && !target.includes(dbName)) continue;
    const distance = Math.abs(dbName.length - target.length);
    if (!best || distance < best.distance) best = { rank, distance };
  }
  return best ? best.rank : null;
}

/**
 * A single league table has 18-24 rows. Anything larger is a cup or a
 * multi-group page (the crawl picked up a 101-row "FA Vase" table), and its
 * "bottom three" is meaningless.
 */
const MAX_TABLE_SIZE = 40;

export interface TopBottomPrediction extends Record<string, any> {
  league_name: string;
  home_team: string;
  away_team: string;
  /** League row of each side, e.g. 2 and 19. */
  home_position: number;
  away_position: number;
  /** How many teams the standings table holds for this league. */
  league_size: number;
  league_slug: string;
  top_n: number;
  bottom_n: number;
}

/**
 * Upcoming fixtures between a league's top-N and bottom-N teams.
 *
 * Same shape as getPredictions() plus both sides' league position, so the
 * top/bottom page reuses the predictions page row component (odds columns +
 * expandable stats) instead of a second, thinner card.
 */
export async function getTopBottomPredictions(
  topN = 3,
  bottomN = 3,
  limit = 200,
): Promise<TopBottomPrediction[]> {
  const key = `top_bottom_predictions_${topN}_${bottomN}_${limit}`;
  const hit = cached<TopBottomPrediction[]>(key);
  if (hit) return hit;

  const positions = await standingsPositions();
  if (!positions.size) return [];

  const slugByName: Record<string, string> = { ...NAME_TO_SLUG };
  for (const c of await collections.leaguesConfig
    .find({}, { projection: { name: 1, slug: 1 } })
    .toArray()) {
    if (c.name && !slugByName[c.name]) slugByName[c.name] = c.slug || c.name;
  }

  const result: TopBottomPrediction[] = [];
  for (const item of await getPredictions()) {
    const league = item.league_name ?? "";
    const posMap = positions.get(league);
    if (!posMap) continue;

    const total = posMap.size;
    // A league this small has no meaningful top/bottom split; a table this
    // large is a cup, not a league.
    if (total <= topN + bottomN || total > MAX_TABLE_SIZE) continue;

    const homePos = resolvePosition(posMap, item.home_team ?? "");
    const awayPos = resolvePosition(posMap, item.away_team ?? "");
    if (homePos === null || awayPos === null) continue;

    const homeIsTop = homePos <= topN;
    const awayIsTop = awayPos <= topN;
    const homeIsBottom = homePos > total - bottomN;
    const awayIsBottom = awayPos > total - bottomN;
    if (!((homeIsTop && awayIsBottom) || (homeIsBottom && awayIsTop))) continue;

    result.push({
      ...item,
      home_position: homePos,
      away_position: awayPos,
      league_size: total,
      league_slug: slugByName[league] ?? league,
      top_n: topN,
      bottom_n: bottomN,
    } as TopBottomPrediction);

    if (result.length >= limit) break;
  }

  setCache(key, result);
  return result;
}

/** Admin: league list with every discovered link field. */
export async function getLeagueConfigs(): Promise<any[]> {
  const configs = await collections.leaguesConfig.find({}).toArray();
  return configs.map((c: any) => {
    const name = c.name ?? "";
    const slug = c.slug || NAME_TO_SLUG[name] || name;
    return {
      id: String(c._id) || slug,
      slug,
      name,
      country: c.country ?? "",
      logo: c.logo ?? "",
      sort_order: c.sort_order ?? 0,
      misli_link: c.misli_link ?? "",
      wincomparator_link: c.wincomparator_link ?? "",
      oddslot_link: c.oddslot_link ?? "",
      betimate_link: c.betimate_link ?? "",
      footystats_link: c.footystats_link ?? "",
      sportsgambler_link: c.sportsgambler_link ?? "",
    };
  });
}

/** Admin: teams for a league, tolerating either a slug or an ObjectId. */
export async function getTeamsForLeague(leagueId: string): Promise<any[]> {
  if (!leagueId) return [];
  let teams = await collections.teams.find({ league_id: leagueId }).toArray();
  if (!teams.length) {
    const oid = toObjectId(leagueId);
    if (oid) {
      const config = await collections.leaguesConfig.findOne({ _id: oid });
      if (config) teams = await collections.teams.find({ league_id: leagueId }).toArray();
    }
  }
  return teams.map((t: any) => ({ ...t, _id: String(t._id) }));
}
