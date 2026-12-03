/**
 * Reads the statistics off a FootyStats head-to-head page.
 *
 * One anonymous request to the H2H page yields everything the match panel shows
 * for a pair: both sides' form split into overall / home / away, points per
 * game, the previous meetings, goals per match at the relevant venue, and a set
 * of published rates (over 2.5, under 2.5, BTTS, clean sheets, possession,
 * shots, win/draw/loss per half). That is why the panel is built on this page
 * rather than on a per-market odds page.
 *
 * Everything read here is taken from a real, logged-out page. The site marks
 * what it reserves for paying subscribers with `td.item.stat.locked`; those rows
 * are reported by name in `locked` so the UI can show them as unavailable
 * instead of printing a blank or a guess.
 */
import type { CheerioAPI } from "cheerio";

/** A cheerio selection, taken from the API type so it always matches. */
type Selection = ReturnType<CheerioAPI>;

/** One value per side, plus the site's own "Average" column where it gives one. */
export interface SideRate {
  home?: string;
  away?: string;
  average?: string;
}

/** A team's last five results, split the way the site splits them. */
export interface FormTriple {
  overall?: string;
  home?: string;
  away?: string;
}

export interface H2HMeeting {
  home: string;
  score: string;
  away: string;
  /** Which side the listing belongs to, from the row's `data-form`. */
  side?: "home" | "away";
}

export interface FootyStatsMatchStats {
  /** The two sides as the page titles them, e.g. "Bolivia National Team". */
  teams: { home: string; away: string };
  form: { home: FormTriple; away: FormTriple };
  /** Points per game. */
  ppg: SideRate;
  h2h: {
    matches?: number;
    homeWins?: number;
    draws?: number;
    awayWins?: number;
    /** Share of the H2H sample, e.g. "29". */
    homeShare?: string;
    drawShare?: string;
    awayShare?: string;
    meetings: H2HMeeting[];
  };
  /** Goals per match, with the venue each figure was measured at. */
  goals: { home?: string; away?: string; homeVenue?: string; awayVenue?: string };
  rates: {
    over25: SideRate;
    under25: SideRate;
    btts: SideRate;
    cleanSheet: SideRate;
    failedToScore: SideRate;
    possession: SideRate;
    drawFullTime: SideRate;
    shots: SideRate;
    shotsOnTarget: SideRate;
    winFirstHalf: SideRate;
    drawFirstHalf: SideRate;
    lossFirstHalf: SideRate;
    winSecondHalf: SideRate;
    drawSecondHalf: SideRate;
    lossSecondHalf: SideRate;
  };
  /** Rows the site keeps behind its paywall, by table and label. */
  locked: string[];
}

/**
 * `"WWLLL"` from a run of results.
 *
 * The two places the page prints form use different vocabularies: the tabbed
 * blocks write `class="form-run win"`, the hero writes `class="w"`. Both are
 * matched as whole class tokens, which also keeps the hero's `sm-invisible`
 * marker on the oldest result from being read as a letter.
 */
const LETTERS: [RegExp, string][] = [
  [/(^|\s)(win|w)(\s|$)/, "W"],
  [/(^|\s)(draw|d)(\s|$)/, "D"],
  [/(^|\s)(loss|l)(\s|$)/, "L"],
];

function lettersFrom($: CheerioAPI, $run: Selection | null): string | undefined {
  if (!$run || !$run.length) return undefined;
  const letters = $run
    .find("li, span")
    .map((_, el) => {
      const cls = $(el).attr("class") ?? "";
      for (const [pattern, letter] of LETTERS) {
        if (pattern.test(cls)) return letter;
      }
      return "";
    })
    .get()
    .join("");
  return letters || undefined;
}

/** Joins a `Key -> [home, away, (average)]` map into `SideRate` objects. */
function toRates(rows: Map<string, string[]>): Map<string, SideRate> {
  const out = new Map<string, SideRate>();
  for (const [key, values] of rows) {
    out.set(key, {
      home: values[0] || undefined,
      away: values[1] || undefined,
      average: values[2] || undefined,
    });
  }
  return out;
}

export function readFootyStatsMatchStats($: CheerioAPI): FootyStatsMatchStats {
  /* ---- the hero: team names, points per game, overall form -------------- */
  const hero = (side: "home" | "away") => $(`.hero-team.${side}`).first();
  const heroHome = hero("home");
  const heroAway = hero("away");

  const teams = {
    home: heroHome.find(".hero-team-name").first().text().trim() || readH1Side($, 1),
    away: heroAway.find(".hero-team-name").first().text().trim() || readH1Side($, 2),
  };

  const ppg: SideRate = {
    home: heroHome.find(".form-box").first().text().trim() || undefined,
    away: heroAway.find(".form-box").first().text().trim() || undefined,
  };

  const heroForms = {
    home: lettersFrom($, heroHome.find(".form-run-neo").first()) ?? undefined,
    away: lettersFrom($, heroAway.find(".form-run-neo").first()) ?? undefined,
  };

  /* ---- the tabbed blocks: overall / home / away, per side --------------- *
   * Each side gets one block holding three runs in a fixed order, but the
   * page does not label which side a block belongs to. The hero already
   * printed each side's overall run, so the blocks are matched back to the
   * hero by that letter; document order is only the fallback.              */
  const blocks: FormTriple[] = [];
  $("div.neo-team-overview").each((_, el) => {
    const runs = $(el).find("ul.form-run");
    if (runs.length < 3) return;
    blocks.push({
      overall: lettersFrom($, runs.eq(0)),
      home: lettersFrom($, runs.eq(1)),
      away: lettersFrom($, runs.eq(2)),
    });
  });

  let form: { home: FormTriple; away: FormTriple } = { home: {}, away: {} };

  if (blocks.length >= 2) {
    const first = blocks[0];
    const second = blocks[1];
    // The hero's overall run and a block's first run are the same string, which
    // is what identifies the block's side.
    if (heroForms.home && heroForms.away) {
      const homeIsFirst = first.overall === heroForms.home && second.overall !== heroForms.home;
      form = homeIsFirst ? { home: first, away: second } : { home: second, away: first };
    } else {
      form = { home: first, away: second };
    }
  }

  // The hero only ever shows the overall run, so it fills in any gap a block
  // left. The per-venue runs are not on the page otherwise and stay absent.
  form.home.overall ??= heroForms.home;
  form.away.overall ??= heroForms.away;

  /* ---- the H2H summary: sample size, record, shares -------------------- */
  const widget = "section.h2h-widget-neo";
  const winLine = $(`${widget} .row.cf.pr p`)
    .map((_, el) => $(el).text().replace(/\s+/g, " ").trim())
    .get()
    .filter(Boolean);

  const firstNumberIn = (label: string): number | undefined => {
    const hit = winLine.find((t) => new RegExp(`^${label}\\b`, "i").test(t));
    const m = hit ? /(\d+)/.exec(hit) : null;
    return m ? Number(m[1]) : undefined;
  };

  // "2 Wins" is printed once per side; the left-hand team is listed first.
  const winLines = winLine.filter((t) => /Wins$/i.test(t));
  const numIn = (t: string | undefined) => (t ? Number(/(\d+)/.exec(t)?.[1]) : NaN);
  const bar = (cls: string) =>
    $(`${widget} .bar-item.${cls}`).first().text().replace("%", "").trim() || undefined;

  const sampleText = $(`${widget} .lh14e p.ac.stat-human`).first().text();
  const matches = Number((/(\d+)\s*Matches/i.exec(sampleText) ?? [])[1]) || undefined;
  const homeWins = Number.isNaN(numIn(winLines[0])) ? firstNumberIn("Wins") : numIn(winLines[0]);
  const awayWins = Number.isNaN(numIn(winLines[winLines.length - 1]))
    ? undefined
    : numIn(winLines[winLines.length - 1]);

  // Some layouts print the draw count under a different label, but it is always
  // what is left of the sample once both win counts are known.
  const drawn = firstNumberIn("Draws");
  const draws =
    drawn ?? (matches && homeWins !== undefined && awayWins !== undefined
      ? matches - homeWins - awayWins
      : undefined);

  const h2h = {
    matches,
    homeWins,
    awayWins,
    draws: draws !== undefined && draws >= 0 ? draws : undefined,
    homeShare: bar("winner"),
    drawShare: bar("draw"),
    awayShare: bar("loser"),
    meetings: [] as H2HMeeting[],
  };

  /* ---- previous meetings ------------------------------------------------ */
  $(".h2h-history-results-wrapper > .h2h-history-row").each((_, el) => {
    const $row = $(el);
    const sides = $row.find(".team-name-box");
    const score = $row.find(".score-box").first().text().replace(/\s+/g, " ").trim();
    if (sides.length < 2 || !score) return;
    const side = $row.attr("data-form");
    h2h.meetings.push({
      home: sides.eq(0).text().trim(),
      score: score.replace(/\s+/g, ""),
      away: sides.eq(1).text().trim(),
      side: side === "away" ? "away" : side === "home" ? "home" : undefined,
    });
  });

  /* ---- goals per match, with the venue each figure came from ----------- */
  const goals: FootyStatsMatchStats["goals"] = {};
  $('section[data-tags="goals"] .line-chart-comparison').each((_, el) => {
    const $box = $(el);
    const rate = /([\d.]+)\s*Goals\s*\/\s*Match/i.exec($box.find(".bar").text());
    const side = $box.hasClass("sidea") ? "home" : "away";
    const caption = $box.find(".sub-text").first().text().replace(/\s+/g, " ").trim();
    if (rate) goals[side] = rate[1];
    if (caption) goals[side === "home" ? "homeVenue" : "awayVenue"] = caption;
  });

  /* ---- the comparison tables ------------------------------------------ *
   * Labels repeat across tables - "Over 2.5" means something different under
   * "Scored Per Game" than under "Match Goals" - so rows are collected per
   * table and only the ones the panel shows are kept.                       */
  const tables = new Map<string, Map<string, string[]>>();
  const locked: string[] = [];

  $("table.comparison-table-table").each((_, el) => {
    const $t = $(el);
    const heads = $t
      .find("thead th")
      .map((__, c) => $(c).text().replace(/\s+/g, " ").trim())
      .get();
    const caption = heads[0] || "";
    if (!caption) return;

    const rows = tables.get(caption) ?? new Map<string, string[]>();
    tables.set(caption, rows);

    $t.find("tbody tr").each((__, tr) => {
      const $r = $(tr);
      const label = $r.find("td.item.key").first().text().replace(/\s+/g, " ").trim();
      if (!label) return;
      const $vals = $r.find("td.item.stat");
      if ($vals.filter(".locked").length) {
        locked.push(`${caption} · ${label}`);
        return;
      }
      rows.set(
        label,
        $vals
          .map((___, v) => $(v).text().replace(/\s+/g, " ").trim())
          .get()
          .filter(Boolean),
      );
    });
  });

  const pick = (caption: string, ...labels: string[]): SideRate => {
    const rows = tables.get(caption);
    if (!rows) return {};
    for (const label of labels) {
      const values = rows.get(label);
      if (values?.length) {
        return { home: values[0] || undefined, away: values[1] || undefined, average: values[2] || undefined };
      }
    }
    return {};
  };

  const rates = {
    over25: pick("Match Goals", "Over 2.5"),
    under25: pick("Under X Goals", "Under 2.5"),
    btts: pick("Match Goals", "BTTS"),
    cleanSheet: pick("Conceded / Game", "Clean Sheets"),
    failedToScore: pick("Scored Per Game", "Failed To Score"),
    possession: pick("Misc Stats", "Average Possession"),
    drawFullTime: pick("Misc Stats", "Draw % FT"),
    shots: pick("Team Shots", "Shots / Match"),
    shotsOnTarget: pick("Team Shots", "Shots On Target / M"),
    winFirstHalf: pick("1H/2H WDL", "Win % 1st Half"),
    drawFirstHalf: pick("1H/2H WDL", "Draw % 1st Half"),
    lossFirstHalf: pick("1H/2H WDL", "Loss % 1st Half"),
    winSecondHalf: pick("1H/2H WDL", "Win % 2nd Half"),
    drawSecondHalf: pick("1H/2H WDL", "Draw % 2nd Half"),
    lossSecondHalf: pick("1H/2H WDL", "Loss % 2nd Half"),
  };

  return { teams, form, ppg, h2h, goals, rates, locked };
}

/** Falls back to the page title, e.g. "Bolivia National Team vs Paraguay ...". */
function readH1Side($: CheerioAPI, index: 1 | 2): string {
  const h1 = $("h1").first().text().replace(/\s+/g, " ").trim();
  const m = /^(.*?)\s+vs\s+(.*?)(?:\s*Stats,.*)?$/i.exec(h1);
  return m ? m[index].trim() : "";
}

/**
 * Reads one value out of a rates table by caption and label, for callers that
 * want a single figure rather than the whole set.
 */
export function readRate($: CheerioAPI, caption: string, label: string): SideRate {
  const $t = $(`table.comparison-table-table`)
    .filter((_, el) => $(el).find("thead th").first().text().trim() === caption)
    .first();
  const $r = $t.find("tbody tr").filter((_, tr) => $(tr).find("td.item.key").first().text().trim() === label);
  if (!$r.length || $r.find("td.item.stat").filter(".locked").length) return {};
  const values = $r
    .find("td.item.stat")
    .map((_, v) => $(v).text().replace(/\s+/g, " ").trim())
    .get()
    .filter(Boolean);
  return {
    home: values[0] || undefined,
    away: values[1] || undefined,
    average: values[2] || undefined,
  };
}
