"""Daily discovery shelves. Each shelf retains its last successful update."""

from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import gzip
import heapq
import json
import logging
import re
import time
from urllib.request import urlopen

from backend import library as lib

LIMIT = 12
DAY = 86400
SECTIONS = ("trending", "recent", "movies", "series")


def saved():
    with lib.db() as conn:
        return {
            row["section"]: json.loads(row["data"]) | {"updated": row["updated"]}
            for row in conn.execute("select * from discovery")
        }


def store(section, source, entries):
    if not entries:
        return
    with lib.db() as conn:
        conn.execute(
            "insert or replace into discovery values(?,?,?)",
            (section, time.time(), json.dumps({"source": source, "entries": entries})),
        )


def public_chart(path):
    """Read the chart when IMDb publishes its structured item list."""
    from html import unescape

    page = lib.fetch("https://www.imdb.com/" + path).decode("utf-8", errors="replace")
    for block in re.findall(
        r'<script\b[^>]*type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
        page,
        re.I | re.S,
    ):
        data = json.loads(block)
        if not isinstance(data, dict):
            continue
        entries = []
        for record in data.get("itemListElement", []):
            item = record.get("item", record)
            iid = re.search(r"/title/(tt\d+)", item.get("url", ""))
            if iid and item.get("name"):
                entries.append(
                    dict(
                        id=iid[1],
                        title=unescape(item["name"]),
                        date=item.get("datePublished", ""),
                        kind=(
                            "TV Series" if item.get("@type") == "TVSeries" else "Movie"
                        ),
                    )
                )
        if entries:
            return entries[:LIMIT]
    return []


def catalog_title(row, kind):
    return dict(
        title=row.get("title") or row.get("name"),
        kind="Movie" if kind == "movie" else "TV Series",
        date=row.get("release_date") or row.get("first_air_date") or "",
        poster=row.get("poster_path"),
        tmdb=row["id"],
    )


def tmdb_cards(section, key):
    today = date.today()
    if section == "trending":
        results = lib.tmdb("trending/all/week", key)["results"]
        return [
            catalog_title(r, r["media_type"])
            for r in results
            if r["media_type"] in ("movie", "tv")
        ][:LIMIT]
    start = (today - timedelta(days=30)).isoformat()
    found = []
    for kind, field in (("movie", "primary_release_date"), ("tv", "first_air_date")):
        rows = lib.tmdb(
            "discover/" + kind,
            key,
            **{
                field + ".gte": start,
                field + ".lte": today.isoformat(),
                "sort_by": "popularity.desc",
                "include_adult": "false",
            },
        )["results"]
        found.extend(catalog_title(r, kind) for r in rows[: LIMIT // 2])
    return sorted(
        [r for r in found if start <= r["date"] <= today.isoformat()],
        key=lambda r: r["date"],
        reverse=True,
    )


def imdb_top(snapshot):
    # Only retain IDs with a chance of placing on either shelf. Read the title
    # file as a stream so the full IMDb catalogue never occupies the database.
    eligible = {}
    with gzip.open(snapshot, "rb") as stream:
        next(stream)
        for line in stream:
            iid, rating, votes = line.strip().split(b"\t")
            if int(votes) >= 25000 and float(rating) >= 8.0:
                eligible[iid] = (float(rating), int(votes))
    ranked = {"movies": [], "series": []}
    with urlopen(
        "https://datasets.imdbws.com/title.basics.tsv.gz", timeout=40
    ) as response, gzip.GzipFile(fileobj=response) as stream:
        for line in stream:
            iid, _, rest = line.partition(b"\t")
            if iid not in eligible:
                continue
            kind, title, _, adult, year, *_ = rest.decode("utf-8").split("\t")
            if adult != "0" or kind not in ("movie", "tvSeries", "tvMiniSeries"):
                continue
            group = "movies" if kind == "movie" else "series"
            score, votes = eligible[iid]
            ranked[group].append(
                (
                    score,
                    votes,
                    dict(
                        id=iid.decode(),
                        title=title,
                        date=year,
                        kind="Movie" if group == "movies" else "TV Series",
                    ),
                )
            )
    return {
        k: [
            entry
            for _, _, entry in sorted(rows, key=lambda x: (-x[0], -x[1], x[2]["id"]))[
                :LIMIT
            ]
        ]
        for k, rows in ranked.items()
    }


def trending_by_votes(snapshot, key):
    """Follow recent growth in IMDb votes when two daily snapshots are available."""
    previous = lib.HOME / "previous-ratings.tsv.gz"
    if not previous.exists() or not snapshot.exists():
        return []
    age = snapshot.stat().st_mtime - previous.stat().st_mtime
    if not 0.75 * DAY <= age <= 8 * DAY:
        return []
    with gzip.open(previous, "rb") as stream:
        next(stream)
        prior = {
            iid: int(count) for iid, _, count in (line.split(b"\t") for line in stream)
        }

    def gains(stream):
        for line in stream:
            iid, _, count = line.split(b"\t")
            gain = int(count) - prior.get(iid, 0)
            if gain > 0:
                yield gain, iid.decode()

    with gzip.open(snapshot, "rb") as stream:
        next(stream)
        candidates = heapq.nlargest(60, gains(stream))
    entries = []
    for _, iid in candidates:
        matches = lib.tmdb("find/" + iid, key, external_source="imdb_id")
        for kind in ("movie", "tv"):
            hits = matches.get(kind + "_results", [])
            if hits and not hits[0].get("adult"):
                entries.append(catalog_title(hits[0], kind) | {"id": iid})
                break
        if len(entries) >= LIMIT:
            break
    return entries


def enrich_card(card, key, artwork):
    entry = dict(card)
    iid = entry.get("id", "")
    try:
        if not iid:
            kind = "movie" if entry["kind"] == "Movie" else "tv"
            iid = (
                lib.tmdb(f"{kind}/{entry['tmdb']}/external_ids", key).get("imdb_id")
                or ""
            )
        if not re.fullmatch(r"tt[0-9]+", iid):
            return None
        entry["id"] = iid
        entry["art"] = artwork.get(iid, "")
        if not entry["art"]:
            poster = entry.get("poster")
            if not poster:
                matches = lib.tmdb("find/" + iid, key, external_source="imdb_id")
                hits = matches.get("movie_results", []) + matches.get("tv_results", [])
                if hits:
                    poster = hits[0].get("poster_path")
            if poster:
                entry["art"] = lib.poster_for({"poster_path": poster})
    except (ValueError, OSError):
        if not iid:
            return None
    return entry


def backfill_votes():
    snapshot = lib.HOME / "title.ratings.tsv.gz"
    old = saved()
    missing = {
        e["id"] for row in old.values() for e in row["entries"] if "votes" not in e
    }
    if not missing or not snapshot.is_file():
        return
    votes = {}
    with gzip.open(snapshot, "rt", encoding="utf-8") as stream:
        next(stream, None)
        for line in stream:
            iid, _, count = line.split("\t")
            if iid in missing:
                votes[iid] = int(count)
    with lib.db() as c:
        for section, row in old.items():
            if any("votes" not in e for e in row["entries"]):
                for e in row["entries"]:
                    e.setdefault("votes", votes.get(e["id"]))
                checked = row.pop("updated")
                c.execute(
                    "update discovery set data=? where section=? and updated=?",
                    (json.dumps(row), section, checked),
                )


def refresh(key):
    backfill_votes()
    if not key:
        return
    old = saved()
    due = {
        s
        for s in SECTIONS
        if time.time() - old.get(s, {}).get("updated", 0)
        >= DAY * (7 if s in ("movies", "series") else 1)
    }
    if not due:
        return
    snapshot = lib.HOME / "title.ratings.tsv.gz"
    if not snapshot.exists():
        lib.refresh_scores(for_discovery=True)
    artwork = {
        e["id"]: e["art"]
        for row in old.values()
        for e in row["entries"]
        if e.get("art")
    }
    for v in lib.items():
        info = v["seriesImdb"] or v["imdb"]
        if info and v["poster"]:
            artwork[info["id"]] = v["poster"]
    candidates = {}
    today = date.today()
    start = today - timedelta(days=30)
    recent_path = f"search/title/?title_type=feature,tv_series,tv_miniseries&release_date={start},{today}&sort=moviemeter,asc"
    for section, path in (
        ("trending", "chart/moviemeter/"),
        ("recent", recent_path),
        ("movies", "chart/top/"),
        ("series", "chart/toptv/"),
    ):
        if section not in due:
            continue
        try:
            entries = public_chart(path)
            if entries and section == "trending":
                shows = public_chart("chart/tvmeter/")
                entries = (
                    [v for pair in zip(entries, shows) for v in pair][:LIMIT]
                    if shows
                    else []
                )
            if section == "recent":
                entries = [
                    e
                    for e in entries
                    if start.isoformat() <= e["date"] <= today.isoformat()
                ]
            if entries:
                candidates[section] = (
                    (
                        "IMDb releases · past 30 days"
                        if section == "recent"
                        else "IMDb chart"
                    ),
                    entries,
                )
        except (ValueError, OSError):
            pass
    for section in ("trending", "recent"):
        if section in due and section not in candidates:
            try:
                if section == "trending":
                    growing = trending_by_votes(snapshot, key)
                    if growing:
                        candidates[section] = ("IMDb · recent vote growth", growing)
                        continue
                candidates[section] = (
                    (
                        "TMDB weekly trends"
                        if section == "trending"
                        else "TMDB premieres · past 30 days"
                    ),
                    tmdb_cards(section, key),
                )
            except (ValueError, OSError):
                pass
    if (
        any(s in due and s not in candidates for s in ("movies", "series"))
        and snapshot.exists()
    ):
        try:
            for section, entries in imdb_top(snapshot).items():
                if section in due and section not in candidates:
                    candidates[section] = ("IMDb ratings · 25,000+ votes", entries)
        except (OSError, ValueError, EOFError):
            logging.warning("IMDb top titles unavailable")
    populated = {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        for section, (source, rows) in candidates.items():
            entries = [
                e
                for e in pool.map(lambda row: enrich_card(row, key, artwork), rows)
                if e
            ]
            populated[section] = (source, entries)
    by_id = {e["id"] for _, rows in populated.values() for e in rows}
    scores = {}
    if snapshot.exists():
        with gzip.open(snapshot, "rt", encoding="utf8") as stream:
            next(stream)
            for line in stream:
                iid, value, votes = line.split("\t")
                if iid in by_id:
                    scores[iid] = (float(value), int(votes))
    for section, (source, rows) in populated.items():
        for e in rows:
            e["score"], e["votes"] = scores.get(e["id"], (None, None))
        store(section, source, rows)
