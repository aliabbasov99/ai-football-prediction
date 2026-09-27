/**
 * Read-only: finds fixtures that describe the same match under different team
 * spellings, which is what a crawler that cannot reconcile names leaves behind.
 *
 *   npx tsx src/cli/probe_duplicates.ts
 */
import { collections, close, connect } from "../db";
import { nameKeys, stripTeamFixes } from "../scraper/alias";
import { normalizeText } from "../scraper/normalize";

async function main() {
  await connect();

  const created = await collections.fixtures.find({ created_at: { $exists: true } }).toArray();
  console.log(`crawler yaratdığı fixture: ${created.length}\n`);

  // One representative key per fixture: any two fixtures that agree on both
  // sides are the same match, however they spell it.
  const byKey = new Map<string, any[]>();
  for (const f of created) {
    const h = nameKeys(String(f.home_team ?? "")).sort()[0] ?? normalizeText(String(f.home_team));
    const a = nameKeys(String(f.away_team ?? "")).sort()[0] ?? normalizeText(String(f.away_team));
    const key = `${h}|${a}|${f.date ?? ""}`;
    const bucket = byKey.get(key);
    if (bucket) bucket.push(f);
    else byKey.set(key, [f]);
  }

  const groups = [...byKey.values()].filter((g) => g.length > 1);
  console.log(`eyni oyunun 2+ yazımı: ${groups.length} qrup\n`);

  for (const g of groups.slice(0, 12)) {
    console.log(`  ${g[0].date}  (${g.length} sətir)`);
    for (const f of g) {
      const preds = Object.keys((f as any).predictions ?? {}).join(",") || "-";
      console.log(
        `    ${String(f.home_team).slice(0, 26).padEnd(28)} vs ${String(f.away_team).slice(0, 26).padEnd(28)} ` +
          `lig=${String(f.league_name ?? "-").slice(0, 20).padEnd(22)} [${preds}]`,
      );
    }
    console.log("");
  }

  // Also: same stripped names, to catch cases where a suffix moved the key.
  const byStripped = new Map<string, any[]>();
  for (const f of created) {
    const h = stripTeamFixes(normalizeText(String(f.home_team)));
    const a = stripTeamFixes(normalizeText(String(f.away_team)));
    const key = `${h}|${a}|${f.date ?? ""}`;
    const bucket = byStripped.get(key);
    if (bucket) bucket.push(f);
    else byStripped.set(key, [f]);
  }
  const loose = [...byStripped.values()].filter((g) => g.length > 1);
  console.log(`suffix/sətir iqbalindən sonra təkrar: ${loose.length} qrup`);

  await close();
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
