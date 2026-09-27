import { fetchPage } from "../http";
import { emptyHit, type LeagueHit } from "./types";
import { countryName, isNoise } from "./footystats";

const BASE = "https://www.sportsgambler.com";

/**
 * League pages end in `-predictions/`. Match pages look like
 * `armenia-vs-montenegro-prediction-lineups-odds-2026-09-28`, so the suffix
 * check alone separates them.
 */
export async function discoverSportsGamblerLeagues(): Promise<LeagueHit[]> {
  console.log("[sportsgambler] /betting-tips/football/ oxunur...");
  const res = await fetchPage(`${BASE}/betting-tips/football/`, { cache: true });
  if (!res.ok) {
    console.log(`[sportsgambler] alinamadi: ${res.error ?? res.status}`);
    return [];
  }
  const { load } = await import("cheerio");
  const $ = load(res.html);

  const hits: LeagueHit[] = [];
  const seen = new Set<string>();

  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") ?? "";
    const m = /^\/betting-tips\/football\/([a-z0-9-]+-predictions)\/?$/.exec(href);
    if (!m) return;
    const slug = m[1];
    if (seen.has(slug)) return;
    seen.add(slug);
    if (isNoise(slug, "")) return;

    const raw = $(el).text().replace(/\s+/g, " ").trim();
    // Anchors carry a match-count badge like "England (12)".
    const name = (raw || slug.replace(/-predictions$/, "").replace(/-/g, " "))
      .replace(/\s*\(\d+\)\s*$/, "")
      .trim();

    hits.push(
      emptyHit({
        source: "sportsgambler",
        name,
        country: "",
        // sportsgambler_link is used verbatim, so it must be absolute.
        link: `${BASE}${href}`,
        slug: slug.replace(/-predictions$/, ""),
      }),
    );
  });

  console.log(`[sportsgambler] ${hits.length} lig tapildi`);
  return hits;
}
