import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createHash, timingSafeEqual } from "node:crypto";
import { bootstrap } from "../src/index";
import { collections } from "../src/db";
import { readPipeline } from "../src/pipeline/state";
import { ALL_SOURCES, BROWSER_FREE_SOURCES } from "../src/scraper/sources";
import { crawl, applyToMongo } from "../src/scraper/engine";
import { scrapeGamesAndStandings } from "../src/scraper/games";
import { scrapeOddslotPredictions } from "../src/scraper/oddslotCrawler";
import { scrapeSportsGamblerPredictions } from "../src/scraper/sportsgamblerCrawler";
import { scrapeMisliOdds } from "../src/scraper/misliCrawler";
import { scrapeFootyStatsPredictions } from "../src/scraper/footystatsCrawler";
import { impersonationAvailable } from "../src/scraper/http";

/**
 * 12-Hour Vercel Cron Job
 *
 * Runs automatically every 12 hours via Vercel Crons:
 * 1. Crawls leagues & updates team aliases
 * 2. Crawls league standings & upcoming match fixtures
 * 3. Crawls prediction odds (Oddslot, SportsGambler, Misli, FootyStats)
 * 4. Records run metrics in MongoDB
 */
function authorized(req: VercelRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true; // Unset => open in local/hobby
  const provided = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(provided);
  const b = Buffer.from(secret);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!authorized(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }

  await bootstrap();
  const state = await readPipeline();
  if (state.is_running) {
    res.status(200).json({ status: "skipped", reason: "a run is already in progress" });
    return;
  }

  const started = Date.now();
  console.log("[cron] 12 saatlıq avtomatik crawling başladı...");

  try {
    // 1. Crawl leagues and build team aliases
    const sources = (await impersonationAvailable())
      ? [...ALL_SOURCES]
      : [...BROWSER_FREE_SOURCES];
    const crawlRes = await crawl({ sources, noTeams: false });
    const leagueStats = await applyToMongo(crawlRes.leagues);

    // 2. Crawl games and standings
    const gameStats = await scrapeGamesAndStandings();

    // 3. Crawl prediction odds & percentages
    const oddslotStats = await scrapeOddslotPredictions();
    const sgStats = await scrapeSportsGamblerPredictions();
    const misliStats = await scrapeMisliOdds();
    const fsPredStats = await scrapeFootyStatsPredictions();

    const durationSec = Math.round((Date.now() - started) / 1000);
    const summary = {
      ran_at: new Date().toISOString(),
      duration_seconds: durationSec,
      leagues_found: crawlRes.leagues.length,
      league_stats: leagueStats,
      game_stats: gameStats,
      oddslot_stats: oddslotStats,
      sportsgambler_stats: sgStats,
      misli_stats: misliStats,
      footystats_predictions_stats: fsPredStats,
      request_id:
        req.headers["x-vercel-id"] ??
        createHash("sha1").update(String(started)).digest("hex"),
    };

    await collections.pipelineRuns.updateOne(
      { _id: "last_cron" },
      { $set: summary },
      { upsert: true },
    );

    console.log(`[cron] 12 saatlıq crawling tamamlandı (${durationSec}s)`);
    res.status(200).json({ status: "ok", summary });
  } catch (error: any) {
    console.error("[cron] Xəta:", error);
    res.status(500).json({ status: "error", message: error?.message || String(error) });
  }
}
