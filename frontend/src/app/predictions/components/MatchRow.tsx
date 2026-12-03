"use client";

import { useState } from "react";
import { ChevronDown, ExternalLink } from "lucide-react";
import { TeamLogo } from "./TeamLogo";
import { PredictionsBox } from "./PredictionsBox";
import { WinProbabilityBox } from "./WinProbabilityBox";
import { UpcomingAndTopScorers } from "./UpcomingAndTopScorers";
import { LockIcon } from "./LockIcon";
import { SourceStats } from "./SourceStats";
import { availableSources, matchKey, type MarketId } from "./utils";
import type { ViewMode } from "./ViewToggle";
import type { CouponSelection } from "@/components/couponUtils";
import type { PredictionItem } from "@/types/football";
import { cn, formatDate } from "@/lib/utils";

interface MatchRowProps {
  item: PredictionItem;
  activeMarkets: Set<string>;
  addToCoupon: (sel: CouponSelection) => void;
  isSelected: (key: string) => boolean;
  viewMode: ViewMode;
  /**
   * Cədvəldəki yer. Top/Bottom səhifəsi keçirir, proqnozlar səhifəsi yox —
   * onsuz da sıra bu sətirdə mənasız olardı, çünki bütün matçlar eyni sırada.
   */
  positions?: { home: number; away: number; size: number };
}

/**
 * Əmsal hüceyrəsi sabiti — page.tsx-dəki GROUP_W ilə uyğunlaşır:
 *   1 hüceyrə = 44px  (w-11)
 *   2.5 label = 40px  (w-10)
 */
const CELL_W   = "w-11";   // 44px
const LABEL_W  = "w-10";   // 40px
const ROW_H    = "h-[52px]";

/** Cədvəldəki yer nişanı: yuxarı 3 yaşıl, son 3 qırmızı. */
function RankBadge({ rank, size, topN }: { rank: number; size: number; topN: number }) {
  const isTop = rank <= topN;
  const isBottom = rank > size - topN;
  if (!isTop && !isBottom) return null;
  return (
    <span
      title={isTop ? "Liqanın yuxarı hissəsi" : "Liqanın aşağı hissəsi"}
      className={cn(
        "shrink-0 rounded px-1 text-[9px] font-bold leading-4 tabular-nums",
        isTop ? "bg-success/15 text-success" : "bg-danger/15 text-danger",
      )}
    >
      {rank}
    </span>
  );
}

export function MatchRow({
  item,
  activeMarkets,
  addToCoupon,
  isSelected,
  viewMode,
  positions,
}: MatchRowProps) {
  const [open, setOpen] = useState(viewMode === "genis");
  const [statsMarket, setStatsMarket] = useState<MarketId | null>(null);

  const misli = item.predictions?.misli_odds;
  const sources = availableSources(item.predictions);
  const activeSources = sources.filter((s) => s.has);

  const show1x2  = activeMarkets.has("1x2");
  const showDc   = activeMarkets.has("dc");
  const showOu   = activeMarkets.has("ou25");
  const showBtts = activeMarkets.has("btts");

  const mk = matchKey(item);
  const base = {
    matchKey: mk,
    leagueName: item.league_name,
    homeTeam: item.home_team,
    awayTeam: item.away_team,
    homeLogo: item.home_logo,
    awayLogo: item.away_logo,
    date: item.date,
    time: item.time,
  };

  const canExpand =
    Boolean(item.predictions?.betimate_upcoming) ||
    Boolean(item.predictions?.top_scorers?.length) ||
    Boolean(item.predictions?.footystats_stats) ||
    activeSources.length > 0;

  const pick = (
    market: MarketId,
    selectionId: string,
    selectionLabel: string,
    marketLabel: string,
    odds: string,
  ) => {
    addToCoupon({
      ...base,
      key: `${mk}|${market}_${selectionId}`,
      marketKey: `${market}_${selectionId}`,
      marketLabel,
      selection: selectionLabel,
      odds,
    });
    if (!open) setOpen(true);
    setStatsMarket(market);
  };

  /* ── Əmsal hüceyrəsi ─────────────────────────────────────────── */
  const OddCell = ({
    market,
    selectionId,
    label,
    value,
  }: {
    market: MarketId;
    selectionId: string;
    label: string;
    value?: string;
  }) => {
    const key = `${mk}|${market}_${selectionId}`;
    const selected = isSelected(key);

    // Əmsalı düzgün formatla — 1.36, 3.75 kimi (1, 2, 3 kimi deyil)
    const num = value ? parseFloat(value) : NaN;
    const formatted = Number.isFinite(num) ? num.toFixed(2) : value;

    if (formatted) {
      return (
        <button
          onClick={() => pick(market, selectionId, label, market.toUpperCase(), formatted)}
          title={`${label} @ ${formatted}`}
          className={cn(
            "flex shrink-0 items-center justify-center border-r border-line-soft",
            "text-[12px] font-bold tabular-nums transition-colors cursor-pointer",
            ROW_H, CELL_W,
            selected
              ? "bg-brand-dim text-brand"
              : "bg-surface text-ink hover:bg-surface-2",
          )}
        >
          {formatted}
        </button>
      );
    }

    return (
      <button
        onClick={() => { setStatsMarket(market); if (!open) setOpen(true); }}
        title={`${label} — əmsal yoxdur`}
        className={cn(
          "flex shrink-0 items-center justify-center border-r border-line-soft",
          "cursor-pointer transition-colors",
          ROW_H, CELL_W,
          "bg-surface text-ink-faint/30 hover:bg-surface-2",
        )}
      >
        <LockIcon title="Əmsal yoxdur" />
      </button>
    );
  };

  /* ── 2.5 narıncı etiket (kliklənmir) ────────────────────────── */
  const LabelCell = () => (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center border-r border-line-soft",
        "text-[11px] font-bold text-warn bg-surface",
        ROW_H, LABEL_W,
      )}
    >
      2.5
    </div>
  );

  return (
    <div>
      {/* ── Əsas sıra ── */}
      <div
        className={cn(
          "flex items-stretch transition-colors duration-100",
          open ? "bg-surface-2/60" : "bg-surface hover:bg-surface-2/40",
        )}
      >
        {/* Vaxt — shrink-0 */}
        <div
          className={cn(
            "flex w-[72px] shrink-0 flex-col items-start justify-center",
            "border-r border-line-soft px-3 py-2",
            ROW_H,
          )}
        >
          <span className="text-[10px] leading-tight text-ink-faint">
            {formatDate(item.date_az || item.date)}
          </span>
          <span className="text-[12px] font-bold leading-tight text-danger">
            {item.time_az || item.time || "—"}
          </span>
        </div>

        {/* Komandalar — flex-1 (qalan yeri doldurur) */}
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col justify-center gap-1",
            "border-r border-line-soft px-3 py-2",
            ROW_H,
          )}
        >
          <div className="flex min-w-0 items-center justify-between gap-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <TeamLogo logo={item.home_logo} name={item.home_team} size={15} alt={item.home_team} />
              <span className="truncate text-[12px] font-semibold text-ink">
                {item.home_team}
              </span>
              {positions && (
                <RankBadge rank={positions.home} size={positions.size} topN={3} />
              )}
            </div>
            {activeSources.slice(0, 1).map((s) =>
              s.href ? (
                <a
                  key={s.id}
                  href={s.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  title={s.label}
                  className="shrink-0 text-ink-faint transition-colors hover:text-ink-muted"
                >
                  <ExternalLink className="h-2.5 w-2.5" />
                </a>
              ) : null,
            )}
          </div>

          <div className="flex min-w-0 items-center gap-1.5">
            <TeamLogo logo={item.away_logo} name={item.away_team} size={15} alt={item.away_team} />
            <span className="truncate text-[11px] text-ink-muted">
              {item.away_team}
            </span>
            {positions && (
              <RankBadge rank={positions.away} size={positions.size} topN={3} />
            )}
          </div>
        </div>

        {/* ── Əmsal sütunları — shrink-0, sağdan sabit ── */}
        <div className="flex shrink-0 items-stretch">

          {/* 1X2 — 3 × 44px = 132px */}
          {show1x2 && (
            <div className="flex shrink-0 items-stretch border-l border-line">
              <OddCell market="1x2" selectionId="1" label="1" value={misli?.home_win} />
              <OddCell market="1x2" selectionId="X" label="X" value={misli?.draw} />
              <OddCell market="1x2" selectionId="2" label="2" value={misli?.away_win} />
            </div>
          )}

          {/* Cüt Şans — 3 × 44px = 132px */}
          {showDc && (
            <div className="flex shrink-0 items-stretch border-l border-line">
              <OddCell market="dc" selectionId="1X" label="1X" value={misli?.double_chance?.["1X"]} />
              <OddCell market="dc" selectionId="12" label="12" value={misli?.double_chance?.["12"]} />
              <OddCell market="dc" selectionId="X2" label="X2" value={misli?.double_chance?.["X2"]} />
            </div>
          )}

          {/* Alt/Üst — 44 + 40 + 44 = 128px */}
          {showOu && (
            <div className="flex shrink-0 items-stretch border-l border-line">
              <OddCell market="ou25" selectionId="under" label="ALT" value={misli?.over_under?.under} />
              <LabelCell />
              <OddCell market="ou25" selectionId="over"  label="ÜST" value={misli?.over_under?.over} />
            </div>
          )}

          {/* BTTS — 2 × 44px = 88px */}
          {showBtts && (
            <div className="flex shrink-0 items-stretch border-l border-line">
              <OddCell market="btts" selectionId="yes" label="Bəli" value={misli?.btts?.yes} />
              <OddCell market="btts" selectionId="no"  label="Xeyr" value={misli?.btts?.no} />
            </div>
          )}
        </div>

        {/* Expand — sabit 48px */}
        <div
          className={cn(
            "flex w-12 shrink-0 items-center justify-center border-l border-line",
            ROW_H,
          )}
        >
          {canExpand && (
            <button
              onClick={() => setOpen((v) => !v)}
              aria-label={open ? "Bağla" : "Aç"}
              className={cn(
                "grid h-6 w-6 place-items-center rounded transition-colors",
                open
                  ? "bg-brand/20 text-brand"
                  : "bg-surface-2 text-ink-faint hover:bg-surface-3 hover:text-ink",
              )}
            >
              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 transition-transform duration-200",
                  open && "rotate-180",
                )}
              />
            </button>
          )}
        </div>
      </div>

      {/* ── Statistika paneli ── */}
      {open && (
        <div className="border-t border-line bg-base">
          <div className="p-3">
            <SourceStats item={item} market={statsMarket} />
          </div>
          <div className="grid gap-2 border-t border-line p-3 sm:grid-cols-2">
            <WinProbabilityBox item={item} />
            <PredictionsBox item={item} />
            <UpcomingAndTopScorers item={item} />
            {!activeSources.length && (
              <div className="card p-3 sm:col-span-2">
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
                  Mənbə məlumatı
                </p>
                <div className="flex items-center gap-2 text-[11px] text-ink-faint">
                  <LockIcon title="Bu matç üçün mənbə məlumatı yoxdur" />
                  <span>Pipeline hələ bu matçı yığmayıb — əmsal və proqnoz yoxdur.</span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
