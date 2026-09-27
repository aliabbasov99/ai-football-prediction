import { discoverWinComparatorLeagues } from "./src/scraper/sources/wincomparator";
import { discoverBetimateLeagues } from "./src/scraper/sources/betimate";
import { impersonationAvailable } from "./src/scraper/http";
import { config } from "./src/config";

async function test() {
  console.log("Impersonation available:", await impersonationAvailable());
  console.log("Browser profile:", `${config.impersonation.browser}/${config.impersonation.os}`);

  console.log("\n--- 1. Testing Wincomparator Discovery ---");
  const winHits = await discoverWinComparatorLeagues();
  console.log(`Wincomparator tapildi: ${winHits.length} liqa`);
  if (winHits.length > 0) {
    console.log("Sample:", winHits.slice(0, 3));
  }

  console.log("\n--- 2. Testing Betimate Discovery ---");
  const betHits = await discoverBetimateLeagues();
  console.log(`Betimate tapildi: ${betHits.length} liqa`);
  if (betHits.length > 0) {
    console.log("Sample:", betHits.slice(0, 3));
  }

  process.exit(0);
}

test().catch(console.error);
