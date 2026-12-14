"""Search title metadata and hand user-selected releases to Windows."""

import json
import gzip
import hashlib
import bencodepy
import os
import re
import time
from functools import lru_cache
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen
from backend import library as lib


def fetch(url):
    req = Request(
        url, headers={"User-Agent": "Reelroom/1.0", "Accept": "application/json"}
    )
    with urlopen(req, timeout=12) as response:
        return json.loads(response.read(6_000_000))


@lru_cache(maxsize=64)
def catalogue(kind, selector, hour):
    data = fetch(f"https://v3-cinemeta.strem.io/catalog/{kind}/top/{selector}.json")
    return [
        dict(id=v["id"], title=v.get("name", ""), year=v.get("releaseInfo") or v.get("year", ""))
        for v in data["metas"] if re.fullmatch(r"tt\d+", v.get("id", ""))
    ]


def title_search(kind, query, hints=False):
    query = str(query).strip()
    if kind not in ("movie", "series") or not 1 <= len(query) <= 200:
        raise ValueError("Choose Movies or TV series and enter a title.")
    titles = catalogue(kind, "search=" + quote(query, safe=""), int(time.time() // 3600))
    if hints:
        return titles[:7]
    return rated(titles)


def rated(entries):
    titles = [dict(v) for v in entries]
    wanted = {}
    for v in titles:
        wanted.setdefault(v["id"].encode(), []).append(v)
    snapshot = lib.HOME / "title.ratings.tsv.gz"
    try:
        if wanted and not snapshot.is_file():
            lib.refresh_scores(for_discovery=True)
        if wanted:
            with gzip.open(snapshot, "rb") as stream:
                for line in stream:
                    imdb, _, rest = line.partition(b"\t")
                    matches = wanted.pop(imdb, None)
                    if matches:
                        score, votes = rest.split()
                        for title in matches:
                            title.update(score=float(score), votes=int(votes))
                        if not wanted:
                            break
    except (OSError, EOFError, ValueError):
        pass
    return titles


@lru_cache(maxsize=18)
def browse(genre, hour):
    if genre not in ("Action", "Drama", "Comedy", "Thriller", "Crime", "Horror", "Animation", "Adventure", "Romance"):
        raise ValueError("Choose a genre.")
    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = {kind: pool.submit(catalogue, kind, "genre=" + genre, hour)
                for kind in ("movie", "series")}
        entries = [dict(v, kind=kind) for kind, job in jobs.items() for v in job.result()]
    ranked = rated(entries)
    return {kind: sorted((v for v in ranked if v["kind"] == kind),
                         key=lambda v: (v.get("score", 0), v.get("votes", 0)), reverse=True)[:12]
            for kind in jobs}


@lru_cache(maxsize=64)
def poster(imdb):
    data = lib.fetch(f"https://images.metahub.space/poster/small/{imdb}/img")
    return (lib.ART / lib.save_image(data)).read_bytes()


@lru_cache(maxsize=96)
def order_art(path):
    return (lib.ART / lib.save_image(lib.fetch("https://image.tmdb.org/t/p/w500/" + path))).read_bytes()


@lru_cache(maxsize=64)
def watch_order(kind, imdb, day):
    """Use the selected IMDb identity, never a shared title prefix."""
    key = lib.settings().get("key") or os.getenv("TMDB_API_KEY")
    if not key or kind not in ("movie", "series"):
        return []
    route = "movie" if kind == "movie" else "tv"
    matches = lib.tmdb("find/" + imdb, key, external_source="imdb_id")[route + "_results"]
    if not matches:
        return []
    data = lib.tmdb(f"{route}/{int(matches[0]['id'])}", key)
    if kind == "series":
        return [dict(id=imdb, title=f"Season {s['season_number']}", sn=s["season_number"],
                     year=(s.get("air_date") or "")[:4], image=s.get("poster_path"))
                for s in sorted(data.get("seasons", []), key=lambda x: x["season_number"])
                if s["season_number"] > 0 and s.get("episode_count")]

    family = data.get("belongs_to_collection")
    if not family:
        return []
    # TMDB sometimes lists the original films and their prequels separately.
    def family_name(name):
        return re.sub(r"\s+(?:(?:prequel|sequel)s?\s+)?collection$", "", name, flags=re.I)
    root = family_name(family["name"])
    ids = {int(family["id"])}
    try:
        related = lib.tmdb("search/collection", key, query=root)["results"]
        ids.update(int(f["id"]) for f in related if family_name(f["name"]).casefold() == root.casefold())
    except (OSError, ValueError, KeyError):
        pass
    films = {}
    for cid in ids:
        for film in lib.tmdb(f"collection/{cid}", key)["parts"]:
            films[film["id"]] = film
    parts = films.values()
    parts = sorted((p for p in parts if p.get("release_date")), key=lambda p: p["release_date"])

    def resolve(p):
        try:
            iid = lib.tmdb(f"movie/{int(p['id'])}/external_ids", key).get("imdb_id")
            if re.fullmatch(r"tt\d{4,12}", iid or ""):
                return dict(id=iid, title=p["title"], year=p["release_date"][:4],
                            image=p.get("poster_path"), upcoming=p["release_date"] > day)
        except (OSError, ValueError, KeyError):
            return None

    with ThreadPoolExecutor(max_workers=4) as pool:
        return [part for part in pool.map(resolve, parts) if part]


def episode_list(imdb):
    meta = fetch(f"https://v3-cinemeta.strem.io/meta/series/{imdb}.json")["meta"]
    episodes = []
    for v in meta.get("videos", []):
        hit = re.fullmatch(imdb + r":(\d+):(\d+)", v.get("id", ""))
        if hit and int(hit[1]) > 0 and int(hit[2]) > 0:
            episodes.append(
                {
                    "season": int(hit[1]),
                    "episode": int(hit[2]),
                    "title": v.get("title") or v.get("name") or "",
                }
            )
    return sorted(episodes, key=lambda v: (v["season"], v["episode"]))


def yts(imdb):
    data = fetch(
        "https://movies-api.accel.li/api/v2/list_movies.json?"
        + urlencode({"query_term": imdb})
    )
    if data.get("status") != "ok":
        raise ValueError("YTS search unavailable")
    return [
        dict(
            hash=t.get("hash"),
            quality=t.get("quality") or "Unknown quality",
            name=m["title"],
            detail=" · ".join(
                str(t[k])
                for k in ("type", "video_codec", "audio_channels")
                if t.get(k)
            ),
            provider="YTS",
            size=t.get("size"),
            bytes=t.get("size_bytes"),
            language=m.get("language"),
            audio=t.get("audio_channels"),
            seeds=t.get("seeds"),
            peers=t.get("peers"),
            uploaded=t.get("date_uploaded_unix") or t.get("date_uploaded"),
        )
        for m in data["data"].get("movies", [])
        if m.get("imdb_code") == imdb
        for t in m.get("torrents", [])
    ]


def episode_scope(name):
    """Read the uploader's release label. A file index alone says nothing about coverage."""
    label = name.replace(".", " ").replace("_", " ")
    if re.search(r"\b(complete series|series complete|all (?:\d+ )?seasons|entire series)\b", label, re.I):
        return "Complete series (release label)"
    seasons = re.search(r"\b(?:seasons?\s*|S)(\d{1,2})\s*[-–]\s*(?:S(?:eason)?\s*)?(\d{1,2})\b", label, re.I)
    if seasons:
        return f"Season pack · Seasons {int(seasons[1])}–{int(seasons[2])}"
    if re.search(r"\bS\d{1,2}E\d{1,3}(?:[- ]?E\d{1,3}|-\d{1,3})\b", label, re.I):
        return "Multiple episodes"
    if re.search(r"\bS\d{1,2}[ .-]*E\d{1,3}\b|\b\d{1,2}x\d{1,3}\b|\bepisode\s*\d+", label, re.I):
        return "Individual episode"
    season = re.search(r"\b(?:season\s*|S)(\d{1,2})\b", label, re.I)
    if season:
        return f"Season {int(season[1])} pack (release label)"
    return "Episode coverage unlisted"


def indexed(kind, key):
    providers = "" if kind == "series" else "providers=yts,torrentgalaxy/"
    data = fetch(f"https://torrentio.strem.fun/{providers}stream/{kind}/{key}.json")
    rows = []
    for stream in data["streams"]:
        lines = stream.get("title", "").splitlines()
        if not lines:
            continue
        stats = next((line for line in lines if "⚙" in line), "")
        source = re.search(r"⚙\ufe0f?\s*([\w.-]+)", stats)
        if not source:
            continue
        seeds = re.search(r"👤\s*([\d,]+)", stats)
        size = re.search(r"💾\s*([\d.,]+\s*[KMGT]?i?B)\b", stats, re.I)
        rows.append(
            dict(
                hash=stream.get("infoHash"),
                index=stream.get("fileIdx") if kind == "series" else None,
                quality=stream.get("name", "").split("\n")[-1] or "Unknown quality",
                name=lines[0],
                detail=" · ".join(line for line in lines[1:] if line != stats),
                size=size[1] if size else None,
                seeds=int(seeds[1].replace(",", "")) if seeds else None,
                scope=episode_scope(lines[0]) if kind == "series" else None,
                provider=source[1] + " index",
            )
        )
    return rows


def options(kind, imdb, episode):
    if kind not in ("movie", "series"):
        raise ValueError("Unknown title type.")
    if kind == "series" and not re.fullmatch(r"\d{1,5}:\d{1,5}", episode):
        raise ValueError("Select an episode.")
    key = imdb if kind == "movie" else f"{imdb}:{episode}"
    results, errors = {}, []
    with ThreadPoolExecutor(max_workers=2) as pool:
        sources = {}
        if kind == "movie":
            sources["YTS"] = pool.submit(yts, imdb)
        sources["Release index"] = pool.submit(indexed, kind, key)
        for label, job in sources.items():
            try:
                for row in job.result():
                    hash_id = str(row.get("hash", "")).lower()
                    if re.fullmatch("[0-9a-f]{40}", hash_id):
                        results.setdefault((hash_id, row.get("index")), row)
            except (OSError, ValueError, KeyError, TypeError):
                errors.append(label + " is unavailable.")
    return {"releases": list(results.values()), "notice": " ".join(errors)}


@lru_cache(maxsize=80)
def file_manifest(digest):
    if not re.fullmatch("[0-9a-f]{40}", digest):
        raise ValueError("Invalid release hash.")
    req = Request(f"https://itorrents.org/torrent/{digest.upper()}.torrent",
                  headers={"User-Agent": "Reelroom/1.0"})
    try:
        with urlopen(req, timeout=10) as response:
            raw = response.read(8_000_001)
        if len(raw) > 8_000_000 or not raw.startswith(b"d"):
            raise ValueError()
        info = bencodepy.decode(raw)[b"info"]
        if hashlib.sha1(bencodepy.encode(info)).hexdigest() != digest:
            raise ValueError()
        files = []
        for entry in info.get(b"files", [info]):
            parts = entry.get(b"path.utf-8") or entry.get(b"path") or [info[b"name"]]
            name = "/".join(part.decode("utf8", "replace") for part in parts)
            files.append(dict(name=name, bytes=int(entry[b"length"])))
        return {"files": files, "bytes": sum(f["bytes"] for f in files)}
    except (OSError, ValueError, KeyError, TypeError, IndexError, AttributeError,
            RecursionError, bencodepy.DecodingError) as exc:
        raise ValueError("A verified file list is unavailable for this magnet.") from exc


def magnet(data):
    digest = str(data.get("hash", ""))
    if not re.fullmatch("[0-9a-fA-F]{40}", digest):
        raise ValueError("Invalid release hash.")
    params = {
        "xt": "urn:btih:" + digest,
        "dn": str(data.get("name", ""))[:300],
        "tr": "udp://tracker.opentrackr.org:1337/announce",
    }
    index = data.get("index")
    if type(index) is int and 0 <= index < 100000:
        params["so"] = str(index)
    return "magnet:?" + urlencode(params, safe=":")


def action(route, data):
    if route == "release-files":
        return file_manifest(str(data.get("hash", "")).lower())
    if route == "release-open":
        try:
            os.startfile(magnet(data))
        except OSError as exc:
            raise ValueError(
                "Choose a default torrent app for magnet links in Windows Settings."
            ) from exc
        return {}
    try:
        if route == "release-browse":
            return browse(data.get("genre"), int(time.time() // 3600))
        if route in ("release-search", "release-hints"):
            return {"titles": title_search(data.get("kind"), data.get("query", ""), route == "release-hints")}
        imdb = str(data.get("id", ""))
        if not re.fullmatch(r"tt\d{4,12}", imdb):
            raise ValueError("Select a title first.")
        if route == "release-order":
            return {"parts": watch_order(data.get("kind"), imdb, time.strftime("%Y-%m-%d"))}
        if route == "release-episodes":
            return {"episodes": episode_list(imdb)}
        return options(data.get("kind"), imdb, str(data.get("episode", "")))
    except (OSError, KeyError, json.JSONDecodeError) as exc:
        raise ValueError(
            "The title catalogue is unavailable. Try again shortly."
        ) from exc
