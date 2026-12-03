/**
 * Backend Pydantic modelləri ilə eyni forma (backend/models.py).
 * Bu fayl frontend-in yegan məlumat mənbəyidir — komponentlər buradan tipləyir.
 */

export interface GameStats {
  games: number;
  xg_for: number;
  xg_against: number;
  goals_for: number;
  goals_against: number;
}

export interface TeamXGStats {
  team_id: string;
  team_name: string;
  team_logo: string;
  position: number;
  points: number;
  won: number;
  drawn: number;
  lost: number;
  goal_difference: string;
  form: string;
  last_30_games: GameStats;
  league_games: GameStats;
  cup_games: GameStats;
}

export interface League {
  id: string;
  name: string;
  country: string;
  logo: string;
}

export interface Last5Game {
  opponent: string;
  opponent_logo: string;
  home_away: string;
  score: string | null;
  xg_for: number;
  xg_against: number;
  date: string;
}

export interface Match {
  id: string;
  home_team: string;
  home_team_id: string;
  home_team_position: number;
  away_team: string;
  away_team_id: string;
  away_team_position: number;
  home_logo: string;
  away_logo: string;
  home_xg: number;
  away_xg: number;
  score: string | null;
  date: string;
  league: string;
  league_name: string;
  home_last5: Last5Game[];
  away_last5: Last5Game[];
}

/* ── /api/predictions ── */

/** misli.az əmsalları (scrape_misli_all.py) */
export interface MisliOdds {
  home_win?: string;
  draw?: string;
  away_win?: string;
  double_chance?: { "1X"?: string; "12"?: string; "X2"?: string };
  over_under?: { under?: string; over?: string };
  btts?: { yes?: string; no?: string };
}

/**
 * Betimate.
 *
 * Yalnız istifadəçinin şəxsi maşından gələn məlumatla dolur — `POST
 * /api/admin/betimate-ingest` ilə. Vercel-da işləyən avtomatik crawler-də
 * betimate YOXDUR, buna görə prodüksiyonda bu sahə həmişə boş qalır.
 */
export interface BetimateStats {
  home_win?: string;
  draw?: string;
  away_win?: string;
  over_2_5?: string;
  under_2_5?: string;
  btts_yes?: string;
  btts_no?: string;
  /** Qələbə ehtimalı faizlə, 1/X/2 üzrə. */
  win_pct?: { home?: string; draw?: string; away?: string };
  prediction?: string;
  probability?: string;
  note?: string;
}

export interface UpcomingMatch {
  date?: string;
  home?: string;
  away?: string;
  score?: string;
  league?: string;
}

export interface TopScorer {
  name?: string;
  team?: string;
  goals?: string | number;
  team_logo?: string;
}

export interface BetimateUpcoming {
  home: UpcomingMatch[];
  away: UpcomingMatch[];
}

/**
 * SportsGambler (sportsgambler.com).
 *
 * `prediction` tam mətn şərhdir; `tip*` sahələri matç səhifəsindəki seçim
 * kartındadır və `tip_market` həmin seçimin hansı bazara aid olduğunu deyir
 * (179 handicap, 136 1x2, 50 over_under, 37 btts).
 */
export interface SportsGamblerStats {
  prediction?: string;
  /** Proqnozlaşdırılan dəqiq hesab, e.g. "1-2". */
  correct_score?: string;
  /** Dəqiq hesabın əmsalları, e.g. `{ "2-1": "10.50" }`. */
  correct_score_odds?: Record<string, string>;
  /** Əmsalları kimin verdiyi, e.g. "Stake". */
  correct_score_book?: string;
  /** Seçim kartının başlığı, e.g. "United To Win @ 1.97". */
  tip?: string;
  tip_market?: string;
  tip_selection?: string;
  tip_odds?: string;
  link?: string;
}

/**
 * WinComparator (wincomparator.com).
 *
 * `odds` üç tərəflidir və `prediction` "1" | "X" | "2" olur — əvvəlki tipdə
 * yazılmış `{ "1x2": { outcome, prediction, probability, odds } }` şəkil
 * verilənlər bazasında heç vaxt yazılmayıb.
 */
export interface WinComparatorStats {
  odds?: { home?: number | string; draw?: number | string; away?: number | string };
  prediction?: string;
  /** Qələbə ehtimalı faizlə. */
  probability?: number | string;
  kickoff?: string;
}

/** oddslot (oddslot.com) */
export interface OddslotStats {
  home_percent?: string;
  away_percent?: string;
}

/** footystats komanda loqosu — səhifənin `data-img` yolu. */
export interface FootystatsKeyStats {
  winPercentage?: { home?: string; away?: string };
  pointsPerGame?: { home?: string; away?: string };
  averageGoalsScored?: { home?: string; away?: string };
}

/** Bir komandanın son 5 nəticəsi — saytın özü kimi ümumi / ev / səfır üzrə. */
export interface FootystatsForm {
  overall?: string;
  home?: string;
  away?: string;
}

/** Bir göstəricinin hər iki tərəf üzrə dəyəri + saytın öz "Average" sütunu. */
export interface FootystatsRate {
  home?: string;
  away?: string;
  average?: string;
}

export interface FootystatsMeeting {
  home: string;
  score: string;
  away: string;
  side?: "home" | "away";
}

/** H2H bölməsi — keçmiş qarşılaşmalar və ümumi müqayisə. */
export interface FootystatsH2H {
  matches?: number;
  homeWins?: number;
  awayWins?: number;
  draws?: number;
  homeShare?: string;
  drawShare?: string;
  awayShare?: string;
  meetings: FootystatsMeeting[];
}

/**
 * FootyStats (footystats.org) — proqnoz kartı + H2H səhifəsinin statistikası.
 *
 * `market`/`odds` proqnoz kartından gəlir ("Over 2.5 Goals", "Home Win",
 * "BTTS Yes"...), `match_stats` isə həmin matçın "View H2H Stats" səhifəsindən
 * oxunur: forma (son 5 ümumi/ev/səfır), keçmiş qarşılaşmalar, qol sayı və
 * Over/Under/BTTS ehtimal faizləri.
 */
export interface FootystatsMatchStats {
  teams: { home: string; away: string };
  form: { home: FootystatsForm; away: FootystatsForm };
  ppg: FootystatsRate;
  h2h: FootystatsH2H;
  goals: { home?: string; away?: string; homeVenue?: string; awayVenue?: string };
  rates: {
    over25: FootystatsRate;
    under25: FootystatsRate;
    btts: FootystatsRate;
    cleanSheet: FootystatsRate;
    failedToScore: FootystatsRate;
    possession: FootystatsRate;
    drawFullTime: FootystatsRate;
    shots: FootystatsRate;
    shotsOnTarget: FootystatsRate;
    winFirstHalf: FootystatsRate;
    drawFirstHalf: FootystatsRate;
    lossFirstHalf: FootystatsRate;
    winSecondHalf: FootystatsRate;
    drawSecondHalf: FootystatsRate;
    lossSecondHalf: FootystatsRate;
  };
  /** Saytın premium-da saxladığı sətirlər — UI onları "kilitli" göstərməlidir. */
  locked: string[];
}

export interface FootystatsStats {
  market?: string;
  odds?: string;
  league?: string;
  kickoff?: string;
  /** H2H səhifəsinin yolu. */
  link?: string;
  /** Komanda loqoları, ev / səfır sırasıyla. */
  logos?: [string, string];
  key_stats?: FootystatsKeyStats;
  match_stats?: FootystatsMatchStats;
}

export interface FixturePredictions {
  misli_odds?: MisliOdds | null;

  betimate_link?: string;
  betimate_home_win?: string;
  betimate_draw?: string;
  betimate_away_win?: string;
  betimate_score?: string;
  betimate_stats?: BetimateStats;
  betimate_upcoming?: BetimateUpcoming;

  sportsgambler_link?: string;
  sportsgambler_stats?: SportsGamblerStats;

  wincomparator_link?: string;
  wincomparator_stats?: WinComparatorStats;

  oddslot_link?: string;
  oddslot_stats?: OddslotStats;

  footystats_link?: string;
  footystats_stats?: FootystatsStats;

  top_scorers?: TopScorer[];
}

export interface PredictionItem {
  league_name: string;
  home_team: string;
  away_team: string;
  date: string;
  date_az: string;
  time: string;
  time_az: string;
  home_logo: string;
  away_logo: string;
  predictions: FixturePredictions | null;
}

/* ── Top / Bottom ── */

export interface TopBottomTeam {
  team_name?: string;
  team_logo?: string;
  league_name?: string;
  position?: number;
  points?: number;
  team_id?: string;
}

export interface TopBottomTeams {
  top_teams: TopBottomTeam[];
  bottom_teams: TopBottomTeam[];
}

export interface TopBottomMatch {
  home_team: string;
  away_team: string;
  date?: string;
  time?: string;
  league_name?: string;
  home_logo?: string;
  away_logo?: string;
  home_position?: number;
  away_position?: number;
}

/**
 * /api/top-bottom/predictions
 *
 * PredictionItem-ın eynisidir, üstəlik hər iki tərəfin cədvəldəki yerini
 * (home_position / away_position) və cədvəlin ölçüsünü daşıyır. Top/bottom
 * səhifəsi bu forma görə proqnozlar səhifəsinin sətir komponentini təkrar
 * istifadə edir — əmsal sütunları və açılan statistika paneli eynidir.
 */
export interface TopBottomPrediction extends PredictionItem {
  home_position: number;
  away_position: number;
  /** Cədvəldəki komanda sayı, məs. 20. */
  league_size: number;
  league_slug: string;
  top_n: number;
  bottom_n: number;
}

/* ── FootyStats səhifələri (scrapeFootyStats.py) ── */

export interface FootyStatsTable {
  title: string;
  headers: string[];
  rows: (string | null)[][];
}

export interface FootyStatsPage {
  page: string;
  page_title: string;
  url: string;
  tables: FootyStatsTable[];
}

export interface FootyStatsPageIndexItem {
  page: string;
  page_title: string;
  url: string;
}

/* ── Admin ── */

export interface ScrapeToggles {
  footystats_games: boolean;
  misli: boolean;
  oddslot: boolean;
  wincomparator_links: boolean;
  wincomparator_predictions: boolean;
  footystats_links: boolean;
  footystats_predictions: boolean;
  betimate_links: boolean;
  betimate_predictions: boolean;
  sportsgambler_links: boolean;
  sportsgambler_predictions: boolean;
}

export interface PipelineScraperStats {
  with_link?: number;
  with_prediction?: number;
  /** Bu icradan əlavə olunan məlumat sayı */
  this_run?: { link?: number; prediction?: number };
}

export interface PipelineReport {
  total_fixtures: number;
  per_scraper: Record<string, PipelineScraperStats>;
  failed_steps?: string[];
  notes?: string[];
  /** Pipeline dayandırıldısa səbəb */
  aborted?: string;
}

export interface PipelineState {
  is_running: boolean;
  current_step: string;
  current_step_index: number;
  total_steps: number;
  progress: number;
  /** "idle" | "running" | "completed" | "partial" | "error" */
  step_status: string;
  error: string;
  report: PipelineReport | null;
  /** Addım addım stdout — "heç nə olmur" problemini görünür edir */
  log: string[];
  started_at: string | null;
  finished_at: string | null;
}

export interface FsStatsPipelineState {
  is_running: boolean;
  progress: number;
  current_page: string;
}

export interface LeagueConfig {
  _id?: string;
  name: string;
  slug?: string;
  country?: string;
  logo?: string;
  enabled?: boolean;
  wincomparator_link?: string;
  betimate_link?: string;
  sportsgambler_link?: string;
  footystats_link?: string;
}

export interface AdminTeam {
  _id: string;
  name: string;
  league_id: string;
  logo: string;
  aliases: string[];
}

export interface AuthUser {
  id: string;
  nickname: string;
  role: string;
  created_at?: string;
}
