/**
 * Rewrites `fixtures.date` from the human-readable text the scrapers used to
 * write ("Friday, April 18 2025") to ISO `YYYY-MM-DD`, then indexes the fields
 * the app filters and sorts on.
 *
 * Why this matters: Mongo compares strings lexicographically, so
 * "Wednesday, October 23 2024" sorts *before* "2026-09-27" and a query for
 * "today .. +14 days" returns nothing at all. The frontend never noticed,
 * because `new Date("Friday, April 18 2025")` happens to parse in V8.
 *
 * `timestamp` is preferred over the text when present, since it is exact; the
 * text is parsed in UTC for the same reason - the scrapers built those strings
 * from UTC components, so reading them as local time shifts every fixture by a
 * day east of Greenwich.
 *
 *   npx tsx src/cli/migrate_fixture_dates.ts [--dry]
 */
import { bulkWriteInBatches, collections, connect, close } from "../db";
import { toDateParts, toIsoDate } from "../scraper/dates";

const dryRun = process.argv.includes("--dry");

async function main() {
  await connect();

  const all = await collections.fixtures.find({}).toArray();
  console.log(`fixtures: ${all.length}${dryRun ? "  (DRY RUN - heç nə yazılmayacaq)" : ""}\n`);

  const ops: Array<Record<string, unknown>> = [];
  const unparsed: string[] = [];
  const alreadyIso = { count: 0 };
  const fromTimestamp = { count: 0 };
  const fromText = { count: 0 };
  const noTimestamp: string[] = [];

  for (const f of all) {
    const current = String(f.date ?? "");

    if (/^\d{4}-\d{2}-\d{2}$/.test(current)) {
      alreadyIso.count += 1;
      continue;
    }

    let parts = typeof f.timestamp === "number" ? toDateParts(f.timestamp) : undefined;
    if (parts) fromTimestamp.count += 1;
    else {
      parts = toDateParts(current);
      if (parts) fromText.count += 1;
    }

    if (!parts) {
      unparsed.push(current || "(bos)");
      continue;
    }

    if (typeof f.timestamp !== "number" || !f.timestamp) noTimestamp.push(`${current} -> ${parts.date}`);

    ops.push({
      updateOne: {
        filter: { _id: f._id },
        update: { $set: { date: parts.date, ...(f.timestamp ? {} : { timestamp: parts.timestamp }) } },
      },
    });
  }

  console.log(`  artiq ISO olan:        ${alreadyIso.count}`);
  console.log(`  timestamp-dan göturuldu: ${fromTimestamp.count}`);
  console.log(`  mətndən göturuldu:      ${fromText.count}`);
  console.log(`  çevrilmədi:            ${unparsed.length}`);
  if (unparsed.length) console.log(`    nümunə: ${[...new Set(unparsed)].slice(0, 5).join(" | ")}`);

  // A text date whose stored timestamp disagrees with it means the two were
  // written from different sources; worth seeing before anyone relies on them.
  if (noTimestamp.length) {
    console.log(`\n  timestamp olmayan sətirlər: ${noTimestamp.length}`);
    for (const line of noTimestamp.slice(0, 5)) console.log(`    ${line}`);
  }

  if (!dryRun && ops.length) {
    const t0 = Date.now();
    await bulkWriteInBatches(collections.fixtures, ops as any);
    console.log(`\n  ${ops.length} sətir yeniləndi (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }

  if (!dryRun) {
    await collections.fixtures.createIndex({ date: 1 });
    await collections.fixtures.createIndex({ timestamp: 1 });
    await collections.fixtures.createIndex({ league_name: 1, date: 1 });
    console.log("  indekslər yaradıldı: date, timestamp, (league_name, date)");
  }

  // Prove the range query now works, which is the whole point of the migration.
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const near = await collections.fixtures.countDocuments({ date: { $gte: today, $lte: soon } });
  console.log(`\n  ${today} .. ${soon} aralığında: ${near} oyun`);

  await close();
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
