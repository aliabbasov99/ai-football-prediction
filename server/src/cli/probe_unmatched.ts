/**
 * Why does a crawled match not find its fixture? Runs one source and, for every
 * match it would have to create, reports what the database already holds for
 * those two teams on any date.
 *
 *   npx tsx src/cli/probe_unmatched.ts [misli|oddslot|sportsgambler]
 */
import { collections, close, connect } from "../db";
import { ensureAliasMap, nameKeys, resolveTeamName } from "../scraper/alias";
import { normalizeText } from "../scraper/normalize";
import { toDateParts } from "../scraper/dates";
import { fetchMisliEvents } from "../scraper/misliApi";
import { fetchCheerio } from "../scraper/http";

const SOURCE = process.argv[2] ?? "misli";

interface Row {
  home: string;
  away: string;
  kickoff?: string | number | Date;
}

async function collectMisli(): Promise<Row[]> {
  const bulletin = await fetchMisliEvents("PRE_EVENT");
  if (!bulletin) return [];
  return bulletin.events
    .filter((e) => e.p?.[0]?.n && e.p?.[1]?.n)
    .map((e) => ({ home: e.p![0].n.trim(), away: e.p![1].n.trim(), kickoff: e.d }));
}

async function collectOddslot(): Promise<Row[]> {
  const rows: Row[] = [];
  for (const day of ["today", "tomorrow"]) {
    const { $ } = await fetchCheerio(`https://oddslot.com/odds/?day=${day}`, { cache: true });
    if (!$) continue;
    $("div.odds-match").each((_, el) => {
      const $m = $(el);
      const home = $m.find("a.odds-match__team--home > span:not(.conf-tip)").first().text().trim();
      const away = $m.find("a.odds-match__team--away > span:not(.conf-tip)").first().text().trim();
      if (!home || !away) return;
      const href = $m.find("a.odds-match__team--home").attr("href") ?? "";
      const link = /^\/football\/match\/([^/]+)\/([^/]+)\/([^/]+)\/(\d{2}-[a-z]{3}-\d{4})/.exec(href);
      rows.push({ home, away, kickoff: link ? link[4] : undefined });
    });
  }
  return rows;
}

async function main() {
  await connect();
  await ensureAliasMap(true);

  const rows = SOURCE === "oddslot" ? await collectOddslot() : await collectMisli();
  console.log(`[${SOURCE}] ${rows.length} sətir\n`);

  // Which crawled matches have no fixture on the same day?
  const dates = rows.map((r) => toDateParts(r.kickoff)?.date).filter(Boolean) as string[];
  const lo = dates.reduce((a, b) => (a < b ? a : b));
  const hi = dates.reduce((a, b) => (a > b ? a : b));
  console.log(`tarix pəncərəsi: ${lo} .. ${hi}\n`);

  const inWindow = await collections.fixtures
    .find({ date: { $gte: lo, $lte: hi } })
    .project({ home_team: 1, away_team: 1, date: 1, league_name: 1 })
    .toArray();
  console.log(`pəncərədəki fixture: ${inWindow.length}\n`);

  const key = (a: string, b: string) =>
    `${nameKeys(a).sort()[0] ?? normalizeText(a)}|${nameKeys(b).sort()[0] ?? normalizeText(b)}`;

  const known = new Set(inWindow.map((f) => `${key(String(f.home_team), String(f.away_team))}|${f.date}`));
  const anyDate = new Map<string, any[]>();
  for (const f of inWindow) {
    const k = key(String(f.home_team), String(f.away_team));
    anyDate.set(k, [...(anyDate.get(k) ?? []), f]);
  }

  const misses: string[] = [];
  for (const r of rows) {
    const d = toDateParts(r.kickoff)?.date;
    if (!d) continue;
    if (known.has(`${key(r.home, r.away)}|${d}`)) continue;
    misses.push(`${d}  ${r.home} vs ${r.away}`);
  }

  console.log(`uyğunlaşmayan: ${misses.length}\n`);
  for (const line of misses.slice(0, 20)) {
    const d = line.slice(0, 10);
    const rest = line.slice(12);
    const [h, a] = rest.split(" vs ");
    const k = key(h, a);
    const near = anyDate.get(k) ?? [];
    const resolved = `${resolveTeamName(h)} vs ${resolveTeamName(a)}`;
    console.log(`  ${line}`);
    console.log(`     canonical: ${resolved}`);
    if (near.length) {
      for (const n of near) console.log(`     DB-də: ${n.date}  ${n.home_team} vs ${n.away_team}`);
    } else {
      // Look for the same pair with the sides swapped, and for either side alone.
      const swapped = inWindow.filter((f) => key(String(f.away_team), String(f.home_team)) === k);
      if (swapped.length) {
        for (const n of swapped) console.log(`     DB-də (tərs): ${n.date}  ${n.home_team} vs ${n.away_team}`);
      } else {
        const anyHome = inWindow.filter((f) => nameKeys(String(f.home_team)).some((x) => nameKeys(h).includes(x)));
        const anyAway = inWindow.filter((f) => nameKeys(String(f.away_team)).some((x) => nameKeys(a).includes(x)));
        console.log(`     pəncərədə bu komandalardan: ev=${anyHome.length} heç=${anyAway.length}`);
      }
    }
    console.log("");
  }

  await close();
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
