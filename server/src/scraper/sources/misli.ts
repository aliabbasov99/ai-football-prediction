import { fetchMisliLeagueTree, flattenLeagueTree } from "../misliApi";
import { emptyHit, type LeagueHit } from "./types";
import { slugify } from "../normalize";

const BASE = "https://www.misli.az";
const BULLETIN = `${BASE}/idman-novleri/futbol`;

/**
 * Azerbaijani display names for misli.az, used as a fallback.
 *
 * The old scrape_misli_all.py hardcoded exactly this table and only ever
 * matched 9 leagues by scraping them one at a time. The live scrape below
 * supersedes it; the table stays so a league with no live bet is not lost.
 */
export const MISLI_AZ_NAMES: Record<string, string> = {
  "Premier League": "PREMYER L\u0130QA",
  "La Liga": "LA L\u0130QA",
  Bundesliga: "BUNDESL\u0130QA",
  "Serie A": "SER\u0130YA A",
  "Ligue 1": "L\u0130QA 1",
  "Primeira Liga": "PR\u0130MEYRA L\u0130QA",
  Eredivisie: "ERED\u0130V\u0130Z\u0130YA",
  Brasileirao: "SER\u0130YA A",
  MLS: "MLS",
  Championship: "\u0130NG\u0130L\u0130S L\u0130\u011EA",
};

/**
 * Reads the live competition list from the API the SPA itself calls.
 *
 * The bulletin page is client-rendered and contains no `leagueName` markup, so
 * scraping the HTML could only ever fall back to the static table. The
 * left-menu endpoint returns the whole country/tournament tree as JSON.
 *
 * misli_link is a full URL consumed directly by the scraper.
 */
export async function discoverMisliLeagues(): Promise<LeagueHit[]> {
  console.log("[misli] liq ağacı API-dan oxunur...");

  const tree = await fetchMisliLeagueTree();
  const live: string[] = [];

  if (tree?.length) {
    for (const node of flattenLeagueTree(tree)) {
      const name = node.n?.replace(/\s+/g, " ").trim();
      if (name && !live.includes(name)) live.push(name);
    }
    console.log(`[misli] API-dan ${live.length} canli lig adi alindi.`);
  } else {
    console.log("[misli] liq ağacı alina bilmadi, statik cedvele dusunulur.");
  }

  const azToEn = Object.fromEntries(
    Object.entries(MISLI_AZ_NAMES).map(([en, az]) => [az, en]),
  );

  const hits: LeagueHit[] = live.map((az) =>
    emptyHit({
      source: "misli",
      name: azToEn[az] ?? az,
      country: "",
      link: BULLETIN,
      slug: slugify(az),
    }),
  );

  for (const [english, az] of Object.entries(MISLI_AZ_NAMES)) {
    if (!live.includes(az)) {
      hits.push(
        emptyHit({
          source: "misli",
          name: english,
          country: "",
          link: BULLETIN,
          slug: slugify(az),
        }),
      );
    }
  }

  console.log(`[misli] ${hits.length} lig adi tapildi (${live.length} canli bulletinden)`);
  return hits;
}
