/**
 * Discards everything the prediction crawlers derived, so they can rebuild it
 * from the live sources with the corrected matching rules.
 *
 * The earlier run wrote real errors into the database. `matchRatio` returns
 * 0.95 whenever one name contains the other, so `resolveTeamName` renamed
 * "Bury Town FC" to "Shrewsbury Town FC" and the fixture sync then stored that
 * guess as a permanent alias. From that point on every run read the poisoned
 * entry back as a direct hit and reproduced the same renames, which is why the
 * created counts were identical on every run.
 *
 * Removing the derived rows is the only way to clear that: the aliases now live
 * in `teams`, and a second crawl would only re-derive them.
 *
 * Only rows this work created are touched, identified by the `created_at` marker
 * that `fixtureSync` writes and nothing else in the codebase does:
 *   - `fixtures` created by a crawler
 *   - `teams` created by a crawler
 * The seeded lower-league fixtures and standings are left alone.
 *
 * Aliases on surviving teams are then filtered: any that no longer look like
 * the same club are removed. A transliteration alias that is genuinely correct
 * but scores low is lost, which costs a split team entry - far cheaper than a
 * permanently renamed one.
 *
 *   npx tsx src/cli/reset_crawled_data.ts [--dry]
 */
import { bulkWriteInBatches, collections, close, connect } from "../db";
import { isPlausibleAlias } from "../scraper/alias";
import { normalizeText } from "../scraper/normalize";

const dryRun = process.argv.includes("--dry");

async function main() {
  await connect();

  const fixtures = await collections.fixtures.countDocuments({ created_at: { $exists: true } });
  const teams = await collections.teams.countDocuments({ created_at: { $exists: true } });
  const keptFixtures = await collections.fixtures.countDocuments({ created_at: { $exists: false } });

  console.log("--- silinəcək ---");
  console.log(`  fixtures (crawler yaratdığı): ${fixtures}`);
  console.log(`  teams    (crawler yaratdığı): ${teams}`);
  console.log(`  fixtures (toxunulmur):        ${keptFixtures}`);

  // Aliases that do not survive the corrected plausibility rule.
  const survivingTeams = await collections.teams.find({ created_at: { $exists: false } }).toArray();
  const aliasOps: Array<Record<string, unknown>> = [];
  let droppedAliases = 0;

  for (const team of survivingTeams) {
    const aliases: string[] = (team as any).aliases ?? [];
    const keep = aliases.filter(
      (alias) => isPlausibleAlias(String(team.name ?? ""), alias) || normalizeText(alias) === normalizeText(String(team.name ?? "")),
    );
    if (keep.length === aliases.length) continue;

    droppedAliases += aliases.length - keep.length;
    aliasOps.push({
      updateOne: { filter: { _id: team._id }, update: { $set: { aliases: keep } } },
    });
  }

  console.log(`\n--- təmizlənəcək alias ---`);
  console.log(`  atılacaq alias: ${droppedAliases} (${aliasOps.length} komandada)`);

  if (dryRun) {
    console.log("\nDRY RUN: heç nə silinmədi. --dry əlavə etmədən işə sal.");
    await close();
    return;
  }

  const t0 = Date.now();

  if (fixtures) {
    await collections.fixtures.deleteMany({ created_at: { $exists: true } });
    console.log(`\n${fixtures} fixture silindi`);
  }
  if (teams) {
    await collections.teams.deleteMany({ created_at: { $exists: true } });
    console.log(`${teams} komanda silindi`);
  }
  if (aliasOps.length) {
    await bulkWriteInBatches(collections.teams, aliasOps as any);
    console.log(`${droppedAliases} alias təmizləndi`);
  }

  console.log(`\n(${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  console.log(`fixtures: ${await collections.fixtures.countDocuments()}`);
  console.log(`teams:    ${await collections.teams.countDocuments()}`);

  await close();
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
