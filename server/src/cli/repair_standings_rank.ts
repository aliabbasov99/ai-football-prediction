/**
 * One-off repair for the doubled `standings.rank` values.
 *
 * The standings scraper used
 *   $row.find("td.position span, td.pos span, td:first-child").text()
 * which joins every match, so each row's rank was stored twice ("10" ->
 * "1010", "2" -> "22"). The scraper is fixed in src/scraper/games.ts; this
 * rewrites what is already in the database.
 *
 * The page row order is the true league order and it survives the corruption
 * (11 < 22 < ... < 99 < 1010 < ... < 2020), so sorting by the stored value and
 * renumbering 1..N restores the real positions without touching the network.
 *
 *   npm run repair:ranks [-- --dry-run]
 */
import "dotenv/config";
import { close, connect, collections } from "../db";

async function main(): Promise<number> {
  const dryRun = process.argv.includes("--dry-run");
  await connect();

  const leagues = await collections.standings.distinct("league_name");
  let changedDocs = 0;
  let touchedLeagues = 0;

  for (const leagueName of leagues) {
    if (!leagueName) continue;
    const rows = await collections.standings
      .find({ league_name: leagueName })
      .toArray();

    const sorted = rows
      .map((row) => ({ row, rank: Number.parseInt(String(row.rank ?? ""), 10) || 0 }))
      .filter((entry) => entry.rank > 0)
      .sort((a, b) => a.rank - b.rank);

    if (sorted.length !== rows.length) {
      console.log(`[${leagueName}] ${rows.length} sətir var, ${sorted.length} sətir parse edildi - atlandi`);
      continue;
    }

    const writes: Array<{ updateOne: { filter: { _id: any }; update: any } }> = [];
    sorted.forEach((entry, index) => {
      const correct = String(index + 1);
      if (String(entry.row.rank) === correct) return;
      writes.push({
        updateOne: {
          filter: { _id: entry.row._id },
          update: { $set: { rank: correct } },
        },
      });
    });

    if (!writes.length) continue;
    touchedLeagues += 1;
    changedDocs += writes.length;
    console.log(`[${leagueName}] ${writes.length}/${rows.length} rank duzelldi`);

    if (!dryRun) {
      await collections.standings.bulkWrite(writes as any);
    }
  }

  console.log(
    `\n${dryRun ? "[DRY RUN] " : ""}${touchedLeagues} liga, ${changedDocs} sətir`,
  );
  await close();
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
