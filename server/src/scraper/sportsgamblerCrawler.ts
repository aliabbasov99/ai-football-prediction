import { collections } from "../db";
import { ensureAliasMap } from "./alias";
import { parseTimeAndDayMonth } from "./dates";
import { syncScrapedMatches } from "./fixtureSync";
import { fetchCheerio } from "./http";
import { pool } from "./pool";

export interface SportsGamblerPrediction {
  homeTeam: string;
  awayTeam: string;
  prediction: string;
  correctScore: string;
  /** kickoff as ISO `YYYY-MM-DDTHH:MM`, from the row's `.pml-meta`. */
  kickoff?: string;
  leagueName?: string;
}

/**
 * Reads a `.pml-meta` line such as `19:30 Sun 20/09 - Premier League`.
 *
 * SportsGambler omits the year, and the page lists finished matches alongside
 * upcoming ones, so `parseTimeAndDayMonth` picks the year that lands the date
 * closest to today. The page also names the competition more precisely than
 * the configured league, so the row's own name wins when present.
 */
function parseMeta(text: string): { kickoff?: string; leagueName?: string } {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return {};

  const kickoffMatch = /(\d{1,2}:\d{2})\s+\w{3}\s+(\d{1,2}\/\d{1,2})/.exec(clean);
  const parts = kickoffMatch ? parseTimeAndDayMonth(kickoffMatch[1], kickoffMatch[2]) : undefined;

  const league = /\s-\s([^-|]+?)(?:\s*[|\-]|$)/.exec(clean);

  return {
    kickoff: parts ? `${parts.date}T${parts.time}` : undefined,
    leagueName: league ? league[1].trim() : undefined,
  };
}

/**
 * Scrapes betting tips and correct scores from SportsGambler.com.
 */
export async function scrapeSportsGamblerPredictions(): Promise<{ matched: number; totalScraped: number }> {
  await ensureAliasMap();

  const leagues = await collections.leaguesConfig
    .find({ sportsgambler_link: { $exists: true, $ne: "" } })
    .toArray();

  const scrapedItems: SportsGamblerPrediction[] = [];

  console.log(`[sportsgambler] ${leagues.length} lig səhifəsi oxunur...`);

  await pool(
    leagues,
    async (league) => {
      const link = String(league.sportsgambler_link || "").trim();
      if (!link) return;

      const url = link.startsWith("http") ? link : `https://www.sportsgambler.com/${link.replace(/^\//, "")}`;

      const { $ } = await fetchCheerio(url, { cache: true });
      if (!$) return;

      // Match rows are `.pml-row`, with the two names in `.pml-teams` and the
      // tip in the row's article link. The previous selectors named classes
      // the site no longer serves - `match-preview-wrapper`, `tpbot_tip`,
      // `cs-score` do not appear anywhere in the page - so 52 league pages
      // were fetched and nothing was ever read out of them.
      $(".pml-row").each((_, el) => {
        const $row = $(el);
        const teams = $row.find(".pml-teams");
        if (teams.length < 2) return;

        const homeTeam = $(teams[0]).text().replace(/\s+/g, " ").trim();
        const awayTeam = $(teams[1]).text().replace(/\s+/g, " ").trim();
        if (!homeTeam || !awayTeam) return;

        // The tip is a paragraph of prose ending in "Read more".
        const prediction = $row
          .find("a[href*='-vs-']")
          .first()
          .text()
          .replace(/\s+/g, " ")
          .replace(/\s*Read more\s*$/i, "")
          .trim();

        // The correct score is not on the list page; it is only on the
        // individual match page, which is not fetched here.
        if (prediction) {
          // `.pml-meta` reads "19:30 Sun 20/09 - Premier League": the kickoff
          // and the competition are both in the row, so a fixture can be
          // created without a second request per match.
          const meta = parseMeta($row.find(".pml-meta").first().text());

          scrapedItems.push({
            homeTeam,
            awayTeam,
            prediction,
            correctScore: "",
            kickoff: meta?.kickoff,
            leagueName: meta?.leagueName ?? String(league.name ?? ""),
          });
        }
      });
    },
    { concurrency: 3 },
  );

  console.log(`[sportsgambler] ${scrapedItems.length} proqnoz tapıldı. DB ilə uyğunlaşdırılır...`);

  const result = await syncScrapedMatches(scrapedItems, {
    label: "sportsgambler",
    predictionField: "predictions.sportsgambler_stats",
    buildPrediction: (p) => ({
      prediction: p.prediction,
      correct_score: p.correctScore,
    }),
    // The page mixes finished and upcoming matches, and a tip for a game last
    // Saturday is still worth keeping.
    toleranceDays: 3,
  });

  return { matched: result.matched + result.created, totalScraped: result.totalScraped };
}
