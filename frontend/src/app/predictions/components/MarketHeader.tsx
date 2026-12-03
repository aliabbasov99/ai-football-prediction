"use client";

import { Search } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Hər bazar qrupunun sabit eni (px).
 * MatchRow-dakı CELL_PX ilə eyni olmalıdır.
 *   1x2  → 3 × 44 = 132
 *   dc   → 3 × 44 = 132
 *   ou25 → 44 + 40 (2.5 label) + 44 = 128
 *   btts → 2 × 44 = 88
 */
export const GROUP_W: Record<string, string> = {
  "1x2": "w-[132px]",
  dc: "w-[132px]",
  ou25: "w-[128px]",
  btts: "w-[88px]",
};

export interface MarketHeaderProps {
  /** Aktiv bazarlar. */
  markets: Set<string>;
  /** Basanda dəyişən, yoxdursa başlıq yalnız oxunur. */
  onToggle?: (market: string) => void;
  search?: string;
  onSearch?: (value: string) => void;
}

/**
 * Cədvəlin üst sətri: solda axtarış, sağda bazar başlıqları.
 *
 * Proqnozlar və Top/Bottom səhifələri eyni sütun enlərini paylaşmalıdır,
 * ona görə bu sətir ayrıca komponentdir və hər iki yerdə təkrar yazılmır.
 */
export function MarketHeader({ markets, onToggle, search, onSearch }: MarketHeaderProps) {
  const btn = (active: boolean) =>
    cn(
      "flex shrink-0 flex-col items-center justify-center border-l border-line py-2",
      active && onToggle ? "transition-colors hover:bg-surface-2 cursor-pointer" : "",
    );

  return (
    <div className="flex min-w-[720px] items-stretch border-b border-line bg-surface">
      {/* Sol — axtarış (flex-1) */}
      <div className="flex flex-1 items-center px-3 py-2.5">
        <div className="flex w-60 items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-1.5">
          <input
            type="text"
            value={search ?? ""}
            onChange={(e) => onSearch?.(e.target.value)}
            placeholder="Axtar"
            className="w-full bg-transparent text-sm text-ink placeholder-ink-faint focus:outline-none"
          />
          <Search className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
        </div>
      </div>

      {/* Sağ — sabit en bazar başlıqları */}
      <div className="flex shrink-0 items-stretch text-[10px]">
        {markets.has("1x2") && (
          <button
            onClick={() => onToggle?.("1x2")}
            className={cn(btn(true), GROUP_W["1x2"])}
          >
            <span className="mb-1 font-semibold uppercase tracking-wider text-ink-faint">
              Oyun Nəticəsi 1X2
            </span>
            <div className="flex w-full items-center justify-around font-bold text-ink">
              <span>1</span>
              <span>X</span>
              <span>2</span>
            </div>
          </button>
        )}

        {markets.has("dc") && (
          <button onClick={() => onToggle?.("dc")} className={cn(btn(true), GROUP_W.dc)}>
            <span className="mb-1 font-semibold uppercase tracking-wider text-ink-faint">
              Cüt Şans
            </span>
            <div className="flex w-full items-center justify-around font-bold text-ink">
              <span>1X</span>
              <span>12</span>
              <span>X2</span>
            </div>
          </button>
        )}

        {markets.has("ou25") && (
          <button onClick={() => onToggle?.("ou25")} className={cn(btn(true), GROUP_W.ou25)}>
            <span className="mb-1 font-semibold uppercase tracking-wider text-ink-faint">
              Alt / Üst
            </span>
            <div className="flex w-full items-center justify-around font-bold text-ink">
              <span>ALT</span>
              <span className="text-warn">2.5</span>
              <span>ÜST</span>
            </div>
          </button>
        )}

        {markets.has("btts") && (
          <button onClick={() => onToggle?.("btts")} className={cn(btn(true), GROUP_W.btts)}>
            <span className="mb-1 font-semibold uppercase tracking-wider text-ink-faint">
              Hər İki Komanda Qol
            </span>
            <div className="flex w-full items-center justify-around font-bold text-ink">
              <span>Bəli</span>
              <span>Xeyr</span>
            </div>
          </button>
        )}

        {/* Expand sütunu boşluğu */}
        <div className="w-12 shrink-0 border-l border-line" />
      </div>
    </div>
  );
}
