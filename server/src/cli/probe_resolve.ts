/**
 * Checks `resolveTeamName` on names a source spelled in a way the alias map has
 * never seen, to see whether the fuzzy fallback invents a club.
 *
 *   npx tsx src/cli/probe_resolve.ts
 */
import { close, connect } from "../db";
import { ensureAliasMap, resolveTeamName } from "../scraper/alias";
import { matchRatio, normalizeText } from "../scraper/normalize";

const SAMPLES = [
  "Bury Town FC",
  "Stretford Taun",
  "Nyu York Red Bulls",
  "AF Sportinq San Migelito",
  "Inter Playa Del Carmen",
  "Humble Lions FC",
  "Gremio Anapolis GO",
  "Inter Alagoano FC AL U20",
  "Danimarka",
  "Portuqaliya",
  "FK Metalats Qornyi Milanovats",
  "Montevideo Wanderers",
  "Leyton Orient",
  "Barton Albion",
];

async function main() {
  await connect();
  const map = await ensureAliasMap(true);
  console.log(`alias xəritəsində ${map.size} açar var\n`);
  console.log(`  ${"mənbə adı".padEnd(32)} ${"normalize".padEnd(30)} ən yaxşı uyğunluq  ->  nəticə`);

  for (const raw of SAMPLES) {
    const resolved = resolveTeamName(raw);
    const norm = normalizeText(raw);

    // Best score against the map, to show how far the fuzzy fallback reached.
    let best = "";
    let bestRatio = 0;
    for (const key of map.keys()) {
      if (key.length < 4) continue;
      const r = matchRatio(norm, key);
      if (r > bestRatio) {
        bestRatio = r;
        best = key;
      }
    }

    const changed = normalizeText(resolved) !== norm;
    console.log(
      `  ${raw.padEnd(32)} ${norm.padEnd(30)} ${bestRatio.toFixed(3)} ${String(best).slice(0, 22).padEnd(23)} -> ${resolved}` +
        `${changed && !bestRatio ? "  <-- xəritədən tapılmadı, öz adı qalxdı" : ""}`,
    );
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
