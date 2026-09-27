import { ensureAliasMap } from "./alias";
import { syncScrapedMatches } from "./fixtureSync";
import { fetchCheerio } from "./http";

export interface FootyStatsPrediction {
  homeTeam: string;
  awayTeam: string;
  market: string;
  odds: string;
  win_pct_home?: string;
  win_pct_away?: string;
}

/**
 * Scrapes FootyStats /predictions page for top prediction markets.
 */
export async function scrapeFootyStatsPredictions(): Promise<{ matched: number; totalScraped: number }> {
  await ensureAliasMap();

  const url = "https://footystats.org/predictions";
  console.log(`[footystats] Proqnozlar səhifəsi oxunur: ${url}...`);

  const { $ } = await fetchCheerio(url, { cache: true });
  if (!$) {
    return { matched: 0, totalScraped: 0 };
  }

  const scrapedItems: FootyStatsPrediction[] = [];

  $("div.betWrapper").each((_, bet) => {
    const $bet = $(bet);
    const header = $bet.find("div.betHeader");
    if (!header.length) return;

    const market = header.find("span.market").text().trim();
    const titleDiv = header.find("div.betHeaderTitle");
    const fixtureText = titleDiv.contents().filter((_, el) => el.type === "text").text().trim();

    const metaDiv = header.find("div.betHeaderMeta");
    const oddsVal = metaDiv.text().replace("To Play", "").trim();

    if (!fixtureText || fixtureText.toLowerCase().includes("see more") || !oddsVal) return;

    let homeTeam = "";
    let awayTeam = "";
    if (fixtureText.includes(" vs ")) {
      [homeTeam, awayTeam] = fixtureText.split(" vs ");
    } else if (fixtureText.includes(" - ")) {
      [homeTeam, awayTeam] = fixtureText.split(" - ");
    }

    if (!homeTeam || !awayTeam) return;

    const winHome = $bet.find("li:has(i.fa-trophy)").text().trim();

    scrapedItems.push({
      homeTeam: homeTeam.trim(),
      awayTeam: awayTeam.trim(),
      market,
      odds: oddsVal,
      win_pct_home: winHome || undefined,
    });
  });

  console.log(`[footystats] ${scrapedItems.length} proqnoz tapıldı.`);

  // The predictions page carries no kickoff and no competition, only the market
  // and the price. It enriches fixtures the dated sources created rather than
  // inventing dateless ones.
  const result = await syncScrapedMatches(scrapedItems, {
    label: "footystats",
    predictionField: "predictions.footystats_stats",
    createMissing: false,
    buildPrediction: (p) => ({
      market: p.market,
      odds: p.odds,
      win_pct_home: p.win_pct_home,
    }),
  });

  return { matched: result.matched, totalScraped: result.totalScraped };
}

