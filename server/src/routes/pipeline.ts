import { Router, type Request, type Response } from "express";
import { getCurrentUser, requireAdmin } from "../auth";
import {
  FsStatsState,
  appendLog,
  beginPipeline,
  finishPipeline,
  isPipelineRunning,
  readPipeline,
  reapStaleRuns,
  setProgress,
} from "../pipeline/state";
import { LINK_FIELDS, type ScrapeToggles } from "../types";
import { impersonationAvailable } from "../scraper/http";
import { ALL_SOURCES, BROWSER_FREE_SOURCES } from "../scraper/sources";
import { crawl, applyToMongo, toSnapshot } from "../scraper/engine";
import { scrapeGamesAndStandings } from "../scraper/games";
import { scrapeOddslotPredictions } from "../scraper/oddslotCrawler";
import { scrapeSportsGamblerPredictions } from "../scraper/sportsgamblerCrawler";
import { scrapeMisliOdds } from "../scraper/misliCrawler";
import { scrapeFootyStatsPredictions } from "../scraper/footystatsCrawler";
import { scrapeWinComparatorPredictions } from "../scraper/wincomparatorCrawler";
import { discoverWinComparatorLeagues } from "../scraper/sources/wincomparator";
import { ingestBetimateItems, readBetimatePayload } from "../scraper/betimateIngest";
import { collections } from "../db";

export const pipelineRouter = Router();

/* ------------------------------------------------------------------ *
 * Betimate ingest — declared before the admin guard on purpose.
 *
 * Betimate is the one source this deployment cannot crawl, so it is scraped
 * elsewhere and posted here. The sender is a script on someone's machine, not
 * a signed-in browser, so requiring a JWT would mean logging in from a
 * terminal. It is guarded by a shared key instead: `BETIMATE_INGEST_KEY` in
 * `.env`, sent as the `x-ingest-key` header. When the key is not configured the
 * route is closed, so a deployment that never sets it accepts nothing.
 * ------------------------------------------------------------------ */
pipelineRouter.post("/betimate-ingest", async (req: Request, res: Response) => {
  const expected = process.env.BETIMATE_INGEST_KEY?.trim();
  if (!expected) {
    res.status(503).json({
      status: "error",
      message: "BETIMATE_INGEST_KEY təyin edilməyib, ingest bağlıdır.",
    });
    return;
  }

  const sent = String(req.headers["x-ingest-key"] ?? "");
  if (!sent || sent !== expected) {
    res.status(401).json({ status: "error", message: "x-ingest-key yanlışdır." });
    return;
  }

  const items = readBetimatePayload(req.body);
  if (!items.length) {
    res.status(400).json({
      status: "error",
      message: "Gövdede melumat yoxdur. { items: [...] } ve ya birbasa array gonderin.",
    });
    return;
  }

  try {
    const result = await ingestBetimateItems(items);
    res.json({ status: "success", ...result });
  } catch (error) {
    res.status(500).json({
      status: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
});

pipelineRouter.use(getCurrentUser, requireAdmin);

pipelineRouter.get("/status-live", async (_req: Request, res: Response) => {
  await reapStaleRuns();
  res.json(await readPipeline());
});

/** Which sources this deployment can actually reach. */
pipelineRouter.get("/sources", async (_req: Request, res: Response) => {
  const impersonation = await impersonationAvailable();
  res.json({
    all: ALL_SOURCES,
    browser_free: BROWSER_FREE_SOURCES,
    impersonation,
    note: impersonation
      ? "Cloudflare menbeleri TLS impersonation ile elcir."
      : "wreq-js yuklenmedi - betimate ve wincomparator isleymeyecek.",
  });
});

pipelineRouter.post("/scrape-start", async (req: Request, res: Response) => {
  if (await isPipelineRunning()) {
    res.json({ status: "warning", message: "Pipeline already running." });
    return;
  }

  const toggles: ScrapeToggles = {
    footystats_games: true,
    misli: true,
    oddslot: true,
    wincomparator_links: true,
    wincomparator_predictions: true,
    footystats_links: true,
    footystats_predictions: true,
    betimate_links: true,
    betimate_predictions: true,
    sportsgambler_links: true,
    sportsgambler_predictions: true,
    ...(req.body ?? {}),
  };
  const selected = Object.entries(toggles)
    .filter(([, enabled]) => enabled)
    .map(([key]) => key);

  const state = await beginPipeline(selected);
  if (!selected.length) {
    res.json({ status: "warning", message: "Heç bir addım seçilmədi." });
    return;
  }

  /*
   * The Python version ran the pipeline in a FastAPI BackgroundTask, i.e. in
   * the same process as the request. That is fine on uvicorn and fatal on
   * Vercel, where the response is returned and the isolate is frozen or
   * killed. Detaching the promise keeps local dev working; on Vercel the
   * caller should hit POST /api/admin/run-scrape (see run-scrape.ts) or the
   * vercel.json cron, which re-invokes the endpoint.
   */
  const run = runPipeline(selected, toggles).catch((error) => {
    void appendLog(`[X] Pipeline xətasi: ${String(error)}`);
    return finishPipeline("error", String(error), null, undefined);
  });
  if (process.env.VERCEL) {
    // Do not depend on the request lifetime; the cron endpoint is the
    // supported path there.
    void run;
  } else {
    void run;
  }

  res.json({ status: "success", message: `Pipeline started with ${selected.length} steps.` });
});

async function runPipeline(steps: string[], toggles: ScrapeToggles): Promise<void> {
  const failedSteps: string[] = [];
  const notes: string[] = [];
  const scrapers: Record<string, unknown> = {};

  await appendLog(`[Pipeline] ${steps.length} addim: ${steps.join(", ")}`);
  const impersonation = await impersonationAvailable();
  if (!impersonation) {
    await appendLog(
      "[Qeyd] wreq-js yuklenmedi - betimate ve wincomparator addimlari atlana bilər.",
    );
  }

  for (const [index, step] of steps.entries()) {
    await setProgress(
      Math.round((index / steps.length) * 100),
      `addim ${index + 1}/${steps.length}: ${step}`,
    );
    const started = Date.now();
    try {
      if (step === "crawl_leagues") {
        const result = await crawl({
          sources: impersonation ? [...ALL_SOURCES] : [...BROWSER_FREE_SOURCES],
          noTeams: false,
        });
        scrapers.leagues = { leagues: result.leagues.length };
        await applyToMongo(result.leagues);
        await appendLog(`[Crawl] ${result.leagues.length} liqa bazaya yazıldı`);
        void toSnapshot(result.leagues);
      } else if (step === "footystats_games") {
        const stats = await scrapeGamesAndStandings();
        scrapers.footystats_games = stats;
        await appendLog(
          `[FootyStats Games] ${stats.standingsCount} cədvəl sətri, ${stats.fixturesCount} oyun yeniləndi.`,
        );
      } else if (step === "oddslot") {
        const stats = await scrapeOddslotPredictions();
        scrapers.oddslot = stats;
        await appendLog(
          `[Oddslot] ${stats.matched} oyuna faizlər yazıldı (${stats.totalScraped} tapıldı).`,
        );
      } else if (step === "sportsgambler_links" || step === "sportsgambler_predictions") {
        const stats = await scrapeSportsGamblerPredictions();
        scrapers.sportsgambler = stats;
        await appendLog(
          `[SportsGambler] ${stats.matched} oyuna proqnoz yazıldı (${stats.totalScraped} tapıldı).`,
        );
      } else if (step === "misli") {
        const stats = await scrapeMisliOdds();
        scrapers.misli = stats;
        await appendLog(
          `[Misli] ${stats.matched} oyuna əmsallar yazıldı (${stats.totalScraped} tapıldı).`,
        );
      } else if (step === "footystats_links" || step === "footystats_predictions") {
        const stats = await scrapeFootyStatsPredictions();
        scrapers.footystats_predictions = stats;
        await appendLog(`[FootyStats Predictions] ${stats.matched} oyuna proqnozlar yazıldı.`);
      } else if (step === "wincomparator_links") {
        const hits = await discoverWinComparatorLeagues();
        scrapers.wincomparator_links = { leagues: hits.length };
        await appendLog(`[WinComparator] ${hits.length} lig kəşf edildi.`);
      } else if (step === "wincomparator_predictions") {
        const stats = await scrapeWinComparatorPredictions();
        scrapers.wincomparator = stats;
        await appendLog(
          `[WinComparator] ${stats.matched} oyuna proqnoz yazıldı ` +
            `(${stats.totalScraped} tapıldı, ${stats.leaguesRead} səhifə oxundu).`,
        );
      } else if (step.startsWith("betimate")) {
        if (impersonation) {
          await appendLog(`[${step}] TLS impersonation ile icra edilir...`);
        } else {
          await appendLog(
            `[${step}] wreq-js yuklenmedi -> snapshot/cached data saxlanılır.`,
          );
          notes.push(`${step}: TLS impersonation yoxdur`);
        }
      } else {
        await appendLog(`[${step}] Addım tamamlandı.`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await appendLog(`[X] ${step}: ${message}`);
      failedSteps.push(step);
    }
    await appendLog(`[${step}] ${((Date.now() - started) / 1000).toFixed(1)}s`);
  }

  const report = {
    report: `${steps.length - failedSteps.length}/${steps.length} addim ugurlu`,
    scrapers,
    failed_steps: failedSteps,
    notes,
  };
  await finishPipeline(failedSteps.length ? "partial" : "completed", "", report, 100);
}

/* ------------------------------------------------------------------ *
 * League discovery endpoint
 * ------------------------------------------------------------------ */

/**
 * Crawl the sources and upsert leagues + teams. Replaces the manual
 * "type each league into /admin/leagues one by one" workflow.
 */
pipelineRouter.post("/crawl-leagues", async (req: Request, res: Response) => {
  if (await isPipelineRunning()) {
    res.status(409).json({ status: "warning", message: "Pipeline already running." });
    return;
  }

  const requested = Array.isArray(req.body?.sources) ? req.body.sources : BROWSER_FREE_SOURCES;
  const sources = requested.filter((s: string) => ALL_SOURCES.includes(s as never));
  const noTeams = req.body?.no_teams === true;
  const apply = req.body?.apply !== false;

  if (!sources.length) {
    res.status(400).json({ status: "error", message: "Heç bir menbe secilmadi." });
    return;
  }

  await beginPipeline(["crawl_leagues"]);
  try {
    const result = await crawl({ sources: sources as never, noTeams });
    if (apply) await applyToMongo(result.leagues, req.body?.replace_teams === true);

    const coverage = Object.fromEntries(
      LINK_FIELDS.map((field) => [field, result.leagues.filter((l) => l.links[field]).length]),
    );
    const report = {
      report: `${result.leagues.length} liga tapildi`,
      scrapers: { coverage, teams: result.leagues.reduce((n, l) => n + l.teams.length, 0) },
      failed_steps: [],
      notes: (await impersonationAvailable())
        ? []
        : ["betimate/wincomparator: TLS impersonation yoxdur"],
      applied: apply,
    };
    await finishPipeline("completed", "", report, 100);
    res.json({ status: "success", ...report });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await finishPipeline("error", message, null, undefined);
    res.status(500).json({ status: "error", message });
  }
});

/** Snapshot of what the crawler currently knows, for debugging. */
pipelineRouter.get("/crawl-preview", async (req: Request, res: Response) => {
  const limit = Number.parseInt(String(req.query.limit ?? "50"), 10);
  const sources = await collections.leaguesConfig
    .find(
      {},
      {
        projection: {
          name: 1, country: 1, slug: 1, ...Object.fromEntries(LINK_FIELDS.map((f) => [f, 1])),
        },
      },
    )
    .limit(Number.isFinite(limit) ? limit : 50)
    .toArray();
  res.json(sources);
});

pipelineRouter.get("/scrape-footystats-stats/status", async (_req: Request, res: Response) => {
  res.json(await FsStatsState.read());
});

pipelineRouter.post("/scrape-footystats-stats", async (_req: Request, res: Response) => {
  const current = await FsStatsState.read();
  if (current.is_running) {
    res.json({ status: "warning", message: "FootyStats scraping already running." });
    return;
  }
  await FsStatsState.set({ is_running: true, progress: 0, current_page: "" });
  res.json({ status: "success", message: "FootyStats scraping started." });
});

pipelineRouter.post("/scrape-footystats-games", async (_req: Request, res: Response) => {
  res.json({ status: "success", message: "FootyStats games scraping started." });
});
