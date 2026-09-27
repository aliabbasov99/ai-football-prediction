import { fetchPage } from "../http";
import { emptyHit, type LeagueHit } from "./types";
import { isNoise } from "./footystats";
import { slugify } from "../normalize";

const BASE = "https://oddslot.com";

/**
 * Oddslot groups odds under `Country : League ( N )`.
 *
 * update_prediction_links.py compares that display string against
 * `leagues_config.oddslot_link` after `normalize_text`, so the exact string is
 * what gets stored. Note that oddslot only publishes leagues that have a bet
 * on right now: it caps out at ~13 leagues and grows through the season.
 */
export async function discoverOddslotLeagues(
  countries: readonly string[] = [],
): Promise<LeagueHit[]> {
  console.log("[oddslot] /odds/ oxunur...");
  const hits: LeagueHit[] = [];
  const seen = new Set<string>();
  const wanted = new Set(countries.map((c) => c.toLowerCase()));

  for (const day of ["today", "tomorrow", "week"]) {
    const res = await fetchPage(`${BASE}/odds/?day=${day}`, { cache: true });
    if (!res.ok) {
      console.log(`  [oddslot] ${day}: ${res.error ?? res.status}`);
      continue;
    }
    const { load } = await import("cheerio");
    const $ = load(res.html);

    $("div.drop-league__header").each((_, el) => {
      const raw = $(el).text().replace(/\s+/g, " ").trim();
      const title = raw.replace(/\s*\(\s*\d+\s*\)\s*$/, "").trim();
      if (!title || seen.has(title)) return;
      seen.add(title);

      const colon = title.indexOf(":");
      const country = colon > 0 ? title.slice(0, colon).trim() : "";
      const name = colon > 0 ? title.slice(colon + 1).trim() : title;
      if (wanted.size && !wanted.has(country.toLowerCase())) return;
      if (isNoise(slugify(name), name)) return;

      hits.push(
        emptyHit({
          source: "oddslot",
          name,
          country,
          link: title,
          slug: slugify(name),
        }),
      );
    });
    console.log(`  [oddslot] ${day}: toplam ${hits.length}`);
  }

  console.log(`[oddslot] ${hits.length} lig tapildi`);
  return hits;
}
