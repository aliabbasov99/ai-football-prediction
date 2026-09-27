/**
 * Runs the WinComparator prediction crawl end to end: one request per league
 * page, team matching and the database write.
 *
 * The league list comes from the index page, so this never writes to
 * leaguesConfig.
 *
 *   npx tsx src/cli/probe_wc_crawl.ts [maxLeagues]
 */
import { scrapeWinComparatorPredictions } from "../scraper/wincomparatorCrawler";
import { collections, close, connect } from "../db";

async function main() {
  await connect();

  // 0 means every league the index page lists.
  const limit = Number(process.argv[2] ?? 0);

  const t0 = Date.now();
  const stats = await scrapeWinComparatorPredictions({ limit });
  console.log(`\n[probe] cemi ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${JSON.stringify(stats)}`);

  const written = await collections.fixtures
    .find({ "predictions.wincomparator_stats": { $exists: true } })
    .limit(6)
    .toArray();
  console.log(`\n--- yazilan fixture nümunə (${written.length}) ---`);
  for (const f of written) {
    console.log(
      `  ${String(f.home_team).padEnd(24)} vs ${String(f.away_team).padEnd(24)} ` +
        JSON.stringify(f.predictions?.wincomparator_stats),
    );
  }

  await close();
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
