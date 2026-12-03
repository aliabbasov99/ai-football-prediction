"use client";

import { TeamLogo } from "@/app/predictions/components/TeamLogo";
import type { TopBottomTeam } from "@/types/football";

/** Top və ya bottom komandası üçün kart. */
export function TopBottomTeamCard({
  team,
  tone,
}: {
  team: TopBottomTeam;
  tone: "top" | "bottom";
}) {
  return (
    <div className="card card-hover flex items-center gap-3 p-3">
      <TeamLogo
        logo={team.team_logo}
        name={team.team_name}
        size={34}
        alt={team.team_name ?? ""}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink">{team.team_name}</p>
        <p className="truncate text-xs text-ink-faint">
          {team.league_name}
          {team.position ? ` · ${team.position}. yer` : ""}
        </p>
      </div>
      <div className="shrink-0 text-right">
        {typeof team.points === "number" && (
          <p className="text-sm font-semibold tabular-nums text-ink">{team.points}</p>
        )}
        <p
          className={
            tone === "top"
              ? "text-[10px] font-semibold text-success"
              : "text-[10px] font-semibold text-danger"
          }
        >
          {tone === "top" ? "TOP" : "BOTTOM"}
        </p>
      </div>
    </div>
  );
}

/*
 * Əvvəl burada `TopBottomMatchRow` və `FormRow` var idi — sətirlər `fixtures`
 * kolleksiyasından, əmsalsız gəlirdi. İndi top/bottom səhifəsi proqnozlar
 * səhifəsinin cədvəlini istifadə edir (MatchRow: əmsal sütunları + açılan
 * statistika paneli), ona görə bu sətirlər lazım deyil.
 */
