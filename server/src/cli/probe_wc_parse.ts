/**
 * Verifies the WinComparator league parser against real pages: prints the
 * fixtures it recovered and checks the prices are a real market, i.e. the
 * implied probabilities 1/price sum to slightly more than 1.
 *
 *   npx tsx src/cli/probe_wc_parse.ts [league ...]
 */
import { parseWinComparatorLeague, wincomparatorLeagueUrl } from "../scraper/sources/wincomparator";
import { fetchWithImpersonation, fetchPage } from "../scraper/http";

const DEFAULTS = [
  "england/premier-league-49",
  "spain/laliga-108",
  "germany/bundesliga-65",
  "europe/champions-league-8",
];

async function main() {
  const slugs = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULTS;
  let badOdds = 0;
  let total = 0;
  let withVerdict = 0;

  for (const slug of slugs) {
    const url = wincomparatorLeagueUrl(slug);
    const res = (await fetchWithImpersonation(url)) ?? (await fetchPage(url, { cache: true }));
    if (!res.ok || !res.html) {
      console.log(`\n=== ${slug}: ALINA BILMADI (${res.status})`);
      continue;
    }

    const fixtures = await parseWinComparatorLeague(res.html);
    console.log(`\n=== ${slug}: ${fixtures.length} fikstur`);

    for (const f of fixtures.slice(0, 6)) {
      total += 1;
      const { home, draw, away } = f.odds;
      const prices = [home, draw, away].filter((v): v is number => v !== undefined);
      // A real market over-rounds: the implied probabilities must exceed 1.
      const book = prices.reduce((sum, p) => sum + 1 / p, 0);
      const ok = prices.length === 3 && book > 1 && book < 1.35;

      if (f.prediction && f.probability !== undefined) withVerdict += 1;
      if (!ok) badOdds += 1;

      console.log(
        `  ${(f.kickoff ?? "?").slice(0, 16).padEnd(17)} ` +
          `${f.homeTeam.slice(0, 22).padEnd(24)} vs ${f.awayTeam.slice(0, 22).padEnd(24)} ` +
          `1=${fmt(home)} X=${fmt(draw)} 2=${fmt(away)}  ` +
          `proqnoz=${f.prediction ?? "-"} faiz=${f.probability ?? "-"}${
            ok ? "" : `  <-- kitap=${book.toFixed(3)} (${prices.length} qiymet)`
          }`,
      );
    }
    if (fixtures.length > 6) console.log(`  ... və s. (${fixtures.length - 6} oyun daha)`);
  }

  console.log(`\n--- yekun ---`);
  console.log(`  fikstur            : ${total}`);
  console.log(`  proqnoz + faiz     : ${withVerdict}`);
  console.log(`  kitab xetası       : ${badOdds}`);
}

function fmt(v: number | undefined): string {
  return v === undefined ? "  -  " : String(v).padStart(5);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
