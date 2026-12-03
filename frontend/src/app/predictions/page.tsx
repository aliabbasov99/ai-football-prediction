"use client";

import { motion, useReducedMotion } from "framer-motion";
import { Loader2, TrendingUp } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { LeagueGroup } from "@/app/predictions/components/LeagueGroup";
import { groupByLeague, hasMarket } from "@/app/predictions/components/utils";
import { MarketHeader } from "./components/MarketHeader";
import { type MarketKey } from "./components/types";
import { EmptyState } from "@/components/EmptyState";
import { Reveal, RevealItem, staggerList } from "@/components/motion";
import { useCoupon } from "@/context/CouponContext";
import { api } from "@/lib/api";
import type { PredictionItem } from "@/types/football";

const ALL_MARKETS: MarketKey[] = ["1x2", "dc", "ou25", "btts"];

/** Göstərilməyən beynəlxalq turnirlər (məs. Avropa Çempionat, Dünya Kuboku) */
const EXCLUDED_LEAGUES = [
  "avropa çempionat",
  "dünya kuboku",
  "world cup",
  "european championship",
  "nations league",
  "uefa nations",
];

export default function PredictionsPage() {
  const [items, setItems] = useState<PredictionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [markets, setMarkets] = useState<Set<string>>(new Set(ALL_MARKETS));
  const [leagueFilter, setLeagueFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const { toggle, has } = useCoupon();
  const reduce = useReducedMotion();

  useEffect(() => {
    api
      .predictions()
      .then(setItems)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  function toggleMarket(key: string) {
    setMarkets((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const leagues = useMemo(
    () =>
      Array.from(new Set(items.map((i) => i.league_name).filter(Boolean)))
        .filter((l) => !EXCLUDED_LEAGUES.some((ex) => l.toLowerCase().includes(ex)))
        .sort(),
    [items],
  );

  const grouped = useMemo(() => {
    let filtered =
      leagueFilter === "all" ? items : items.filter((i) => i.league_name === leagueFilter);
    // Beynəlxalq turnirləri filtrlə (Avropa Çempionat, Dünya Kuboku və s.)
    filtered = filtered.filter((i) => {
      const league = (i.league_name ?? "").toLowerCase();
      return !EXCLUDED_LEAGUES.some((ex) => league.includes(ex));
    });
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      filtered = filtered.filter(
        (i) =>
          i.home_team?.toLowerCase().includes(q) ||
          i.away_team?.toLowerCase().includes(q) ||
          i.league_name?.toLowerCase().includes(q),
      );
    }
    return groupByLeague(filtered);
  }, [items, leagueFilter, search]);

  const visible = useMemo(() => {
    const activeMarkets = Array.from(markets) as MarketKey[];
    const out = new Map<string, PredictionItem[]>();
    for (const [league, list] of grouped) {
      const filtered = list.filter((item) =>
        activeMarkets.some((m) => hasMarket(item.predictions, m)),
      );
      if (filtered.length > 0) out.set(league, filtered);
    }
    return out;
  }, [grouped, markets]);

  const totalVisible = Array.from(visible.values()).reduce((a, l) => a + l.length, 0);

  return (
    <div className="space-y-4">
      {/* Səhifə başlığı */}
      <Reveal>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <TrendingUp className="h-5 w-5 text-brand" strokeWidth={2.25} />
            Proqnozlar
          </h1>
          {leagues.length > 0 && (
            <select
              value={leagueFilter}
              onChange={(e) => setLeagueFilter(e.target.value)}
              className="input select w-auto min-w-[180px]"
            >
              <option value="all">
                Bütün liqalar {totalVisible > 0 ? `(${totalVisible})` : ""}
              </option>
              {leagues.map((l) => (
                <option key={l} value={l}>{l}</option>
              ))}
            </select>
          )}
        </div>
      </Reveal>

      {/* Cədvəl bloku */}
      <div className="overflow-x-auto rounded-xl border border-line shadow-2xl">

        {/* ═══ HEADER XƏTDİ ═══════════════════════════════════════
            Sol: axtarış — flex-1, sağdan daralır
            Sağ: market qrupları — sabit en, sağdan düzülür
            (Top/Bottom səhifəsi də eyni komponenti işlədir)         */}
        <MarketHeader markets={markets} onToggle={toggleMarket} search={search} onSearch={setSearch} />

        {/* Yüklənir / boş */}
        {loading && (
          <div className="grid min-w-[720px] place-items-center bg-base py-20">
            <Loader2 className="h-6 w-6 animate-spin text-ink-faint" />
          </div>
        )}
        {error && !loading && (
          <div className="min-w-[720px] bg-base p-8 text-center text-sm text-danger">{error}</div>
        )}
        {!loading && !error && items.length === 0 && (
          <EmptyState
            icon={TrendingUp}
            title="Proqnoz tapılmadı"
            description="Bazada gələcək matç yoxdur. Admin panelindən pipeline-i işə salın."
          />
        )}
        {!loading && items.length > 0 && totalVisible === 0 && (
          <EmptyState
            icon={TrendingUp}
            title="Seçilmiş bazarlarda məlumat yoxdur"
            description="Yuxarıdakı başlıqlara klikləyərək bazarları aktivləşdirin."
          />
        )}

        {/* Liqa qrupları */}
        {!loading && (
          <motion.div
            variants={reduce ? undefined : staggerList}
            initial={reduce ? false : "hidden"}
            animate="show"
            className="min-w-[720px] divide-y divide-line"
          >
            {Array.from(visible.entries()).map(([league, list]) => (
              <RevealItem key={league}>
                <LeagueGroup
                  leagueName={league}
                  items={list}
                  activeMarkets={markets}
                  addToCoupon={toggle}
                  isSelected={has}
                  viewMode="dar"
                />
              </RevealItem>
            ))}
          </motion.div>
        )}
      </div>
    </div>
  );
}
