import type { CheerioAPI } from "cheerio";
import { ensureAliasMap } from "./alias";
import { parseTimeAndNamedDate } from "./dates";
import { syncScrapedMatches } from "./fixtureSync";
import { readFootyStatsMatchStats, type FootyStatsMatchStats } from "./footystatsH2H";
import { fetchCheerio } from "./http";
import { pool } from "./pool";

const BASE = "https://footystats.org";

export interface FootyStatsKeyStats {
  winPercentage: { home?: string; away?: string };
  pointsPerGame: { home?: string; away?: string };
  averageGoalsScored: { home?: string; away?: string };
}

export interface FootyStatsPrediction {
  homeTeam: string;
  awayTeam: string;
  /** e.g. "Over 2.5 Goals" or "Home Win". */
  market: string;
  /** e.g. "1.41". */
  odds: string;
  league: string;
  /** ISO `YYYY-MM-DDTHH:MM`, from the card's "27th September at 07:45pm". */
  kickoff?: string;
  /** Path of the head-to-head page, which carries the full statistics. */
  h2hPath?: string;
  /** Team badge paths, in home / away order. */
  logos?: [string, string];
  keyStats?: FootyStatsKeyStats;
  /** Filled in by the statistics pass below. */
  matchStats?: FootyStatsMatchStats;
}

/** `"27th September at 07:45pm"` -> `YYYY-MM-DDTHH:MM`. */
function parseCardDate(text: string): string | undefined {
  const parts = parseTimeAndNamedDate(text);
  return parts ? `${parts.date}T${parts.time}` : undefined;
}

/**
 * Reads one market card.
 *
 * The card repeats the same facts in three places - the collapsed header, the
 * expanded `matchData` list and the `betKeyStats` table - and they do not agree
 * on wording. The expanded list is read for the date and the competition, and
 * the stat table for the numbers, because an earlier version read the
 * competition from the trophy icon and stored it as a win percentage.
 */
function readCard($: CheerioAPI, $card: ReturnType<CheerioAPI>): FootyStatsPrediction | null {
  const header = $card.find(".betHeader").first();
  if (!header.length) return null;

  const market = header.find("span.market").first().text().replace(/\s+/g, " ").trim();
  // "Germany vs Greece" is a bare text node after the market span, so the span
  // is removed rather than read.
  const teams = header
    .find(".betHeaderTitle")
    .first()
    .clone()
    .find("span")
    .remove()
    .end()
    .text()
    .replace(/\s+/g, " ")
    .trim();

  const odds = header.find(".betHeaderMeta").first().text().replace(/\s+/g, " ").trim();

  if (!teams || !odds) return null;

  const [homeTeam, awayTeam] = teams.includes(" vs ") ? teams.split(" vs ") : teams.split(" - ");
  if (!homeTeam?.trim() || !awayTeam?.trim()) return null;

  const league = $card.find("li:has(i.fa-trophy) .data").first().text().replace(/\s+/g, " ").trim();
  const dateText = $card.find("li:has(i.fa-calendar) .data").first().text().replace(/\s+/g, " ").trim();

  const h2hPath = $card.find("a[href*='h2h-stats']").first().attr("href");
  const logos = $card
    .find(".betKeyStats [data-img]")
    .map((_, el) => $(el).attr("data-img") ?? "")
    .get()
    .filter(Boolean) as [string, string];

  // "Key Stats (Home vs Away)" - two cells per row, the second marked when it
  // is the better of the pair.
  const statRow = (title: string) => {
    const $row = $card
      .find(".betKeyStats .statWrapper")
      .filter((_, el) => $(el).find(".statTitle").first().text().trim() === title)
      .first();
    if (!$row.length) return undefined;
    const home = $row.find(".statData").eq(0).text().trim();
    const away = $row.find(".statData").eq(1).text().trim();
    if (!home && !away) return undefined;
    return { home: home || undefined, away: away || undefined };
  };

  const winPercentage = statRow("Win Percentage");
  const pointsPerGame = statRow("Points Per Game");
  const averageGoalsScored = statRow("AVG Goals Scored");
  const keyStats =
    winPercentage || pointsPerGame || averageGoalsScored
      ? {
          winPercentage: winPercentage ?? {},
          pointsPerGame: pointsPerGame ?? {},
          averageGoalsScored: averageGoalsScored ?? {},
        }
      : undefined;

  return {
    homeTeam: homeTeam.trim(),
    awayTeam: awayTeam.trim(),
    market: market || "",
    odds,
    league,
    kickoff: dateText ? parseCardDate(dateText) : undefined,
    h2hPath: h2hPath ? h2hPath.replace(/^https?:\/\/[^/]+/, "") : undefined,
    logos: logos.length === 2 ? logos : undefined,
    keyStats,
  };
}

/**
 * Scrapes the FootyStats predictions page, then follows each card's "View H2H
 * Stats" link for the full statistics of that pair.
 *
 * The list page alone gives the market, the price, the competition, the kickoff
 * and a three-row key-stat table. The head-to-head page is where form, the
 * previous meetings, goals per match and the over/under/BTTS rates live, so the
 * two are merged here and stored on the one fixture.
 */
export async function scrapeFootyStatsPredictions(): Promise<{
  matched: number;
  totalScraped: number;
  statsPages: number;
}> {
  await ensureAliasMap();

  console.log("[footystats] Proqnozlar səhifəsi oxunur: /predictions ...");
  const { $ } = await fetchCheerio(`${BASE}/predictions`, { cache: true });
  if (!$) {
    return { matched: 0, totalScraped: 0, statsPages: 0 };
  }

  const items: FootyStatsPrediction[] = [];
  $("div.betWrapper").each((_, card) => {
    const item = readCard($, $(card));
    if (item) items.push(item);
  });

  console.log(`[footystats] ${items.length} proqnoz tapıldı.`);

  /* ---- the statistics pass ------------------------------------------- *
   * One page per distinct match, not per card: the same fixture often carries
   * several markets, and the H2H page is the same for all of them.          */
  const byPath = new Map<string, FootyStatsMatchStats>();
  const paths = [...new Set(items.map((i) => i.h2hPath).filter((p): p is string => !!p))];

  if (paths.length) {
    console.log(`[footystats] ${paths.length} H2H səhifəsi oxunur...`);
    await pool(
      paths,
      async (path) => {
        try {
          const page = await fetchCheerio(`${BASE}${path}`, { cache: true });
          if (!page.$) return;
          const stats = readFootyStatsMatchStats(page.$);
          // A page that produced neither form nor a rate is an error page or a
          // layout change, and storing it would show an empty statistics block.
          if (stats.form.home.overall || stats.h2h.matches || stats.rates.over25.home) {
            byPath.set(path, stats);
          }
        } catch {
          // One unreachable page must not stop the rest.
        }
      },
      // FootyStats answers 429 after a burst, so this pass runs one page at a
      // time and leans on the per-host delay rather than on throughput.
      { concurrency: 1 },
    );
  }
  console.log(`[footystats] ${byPath.size} H2H səhifəsindən statistika oxundu.`);

  // Attached before the sync, because that is what writes the field.
  for (const item of items) {
    if (item.h2hPath) item.matchStats = byPath.get(item.h2hPath);
  }

  const result = await syncScrapedMatches(items, {
    label: "footystats",
    predictionField: "predictions.footystats_stats",
    // Every card carries a kickoff and a competition now, so a match the other
    // sources have not listed yet can still be created rather than lost.
    createMissing: true,
    toleranceDays: 2,
    buildPrediction: (p) => ({
      market: p.market,
      odds: p.odds,
      league: p.league,
      kickoff: p.kickoff,
      link: p.h2hPath,
      logos: p.logos,
      ...(p.keyStats ? { key_stats: p.keyStats } : {}),
      ...(p.matchStats ? { match_stats: p.matchStats } : {}),
    }),
    map: (p) => ({
      homeTeam: p.homeTeam,
      awayTeam: p.awayTeam,
      kickoff: p.kickoff,
      leagueName: p.league,
      extra: p.h2hPath ? { footystats_link: `${BASE}${p.h2hPath}` } : undefined,
    }),
  });

  return {
    matched: result.matched,
    totalScraped: result.totalScraped,
    statsPages: byPath.size,
  };
}
