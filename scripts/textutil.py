"""Small text helpers shared by the classifier (stdlib only)."""
import re
import unicodedata

_SPECIAL = str.maketrans({
    "ł": "l", "Ł": "L", "ø": "o", "Ø": "O", "đ": "d", "Đ": "D", "ß": "ss",
    "æ": "ae", "Æ": "AE", "ı": "i", "œ": "oe", "Œ": "OE", "ð": "d",
})
_HANGUL_RE = re.compile(r"[가-힣㄰-㆏ᄀ-ᇿ]")


def nfc(s):
    """Composed form of a title. Some uploads (typed on a Mac) store Hangul as separate jamo:
    it looks the same on screen but matches none of the Korean words in the rules."""
    return unicodedata.normalize("NFC", s or "")


def has_hangul(s):
    return bool(_HANGUL_RE.search(s or ""))


def _is_hangul(ch):
    o = ord(ch)
    return 0xAC00 <= o <= 0xD7A3 or 0x3130 <= o <= 0x318F or 0x1100 <= o <= 0x11FF


def fold(s):
    """Lowercase and strip accents; Hangul is left untouched (NFKD would split it into jamo)."""
    s = (s or "").translate(_SPECIAL)
    out = []
    for ch in s:
        if _is_hangul(ch):
            out.append(ch)
            continue
        for c in unicodedata.normalize("NFKD", ch):
            if not unicodedata.combining(c):
                out.append(c)
    return "".join(out).lower()


def name_key(s):
    """Matching key for a person's name: folded, hyphens -> space, no dots/apostrophes."""
    s = fold(s)
    s = re.sub(r"[‐-―\-]", " ", s)
    s = re.sub(r"[.'’`]", "", s)
    return re.sub(r"\s+", " ", s).strip()


def slug(s):
    return re.sub(r"[^0-9a-z가-힣]+", "-", name_key(s)).strip("-")


def strip_symbols(s):
    """Drop emoji / pictographs / variation selectors, keep letters, digits and punctuation."""
    out = []
    for ch in s or "":
        if ch in "️︎‍⃣":
            continue
        cat = unicodedata.category(ch)
        if cat in ("So", "Cs", "Co", "Cn") or (cat == "Sk" and ch not in "^`"):
            out.append(" ")
        else:
            out.append(ch)
    return re.sub(r"\s+", " ", "".join(out)).strip()


_EDGE = ",!?;:\"“”‘’()[]{}…*~"


def clean_token(tok):
    t = tok.strip(_EDGE)
    t = re.sub(r"['’]s$", "", t)  # possessive
    if t.endswith(".") and not re.fullmatch(r"(?:[A-Za-z]\.)+", t) and not re.match(r"^[A-Za-z]\.(?=[가-힣])", t):
        t = t.rstrip(".")
    return t


def tokenize(text):
    return [t for t in (clean_token(x) for x in (text or "").split()) if t]


KO_PARTICLES = ("에게", "까지", "부터", "의", "가", "이", "은", "는", "을", "를", "와", "과", "도")


def strip_ko_particle(tok):
    for p in KO_PARTICLES:
        if tok.endswith(p) and len(tok) - len(p) >= 2:
            return tok[: -len(p)]
    return tok
