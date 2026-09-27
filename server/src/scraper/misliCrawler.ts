import { ensureAliasMap } from "./alias";
import { syncScrapedMatches } from "./fixtureSync";
import {
  fetchMisliEvents,
  fetchMisliLeagueTree,
  flattenLeagueTree,
  MISLI_MARKETS,
  type MisliEvent,
} from "./misliApi";

export interface MisliOdds {
  home_win?: string;
  draw?: string;
  away_win?: string;
  double_chance?: { "1X": string; "12": string; X2: string };
  over_under?: { under: string; over: string };
  btts?: { yes: string; no: string };
}

export interface MisliMatchItem {
  homeTeam: string;
  awayTeam: string;
  odds: MisliOdds;
  /** kickoff, epoch milliseconds */
  kickoff?: number;
  /** misli tournament id */
  tournamentId?: number;
  /** misli country code, e.g. "BR" */
  country?: string;
  /** competition name, resolved from the misli tournament id */
  leagueName?: string;
}

const fmt = (value: number | undefined): string | undefined =>
  value === undefined ? undefined : String(value);

/**
 * Reads the odds out of one event.
 *
 * The outcome numbers are fixed by the API's own market contract, so this is
 * a direct mapping rather than a guess:
 *   1X2        outcome 1 home, 2 draw, 3 away
 *   Double     outcome 1 "1X", 2 "12", 3 "X2"
 *   Over/Under outcome 1 under, 2 over
 *   BTTS       outcome 1 yes, 2 no
 */
function readOdds(event: MisliEvent): MisliOdds {
  const odds: MisliOdds = {};

  for (const market of event.m ?? []) {
    // Only markets that are still open carry meaningful prices.
    if (market.st && market.st !== "OPEN") continue;

    const byOutcome = new Map<number, string | undefined>();
    for (const outcome of market.o ?? []) byOutcome.set(outcome.on, fmt(outcome.od));

    if (market.t === MISLI_MARKETS.result.t && market.s === MISLI_MARKETS.result.s) {
      odds.home_win = byOutcome.get(1);
      odds.draw = byOutcome.get(2);
      odds.away_win = byOutcome.get(3);
    } else if (
      market.t === MISLI_MARKETS.doubleChance.t &&
      market.s === MISLI_MARKETS.doubleChance.s
    ) {
      const dc = {
        "1X": byOutcome.get(1) ?? "",
        "12": byOutcome.get(2) ?? "",
        X2: byOutcome.get(3) ?? "",
      };
      if (dc["1X"] && dc["12"] && dc.X2) odds.double_chance = dc;
    } else if (
      market.t === MISLI_MARKETS.overUnder.t &&
      market.s === MISLI_MARKETS.overUnder.s
    ) {
      const under = byOutcome.get(1);
      const over = byOutcome.get(2);
      if (under && over) odds.over_under = { under, over };
    } else if (market.t === MISLI_MARKETS.btts.t && market.s === MISLI_MARKETS.btts.s) {
      const yes = byOutcome.get(1);
      const no = byOutcome.get(2);
      if (yes && no) odds.btts = { yes, no };
    }
  }

  return odds;
}

/**
 * Scrapes official odds (1X2, double chance, Over/Under 2.5, BTTS) from Misli.az.
 *
 * Reads the API the SPA itself uses rather than the page markup: misli.az
 * serves the bulletin as a 5 KB client-rendered shell, so the previous
 * selector-based parse could never match anything.
 */
export async function scrapeMisliOdds(): Promise<{ matched: number; totalScraped: number }> {
  await ensureAliasMap();

  const bulletin = await fetchMisliEvents("PRE_EVENT");
  if (!bulletin) {
    console.log("[misli] Bulteni API-dan alina bilmadi.");
    return { matched: 0, totalScraped: 0 };
  }

  // Events carry a numeric tournament id and a country code but no names, so
  // the left-menu tree is read once to turn those ids into a league name. A
  // fixture created from a misli event is otherwise nameless.
  const tournamentNames = await loadTournamentNames();

  const scrapedMatches: MisliMatchItem[] = [];

  for (const event of bulletin.events) {
    const homeTeam = event.p?.[0]?.n?.trim();
    const awayTeam = event.p?.[1]?.n?.trim();
    if (!homeTeam || !awayTeam) continue;

    const odds = readOdds(event);
    if (!Object.keys(odds).length) continue;

    scrapedMatches.push({
      homeTeam,
      awayTeam,
      odds,
      kickoff: event.d,
      tournamentId: event.t,
      country: event.ct,
      leagueName: tournamentNames.get(event.t) ?? (event.ct ? `${event.ct} Soccer` : "Soccer"),
    });
  }

  console.log(
    `[misli] ${scrapedMatches.length}/${bulletin.events.length} oyun üçün əmsallar tapıldı ` +
      `(${bulletin.contracts.length} bazar).`,
  );

  const result = await syncScrapedMatches(scrapedMatches, {
    label: "misli",
    predictionField: "predictions.misli_odds",
    buildPrediction: (m) => m.odds,
  });

  return { matched: result.matched + result.created, totalScraped: result.totalScraped };
}

/**
 * Tournament id -> league name, from the same left-menu tree the site renders.
 *
 * Only a leaf's own `t` is a tournament id. Mapping the node `i` as well
 * looked harmless but is not: `i` on a country node collides with the
 * tournament ids used by unrelated events, and it labelled English
 * non-league fixtures "İsveç" (Sweden).
 */
async function loadTournamentNames(): Promise<Map<number, string>> {
  const tree = await fetchMisliLeagueTree();
  const names = new Map<number, string>();
  if (!tree) return names;

  for (const node of flattenLeagueTree(tree)) {
    if (node.t && node.n) names.set(node.t, node.n);
  }
  return names;
}
