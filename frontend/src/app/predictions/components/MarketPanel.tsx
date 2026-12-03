"use client";

import { Lock } from "lucide-react";
import { LockIcon } from "./LockIcon";
import type { CouponSelection } from "@/components/couponUtils";
import type { PredictionItem } from "@/types/football";
import {
  MARKETS,
  matchKey,
  marketById,
  priceFor,
  type MarketId,
} from "./utils";
import { cn } from "@/lib/utils";

interface MarketPanelProps {
  item: PredictionItem;
  /**
   * İstifadəçinin yuxarıdan seçdiyi bazar filtri. Boş set = hamısını göstər.
   */
  activeMarkets: Set<string>;
  addToCoupon: (sel: CouponSelection) => void;
  isSelected: (key: string) => boolean;
  /** Bir əmsal və ya kilitə klikləndikdə çağırılır — statistikanı açır. */
  onReveal: (market: MarketId) => void;
}

/**
 * Sayt stilində bazar paneli.
 *
 * DÖRD bazar həmişə göstərilir — heç bir mənbədə məlumat yoxdursa seçimlər
 * "kilitli" (kilitli) düymə kimi görünür. Bu, yalnız misli-dən asılı olmadan
 * hamı üçün eyni şəkildə "boş" matç deməyin qarşısını alır.
 */
export function MarketPanel({
  item,
  activeMarkets,
  addToCoupon,
  isSelected,
  onReveal,
}: MarketPanelProps) {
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

  const markets = MARKETS.filter((m) => activeMarkets.size === 0 || activeMarkets.has(m.id));

  return (
    <div className="grid gap-2">
      {markets.map((market) => (
        <div
          key={market.id}
          className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-line-soft bg-surface-2 px-2 py-1.5"
        >
          <span className="w-24 shrink-0 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
            {market.label}
          </span>

          <div className="flex flex-wrap items-center gap-1.5">
            {market.selections.map((sel) => {
              const price = priceFor(item, market.id, sel.id);

              /* Qiymət varsa — sayt stilində əmsal. Klik kuponə əlavə edir və
                 həmin bazarın statistikasını açır. */
              if (price) {
                const key = `${mk}|${market.id}_${sel.id}`;
                return (
                  <button
                    key={sel.id}
                    onClick={() => {
                      onReveal(market.id);
                      addToCoupon({
                        ...base,
                        key,
                        marketKey: `${market.id}_${sel.id}`,
                        marketLabel: market.couponLabel,
                        selection: sel.label,
                        odds: price.value,
                      });
                    }}
                    title={`${sel.label} @ ${price.value} — ${price.source}`}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition-colors",
                      isSelected(key)
                        ? "bg-brand text-base hover:brightness-110"
                        : "bg-surface hover:bg-line",
                    )}
                  >
                    <span className="text-ink-faint">{sel.label}</span>
                    <span className="font-semibold tabular-nums text-ink">{price.value}</span>
                  </button>
                );
              }

              /* Qiymət yoxdursa — kilitli. Klik edə bilər, cəhdin kuponu bozmayacaq
                 və istifadəçiyə nəyin əlçatmaz olduğunu göstərir. */
              const key = `${mk}|${market.id}_${sel.id}`;
              return (
                <button
                  key={sel.id}
                  onClick={() => onReveal(market.id)}
                  title={`${sel.label} — heç bir mənbədə əmsal yoxdur`}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md border border-dashed border-line px-1.5 py-0.5 text-[11px]",
                    isSelected(key) ? "bg-surface text-ink-faint" : "text-ink-faint",
                  )}
                >
                  <Lock className="h-3 w-3" />
                  <span>{sel.label}</span>
                  <span className="tabular-nums">—</span>
                </button>
              );
            })}
          </div>

          {/* Boş bazar sətri üçün əlçatmazlıq nişanı */}
          {market.selections.every((s) => !priceFor(item, market.id, s.id)) && (
            <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-ink-faint">
              <LockIcon title={`${market.label}: heç bir mənbədə məlumat yoxdur`} />
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
