"""Turn a raw YouTube title into a categorised highlight (or reject it).

Everything here is rule based: keyword filters, a tournament dictionary, a player
dictionary (manual list + current rankings + names learned from "A vs B" titles).
"""
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

from textutil import (fold, has_hangul, name_key, slug, strip_ko_particle,
                      strip_symbols, tokenize)

# ---------------------------------------------------------------- constants

TIER_DEFAULT_DRAW = {"GS": 128, "1000": 128, "500": 32, "250": 32}

ROUND_PATTERNS = [
    ("BR", r"bronze[\s-]?medal|동메달"),
    ("QF", r"quarter[\s-]?finals?|\bqf\b|8강|준준결승"),
    ("SF", r"semi[\s-]?finals?|\bsemis\b|\bsf\b|4강|준결승"),
    ("F", r"\bfinal\b|for the title|title match|championship match|gold[\s-]?medal|결승"),
    ("RR", r"round[\s-]?robin|group stage|조별|라운드\s?로빈"),
    ("R16", r"round of 16|\br16\b|last 16|16강"),
    ("R32", r"round of 32|\br32\b|32강"),
    ("R64", r"round of 64|\br64\b|64강"),
    ("R128", r"round of 128|\br128\b|128강"),
    ("4R", r"\b(?:fourth|4th)\s+round\b|\bround\s*4\b|\br4\b|4회전|4라운드"),
    ("3R", r"\b(?:third|3rd)\s+round\b|\bround\s*3\b|\br3\b|3회전|3라운드"),
    ("2R", r"\b(?:second|2nd)\s+round\b|\bround\s*2\b|\br2\b|2회전|2라운드"),
    ("1R", r"\b(?:first|1st)\s+round\b|\bround\s*1\b|\br1\b|1회전|1라운드"),
    ("Q", r"qualif(?:ying|ier|iers|ication)|\bq[123]\b|예선"),
]
ROUND_RES = [(code, re.compile(p, re.I)) for code, p in ROUND_PATTERNS]

MEN_RE = re.compile(r"\bmen'?s\b|\bgentlemen'?s\b|남자|남자부|\batp\b", re.I)
WOMEN_RE = re.compile(r"\bwomen'?s\b|\bladies'?\b|여자|여자부|\bwta\b", re.I)
MIXED_RE = re.compile(r"\bmixed\b|혼합", re.I)
DOUBLES_RE = re.compile(r"\bdoubles\b|복식", re.I)
YEAR_RE = re.compile(r"(?<!\d)(19[5-9]\d|20[0-4]\d)(?!\d)")

SEP_RE = re.compile(r"\s*[|｜〡ㅣ∣]\s*|\s+[-–—]\s+|\s*:\s+|\s+I\s+(?=[A-Z])|\s*[\[\]()（）【】]\s*")
VS_SPLIT = re.compile(r"\s+(?:vs|VS|Vs|v)\.?\s+")

PARTICLES = {"de", "van", "der", "den", "von", "da", "di", "del", "dos", "du", "la", "le", "ten", "st"}

STOP = {
    "highlights", "highlight", "hl", "extended", "condensed", "full", "match", "matches", "replay", "classic",
    "final", "finals", "semifinal", "semi-final", "semifinals", "semis", "quarterfinal", "quarter-final",
    "quarterfinals", "round", "for", "the", "in", "at", "on", "of", "to", "with", "and", "set", "sets",
    "title", "wins", "beats", "def", "defeats", "vs", "v", "day", "night", "session", "doubles", "singles",
    "mixed", "men's", "women's", "mens", "womens", "gentlemen's", "ladies'", "ladies", "wta", "atp", "itf",
    "하이라이트", "결승", "준결승", "준준결승", "단식", "복식", "혼합복식", "경기", "남자", "여자", "남자단식",
    "여자단식", "남자복식", "여자복식", "혼합", "주요장면", "풀매치", "h/l",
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
}

SCAN_BLOCK = {"maria", "joint", "jones", "grand", "royal", "world", "laver", "open", "final", "young",
              "golden", "grace", "price", "street", "house", "hunter", "storm", "king", "wild", "keys",
              "paul", "quinn", "harrison", "murray", "williams", "lee", "kim", "park", "sun"}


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

    def detect(self, folded):
        best = None
        for m in self.re.finditer(folded):
            ln = m.end() - m.start()
            if best is None or ln > best[0]:
                best = (ln, m.start(), m.end(), self.alias_tid[int(m.lastgroup[1:])])
        return best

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


class Registry:
    def __init__(self):
        self.p = {}
        self.full = {}
        self.sur = defaultdict(set)
        self.ko_full = {}
        self.ko_sur = defaultdict(set)
        self.ignore = set()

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
        for k in keys:
            self.full.setdefault(k, pid)
        for s in {e["last"], short if short and "." not in short else ""}:
            sk = name_key(s or "")
            if not sk:
                continue
            for key in {sk, sk.split()[-1]}:
                if src == "learned" and self.sur.get(key):
                    continue
                self.sur[key].add(pid)
        for j, a in enumerate(ko or ()):
            a = a.strip()
            if not a:
                continue
            k = re.sub(r"\s+", "", a)
            if " " in a:
                self.ko_full.setdefault(k, pid)
                self.ko_sur[a.split()[-1]].add(pid)
            else:
                if j == 0:
                    self.ko_full.setdefault(k, pid)
                self.ko_sur[k].add(pid)
            if a not in e["ko"]:
                e["ko"].append(a)
        return pid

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
        return reg

    # -- lookup
    def _pick(self, ids, initial, hint):
        if not ids:
            return None
        c = list(ids)
        if initial:
            c = [i for i in c if fold(self.p[i]["first"] or self.p[i]["name"]).startswith(initial)]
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
            k = re.sub(r"\s+", "", raw)
            initial = None
            m = re.match(r"^([A-Za-z])\.?(?=[가-힣])(.*)$", k)
            if m:
                initial, k = m.group(1).lower(), m.group(2)
            k = k.strip(".")
            if k in self.ko_full and (not initial or self._pick([self.ko_full[k]], initial, None)):
                return self.ko_full[k]
            return self._pick(self.ko_sur.get(k), initial, hint) if allow_surname else None
        key = name_key(raw)
        if key in self.full:
            return self.full[key]
        m = re.match(r"^((?:[A-Za-z]\.\s?-?){1,3})\s*([A-Za-z].*)$", raw)
        if m:
            return self._pick(self.sur.get(name_key(m.group(2))), m.group(1)[0].lower(), hint)
        if allow_surname and len(toks) == 1:
            return self._pick(self.sur.get(key), None, hint)
        return None

    def scan(self, text, hint=None):
        """Find player names anywhere in a title (no 'vs'): full names, or distinctive surnames."""
        toks = tokenize(text)
        found, texts, i = [], [], 0
        while i < len(toks):
            hit = None
            for n in (4, 3, 2):
                if i + n <= len(toks):
                    pid = self.resolve(toks[i:i + n], hint, allow_surname=False)
                    if pid:
                        hit = (pid, n, " ".join(toks[i:i + n]))
                        break
            if not hit:
                t = toks[i]
                if has_hangul(t):
                    for k in dict.fromkeys((t, strip_ko_particle(t))):
                        if k in self.ko_full:
                            hit = (self.ko_full[k], 1, k)
                            break
                        ids = self.ko_sur.get(k)
                        if ids and len(ids) == 1 and len(k) >= 3:
                            hit = (next(iter(ids)), 1, k)
                            break
                elif re.match(r"^[A-Z][A-Za-zÀ-ɏ'\-]{3,}[a-zß-ɏ]$", t) and fold(t) not in SCAN_BLOCK:
                    ids = self.sur.get(name_key(t))
                    if ids and len(ids) == 1:
                        hit = (next(iter(ids)), 1, t)
            if hit:
                if hit[0] not in found:
                    found.append(hit[0])
                texts.append(hit[2])
                i += hit[1]
            else:
                i += 1
        return found, texts


# ---------------------------------------------------------------- helpers

def is_stop(tok):
    if re.search(r"\d", tok) or not re.search(r"[A-Za-z가-힣]", tok):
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


NAME_TOKEN = re.compile(r"^[A-ZÀ-Þ][A-Za-zÀ-ɏ'’\-]*[a-zß-ɏ]$")


def _name_like(t):
    return bool(NAME_TOKEN.match(t)) and fold(t) not in LEARN_STOP


def learn_candidate(toks, which):
    """Guess a 'First Last' name next to the 'vs' (English only)."""
    if not toks or any(has_hangul(t) for t in toks):
        return None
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
    core = [t for t in name if t.lower() not in PARTICLES]
    if len(core) < 2 or not all(_name_like(t) for t in core):
        return None
    return " ".join(name)


def segments(title):
    t = re.sub(r"\bH/L\b", "HL", title, flags=re.I)
    t = re.sub(r"(?<=[가-힣])(vs\.?|VS\.?)", r" \1", t)
    t = re.sub(r"(?<![A-Za-z])(vs\.?|VS\.?)(?=[가-힣A-Z])", r"\1 ", t)
    t = re.sub(r"(?<=[가-힣])\s*[xX×]\s*(?=[A-Z]\.|[가-힣])", "/", t)
    return [s.strip() for s in SEP_RE.split(t) if s and s.strip()]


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
        self.learned = {}

    # -- vs parsing
    def _side(self, text, which, hint, doubles_word):
        pieces = [p for p in re.split(r"\s*/\s*", text) if p.strip()]
        if len(pieces) == 1 and doubles_word and " & " in text:
            pieces = [p for p in text.split(" & ") if p.strip()]
        if len(pieces) > 2:
            pieces = pieces[-2:] if which == "L" else pieces[:2]
        ids, texts, cands = [], [], []
        for p in pieces:
            toks = cut_at_stop(tokenize(p), which)
            pid, used = None, None
            n = len(toks)
            for size in range(min(4, n), 0, -1):
                w = toks[n - size:] if which == "L" else toks[:size]
                pid = self.registry.resolve(w, hint)
                if pid:
                    used = " ".join(w)
                    break
            if pid:
                if pid not in ids:
                    ids.append(pid)
                    texts.append(used)
            else:
                c = learn_candidate(toks, which)
                if c:
                    cands.append(c)
        return ids, texts, cands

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
            la, lt, lc = self._side(left, "L", hint, doubles_word)
            rb, rt, rc = self._side(right, "R", hint or self._tour_of(la), doubles_word)
            if not la and rb:
                la, lt, lc = self._side(left, "L", hint or self._tour_of(rb), doubles_word)
            score = (1 if la else 0) + (1 if rb else 0)
            if best is None or score > best[0]:
                best = (score, la, rb, lt + rt, lc, rc)
        if best is None:
            return [], [], [], [], []
        _, la, rb, texts, lc, rc = best
        return la, rb, texts, lc, rc

    # -- pre-filter
    def prefilter(self, title, ch):
        clean = strip_symbols(title)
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
    def learn(self, raw_by_ch, channels):
        votes, names = defaultdict(Counter), {}
        for ch in channels:
            for rec in raw_by_ch.get(ch["key"], {}).values():
                if has_hangul(rec["t"]):
                    continue
                clean, _ = self.prefilter(rec["t"], ch)
                if not clean:
                    continue
                folded = fold(clean)
                hint = self._hint(ch, folded)
                dw = bool(DOUBLES_RE.search(folded))
                la, rb, _, lc, rc = self.parse_vs(clean, hint, dw)
                if not (la or rb or lc or rc):
                    continue
                mixed = bool(MIXED_RE.search(folded))
                for cands, opp in ((lc, rb), (rc, la)):
                    for c in cands:
                        k = name_key(c)
                        names.setdefault(k, c)
                        t = None if mixed else (hint or self._tour_of(opp))
                        if t:
                            votes[k][t] += 1
                        else:
                            votes[k]["?"] += 0
        added = 0
        for k, nm in names.items():
            if k in self.registry.full or k in self.registry.ignore:
                continue
            v = [(t, n) for t, n in votes[k].most_common() if t != "?"]
            pid = self.registry.add(nm, tour=v[0][0] if v else None, src="learned")
            if pid:
                self.learned[pid] = nm
                added += 1
        return added

    # -- pass 2
    def classify(self, vid, rec, ch):
        title = rec["t"]
        clean, reason = self.prefilter(title, ch)
        if not clean:
            return None, reason
        folded = fold(clean)
        hint = self._hint(ch, folded)
        doubles_word = bool(DOUBLES_RE.search(folded))
        mixed_word = bool(MIXED_RE.search(folded))
        la, rb, texts, _, _ = self.parse_vs(clean, hint, doubles_word)
        scan_ids, scan_texts = ([], []) if (la and rb) else self.registry.scan(clean, hint)

        masked = folded
        for t in sorted(set(texts + scan_texts), key=len, reverse=True):
            ft = fold(t)
            if len(ft) >= 2:
                masked = masked.replace(ft, " " * len(ft))
        tn = self.tournaments.detect(masked)
        tid = tn[3] if tn else ch.get("tournament")
        if tn:
            masked = masked[:tn[1]] + " " * (tn[2] - tn[1]) + masked[tn[2]:]

        is_full = bool(self.full_re.search(folded))
        has_hl = bool(self.highlight_re.search(folded))
        is_comp = bool(self.compile_re.search(masked))
        ko = ch.get("lang") == "ko"
        dur = rec.get("d")

        if la and rb:
            kind, a, b = "m", la, rb
        elif is_comp and not ((la or rb) and has_hl):
            kind, a, b = "t", list(dict.fromkeys(la + rb + scan_ids)), []
            if ko and not (tid or a):
                return None, "no-tennis-context"
        elif (la or rb or scan_ids) and (has_hl or is_full):
            kind, a, b = "m", list(dict.fromkeys(la + rb or scan_ids)), []
        elif tid and has_hl:
            kind, a, b = "m", [], []
        else:
            return None, ("vs-unresolved" if VS_SPLIT.search(clean) else "no-match")

        if not is_full and kind == "m" and (a or b) and dur and dur >= 70 * 60:
            is_full = True

        tours = [self.registry.p[i]["tour"] for i in a + b if self.registry.p[i]["tour"]]
        pair = len(a) == 2 or len(b) == 2
        if mixed_word or (pair and len(set(tours)) == 2):
            ev, tour = "X", "mix"
        else:
            ev = "D" if (pair or (doubles_word and kind == "m")) else "S"
            only = self.tournaments.tours(tid) if tid else []
            tour = (ch.get("tour") or (Counter(tours).most_common(1)[0][0] if tours else None)
                    or hint or (only[0] if len(only) == 1 else None))
        if kind == "t":
            ev = None

        rd = None
        for code, rx in ROUND_RES:
            m = rx.search(masked)
            if m:
                rd = code
                break
        if rd and rd[0].isdigit() and rd.endswith("R"):
            rd = ordinal_round(int(rd[0]), self.tournaments.draw(tid, tour)) if tid else rd

        ym = YEAR_RE.search(folded)
        year = int(ym.group(1)) if ym else int(rec["p"][:4])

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
