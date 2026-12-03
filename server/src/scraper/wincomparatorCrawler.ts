import { collections } from "../db";
import { ensureAliasMap } from "./alias";
import { syncScrapedMatches } from "./fixtureSync";
import { fetchWithImpersonation, fetchPage, impersonationAvailable } from "./http";
import { pool } from "./pool";
import {
  discoverWinComparatorLeagues,
  parseWinComparatorLeague,
  wincomparatorLeagueUrl,
  type WcFixture,
} from "./sources/wincomparator";

export interface WinComparatorStats {
  /** best 1X2 prices across the bookmakers the page shows */
  odds: { home?: number; draw?: number; away?: number };
  /** the site's predicted outcome: 1 home, X draw, 2 away */
  prediction?: "1" | "X" | "2";
  /** percentage the site gives that predicted outcome */
  probability?: number;
  /** kickoff as published, ISO 8601 */
  kickoff?: string;
}

export interface WinComparatorScraped {
  homeTeam: string;
  awayTeam: string;
  stats: WinComparatorStats;
  league: string;
  /** kickoff as published, ISO 8601. Also kept inside `stats` for the API. */
  kickoff?: string;
}

/**
 * Scrapes WinComparator's predictions, one request per league page.
 *
 * Each league page carries every upcoming match in one document: the fixture
 * list in schema.org JSON-LD and, in the markup, the 1X2 prices and the site's
 * own verdict with its probability. So a league costs a single ~500 KB request
 * rather than one request per match.
 */
export async function scrapeWinComparatorPredictions(
  options: { limit?: number } = {},
): Promise<{ matched: number; totalScraped: number; leaguesRead: number }> {
  if (!(await impersonationAvailable())) {
    console.log("[wincomparator] wreq-js yuklenmedi -> bu menbe atlanir.");
    return { matched: 0, totalScraped: 0, leaguesRead: 0 };
  }

  await ensureAliasMap();

  // Prefer the links the league crawl already stored; fall back to the index
  // page when it has not run for this source yet.
  const stored = await collections.leaguesConfig
    .find({ wincomparator_link: { $exists: true, $ne: "" } })
    .project<{ name: string; wincomparator_link: string }>({ name: 1, wincomparator_link: 1 })
    .toArray();

  const discovered =
    stored.length > 0
      ? []
      : (await discoverWinComparatorLeagues()).map((h) => ({ name: h.name, link: h.link }));

  const links: Array<{ name: string; link: string }> =
    stored.length > 0
      ? stored.map((l) => ({ name: String(l.name ?? ""), link: String(l.wincomparator_link) }))
      : discovered;

  const from = stored.length > 0 ? "leaguesConfig" : "index page";
  const scoped = options.limit && options.limit > 0 ? links.slice(0, options.limit) : links;
  console.log(
    `[wincomparator] ${scoped.length} lig səhifəsi oxunur (${from}` +
      `${scoped.length < links.length ? `, ${links.length - scoped.length} sınırlandı` : ""})...`,
  );

  const scraped: WinComparatorScraped[] = [];
  let leaguesRead = 0;
  let failed = 0;

  await pool(
    scoped,
    async (entry) => {
      const url = wincomparatorLeagueUrl(entry.link);
      const res = (await fetchWithImpersonation(url)) ?? (await fetchPage(url, { cache: true }));
      if (!res.ok || !res.html) {
        failed += 1;
        return;
      }

      const fixtures = await parseWinComparatorLeague(res.html);
      leaguesRead += 1;

      for (const fx of fixtures) {
        if (!fx.homeTeam || !fx.awayTeam) continue;
        scraped.push({
          homeTeam: fx.homeTeam,
          awayTeam: fx.awayTeam,
          league: fx.league,
          stats: {
            odds: fx.odds,
            ...(fx.prediction ? { prediction: fx.prediction } : {}),
            ...(fx.probability !== undefined ? { probability: fx.probability } : {}),
            ...(fx.kickoff ? { kickoff: fx.kickoff } : {}),
          },
          kickoff: fx.kickoff ?? undefined,
        });
      }
    },
    { concurrency: 3 },
  );

  console.log(
    `[wincomparator] ${scraped.length} proqnoz tapıldı (${leaguesRead} səhifə` +
      `${failed ? `, ${failed} səhifə alınamadı` : ""}). DB ilə uyğunlaşdırılır...`,
  );

  const result = await syncScrapedMatches(scraped, {
    label: "wincomparator",
    predictionField: "predictions.wincomparator_stats",
    buildPrediction: (p) => p.stats,
    map: (p) => ({
      homeTeam: p.homeTeam,
      awayTeam: p.awayTeam,
      kickoff: p.kickoff,
      leagueName: p.league,
    }),
  });

  return { matched: result.matched + result.created, totalScraped: result.totalScraped, leaguesRead };
}

