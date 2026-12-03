import { collections } from "../db";
import { fetchCheerio } from "./http";
import { ensureAliasMap, resolveTeamName } from "./alias";
import { pool } from "./pool";
import { config } from "../config";

export interface GameScrapeStats {
  leaguesScraped: number;
  standingsCount: number;
  fixturesCount: number;
  errors: string[];
}

/**
 * Formats a kickoff for storage.
 *
 * `date` is ISO `YYYY-MM-DD`, not the human text this used to write
 * ("Saturday, September 26 2026"). Mongo sorts strings lexicographically, so
 * the text form made every date range query wrong.
 */
function formatMatchDate(tsSeconds: number): { dateStr: string; timeStr: string } {
  const d = new Date(tsSeconds * 1000);
  const hours = String(d.getUTCHours()).padStart(2, "0");
  const mins = String(d.getUTCMinutes()).padStart(2, "0");

  return {
    dateStr: d.toISOString().slice(0, 10),
    timeStr: `${hours}:${mins}`,
  };
}

/**
 * Scrapes standings & fixtures from FootyStats for all configured leagues.
 */
export async function scrapeGamesAndStandings(options?: {
  limit?: number;
  leagueSlugs?: string[];
}): Promise<GameScrapeStats> {
  await ensureAliasMap();

  let leagues = await collections.leaguesConfig
    .find({ footystats_link: { $exists: true, $ne: "" } })
    .toArray();

  if (options?.leagueSlugs?.length) {
    const filter = new Set(options.leagueSlugs);
    leagues = leagues.filter((l) => filter.has(l.slug) || filter.has(l.name));
  }

  if (options?.limit && options.limit > 0) {
    leagues = leagues.slice(0, options.limit);
  }

  console.log(`[games] ${leagues.length} lig üçün oyunlar və cədvəllər çəkilir...`);

  let totalStandings = 0;
  let totalFixtures = 0;
  const errors: string[] = [];
  let completed = 0;

  await pool(
    leagues,
    async (league) => {
      const link = String(league.footystats_link || "").trim();
      if (!link) return;

      const base = link.replace(/\/fixtures\/?$/, "");
      const standingsUrl = base.startsWith("http") ? base : `https://footystats.org/${base}`;
      const fixturesUrl = `${standingsUrl}/fixtures`;
      const leagueName = league.name;
      const leagueId = String(league._id);

      try {
        // 1. Standings
        const { $: $standings } = await fetchCheerio(standingsUrl, { cache: true });
        if ($standings) {
          const standingsOps: any[] = [];
          const now = new Date();

          $standings("table.full-league-table tbody tr, table.league-table tbody tr, table tbody tr").each(
            (_, row) => {
              const $row = $standings(row);
              // `.find(a, b).text()` joins EVERY match, so a row that has both
              // `td.position span` and `td:first-child` produced "10" + "10"
              // and rank was written to Mongo as "1010". Take the first
              // non-empty candidate instead.
              const rankNum = ["td.position span", "td.pos span", "td:first-child"]
                .map((sel) => $row.find(sel).first().text().trim())
                .find((text) => /^\d{1,2}$/.test(text));
              if (!rankNum) return;
              const rankValue = Number.parseInt(rankNum, 10);

              const teamLink = $row.find("td.team a, td.team-name a, td:nth-child(2) a");
              const rawTeamName = teamLink.text().trim();
              if (!rawTeamName || rawTeamName.toLowerCase() === "team") return;

              const teamName = resolveTeamName(rawTeamName);
              const played = Number.parseInt($row.find("td.mp").text().trim(), 10) || 0;
              const won = Number.parseInt($row.find("td.win").text().trim(), 10) || 0;
              const drawn = Number.parseInt($row.find("td.draw").text().trim(), 10) || 0;
              const lost = Number.parseInt($row.find("td.loss").text().trim(), 10) || 0;
              const goalsFor = Number.parseInt($row.find("td.gf").text().trim(), 10) || 0;
              const goalsAgainst = Number.parseInt($row.find("td.ga").text().trim(), 10) || 0;
              const points = Number.parseInt($row.find("td.points").text().trim(), 10) || 0;
              const goalDiff = $row.find("td.gd").text().trim() || String(goalsFor - goalsAgainst);

              const formRun: string[] = [];
              $row.find("td.form ul.form-run li a, td.form li").each((_, li) => {
                const letter = $standings(li).text().trim().toUpperCase();
                if (letter === "W" || letter === "D" || letter === "L") {
                  formRun.push(letter);
                }
              });

              let logo = $row.find("td.crest img, td.team img, td img").attr("src") || "";
              if (logo && logo.startsWith("//")) logo = `https:${logo}`;
              if (logo) logo = logo.replace("_thumb", "");

              standingsOps.push({
                updateOne: {
                  filter: { team: teamName, league_name: leagueName },
                  update: {
                    $set: {
                      team: teamName,
                      league_name: leagueName,
                      rank: String(rankValue),
                      played,
                      won,
                      drawn,
                      lost,
                      goals_for: goalsFor,
                      goals_against: goalsAgainst,
                      goal_difference: goalDiff,
                      points,
                      last_games: formRun.slice(0, 5),
                      team_logo: logo,
                      updated_at: now,
                    },
                  },
                  upsert: true,
                },
              });

              // Ensure team has logo in teams collection
              if (logo) {
                void collections.teams.updateOne(
                  { name: teamName, league_id: leagueId },
                  { $setOnInsert: { aliases: [] }, $set: { logo } },
                  { upsert: true },
                );
              }
            },
          );

          if (standingsOps.length) {
            await collections.standings.bulkWrite(standingsOps);
            totalStandings += standingsOps.length;
          }
        }

        // 2. Fixtures
        const { $: $fixtures } = await fetchCheerio(fixturesUrl, { cache: true });
        if ($fixtures) {
          const fixturesOps: any[] = [];
          const now = new Date();

          $fixtures("ul.match.row.cf").each((_, mu) => {
            const $mu = $fixtures(mu);

            const tsAttr =
              $mu.find("li.date").attr("data-time") ||
              $mu.find("[data-time]").attr("data-time") ||
              $mu.find("[data-match-time]").attr("data-match-time");
            const timestamp = tsAttr ? Number.parseInt(tsAttr, 10) : undefined;
            if (!timestamp) return;

            const { dateStr, timeStr } = formatMatchDate(timestamp);

            const rawHome = $mu.find("a.team.home span.hover-modal-parent").first().text().trim();
            const rawAway = $mu.find("a.team.away span.hover-modal-parent").first().text().trim();
            if (!rawHome || !rawAway) return;

            const homeTeam = resolveTeamName(rawHome);
            const awayTeam = resolveTeamName(rawAway);

            const matchStatus = $mu.find("[data-match-status]").attr("data-match-status") || "incomplete";
            const score = $mu.find(".ft-score").first().text().trim();

            const oddsSpans = $mu.find("li.match-stats span.col-lg-4");
            const homeOdds = oddsSpans.eq(0).text().trim();
            const drawOdds = oddsSpans.eq(1).text().trim();
            const awayOdds = oddsSpans.eq(2).text().trim();

            fixturesOps.push({
              updateOne: {
                filter: {
                  league_name: leagueName,
                  home_team: homeTeam,
                  away_team: awayTeam,
                  date: dateStr,
                },
                update: {
                  $set: {
                    league_name: leagueName,
                    home_team: homeTeam,
                    away_team: awayTeam,
                    date: dateStr,
                    time: timeStr,
                    timestamp,
                    match_status: matchStatus,
                    score,
                    home_odds: homeOdds,
                    draw_odds: drawOdds,
                    away_odds: awayOdds,
                    updated_at: now,
                  },
                },
                upsert: true,
              },
            });
          });

          if (fixturesOps.length) {
            await collections.fixtures.bulkWrite(fixturesOps);
            totalFixtures += fixturesOps.length;
          }
        }

        completed += 1;
        if (completed % 5 === 0 || completed === leagues.length) {
          console.log(`  [games] ${completed}/${leagues.length} lig tamamlandı (+${totalFixtures} oyun)`);
        }
      } catch (err: any) {
        const msg = `[games] ${league.name} xətası: ${err.message || String(err)}`;
        console.error(msg);
        errors.push(msg);
      }
    },
    { concurrency: Math.min(4, config.crawl.concurrency) },
  );

  console.log(`[games] Bitdi: ${totalStandings} cədvəl sətri, ${totalFixtures} oyun yazıldı.`);
  return {
    leaguesScraped: completed,
    standingsCount: totalStandings,
    fixturesCount: totalFixtures,
    errors,
  };
}
