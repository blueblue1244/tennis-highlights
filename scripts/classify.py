"""Turn a raw YouTube title into a categorised highlight (or reject it).

Everything here is rule based: keyword filters, a tournament dictionary, a player
dictionary (manual list + current rankings + names learned from "A vs B" titles).
"""
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

from textutil import (fold, has_hangul, name_key, nfc, slug, strip_ko_particle,
                      strip_symbols, tokenize)

# ---------------------------------------------------------------- constants

TIER_DEFAULT_DRAW = {"GS": 128, "1000": 128, "500": 32, "250": 32}

# words that mean "this match decides who reaches round X" (so the match itself is the round before)
ADVANCE = (r"\b(?:into|reach(?:es|ing)?|book(?:s|ing)?|seal(?:s|ing)?|advanc(?:es?|ing) to|moves? (?:in)?to"
           r"|march(?:es)? (?:in)?to|storms? (?:in)?to|cruises? (?:in)?to|through to)\s+(?:the\s+)?(?:\w+\s+)?")

ROUND_PATTERNS = [
    ("Q", r"qualifying|\bqualies\b|\bq[123]\b|예선|fase previa"),
    # "battle for a semi-final spot" is a quarter-final, etc.
    ("R16", r"quarter[\s-]?finals?\s+(?:spot|place|berth)|(?:spot|place|berth) in the quarter"),
    ("QF", r"semi[\s-]?finals?\s+(?:spot|place|berth)|(?:spot|place|berth) in the semi"),
    ("SF", r"\bfinal\s+(?:spot|place|berth)|(?:spot|place|berth) in the final\b"),
    # "Fritz flies into the quarters", "Swiatek reaches the final"
    ("R16", ADVANCE + r"(?:quarter[\s-]?finals?|quarters|qf)\b"),
    ("QF", ADVANCE + r"(?:semi[\s-]?finals?|semis|sf)\b"),
    ("SF", ADVANCE + r"(?:final|title match)\b(?!\s+(?:four|eight|set))"),
    ("R16", ADVANCE + r"last (?:8|eight)\b"),
    ("QF", ADVANCE + r"last (?:4|four)\b"),
    ("QF", r"\blast (?:8|eight)\b"),
    ("SF", r"\blast (?:4|four)\b"),
    ("BR", r"bronze[\s-]?medal|동메달"),
    ("QF", r"quarter[\s-]?finals?|\bqf\b|8강|준준결승"),
    ("SF", r"semi[\s-]?finals?|\bsemis\b|\bsf\b|4강|준결승"),
    ("F", r"\bfinal\b|for the title|title match|championship match|gold[\s-]?medal|결승"),
    ("RR", r"round[\s-]?robin|group stage|조별|라운드\s?로빈"),
    ("R16", r"round of 16|\br16\b|last 16|16강"),
    ("R32", r"round of 32|\br32\b|32강"),
    ("R64", r"round of 64|\br64\b|64강"),
    ("R128", r"round of 128|\br128\b|128강"),
    ("4R", r"\b(?:fourth|4th)\s+round\b|\b(?:round|ronda)\s*4\b|\br4\b|\b4r\b|4회전|4라운드"),
    ("3R", r"\b(?:third|3rd)\s+round\b|\b(?:round|ronda)\s*3\b|\br3\b|\b3r\b|3회전|3라운드"),
    ("2R", r"\b(?:second|2nd)\s+round\b|\b(?:round|ronda)\s*2\b|\br2\b|\b2r\b|2회전|2라운드"),
    ("1R", r"\b(?:first|1st)\s+round\b|\b(?:round|ronda)\s*1\b|\br1\b|\b1r\b|1회전|1라운드"),
]
ROUND_RES = [(code, re.compile(p, re.I)) for code, p in ROUND_PATTERNS]
# "for a place in round 3" -> this is round 2
PLACE_IN_ROUND = re.compile(r"(?:place|spot|berth) in (?:the )?(?:round\s*([2-5])|([2-5])(?:nd|rd|th) round)", re.I)
# a round word glued to a *different* tournament ("... Since US Open Final vs ...") is not this video's round
TRAILING_ROUND = re.compile(r"^[\s\-'’s]*(?:(?:19|20)\d\d\s*)?(?:final|semi[\s-]?finals?|quarter[\s-]?finals?|결승|준결승)")

MEN_RE = re.compile(r"\bmen'?s\b|\bgentlemen'?s\b|남자|남자부|\batp\b", re.I)
WOMEN_RE = re.compile(r"\bwomen'?s\b|\bladies'?\b|여자|여자부|\bwta\b", re.I)
MIXED_RE = re.compile(r"\bmixed\b|혼합", re.I)
DOUBLES_RE = re.compile(r"\bdoubles\b|복식", re.I)
YEAR_RE = re.compile(r"(?<!\d)(19[5-9]\d|20[0-4]\d)(?!\d)")
# videos shorter than this (seconds) are left out; a video whose length is not known yet stays until it is
MIN_SECONDS = 120
# matches (and reels) from before this year are left out; the year is the one in the title, else the upload year
MIN_YEAR = 2012
# several matches in one video: "Round of 16 featuring X, Y and more"; "A Faces B; C & D Clash" counts
# only when 3+ players are named ("Shelton vs Mannarino; One Of The Best Matches" is one match)
MULTI_RE = re.compile(r"\bfeaturing\b|\bfeatures?\b|(?:\band|&)\s*(?:many\s+|lots\s+)?more\b", re.I)
IN_ACTION = re.compile(r"\bin action\b|\balso (?:play|feature)", re.I)
# a city that is also a surname (Osaka, Merida) is a place right after these words
PLACE_PREV = {"in", "at", "from", "to", "of", "for", "the", "wta", "atp", "itf", "open", "|", "-", "–", "—"}
# stadiums named after people must not be read as players
VENUE_RE = re.compile(
    r"\b(?:rod laver arena|arthur ashe(?: stadium)?|louis armstrong(?: stadium)?|(?:court )?philippe[\s-]chatrier"
    r"|suzanne[\s-]lenglen|simonne[\s-]mathieu|margaret court arena|ken rosewall arena|john cain arena"
    r"|pat rafter arena|billie jean king(?= national| tennis center))\b|로드 ?레이버 ?아레나", re.I)

SEP_RE = re.compile(r"\s*[|｜〡ㅣ∣]\s*|\s+[-–—]\s+|\s*:\s+|\s+I\s+(?=[A-Z가-힣])|\s*[\[\]()（）【】]\s*")
VS_SPLIT = re.compile(r"\s+(?:vs|VS|Vs|v)\.?\s+")

PARTICLES = {"de", "van", "der", "den", "von", "da", "di", "del", "dos", "du", "la", "le", "ten", "st"}

STOP = {
    "highlights", "highlight", "hl", "extended", "condensed", "full", "match", "matches", "replay", "classic",
    "final", "finals", "semifinal", "semi-final", "semifinals", "semis", "quarterfinal", "quarter-final",
    "quarterfinals", "round", "for", "the", "in", "at", "on", "of", "to", "with", "and", "set", "sets",
    "title", "wins", "beats", "def", "defeats", "vs", "v", "day", "night", "session", "doubles", "singles",
    "mixed", "men's", "women's", "mens", "womens", "gentlemen's", "ladies'", "ladies", "wta", "atp", "itf",
    "i", "resumen", "con", "ia",
    "하이라이트", "결승", "준결승", "준준결승", "단식", "복식", "혼합복식", "경기", "남자", "여자", "남자단식",
    "여자단식", "남자복식", "여자복식", "혼합", "주요장면", "풀매치", "h/l", "본선", "예선", "클립", "모음",
    "현장", "연습", "결승전", "준결승전",
}

LEARN_STOP = {
    "the", "a", "an", "and", "of", "in", "at", "on", "for", "to", "with", "from", "by", "is", "it", "this",
    "that", "his", "her", "their", "what", "when", "how", "why", "who", "epic", "classic", "incredible",
    "amazing", "stunning", "dramatic", "iconic", "legendary", "legend", "legends", "marathon", "blockbuster",
    "thriller", "battle", "comeback", "title", "defense", "defence", "final", "finals", "semi", "semifinal",
    "quarterfinal", "round", "match", "highlights", "highlight", "extended", "condensed", "full", "replay",
    "day", "night", "session", "best", "top", "shots", "points", "great", "greatest", "new", "young", "next",
    "gen", "rising", "star", "stars", "champion", "champions", "championship", "championships", "open",
    "masters", "cup", "tour", "team", "world", "europe", "men", "women", "ladies", "gentlemen", "singles",
    "doubles", "mixed", "all", "clash", "showdown", "rivalry", "rematch", "duel", "upset", "shock", "story",
    "rise", "return", "returns", "debut", "first", "last", "second", "third", "fourth", "career", "season",
    "year", "history", "historic", "record", "win", "wins", "beats", "live", "watch", "official", "grand",
    "slam", "court", "centre", "center", "stadium", "arena", "pod", "ashe", "chatrier", "lenglen", "hot",
    "wild", "crazy", "insane", "unreal", "massive", "huge", "big", "brilliant", "wonderful", "magical",
    "superb", "sensational", "electric", "thrilling", "unbelievable", "outrageous", "ridiculous", "absolute",
    "pure", "five-set", "four-set", "straight", "sets", "set", "tiebreak", "tie-break", "saves", "survives",
    "stuns", "edges", "outlasts", "holds", "rallies", "battles", "fights", "overcomes", "downs", "tops",
    "italy", "spain", "france", "germany", "usa", "canada", "australia", "argentina", "britain", "czechia",
    "czech", "netherlands", "belgium", "croatia", "serbia", "switzerland", "japan", "china", "korea", "poland",
    "kazakhstan", "chile", "brazil", "denmark", "norway", "sweden", "finland", "austria", "hungary",
    "portugal", "greece", "russia", "ukraine", "colombia", "mexico", "india", "republic", "south", "north",
    "united", "states", "kingdom", "zealand", "africa", "american", "british", "spanish", "italian", "french",
    "german", "australian", "russian", "serbian", "canadian", "chinese", "japanese",
    # headline words seen in real titles (Title Case makes them look like names)
    "campaign", "dominance", "dominant", "dominates", "winners", "winner", "winning", "won", "rally", "preview",
    "headlines", "masterclass", "retires", "retirement", "injury", "performance", "mode", "moment", "moments",
    "show", "rollercoaster", "point", "demon", "bad", "hope", "duo", "home", "miracle", "clinical",
    "shotmaking", "tweener", "forehand", "forehands", "backhand", "backhands", "qualifier", "qualifiers",
    "since", "out", "god", "dutchman", "brilliance", "entertaining", "entertainment", "drama", "fun",
    "crushes", "crushed", "powers", "cruises", "storms", "sweeps", "faces", "takes", "locks", "horns", "meets",
    "met", "plays", "played", "beat", "defeated", "defeats", "upsets", "shocks", "fight", "fightback", "run",
    "streak", "trophy", "glory", "dream", "magic", "genius", "vintage", "prime", "peak", "level", "form",
    "flawless", "perfect", "ruthless", "statement", "stunner", "delight", "display", "power", "speed", "serve",
    "serving", "serves", "volley", "volleys", "lob", "lobs", "slice", "smash", "drop", "shot", "net", "sharp",
    "cool", "calm", "escapes", "outplayed", "outclasses", "rolls", "eases", "advances", "reaches", "books",
    "seals", "claims", "captures", "lifts", "defends", "completes", "makes", "maiden", "biggest", "teen",
    "teenage", "phenom", "youngster", "veteran", "wonderkid", "kid", "prodigy", "local", "hero", "crowd",
    "fans", "side", "view", "angle", "angles", "court-level", "slow-motion", "motion", "cam", "camera",
    "reaction", "react", "reacts", "career-best", "thrills", "thriller", "classic", "special", "emotional",
    "chaos", "madness", "frenzy", "fireworks", "heat", "rain", "night", "nights", "wars", "war", "tennis",
    "atp", "wta", "itf", "olympic", "olympics", "laver", "united", "next", "gen", "nextgen",
    "wildcard", "lucky", "loser", "seed", "seeds", "no", "number", "world", "home", "crowd", "favourite",
    "favorite", "defending", "reigning", "former", "future", "rookie", "pro", "junior", "juniors",
}

# headline words that look like surnames ("Opelka Entertaining"); short names such as Ding, Daly, Fred stay allowed
LEARN_BAD_SUFFIX = re.compile(r"^.{3,}(?:ing|ed|ly)$|^.{2,}(?:ous|ful|ive|ness|ment|tion|ance|ence|ship)$")

SCAN_BLOCK = {"maria", "joint", "jones", "grand", "royal", "world", "laver", "open", "final", "young",
              "golden", "grace", "price", "street", "house", "hunter", "storm", "king", "wild", "keys",
              "paul", "quinn", "harrison", "murray", "williams", "lee", "kim", "park", "sun", "martin",
              "thomas", "james", "daniel", "nava", "ruse", "hon", "bolt", "wolf", "rose", "page", "ward", "hill",
              "wood", "west", "bond", "love", "gold", "ball", "fame", "bell", "back", "white", "black", "brown",
              "green", "long", "little", "may", "early", "cash"}


def words_re(items):
    parts = []
    for w in items:
        if has_hangul(w):
            parts.append(f"(?:{w})")
        else:
            parts.append(r"(?<![A-Za-z0-9])(?:" + w + r")(?![A-Za-z0-9])")
    return re.compile("|".join(parts), re.I)


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def osa_distance(a, b, limit=2):
    """Optimal string alignment distance (Damerau-Levenshtein without repeated edits), capped at limit."""
    if abs(len(a) - len(b)) > limit:
        return limit + 1
    prev2, prev = None, list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        cur = [i] + [0] * len(b)
        for j in range(1, len(b) + 1):
            cost = 0 if a[i - 1] == b[j - 1] else 1
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
            if i > 1 and j > 1 and a[i - 1] == b[j - 2] and a[i - 2] == b[j - 1]:
                cur[j] = min(cur[j], prev2[j - 2] + 1)
        prev2, prev = prev, cur
    return prev[-1]


# ---------------------------------------------------------------- tournaments

def alias_pattern(alias):
    a = fold(alias)
    toks = [t for t in re.split(r"[\s\-]+", a) if t]
    esc = [re.escape(t).replace("'", "['’]?").replace("’", "['’]?") for t in toks]
    if has_hangul(a):
        return r"\s*".join(esc)
    return r"(?<![a-z])" + r"[\s\-]*".join(esc) + r"(?![a-z])"


class Tournaments:
    def __init__(self, items):
        self.items = items
        self.by_id = {t["id"]: t for t in items}
        aliases = sorted(((a, t["id"]) for t in items for a in t["aliases"]), key=lambda x: -len(x[0]))
        self.alias_tid = [tid for _, tid in aliases]
        self.re = re.compile("|".join(f"(?P<g{i}>{alias_pattern(a)})" for i, (a, _) in enumerate(aliases)))
        self.special = {t["id"] for t in items if any(t.get(x) in ("FINALS", "TEAM") for x in ("atp", "wta"))}
        self.words = {w for t in items for a in t["aliases"] if not has_hangul(a)
                      for w in re.split(r"[\s\-'’.]+", fold(a)) if len(w) >= 3}

    def detect(self, folded):
        """All tournament mentions; the chosen one is next to a year, then a Finals/team event, then the last one."""
        found = []
        for m in self.re.finditer(folded):
            s, e = m.span()
            tid = self.alias_tid[int(m.lastgroup[1:])]
            year = bool(re.search(r"(?:19|20)\d\d[\s,'’\-]*$", folded[max(0, s - 8):s])
                        or re.match(r"[\s,'’\-]*(?:19|20)\d\d(?!\d)", folded[e:e + 8]))
            found.append((year, tid in self.special, s, e, tid))
        if not found:
            return None, []
        return max(found, key=lambda x: (x[0], x[1], x[2])), found

    def tours(self, tid):
        t = self.by_id.get(tid) or {}
        return [x for x in ("atp", "wta") if t.get(x)]

    def draw(self, tid, tour):
        t = self.by_id.get(tid)
        if not t:
            return None
        d = t.get("draw")
        if isinstance(d, dict):
            d = d.get(tour) or max(d.values())
        if d:
            return d
        tiers = [t.get(tour)] if tour in ("atp", "wta") else [t.get("atp"), t.get("wta")]
        for tier in tiers:
            if tier in TIER_DEFAULT_DRAW:
                return TIER_DEFAULT_DRAW[tier]
        return None


def ordinal_round(k, draw):
    if not draw:
        return f"{k}R"
    n = draw // (2 ** (k - 1))
    return {8: "QF", 4: "SF", 2: "F"}.get(n, f"R{n}" if n >= 16 else None)


# ---------------------------------------------------------------- players

def split_name(name):
    toks = name.split()
    if len(toks) == 1:
        return "", toks[0]
    i = len(toks) - 1
    while i - 1 >= 1 and toks[i - 1].lower() in PARTICLES:
        i -= 1
    return " ".join(toks[:i]), " ".join(toks[i:])


def ko_key(s):
    return re.sub(r"[\s\-‐·•]+", "", s or "")


def first_compatible(a, b):
    """'Rafa'~'Rafael', 'Cam'~'Cameron', 'Tomas'~'Tomas Martin'; 'Kristyna' is not 'Karolina'."""
    a = (name_key(a or "").split() or [""])[0]
    b = (name_key(b or "").split() or [""])[0]
    if not a or not b:
        return False
    return a == b or a.startswith(b) or b.startswith(a) or (len(a) >= 3 and len(b) >= 3 and a[:3] == b[:3])


def first_like(a, b):
    """first_compatible on any word of either first name, or a one-letter typo: 'Capser'~'Casper',
    'Dani'~'Adolfo Daniel', 'Peru Ignacio'~'Ignacio'."""
    for x in name_key(a or "").split():
        for y in name_key(b or "").split():
            if first_compatible(x, y) or (len(x) >= 4 and len(y) >= 4 and osa_distance(x, y, 1) <= 1):
                return True
    return False


NAME_TOKEN = re.compile(r"^[A-ZÀ-Þ][A-Za-zÀ-ɏ'’\-]*[a-zß-ɏ]$")


def proper(tok):
    """Looks like a capitalised name word, not a headline word."""
    return bool(NAME_TOKEN.match(tok)) and fold(tok) not in LEARN_STOP


class Registry:
    def __init__(self):
        self.p = {}
        self.full = {}
        self.sur = defaultdict(set)
        self.ko_full = {}
        self.ko_sur = defaultdict(set)
        self.ignore = set()
        self.block = set()       # words that may never become a learned player's surname key
        self.scan_block = set()  # single words never read as a surname on their own (city names etc.)
        self.firsts = set()      # known first names (folded first token)

    # -- building
    def add(self, name, tour=None, first=None, last=None, ko=(), alt=(), short=None, rank=None, src="manual"):
        name = name.strip()
        if not name or name_key(name) in self.ignore:
            return None
        if first is None or last is None:
            first, last = split_name(name)
        keys = []
        for n in [name, *alt]:
            k = name_key(n)
            if not k:
                continue
            keys.append(k)
            parts = k.split()
            if len(parts) == 2:
                keys.append(parts[1] + " " + parts[0])
        pid = next((self.full[k] for k in keys if k in self.full), None)
        if pid is None:
            base = slug(name) or "player"
            pid, i = base, 2
            while pid in self.p:
                pid, i = f"{base}-{i}", i + 1
            self.p[pid] = {"name": name, "first": first, "last": last, "tour": tour, "ko": [],
                           "short": short, "rank": None, "src": src}
        e = self.p[pid]
        if not e["tour"] and tour:
            e["tour"] = tour
        if short and not e["short"]:
            e["short"] = short
        if rank is not None:
            e["rank"] = rank
        if src != "learned" and e["src"] == "learned":
            e["src"] = src
        for k in keys:
            self.full.setdefault(k, pid)
        for n in [name, *alt]:
            parts = name_key(n).split()
            if len(parts) >= 3:
                # "Bouzas Maneiro", "Carballes Baena", "Jessica Bouzas" for Jessica Bouzas Maneiro
                self.full.setdefault(" ".join(parts[-2:]), pid)
                if len(parts) == 3 and parts[1] not in PARTICLES:
                    self.full.setdefault(" ".join(parts[:2]), pid)
        if name_key(first or ""):
            self.firsts.add(name_key(first).split()[0])
        for s in {e["last"], short if short and "." not in short else ""}:
            sk = name_key(s or "")
            if not sk:
                continue
            for key in {sk, sk.split()[-1]}:
                if src == "learned" and (self.sur.get(key) or len(key) < 3
                                         or any(w in self.block for w in key.split())):
                    continue
                self.sur[key].add(pid)
        for j, a in enumerate(ko or ()):
            a = a.strip()
            if not a:
                continue
            k = ko_key(a)
            if " " in a:
                self.ko_full.setdefault(k, pid)
                self.ko_sur[ko_key(a.split()[-1])].add(pid)
            else:
                if j == 0:
                    self.ko_full.setdefault(k, pid)
                self.ko_sur[k].add(pid)
            if a not in e["ko"]:
                e["ko"].append(a)
        return pid

    def alias(self, name, pid):
        k = name_key(name)
        parts = k.split()
        for key in [k] + ([parts[1] + " " + parts[0]] if len(parts) == 2 else []):
            self.full.setdefault(key, pid)

    def finalize(self):
        """Compound surnames ("Davidovich Fokina", "Auger-Aliassime") are also found by their first part."""
        for pid, e in self.p.items():
            toks = name_key(e["last"] or "").split()
            if len(toks) >= 2 and toks[0] not in PARTICLES and len(toks[0]) >= 4 and toks[0] not in self.firsts:
                self.sur[toks[0]].add(pid)

    @classmethod
    def build(cls, manual, rankings):
        reg = cls()
        reg.ignore = {name_key(x) for x in manual.get("ignore", [])}
        for m in manual.get("players", []):
            reg.add(m["name"], tour=m.get("tour"), ko=m.get("ko", ()), alt=m.get("alt", ()), short=m.get("short"))
        for tour in ("atp", "wta"):
            for r in (rankings or {}).get(tour, {}).get("list", []):
                full = f'{r["first"]} {r["last"]}'.strip()
                reg.add(full, tour=tour, first=r["first"], last=r["last"], rank=r["rank"], src="ranking")
        reg.finalize()
        return reg

    # -- lookup
    def _pick(self, ids, initial, hint, first=None):
        if not ids:
            return None
        c = list(ids)
        if initial:
            c = [i for i in c if fold(self.p[i]["first"] or self.p[i]["name"]).startswith(initial)]
        if first:
            c = [i for i in c if first_like(first, self.p[i]["first"])]
        if len(c) > 1 and hint in ("atp", "wta"):
            c = [i for i in c if self.p[i]["tour"] == hint] or c
        if len(c) > 1:
            known = [i for i in c if self.p[i]["src"] != "learned"]
            if len(known) == 1:
                c = known
        return c[0] if len(c) == 1 else None

    def resolve(self, toks, hint=None, allow_surname=True):
        raw = " ".join(toks).strip(" ,!?;:'\"")
        if not raw:
            return None
        if has_hangul(raw):
            k = ko_key(raw)
            initial = None
            m = re.match(r"^([A-Za-z])\.?(?=[가-힣])(.*)$", k)
            if m:
                initial, k = m.group(1).lower(), m.group(2)
            k = k.strip(".")
            if k in self.ko_full and (not initial or self._pick([self.ko_full[k]], initial, None)):
                return self.ko_full[k]
            if not allow_surname:
                return None
            pid = self._pick(self.ko_sur.get(k), initial, hint)
            parts = raw.split()
            if not pid and len(parts) >= 2 and not initial:
                last = ko_key(parts[-1]).strip(".")
                if len(last) >= 2:
                    pid = self._pick(self.ko_sur.get(last), None, hint)
            return pid
        key = name_key(raw)
        if key in self.full:
            return self.full[key]
        m = re.match(r"^((?:[A-Za-z]\.\s?-?){1,3})\s*([A-Za-z].*)$", raw)
        if m:
            return self._pick(self.sur.get(name_key(m.group(2))), m.group(1)[0].lower(), hint)
        if len(toks) == 2 and proper(toks[0]) and name_key(toks[0]) not in self.sur:
            # "Rafa Jodar", "Cam Norrie": a known surname with a compatible first name
            return self._pick(self.sur.get(name_key(toks[1])), None, hint, first=toks[0])
        if allow_surname and len(toks) == 1:
            return self._pick(self.sur.get(key), None, hint)
        return None

    def scan(self, text, hint=None):
        """Find player names anywhere in a title: full names, or distinctive surnames.

        Returns hits as (pid, first_token, n_tokens, text) in title order; '/' and '&' are their own tokens.
        """
        toks = tokenize(re.sub(r"\s*([/&])\s*", r" \1 ", text))
        hits, i = [], 0
        while i < len(toks):
            hit = None
            for n in (4, 3, 2):
                if i + n <= len(toks) and not any(t in "/&" for t in toks[i:i + n]):
                    pid = self.resolve(toks[i:i + n], hint, allow_surname=False)
                    if pid:
                        hit = (pid, i, n, " ".join(toks[i:i + n]))
                        break
            if not hit:
                t = toks[i]
                if has_hangul(t):
                    for k in dict.fromkeys((t, strip_ko_particle(t))):
                        k = ko_key(k)
                        if k in self.ko_full:
                            hit = (self.ko_full[k], i, 1, t)
                            break
                        ids = self.ko_sur.get(k)
                        if ids and len(ids) == 1 and len(k) >= 3:
                            hit = (next(iter(ids)), i, 1, t)
                            break
                elif (re.match(r"^[A-Z][A-Za-zÀ-ɏ'\-]{2,}[a-zß-ɏ]$", t) and fold(t) not in self.scan_block
                      and fold(t) not in self.block):
                    ids = self.sur.get(name_key(t))
                    if ids and len(ids) == 1:
                        hit = (next(iter(ids)), i, 1, t)
            if hit:
                hits.append(hit)
                i += hit[2]
            else:
                i += 1
        return hits, toks


# ---------------------------------------------------------------- helpers

def is_stop(tok):
    if tok.startswith("#") or re.search(r"\d", tok) or not re.search(r"[A-Za-z가-힣]", tok):
        return True
    return fold(tok).strip(".,!?") in STOP


def cut_at_stop(toks, which):
    if which == "L":
        for i in range(len(toks) - 1, -1, -1):
            if is_stop(toks[i]):
                return toks[i + 1:]
        return toks
    for i, t in enumerate(toks):
        if is_stop(t):
            return toks[:i]
    return toks


def _name_ok(name):
    core = [t for t in name if t.lower() not in PARTICLES]
    return (len(core) >= 2 and all(proper(t) for t in core)
            and not LEARN_BAD_SUFFIX.search(name_key(core[-1])))


def learn_candidate(toks, which):
    """Guess a 'First Last' (or 'First Middle Last') name next to the 'vs' (English only)."""
    if not toks or any(has_hangul(t) for t in toks):
        return None
    if len(toks) == 3 and sum(1 for t in toks if t.lower() not in PARTICLES) == 3 and _name_ok(toks):
        return " ".join(toks)
    if which == "L":
        i = len(toks) - 1
        sur = [toks[i]]
        i -= 1
        while i >= 1 and toks[i].lower() in PARTICLES:
            sur.insert(0, toks[i])
            i -= 1
        if i < 0:
            return None
        name = [toks[i]] + sur
    else:
        if len(toks) < 2:
            return None
        name = [toks[0]]
        j = 1
        while j < len(toks) - 1 and toks[j].lower() in PARTICLES:
            name.append(toks[j])
            j += 1
        name.append(toks[j])
    return " ".join(name) if _name_ok(name) else None


def raw_name(toks):
    """Text to show for a side we could not match to a known player (only if it looks like a name)."""
    if not toks or len(toks) > 4:
        return None
    for t in toks:
        if has_hangul(t):
            if is_stop(t) or len(ko_key(t)) < 1:
                return None
        elif not (proper(t) or re.fullmatch(r"(?:[A-Z]\.){1,3}[A-Z]?\.?", t)):
            return None
    s = " ".join(toks)
    return s if len(ko_key(s)) >= 2 else None


def segments(title):
    t = re.sub(r"\bH/L\b", "HL", title, flags=re.I)
    t = re.sub(r"(?<=[A-Za-z])-(?:Match|Highlights?|HL)\b", " Highlights", t, flags=re.I)
    t = re.sub(r"[가-힣]+\(([^()]+)\)", r" \1 ", t)          # 체코(린다 노스코바) -> 린다 노스코바
    t = re.sub(r"(?<=[가-힣])(vs\.?|VS\.?)", r" \1", t)
    t = re.sub(r"(?<![A-Za-z])(vs\.?|VS\.?)(?=[가-힣A-Z])", r"\1 ", t)
    t = re.sub(r"(?<=[가-힣])\s*[xX×]\s*(?=[A-Z]\.|[가-힣])", "/", t)
    return [s.strip() for s in SEP_RE.split(t) if s and s.strip()]


def blank(text, rx):
    return rx.sub(lambda m: " " * len(m.group(0)), text)


# ---------------------------------------------------------------- classifier

class Classifier:
    def __init__(self, config_dir, rankings):
        config_dir = Path(config_dir)
        f = load_json(config_dir / "filters.json")
        self.exclude_re = words_re(f["exclude_title"])
        self.gate_re = words_re(f["korean_tennis_gate"])
        self.nontennis_re = words_re(f["korean_non_tennis"])
        self.full_re = words_re(f["full_match"])
        self.highlight_re = words_re(f["highlight"])
        self.compile_re = words_re(f["compilation"])
        self.tournaments = Tournaments(load_json(config_dir / "tournaments.json")["tournaments"])
        self.registry = Registry.build(load_json(config_dir / "players.json"), rankings)
        name_words = {w for e in self.registry.p.values() for w in name_key(e["name"]).split()}
        self.tn_words = self.tournaments.words - name_words
        self.registry.block = (LEARN_STOP | STOP | self.tn_words) - name_words
        self.registry.scan_block = SCAN_BLOCK | self.tn_words
        self.learned = {}

    # -- vs parsing
    def _search(self, toks, which, hint):
        """Nearest-to-'vs' name anywhere in a side ("Ben Shelton Comeback Win vs ...")."""
        n = len(toks)
        spans = ([(e - size, e) for e in range(n, 0, -1) for size in (4, 3, 2, 1) if e - size >= 0]
                 if which == "L" else
                 [(s, s + size) for s in range(n) for size in (4, 3, 2, 1) if s + size <= n])
        for s, e in spans:
            w = toks[s:e]
            if any(t.startswith("#") or re.search(r"\d", t) or not re.search(r"[A-Za-z가-힣]", t) for t in w):
                continue
            if len(w) == 1:
                if is_stop(w[0]):
                    continue
                t = w[0]
                if has_hangul(t):
                    if len(ko_key(t)) < 3:
                        continue
                elif (not proper(t) or fold(t) in self.registry.scan_block or fold(t) in self.registry.block
                      or fold(t) in self.tournaments.words):
                    continue
            pid = self.registry.resolve(w, hint, allow_surname=len(w) == 1)
            if pid and len(w) == 1 and s > 0 and self._other_first(toks[s - 1], pid):
                continue
            if pid:
                return pid, " ".join(w)
        return None, None

    def _other_first(self, tok, pid):
        """tok is a known first name that does not fit this player (so the surname belongs to someone else)."""
        return (proper(tok) and name_key(tok) in self.registry.firsts
                and not first_like(tok, self.registry.p[pid]["first"]))

    def _someone_else(self, cand):
        """'Billy Harris': a full name whose surname we know, but only with other first names (Lloyd Harris)."""
        if not cand:
            return False
        first, last = split_name(cand)
        ids = self.registry.sur.get(name_key(last))
        if not ids or not first or name_key(first).split()[0] in self.registry.sur:
            return False
        return not any(first_like(first, self.registry.p[i]["first"]) for i in ids)

    def _side(self, text, which, hint, amp=False, comma=False):
        pieces = [p for p in re.split(r"\s*/\s*", text) if p.strip()]
        if len(pieces) == 1 and (amp or comma):
            pieces = [p for p in re.split(r"\s*[&,]\s*" if comma else r"\s*&\s*", text) if p.strip()] or pieces
        if len(pieces) > 2:
            pieces = pieces[-2:] if which == "L" else pieces[:2]
        ids, texts, cands, raws = [], [], [], []
        for p in pieces:
            all_toks = tokenize(p)
            toks = cut_at_stop(all_toks, which)
            pid, used = None, None
            n = len(toks)
            for size in range(min(4, n), 0, -1):
                w = toks[n - size:] if which == "L" else toks[:size]
                pid = self.registry.resolve(w, hint)
                if pid and size == 1 and which == "L" and n >= 2 and self._other_first(toks[-2], pid):
                    pid = None  # "Billy Harris" is not Lloyd Harris
                if pid:
                    used = " ".join(w)
                    break
            if not pid and len(pieces) == 1 and not self._someone_else(learn_candidate(toks, which)):
                pid, used = self._search(all_toks, which, hint)
            if pid:
                if pid not in ids:
                    ids.append(pid)
                    texts.append(used)
            else:
                c = learn_candidate(toks, which)
                if c:
                    cands.append(c)
                r = raw_name(toks)
                if r:
                    raws.append(r)
        return {"ids": ids, "texts": texts, "cands": cands, "raw": "/".join(raws) or None, "n": len(pieces)}

    def _tour_of(self, ids):
        tours = [self.registry.p[i]["tour"] for i in ids if self.registry.p[i]["tour"]]
        return Counter(tours).most_common(1)[0][0] if tours else None

    def parse_vs(self, clean, hint, doubles_word):
        best = None
        for seg in segments(clean):
            parts = VS_SPLIT.split(seg)
            if len(parts) < 2:
                continue
            left, right = parts[0], parts[1]
            amp = doubles_word or ("&" in left and "&" in right)
            comma = has_hangul(seg) and "," in left and "," in right
            L = self._side(left, "L", hint, amp, comma)
            R = self._side(right, "R", hint or self._tour_of(L["ids"]), amp, comma)
            if not L["ids"] and R["ids"]:
                L = self._side(left, "L", hint or self._tour_of(R["ids"]), amp, comma)
            score = 2 * (bool(L["ids"]) + bool(R["ids"])) + bool(L["raw"]) + bool(R["raw"])
            if best is None or score > best[0]:
                best = (score, L, R)
        if best is None:
            return None
        return {"L": best[1], "R": best[2]}

    # -- pre-filter
    def prefilter(self, title, ch):
        clean = strip_symbols(nfc(title))
        if self.exclude_re.search(clean):
            return None, "excluded-word"
        if ch.get("tennis_gate") and (not self.gate_re.search(clean) or self.nontennis_re.search(clean)):
            return None, "not-tennis"
        return clean, None

    def _hint(self, ch, folded):
        if ch.get("tour"):
            return ch["tour"]
        men, women = bool(MEN_RE.search(folded)), bool(WOMEN_RE.search(folded))
        if men != women:
            return "atp" if men else "wta"
        return None

    # -- pass 1: learn names from English 'A vs B' titles
    def _learnable(self, nm):
        toks = nm.split()
        core = [t for t in toks if t.lower() not in PARTICLES]
        if any(w in self.tn_words for t in core for w in name_key(t).split()):
            return False            # "Goffin Monte-Carlo"
        first = name_key(core[0])
        if first in self.registry.sur and first not in self.registry.firsts:
            return False            # "Zverev Masterclass", "Cerundolo Medvedev"
        return True

    def _same_person(self, nm):
        """Map a learned candidate onto a known player: 'Rafa Jodar', 'Tomas Etcheverry', 'Casper Rudd'."""
        first, last = split_name(nm)
        if not first:
            return None
        lk = name_key(last)
        pid = self.registry._pick(self.registry.sur.get(lk) or self.registry.sur.get(lk.split()[-1]),
                                  None, None, first=first)
        if pid:
            return pid
        best = set()
        for key, ids in self.registry.sur.items():
            if not ids or key[:1] != lk[:1] or abs(len(key) - len(lk)) > 1 or len(lk) < 4:
                continue
            if osa_distance(lk, key, 1) > 1:
                continue
            for i in ids:
                pf = self.registry.p[i]["first"] or ""
                if (len(lk) >= 5 and first_compatible(first, pf)) or name_key(pf) == name_key(first):
                    best.add(i)
        return next(iter(best)) if len(best) == 1 else None

    def learn(self, raw_by_ch, channels):
        votes, names, count, links = defaultdict(Counter), {}, Counter(), []
        for ch in channels:
            for rec in raw_by_ch.get(ch["key"], {}).values():
                if has_hangul(rec["t"]):
                    continue
                clean, _ = self.prefilter(rec["t"], ch)
                if not clean:
                    continue
                folded = fold(clean)
                hint = self._hint(ch, folded)
                vs = self.parse_vs(blank(clean, VENUE_RE), hint, bool(DOUBLES_RE.search(folded)))
                if not vs:
                    continue
                mixed = bool(MIXED_RE.search(folded))
                for side, opp in (("L", "R"), ("R", "L")):
                    opp_keys = [name_key(c) for c in vs[opp]["cands"]]
                    for c in vs[side]["cands"]:
                        k = name_key(c)
                        names.setdefault(k, c)
                        count[k] += 1
                        if mixed:
                            continue
                        t = hint or self._tour_of(vs[opp]["ids"])
                        if t:
                            votes[k][t] += 1
                        links.append((k, opp_keys))
        for _ in range(2):  # opponents of unknown players play on the same tour
            for k, opps in links:
                if votes[k]:
                    continue
                for o in opps:
                    if votes[o]:
                        votes[k][votes[o].most_common(1)[0][0]] += 1
        added = 0
        # three-word names first, so "Sara Sorribes Tormo" owns "Sorribes Tormo" before that is learned alone
        for k in sorted(names, key=lambda x: (len(x.split()) < 3, -count[x], x)):
            if k in self.registry.full or k in self.registry.ignore:
                continue
            nm = names[k]
            if not self._learnable(nm):
                continue
            same = self._same_person(nm)
            if same:
                self.registry.alias(nm, same)
                continue
            v = votes[k].most_common(1)
            pid = self.registry.add(nm, tour=v[0][0] if v else None, src="learned")
            if pid:
                self.learned[pid] = nm
                added += 1
        return added

    # -- pass 2
    def _is_place(self, h, toks, folded):
        """A lone surname that is also a tournament city (Osaka, Merida, Hong in 'Hong Kong') used as the place."""
        if h[2] != 1 or fold(h[3]) not in self.tournaments.words:
            return False
        i = h[1]
        prev = fold(toks[i - 1]) if i > 0 else ""
        nxt = fold(toks[i + 1]) if i + 1 < len(toks) else ""
        if (prev in PLACE_PREV or prev in self.tournaments.words or nxt in self.tournaments.words
                or re.search(r"\d", prev + nxt)):
            return True
        _, found = self.tournaments.detect(folded)
        word = fold(h[3])
        return not any(folded[s:e].strip() != word for _, _, s, e, _ in found)

    def _scan_people(self, hits, toks, doubles_word):
        """Turn names found without a 'vs' into sides: 2 names -> A vs B, 'A & B ... C & D' -> pairs."""
        groups = []
        for h in hits:
            if groups:
                p = groups[-1][-1]
                gap = toks[p[1] + p[2]:h[1]]
                if gap in (["/"], ["&"]) and len(groups[-1]) == 1:
                    groups[-1].append(h)
                    continue
            groups.append([h])
        ids = list(dict.fromkeys(h[0] for h in hits))
        sizes = [len(g) for g in groups]
        if sizes == [2, 2]:
            return [h[0] for h in groups[0]], [h[0] for h in groups[1]], False
        if len(ids) == 2 and doubles_word and sizes == [2]:
            return ids, [], False
        if len(ids) == 2:
            return [ids[0]], [ids[1]], False
        if len(ids) == 1:
            return ids, [], False
        return ids, [], len(ids) > 2

    def classify(self, vid, rec, ch):
        title = nfc(rec["t"])
        if rec.get("d") is not None and rec["d"] < MIN_SECONDS:
            return None, "too-short"
        clean, reason = self.prefilter(title, ch)
        if not clean:
            return None, reason
        folded = fold(clean)
        hint = self._hint(ch, folded)
        doubles_word = bool(DOUBLES_RE.search(folded))
        mixed_word = bool(MIXED_RE.search(folded))
        multi = bool(MULTI_RE.search(clean))
        semi = ";" in clean or bool(IN_ACTION.search(clean))
        pclean = blank(clean, VENUE_RE)

        vs = self.parse_vs(pclean, hint, doubles_word)
        L = vs["L"] if vs else {"ids": [], "texts": [], "raw": None, "n": 0}
        R = vs["R"] if vs else {"ids": [], "texts": [], "raw": None, "n": 0}
        la, rb = L["ids"], R["ids"]
        hits, stoks = ([], [])
        if multi or semi or not (la and rb):
            hits, stoks = self.registry.scan(pclean, hint)
            hits = [h for h in hits if not self._is_place(h, stoks, folded)]
        scan_ids = list(dict.fromkeys(h[0] for h in hits))
        if not multi and IN_ACTION.search(clean) and len(set(scan_ids) | set(la) | set(rb)) >= 3:
            multi = True    # "Khachanov vs Nishikori, Fils, Norrie and Sonego In Action"
        if ";" in clean and not multi and len(set(scan_ids) | set(la) | set(rb)) >= 3:
            # "A Faces B; C & D Clash": players on both sides of the ';' (not "A/B vs C/D; Doubles Final")
            filled = 0
            for p in pclean.split(";"):
                hs, ts = self.registry.scan(p, hint)
                filled += any(not self._is_place(h, ts, folded) for h in hs)
            multi = filled >= 2

        masked = folded
        for t in sorted(set(L["texts"] + R["texts"] + [h[3] for h in hits]), key=len, reverse=True):
            ft = fold(t)
            if len(ft) >= 2:
                masked = masked.replace(ft, " " * len(ft))
        tn, mentions = self.tournaments.detect(masked)
        tid_title = tn[4] if tn else None
        tid = tid_title or ch.get("tournament")
        for m in mentions:
            s, e = m[2], m[3]
            if m is not tn:
                tr = TRAILING_ROUND.match(masked[e:e + 30])
                if tr:
                    e += tr.end()
            masked = masked[:s] + " " * (e - s) + masked[e:]

        is_full = bool(self.full_re.search(folded))
        has_hl = bool(self.highlight_re.search(folded))
        is_comp = bool(self.compile_re.search(masked))
        ko = ch.get("lang") == "ko"
        # Korean broadcasters title match clips "[대회] 라운드 A vs B" without the word 하이라이트
        hl = has_hl or is_full or bool(ko and tid_title and vs)
        dur = rec.get("d")

        a, b, xa, xb, mu = [], [], None, None, False
        two_sided = (la or L["raw"]) and (rb or R["raw"]) and not multi
        if la and rb and not multi and not (is_comp and not hl):
            kind, a, b, xa, xb = "m", la, rb, L["raw"], R["raw"]
        elif multi and scan_ids and hl:
            kind, a, mu = "m", scan_ids, len(scan_ids) > 1
        elif is_comp and not ((la or rb) and has_hl):
            kind, a = "t", list(dict.fromkeys(la + rb + scan_ids))
            if ko and not (tid or a):
                return None, "no-tennis-context"
        elif two_sided and (hl or (tid_title and (la or rb))):
            kind, a, b, xa, xb = "m", la, rb, L["raw"], R["raw"]
        elif (la or rb) and hl:
            kind, a, b, xa, xb = "m", la, rb, L["raw"], R["raw"]
        elif scan_ids and hl:
            kind = "m"
            a, b, mu = self._scan_people(hits, stoks, doubles_word)
        elif tid and has_hl:
            kind = "m"
        else:
            return None, ("vs-unresolved" if vs else "no-match")

        people = a or b or xa or xb
        if not is_full and kind == "m" and people and dur and dur >= 70 * 60:
            is_full = True

        tours = [self.registry.p[i]["tour"] for i in a + b if self.registry.p[i]["tour"]]
        pairish = not mu and (len(a) == 2 or len(b) == 2 or L["n"] == 2 or R["n"] == 2)
        if mixed_word or (pairish and len(set(tours)) == 2):
            ev, tour = "X", "mix"
        else:
            ev = "D" if (pairish or (doubles_word and kind == "m")) else "S"
            only = self.tournaments.tours(tid) if tid else []
            tour = (ch.get("tour") or (Counter(tours).most_common(1)[0][0] if tours else None)
                    or hint or (only[0] if len(only) == 1 else None))
        if kind == "t":
            ev = None

        rd = None
        pr = PLACE_IN_ROUND.search(masked)
        if pr:
            rd = f"{int(pr.group(1) or pr.group(2)) - 1}R"
        for code, rx in ([] if rd else ROUND_RES):
            if rx.search(masked):
                rd = code
                break
        if rd and rd[0].isdigit() and rd.endswith("R"):
            rd = ordinal_round(int(rd[0]), self.tournaments.draw(tid, tour)) if tid else rd

        # the first year in the title that can be the match's: at most a year past the upload (Brisbane 2025 is
        # played from late December 2024), so "Djokovic On LA 2028 | Indian Wells 2024 ..." is a 2024 video
        up = int(rec["p"][:4])
        year = next((int(m.group(1)) for m in YEAR_RE.finditer(folded) if int(m.group(1)) <= up + 1), up)
        if year < MIN_YEAR:
            return None, "too-old"

        v = {"id": vid, "t": title, "ch": ch["key"], "at": rec["p"], "k": kind}
        if dur:
            v["dur"] = dur
        if tid:
            v["tn"] = tid
        v["yr"] = year
        if tour:
            v["tour"] = tour
        if ev:
            v["ev"] = ev
        if rd:
            v["rd"] = rd
        if a:
            v["a"] = a
        if b:
            v["b"] = b
        if kind == "m":
            if xa:
                v["xa"] = xa
            if xb:
                v["xb"] = xb
        if mu:
            v["mu"] = 1
        if is_full:
            v["full"] = 1
        return v, None

    def classify_all(self, raw_by_ch, channels):
        self.learn(raw_by_ch, channels)
        out, stats, rejects = [], Counter(), defaultdict(list)
        for ch in channels:
            for vid, rec in raw_by_ch.get(ch["key"], {}).items():
                v, reason = self.classify(vid, rec, ch)
                if v:
                    out.append(v)
                    stats[(ch["key"], "ok")] += 1
                else:
                    stats[(ch["key"], reason)] += 1
                    if reason in ("vs-unresolved", "no-match") and len(rejects[ch["key"]]) < 400:
                        rejects[ch["key"]].append({"id": vid, "t": rec["t"], "why": reason})
        out.sort(key=lambda v: v["at"], reverse=True)
        return out, stats, rejects
