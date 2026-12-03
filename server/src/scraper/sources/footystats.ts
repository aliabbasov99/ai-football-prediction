import { slugify } from "../normalize";
import { fetchPage, proxyConfigured } from "../http";
import { emptyHit, type LeagueHit } from "./types";

/**
 * Human labels for the country segment of a footystats URL.
 * Verified against the live /leagues index.
 */
export const COUNTRY_NAMES: Record<string, string> = {
  england: "England", scotland: "Scotland", wales: "Wales", ireland: "Ireland",
  "northern-ireland": "Northern Ireland", spain: "Spain", italy: "Italy",
  germany: "Germany", france: "France", portugal: "Portugal",
  netherlands: "Netherlands", belgium: "Belgium", turkey: "Turkey",
  azerbaijan: "Azerbaijan", russia: "Russia", ukraine: "Ukraine", poland: "Poland",
  "czech-republic": "Czech Republic", "czechia": "Czech Republic",
  slovakia: "Slovakia", hungary: "Hungary", romania: "Romania",
  bulgaria: "Bulgaria", greece: "Greece", croatia: "Croatia", serbia: "Serbia",
  switzerland: "Switzerland", austria: "Austria", denmark: "Denmark",
  sweden: "Sweden", norway: "Norway", finland: "Finland", iceland: "Iceland",
  brazil: "Brazil", argentina: "Argentina", uruguay: "Uruguay",
  paraguay: "Paraguay", colombia: "Colombia", chile: "Chile", peru: "Peru",
  ecuador: "Ecuador", venezuela: "Venezuela", bolivia: "Bolivia",
  mexico: "Mexico", usa: "USA", canada: "Canada", "south-korea": "South Korea",
  "saudi-arabia": "Saudi Arabia", uae: "UAE", qatar: "Qatar", israel: "Israel",
  egypt: "Egypt", morocco: "Morocco", tunisia: "Tunisia", algeria: "Algeria",
  nigeria: "Nigeria", ghana: "Ghana", "south-africa": "South Africa",
  kenya: "Kenya", japan: "Japan", china: "China", australia: "Australia",
  europe: "Europe", "south-america": "South America",
  "north-america": "North America", africa: "Africa", asia: "Asia",
  world: "World", international: "International", albania: "Albania",
  armenia: "Armenia", georgia: "Georgia", cyprus: "Cyprus", estonia: "Estonia",
  latvia: "Latvia", lithuania: "Lithuania", belarus: "Belarus",
  slovenia: "Slovenia", bosnia: "Bosnia and Herzegovina",
};

export function countryName(slug: string): string {
  if (COUNTRY_NAMES[slug]) return COUNTRY_NAMES[slug];
  return slug
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * Leagues the pipeline cannot use: women's, youth, reserve, cups and
 * continental competitions produce no fixtures the predictor scores.
 */
const NOISE = [
  /women/i,
  /\bu\d\d\b/i,
  /youth/i,
  /junior/i,
  /primavera/i,
  /reserve/i,
  /playoff/i,
  /cup/i,
  /shield/i,
  /trophy/i,
  /super ?cup/i,
  /qualif/i,
  /olympic/i,
  /friendly/i,
  /champions league/i,
  /europa league/i,
  /conference league/i,
  /nations league/i,
  /amateur/i,
  /regional/i,
  /intercounty/i,
  /\b(ii|iii|iv|v)\b/i,
  /\b(b|c|d) (division|liga?)\b/i,
  /^playoffs?/i,
];

export function isNoise(slug: string, name: string): boolean {
  const hay = `${slug} ${name}`;
  return NOISE.some((re) => re.test(hay));
}

const BASE = "https://footystats.org";

/** Every country/league pair the /leagues index publishes (~1,700 links). */
export async function discoverFootyStatsLeagues(
  countries: readonly string[] = [],
): Promise<LeagueHit[]> {
  console.log("[footystats] /leagues oxunur...");
  const res = await fetchPage(`${BASE}/leagues`, { cache: true });
  if (!res.ok) {
    console.log(`[footystats] alinamadi: ${res.error ?? res.status}`);
    return [];
  }
  const { load } = await import("cheerio");
  const $ = load(res.html);

  const wanted = new Set(countries.map((c) => c.toLowerCase()));
  const seen = new Map<string, LeagueHit>();

  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") ?? "";
    const m = /^\/([a-z0-9-]+)\/([a-z0-9-]+)\/?$/.exec(href);
    if (!m) return;
    const [, countrySlug, leagueSlug] = m;
    const name = $(el).text().replace(/\s+/g, " ").trim();
    if (!name) return;
    if (wanted.size && !wanted.has(countrySlug)) return;
    if (isNoise(leagueSlug, name)) return;

    const key = `${countrySlug}|${name.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.set(
      key,
      emptyHit({
        source: "footystats",
        name,
        country: countryName(countrySlug),
        link: `${countrySlug}/${leagueSlug}`,
        slug: leagueSlug,
      }),
    );
  });

  const hits = [...seen.values()];
  console.log(`[footystats] ${hits.length} lig tapildi`);
  return hits;
}

/**
 * Team names and crest URLs from a league standings table.
 * `table.full-league-table` -> row cell index 2 is the club name.
 */
export async function discoverFootyStatsTeams(
  link: string,
): Promise<{ teams: string[]; crests: Record<string, string> }> {
  const res = await fetchPage(`${BASE}/${link}`, { cache: true });
  if (!res.ok) return { teams: [], crests: {} };

  const { load } = await import("cheerio");
  const $ = load(res.html);
  const table = $("table.full-league-table").first();
  if (table.length === 0) return { teams: [], crests: {} };

  const teams: string[] = [];
  const crests: Record<string, string> = {};

  table.find("tr").each((_, row) => {
    const cells = $(row).find("td");
    if (cells.length < 3) return;
    const name = $(cells[2]).text().replace(/\s+/g, " ").trim();
    if (!name || name.toLowerCase() === "team") return;

    const src = $(row).find("img").first().attr("src");
    if (src) crests[name] = src.replace("_thumb", "");
    if (!teams.includes(name)) teams.push(name);
  });

  return { teams, crests };
}

export const footystatsAvailable = async (): Promise<boolean> => {
  const res = await fetchPage(`${BASE}/leagues`, { cache: true });
  return res.ok || Boolean(proxyConfigured());
};

export { slugify };
