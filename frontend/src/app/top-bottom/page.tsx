"use client";

import { motion, useReducedMotion } from "framer-motion";
import { GitCompareArrows, Loader2, Swords, TrendingDown, TrendingUp } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { TopBottomTeamCard } from "./components/TopBottomCards";
import { LeagueGroup } from "@/app/predictions/components/LeagueGroup";
import { MarketHeader } from "@/app/predictions/components/MarketHeader";
import { groupByLeague } from "@/app/predictions/components/utils";
import type { MarketKey } from "@/app/predictions/components/types";
import { EmptyState } from "@/components/EmptyState";
import { Reveal, RevealItem, staggerList } from "@/components/motion";
import { useCoupon } from "@/context/CouponContext";
import { api } from "@/lib/api";
import type { TopBottomPrediction, TopBottomTeams } from "@/types/football";

const ALL_MARKETS: MarketKey[] = ["1x2", "dc", "ou25", "btts"];

export default function TopBottomPage() {
  const [teams, setTeams] = useState<TopBottomTeams | null>(null);
  const [matches, setMatches] = useState<TopBottomPrediction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [markets, setMarkets] = useState<Set<string>>(new Set(ALL_MARKETS));
  const [search, setSearch] = useState("");
  const { toggle, has } = useCoupon();
  const reduce = useReducedMotion();

  useEffect(() => {
    Promise.all([api.topBottomTeams(), api.topBottomPredictions()])
      .then(([t, m]) => {
        setTeams(t);
        setMatches(m);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const toggleMarket = useCallback((key: string) => {
    setMarkets((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const grouped = useMemo(() => {
    let filtered = matches;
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
  }, [matches, search]);

  const visible = useMemo(() => {
    /*
     * Proqnozlar səhifəsi `hasMarket` ilə süzür — əmsalı olmayan sətri
     * göstərməmək üçün. Burada belə deyil: sıra/tarix/emsal məlumatı
     * pipeline-dan asılı deyil və istifadəçinin istədiyi məhsul odur.
     * Əmsalı yığılmayan sətirlər MatchRow-da kilitli sütunlarla görünür,
     * statistika paneli isə "bu matç hələ yığılmayıb" deyir.
     */
    return grouped;
  }, [grouped]);

  const totalVisible = Array.from(visible.values()).reduce((a, l) => a + l.length, 0);

  return (
    <div className="space-y-6">
      <Reveal>
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <GitCompareArrows className="h-5.5 w-5.5 text-brand" strokeWidth={2.25} />
            Top vs Bottom
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            Cədvəlin yuxarı və aşağı hissəsindəki komandaların qarşılaşmaları.
          </p>
        </div>
      </Reveal>

      {loading && (
        <div className="grid place-items-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-ink-faint" strokeWidth={2.25} />
        </div>
      )}

      {error && !loading && <EmptyState title="Məlumat yüklənmədi" description={error} />}

      {!loading && !error && (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <Reveal delay={0.05}>
              <section className="space-y-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-ink">
                  <TrendingUp className="h-4 w-4 text-success" strokeWidth={2.25} />
                  Top komandalar
                </h2>
                {teams?.top_teams?.length ? (
                  <motion.div
                    variants={reduce ? undefined : staggerList}
                    initial={reduce ? false : "hidden"}
                    animate="show"
                    className="space-y-2"
                  >
                    {teams.top_teams.map((t, i) => (
                      <RevealItem key={`${t.team_name}-${i}`}>
                        <TopBottomTeamCard team={t} tone="top" />
                      </RevealItem>
                    ))}
                  </motion.div>
                ) : (
                  <EmptyState title="Top komanda yoxdur" />
                )}
              </section>
            </Reveal>

            <Reveal delay={0.1}>
              <section className="space-y-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-ink">
                  <TrendingDown className="h-4 w-4 text-danger" strokeWidth={2.25} />
                  Bottom komandalar
                </h2>
                {teams?.bottom_teams?.length ? (
                  <motion.div
                    variants={reduce ? undefined : staggerList}
                    initial={reduce ? false : "hidden"}
                    animate="show"
                    className="space-y-2"
                  >
                    {teams.bottom_teams.map((t, i) => (
                      <RevealItem key={`${t.team_name}-${i}`}>
                        <TopBottomTeamCard team={t} tone="bottom" />
                      </RevealItem>
                    ))}
                  </motion.div>
                ) : (
                  <EmptyState title="Bottom komanda yoxdur" />
                )}
              </section>
            </Reveal>
          </div>

          <Reveal delay={0.15}>
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-ink">
                  <Swords className="h-4 w-4 text-ink-muted" strokeWidth={2.25} />
                  Top — Bottom qarşılaşmaları
                </h2>
                <p className="text-xs text-ink-faint">
                  Cədvəlin ilk 3 və son 3 komandası
                  {totalVisible > 0 ? ` · ${totalVisible} matç` : ""}
                </p>
              </div>

              {/* Proqnozlar səhifəsi ilə eyni cədvəl: əmsal sütunları və
                  açılan statistika paneli MatchRow-dan gəlir. Fərq yalnız
                  sıra nişanıdır (showPositions). */}
              <div className="overflow-x-auto rounded-xl border border-line shadow-2xl">
                <MarketHeader
                  markets={markets}
                  onToggle={toggleMarket}
                  search={search}
                  onSearch={setSearch}
                />

                {matches.length === 0 ? (
                  <EmptyState
                    icon={Swords}
                    title="Qarşılaşma tapılmadı"
                    description="Cədvəl yığılmayıb. Admin panelindən pipeline-i işə salın."
                  />
                ) : (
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
                          showPositions
                        />
                      </RevealItem>
                    ))}
                  </motion.div>
                )}
              </div>
            </section>
          </Reveal>
        </>
      )}
    </div>
  );
}
