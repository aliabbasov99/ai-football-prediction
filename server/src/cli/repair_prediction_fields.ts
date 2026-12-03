/**
 * Repairs fixtures whose prediction sub-document was stored under a literal
 * dotted field name.
 *
 * `insertMany({ ["predictions.misli_odds"]: v })` stores a field whose *name*
 * is `predictions.misli_odds`. Every reader then sees `predictions` as
 * undefined, so the row looks like it carries no data at all. `$set` was never
 * affected, because MongoDB reads a dotted string there as a path, which is
 * why only created rows are broken.
 *
 * Each offending key is renamed to the nested shape and the flat key is
 * removed. Safe to re-run: documents already in the nested shape are skipped.
 *
 *   npx tsx src/cli/repair_prediction_fields.ts [--dry]
 */
import { bulkWriteInBatches, collections, close, connect } from "../db";

const dryRun = process.argv.includes("--dry");

const PREDICTION_FIELDS = [
  "misli_odds",
  "oddslot_stats",
  "wincomparator_stats",
  "sportsgambler_stats",
  "footystats_stats",
  "betimate_stats",
];

/**
 * Finds documents with a top-level key whose *name* is `predictions.<x>`.
 *
 * A plain `{ "predictions.misli_odds": { $exists: true } }` does not find them:
 * MongoDB reads that string as a path, and a literal dotted key is not on that
 * path, which is exactly why the rows looked empty. `$objectToArray` exposes
 * the real key names.
 */
const findBroken = async (): Promise<Array<{ _id: unknown; dotted: Array<{ k: string; v: unknown }> }>> => {
  const rows = await collections.fixtures
    .aggregate([
      {
        $project: {
          dotted: {
            $filter: {
              input: { $objectToArray: "$$ROOT" },
              as: "kv",
              cond: { $regexMatch: { input: "$$kv.k", regex: "^predictions\\." } },
            },
          },
        },
      },
      { $match: { "dotted.0": { $exists: true } } },
      { $project: { _id: 1, dotted: 1 } },
    ])
    .toArray();
  return rows as Array<{ _id: unknown; dotted: Array<{ k: string; v: unknown }> }>;
};

async function main() {
  await connect();

  const broken = await findBroken();
  const perField: Record<string, number> = {};
  const ops: Array<Record<string, unknown>> = [];

  // `$set` and `$unset` cannot both name `predictions.misli_odds`: Mongo reads
  // the string as a path in either case, and renaming the literal key in place
  // is rejected as a conflict (code 40). Nor can an aggregation read the value
  // by path, since it is not on that path. So the document is read whole -
  // the driver hands back the literal key as a normal property - and written
  // back with `replaceOne`, which keeps `_id` and the indexes and never has to
  // address the bad key by name.
  const ids = broken.map((d) => d._id);
  for (let i = 0; i < ids.length; i += 500) {
    const docs = await collections.fixtures.find({ _id: { $in: ids.slice(i, i + 500) } }).toArray();

    for (const doc of docs) {
      const clean: Record<string, unknown> = {};
      const predictions: Record<string, unknown> = { ...((doc as any).predictions ?? {}) };
      let touched = false;

      for (const key of Object.keys(doc)) {
        if (key === "_id") continue;

        if (key.startsWith("predictions.")) {
          // Keep whatever is already nested, and let this source win only if
          // the nested slot is still empty.
          const field = key.slice("predictions.".length);
          if (predictions[field] === undefined) predictions[field] = (doc as any)[key];
          perField[field] = (perField[field] ?? 0) + 1;
          touched = true;
          continue;
        }

        clean[key] = (doc as any)[key];
      }

      if (!touched) continue;
      if (Object.keys(predictions).length) clean.predictions = predictions;

      clean._id = doc._id;
      ops.push({ replaceOne: { filter: { _id: doc._id }, replacement: clean } });
    }
  }

  console.log(`--- düzəldilməli sətirlər (${ops.length}) ---`);
  for (const [field, n] of Object.entries(perField)) console.log(`  predictions.${field.padEnd(20)} ${n}`);
  if (!Object.keys(perField).length) console.log("  (heç biri yoxdur)");

  if (!ops.length) {
    console.log("\nDüzəldilməli sətir yoxdur.");
    await close();
    return;
  }

  if (dryRun) {
    console.log(`\nDRY RUN: ${ops.length} əməliyyat icra edilmədi.`);
  } else {
    const t0 = Date.now();
    await bulkWriteInBatches(collections.fixtures, ops as any);
    console.log(`\n${ops.length} sətir düzəldildi (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }

  console.log("\n--- yekun vəziyyət ---");
  for (const field of PREDICTION_FIELDS) {
    const nested = await collections.fixtures.countDocuments({
      [`predictions.${field}`]: { $exists: true },
    });
    console.log(`  predictions.${field.padEnd(20)} ${nested}`);
  }
  const stillBroken = await findBroken();
  console.log(`\n  qalan düz adlı sətir: ${stillBroken.length}`);

  await close();
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
