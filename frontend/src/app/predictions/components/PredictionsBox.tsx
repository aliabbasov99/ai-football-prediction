import { ExternalLink, Target } from "lucide-react";
import type { PredictionItem } from "@/types/football";

/** Mənbə proqnozları: wincomparator, sportsgambler, betimate proqnozları. */
export function PredictionsBox({ item }: { item: PredictionItem }) {
  const p = item.predictions;
  if (!p) return null;

  const rows: Array<{ source: string; text: string; href?: string }> = [];

  if (p.wincomparator_stats) {
    const wc = p.wincomparator_stats;
    if (wc.prediction) {
      const label = wc.prediction === "1" ? "1" : wc.prediction === "2" ? "2" : "X";
      rows.push({
        source: "WinComparator",
        text: `${label}${wc.probability !== undefined ? ` (${wc.probability}%)` : ""}`,
        href: p.wincomparator_link,
      });
    }
  }

  if (p.sportsgambler_stats?.prediction) {
    rows.push({
      source: "SportsGambler",
      text: p.sportsgambler_stats.prediction,
      href: p.sportsgambler_link,
    });
  }
  if (p.sportsgambler_stats?.tip) {
    rows.push({
      source: "SportsGambler",
      text: p.sportsgambler_stats.tip,
      href: p.sportsgambler_link,
    });
  }
  if (p.sportsgambler_stats?.correct_score) {
    rows.push({
      source: "SportsGambler",
      text: `Dəqiq hesab: ${p.sportsgambler_stats.correct_score}`,
      href: p.sportsgambler_link,
    });
  }

  if (p.footystats_stats?.market) {
    rows.push({
      source: "FootyStats",
      text: `${p.footystats_stats.market} @ ${p.footystats_stats.odds ?? "—"}`,
      href: p.footystats_link,
    });
  }

  if (p.betimate_stats?.prediction) {
    rows.push({ source: "Betimate", text: p.betimate_stats.prediction });
  }

  if (rows.length === 0) return null;

  return (
    <div className="rounded-lg border border-line-soft bg-surface-2 p-2">
      <p className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
        <Target className="h-3 w-3" /> Proqnozlar
      </p>
      <ul className="space-y-1">
        {rows.map((row, i) => (
          <li key={i} className="flex items-start justify-between gap-2 text-[11px]">
            <span className="min-w-0 flex-1">
              <span className="text-ink-faint">{row.source}: </span>
              <span className="font-medium text-ink">{row.text}</span>
            </span>
            {row.href && (
              <a
                href={row.href}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 text-ink-faint transition-colors hover:text-info"
                aria-label="Mənbəyə aç"
              >
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
