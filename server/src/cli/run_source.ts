/**
 * Runs a single prediction source and prints what it wrote, so one crawler can
 * be iterated on without the rest of the pipeline.
 *
 *   npx tsx src/cli/run_source.ts misli
 *   npx tsx src/cli/run_source.ts sportsgambler
 */
import { close, connect } from "../db";
import { scrapeMisliOdds } from "../scraper/misliCrawler";
import { scrapeOddslotPredictions } from "../scraper/oddslotCrawler";
import { scrapeSportsGamblerPredictions } from "../scraper/sportsgamblerCrawler";
import { scrapeFootyStatsPredictions } from "../scraper/footystatsCrawler";
import { scrapeWinComparatorPredictions } from "../scraper/wincomparatorCrawler";

type Run = () => Promise<unknown>;

// betimate is deliberately absent: this deployment cannot reach it, so it is
// posted to /api/admin/betimate-ingest from a machine that can.
const SOURCES: Record<string, Run> = {
  misli: scrapeMisliOdds,
  oddslot: scrapeOddslotPredictions,
  sportsgambler: scrapeSportsGamblerPredictions,
  footystats: scrapeFootyStatsPredictions,
  wincomparator: () => scrapeWinComparatorPredictions({ limit: 4 }),
};

async function main() {
  const name = (process.argv[2] ?? "").trim().toLowerCase();
  const run = SOURCES[name];

  if (!run) {
    console.error(`naməlum mənbə: "${name}"`);
    console.error(`seçim: ${Object.keys(SOURCES).join(", ")}`);
    await close();
    process.exit(1);
  }

  await connect();
  const t0 = Date.now();
  const result = await run();
  console.log(`\n${name}: ${JSON.stringify(result)}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  await close();
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
