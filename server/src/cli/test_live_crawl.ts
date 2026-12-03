import { connect, collections, close } from "../db";
import { scrapeGamesAndStandings } from "../scraper/games";
import { scrapeOddslotPredictions } from "../scraper/oddslotCrawler";
import { scrapeSportsGamblerPredictions } from "../scraper/sportsgamblerCrawler";
import { scrapeMisliOdds } from "../scraper/misliCrawler";
import { scrapeFootyStatsPredictions } from "../scraper/footystatsCrawler";

async function main() {
  console.log("=== Canlı Crawl Testi Başlayır ===");
  await connect();

  const leagueCount = await collections.leaguesConfig.countDocuments();
  const fsCount = await collections.leaguesConfig.countDocuments({
    footystats_link: { $exists: true, $ne: "" },
  });
  console.log(`MongoDB Atlas-da ${leagueCount} liqa var (${fsCount} ədəd footystats_link ilə).`);

  // 1. Crawl Games & Standings (Limit 2 leagues for rapid verification)
  console.log("\n--- 1. Oyunlar və Turnir Cədvəli (Standings & Fixtures) çəkilir ---");
  const gameStats = await scrapeGamesAndStandings({ limit: 2 });
  console.log("Oyun nəticələri:", JSON.stringify(gameStats, null, 2));

  // Check fixtures count in DB
  const fixturesCount = await collections.fixtures.countDocuments();
  const standingsCount = await collections.standings.countDocuments();
  console.log(`DB-də Fixtures: ${fixturesCount}, Standings: ${standingsCount}`);

  // Show a sample fixture
  const sampleFixture = await collections.fixtures.findOne({});
  if (sampleFixture) {
    console.log("Nümunə oyun:", {
      league: sampleFixture.league,
      home: sampleFixture.home_team,
      away: sampleFixture.away_team,
      date: sampleFixture.match_date,
      time: sampleFixture.match_time,
      status: sampleFixture.status,
    });
  }

  // 2. Oddslot Predictions Test
  console.log("\n--- 2. Oddslot ehtimalları çəkilir ---");
  const oddslotStats = await scrapeOddslotPredictions();
  console.log("Oddslot nəticələri:", JSON.stringify(oddslotStats, null, 2));

  // 3. SportsGambler Predictions Test
  console.log("\n--- 3. SportsGambler proqnozları çəkilir ---");
  const sgStats = await scrapeSportsGamblerPredictions();
  console.log("SportsGambler nəticələri:", JSON.stringify(sgStats, null, 2));

  // 4. Misli Odds Test
  console.log("\n--- 4. Misli.az əmsalları çəkilir ---");
  const misliStats = await scrapeMisliOdds();
  console.log("Misli nəticələri:", JSON.stringify(misliStats, null, 2));

  // 5. FootyStats Predictions Test
  console.log("\n--- 5. FootyStats proqnozları çəkilir ---");
  const fsPredStats = await scrapeFootyStatsPredictions();
  console.log("FootyStats proqnoz nəticələri:", JSON.stringify(fsPredStats, null, 2));

  console.log("\n=== Canlı Crawl Testi Tamamlandı! ===");
  await close();
}

main().catch((err) => {
  console.error("Test xətası:", err);
  process.exit(1);
});
