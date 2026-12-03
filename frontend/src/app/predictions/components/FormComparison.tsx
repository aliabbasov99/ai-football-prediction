import { TeamLogo } from "./TeamLogo";
import type { Last5Game } from "@/types/football";
import { cn } from "@/lib/utils";

/** "2-1" → [2, 1]; "1-1" → [1, 1]; boş/yararsız → null */
function parseScore(score: string | null | undefined): [number, number] | null {
  if (!score) return null;
  const parts = score.split("-");
  if (parts.length !== 2) return null;
  const a = Number(parts[0]);
  const b = Number(parts[1]);
  return Number.isFinite(a) && Number.isFinite(b) ? [a, b] : null;
}

/** İki komandanın son 5 oyununun müqayisəsi. */
export function FormComparison({
  homeTeam,
  homeLast5 = [],
  awayTeam,
  awayLast5 = [],
}: {
  homeTeam: string;
  homeLast5?: Last5Game[];
  awayTeam: string;
  awayLast5?: Last5Game[];
}) {
  if (homeLast5.length === 0 && awayLast5.length === 0) return null;

  const row = (games: Last5Game[], align: "left" | "right") => (
    <div className={cn("flex gap-1.5", align === "right" && "flex-row-reverse")}>
      {games.slice(0, 5).map((g, i) => {
        const score = parseScore(g.score);
        const won = score ? score[0] > score[1] : false;
        const drew = score ? score[0] === score[1] : false;
        const tone = !score
          ? "border border-line bg-surface-2 text-ink-faint"
          : won
            ? "border border-success/30 bg-success/15 text-success"
            : drew
              ? "border border-warn/30 bg-warn/15 text-warn"
              : "border border-danger/30 bg-danger/15 text-danger";
        return (
          <span
            key={i}
            title={`${g.home_away === "H" ? "Ev" : "Sahədən"} ${g.opponent} ${g.score ?? ""}`}
            className={cn("grid h-6 w-6 place-items-center rounded text-[10px] font-bold", tone)}
          >
            {g.home_away}
          </span>
        );
      })}
    </div>
  );

  return (
    <div className="flex items-center justify-between gap-3 border-t border-line-soft pt-2">
      <div className="flex min-w-0 items-center gap-1.5">
        <TeamLogo name={homeTeam} size={16} alt={homeTeam} />
        {row(homeLast5, "left")}
      </div>
      <div className="flex min-w-0 items-center gap-1.5">
        {row(awayLast5, "right")}
        <TeamLogo name={awayTeam} size={16} alt={awayTeam} />
      </div>
    </div>
  );
}
