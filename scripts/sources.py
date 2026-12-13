"""Network sources: YouTube Data API v3 (preferred), channel RSS (fallback), ESPN/WTA rankings."""
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

from textutil import nfc

API = "https://www.googleapis.com/youtube/v3/"
UA = "Mozilla/5.0 (compatible; tennis-highlights-sync/1.0)"


class ApiError(Exception):
    def __init__(self, status, reason, message=""):
        super().__init__(f"HTTP {status} {reason}")
        self.status, self.reason, self.message = status, reason, message


def _open(url, timeout=30, method=None):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "en-US,en;q=0.8"}, method=method)
    return urllib.request.urlopen(req, timeout=timeout)


def get_json(url, timeout=30):
    with _open(url, timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def api_get(key, endpoint, **params):
    params["key"] = key
    url = API + endpoint + "?" + urllib.parse.urlencode(params)
    for attempt in range(3):
        try:
            with _open(url) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")
            reason = ""
            try:
                reason = json.loads(body)["error"]["errors"][0]["reason"]
            except Exception:
                pass
            if e.code >= 500 and attempt < 2:
                time.sleep(2 * (attempt + 1))
                continue
            raise ApiError(e.code, reason) from None
        except (urllib.error.URLError, TimeoutError) as e:
            if attempt < 2:
                time.sleep(2 * (attempt + 1))
                continue
            raise ApiError(0, "network", str(e)) from None


def _iso(ts):
    return datetime.fromisoformat(ts.replace("Z", "+00:00")).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def is_short(video_id):
    """youtube.com/shorts/<id> answers 200 for a Short and redirects to /watch otherwise."""
    opener = urllib.request.build_opener(_NoRedirect)
    req = urllib.request.Request(f"https://www.youtube.com/shorts/{video_id}", headers={"User-Agent": UA}, method="HEAD")
    try:
        with opener.open(req, timeout=15) as r:
            return r.status == 200
    except Exception:
        return False


def fetch_uploads(key, channel_id, known, since, backfill, max_pages_incremental=8):
    """Newest-first uploads of a channel. Uses the hidden 'UULF' playlist (long-form videos only, no Shorts);
    falls back to the full 'UU' uploads playlist plus a Shorts check."""
    suffix = channel_id[2:]
    playlist, check_shorts = "UULF" + suffix, False
    params = dict(part="snippet,contentDetails", maxResults=50)
    try:
        page = api_get(key, "playlistItems", playlistId=playlist, **params)
    except ApiError as e:
        if e.status != 404:
            raise
        playlist, check_shorts = "UU" + suffix, True
        page = api_get(key, "playlistItems", playlistId=playlist, **params)

    out, pages, known_streak, old_streak = [], 1, 0, 0
    max_pages = 1000 if backfill else max_pages_incremental
    while True:
        stop = False
        for it in page.get("items", []):
            sn, cd = it.get("snippet", {}), it.get("contentDetails", {})
            vid = cd.get("videoId") or sn.get("resourceId", {}).get("videoId")
            pub = cd.get("videoPublishedAt") or sn.get("publishedAt")
            title = nfc(sn.get("title"))
            if not vid or not pub or title in ("Private video", "Deleted video"):
                continue
            pub = _iso(pub)
            if pub < since:
                old_streak += 1
                if old_streak >= 8:
                    stop = True
                    break
                continue
            old_streak = 0
            if vid in known:
                known_streak += 1
                if not backfill and known_streak >= 30:
                    stop = True
                    break
            else:
                known_streak = 0
            out.append({"id": vid, "t": title, "p": pub})
        token = page.get("nextPageToken")
        if stop or not token or pages >= max_pages:
            break
        page = api_get(key, "playlistItems", playlistId=playlist, pageToken=token, **params)
        pages += 1

    if check_shorts:
        out = [v for v in out if v["id"] in known or not is_short(v["id"])]
    return out, pages, playlist


_DUR = re.compile(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?")


def parse_duration(s):
    m = _DUR.fullmatch(s or "")
    if not m:
        return None
    d, h, mi, se = (int(x) if x else 0 for x in m.groups())
    return d * 86400 + h * 3600 + mi * 60 + se


def fetch_durations(key, ids):
    out = {}
    ids = list(ids)
    for i in range(0, len(ids), 50):
        chunk = ids[i:i + 50]
        resp = api_get(key, "videos", part="contentDetails", id=",".join(chunk), maxResults=50)
        for it in resp.get("items", []):
            sec = parse_duration(it.get("contentDetails", {}).get("duration"))
            if sec is not None:
                out[it["id"]] = sec
    return out


def fetch_views(key, ids):
    """View counts (videos whose count is hidden, private or deleted are left out)."""
    out = {}
    ids = list(ids)
    for i in range(0, len(ids), 50):
        chunk = ids[i:i + 50]
        resp = api_get(key, "videos", part="statistics", id=",".join(chunk), maxResults=50)
        for it in resp.get("items", []):
            n = it.get("statistics", {}).get("viewCount")
            if n is not None and str(n).isdigit():
                out[it["id"]] = int(n)
    return out


NS = {"a": "http://www.w3.org/2005/Atom", "yt": "http://www.youtube.com/xml/schemas/2015"}


def fetch_rss(channel_id):
    """Last ~15 uploads, no API key needed. Shorts are recognisable by their /shorts/ link."""
    with _open(f"https://www.youtube.com/feeds/videos.xml?channel_id={channel_id}") as r:
        root = ET.fromstring(r.read())
    out = []
    for e in root.findall("a:entry", NS):
        link = (e.find("a:link", NS).attrib.get("href") or "") if e.find("a:link", NS) is not None else ""
        if "/shorts/" in link:
            continue
        out.append({"id": e.find("yt:videoId", NS).text, "t": nfc(e.find("a:title", NS).text),
                    "p": _iso(e.find("a:published", NS).text)})
    return out


def fetch_rankings(log=print):
    """Singles rankings (top 150) for both tours from ESPN; WTA's own API as a fallback for the women."""
    res = {}
    for tour in ("atp", "wta"):
        try:
            j = get_json(f"https://site.api.espn.com/apis/site/v2/sports/tennis/{tour}/rankings")
            r = j["rankings"][0]
            lst = []
            for c in r["ranks"]:
                a = c.get("athlete") or {}
                if a.get("lastName") and c.get("current"):
                    lst.append({"rank": int(c["current"]), "first": a.get("firstName", ""), "last": a["lastName"]})
            if len(lst) >= 5:
                res[tour] = {"updated": r.get("update") or "", "source": "ESPN", "list": lst}
        except Exception as e:
            log(f"[rankings] ESPN {tour} failed: {e}")
    if "wta" not in res:
        try:
            j = get_json("https://api.wtatennis.com/tennis/players/ranked?page=0&pageSize=100&type=rankSingles&sort=asc&metric=SINGLES")
            lst = [{"rank": int(x["ranking"]), "first": x["player"]["firstName"], "last": x["player"]["lastName"]} for x in j]
            if len(lst) >= 5:
                res["wta"] = {"updated": j[0].get("rankedAt", ""), "source": "WTA", "list": lst}
        except Exception as e:
            log(f"[rankings] WTA API failed: {e}")
    return res
