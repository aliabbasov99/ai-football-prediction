"""
League + team-alias discovery crawler.

The whole pipeline is driven by the `leagues_config` and `teams` MongoDB
collections, but those collections are not in git and had to be filled in by
hand through the admin UI. This script automates that: it crawls every site
the pipeline scrapes, discovers the leagues each site knows about, joins them
into one canonical league list, harvests the team names each site spells a
club differently, and writes the result into MongoDB (and a JSON snapshot that
IS committed, so the data survives and can be re-seeded at any time).

Sources
-------
footystats       HTTP    /leagues  -> canonical league + country + team crests
wincomparator    browser  /predictions/football/ -> 370 league pages
betimate         browser  /en/football-predictions/ -> country pages -> leagues
sportsgambler    HTTP    /betting-tips/football/ -> *-predictions/ pages
oddslot          HTTP    /odds/ -> "Country : League" display strings
misli            browser  football bulletin -> Azerbaijani league names + links

Usage
-----
    python crawl_leagues.py --dry-run                  # report only
    python crawl_leagues.py --apply --sources footystats,sportsgambler
    python crawl_leagues.py --apply --country england --limit 5
    python crawl_leagues.py --seed backend/data/leagues.json   # no network

Notes
-----
* Cloudflare (betimate, wincomparator, misli) only passes a HEADFUL browser
  with AutomationControlled disabled. Headless gets a "Just a moment..." page.
* `brotli` must be installed or the servers' `br` responses arrive as binary
  garbage and BeautifulSoup silently finds nothing.
* Chrome is auto-detected; do not hardcode `version_main`.
"""

from __future__ import annotations

import argparse
import contextlib
import difflib
import json
import os
import re
import sys
import time
import unicodedata
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Sequence, Set, Tuple

import httpx
from bs4 import BeautifulSoup

# --------------------------------------------------------------------------
# Config
# --------------------------------------------------------------------------

DB_NAME = "football_prediction"
MONGO_URL = os.getenv("MONGODB_URL", "mongodb://localhost:27017/")

FOOTYSTATS = "https://footystats.org"
WINCOMPARATOR = "https://www.wincomparator.com"
BETIMATE = "https://betimate.com"
SPORTSGAMBLER = "https://www.sportsgambler.com"
ODDSLOT = "https://oddslot.com"
MISLI = "https://www.misli.az"

SOURCES = ("footystats", "wincomparator", "betimate", "sportsgambler", "oddslot", "misli")

SNAPSHOT_PATH = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "..", "data", "leagues.json"
)

BROWSER_SOURCES: Set[str] = {"wincomparator", "betimate", "misli"}

# A league slug from any source can be stored relative to its base URL. These
# are the bases the existing scrapers in this repo already assume.
LINK_BASES = {
    "footystats_link": FOOTYSTATS + "/",
    "wincomparator_link": WINCOMPARATOR + "/predictions/football/",
    "betimate_link": BETIMATE + "/en/football-predictions/",
    "sportsgambler_link": SPORTSGAMBLER + "/",
    "misli_link": MISLI + "/",
    "oddslot_link": "",
}

# Human labels for the country segment of a footystats URL.
COUNTRY_NAMES = {
    "england": "England", "scotland": "Scotland", "wales": "Wales",
    "ireland": "Ireland", "northern-ireland": "Northern Ireland",
    "spain": "Spain", "italy": "Italy", "germany": "Germany",
    "france": "France", "portugal": "Portugal", "netherlands": "Netherlands",
    "belgium": "Belgium", "turkey": "Turkey", "azerbaijan": "Azerbaijan",
    "russia": "Russia", "ukraine": "Ukraine", "poland": "Poland",
    "czech-republic": "Czech Republic", "slovakia": "Slovakia",
    "hungary": "Hungary", "romania": "Romania", "bulgaria": "Bulgaria",
    "greece": "Greece", "croatia": "Croatia", "serbia": "Serbia",
    "switzerland": "Switzerland", "austria": "Austria", "denmark": "Denmark",
    "sweden": "Sweden", "norway": "Norway", "finland": "Finland",
    "iceland": "Iceland", "brazil": "Brazil", "argentina": "Argentina",
    "uruguay": "Uruguay", "paraguay": "Paraguay", "colombia": "Colombia",
    "chile": "Chile", "peru": "Peru", "ecuador": "Ecuador",
    "venezuela": "Venezuela", "bolivia": "Bolivia", "mexico": "Mexico",
    "usa": "USA", "canada": "Canada", "brazil-serie-a": "Brazil",
    "saudi-arabia": "Saudi Arabia", "uae": "UAE", "qatar": "Qatar",
    "israel": "Israel", "egypt": "Egypt", "morocco": "Morocco",
    "tunisia": "Tunisia", "algeria": "Algeria", "nigeria": "Nigeria",
    "ghana": "Ghana", "south-africa": "South Africa", "kenya": "Kenya",
    "europe": "Europe", "south-america": "South America",
    "north-america": "North America", "africa": "Africa", "asia": "Asia",
    "world": "World", "usa-mls": "USA", "international": "International",
}

# The scrapers need real fixtures, which only top-tier and second-tier league
# tables produce. Everything below is kept out of discovery unless asked for.
NOISE_PATTERNS = (
    r"women", r"womens", r"\bw\b$", r"\bu\d", r"youth", r"junior", r"primavera",
    r"reserve", r"\bII\b", r"\bIII\b", r"-b$", r"-c$", r"playoff", r"cup$",
    r"super-cup", r"community-shield", r"champions-league$", r"europa-league$",
    r"conference-league", r"nations-league", r"olympic", r"qualif",
    r"friendly", r"-2$", r"-3$", r"-4$", r"regional", r"amateur", r"regional",
)

# Divergences between how the same league is named on different sites. Only
# consulted after normalised-name and token-overlap matching both fail.
NAME_HINTS = {
    "england": {"premierleague": "premier league"},
    "brazil": {"brasileirao": "brasileirao", "seria": "serie a"},
    "turkey": {"superlig": "super lig", "trkiyesuperligi": "super lig"},
    "portugal": {"primeiraliga": "primeira liga"},
    "usa": {"mls": "mls", "majorleaguesoccer": "mls"},
    "scotland": {"scottishpremierleague": "scottish premiership"},
    "france": {"ligue1": "ligue 1"},
    "netherlands": {"eredivisie": "eredivisie"},
}

# Azerbaijani display names misli.az uses in its league tree.
MISLI_AZ_NAMES = {
    "Premier League": "PREMYER L\u0130QA",
    "La Liga": "LA L\u0130QA",
    "Bundesliga": "BUNDESL\u0130QA",
    "Serie A": "SER\u0130YA A",
    "Ligue 1": "L\u0130QA 1",
    "Primeira Liga": "PR\u0130MEYRA L\u0130QA",
    "Eredivisie": "ERED\u0130V\u0130Z\u0130YA",
    "Brasileirao": "SER\u0130YA A",
    "MLS": "MLS",
    "Championship": "\u0130NG\u0130L\u0130S L\u0130\u011EA",
    "Primeira Divisao": "PR\u0130MEYRA L\u0130\u011EA",
}


# --------------------------------------------------------------------------
# Text normalisation + matching
# --------------------------------------------------------------------------

def normalize(text: str) -> str:
    """Lowercase, strip accents, keep only alphanumerics."""
    if not text:
        return ""
    text = unicodedata.normalize("NFKD", text)
    text = "".join(c for c in text if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]", "", text.lower())


def tokens(text: str) -> Set[str]:
    """Split a league name into comparable word tokens."""
    if not text:
        return set()
    text = unicodedata.normalize("NFKD", text)
    text = "".join(c for c in text if not unicodedata.combining(c))
    text = re.sub(r"[^a-zA-Z0-9]+", " ", text.lower())
    stop = {"fc", "sc", "cf", "afc", "fk", "the", "de", "of", "a", "1", "2"}
    return {t for t in text.split() if t and t not in stop and len(t) > 1}


def slugify(text: str) -> str:
    """URL slug. Must stay byte-identical to slugify() in fetch_logos.py."""
    text = unicodedata.normalize("NFKD", text or "")
    text = "".join(c for c in text if not unicodedata.combining(c))
    text = text.lower()
    text = re.sub(r"[^a-z0-9]+", "-", text)
    return text.strip("-")


def team_key(name: str) -> str:
    """Loose key for grouping the same club across different spellings."""
    n = normalize(name)
    for suffix in ("fc", "sc", "cf", "afc", "fk", "sk", "ac", "as", "ss", "ssc",
                   "us", "ud", "cd", "sv", "vfl", "tsv", "bsc", "rc", "rcd"):
        if n.endswith(suffix) and len(n) > len(suffix) + 2:
            n = n[: -len(suffix)]
            break
    return n


def match_ratio(a: str, b: str) -> float:
    """How likely two league names denote the same competition (0..1)."""
    na, nb = normalize(a), normalize(b)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    if na in nb or nb in na:
        return 0.95
    ta, tb = tokens(a), tokens(b)
    if not ta or not tb:
        return 0.0
    if ta == tb:
        return 0.92
    overlap = len(ta & tb) / len(ta | tb)
    seq = difflib.SequenceMatcher(None, na, nb).ratio()
    return max(overlap, seq * 0.85)


def is_noise(slug: str, name: str) -> bool:
    """True when a discovered league is not one the pipeline can use."""
    hay = f"{slug} {name}".lower()
    if re.search(r"women|\bu\d\d\b|youth|junior|primavera|reserve|playoff", hay):
        return True
    if re.search(r"\b(ii|iii|iv|v)\b", hay):
        return True
    if re.search(r"cup|shield|trophy|playoff|qualif|olympic|friendly", hay):
        return True
    if re.search(r"champions league|europa league|conference league|nations league", hay):
        return True
    if re.search(r"amateur|regional|intercounty|reserve", hay):
        return True
    if re.search(r"\b(b|c|d) (division|lig[ae])\b", hay):
        return True
    return False


# --------------------------------------------------------------------------
# HTTP + browser plumbing
# --------------------------------------------------------------------------

def http_client(timeout: int = 45) -> httpx.Client:
    """Headers that get past FootyStats/Oddslot/SportsGambler bot checks."""
    return httpx.Client(
        headers={
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"
            ),
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9",
            "Sec-Ch-Ua": '"Chromium";v="140", "Not=A?Brand";v="24"',
            "Sec-Ch-Ua-Mobile": "?0",
            "Sec-Ch-Ua-Platform": '"Windows"',
            "Sec-Fetch-Dest": "document",
            "Sec-Fetch-Mode": "navigate",
            "Sec-Fetch-Site": "none",
            "Sec-Fetch-User": "?1",
            "Upgrade-Insecure-Requests": "1",
        },
        timeout=timeout,
        follow_redirects=True,
    )


def detect_chrome_major() -> Optional[int]:
    """Find the installed Chrome major version.

    The repo previously hardcoded version_main=148, which made every browser
    scraper die with "This version of ChromeDriver only supports Chrome
    version 148" on any machine with a different Chrome. Detecting it here
    means an ordinary Chrome update cannot break the pipeline again.
    """
    import subprocess

    candidates = [
        os.path.join(os.environ.get("ProgramFiles", ""), "Google", "Chrome",
                     "Application", "chrome.exe"),
        os.path.join(os.environ.get("ProgramFiles(x86)", ""), "Google", "Chrome",
                     "Application", "chrome.exe"),
        os.path.join(os.environ.get("LOCALAPPDATA", ""), "Google", "Chrome",
                     "Application", "chrome.exe"),
    ]
    for path in candidates:
        if not path or not os.path.exists(path):
            continue
        try:
            out = subprocess.run(
                ["powershell", "-NoProfile", "-Command",
                 f"(Get-Item '{path}').VersionInfo.ProductVersion"],
                capture_output=True, text=True, timeout=30,
            )
            m = re.search(r"(\d+)\.", out.stdout or "")
            if m:
                return int(m.group(1))
        except Exception:
            continue
    return None


@contextlib.contextmanager
def browser(headful: bool = True):
    """Yield an undetected Chrome driver.

    headful=True is required for the Cloudflare-protected sites: headless gets
    a "Just a moment..." interstitial no matter how good the UA string is.
    """
    import undetected_chromedriver as uc

    version = detect_chrome_major()
    if version is None:
        print("[browser] Chrome not found, letting uc.Chrome auto-detect")

    options = uc.ChromeOptions()
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    options.add_argument("--window-size=1600,1200")
    options.add_argument("--lang=en-US")
    options.add_argument("--disable-blink-features=AutomationControlled")
    if not headful:
        options.add_argument("--headless=new")

    # uc leaves a locked chromedriver behind when a run is interrupted.
    stale = os.path.join(
        os.environ.get("USERPROFILE", ""), "appdata", "roaming",
        "undetected_chromedriver", "undetected_chromedriver.exe",
    )
    if os.path.exists(stale):
        for _ in range(3):
            try:
                os.remove(stale)
                break
            except OSError:
                time.sleep(0.4)

    driver = uc.Chrome(options=options, version_main=version, use_subprocess=True)
    try:
        yield driver
    finally:
        for closer in ("close", "quit"):
            try:
                getattr(driver, closer)()
            except Exception:
                pass
        try:
            driver.service.process = None
        except Exception:
            pass


def fetch(driver, url: str, settle: float, label: str) -> Optional[BeautifulSoup]:
    """Load a URL and hand back the parsed DOM, or None on a challenge page."""
    try:
        driver.get(url)
    except Exception as exc:  # noqa: BLE001 - a dead page is not fatal
        print(f"  [{label}] yuklenmedi {url}: {type(exc).__name__}")
        return None

    for waited in (settle, settle + 4):
        time.sleep(settle if waited == settle else 4)
        html = driver.page_source or ""
        title = ""
        try:
            title = driver.title or ""
        except Exception:
            pass
        if "just a moment" in title.lower() or "checking your browser" in title.lower():
            continue
        if len(html) > 2000:
            return BeautifulSoup(html, "lxml")
    print(f"  [{label}] challenge qalir, atlandi: {url}")
    return None


# --------------------------------------------------------------------------
# Discovery records
# --------------------------------------------------------------------------

@dataclass
class LeagueHit:
    """One league as seen by one source."""
    source: str
    name: str
    country: str = ""
    link: str = ""                 # exactly what the scrapers expect
    teams: List[str] = field(default_factory=list)
    crest: Dict[str, str] = field(default_factory=dict)  # team name -> logo url
    slug: str = ""


@dataclass
class League:
    """A canonical league with every discovered link merged onto it."""
    name: str
    country: str = ""
    slug: str = ""
    links: Dict[str, str] = field(default_factory=dict)
    teams: List[str] = field(default_factory=list)
    crests: Dict[str, str] = field(default_factory=dict)
    aliases: Set[str] = field(default_factory=set)
    sources: Set[str] = field(default_factory=set)

    def document(self, sort_order: int = 0) -> dict:
        doc = {
            "name": self.name,
            "slug": self.slug or slugify(self.name),
            "country": self.country,
            "sort_order": sort_order,
        }
        for key in ("footystats_link", "wincomparator_link", "betimate_link",
                    "sportsgambler_link", "oddslot_link", "misli_link"):
            doc[key] = self.links.get(key, "")
        return doc


# --------------------------------------------------------------------------
# Source: FootyStats (HTTP)
# --------------------------------------------------------------------------

def discover_footystats_leagues(client: httpx.Client,
                                countries: Sequence[str] = ()) -> List[LeagueHit]:
    """Read the /leagues index for every country/league pair it publishes."""
    print("[footystats] /leagues oxunur...")
    resp = client.get(f"{FOOTYSTATS}/leagues")
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "lxml")

    wanted = {c.lower() for c in countries}
    hits: List[LeagueHit] = []
    for anchor in soup.find_all("a", href=True):
        href = anchor["href"]
        m = re.match(r"^/([a-z0-9-]+)/([a-z0-9-]+)/?$", href)
        if not m:
            continue
        country_slug, league_slug = m.group(1), m.group(2)
        name = anchor.get_text(" ", strip=True)
        if not name:
            continue
        if wanted and country_slug not in wanted:
            continue
        if is_noise(league_slug, name):
            continue
        hits.append(LeagueHit(
            source="footystats",
            name=name,
            country=COUNTRY_NAMES.get(country_slug, country_slug.replace("-", " ").title()),
            link=f"{country_slug}/{league_slug}",
            slug=league_slug,
        ))

    # The index links each league from several places; keep the first.
    unique: Dict[Tuple[str, str], LeagueHit] = {}
    for hit in hits:
        unique.setdefault((hit.country, normalize(hit.name)), hit)
    result = list(unique.values())
    print(f"[footystats] {len(result)} lig tapildi")
    return result


def discover_footystats_teams(client: httpx.Client, link: str,
                              country: str = "") -> Tuple[List[str], Dict[str, str]]:
    """Read a league standings table: team names plus their crest URLs."""
    url = f"{FOOTYSTATS}/{link}"
    try:
        resp = client.get(url)
    except Exception:
        return [], {}
    if resp.status_code != 200:
        return [], {}
    soup = BeautifulSoup(resp.text, "lxml")
    table = soup.find("table", class_=re.compile("full-league-table"))
    if not table:
        return [], {}

    names: List[str] = []
    crests: Dict[str, str] = {}
    for tr in table.find_all("tr"):
        cells = tr.find_all("td")
        if len(cells) < 3:
            continue
        name = cells[2].get_text(" ", strip=True)
        if not name or name.lower() == "team":
            continue
        img = tr.find("img")
        if img:
            src = img.get("src") or ""
            if src:
                crests[name] = src.replace("_thumb", "")
        if name not in names:
            names.append(name)
    return names, crests


# --------------------------------------------------------------------------
# Source: WinComparator (browser, Cloudflare)
# --------------------------------------------------------------------------

WC_ARTICLE_NOISE = ("today", "tomorrow", "yesterday", "weekend", "live",
                    "outright", "odds", "results", "table", "free", "news")


def discover_wincomparator_leagues(driver) -> List[LeagueHit]:
    """/predictions/football/ lists ~370 league pages as region/country/slug-id."""
    print("[wincomparator] /predictions/football/ oxunur...")
    soup = fetch(driver, f"{WINCOMPARATOR}/predictions/football/", 8, "wincomparator")
    if soup is None:
        return []

    hits: List[LeagueHit] = []
    for anchor in soup.find_all("a", href=True):
        href = anchor["href"]
        m = re.match(r"^(?:https?://[^/]+)?(/predictions/football/[a-z0-9-]+/[a-z0-9-]+/[a-z0-9-]+/\d+)/?$", href)
        if not m:
            continue
        path = m.group(1)
        parts = path.split("/")
        country_slug, league_slug = parts[3], parts[4]
        if any(n in league_slug for n in WC_ARTICLE_NOISE):
            continue
        name = anchor.get_text(" ", strip=True)
        if not name:
            name = country_slug.replace("-", " ").title()
        if is_noise(league_slug, name):
            continue
        hits.append(LeagueHit(
            source="wincomparator",
            name=name,
            country=COUNTRY_NAMES.get(country_slug, country_slug.replace("-", " ").title()),
            link=path[len("/predictions/football/"):],
            slug=league_slug.rsplit("-", 1)[0],
        ))

    unique: Dict[Tuple[str, str], LeagueHit] = {}
    for hit in hits:
        unique.setdefault((hit.country, normalize(hit.name)), hit)
    result = list(unique.values())
    print(f"[wincomparator] {len(result)} lig tapildi")
    return result


# --------------------------------------------------------------------------
# Source: Betimate (browser, Cloudflare)
# --------------------------------------------------------------------------

BETIMATE_NOISE = ("today", "tomorrow", "yesterday", "weekend", "live", "esport",
                  "predictions-1x2", "under-over", "both-to-score", "asian-handicap",
                  "corners", "cards", "asian-games", "nations-league")


def discover_betimate_leagues(driver) -> List[LeagueHit]:
    """Betimate's index is country-level; each country page lists its leagues.

    The country slugs are not derivable (England is `great-britain`, not
    `england`), so they are read off the site's own links rather than guessed.
    """
    print("[betimate] /en/football-predictions/ oxunur...")
    soup = fetch(driver, f"{BETIMATE}/en/football-predictions/", 8, "betimate")
    if soup is None:
        return []

    countries: List[str] = []
    for anchor in soup.find_all("a", href=True):
        m = re.match(r"^(?:https?://[^/]+)?/en/football-predictions/([a-z0-9-]+)/?$", anchor["href"])
        if not m:
            continue
        slug = m.group(1)
        if slug in BETIMATE_NOISE or slug in countries:
            continue
        countries.append(slug)
    print(f"[betimate] {len(countries)} olke sehifesi, her birinin ligleri oxunur...")

    hits: List[LeagueHit] = []
    for i, country in enumerate(countries, 1):
        page = fetch(driver, f"{BETIMATE}/en/football-predictions/{country}", 6, "betimate")
        if page is None:
            continue
        for anchor in page.find_all("a", href=True):
            m = re.match(
                r"^(?:https?://[^/]+)?/en/football-predictions/([a-z0-9-]+)/([a-z0-9-]+)/?$",
                anchor["href"],
            )
            if not m or m.group(1) != country:
                continue
            league_slug = m.group(2)
            if league_slug in BETIMATE_NOISE or is_noise(league_slug, ""):
                continue
            name = anchor.get_text(" ", strip=True)
            if not name:
                name = league_slug.replace("-", " ").title()
            hits.append(LeagueHit(
                source="betimate",
                name=name,
                country=COUNTRY_NAMES.get(country, country.replace("-", " ").title()),
                link=f"{country}/{league_slug}",
                slug=league_slug,
            ))
        print(f"  betimate [{i}/{len(countries)}] {country}: toplam {len(hits)}")

    unique: Dict[Tuple[str, str], LeagueHit] = {}
    for hit in hits:
        unique.setdefault((hit.country, normalize(hit.name)), hit)
    result = list(unique.values())
    print(f"[betimate] {len(result)} lig tapildi")
    return result


# --------------------------------------------------------------------------
# Source: SportsGambler (HTTP)
# --------------------------------------------------------------------------

def discover_sportsgambler_leagues(client: httpx.Client) -> List[LeagueHit]:
    """League pages end in `-predictions/`; match pages do not."""
    print("[sportsgambler] /betting-tips/football/ oxunur...")
    resp = client.get(f"{SPORTSGAMBLER}/betting-tips/football/")
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "lxml")

    hits: List[LeagueHit] = []
    seen: Set[str] = set()
    for anchor in soup.find_all("a", href=True):
        href = anchor["href"]
        m = re.match(r"^/betting-tips/football/([a-z0-9-]+-predictions)/?$", href)
        if not m:
            continue
        slug = m.group(1)
        if slug in seen:
            continue
        seen.add(slug)
        if is_noise(slug, ""):
            continue
        name = anchor.get_text(" ", strip=True)
        if not name:
            name = slug[: -len("-predictions")].replace("-", " ").title()
        # Strip the "(N)" match-count badge some anchors carry.
        name = re.sub(r"\s*\(\d+\)\s*$", "", name).strip()
        hits.append(LeagueHit(
            source="sportsgambler",
            name=name,
            country="",
            link=f"{SPORTSGAMBLER}{href}",
            slug=slug[: -len("-predictions")],
        ))

    print(f"[sportsgambler] {len(hits)} lig tapildi")
    return hits


# --------------------------------------------------------------------------
# Source: Oddslot (HTTP)
# --------------------------------------------------------------------------

def discover_oddslot_leagues(client: httpx.Client,
                             country_filter: Sequence[str] = ()) -> List[LeagueHit]:
    """Oddslot groups by `Country : League ( N )`. That exact string is what
    update_prediction_links.py compares against, so it is stored verbatim.

    Note: oddslot only publishes leagues that currently have a bet on, so this
    source caps out at ~13 leagues regardless of how many it indexes. It is a
    snapshot, not a catalogue -- re-running the crawler picks up more as the
    season progresses.
    """
    print("[oddslot] /odds/ oxunur...")
    hits: List[LeagueHit] = []
    seen: Set[str] = set()
    for day in ("today", "tomorrow", "week"):
        resp = client.get(f"{ODDSLOT}/odds/", params={"day": day})
        if resp.status_code != 200:
            print(f"  [oddslot] {day}: HTTP {resp.status_code}")
            continue
        soup = BeautifulSoup(resp.text, "lxml")
        for header in soup.select("div.drop-league__header"):
            raw = header.get_text(" ", strip=True)
            title = re.sub(r"\s*\(\s*\d+\s*\)\s*$", "", raw).strip()
            if title in seen:
                continue
            seen.add(title)
            country = title.split(":", 1)[0].strip() if ":" in title else ""
            name = title.split(":", 1)[1].strip() if ":" in title else title
            if country_filter and normalize(country) not in {normalize(c) for c in country_filter}:
                continue
            if is_noise(slugify(name), name):
                continue
            hits.append(LeagueHit(
                source="oddslot",
                name=name,
                country=country,
                link=title,
                slug=slugify(name),
            ))
        print(f"  [oddslot] {day}: toplam {len(hits)}")
    print(f"[oddslot] {len(hits)} lig tapildi")
    return hits


# --------------------------------------------------------------------------
# Source: Misli (browser)
# --------------------------------------------------------------------------

def discover_misli_leagues(driver) -> List[LeagueHit]:
    """Read the Azerbaijani league names from the misli.az football bulletin.

    misli_link is a full URL and scrape_misli_all.py looks the league up by
    the `p.leagueName` text on the page, so both are captured here.
    """
    print("[misli] futbol bulteni oxunur...")
    soup = fetch(driver, f"{MISLI}/idman-novleri/futbol", 9, "misli")
    if soup is None:
        return []

    url = f"{MISLI}/idman-novleri/futbol"
    live: List[str] = []
    for el in soup.select("p.leagueName"):
        text = el.get_text(" ", strip=True)
        if text and text not in live:
            live.append(text)

    # The bulletin only lists leagues that have a bet on right now, so the
    # static name table is merged in to cover the rest of the season.
    known = list(MISLI_AZ_NAMES.items())
    az_to_en = {az: english for english, az in known}

    hits: List[LeagueHit] = []
    for az in live:
        hits.append(LeagueHit(
            source="misli",
            name=az_to_en.get(az, az),
            country="",
            link=url,
            slug=slugify(az),
        ))
    for english, az in known:
        if az not in live:
            hits.append(LeagueHit(source="misli", name=english, country="",
                                  link=url, slug=slugify(az)))

    print(f"[misli] {len(hits)} lig adi tapildi ({len(live)} canlibulletinden)")
    return hits


# --------------------------------------------------------------------------
# Merging the sources into one canonical list
# --------------------------------------------------------------------------

def merge_sources(hits_by_source: Dict[str, List[LeagueHit]]) -> List[League]:
    """Fold every source's view of a league into one record.

    FootyStats wins on name and country because it is the only source that
    publishes a stable, complete country/league list; the others contribute
    their link and their own spelling of the competition.
    """
    merged: List[League] = []
    index: Dict[str, League] = {}

    # 1. Canonical spine from FootyStats.
    spine = hits_by_source.get("footystats", [])
    for hit in spine:
        league = League(name=hit.name, country=hit.country, slug=hit.slug or slugify(hit.name))
        if hit.link:
            league.links["footystats_link"] = hit.link
        league.sources.add("footystats")
        merged.append(league)
        index[normalize(hit.name)] = league

    # 2. Attach every other source.
    for source, hits in hits_by_source.items():
        if source == "footystats":
            continue
        for hit in hits:
            target = _find_target(merged, hit, index)
            if target is None:
                # Keep it: a league only one site knows about is still usable.
                target = League(name=hit.name, country=hit.country, slug=hit.slug or slugify(hit.name))
                merged.append(target)
                index.setdefault(normalize(hit.name), target)
            if hit.link:
                target.links[f"{source}_link"] = hit.link
            if not target.country and hit.country:
                target.country = hit.country
            target.sources.add(source)
            if not target.slug and hit.slug:
                target.slug = hit.slug

    return merged


def _find_target(merged: List[League], hit: LeagueHit, index: Dict[str, League]) -> Optional[League]:
    """Best existing league for a hit, or None."""
    key = normalize(hit.name)
    if key in index:
        return index[key]

    scored: List[Tuple[float, League]] = []
    for league in merged:
        if not league.sources & {"footystats"}:
            # Only compare against the canonical spine, never against
            # already-matched strays from other sources.
            continue
        if hit.country and league.country and normalize(hit.country) != normalize(league.country):
            # Different countries: only an exact name match is convincing.
            if normalize(hit.name) != normalize(league.name):
                continue
        ratio = match_ratio(hit.name, league.name)
        if ratio >= 0.88:
            scored.append((ratio, league))
    if scored:
        return max(scored, key=lambda pair: pair[0])[1]

    hints = NAME_HINTS.get(normalize(hit.country), {})
    hint = hints.get(key)
    if hint and hint in index:
        return index[hint]
    return None


def harvest_teams(client: httpx.Client, leagues: List[League],
                  limit: Optional[int] = None) -> None:
    """Walk each league's standings table and record its teams + crests."""
    targets = [lg for lg in leagues if lg.links.get("footystats_link")]
    if limit:
        targets = targets[:limit]
    print(f"\n[teams] {len(targets)} ligin heyeti oxunur...")
    for i, league in enumerate(targets, 1):
        names, crests = discover_footystats_teams(client, league.links["footystats_link"])
        if not names:
            print(f"  [{i}/{len(targets)}] {league.name}: heyet tapilmadi")
            continue
        for name in names:
            if name not in league.teams:
                league.teams.append(name)
            if name in crests:
                league.crests[name] = crests[name]
            key = team_key(name)
            if key and key != team_key(league.name):
                league.aliases.add(key)
        print(f"  [{i}/{len(targets)}] {league.name}: {len(names)} komanda")


def build_team_aliases(leagues: List[League]) -> None:
    """Turn per-league team lists into alias sets for the `teams` collection.

    A club is written by every source with a different suffix and diacritics.
    The footystats spelling becomes `name` (fixtures and logos are keyed off it)
    and the other spellings become `aliases`, which is exactly what
    resolve_team_name() in update_prediction_links.py consumes.
    """
    for league in leagues:
        for name in league.teams:
            key = team_key(name)
            if key:
                league.aliases.add(key)
    print(f"[aliases] {len(leagues)} liga alias toplandirildi")


# --------------------------------------------------------------------------
# Writers
# --------------------------------------------------------------------------

def to_snapshot(leagues: List[League]) -> dict:
    return {
        "generated_by": "backend/scripts/crawl_leagues.py",
        "db": DB_NAME,
        "leagues": [
            {
                "name": lg.name,
                "slug": lg.slug or slugify(lg.name),
                "country": lg.country,
                "links": {k: v for k, v in sorted(lg.links.items()) if v},
                "teams": [
                    {"name": t, "logo": lg.crests.get(t, "")} for t in lg.teams
                ],
                "aliases": sorted(lg.aliases),
                "sources": sorted(lg.sources),
            }
            for lg in leagues
        ],
    }


def write_snapshot(leagues: List[League], path: str = SNAPSHOT_PATH) -> str:
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    payload = to_snapshot(leagues)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=2)
    return path


def apply_to_mongo(leagues: List[League], replace_teams: bool = False) -> dict:
    """Upsert leagues and teams. Never destroys data unless asked to."""
    from pymongo import MongoClient

    client = MongoClient(MONGO_URL)
    db = client[DB_NAME]
    stats = {"leagues_new": 0, "leagues_updated": 0, "teams_new": 0, "teams_aliases": 0}

    try:
        for order, league in enumerate(leagues):
            doc = league.document(sort_order=order)
            slug = doc["slug"]
            existing = db.leagues_config.find_one({"slug": slug}) or \
                db.leagues_config.find_one({"name": league.name})
            if existing:
                # Only overwrite a link when the crawler actually found one,
                # so a manual correction in the admin UI is not lost.
                changes = {k: v for k, v in doc.items() if k not in ("slug", "name") and v}
                if changes:
                    db.leagues_config.update_one({"_id": existing["_id"]}, {"$set": changes})
                stats["leagues_updated"] += 1
                league_id = str(existing["_id"])
            else:
                result = db.leagues_config.insert_one(doc)
                stats["leagues_new"] += 1
                league_id = str(result.inserted_id)

            for team_name in league.teams:
                logo = league.crests.get(team_name, "")
                found = db.teams.find_one({"name": team_name, "league_id": league_id})
                if not found:
                    db.teams.insert_one({
                        "name": team_name,
                        "league_id": league_id,
                        "logo": logo,
                        "aliases": [],
                    })
                    stats["teams_new"] += 1
                elif logo and not found.get("logo"):
                    db.teams.update_one({"_id": found["_id"]}, {"$set": {"logo": logo}})

            if league.aliases:
                for team in db.teams.find({"league_id": league_id}):
                    known = set(team.get("aliases") or [])
                    for candidate in league.aliases:
                        if candidate != team_key(team.get("name", "")) and candidate not in known:
                            known.add(candidate)
                    new = sorted(known)
                    if new != sorted(team.get("aliases") or []):
                        db.teams.update_one({"_id": team["_id"]}, {"$set": {"aliases": new}})
                        stats["teams_aliases"] += 1

            if replace_teams:
                db.teams.delete_many({"league_id": league_id, "name": {"$nin": league.teams}})

        db.leagues_config.create_index("slug")
        db.leagues_config.create_index("name")
        db.teams.create_index([("name", 1), ("league_id", 1)])
    finally:
        client.close()
    return stats


def load_snapshot(path: str = SNAPSHOT_PATH) -> List[League]:
    """Rebuild leagues from a committed snapshot, no network needed."""
    with open(path, encoding="utf-8") as fh:
        payload = json.load(fh)
    leagues: List[League] = []
    for entry in payload.get("leagues", []):
        league = League(
            name=entry["name"],
            country=entry.get("country", ""),
            slug=entry.get("slug", ""),
            links=dict(entry.get("links", {})),
            aliases=set(entry.get("aliases", [])),
            sources=set(entry.get("sources", [])),
        )
        for team in entry.get("teams", []):
            league.teams.append(team["name"])
            if team.get("logo"):
                league.crests[team["name"]] = team["logo"]
        leagues.append(league)
    return leagues


# --------------------------------------------------------------------------
# Report
# --------------------------------------------------------------------------

LINK_FIELDS = ("footystats_link", "wincomparator_link", "betimate_link",
               "sportsgambler_link", "oddslot_link", "misli_link")


def report(leagues: List[League], verbose: bool = False) -> None:
    total = len(leagues)
    print("\n" + "=" * 68)
    print(f"CRAWL XULOSESI: {total} liga")
    print("=" * 68)

    print("\nMənbə üzrə örtmə:")
    for field_name in LINK_FIELDS:
        count = sum(1 for lg in leagues if lg.links.get(field_name))
        bar = "#" * int(28 * count / total) if total else ""
        print(f"  {field_name:22} {count:>4}/{total}  {bar}")

    print("\nHeç bir linki olmayan liqalar:")
    bare = [lg for lg in leagues if not any(lg.links.get(f) for f in LINK_FIELDS)]
    if not bare:
        print("  yoxdur")
    for lg in bare[:20]:
        print(f"  - {lg.country} / {lg.name}")
    if len(bare) > 20:
        print(f"  ... və daha {len(bare) - 20}")

    print(f"\nKomanda sayı: {sum(len(lg.teams) for lg in leagues)}")
    print(f"Crest tapılan: {sum(len(lg.crests) for lg in leagues)}")
    print(f"Alias tapılan: {sum(len(lg.aliases) for lg in leagues)}")

    if verbose:
        print("\nƏn çox linki olan liqalar:")
        ranked = sorted(leagues, key=lambda lg: -len(lg.links))
        for lg in ranked[:25]:
            have = [f.replace("_link", "") for f in LINK_FIELDS if lg.links.get(f)]
            print(f"  {lg.name:34} {lg.country:16} {len(have)}: {','.join(have)}")
    print("=" * 68)


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------

def parse_args(argv: Optional[Sequence[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Discover leagues and team aliases from the pipeline's sources.",
    )
    parser.add_argument("--sources", default=",".join(SOURCES),
                        help=f"comma separated subset of: {','.join(SOURCES)}")
    parser.add_argument("--country", action="append", default=[],
                        help="restrict to a country slug (repeatable), e.g. --country england")
    parser.add_argument("--limit", type=int, default=None,
                        help="only harvest team lists for the first N leagues")
    parser.add_argument("--min-sources", type=int, default=1,
                        help="drop leagues fewer than this many sources know about")
    parser.add_argument("--no-teams", action="store_true",
                        help="skip the per-league standings crawl (much faster)")
    parser.add_argument("--no-browser", action="store_true",
                        help="skip Cloudflare-protected sources")
    parser.add_argument("--apply", action="store_true", help="write to MongoDB")
    parser.add_argument("--seed", metavar="PATH", default=None,
                        help="skip discovery, load a snapshot and apply it")
    parser.add_argument("--write-snapshot", action="store_true", default=True)
    parser.add_argument("--no-snapshot", dest="write_snapshot", action="store_false")
    parser.add_argument("--out", default=SNAPSHOT_PATH, help="snapshot path")
    parser.add_argument("--replace-teams", action="store_true",
                        help="delete teams no longer in a league (destructive)")
    parser.add_argument("-v", "--verbose", action="store_true")
    return parser.parse_args(argv)


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = parse_args(argv)
    sources = [s.strip() for s in args.sources.split(",") if s.strip()]
    unknown = [s for s in sources if s not in SOURCES]
    if unknown:
        print(f"Bilinen olmayan menbe: {', '.join(unknown)}")
        print(f"Olunan: {', '.join(SOURCES)}")
        return 2
    if args.no_browser:
        sources = [s for s in sources if s not in BROWSER_SOURCES]

    # --- snapshot-only mode: no network at all ---
    if args.seed:
        print(f"[seed] {args.seed} oxunur...")
        leagues = load_snapshot(args.seed)
        print(f"[seed] {len(leagues)} liga yuklendi")
        if args.apply:
            stats = apply_to_mongo(leagues, args.replace_teams)
            print(f"[seed] MongoDB: {stats}")
        report(leagues, args.verbose)
        return 0

    hits_by_source: Dict[str, List[LeagueHit]] = {}
    client = http_client()
    needs_browser = [s for s in sources if s in BROWSER_SOURCES]

    try:
        if "footystats" in sources:
            hits_by_source["footystats"] = discover_footystats_leagues(client, args.country)
        if "sportsgambler" in sources:
            hits_by_source["sportsgambler"] = discover_sportsgambler_leagues(client)
        if "oddslot" in sources:
            hits_by_source["oddslot"] = discover_oddslot_leagues(client, args.country)

        if needs_browser:
            with browser(headful=True) as driver:
                if "wincomparator" in sources:
                    hits_by_source["wincomparator"] = discover_wincomparator_leagues(driver)
                if "betimate" in sources:
                    hits_by_source["betimate"] = discover_betimate_leagues(driver)
                if "misli" in sources:
                    hits_by_source["misli"] = discover_misli_leagues(driver)

        leagues = merge_sources(hits_by_source)

        if "footystats" in sources and not args.no_teams:
            if args.country:
                wanted = {normalize(c) for c in args.country}
                leagues = [lg for lg in leagues if normalize(lg.country) in wanted]
            harvest_teams(client, leagues, args.limit)
    finally:
        client.close()

    build_team_aliases(leagues)

    if args.min_sources > 1:
        before = len(leagues)
        leagues = [lg for lg in leagues if len(lg.sources) >= args.min_sources]
        print(f"[filter] --min-sources {args.min_sources}: {before} -> {len(leagues)} liga")

    if args.write_snapshot:
        path = write_snapshot(leagues, args.out)
        print(f"\n[snapshot] yazildi: {path}")

    if args.apply:
        stats = apply_to_mongo(leagues, args.replace_teams)
        print(f"\n[mongo] {stats}")
    else:
        print("\n[dry-run] MongoDB-ya yazilmadi. --apply ile tetikleyin.")

    report(leagues, args.verbose)
    return 0


if __name__ == "__main__":
    sys.exit(main())
