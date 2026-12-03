/** Minimal shape of the prediction payload, for the logic probe only. */
export interface FixturePredictions {
  misli_odds?: {
    home_win?: string;
    draw?: string;
    away_win?: string;
    double_chance?: { "1X"?: string; "12"?: string; "X2"?: string };
    over_under?: { over?: string; under?: string };
    btts?: { yes?: string; no?: string };
  };
  betimate_stats?: {
    home_win?: string;
    draw?: string;
    away_win?: string;
    over_2_5?: string;
    under_2_5?: string;
    btts_yes?: string;
    btts_no?: string;
  };
  wincomparator_stats?: { odds?: { home?: number | string; draw?: number | string; away?: number | string } };
}

export interface PredictionItem {
  home_team: string;
  away_team: string;
  date: string;
  predictions: FixturePredictions | null;
}
