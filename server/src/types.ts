/** Shared API and domain types. Mirrors backend/models.py. */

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

export interface AuthUser {
  id: string;
  nickname: string;
  role: string;
  created_at: string;
}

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

export type StepStatus = "idle" | "running" | "completed" | "partial" | "error";

export interface PipelineReport {
  report: string;
  scrapers?: Record<string, unknown>;
  failed_steps?: string[];
  notes?: string[];
  aborted?: boolean;
  [key: string]: unknown;
}

export interface PipelineState {
  is_running: boolean;
  current_step: string;
  current_step_index: number;
  total_steps: number;
  progress: number;
  step_status: StepStatus;
  error: string;
  report: PipelineReport | null;
  log: string[];
  started_at: string | null;
  finished_at: string | null;
}

export interface FsStatsPipelineState {
  is_running: boolean;
  progress: number;
  current_page: string;
}

/** Per-league link fields the crawler fills in. */
export interface LeagueLinks {
  footystats_link?: string;
  wincomparator_link?: string;
  betimate_link?: string;
  sportsgambler_link?: string;
  oddslot_link?: string;
  misli_link?: string;
  [key: string]: string | undefined;
}

export const LINK_FIELDS = [
  "footystats_link",
  "wincomparator_link",
  "betimate_link",
  "sportsgambler_link",
  "oddslot_link",
  "misli_link",
] as const;

export type LinkField = (typeof LINK_FIELDS)[number];
