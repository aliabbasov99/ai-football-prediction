import type { CheerioAPI } from "cheerio";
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
  /** Absolute URL of the match page, where the tip card and correct score live. */
  matchUrl?: string;
}

/** The tip card and the correct score only exist on the match page. */
interface SportsGamblerDetail {
  /** Verbatim card text, e.g. "Over 2.5 Goals @ 1.98". */
  tip: string;
  /** Which market the tip is in, so the UI can group it with the other odds. */
  market: string;
  selection: string;
  odds: string;
  /** Their predicted score, e.g. "1 - 2". */
  correctScore: string;
  /** Correct-score price list, e.g. `{ "2-1": "10.50", "1-1": "7.00" }`. */
  correctScoreOdds: Record<string, string>;
  /** Bookmaker the prices are quoted from, e.g. "Stake". */
  bookmaker: string;
}

/**
 * Works out which market a tip belongs to.
 *
 * The card prints one sentence - "United To Win @ 1.97", "Norwich Asian Hcp -1
 * @ 1.84", "Over 2.5 Goals @ 1.98" - so the market is only stated in prose.
 * Classifying it here is what lets the match panel show the tip next to the
 * equivalent market instead of in a free-text box.
 */
function classifyTip(text: string): string {
  const t = text.toLowerCase();
  if (/\basian\b|\bhcp\b|\bhandicap\b/.test(t)) return "handicap";
  if (/\bboth teams\b|\bbtts\b/.test(t)) return "btts";
  // "Over 2.5" has to be tested before the plain "over" rule below, otherwise
  // it would be read as a total-goals market without its line.
  if (/\bover\b|\bunder\b/.test(t)) return "over_under";
  if (/\bto win\b|\bto draw\b/.test(t)) return "1x2";
  if (/\bto score\b|\bscorer\b/.test(t)) return "scorer";
  if (/\bcard\b/.test(t)) return "cards";
  if (/\bcorner\b/.test(t)) return "corners";
  return "";
}

/** Reads the `tip--card` block and the correct score off a match page. */
function readDetail($: CheerioAPI): SportsGamblerDetail {
  const title = $(".tip--card .tip--card__title")
    .first()
    .text()
    .replace(/\s+/g, " ")
    .trim();

  // "Over 2.5 Goals @ 1.98" -> selection "Over 2.5 Goals", odds "1.98". The odds
  // sit in the sibling `.tpbot_comp` logo, not in the title, so splitting on the
  // "@" is the only place the price appears.
  const at = /\s*@\s*([\d.]+)\s*$/.exec(title);
  const selection = at ? title.slice(0, at.index).trim() : title;
  const odds = at ? at[1] : "";

  // "Fulham 1 - 2 Man United" - the predicted score sits between the two names.
  const csHeader = $(".correct-score-header").first().text().replace(/\s+/g, " ").trim();
  const scoreM = /\b(\d+)\s*-\s*(\d+)\b/.exec(csHeader);

  /* The price list is one button per selection, each holding the score and its
   * price, and a row holds three of them - so the pair has to be read per
   * button rather than per list item. The button also names the bookmaker,
   * which the panel shows as the source of the price. */
  const correctScoreOdds: Record<string, string> = {};
  let bookmaker = "";
  $("ul.correct-score-mabeto .mabeto-btn").each((_, el) => {
    const $btn = $(el);
    const score = $btn.find(".mabeto-btn-no").first().text().trim();
    const price = $btn.find(".mabeto-btn-odd").first().text().trim();
    if (/^\d+\s*-\s*\d+$/.test(score) && price) {
      correctScoreOdds[score.replace(/\s+/g, "")] = price;
    }
    if (!bookmaker) {
      const alt = $btn
        .closest("li")
        .find(".beton img")
        .first()
        .attr("alt");
      bookmaker = alt ? alt.replace(/\s*Logo$/i, "").trim() : "";
    }
  });

  return {
    tip: title,
    market: classifyTip(selection),
    selection,
    odds,
    correctScore: scoreM ? `${scoreM[1]}-${scoreM[2]}` : "",
    correctScoreOdds,
    bookmaker,
  };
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

        if (prediction) {
          // `.pml-meta` reads "19:30 Sun 20/09 - Premier League": the kickoff
          // and the competition are both in the row, so a fixture can be
          // created without a second request per match.
          const meta = parseMeta($row.find(".pml-meta").first().text());
          const href = $row.find("a[href*='-vs-']").first().attr("href");

          scrapedItems.push({
            homeTeam,
            awayTeam,
            prediction,
            correctScore: "",
            kickoff: meta?.kickoff,
            leagueName: meta?.leagueName ?? String(league.name ?? ""),
            matchUrl: href
              ? href.startsWith("http")
                ? href
                : `https://www.sportsgambler.com${href}`
              : undefined,
          });
        }
      });
    },
    { concurrency: 3 },
  );

  console.log(`[sportsgambler] ${scrapedItems.length} proqnoz tapıldı.`);
  console.log(`[sportsgambler] matç səhifələri oxunur (tip card + correct score)...`);

  // The list page only carries a paragraph of prose. The structured tip
  // ("Over 2.5 Goals @ 1.98") and the correct score are on the match page, so
  // each match is fetched once and the two are merged.
  const byUrl = new Map<string, SportsGamblerDetail>();
  const withUrl = scrapedItems.filter((p) => p.matchUrl);

  await pool(
    withUrl,
    async (item) => {
      const url = item.matchUrl!;
      if (byUrl.has(url)) return;
      try {
        const page = await fetchCheerio(url, { cache: true });
        if (!page.$) return;
        const detail = readDetail(page.$);
        // A page that has neither a tip card nor a score says nothing useful,
        // so it is not stored as an empty shell.
        if (detail.tip || detail.correctScore) byUrl.set(url, detail);
      } catch {
        // A single unreachable match page must not stop the league.
      }
    },
    { concurrency: 4 },
  );

  console.log(`[sportsgambler] ${byUrl.size} matç səhifəsindən tip/xal götürüldü.`);

  const result = await syncScrapedMatches(scrapedItems, {
    label: "sportsgambler",
    predictionField: "predictions.sportsgambler_stats",
    buildPrediction: (p) => {
      const detail = p.matchUrl ? byUrl.get(p.matchUrl) : undefined;
      const stats: Record<string, unknown> = {
        prediction: p.prediction,
        correct_score: detail?.correctScore ?? p.correctScore,
      };

      if (detail?.tip) {
        stats.tip = detail.tip;
        stats.tip_market = detail.market;
        stats.tip_selection = detail.selection;
        if (detail.odds) stats.tip_odds = detail.odds;
      }
      if (detail?.correctScoreOdds && Object.keys(detail.correctScoreOdds).length) {
        stats.correct_score_odds = detail.correctScoreOdds;
        if (detail.bookmaker) stats.correct_score_book = detail.bookmaker;
      }
      if (p.matchUrl) stats.link = p.matchUrl;

      return stats;
    },
    // The page mixes finished and upcoming matches, and a tip for a game last
    // Saturday is still worth keeping.
    toleranceDays: 3,
  });

  return { matched: result.matched + result.created, totalScraped: result.totalScraped };
}
