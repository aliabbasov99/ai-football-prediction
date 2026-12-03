"use client";

import { Lock } from "lucide-react";
import type { PredictionItem } from "@/types/football";
import { percentValue, SOURCE_LOGOS, type MarketId, type OddsSource } from "./utils";
import { cn } from "@/lib/utils";

interface SourceStatsProps {
  item: PredictionItem;
  /** Açıq olan bazar — başlıq və bazar-spesifik statistika üçün. */
  market: MarketId | null;
}

/** Bir statistika sətri: mənbə loqosu + mənbə adı + dəyər(ər). */
function SourceLine({
  source,
  title,
  children,
}: {
  source: OddsSource;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-2">
      <img
        src={SOURCE_LOGOS[source]}
        alt={source}
        title={title}
        className="mt-0.5 h-5 w-5 shrink-0 rounded"
      />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** "WWLLL" — hər hərf bir nəticə. */
function FormRun({ letters, label }: { letters?: string; label: string }) {
  if (!letters) return null;
  return (
    <div className="flex items-center gap-1.5">
      <span className="w-12 shrink-0 text-[10px] text-ink-faint">{label}</span>
      <span className="flex gap-1">
        {letters.split("").map((ch, i) => (
          <span
            key={`${letters}-${i}`}
            className={cn(
              "grid h-6 w-6 place-items-center rounded border text-[10px] font-bold",
              ch === "W" && "border-success/40 bg-success/15 text-success",
              ch === "D" && "border-line bg-surface text-ink-muted",
              ch === "L" && "border-danger/40 bg-danger/15 text-danger",
              ch !== "W" && ch !== "D" && ch !== "L" && "border-line bg-surface text-ink-faint",
            )}
          >
            {ch}
          </span>
        ))}
      </span>
    </div>
  );
}

/** Mənbənin bu kateqoriyada heç bir dəyəri yoxdursa kilit nişanı. */
function LockedLine({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-1 text-[11px] text-ink-faint">
      <Lock className="h-3 w-3" />
      <span>{label} — heç bir mənbədə yoxdur</span>
    </div>
  );
}

/**
 * Mənbə statistika paneli.
 *
 * Əmsal chip-inə klikləndikdə açılır və istifadəçiyə "bu qiymət nədən
 * gəlib" göstərir: hər kateqoriyada (qələbə ehtimalı, kondisyon, H2H, orta qol
 * sayı, BTTS ehtimali, dəqiq hesab) yalnız mövcud dəyərlər, hər birinin
 * yanında mənbə loqosu. Heç nə yoxdursa kilitli göstərilən sətri göstərir.
 */
export function SourceStats({ item, market }: SourceStatsProps) {
  const p = item.predictions ?? {};
  const fs = p.footystats_stats;
  const fsStats = fs?.match_stats;
  const sg = p.sportsgambler_stats;

  const rows: React.ReactNode[] = [];

  /* ---- Qələbə ehtimalı ---- */
  {
    const lines: React.ReactNode[] = [];
    if (p.oddslot_stats) {
      lines.push(
        <SourceLine key="oddslot" source="oddslot" title="Oddslot">
          <p className="text-[11px] text-ink-muted">
            {percentValue(p.oddslot_stats.home_percent)} / {percentValue(p.oddslot_stats.away_percent)}
          </p>
        </SourceLine>,
      );
    }
    if (p.wincomparator_stats?.probability !== undefined) {
      lines.push(
        <SourceLine key="wc" source="wincomparator" title="WinComparator">
          <p className="text-[11px] text-ink-muted">{percentValue(p.wincomparator_stats.probability)}</p>
        </SourceLine>,
      );
    }
    if (p.betimate_stats?.win_pct) {
      const w = p.betimate_stats.win_pct;
      if (w.home || w.draw || w.away) {
        lines.push(
          <SourceLine key="betimate" source="betimate" title="Betimate">
            <p className="text-[11px] text-ink-muted">
              {[w.home, w.draw, w.away].map(percentValue).join(" / ")}
            </p>
          </SourceLine>,
        );
      }
    }
    if (fs?.key_stats?.winPercentage) {
      const w = fs.key_stats.winPercentage;
      lines.push(
        <SourceLine key="fs-wp" source="footystats" title="FootyStats">
          <p className="text-[11px] text-ink-muted">
            {percentValue(w.home)} / {percentValue(w.away)}
          </p>
        </SourceLine>,
      );
    }
    rows.push(
      <div key="winpct">
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
          Qələbə ehtimalı
        </p>
        {lines.length ? (
          <div className="space-y-1.5">{lines}</div>
        ) : (
          <LockedLine label="Qələbə ehtimalı" />
        )}
      </div>,
    );
  }

  /* ---- Kondisyon (son 5: ümumi / ev / səfır) ---- */
  if (fsStats?.form) {
    rows.push(
      <div key="form">
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
          Kondisyon (son 5)
        </p>
        <SourceLine source="footystats" title="FootyStats">
          <div className="space-y-0.5">
            <p className="text-[10px] font-semibold text-ink-muted">
              {item.home_team}
            </p>
            <FormRun label="Ümumi" letters={fsStats.form.home.overall} />
            <FormRun label="Ev" letters={fsStats.form.home.home} />
            <FormRun label="Səfır" letters={fsStats.form.home.away} />
          </div>
          <div className="mt-1.5 space-y-0.5">
            <p className="text-[10px] font-semibold text-ink-muted">
              {item.away_team}
            </p>
            <FormRun label="Ümumi" letters={fsStats.form.away.overall} />
            <FormRun label="Ev" letters={fsStats.form.away.home} />
            <FormRun label="Səfır" letters={fsStats.form.away.away} />
          </div>
        </SourceLine>
      </div>,
    );
  }

  /* ---- H2H ---- */
  if (fsStats?.h2h && (fsStats.h2h.matches || fsStats.h2h.meetings.length)) {
    const h = fsStats.h2h;
    rows.push(
      <div key="h2h">
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
          H2H (keçmiş qarşılaşmalar)
        </p>
        <SourceLine source="footystats" title="FootyStats">
          <p className="text-[11px] text-ink-muted">
            {h.matches ?? h.meetings.length} qarşılaşma
            {h.homeWins !== undefined && ` · ${h.homeWins}-${h.draws ?? "-"}-${h.awayWins ?? "-"}`}
            {h.homeShare && ` · ${h.homeShare}/${h.drawShare}/${h.awayShare}%`}
          </p>
          {h.meetings.length > 0 && (
            <ul className="mt-1 max-h-24 space-y-0.5 overflow-y-auto">
              {h.meetings.slice(0, 6).map((m, i) => (
                <li key={`${m.home}-${m.away}-${i}`} className="text-[10px] text-ink-faint">
                  {m.home} <span className="font-semibold text-ink">{m.score}</span> {m.away}
                </li>
              ))}
            </ul>
          )}
        </SourceLine>
      </div>,
    );
  }

  /* ---- Orta qol sayı ---- */
  {
    const lines: React.ReactNode[] = [];
    if (fsStats?.goals) {
      const g = fsStats.goals;
      if (g.home || g.away) {
        lines.push(
          <div className="text-[11px] text-ink-muted">
            <span className="text-ink-faint">Ev:</span> {g.home ?? "—"}
            {g.homeVenue && <span className="text-ink-faint"> ({g.homeVenue})</span>}
            {" · "}
            <span className="text-ink-faint">Səfır:</span> {g.away ?? "—"}
            {g.awayVenue && <span className="text-ink-faint"> ({g.awayVenue})</span>}
          </div>,
        );
      }
    }
    if (fs?.key_stats?.averageGoalsScored) {
      const g = fs.key_stats.averageGoalsScored;
      lines.push(
        <div className="text-[11px] text-ink-muted">
          Qol/oyun: {g.home ?? "—"} / {g.away ?? "—"}
        </div>,
      );
    }
    if (lines.length) {
      rows.push(
        <div key="goals">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
            Orta qol sayı
          </p>
          <SourceLine source="footystats" title="FootyStats">
            <div className="space-y-0.5">{lines}</div>
          </SourceLine>
        </div>,
      );
    }
  }

  /* ---- BTTS ehtimali ---- */
  {
    const lines: React.ReactNode[] = [];
    if (fsStats?.rates?.btts?.average) {
      lines.push(
        <div key="fs" className="text-[11px] text-ink-muted">
          Orta: {percentValue(fsStats.rates.btts.average)}
          {fsStats.rates.btts.home && ` · Ev: ${percentValue(fsStats.rates.btts.home)}`}
          {fsStats.rates.btts.away && ` · Səfır: ${percentValue(fsStats.rates.btts.away)}`}
        </div>,
      );
    }
    if (sg?.tip_market === "btts" && sg.tip_odds) {
      lines.push(
        <div key="sg" className="text-[11px] text-ink-muted">
          {sg.tip_selection}: {sg.tip_odds}
        </div>,
      );
    }
    if (lines.length) {
      rows.push(
        <div key="btts">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
            BTTS ehtimali
          </p>
          <SourceLine source="footystats" title="FootyStats">
            <div className="space-y-0.5">{lines}</div>
          </SourceLine>
        </div>,
      );
    }
  }

  /* ---- Dəqiq hesab ---- */
  if (sg?.correct_score) {
    const odds = sg.correct_score_odds ?? {};
    const top = Object.entries(odds)
      .sort((a, b) => parseFloat(a[1]) - parseFloat(b[1]))
      .slice(0, 3);
    rows.push(
      <div key="score">
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
          Dəqiq hesab
        </p>
        <SourceLine source="sportsgambler" title="SportsGambler">
          <p className="text-[11px] font-semibold text-ink">
            {sg.correct_score}
            {sg.correct_score_book && (
              <span className="ml-1 font-normal text-ink-faint">({sg.correct_score_book})</span>
            )}
          </p>
          {top.length > 0 && (
            <p className="mt-0.5 text-[10px] text-ink-faint">
              {[sg.correct_score, ...top.map(([s]) => s)].map((s, i) => {
                const odd = s === sg.correct_score ? odds[s] : odds[s];
                return odd ? (
                  <span key={`${s}-${i}`} className="mr-1.5">
                    {s} <span className="tabular-nums text-ink-muted">{odd}</span>
                  </span>
                ) : null;
              })}
            </p>
          )}
        </SourceLine>
      </div>,
    );
  }

  /* ---- Bazar-spesifik: seçilən bazarda mənbələrin dediyi ---- */
  if (market) {
    const priceLines: React.ReactNode[] = [];
    if (market === "1x2" && p.wincomparator_stats?.odds) {
      const o = p.wincomparator_stats.odds;
      priceLines.push(
        <SourceLine key="wc" source="wincomparator" title="WinComparator">
          <p className="text-[11px] text-ink-muted">
            1: {o.home ?? "—"} · X: {o.draw ?? "—"} · 2: {o.away ?? "—"}
          </p>
        </SourceLine>,
      );
    }
    if (market === "1x2" && sg?.tip_market === "1x2" && sg.tip_selection && sg.tip_odds) {
      priceLines.push(
        <SourceLine key="sg" source="sportsgambler" title="SportsGambler">
          <p className="text-[11px] text-ink-muted">
            {sg.tip_selection}: {sg.tip_odds}
          </p>
        </SourceLine>,
      );
    }
    if (market === "ou25" && fsStats?.rates?.over25?.average) {
      priceLines.push(
        <SourceLine key="fs" source="footystats" title="FootyStats">
          <p className="text-[11px] text-ink-muted">
            Over 2.5: {percentValue(fsStats.rates.over25.average)} · Under:{" "}
            {percentValue(fsStats.rates.under25.average)}
          </p>
        </SourceLine>,
      );
    }
    if (market === "ou25" && sg?.tip_market === "over_under" && sg.tip_selection && sg.tip_odds) {
      priceLines.push(
        <SourceLine key="sg" source="sportsgambler" title="SportsGambler">
          <p className="text-[11px] text-ink-muted">
            {sg.tip_selection}: {sg.tip_odds}
          </p>
        </SourceLine>,
      );
    }
    if (market === "btts" && sg?.tip_market === "btts" && sg.tip_selection && sg.tip_odds) {
      priceLines.push(
        <SourceLine key="sg" source="sportsgambler" title="SportsGambler">
          <p className="text-[11px] text-ink-muted">
            {sg.tip_selection}: {sg.tip_odds}
          </p>
        </SourceLine>,
      );
    }
    if (priceLines.length) {
      rows.push(
        <div key="market-prices">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
            Bazarda mənbələrin dediyi
          </p>
          <div className="space-y-1.5">{priceLines}</div>
        </div>,
      );
    }
  }

  /* ---- Premium kilitlər ---- */
  if (fsStats?.locked?.length) {
    rows.push(
      <div key="locked">
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
          Premium (FootyStats)
        </p>
        <div className="flex items-start gap-2">
          <img src={SOURCE_LOGOS.footystats} alt="footystats" className="mt-0.5 h-5 w-5 rounded" />
          <p className="text-[11px] text-ink-faint">
            {fsStats.locked.length} göstərici saytın premium abunəliyindədir — kornerlər, kartlar
            və s. bu səhifədə göstərilir.
          </p>
        </div>
      </div>,
    );
  }

  if (!rows.length) {
    return (
      <div className="rounded-lg border border-dashed border-line p-3 text-[11px] text-ink-faint">
        Bu matç üçün hansı bir mənbədə də statistika yoxdur.
      </div>
    );
  }

  return (
    <div className="space-y-2.5 rounded-lg border border-line-soft bg-surface-2 p-3">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
        Mənbə statistikası{market ? ` — ${market.toUpperCase()}` : ""}
      </p>
      <div className="space-y-2.5">{rows}</div>
    </div>
  );
}
