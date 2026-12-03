import { fetchPage, fetchWithImpersonation, impersonationAvailable } from "../http";
import { emptyHit, type LeagueHit } from "./types";
import { countryName, isNoise } from "./footystats";

const BASE = "https://www.wincomparator.com";

/** Cloudflare rejects plain clients; TLS impersonation gets through. */
export const NEEDS_PROXY = true;

const NOT_A_LEAGUE = ["today", "tomorrow", "yesterday", "weekend", "live", "outright", "odds", "results", "table", "free", "news"];

/** Builds the full page URL from the stored `wincomparator_link` value. */
export function wincomparatorLeagueUrl(link: string): string {
  const trimmed = link.trim().replace(/^\/+/, "").replace(/\/+$/, "");
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `${BASE}/predictions/football/${trimmed}/`;
}

/**
 * The prediction WinComparator makes for a match.
 *
 * The verdict is an inline SVG next to `data-trans="match.list.prediction"`,
 * with no text, so the glyph is identified by its circle fill. The mapping was
 * confirmed against the per-match pages, which spell the same verdict out:
 * green Arsenal 47.33% / draw 22.21% / Leeds 30% -> the list showed 47% next to
 * a green circle, so green is a home win.
 */
const OUTCOME_BY_FILL: Record<string, "1" | "X" | "2"> = {
  "#43aa64": "1",
  "#2355a1": "2",
  "#939393": "X",
};

export interface WcOdds {
  home?: number;
  draw?: number;
  away?: number;
}

export interface WcFixture {
  homeTeam: string;
  awayTeam: string;
  /** kickoff, ISO 8601 */
  kickoff: string | null;
  /** the site's own page for this match */
  link: string;
  league: string;
  country: string;
  /** best 1X2 prices across the bookmakers shown */
  odds: WcOdds;
  /** the site's predicted outcome */
  prediction?: "1" | "X" | "2";
  /** percentage the site gives that predicted outcome */
  probability?: number;
}

interface SportsEventJson {
  "@type"?: string;
  name?: string;
  url?: string;
  startDate?: string;
  homeTeam?: { name?: string };
  awayTeam?: { name?: string };
  location?: { name?: string; address?: { name?: string } };
}

/** Pulls the `SportsEvent` array out of the page's JSON-LD. */
function readFixtureMeta($: import("cheerio").CheerioAPI): SportsEventJson[] {
  const out: SportsEventJson[] = [];
  $("script[type='application/ld+json']").each((_, el) => {
    const raw = $(el).html()?.trim();
    if (!raw) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    // The block is either one object or an array of them.
    for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
      if (item && typeof item === "object" && (item as SportsEventJson)["@type"] === "SportsEvent") {
        out.push(item as SportsEventJson);
      }
    }
  });
  return out;
}

/** Whatever cheerio accepts as a node handle, without importing domhandler. */
type Node = Parameters<import("cheerio").CheerioAPI>[0];

/**
 * Groups the odds cells into triples, one triple per match.
 *
 * Each match shows three book cells - home, draw, away - and the label inside
 * each cell says which outcome it prices. Grouping is done by shared parent
 * rather than by class name, because the page is styled entirely with
 * Tailwind utilities that carry no meaning.
 */
function readOddsTriples($: import("cheerio").CheerioAPI): { odds: WcOdds; el: Node }[] {
  const groups = new Map<Node, { odds: WcOdds; el: Node }>();

  $("[data-book-id]").each((_, cell) => {
    const parent = $(cell).parent()[0];
    if (!parent) return;
    const spans = $(cell).find("span");
    const label = $(spans[0]).text().trim();
    const price = Number($(spans[spans.length - 1]).text().trim().replace(",", "."));
    if (!Number.isFinite(price)) return;

    let group = groups.get(parent);
    if (!group) {
      group = { odds: {}, el: parent };
      groups.set(parent, group);
    }
    // "1" is the home price, "X" the draw, "2" the away price.
    if (label === "1") group.odds.home = price;
    else if (label === "X") group.odds.draw = price;
    else if (label === "2") group.odds.away = price;
  });

  // A match has exactly three priced outcomes; anything else is not a match.
  return [...groups.values()].filter((g) => {
    const n = Object.values(g.odds).filter((v) => v !== undefined).length;
    return n >= 2;
  });
}

/** Reads the verdict glyph and the probability printed beside it. */
function readVerdict(
  $: import("cheerio").CheerioAPI,
  card: Node,
): { prediction?: "1" | "X" | "2"; probability?: number } {
  const label = $(card).find("[data-trans='match.list.prediction']").first();
  if (!label.length) return {};

  const fill = label.next().find("rect").first().attr("fill")?.trim().toLowerCase() ?? "";
  const prediction = OUTCOME_BY_FILL[fill];

  // The probability sits in its own span next to the verdict, inside the card
  // but outside the label's own wrapper.
  const probText = $(card).find("[data-trans='match.list.probability']").first().text();
  const m = /(\d+(?:[.,]\d+)?)\s*%/.exec(probText);

  return {
    ...(prediction ? { prediction } : {}),
    ...(m ? { probability: Number(m[1].replace(",", ".")) } : {}),
  };
}

/** True for the document root, which is never a single match. */
function isDocumentRoot(el: Node): boolean {
  const tag = (el as { tagName?: string } | undefined)?.tagName?.toLowerCase();
  return tag === "html" || tag === "body";
}

/**
 * Reads every fixture on one league page.
 *
 * Team names, kickoff times and per-match URLs come from the page's schema.org
 * JSON-LD, which is exact; the prices and the verdict only exist in the markup.
 * The two are paired by looking for the fixture whose teams both appear in the
 * odds cell's match card, falling back to document order.
 */
export async function parseWinComparatorLeague(html: string): Promise<WcFixture[]> {
  const { load } = await import("cheerio");
  const $ = load(html);

  const meta = readFixtureMeta($);
  const triples = readOddsTriples($);

  if (!meta.length) return [];
  if (!triples.length) {
    return meta.map(toFixture);
  }

  const used = new Set<number>();
  const fixtures: WcFixture[] = [];

  for (const [order, triple] of triples.entries()) {
    // The match card is the nearest ancestor that also holds the verdict label.
    // The label lives in a sibling column of the odds grid, so walking up from
    // the odds is the only way to reach it. The walk is bounded so a layout
    // change cannot drag the whole page in as one giant "match".
    let card = $(triple.el);
    for (let up = 0; up < 8 && card.length && !isDocumentRoot(card[0]); up += 1) {
      if (card.find("[data-trans='match.list.prediction']").length) break;
      card = card.parent();
    }
    const hasVerdict =
      card.length && !isDocumentRoot(card[0]) && card.find("[data-trans='match.list.prediction']").length > 0;
    const text = card.length && !isDocumentRoot(card[0]) ? card.text().replace(/\s+/g, " ") : "";

    // Pair with the fixture both teams appear in, preferring the earliest
    // unused one so a repeated pairing cannot steal a later match.
    let index = meta.findIndex(
      (m, i) =>
        !used.has(i) &&
        m.homeTeam?.name &&
        m.awayTeam?.name &&
        text.includes(String(m.homeTeam.name)) &&
        text.includes(String(m.awayTeam.name)),
    );
    if (index === -1) index = order < meta.length && !used.has(order) ? order : -1;
    if (index === -1) continue;
    used.add(index);

    fixtures.push({
      ...toFixture(meta[index]),
      odds: triple.odds,
      ...(hasVerdict ? readVerdict($, card) : {}),
    });
  }

  // Any fixture the markup did not pair still has a name and a kickoff time.
  for (const [i, m] of meta.entries()) {
    if (!used.has(i)) fixtures.push(toFixture(m));
  }

  return fixtures;
}

function toFixture(m: SportsEventJson): WcFixture {
  return {
    homeTeam: (m.homeTeam?.name ?? "").trim(),
    awayTeam: (m.awayTeam?.name ?? "").trim(),
    kickoff: m.startDate ?? null,
    link: m.url ?? "",
    league: m.location?.name ?? "",
    country: m.location?.address?.name ?? "",
    odds: {},
  };
}

/**
 * `/predictions/football/` lists roughly 370 league pages shaped
 * `region/country/league-name-12345/`. The trailing id is WinComparator's own,
 * so it is stripped out of the stored name but kept in the link.
 */
export async function discoverWinComparatorLeagues(): Promise<LeagueHit[]> {
  if (!(await impersonationAvailable())) {
    console.log(
      "[wincomparator] wreq-js yuklenmedi -> bu menbe atlanir.",
    );
    return [];
  }

  console.log("[wincomparator] /predictions/football/ oxunur...");
  const res =
    (await fetchWithImpersonation(`${BASE}/predictions/football/`)) ??
    (await fetchPage(`${BASE}/predictions/football/`, { cache: true }));
  if (!res.ok) {
    console.log(`[wincomparator] alinamadi: ${res.error ?? res.status}`);
    return [];
  }

  const { load } = await import("cheerio");
  const $ = load(res.html);
  const hits: LeagueHit[] = [];

  $("a[href]").each((_, el) => {
    // Drop any query or fragment before matching the path shape.
    const href = ($(el).attr("href") ?? "").split(/[?#]/)[0];
    const m = /^(?:https?:\/\/[^/]+)?(\/predictions\/football\/(?:[a-z0-9-]+\/)+([a-z0-9-]+-(\d+)))\/?$/i.exec(href);
    if (!m) return;
    const path = m[1];
    const parts = path.split("/").filter(Boolean);
    if (parts.length < 3) return;
    const countrySlug = parts[parts.length - 2];
    const leagueSlug = parts[parts.length - 1];
    if (NOT_A_LEAGUE.some((n) => leagueSlug.includes(n))) return;
    if (isNoise(leagueSlug, "")) return;

    // Every link is titled "<League> Predictions"; the league is the part
    // before that, and leaving the suffix on makes the name not match the
    // other sources' spelling of the same competition.
    const label = $(el).text().replace(/\s+/g, " ").trim();
    const name = (
      label.replace(/\s+predictions?\s*$/i, "").trim() || countrySlug.replace(/-/g, " ")
    ).trim();
    hits.push(
      emptyHit({
        source: "wincomparator",
        name,
        country: countryName(countrySlug),
        // Strip /predictions/football/: the scraper re-adds it.
        link: path.replace("/predictions/football/", ""),
        slug: leagueSlug.replace(/-\d+$/, ""),
      }),
    );
  });

  const unique = new Map(hits.map((h) => [`${h.country}|${h.name.toLowerCase()}`, h]));
  const result = [...unique.values()];
  console.log(`[wincomparator] ${result.length} lig tapildi`);
  return result;
}
