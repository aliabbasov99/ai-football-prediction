import { Router, type Request, type Response } from "express";
import {
  getAllTeamsWithPositions,
  getFootystatsPage,
  getFootystatsPages,
  getLeagueConfigs,
  getLeagues,
  getLiveMatches,
  getPredictions,
  getTeamStats,
  getTeamsForLeague,
  getTeamsStats,
  getTopBottomMatches,
  getTopBottomPredictions,
  getTopBottomTeams,
  clearCache,
} from "../services/dataService";
import { getCurrentUser, requireAdmin } from "../auth";
import { collections, toObjectId } from "../db";

export const publicRouter = Router();

publicRouter.get("/leagues", async (_req: Request, res: Response) => {
  res.json(await getLeagues());
});

publicRouter.get("/leagues/:leagueId/teams", async (req: Request, res: Response) => {
  res.json(await getTeamsStats(req.params.leagueId));
});

publicRouter.get("/teams/:teamId", async (req: Request, res: Response) => {
  const team = await getTeamStats(req.params.teamId);
  if (!team) {
    res.status(404).json({ detail: "Komanda tapilmadi" });
    return;
  }
  res.json(team);
});

publicRouter.get("/top-bottom/teams", async (_req: Request, res: Response) => {
  const { top, bottom } = await getTopBottomTeams();
  res.json({ top_teams: top, bottom_teams: bottom });
});

publicRouter.get("/top-bottom/matches", async (req: Request, res: Response) => {
  const limit = Number.parseInt(String(req.query.limit ?? "100"), 10);
  res.json(await getTopBottomMatches(Number.isFinite(limit) ? limit : 100));
});

/**
 * Proqnoz formatinda top/bottom matclari.
 *
 * /api/predictions ile eyni formadir, ustunde her iki terafin ligue nececi
 * yerde durdugu elave olunur.
 */
publicRouter.get("/top-bottom/predictions", async (req: Request, res: Response) => {
  const num = (key: string, fallback: number) => {
    const parsed = Number.parseInt(String(req.query[key] ?? ""), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };
  res.json(
    await getTopBottomPredictions(num("top_n", 3), num("bottom_n", 3), num("limit", 200)),
  );
});

publicRouter.get("/footystats/pages", async (_req: Request, res: Response) => {
  res.json(await getFootystatsPages());
});

publicRouter.get("/footystats/page/:slug", async (req: Request, res: Response) => {
  const page = await getFootystatsPage(req.params.slug);
  if (!page) {
    res.status(404).json({ detail: "Sehife tapilmadi" });
    return;
  }
  res.json(page);
});

publicRouter.get("/predictions", async (_req: Request, res: Response) => {
  res.json(await getPredictions());
});

publicRouter.get("/matches/live", async (_req: Request, res: Response) => {
  res.json(await getLiveMatches());
});

/* ------------------------------------------------------------------ *
 * Admin
 * ------------------------------------------------------------------ */

export const adminRouter = Router();
adminRouter.use(getCurrentUser, requireAdmin);

adminRouter.get("/leagues", async (_req: Request, res: Response) => {
  res.json(await getLeagueConfigs());
});

adminRouter.post("/leagues", async (req: Request, res: Response) => {
  const { _id, ...data } = req.body ?? {};
  await collections.leaguesConfig.insertOne(data);
  clearCache();
  res.json({ status: "success" });
});

adminRouter.put("/leagues/:id", async (req: Request, res: Response) => {
  const oid = toObjectId(req.params.id);
  const filter = oid ? { _id: oid } : { slug: req.params.id };
  await collections.leaguesConfig.updateOne(filter as any, { $set: req.body });
  clearCache();
  res.json({ status: "success" });
});

adminRouter.delete("/leagues/:id", async (req: Request, res: Response) => {
  const oid = toObjectId(req.params.id);
  const filter = oid ? { _id: oid } : { slug: req.params.id };
  await collections.leaguesConfig.deleteOne(filter as any);
  clearCache();
  res.json({ status: "success" });
});

adminRouter.get("/teams", async (req: Request, res: Response) => {
  const leagueId = String(req.query.league_id ?? "");
  res.json({ teams: await getTeamsForLeague(leagueId) });
});

adminRouter.post("/teams", async (req: Request, res: Response) => {
  await collections.teams.insertOne(req.body);
  res.json({ status: "success" });
});

adminRouter.put("/teams/:id", async (req: Request, res: Response) => {
  const oid = toObjectId(req.params.id);
  if (!oid) {
    res.status(404).json({ detail: "Komanda tapilmadi" });
    return;
  }
  await collections.teams.updateOne({ _id: oid }, { $set: req.body });
  clearCache();
  res.json({ status: "success" });
});

adminRouter.delete("/teams/:id", async (req: Request, res: Response) => {
  const oid = toObjectId(req.params.id);
  if (!oid) {
    res.status(404).json({ detail: "Komanda tapilmadi" });
    return;
  }
  await collections.teams.deleteOne({ _id: oid });
  clearCache();
  res.json({ status: "success" });
});

/** Copy the current standings table into the teams collection. */
adminRouter.post("/teams/sync", async (req: Request, res: Response) => {
  const leagueId = String(req.body?.league_id ?? "");
  if (!leagueId) {
    res.status(400).json({ status: "error", message: "league_id required" });
    return;
  }
  const oid = toObjectId(leagueId);
  const config = await collections.leaguesConfig.findOne(
    (oid ? { _id: oid } : { slug: leagueId }) as any,
  );
  const leagueName = config?.name ?? "";
  if (!leagueName) {
    res.status(404).json({ status: "error", message: "Liga tapilmadi" });
    return;
  }

  const standings = await collections.standings.find({ league_name: leagueName }).toArray();
  let synced = 0;
  for (const s of standings) {
    const name = s.team || s.team_name || "";
    if (!name) continue;
    if (await collections.teams.findOne({ name, league_id: leagueId })) continue;
    await collections.teams.insertOne({
      name,
      league_id: leagueId,
      logo: s.team_logo || "",
      aliases: [],
    } as any);
    synced += 1;
  }
  clearCache();
  res.json({ status: "success", synced });
});

adminRouter.post("/teams/bulk-update", async (req: Request, res: Response) => {
  const leagueId = String(req.body?.league_id ?? "");
  const aliases = (req.body?.aliases ?? {}) as Record<string, string[] | string>;
  const logos = (req.body?.logos ?? {}) as Record<string, string>;
  const notFound: string[] = [];
  let aliasesUpdated = 0;
  let logosUpdated = 0;

  const ensureList = (value: string[] | string): string[] =>
    Array.isArray(value) ? value : typeof value === "string" ? [value] : [];

  for (const name of new Set([...Object.keys(aliases), ...Object.keys(logos)])) {
    let team = await collections.teams.findOne({ name, league_id: leagueId } as any);
    if (!team) {
      team = await collections.teams.findOne({
        name: { $regex: name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" },
        league_id: leagueId,
      } as any);
    }
    if (!team) {
      notFound.push(name);
      continue;
    }
    const update: Record<string, unknown> = {};
    if (name in logos) update.logo = logos[name];
    if (name in aliases) update.aliases = ensureList(aliases[name]);
    if (Object.keys(update).length) {
      await collections.teams.updateOne({ _id: team._id }, { $set: update });
    }
    if (name in logos) logosUpdated += 1;
    if (name in aliases && ensureList(aliases[name]).length) aliasesUpdated += 1;
  }

  clearCache();
  res.json({
    status: "success",
    aliases_updated: aliasesUpdated,
    logos_updated: logosUpdated,
    not_found: notFound,
  });
});

adminRouter.post("/clear-db", async (_req: Request, res: Response) => {
  await Promise.all([
    collections.standings.deleteMany({}),
    collections.fixtures.deleteMany({}),
    collections.matches.deleteMany({}),
    collections.footystatsPages.deleteMany({}),
    collections.footystatsAll.deleteMany({}),
  ]);
  clearCache();
  res.json({ status: "success", message: "Database cleared." });
});

/** Reused by getAllTeamsWithPositions but exposed for diagnostics. */
adminRouter.get("/teams-index", async (_req: Request, res: Response) => {
  res.json(await getAllTeamsWithPositions());
});
