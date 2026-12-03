/**
 * Writes betimate data that was collected outside this app.
 *
 * Betimate cannot be reached from a server: the site answers a Cloudflare
 * `cf_clearance` JavaScript challenge, which no amount of TLS impersonation
 * gets past, because solving it needs script execution and a clean IP. So
 * betimate is the one source that is *not* crawled automatically here. It is
 * scraped by a separate program on a machine that can get through, and that
 * program posts the result to `POST /api/admin/betimate-ingest`.
 *
 * The write goes through the same `syncScrapedMatches` engine as the five
 * sources that are crawled, so a betimate row attaches to the same fixtures
 * and enriches them rather than creating a second copy of a match. The keys
 * below are the contract; anything absent is simply not written, so a partial
 * scrape is still usable.
 */
import { syncScrapedMatches } from "./fixtureSync";

export interface BetimateItem {
  /** Both team names are required - that is what the match is keyed on. */
  home: string;
  away: string;
  /** `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM`. Without it the fixture is matched on names alone. */
  kickoff?: string;
  league?: string;
  /** Betimate match URL, kept so the UI can link out to the original. */
  link?: string;

  homeWin?: string;
  draw?: string;
  awayWin?: string;
  over25?: string;
  under25?: string;
  bttsYes?: string;
  bttsNo?: string;

  /** Betimate's own pick, e.g. "2". */
  prediction?: string;
  /** Share of its confidence, e.g. "61" for 61%. */
  probability?: string;
  /** Percentage split across the three outcomes, when the page shows one. */
  winPct?: { home?: string; draw?: string; away?: string };

  /** Verbatim text, kept so nothing the site states is lost. */
  note?: string;
}

/** Keeps a value only when it is a real number-ish string, so "" never lands. */
function clean(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  const text = String(value).trim();
  return text && text !== "-" ? text : undefined;
}

export interface BetimateIngestResult {
  received: number;
  accepted: number;
  matched: number;
  created: number;
}

/**
 * Accepts rows in any of the three accepted envelopes - a bare array, or an
 * object with an `items` / `data` / `matches` array - because the sending
 * program is written separately and its exact wrapper is not worth failing over.
 */
export function readBetimatePayload(body: unknown): BetimateItem[] {
  if (Array.isArray(body)) return body as BetimateItem[];
  if (body && typeof body === "object") {
    const o = body as Record<string, unknown>;
    for (const key of ["items", "data", "matches", "rows"]) {
      if (Array.isArray(o[key])) return o[key] as BetimateItem[];
    }
  }
  return [];
}

/**
 * Writes betimate rows into the database.
 *
 * Rows without both team names are dropped rather than guessed at: a fixture
 * keyed on one team is worse than a missing one, because it silently becomes
 * its own match.
 */
export async function ingestBetimateItems(items: BetimateItem[]): Promise<BetimateIngestResult> {
  const usable = items
    .map((raw) => {
      const item: BetimateItem = {
        ...raw,
        home: clean(raw.home) ?? "",
        away: clean(raw.away) ?? "",
      };
      return item;
    })
    .filter((item) => item.home && item.away);

  if (!usable.length) {
    return { received: items.length, accepted: 0, matched: 0, created: 0 };
  }

  const result = await syncScrapedMatches(usable, {
    label: "betimate",
    predictionField: "predictions.betimate_stats",
    // Betimate quotes 1X2 and both halves of every two-way market, so it is a
    // good authority on a match that has no fixture yet.
    createMissing: true,
    toleranceDays: 2,
    buildPrediction: (p: BetimateItem) => {
      const stats: Record<string, unknown> = {};

      const set = (key: string, value: unknown) => {
        const v = clean(value);
        if (v) stats[key] = v;
      };

      set("home_win", p.homeWin);
      set("draw", p.draw);
      set("away_win", p.awayWin);
      set("over_2_5", p.over25);
      set("under_2_5", p.under25);
      set("btts_yes", p.bttsYes);
      set("btts_no", p.bttsNo);
      set("prediction", p.prediction);
      set("probability", p.probability);
      set("note", p.note);

      if (p.winPct) {
        const pct = {
          home: clean(p.winPct.home),
          draw: clean(p.winPct.draw),
          away: clean(p.winPct.away),
        };
        if (pct.home || pct.draw || pct.away) stats.win_pct = pct;
      }

      return stats;
    },
    map: (p: BetimateItem) => ({
      homeTeam: p.home,
      awayTeam: p.away,
      kickoff: p.kickoff,
      leagueName: p.league,
      extra: clean(p.link) ? { betimate_link: clean(p.link) } : undefined,
    }),
  });

  return {
    received: items.length,
    accepted: usable.length,
    matched: result.matched,
    created: result.created,
  };
}
