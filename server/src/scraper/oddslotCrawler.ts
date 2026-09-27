import { ensureAliasMap } from "./alias";
import { syncScrapedMatches } from "./fixtureSync";
import { fetchCheerio } from "./http";

export interface OddslotMatchData {
  homeTeam: string;
  awayTeam: string;
  homePercent: string;
  awayPercent: string;
  /** league slug from the row href, e.g. "canadian-premier-league" */
  league?: string;
  /** match date as it appears in the href, e.g. "27-sep-2026" */
  date?: string;
}

/**
 * Scrapes 1X2 win chance percentages from Oddslot.com for today and tomorrow.
 */
export async function scrapeOddslotPredictions(): Promise<{ matched: number; totalScraped: number }> {
  await ensureAliasMap();

  const days = ["today", "tomorrow"];
  const scrapedMatches: OddslotMatchData[] = [];

  for (const day of days) {
    const url = `https://oddslot.com/odds/?day=${day}`;
    console.log(`[oddslot] ${day} üçün əmsallar oxunur...`);
    const { $ } = await fetchCheerio(url, { cache: true });
    if (!$) continue;

    $("div.odds-match").each((_, matchDiv) => {
      const $m = $(matchDiv);

      // The team <a> holds an <img> plus a `.conf-tip` tooltip whose text is
      // the market label ("DOUBLE CHANCE", "FAVOURITE", stars). Selecting any
      // descendant span concatenated that onto the name, which is why the
      // step reported 445 scraped matches but matched nothing. The real name
      // is the first direct span that is not a tooltip.
      const homeTeam = $m.find("a.odds-match__team--home > span:not(.conf-tip)").first().text().trim();
      const awayTeam = $m.find("a.odds-match__team--away > span:not(.conf-tip)").first().text().trim();
      if (!homeTeam || !awayTeam) return;

      // The row href carries the league, both team slugs and the date.
      const href = $m.find("a.odds-match__team--home").attr("href") ?? "";
      const link = /^\/football\/match\/([^/]+)\/([^/]+)\/([^/]+)\/(\d{2}-[a-z]{3}-\d{4})/.exec(href);

      const chances = $m.find("span.odds-match__chance");
      const homePercent = chances.eq(0).text().replace("%", "").trim();
      const awayPercent = chances.eq(1).text().replace("%", "").trim();

      scrapedMatches.push({
        homeTeam,
        awayTeam,
        homePercent,
        awayPercent,
        league: link ? link[1] : undefined,
        date: link ? link[4] : undefined,
      });
    });
  }

  console.log(`[oddslot] ${scrapedMatches.length} oyun tapıldı. DB ilə uyğunlaşdırılır...`);

  const result = await syncScrapedMatches(scrapedMatches, {
    label: "oddslot",
    predictionField: "predictions.oddslot_stats",
    buildPrediction: (m) => ({
      home_percent: m.homePercent,
      away_percent: m.awayPercent,
    }),
    map: (m) => ({
      homeTeam: m.homeTeam,
      awayTeam: m.awayTeam,
      kickoff: m.date,
      leagueName: m.league ? titleCaseSlug(m.league) : undefined,
    }),
  });

  return { matched: result.matched + result.created, totalScraped: result.totalScraped };
}

/** "canadian-premier-league" -> "Canadian Premier League". */
function titleCaseSlug(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
