#!/usr/bin/env python3
"""Collect tennis highlights: fetch channel uploads -> classify titles -> write docs/data/*.json.

    python scripts/sync.py              # normal run (first run per channel back-fills from 2022-01-01)
    python scripts/sync.py --backfill   # re-scan every channel back to 2022-01-01
    python scripts/sync.py --no-fetch   # re-classify cached videos only (after editing config/*.json)
    python scripts/sync.py --rss        # ignore the API key, read RSS feeds (latest ~15 per channel)

The YouTube Data API key is read from the YOUTUBE_API_KEY environment variable
(GitHub Actions secret) or from a local, git-ignored .env file.
"""
import argparse
import hashlib
import json
import os
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))

import sources  # noqa: E402
from classify import Classifier, load_json  # noqa: E402
from textutil import fold, name_key, nfc  # noqa: E402

CONFIG, DATA, OUT = ROOT / "config", ROOT / "data", ROOT / "docs" / "data"
SINCE = "2022-01-01T00:00:00Z"
KEEP_UPDATES = 30
# a video first seen in a run is news only if it was published at most this long before the previous run
# (a back-fill of older uploads is not news)
NEWS_MARGIN_DAYS = 7
UPDATE_ID_LIMIT = 200
LATEST_N = 300  # videos in docs/data/latest.json, the small file the site renders first
# view counts are kept to this many significant digits: the site shows them as e.g. "152만회", and rounding
# keeps most counts unchanged between runs (smaller data commits)
VIEW_DIGITS = 3


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def read_json(path, default):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default


def write_text(path, text):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and path.read_text(encoding="utf-8") == text:
        return False
    path.write_text(text, encoding="utf-8", newline="\n")
    return True


def write_json(path, obj, compact=False):
    if compact:
        text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    else:
        text = json.dumps(obj, ensure_ascii=False, indent=1)
    return write_text(path, text + "\n")


def write_records(path, recs):
    """One record per line keeps git diffs small."""
    lines = [json.dumps(k) + ":" + json.dumps(v, ensure_ascii=False, separators=(",", ":")) for k, v in recs.items()]
    return write_text(path, "{\n" + ",\n".join(lines) + "\n}\n")


def load_api_key():
    key = os.environ.get("YOUTUBE_API_KEY", "").strip()
    if key:
        return key
    env = ROOT / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8-sig").splitlines():
            if line.strip().startswith("YOUTUBE_API_KEY="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    return ""


def load_raw(ch_key):
    recs = {}
    for f in sorted((DATA / "raw").glob(f"{ch_key}-*.json")):
        recs.update(read_json(f, {}))
    for r in recs.values():
        r["t"] = nfc(r["t"])  # titles saved before titles were normalized
    return recs


def save_raw(ch_key, recs):
    by_year = defaultdict(dict)
    for vid, r in recs.items():
        by_year[r["p"][:4]][vid] = r
    for year, items in by_year.items():
        items = dict(sorted(items.items(), key=lambda kv: kv[1]["p"], reverse=True))
        write_records(DATA / "raw" / f"{ch_key}-{year}.json", items)


def round_views(n):
    if n < 10 ** VIEW_DIGITS:
        return n
    step = 10 ** (len(str(n)) - VIEW_DIGITS)
    return n // step * step


def write_latest(payload):
    """latest.json: the newest videos and only the players they name. The site shows the 최신 tab from it
    while the full videos.json is still loading (a phone on mobile data waits for ~1 MB otherwise)."""
    vids = sorted(payload["videos"], key=lambda v: v["at"], reverse=True)[:LATEST_N]
    keep = {pid for v in vids for pid in v.get("a", []) + v.get("b", [])}
    small = dict(payload, videos=vids, players={k: p for k, p in payload["players"].items() if k in keep})
    write_text(OUT / "latest.json", json.dumps(small, ensure_ascii=False, separators=(",", ":")) + "\n")


def run_classifier(raw_by_ch, channels, rankings):
    clf = Classifier(CONFIG, rankings)
    live = {k: {vid: r for vid, r in recs.items() if not r.get("x")} for k, recs in raw_by_ch.items()}
    videos, stats, rejects = clf.classify_all(live, channels)
    return clf, videos, stats, rejects


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backfill", action="store_true")
    ap.add_argument("--no-fetch", action="store_true")
    ap.add_argument("--rss", action="store_true")
    args = ap.parse_args()

    t0 = time.time()
    channels = load_json(CONFIG / "channels.json")
    state = read_json(DATA / "state.json", {"since": SINCE, "backfilled": {}})
    since = state.get("since", SINCE)
    if SINCE < since:
        # the collection now starts earlier: scan every channel back to the new start once
        since = SINCE
        state["backfilled"] = {}
    prev_run = state.get("last_run")
    key = "" if args.rss else load_api_key()
    api_dead = False
    warnings = []

    def warn(msg):
        warnings.append(msg)
        print("  ! " + msg)

    # 1) fetch
    raw_by_ch, new_by_ch, new_ids = {}, Counter(), set()
    for ch in channels:
        raw = load_raw(ch["key"])
        if not args.no_fetch:
            items = None
            if key and not api_dead:
                backfill = args.backfill or not state["backfilled"].get(ch["key"])
                try:
                    items, pages, playlist = sources.fetch_uploads(key, ch["id"], set(raw), since, backfill)
                    print(f"[{ch['key']}] API {playlist}: {len(items)} videos / {pages} pages{' (backfill)' if backfill else ''}")
                    if backfill:
                        state["backfilled"][ch["key"]] = now_iso()
                except sources.ApiError as e:
                    warn(f"{ch['name']}: YouTube API 오류 ({e.status} {e.reason}) - RSS로 대체")
                    if e.status in (400, 401, 403):
                        api_dead = True
            if items is None:
                try:
                    items = sources.fetch_rss(ch["id"])
                    print(f"[{ch['key']}] RSS: {len(items)} videos")
                except Exception as e:
                    warn(f"{ch['name']}: RSS 실패 ({e})")
                    items = []
            for it in items:
                old = raw.get(it["id"])
                if old is None:
                    raw[it["id"]] = {"t": it["t"], "p": it["p"]}
                    new_by_ch[ch["key"]] += 1
                    new_ids.add(it["id"])
                elif old["t"] != it["t"]:
                    old["t"] = it["t"]
            save_raw(ch["key"], raw)
        raw_by_ch[ch["key"]] = raw

    # 2) rankings (keep the previous list if the source is down)
    rankings = read_json(DATA / "rankings.json", {})
    if not args.no_fetch:
        fresh = sources.fetch_rankings(log=print)
        for tour in ("atp", "wta"):
            if tour in fresh:
                rankings[tour] = fresh[tour]
            else:
                warn(f"{tour.upper()} 랭킹을 가져오지 못해 이전 값을 유지")
        write_json(DATA / "rankings.json", rankings)

    # 3) classify (+ durations for accepted videos, then classify again so 'full match' can use them)
    clf, videos, stats, rejects = run_classifier(raw_by_ch, channels, rankings)
    if key and not api_dead and not args.no_fetch:
        missing = [v for v in videos if "dur" not in v]
        if missing:
            try:
                durs = sources.fetch_durations(key, [v["id"] for v in missing])
                touched = set()
                for v in missing:
                    rec = raw_by_ch[v["ch"]][v["id"]]
                    if v["id"] in durs:
                        rec["d"] = durs[v["id"]]
                    else:
                        rec["x"] = 1  # deleted / private
                    touched.add(v["ch"])
                for ck in touched:
                    save_raw(ck, raw_by_ch[ck])
                clf, videos, stats, rejects = run_classifier(raw_by_ch, channels, rankings)
            except sources.ApiError as e:
                warn(f"영상 길이 조회 실패 ({e.status} {e.reason})")

    # view counts of every kept video, refreshed each run; the last known count stays if the API fails
    views = read_json(DATA / "views.json", {})
    if key and not api_dead and not args.no_fetch:
        try:
            fresh = sources.fetch_views(key, [v["id"] for v in videos])
            views.update({vid: round_views(n) for vid, n in fresh.items()})
            print(f"views: {len(fresh)} / {len(videos)} videos")
        except sources.ApiError as e:
            warn(f"조회수 조회 실패 ({e.status} {e.reason}) - 이전 값을 유지")
    views = {v["id"]: views[v["id"]] for v in videos if v["id"] in views}
    write_records(DATA / "views.json", dict(sorted(views.items())))
    for v in videos:
        if v["id"] in views:
            v["vw"] = views[v["id"]]

    # 4) outputs
    reg = clf.registry
    used_players, used_tn = set(), set()
    for v in videos:
        used_players.update(v.get("a", []))
        used_players.update(v.get("b", []))
        if v.get("tn"):
            used_tn.add(v["tn"])

    top5 = {}
    for tour in ("atp", "wta"):
        rows = []
        for r in rankings.get(tour, {}).get("list", [])[:5]:
            full = f'{r["first"]} {r["last"]}'.strip()
            pid = reg.full.get(name_key(full)) or reg.add(full, tour=tour, first=r["first"], last=r["last"], rank=r["rank"], src="ranking")
            rows.append({"rank": r["rank"], "id": pid})
            used_players.add(pid)
        top5[tour] = rows

    shorts = {pid: (reg.p[pid]["short"] or reg.p[pid]["last"] or reg.p[pid]["name"]) for pid in used_players}
    groups = defaultdict(list)
    for pid, s in shorts.items():
        groups[(fold(s), reg.p[pid]["tour"])].append(pid)
    for pids in groups.values():
        if len(pids) > 1:
            for pid in pids:
                first = reg.p[pid]["first"]
                if first and "." not in shorts[pid]:
                    shorts[pid] = f"{first[0]}. {shorts[pid]}"
    players = {}
    for pid in sorted(used_players):
        e = reg.p[pid]
        p = {"n": e["name"], "s": shorts[pid]}
        if e["tour"]:
            p["t"] = e["tour"]
        if e["ko"]:
            p["ko"] = e["ko"]
        if e["rank"]:
            p["r"] = e["rank"]
        players[pid] = p

    tournaments = {}
    for i, t in enumerate(clf.tournaments.items):
        if t["id"] not in used_tn:
            continue
        d = {"n": t["name"], "s": t["surface"], "al": t["aliases"], "o": i}
        for k_src, k_dst in (("atp", "atp"), ("wta", "wta"), ("surface_atp", "sa"), ("surface_wta", "sw")):
            if t.get(k_src):
                d[k_dst] = t[k_src]
        tournaments[t["id"]] = d

    payload = {
        "channels": {c["key"]: c["name"] for c in channels},
        "players": players,
        "tournaments": tournaments,
        "videos": videos,
    }
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    version = hashlib.sha1(body.encode("utf-8")).hexdigest()[:12]

    prev_ids = {v["id"] for v in read_json(OUT / "videos.json", {}).get("videos", [])}
    meta_prev = read_json(OUT / "meta.json", {})
    # "new" = uploads first seen in this run and published lately; old videos that only pass after a rule
    # change, or older uploads found by a back-fill, are not news
    news_from = ""
    if prev_run:
        news_from = (datetime.fromisoformat(prev_run.replace("Z", "+00:00")) - timedelta(days=NEWS_MARGIN_DAYS)) \
            .strftime("%Y-%m-%dT%H:%M:%SZ")
    first_seen = [v for v in videos if v["id"] not in prev_ids and (not prev_ids or v["id"] in new_ids)]
    added = [v for v in first_seen if not prev_ids or v["at"] >= news_from]
    older = len(first_seen) - len(added)
    run_at = now_iso()
    entry = {"at": run_at, "n": len(added)}
    if not prev_ids:
        entry["mode"] = "initial"
    elif args.backfill or older:
        entry["mode"] = "backfill"
    if older and prev_ids:
        entry["old"] = older
    if added and prev_ids:
        entry["ids"] = [v["id"] for v in added[:UPDATE_ID_LIMIT]]
    updates = [entry] + meta_prev.get("updates", [])

    write_text(OUT / "videos.json", body + "\n")
    write_latest(payload)
    n_added = len(added)
    source = "YouTube Data API" if key and not api_dead else "RSS"
    if args.no_fetch and meta_prev.get("updated"):
        # re-classification only: keep the last real update time and its news list
        run_at, n_added, updates = meta_prev["updated"], meta_prev.get("added", 0), meta_prev.get("updates", [])
        source = meta_prev.get("source", source)
    meta = {
        "updated": run_at,
        "added": n_added,
        "total": len(videos),
        "version": version,
        "source": source,
        "warnings": warnings,
        "updates": updates[:KEEP_UPDATES],
        "top5": top5,
        "rankings": {t: rankings.get(t, {}).get("updated", "") for t in ("atp", "wta")},
    }
    write_json(OUT / "meta.json", meta)

    state["since"] = since
    state["last_run"] = run_at
    write_json(DATA / "state.json", state)

    per_ch = defaultdict(dict)
    for (ck, reason), n in sorted(stats.items()):
        per_ch[ck][reason] = n
    no_tn = [{"id": v["id"], "t": v["t"]} for v in videos if v["k"] == "m" and not v.get("tn")][:300]
    write_json(DATA / "report.json", {
        "generated": run_at,
        "per_channel": per_ch,
        "learned_players": sorted(clf.learned.values()),
        "accepted_without_tournament": no_tn,
        "rejected_samples": rejects,
    })

    print(f"done: {len(videos)} videos ({len(added)} new) in {time.time() - t0:.1f}s; "
          f"fetched new raw: {dict(new_by_ch)}; learned players: {len(clf.learned)}")
    for w in warnings:
        print("warning:", w)


if __name__ == "__main__":
    main()
