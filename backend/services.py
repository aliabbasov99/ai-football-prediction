import httpx
import asyncio
import requests
import re
import json
import os
from typing import List, Optional, Dict, Tuple, Any
from datetime import datetime
from models import TeamXGStats, GameStats, League, Match, Last5Game
from pymongo import MongoClient
from dotenv import load_dotenv
from dateutil import parser

load_dotenv()


def calculate_xg_from_results(results):
    xg_data = {}
    for match in results:
        home_team = match.get("home_team")
        away_team = match.get("away_team")
        home_score = match.get("home_score", 0)
        away_score = match.get("away_score", 0)

        h_xg = home_score * 0.9 + 0.1
        a_xg = away_score * 0.9 + 0.1

        for team, xf, xa, gf, ga in [
            (home_team, h_xg, a_xg, home_score, away_score),
            (away_team, a_xg, h_xg, away_score, home_score),
        ]:
            if team not in xg_data:
                xg_data[team] = {
                    "xG_for": 0,
                    "xG_against": 0,
                    "goals_for": 0,
                    "goals_against": 0,
                    "games": 0,
                }
            stats = xg_data[team]
            stats["xG_for"] += xf
            stats["xG_against"] += xa
            stats["goals_for"] += gf
            stats["goals_against"] += ga
            stats["games"] += 1
    return xg_data


LEAGUE_SLUGS = {
    "PL": {"name": "Premier League", "country": "England", "logo": "/logos/leagues/premier_league.svg"},
    "LaLiga": {"name": "La Liga", "country": "Spain", "logo": "/logos/leagues/laliga.png"},
    "BL": {"name": "Bundesliga", "country": "Germany", "logo": "/logos/leagues/bundlesliga.png"},
    "SA": {"name": "Serie A", "country": "Italy", "logo": "/logos/leagues/seria.png"},
    "L1": {"name": "Ligue 1", "country": "France", "logo": "/logos/leagues/ligue1.svg"},
    "ED": {"name": "Eredivisie", "country": "Netherlands", "logo": "/logos/leagues/eredivisie.svg"},
    "Brasileirao": {"name": "Brasileirao", "country": "Brazil", "logo": "/logos/leagues/default.png"},
    "PrimL": {"name": "Primeira Liga", "country": "Portugal", "logo": "/logos/leagues/default.png"},
    "PriD": {"name": "Primera Division", "country": "Argentina", "logo": "/logos/leagues/default.png"},
    "ProL": {"name": "Pro League", "country": "Belgium", "logo": "/logos/leagues/default.png"},
    "SL": {"name": "Super Lig", "country": "Turkey", "logo": "/logos/leagues/default.png"},
    "EFL": {"name": "EFL Championship", "country": "England", "logo": "/logos/leagues/default.png"},
    "SPL": {"name": "Saudi Pro League", "country": "Saudi Arabia", "logo": "/logos/leagues/default.png"},
    "MLS": {"name": "MLS", "country": "USA", "logo": "/logos/leagues/default.png"},
    "CFL": {"name": "Czech First League", "country": "Czech Republic", "logo": "/logos/leagues/default.png"},
    "SLG": {"name": "Super League Greece", "country": "Greece", "logo": "/logos/leagues/default.png"},
    "LPE": {"name": "Liga Pro Ecuador", "country": "Ecuador", "logo": "/logos/leagues/default.png"},
    "DSL": {"name": "Danish Superliga", "country": "Denmark", "logo": "/logos/leagues/default.png"},
    "EKS": {"name": "Ekstraklasa", "country": "Poland", "logo": "/logos/leagues/default.png"},
    "J1L": {"name": "J1 League", "country": "Japan", "logo": "/logos/leagues/default.png"},
    "ELI": {"name": "Eliteserien", "country": "Norway", "logo": "/logos/leagues/default.png"},
    "CSL": {"name": "Chinese Super League", "country": "China", "logo": "/logos/leagues/default.png"},
    "ML": {"name": "Meistriliiga", "country": "Estonia", "logo": "/logos/leagues/default.png"},
    "VL": {"name": "Vysheyshaya Liga", "country": "Belarus", "logo": "/logos/leagues/default.png"},
    "SLQ": {"name": "Super Liqa", "country": "Turkey", "logo": "/logos/leagues/default.png"},
}


class DataService:
    def __init__(self):
        self.client = httpx.AsyncClient(timeout=30.0)
        mongo_url = os.getenv("MONGODB_URL", "mongodb://localhost:27017")
        self.mongo_client = MongoClient(mongo_url)
        self.db = self.mongo_client["football_prediction"]
        self._cache = {}
        self._cache_time = {}
        self._cache_duration = 600

    async def close(self):
        await self.client.aclose()
        self.mongo_client.close()

    def _is_cache_valid(self, key: str) -> bool:
        if key not in self._cache_time:
            return False
        return (datetime.now() - self._cache_time[key]).seconds < self._cache_duration

    def _set_cache(self, key: str, data):
        self._cache[key] = data
        self._cache_time[key] = datetime.now()

    def _get_cache(self, key: str):
        if self._is_cache_valid(key):
            return self._cache.get(key)
        return None

    async def get_leagues(self) -> List[League]:
        cache_key = "leagues"
        cached = self._get_cache(cache_key)
        if cached:
            return cached

        # Pull leagues from leagues_config collection
        configs = list(self.db["leagues_config"].find({}))

        # Build slug → name mapping from existing LEAGUE_SLUGS for ID lookup
        name_to_slug = {v["name"]: k for k, v in LEAGUE_SLUGS.items()}

        all_leagues = []
        for c in configs:
            name = c.get("name", "")
            slug = c.get("slug") or name_to_slug.get(name) or name
            country = c.get("country", "")
            logo = c.get("logo") or LEAGUE_SLUGS.get(slug, {}).get("logo", "")
            all_leagues.append(League(id=slug, name=name, country=country, logo=logo))

        self._set_cache(cache_key, all_leagues)
        return all_leagues

    async def get_teams_stats(self, league_id: str) -> List[TeamXGStats]:
        cache_key = f"teams_{league_id}"
        cached = self._get_cache(cache_key)
        if cached:
            return cached

        print(f"Fetching data for {league_id} from MongoDB...")
        league_name = LEAGUE_SLUGS.get(league_id, {}).get("name")
        if not league_name:
            config = self.db["leagues_config"].find_one({"slug": league_id})
            if config:
                league_name = config.get("name")
            else:
                # Try matching by name
                config = self.db["leagues_config"].find_one({"name": {"$regex": league_id, "$options": "i"}})
                if config:
                    league_name = config.get("name")

        standings = list(self.db["standings"].find({"league_name": league_name}))
        standings.sort(key=lambda x: int(x.get("rank") or 0))

        results = list(self.db["matches"].find({"league_name": league_name}).limit(300))
        xg_data = calculate_xg_from_results(results)

        # Build team lookup from teams collection (name + aliases → full data)
        team_lookup: Dict[str, dict] = {}
        # Find the correct league_id in teams collection
        team_league_ids = [league_id]
        config = self.db["leagues_config"].find_one({"slug": league_id})
        if not config:
            config = self.db["leagues_config"].find_one({"name": {"$regex": f"^{league_id}$", "$options": "i"}})
        if config:
            cid = str(config.get("_id"))
            if cid:
                team_league_ids.append(cid)
        for tid in team_league_ids:
            for t in self.db["teams"].find({"league_id": tid}):
                team_lookup[t["name"].lower()] = t
                for alias in t.get("aliases") or []:
                    if alias:
                        team_lookup[alias.lower()] = t

        # Also add all teams by name as fallback
        for t in self.db["teams"].find({}):
            if t["name"].lower() not in team_lookup:
                team_lookup[t["name"].lower()] = t
                for alias in t.get("aliases") or []:
                    if alias:
                        team_lookup[alias.lower()] = t

        teams = []
        for standing in standings:
            team_name = standing.get("team") or standing.get("team_name") or "Unknown Team"

            def to_int(val, default=0):
                if val is None:
                    return default
                try:
                    return int(val)
                except (ValueError, TypeError):
                    return default

            played = to_int(standing.get("played"))
            gf = to_int(standing.get("goals_for"))
            ga = to_int(standing.get("goals_against"))
            pos = to_int(standing.get("rank"))
            pts = to_int(standing.get("points"))
            won = to_int(standing.get("won"))
            drawn = to_int(standing.get("drawn"))
            lost = to_int(standing.get("lost"))
            gd = str(standing.get("goal_difference", "0"))
            team_logo_val = standing.get("team_logo", "")
            team_data = team_lookup.get(team_name.lower())
            # Prefer teams collection logo (Wiki URL) over standings relative path
            if team_data and team_data.get("logo"):
                team_logo_val = team_data.get("logo", "")
            elif not team_logo_val and team_data:
                team_logo_val = team_data.get("logo", "")

            last_games = standing.get("last_games", [])
            form_str = (
                "".join([str(g).upper() for g in last_games]) if last_games else "DDDDD"
            )
            form_str = form_str[:5]
            if len(form_str) < 5:
                form_str = form_str.ljust(5, "D")

            xg_total_for = float(gf)
            xg_total_against = float(ga)

            teams.append(
                TeamXGStats(
                    team_id=str(pos),
                    team_name=team_name,
                    team_logo=team_logo_val,
                    position=pos,
                    points=pts,
                    won=won,
                    drawn=drawn,
                    lost=lost,
                    goal_difference=gd,
                    form=form_str,
                    last_30_games=GameStats(
                        games=played,
                        xg_for=xg_total_for,
                        xg_against=xg_total_against,
                        goals_for=gf,
                        goals_against=ga,
                    ),
                    league_games=GameStats(
                        games=played,
                        xg_for=xg_total_for,
                        xg_against=xg_total_against,
                        goals_for=gf,
                        goals_against=ga,
                    ),
                    cup_games=GameStats(
                        games=0, xg_for=0, xg_against=0, goals_for=0, goals_against=0
                    ),
                )
            )

        print(f"Processed {len(teams)} teams for {league_id}")
        if not teams:
            return []

        teams.sort(key=lambda x: x.position)
        self._set_cache(cache_key, teams)
        return teams

    async def get_all_teams_with_positions(self) -> Dict[str, List[Dict]]:
        cache_key = "all_teams_positions"
        cached = self._get_cache(cache_key)
        if cached:
            return cached

        # Get all league IDs from LEAGUE_SLUGS + leagues_config
        slug_ids = set(LEAGUE_SLUGS.keys())
        for c in self.db["leagues_config"].find({}, {"slug": 1}):
            slug = c.get("slug")
            if slug:
                slug_ids.add(slug)
        name_to_slug = {v["name"]: k for k, v in LEAGUE_SLUGS.items()}
        for c in self.db["leagues_config"].find({"slug": {"$in": [None, ""]}}, {"name": 1}):
            name = c.get("name")
            if name and name in name_to_slug:
                slug_ids.add(name_to_slug[name])
            elif name:
                slug_ids.add(name)

        result = {}
        for league_id in slug_ids:
            teams = await self.get_teams_stats(league_id)
            result[league_id] = [
                {
                    "team_id": t.team_id,
                    "team_name": t.team_name,
                    "position": t.position,
                    "league_id": league_id,
                    "team_logo": t.team_logo,
                    "xg_for": t.last_30_games.xg_for,
                    "xg_against": t.last_30_games.xg_against,
                    "played": t.last_30_games.games,
                }
                for t in teams
            ]

        self._set_cache(cache_key, result)
        return result

    async def get_top_bottom_teams(self) -> Tuple[List[Dict], List[Dict]]:
        all_teams = await self.get_all_teams_with_positions()
        top_teams = []
        bottom_teams = []

        for league_id, teams in all_teams.items():
            sorted_teams = sorted(teams, key=lambda x: x["position"])
            if len(sorted_teams) >= 5:
                top_teams.extend(sorted_teams[:5])
                bottom_teams.extend(sorted_teams[-5:])
        return top_teams, bottom_teams

    async def get_team_last5_games(
        self, team_name: str, league_name: str
    ) -> List[Last5Game]:
        standings = self.db["standings"].find_one(
            {"league_name": league_name, "$or": [{"team": team_name}, {"team_name": team_name}]}
        )

        if not standings:
            standings = self.db["standings"].find_one(
                {"league_name": league_name, "$or": [{"team": {"$regex": team_name}}, {"team_name": {"$regex": team_name}}]}
            )

        if not standings:
            return []

        last_games = standings.get("last_games", [])
        if not last_games:
            return []

        last5 = []
        for i, result in enumerate(last_games[:6]):
            result_upper = str(result).upper()
            if result_upper == "W":
                display = "W"
            elif result_upper == "L":
                display = "L"
            else:
                display = "D"

            last5.append(
                Last5Game(
                    opponent="",
                    home_away=display,
                    xg_for=0,
                    xg_against=0,
                    date="",
                )
            )

        return last5

    async def get_top_bottom_matches(self, limit: int = 100) -> List[Match]:
        all_teams = await self.get_all_teams_with_positions()

        league_position_map = {}
        league_sizes = {}
        for league_id, teams in all_teams.items():
            league_position_map[league_id] = {
                t["team_name"]: t["position"] for t in teams
            }
            league_sizes[league_id] = len(teams)

        name_to_id = {v["name"]: k for k, v in LEAGUE_SLUGS.items()}
        for c in self.db["leagues_config"].find({}, {"name": 1, "slug": 1}):
            name = c.get("name")
            if name and name not in name_to_id:
                name_to_id[name] = c.get("slug") or name

        fixtures_col = self.db["fixtures"]
        all_fixtures = list(fixtures_col.find({}))

        matches = []
        match_id = 1
        TOP_N = 3
        BOTTOM_N = 3

        for fixture in all_fixtures:
            league_name = fixture.get("league_name", "")
            league_id = name_to_id.get(league_name)
            if not league_id:
                continue

            pos_map = league_position_map.get(league_id, {})
            total = league_sizes.get(league_id, 0)
            if total == 0:
                continue

            home_name = fixture.get("home_team", "")
            away_name = fixture.get("away_team", "")

            home_pos = pos_map.get(home_name)
            away_pos = pos_map.get(away_name)

            if home_pos is None or away_pos is None:
                for db_name, pos in pos_map.items():
                    if home_name and (home_name in db_name or db_name in home_name):
                        home_pos = pos
                    if away_name and (away_name in db_name or db_name in away_name):
                        away_pos = pos

            if home_pos is None or away_pos is None:
                continue

            is_home_top = home_pos <= TOP_N
            is_away_top = away_pos <= TOP_N
            is_home_bottom = home_pos > total - BOTTOM_N
            is_away_bottom = away_pos > total - BOTTOM_N

            if not (
                (is_home_top and is_away_bottom) or (is_home_bottom and is_away_top)
            ):
                continue

            home_team_data = next(
                (
                    t
                    for t in all_teams.get(league_id, [])
                    if t["team_name"] == home_name or home_name in t["team_name"]
                ),
                None,
            )
            away_team_data = next(
                (
                    t
                    for t in all_teams.get(league_id, [])
                    if t["team_name"] == away_name or away_name in t["team_name"]
                ),
                None,
            )

            home_xg = (
                (home_team_data["xg_for"] / home_team_data["played"])
                if home_team_data and home_team_data["played"] > 0
                else 0.0
            )
            away_xg = (
                (away_team_data["xg_for"] / away_team_data["played"])
                if away_team_data and away_team_data["played"] > 0
                else 0.0
            )

            match_date = f"{fixture.get('date', '')} {fixture.get('time', '')}".strip()

            # Kecmis oyunlari gosterme (bugun ve gelecek oyunlar qalsin)
            match_date_str = fixture.get('date', '').strip()
            if match_date_str:
                try:
                    match_dt = parser.parse(match_date_str).replace(hour=0, minute=0, second=0, microsecond=0)
                    today = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
                    if match_dt < today:
                        continue
                except Exception:
                    pass

            home_last5 = await self.get_team_last5_games(home_name, league_name)
            away_last5 = await self.get_team_last5_games(away_name, league_name)

            matches.append(
                Match(
                    id=f"m{match_id}",
                    home_team=home_name,
                    home_team_position=home_pos,
                    away_team=away_name,
                    away_team_position=away_pos,
                    home_logo=home_team_data["team_logo"] if home_team_data else "",
                    away_logo=away_team_data["team_logo"] if away_team_data else "",
                    home_xg=home_xg,
                    away_xg=away_xg,
                    score=None,
                    date=match_date or "Sıradakı",
                    league=league_id,
                    league_name=league_name,
                    home_last5=home_last5,
                    away_last5=away_last5,
                )
            )
            match_id += 1

        return matches[:limit]

    async def get_team_stats(self, team_id: str) -> Optional[TeamXGStats]:
        slug_ids = set(LEAGUE_SLUGS.keys())
        for c in self.db["leagues_config"].find({}, {"slug": 1}):
            slug = c.get("slug")
            if slug:
                slug_ids.add(slug)
        for league_id in slug_ids:
            teams = await self.get_teams_stats(league_id)
            for team in teams:
                if team.team_id == team_id:
                    return team
        return None

    async def get_live_matches(self) -> List[Match]:
        return []

    async def get_footystats_pages(self) -> List[Dict[str, Any]]:
        cache_key = "footystats_pages_list"
        cached = self._get_cache(cache_key)
        if cached:
            return cached

        pages = list(self.db["footystats_pages"].find({}, {"_id": 0, "page": 1, "page_title": 1, "url": 1}))
        self._set_cache(cache_key, pages)
        return pages

    async def get_footystats_page(self, slug: str) -> Optional[Dict[str, Any]]:
        page = self.db["footystats_pages"].find_one({"page": slug}, {"_id": 0})
        return page

    async def get_predictions(self) -> List[Dict[str, Any]]:
        cache_key = "predictions"
        cached = self._get_cache(cache_key)
        if cached:
            return cached

        # Build team_logo lookup from teams collection (name + aliases)
        logo_map: Dict[str, str] = {}
        for t in self.db["teams"].find({}, {"name": 1, "aliases": 1, "logo": 1}):
            logo = t.get("logo", "")
            if not logo:
                continue
            for name in [t.get("name")] + (t.get("aliases") or []):
                if name:
                    logo_map[name.lower()] = logo

        fixtures = list(self.db["fixtures"].find({}))
        result = []
        for f in fixtures:
            # Kecmis oyunlari gosterme (bugun ve gelecek oyunlar qalsin)
            match_date_str = f.get("date", "").strip()
            if match_date_str:
                try:
                    match_dt = parser.parse(match_date_str).replace(hour=0, minute=0, second=0, microsecond=0)
                    today = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
                    if match_dt < today:
                        continue
                except Exception:
                    pass
            home_team = f.get("home_team", "")
            away_team = f.get("away_team", "")
            home_logo = f.get("home_logo") or logo_map.get(home_team.lower(), "")
            away_logo = f.get("away_logo") or logo_map.get(away_team.lower(), "")
            item = {
                "league_name": f.get("league_name", ""),
                "home_team": home_team,
                "away_team": away_team,
                "date": f.get("date", ""),
                "date_az": f.get("date_az", ""),
                "time": f.get("time", ""),
                "time_az": f.get("time_az", ""),
                "home_logo": home_logo,
                "away_logo": away_logo,
                "predictions": f.get("predictions"),
            }
            result.append(item)

        self._set_cache(cache_key, result)
        return result

    # ---------------------------------------------------------------
    # Top / Bottom proqnoz matclari
    # ---------------------------------------------------------------

    @staticmethod
    def _resolve_position(
        pos_map: Dict[str, int], team_name: str
    ) -> Optional[int]:
        """Find a team's row in the standings by name.

        The scrapers spell club names differently from the standings table
        ("Manchester City" vs "Man City"), so an exact lookup is tried first
        and a containment match after.
        """
        if not team_name:
            return None
        direct = pos_map.get(team_name.lower())
        if direct is not None:
            return direct
        for db_name, pos in pos_map.items():
            if team_name.lower() in db_name or db_name in team_name.lower():
                return pos
        return None

    def _standings_positions(self) -> Dict[str, Dict[str, int]]:
        """league_name -> {lowercased team name: rank}"""
        league_pos: Dict[str, Dict[str, int]] = {}
        for s in self.db["standings"].find(
            {},
            {"league_name": 1, "team": 1, "team_name": 1, "rank": 1},
        ):
            league_name = s.get("league_name", "")
            if not league_name:
                continue
            team = s.get("team") or s.get("team_name")
            if not team:
                continue
            try:
                rank = int(s.get("rank"))
            except (TypeError, ValueError):
                continue
            if rank <= 0:
                continue
            league_pos.setdefault(league_name, {})[str(team).lower()] = rank
        return league_pos

    async def get_top_bottom_predictions(
        self, top_n: int = 3, bottom_n: int = 3, limit: int = 200
    ) -> List[Dict[str, Any]]:
        """Upcoming fixtures between a league's top-N and bottom-N teams.

        Returns the exact same shape as get_predictions() plus the league
        position of each side, so the top/bottom page can reuse the
        predictions page's row component (odds columns + expandable stats)
        instead of a second, thinner card.
        """
        cache_key = f"top_bottom_predictions_{top_n}_{bottom_n}_{limit}"
        cached = self._get_cache(cache_key)
        if cached:
            return cached

        league_pos = self._standings_positions()
        if not league_pos:
            return []

        name_to_slug = {v["name"]: k for k, v in LEAGUE_SLUGS.items()}
        for c in self.db["leagues_config"].find({}, {"name": 1, "slug": 1}):
            name = c.get("name")
            if name and name not in name_to_slug:
                name_to_slug[name] = c.get("slug") or name

        result: List[Dict[str, Any]] = []
        for item in await self.get_predictions():
            league_name = item.get("league_name", "")
            pos_map = league_pos.get(league_name)
            if not pos_map:
                continue

            total = len(pos_map)
            if total <= top_n + bottom_n:
                continue

            home_pos = self._resolve_position(pos_map, item.get("home_team", ""))
            away_pos = self._resolve_position(pos_map, item.get("away_team", ""))
            if home_pos is None or away_pos is None:
                continue

            home_is_top = home_pos <= top_n
            away_is_top = away_pos <= top_n
            home_is_bottom = home_pos > total - bottom_n
            away_is_bottom = away_pos > total - bottom_n

            if not ((home_is_top and away_is_bottom) or (home_is_bottom and away_is_top)):
                continue

            enriched = dict(item)
            enriched["home_position"] = home_pos
            enriched["away_position"] = away_pos
            enriched["league_size"] = total
            enriched["league_slug"] = name_to_slug.get(league_name, league_name)
            enriched["top_n"] = top_n
            enriched["bottom_n"] = bottom_n
            result.append(enriched)

            if len(result) >= limit:
                break

        self._set_cache(cache_key, result)
        return result


data_service = DataService()
