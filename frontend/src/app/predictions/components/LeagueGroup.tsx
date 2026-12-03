"use client";

import { useState } from "react";
import { ChevronUp } from "lucide-react";
import { MatchRow } from "./MatchRow";
import { groupByLeague } from "./utils";
import type { ViewMode } from "./ViewToggle";
import type { CouponSelection } from "@/components/couponUtils";
import type { PredictionItem } from "@/types/football";
import { cn } from "@/lib/utils";

interface LeagueGroupProps {
  leagueName: string;
  items: PredictionItem[];
  activeMarkets: Set<string>;
  addToCoupon: (sel: CouponSelection) => void;
  isSelected: (key: string) => boolean;
  viewMode: ViewMode;
  /**
   * Top/Bottom səhifəsi üçün: sətirin sağında hər komandanın cədvəldəki
   * yerini göstər. Yalnız `home_position`/`away_position` daşıyan sətirlərə
   * tətbiq olunur, ona görə eyni komponent hər iki səhifədə işləyir.
   */
  showPositions?: boolean;
}

const COUNTRY_FLAGS: [string, string][] = [
  ["England", "🏴󠁧󠁢󠁥󠁮󠁧󠁿"], ["Spain", "🇪🇸"], ["Germany", "🇩🇪"], ["Italy", "🇮🇹"],
  ["France", "🇫🇷"], ["Netherlands", "🇳🇱"], ["Brazil", "🇧🇷"], ["BRAZİLİYA", "🇧🇷"],
  ["Portugal", "🇵🇹"], ["Argentina", "🇦🇷"], ["ARGENTİNA", "🇦🇷"],
  ["Belgium", "🇧🇪"], ["Turkey", "🇹🇷"], ["Saudi", "🇸🇦"],
  ["USA", "🇺🇸"], ["ABŞ", "🇺🇸"], ["Czech", "🇨🇿"], ["Greece", "🇬🇷"],
  ["Ecuador", "🇪🇨"], ["Denmark", "🇩🇰"], ["Poland", "🇵🇱"],
  ["Japan", "🇯🇵"], ["Norway", "🇳🇴"], ["China", "🇨🇳"],
  ["Estonia", "🇪🇪"], ["Belarus", "🇧🇾"],
  ["Morocco", "🇲🇦"], ["MƏRAKEŞ", "🇲🇦"],
  ["Venezuela", "🇻🇪"], ["VENESUEla", "🇻🇪"], ["VENESUELA", "🇻🇪"],
];

function getFlag(name: string): string {
  const up = name.toUpperCase();
  for (const [country, flag] of COUNTRY_FLAGS) {
    if (up.includes(country.toUpperCase())) return flag;
  }
  return "⚽";
}

export function LeagueGroup({
  leagueName,
  items,
  activeMarkets,
  addToCoupon,
  isSelected,
  viewMode,
  showPositions = false,
}: LeagueGroupProps) {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div>
      {/* Liga başlığı */}
      <button
        onClick={() => setCollapsed((v) => !v)}
        className="flex w-full items-center justify-between bg-surface-2 px-4 py-2.5 text-left transition-colors hover:bg-surface-3/50"
      >
        <div className="flex items-center gap-2">
          <span className="text-sm leading-none">{getFlag(leagueName)}</span>
          <span className="text-[11px] font-bold uppercase tracking-wider text-ink">
            {leagueName}
          </span>
          <span className="rounded-full bg-surface-3 px-1.5 py-px text-[10px] font-semibold text-ink-faint">
            {items.length}
          </span>
        </div>
        <ChevronUp
          className={cn(
            "h-3.5 w-3.5 text-ink-faint transition-transform duration-200",
            collapsed && "rotate-180",
          )}
        />
      </button>

      {!collapsed && (
        <div className="divide-y divide-line">
          {items.map((item, i) => {
            const sized = item as PredictionItem & {
              home_position?: number;
              away_position?: number;
              league_size?: number;
            };
            const hasPositions =
              showPositions &&
              typeof sized.home_position === "number" &&
              typeof sized.away_position === "number" &&
              typeof sized.league_size === "number";

            return (
              <MatchRow
                key={`${item.home_team}-${item.away_team}-${item.date}-${i}`}
                item={item}
                activeMarkets={activeMarkets}
                addToCoupon={addToCoupon}
                isSelected={isSelected}
                viewMode={viewMode}
                positions={
                  hasPositions
                    ? {
                        home: sized.home_position!,
                        away: sized.away_position!,
                        size: sized.league_size!,
                      }
                    : undefined
                }
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

export { groupByLeague };
