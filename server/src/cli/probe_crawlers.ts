/**
 * Runs every prediction crawler once and reports how long each takes and how
 * much it found, so the timing and coverage fixes can be confirmed together.
 *
 * WinComparator is capped by default because it lists 253 leagues; pass a
 * number to widen or narrow that.
 *
 *   npx tsx src/cli/probe_crawlers.ts [wincomparatorLeagueLimit]
 */
import { close, connect } from "../db";
import { scrapeMisliOdds } from "../scraper/misliCrawler";
import { scrapeOddslotPredictions } from "../scraper/oddslotCrawler";
import { scrapeSportsGamblerPredictions } from "../scraper/sportsgamblerCrawler";
import { scrapeFootyStatsPredictions } from "../scraper/footystatsCrawler";
import { scrapeWinComparatorPredictions } from "../scraper/wincomparatorCrawler";

async function time(label: string, run: () => Promise<{ matched: number; totalScraped: number }>) {
  const t0 = Date.now();
  try {
    const r = await run();
    console.log(`${label}: ${r.matched}/${r.totalScraped} uyusdu, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } catch (e) {
    console.log(`${label}: XETA ${(e as Error).message}`);
  }
}

async function main() {
  await connect();
  // 12 leagues is enough to prove the extractor without a 70-second crawl.
  const wcLimit = Number(process.argv[2] ?? 12);

  await time("[misli]", scrapeMisliOdds);
  await time("[oddslot]", scrapeOddslotPredictions);
  await time("[wincomparator]", () => scrapeWinComparatorPredictions({ limit: wcLimit }));
  await time("[sportsgambler]", scrapeSportsGamblerPredictions);
  await time("[footystats]", scrapeFootyStatsPredictions);
  await close();
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
