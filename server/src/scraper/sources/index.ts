import { discoverFootyStatsLeagues, discoverFootyStatsTeams } from "./footystats";
import { discoverSportsGamblerLeagues } from "./sportsgambler";
import { discoverOddslotLeagues } from "./oddslot";
import { discoverMisliLeagues } from "./misli";
import { discoverBetimateLeagues } from "./betimate";
import { discoverWinComparatorLeagues } from "./wincomparator";
import type { LeagueHit } from "./types";

export type SourceName =
  | "footystats"
  | "sportsgambler"
  | "oddslot"
  | "misli"
  | "betimate"
  | "wincomparator";

export const ALL_SOURCES: SourceName[] = [
  "footystats",
  "sportsgambler",
  "oddslot",
  "misli",
  "betimate",
  "wincomparator",
];

/** Sources that answer to a plain HTTP client and therefore work on Vercel. */
export const BROWSER_FREE_SOURCES: SourceName[] = [
  "footystats",
  "sportsgambler",
  "oddslot",
  "misli",
];

export interface DiscoverOptions {
  countries?: readonly string[];
}

type DiscoverFn = (options?: DiscoverOptions) => Promise<LeagueHit[]>;

const ADAPTERS: Record<SourceName, DiscoverFn> = {
  footystats: (o) => discoverFootyStatsLeagues(o?.countries),
  sportsgambler: () => discoverSportsGamblerLeagues(),
  oddslot: (o) => discoverOddslotLeagues(o?.countries),
  misli: () => discoverMisliLeagues(),
  betimate: () => discoverBetimateLeagues(),
  wincomparator: () => discoverWinComparatorLeagues(),
};

export async function discover(
  source: SourceName,
  options: DiscoverOptions = {},
): Promise<LeagueHit[]> {
  try {
    return await ADAPTERS[source](options);
  } catch (error) {
    // One broken source must not abort the whole discovery run.
    console.log(`[${source}] xeta: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
}

export { discoverFootyStatsLeagues, discoverFootyStatsTeams };
export * from "./types";
