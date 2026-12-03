/**
 * Reports how much of each source's data the database already holds, so the
 * scope of a prediction crawl can be judged before it starts.
 *
 *   npx tsx src/cli/probe_db_scope.ts
 */
import { collections, close, connect } from "../db";

async function main() {
  await connect();
  const total = await collections.fixtures.countDocuments();
  const teams = await collections.teams.countDocuments();
  const leagues = await collections.leaguesConfig.countDocuments();

  console.log(`fixtures       : ${total}`);
  console.log(`teams          : ${teams}`);
  console.log(`leaguesConfig  : ${leagues}\n`);

  console.log("--- leaguesConfig link coverage ---");
  for (const field of [
    "footystats_link",
    "wincomparator_link",
    "betimate_link",
    "sportsgambler_link",
    "oddslot_link",
    "misli_link",
  ]) {
    const n = await collections.leaguesConfig.countDocuments({ [field]: { $exists: true, $ne: "" } });
    console.log(`  ${field.padEnd(22)} ${n}`);
  }

  console.log("\n--- predictions coverage (fixtures) ---");
  for (const field of [
    "predictions.oddslot_stats",
    "predictions.sportsgambler_stats",
    "predictions.footystats_stats",
    "predictions.misli_odds",
    "predictions.wincomparator_stats",
  ]) {
    const n = await collections.fixtures.countDocuments({ [field]: { $exists: true } });
    console.log(`  ${field.padEnd(34)} ${n}`);
  }

  console.log("\n--- leaguesConfig ornek (wincomparator linku olan) ---");
  const sample = await collections.leaguesConfig
    .find({ wincomparator_link: { $exists: true, $ne: "" } })
    .limit(6)
    .toArray();
  for (const l of sample) {
    console.log(`  ${String(l.name ?? "?").slice(0, 34).padEnd(36)} ${l.wincomparator_link}`);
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
