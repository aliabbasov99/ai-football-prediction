import { fetchPage, fetchWithImpersonation, impersonationAvailable } from "../http";
import { emptyHit, type LeagueHit } from "./types";
import { countryName, isNoise } from "./footystats";

const BASE = "https://betimate.com";

/**
 * Betimate sits behind Cloudflare. TLS impersonation alone is not enough
 * here: the site also challenges on IP reputation and script execution, so
 * the source still reports itself unavailable when the fetch is blocked.
 */
export const NEEDS_PROXY = true;

const NOT_A_LEAGUE = new Set([
  "today", "tomorrow", "yesterday", "weekend", "live", "esport",
  "predictions-1x2", "under-over-25-goals", "both-to-score",
  "asian-handicap", "corners", "cards", "asian-games",
]);

/**
 * The index is country-level and the country slugs are not derivable
 * (England is `great-britain`, not `england`). So the country list is read off
 * the site's own links and each country page is then read for its leagues.
 */
export async function discoverBetimateLeagues(): Promise<LeagueHit[]> {
  if (!(await impersonationAvailable())) {
    console.log("[betimate] wreq-js yuklenmedi -> bu menbe atlanir.");
    return [];
  }

  console.log("[betimate] /en/football-predictions/ oxunur...");
  const index =
    (await fetchWithImpersonation(`${BASE}/en/football-predictions/`)) ??
    (await fetchPage(`${BASE}/en/football-predictions/`, { cache: true }));
  if (!index.ok) {
    console.log(`[betimate] alinamadi: ${index.error ?? index.status}`);
    return [];
  }

  const { load } = await import("cheerio");
  const $index = load(index.html);

  const countries: string[] = [];
  $index("a[href]").each((_, el) => {
    const href = $index(el).attr("href") ?? "";
    const m = /^(?:https?:\/\/[^/]+)?\/en\/football-predictions\/([a-z0-9-]+)\/?$/.exec(href);
    if (!m) return;
    if (NOT_A_LEAGUE.has(m[1]) || countries.includes(m[1])) return;
    countries.push(m[1]);
  });
  console.log(`[betimate] ${countries.length} olke sehifesi tapildi`);

  const hits: LeagueHit[] = [];
  for (const country of countries) {
    const res = await fetchPage(`${BASE}/en/football-predictions/${country}`, { cache: true });
    if (!res.ok) continue;
    const $ = load(res.html);
    $("a[href]").each((_, el) => {
      const href = $(el).attr("href") ?? "";
      const m = /^(?:https?:\/\/[^/]+)?\/en\/football-predictions\/([a-z0-9-]+)\/([a-z0-9-]+)\/?$/.exec(href);
      if (!m || m[1] !== country) return;
      const leagueSlug = m[2];
      if (NOT_A_LEAGUE.has(leagueSlug) || isNoise(leagueSlug, "")) return;
      const name = ($(el).text().replace(/\s+/g, " ").trim() || leagueSlug.replace(/-/g, " ")).trim();
      hits.push(
        emptyHit({
          source: "betimate",
          name,
          country: countryName(country),
          // Relative: the scraper prefixes /en/football-predictions/.
          link: `${country}/${leagueSlug}`,
          slug: leagueSlug,
        }),
      );
    });
  }

  const unique = new Map(hits.map((h) => [`${h.country}|${h.name.toLowerCase()}`, h]));
  const result = [...unique.values()];
  console.log(`[betimate] ${result.length} lig tapildi`);
  return result;
}
