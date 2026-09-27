/**
 * misli.az public API client.
 *
 * misli.az is a Nuxt SPA. The bulletin page returns a ~5 KB shell with no
 * markup at all (zero `class` attributes, no odds), which is why the previous
 * CSS-selector scraper reported "0 oyun" on every run. A headless browser
 * does render the page, but the list is virtualised so only ~22 rows exist in
 * the DOM at a time while the API serves all of them.
 *
 * The SPA itself calls `apivx.misli.az` over plain unauthenticated HTTP, so
 * the same data is available directly:
 *
 *   GET /api/web/v1/sportsbook/event/0?sportType=SOCCER&betType=PRE_EVENT
 *     -> every pre-match football event with its odds, ~530 KB of JSON
 *   GET /api/web/v1/sportsbook/left-menu?type=PRE_EVENT
 *     -> the country/tournament tree
 *
 * The API is not behind Cloudflare's challenge, so no TLS impersonation is
 * needed either.
 */
import { fetchPage } from "./http";

const API = "https://apivx.misli.az/api/web/v1";

const HEADERS = {
  Accept: "application/json, text/plain, */*",
  "X-Domain-Type": "MISLI",
  "channel-type": "WEB",
  "Accept-Language": "az,en;q=0.8",
  Referer: "https://www.misli.az/idman-novleri/futbol",
  Origin: "https://www.misli.az",
};

export interface MisliOutcome {
  /** outcome number, see the market contract in `fetchMisliEvents` */
  on: number;
  /** Azerbaijani label, e.g. "Bərabərlik" */
  n: string;
  /** current odds */
  od?: number;
  /** previous odds */
  lodd?: number;
}

export interface MisliMarket {
  t: number;
  s: number;
  /** human name, e.g. "Oyun Nəticəsi 1X2" */
  n: string;
  /** market status, "OPEN" when the market is accepting bets */
  st?: string;
  /** over/under line, e.g. "2.5" */
  ov?: string;
  o: MisliOutcome[];
}

export interface MisliEvent {
  i: number;
  /** kickoff, epoch milliseconds */
  d: number;
  /** event status, e.g. "CLOSED" */
  s: string;
  /** participants: [home, away] */
  p: Array<{ i: number; n: string }>;
  /** tournament id */
  t: number;
  /** country code */
  ct: string;
  m: MisliMarket[];
}

export interface MisliLeagueNode {
  /** id */
  i: number;
  /** name */
  n: string;
  /** slug */
  s: string;
  /** tournament id (leaves) */
  t?: number;
  /** children: countries on the top level, tournaments below them */
  c?: MisliLeagueNode[];
}

export interface MisliMarketContract {
  type: number;
  subType: number;
  name: string;
  outComeNames: Array<{ no: number; name: string }>;
}

/** Market type/subtype pairs, as documented by the API's own `h` map. */
export const MISLI_MARKETS = {
  /** Oyun Nəticəsi 1X2 - outcomes 1 home, 2 draw, 3 away */
  result: { t: 1, s: 1 },
  /** Cüt Şans - outcomes 1 "1X", 2 "12", 3 "X2" */
  doubleChance: { t: 2, s: 92 },
  /** Alt/Üst - outcome 1 under, 2 over, line in `ov` */
  overUnder: { t: 2, s: 785 },
  /** Hər iki komanda qol vuracaq - outcome 1 yes, 2 no */
  btts: { t: 2, s: 89 },
} as const;

async function getJson<T>(path: string): Promise<T | null> {
  const url = `${API}/${path}`;
  const res = await fetchPage(url, { headers: HEADERS, cache: true, timeoutMs: 60_000 });
  if (!res.ok || !res.html) return null;
  try {
    const parsed = JSON.parse(res.html) as { success?: boolean; data?: T };
    return parsed.success ? (parsed.data ?? null) : null;
  } catch {
    return null;
  }
}

export interface MisliBulletin {
  events: MisliEvent[];
  contracts: MisliMarketContract[];
}

/**
 * Every pre-match football event with its odds, in one request.
 *
 * The second element of the response is the market contract: it maps
 * `"<type>-<subtype>"` to the outcome numbers, so it is the authoritative
 * source for reading odds out of an event.
 */
export async function fetchMisliEvents(
  betType: "PRE_EVENT" | "LIVE" = "PRE_EVENT",
): Promise<MisliBulletin | null> {
  const data = await getJson<{
    h?: Record<string, { type: number; subType: number; name: string; template?: { outComeNames?: Array<{ no: number; name: string }> } }>;
    e?: MisliEvent[];
  }>(`sportsbook/event/0?sportType=SOCCER&betType=${betType}`);

  if (!data?.e?.length) return null;

  const contracts: MisliMarketContract[] = Object.values(data.h ?? {}).map((h) => ({
    type: h.type,
    subType: h.subType,
    name: h.name,
    outComeNames: h.template?.outComeNames ?? [],
  }));

  return { events: data.e, contracts };
}

/** The country -> tournament tree of everything currently on the board. */
export async function fetchMisliLeagueTree(): Promise<MisliLeagueNode[] | null> {
  return getJson<MisliLeagueNode[]>("sportsbook/left-menu?type=PRE_EVENT");
}

/**
 * Flattens the league tree to one entry per tournament.
 *
 * The top level is sports (Futbol), then countries, then the competitions.
 */
export function flattenLeagueTree(nodes: MisliLeagueNode[]): MisliLeagueNode[] {
  const out: MisliLeagueNode[] = [];
  const walk = (list: MisliLeagueNode[]) => {
    for (const node of list) {
      if (node.t && node.s) out.push(node);
      if (node.c?.length) walk(node.c);
    }
  };
  walk(nodes);
  return out;
}
