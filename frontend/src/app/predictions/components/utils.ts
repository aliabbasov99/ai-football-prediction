import type { BetimateStats, FixturePredictions, PredictionItem } from "@/types/football";
import { splitForm } from "@/lib/utils";

/**
 * Formu hər bir nəticə ayrı hərf olacaq şəkildə açır.
 *
 * Mənbələr formu üç cür yazır və üçü də bazada fərqlidir (`["W","W"]`,
 * `"W D L"`, `"WWWWW"` — FootyStats bitişik yazır). Tək tətbiq olunan
 * `splitForm` bunu edir; burada yalnız proqnoz komponentlərinin adı var.
 */
export function parseForm(form: string | string[] | null | undefined): string[] {
  return splitForm(form);
}

/** Matçın unikal açarı — kupon məhsullarını bir-birindən ayırmaq üçün. */
export function matchKey(item: PredictionItem): string {
  return `${item.home_team}|${item.away_team}|${item.date}`;
}

export type OddsSource =
  | "misli"
  | "betimate"
  | "oddslot"
  | "wincomparator"
  | "sportsgambler"
  | "footystats";

export interface SourceInfo {
  id: OddsSource;
  label: string;
  has: boolean;
  href?: string;
}

/** Hansı mənbələrin bu matç üçün məlumatı var? */
export function availableSources(predictions: FixturePredictions | null): SourceInfo[] {
  const p = predictions ?? {};
  return [
    { id: "misli", label: "Misli", has: Boolean(p.misli_odds) },
    { id: "betimate", label: "Betimate", has: Boolean(p.betimate_stats), href: p.betimate_link },
    { id: "oddslot", label: "Oddslot", has: Boolean(p.oddslot_stats), href: p.oddslot_link },
    {
      id: "wincomparator",
      label: "WinComparator",
      has: Boolean(p.wincomparator_stats),
      href: p.wincomparator_link,
    },
    {
      id: "sportsgambler",
      label: "SportsGambler",
      has: Boolean(p.sportsgambler_stats),
      href: p.sportsgambler_link,
    },
    {
      id: "footystats",
      label: "FootyStats",
      has: Boolean(p.footystats_stats),
      href: p.footystats_link,
    },
  ];
}

/**
 * Mənbə loqoları.
 *
 * Sayt loqoları logo `public/imgs/sources/` altındadır — mənbə saytın öz
 * loqosu ilə rəsmi bir əlaqəsi yoxdur, sadəcə paneldə tanınan nişandır.
 */
export const SOURCE_LOGOS: Record<OddsSource, string> = {
  misli: "/imgs/sources/misli.svg",
  betimate: "/imgs/sources/betimate.svg",
  oddslot: "/imgs/sources/oddslot.svg",
  wincomparator: "/imgs/sources/wincomparator.svg",
  sportsgambler: "/imgs/sources/sportsgambler.svg",
  footystats: "/imgs/sources/footystats.svg",
};

/* ------------------------------------------------------------------ *
 * Bazarlar
 * ------------------------------------------------------------------ */

export type MarketId = "1x2" | "dc" | "ou25" | "btts";

export interface MarketDef {
  id: MarketId;
  /** Paneldə görünən başlıq. */
  label: string;
  /** Kuponda görünən başlıq. */
  couponLabel: string;
  selections: { id: string; label: string }[];
}

/**
 * Səhifədə həmişə göstərilən bazarlar.
 *
 * Siyahı sabitdir və heç bir mənbədən asılı deyil — bu, heç nə yığılmayan bir
 * matçda də bazarların "kilitli" (kilitli) vəziyyətdə görünməsinin qarantorudur.
 */
export const MARKETS: MarketDef[] = [
  {
    id: "1x2",
    label: "1X2",
    couponLabel: "1X2",
    selections: [
      { id: "1", label: "1" },
      { id: "X", label: "X" },
      { id: "2", label: "2" },
    ],
  },
  {
    id: "dc",
    label: "Double Chance",
    couponLabel: "Double Chance",
    selections: [
      { id: "1X", label: "1X" },
      { id: "12", label: "12" },
      { id: "X2", label: "X2" },
    ],
  },
  {
    id: "ou25",
    label: "Over / Under 2.5",
    couponLabel: "Over/Under 2.5",
    selections: [
      { id: "over", label: "Over" },
      { id: "under", label: "Under" },
    ],
  },
  {
    id: "btts",
    label: "BTTS",
    couponLabel: "BTTS",
    selections: [
      { id: "yes", label: "Bəli" },
      { id: "no", label: "Xeyr" },
    ],
  },
];

export function marketById(id: MarketId): MarketDef {
  return MARKETS.find((m) => m.id === id) ?? MARKETS[0];
}

/** Bir bazarın hansı mənbələrdən dəyəri var? (yoxlama, əmsal tələb etmir) */
export function hasMarket(p: FixturePredictions | null, market: MarketId): boolean {
  const misli = p?.misli_odds;
  const bet = p?.betimate_stats;

  switch (market) {
    case "1x2":
      return Boolean(
        misli?.home_win || misli?.draw || misli?.away_win ||
          bet?.home_win || bet?.draw || bet?.away_win ||
          p?.wincomparator_stats?.odds,
      );
    case "dc":
      return Boolean(misli?.double_chance?.["1X"] || misli?.double_chance?.["12"] || misli?.double_chance?.["X2"]);
    case "ou25":
      return Boolean(
        misli?.over_under?.over || misli?.over_under?.under ||
          bet?.over_2_5 || bet?.under_2_5,
      );
    case "btts":
      return Boolean(
        misli?.btts?.yes || misli?.btts?.no || bet?.btts_yes || bet?.btts_no,
      );
  }
}

/** Bir bazarı həm yığıb, həm də göstərilə bilən matç sayısı üçün. */
export function hasAnyMarket(p: FixturePredictions | null): boolean {
  return MARKETS.some((m) => hasMarket(p, m.id));
}

export interface Price {
  value: string;
  /** Qiymətin kimdən gəldiyi — paneldə nişan kimi göstərilir. */
  source: OddsSource;
}

/**
 * Bir seçimin qiymətini qaytarır, mövcud olmayanda `null`.
 *
 * Dəqiqlikdən yanaşmaq lazım deyil: bir bazarda yalnız bir qiymət göstərilir
 * (sayt kimi) və mənbələr arasında önəm sırası misli → betimate →
 * wincomparator-dır. Əmsal olmayan seçim kilitli göstərilir.
 */
export function priceFor(
  item: PredictionItem,
  market: MarketId,
  selectionId: string,
): Price | null {
  const p = item.predictions ?? {};
  const misli = p.misli_odds;
  const bet = p.betimate_stats;
  const wc = p.wincomparator_stats;

  const pick = (candidates: { value?: string | number | null; source: OddsSource }[]): Price | null => {
    for (const c of candidates) {
      if (c.value === undefined || c.value === null) continue;
      const text = String(c.value).trim();
      if (text) return { value: text, source: c.source };
    }
    return null;
  };

  switch (market) {
    case "1x2":
      switch (selectionId) {
        case "1":
          return pick([
            { value: misli?.home_win, source: "misli" },
            { value: bet?.home_win, source: "betimate" },
            { value: wc?.odds?.home, source: "wincomparator" },
          ]);
        case "X":
          return pick([
            { value: misli?.draw, source: "misli" },
            { value: bet?.draw, source: "betimate" },
            { value: wc?.odds?.draw, source: "wincomparator" },
          ]);
        case "2":
          return pick([
            { value: misli?.away_win, source: "misli" },
            { value: bet?.away_win, source: "betimate" },
            { value: wc?.odds?.away, source: "wincomparator" },
          ]);
        default:
          return null;
      }
    case "dc":
      switch (selectionId) {
        case "1X":
          return pick([{ value: misli?.double_chance?.["1X"], source: "misli" }]);
        case "12":
          return pick([{ value: misli?.double_chance?.["12"], source: "misli" }]);
        case "X2":
          return pick([{ value: misli?.double_chance?.["X2"], source: "misli" }]);
        default:
          return null;
      }
    case "ou25":
      switch (selectionId) {
        case "over":
          return pick([
            { value: misli?.over_under?.over, source: "misli" },
            { value: bet?.over_2_5, source: "betimate" },
          ]);
        case "under":
          return pick([
            { value: misli?.over_under?.under, source: "misli" },
            { value: bet?.under_2_5, source: "betimate" },
          ]);
        default:
          return null;
      }
    case "btts":
      switch (selectionId) {
        case "yes":
          return pick([
            { value: misli?.btts?.yes, source: "misli" },
            { value: bet?.btts_yes, source: "betimate" },
          ]);
        case "no":
          return pick([
            { value: misli?.btts?.no, source: "misli" },
            { value: bet?.btts_no, source: "betimate" },
          ]);
        default:
          return null;
      }
  }
}

/** Ehtimal sətrində faiz göstərmək üçün: "46.5%" -> 46.5 */
export function percentValue(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = parseFloat(String(value).replace("%", ""));
  return Number.isFinite(n) ? `${n.toFixed(0)}%` : String(value);
}

/** Oyunun keçmiş hissədə bitib-bitmədiyini yoxlamaq üçün sətirləri qruplaşdırır. */
export function groupByLeague(items: PredictionItem[]): Map<string, PredictionItem[]> {
  const map = new Map<string, PredictionItem[]>();
  for (const item of items) {
    const key = item.league_name || "Digər";
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(item);
  }
  return map;
}

/** Proqnoz panelində göstərilən bütün bazarları yığır. */
export function marketsOf(item: PredictionItem): string[] {
  const p = item.predictions;
  if (!p) return [];
  const markets: string[] = [];
  if (hasMarket(p, "1x2")) markets.push("1X2");
  if (hasMarket(p, "dc")) markets.push("Double Chance");
  if (hasMarket(p, "ou25")) markets.push("Over/Under 2.5");
  if (hasMarket(p, "btts")) markets.push("BTTS");
  return markets;
}

/** Matçda heç bir əmsal yoxdursa true — sətri gizlətmək üçün. */
export function hasAnyOdds(predictions: FixturePredictions | null): boolean {
  const p = predictions ?? {};
  return Boolean(
    p.misli_odds ||
      p.betimate_stats ||
      p.oddslot_stats ||
      p.wincomparator_stats ||
      p.sportsgambler_stats ||
      p.footystats_stats,
  );
}

/** FootyStats-ın forma məlumatı — son 5 ümumi / ev / səfır. */
export function footystatsForm(item: PredictionItem) {
  return item.predictions?.footystats_stats?.match_stats?.form;
}

/** Betimate-in əmsal məlumatı var mı? */
export function betimateHasOdds(stats?: BetimateStats): boolean {
  if (!stats) return false;
  return Boolean(stats.home_win || stats.draw || stats.away_win);
}
