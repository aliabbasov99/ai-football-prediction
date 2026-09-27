/** Shared discovery record shapes. */

export interface LeagueHit {
  source: string;
  name: string;
  country: string;
  /** Exactly the value the scrapers expect for this source's link field. */
  link: string;
  teams: string[];
  crest: Record<string, string>;
  slug: string;
}

export interface DiscoveredLeague {
  name: string;
  country: string;
  slug: string;
  links: Record<string, string>;
  teams: string[];
  crests: Record<string, string>;
  aliases: Set<string>;
  sources: Set<string>;
}

export function emptyHit(partial: Partial<LeagueHit> & Pick<LeagueHit, "source" | "name">): LeagueHit {
  return {
    country: "",
    link: "",
    teams: [],
    crest: {},
    slug: "",
    ...partial,
  };
}

export function emptyLeague(name: string, country = "", slug = ""): DiscoveredLeague {
  return {
    name,
    country,
    slug,
    links: {},
    teams: [],
    crests: {},
    aliases: new Set(),
    sources: new Set(),
  };
}
