/**
 * Merges fixtures that describe the same match under different team spellings.
 *
 * Sources disagree on how they write a club - "Montaneses Fc" (misli) and
 * "Montañeses" (oddslot) are the same team - and while the alias map is cold a
 * source cannot reconcile them, so it inserts a second fixture instead of
 * attaching its data to the first. This picks the row with the most prediction
 * sources as the survivor, folds every other row's predictions into it, and
 * removes the leftovers.
 *
 * Rows that only ever held one source's data and no predictions at all are
 * still merged rather than deleted, because the fixture itself (date, league,
 * kickoff) is real information.
 *
 *   npx tsx src/cli/dedupe_fixtures.ts [--dry] [--apply]
 */
import { bulkWriteInBatches, collections, close, connect } from "../db";
import { nameKeys, stripTeamFixes } from "../scraper/alias";
import { normalizeText } from "../scraper/normalize";

const dryRun = process.argv.includes("--dry") && !process.argv.includes("--apply");

/** The key a fixture is grouped by: equivalent home name, away name, same day. */
const groupKey = (f: any): string => {
  const first = (keys: string[], fallback: string): string => keys[0] ?? normalizeText(fallback);
  const h = first(nameKeys(String(f.home_team ?? "")), String(f.home_team ?? ""));
  const a = first(nameKeys(String(f.away_team ?? "")), String(f.away_team ?? ""));
  return `${h}|${a}|${f.date ?? ""}`;
};

const predictionCount = (f: any): number => Object.keys(f.predictions ?? {}).length;

async function main() {
  await connect();

  // Only rows a crawler created are candidates. The seeded English lower-league
  // fixtures predate this work and are the reference the sources attach to.
  const candidates = await collections.fixtures.find({ created_at: { $exists: true } }).toArray();

  const groups = new Map<string, any[]>();
  for (const f of candidates) {
    const key = groupKey(f);
    const bucket = groups.get(key);
    if (bucket) bucket.push(f);
    else groups.set(key, [f]);
  }

  const duplicates = [...groups.entries()].filter(([, g]) => g.length > 1);
  console.log(`crawler sətirləri: ${candidates.length}`);
  console.log(`eyni oyunun 2+ yazımı: ${duplicates.length} qrup\n`);

  if (!duplicates.length) {
    console.log("Təkrar yoxdur.");
    await close();
    return;
  }

  const ops: Array<Record<string, unknown>> = [];
  let removed = 0;
  let predictionsRecovered = 0;

  for (const [key, group] of duplicates) {
    // The survivor is the row carrying the most sources; ties go to the
    // earliest, so the result is stable across runs.
    const sorted = [...group].sort(
      (a, b) => predictionCount(b) - predictionCount(a) || String(a.created_at).localeCompare(String(b.created_at)),
    );
    const keep = sorted[0];
    const drop = sorted.slice(1);

    const merged: Record<string, unknown> = {};
    for (const f of drop) {
      for (const [source, value] of Object.entries(f.predictions ?? {})) {
        if ((merged as any)[source] === undefined) {
          (merged as any)[source] = value;
          predictionsRecovered += 1;
        }
      }
    }

    if (Object.keys(merged).length) {
      // Nested write: a dotted key here would create a literal dotted field
      // name, which is the bug that `repair_prediction_fields.ts` exists for.
      const nested = { ...((keep.predictions as Record<string, unknown>) ?? {}), ...merged };
      ops.push({
        updateOne: {
          filter: { _id: keep._id },
          update: { $set: { predictions: nested, updated_at: new Date() } },
        },
      });
    }

    for (const f of drop) {
      ops.push({ deleteOne: { filter: { _id: f._id } } });
      removed += 1;
    }

    if (ops.length <= 40) {
      console.log(`  ${keep.date}  saxlanan: ${keep.home_team} vs ${keep.away_team}`);
      for (const f of drop) {
        console.log(`     silinən:  ${f.home_team} vs ${f.away_team}  [${Object.keys(f.predictions ?? {}).join(",") || "-"}]`);
      }
    }
  }

  if (ops.length > 40) console.log(`  ... və s. (${Math.max(0, duplicates.length - 12)} qrup daha)`);

  console.log(`\nsilinəcək sətir: ${removed}, köçürüləcək proqnoz: ${predictionsRecovered}`);

  if (dryRun) {
    console.log(`\nDRY RUN: ${ops.length} əməliyyat icra edilmədi. --apply əlavə et.`);
  } else {
    const t0 = Date.now();
    await bulkWriteInBatches(collections.fixtures, ops as any);
    console.log(`\n${ops.length} əməliyyat icra edildi (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }

  console.log(`\nfixtures: ${await collections.fixtures.countDocuments()}`);

  await close();
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
