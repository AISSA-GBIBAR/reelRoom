"""Title metadata for the library. Only look up IDs from the local catalogue."""
from concurrent.futures import ThreadPoolExecutor
from html import unescape
import json
import os
import re
import time

from backend import library as lib


def people(rows, limit=6):
    if isinstance(rows, dict):
        rows = [rows]
    return list(dict.fromkeys(r["name"] for r in rows or []
                              if isinstance(r, dict) and r.get("name")))[:limit]


def imdb_details(iid):
    if not re.fullmatch(r"tt\d+", iid):
        return {}
    page = lib.fetch(f"https://www.imdb.com/title/{iid}/").decode("utf8", "replace")
    for block in re.findall(r"""<script[^>]*type=["']application/ld\+json["'][^>]*>(.*?)</script>""", page, re.S | re.I):
        try:
            obj = json.loads(block)
        except ValueError:
            continue
        if not isinstance(obj, dict) or obj.get("@type") not in ("TVSeries", "Movie", "TVEpisode", "TVMiniSeries"):
            continue
        if re.search(r"tt\d+", obj.get("url") or "") and f"/{iid}/" not in obj["url"]:
            continue
        genres = obj.get("genre") or []
        trailer = obj.get("trailer") or {}
        url = trailer.get("url", "") if isinstance(trailer, dict) else ""
        trailer_id = re.search(r"/video/(vi\d+)", url or "")
        return dict(overview=unescape(obj.get("description") or ""),
                    date=obj.get("datePublished"), certificate=obj.get("contentRating"),
                    genres=[genres] if isinstance(genres, str) else genres,
                    directors=people(obj.get("director")), cast=people(obj.get("actor")),
                    imdbTrailer=trailer_id[1] if trailer_id else None)
    return {}


def tmdb_details(route, key):
    series = route.startswith("tv/") and "/episode/" not in route
    credits_key = "aggregate_credits" if series else "credits"
    info = lib.tmdb(route, key, append_to_response=credits_key + ",videos")
    credits = info.get(credits_key) or {}
    crew = credits.get("crew") or info.get("crew") or []
    directors = [p for p in crew if p.get("job") == "Director" or
                 any(j.get("job") == "Director" for j in p.get("jobs", []))]
    videos = [v for v in (info.get("videos") or {}).get("results", [])
              if v.get("type") == "Trailer" and v.get("site") == "YouTube"
              and re.fullmatch(r"[\w-]{11}", v.get("key") or "")]
    videos.sort(key=lambda v: (not v.get("official"), "official trailer" not in v.get("name","").lower()))
    return dict(overview=info.get("overview"), runtime=info.get("runtime"),
                genres=people(info.get("genres")), creators=people(info.get("created_by")),
                directors=people(directors, 3), cast=people(credits.get("cast")),
                date=info.get("release_date") or info.get("air_date") or info.get("first_air_date"),
                status=info.get("status"), seasons=info.get("number_of_seasons"),
                countries=people(info.get("production_countries")),
                trailers=[dict(key=v["key"], name=v.get("name") or "Trailer") for v in videos[:3]])


def safe_lookup(fn, *args):
    try:
        return {k: v for k, v in fn(*args).items() if v}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return {}


def title_details(video_id, group):
    v = next((row for row in lib.items(catalog=True) if row["id"] == video_id), None)
    if not v or v["kind"] == lib.KINDS[2]:
        return {}
    series = v["kind"] == lib.KINDS[1]
    parent = v.get("seriesImdb" if series else "imdb") or {}
    iid = ((v.get("imdb") if series and not group else parent) or {}).get("id") or ""
    route = ""
    if parent.get("tmdb"):
        route = ("tv/" if series else "movie/") + str(int(parent["tmdb"]))
        if series and not group:
            route += f"/season/{v['season']}/episode/{v['episode']}"
    if not route and not iid:
        return {}
    cache_key = "credits/" + route + "/" + iid
    with lib.db() as c:
        c.execute("create table if not exists descriptions(route text primary key, data text, updated real)")
        row = c.execute("select data,updated from descriptions where route=?", (cache_key,)).fetchone()
        old = c.execute("select data from descriptions where route=?", (route,)).fetchone()
    key = lib.settings().get("key") or os.getenv("TMDB_API_KEY")
    cached = json.loads(row[0] if row else old[0] if old else "{}")
    if not key or (row and time.time() - row[1] < 86400 * 30):
        return cached
    with ThreadPoolExecutor(max_workers=2) as pool:
        imdb = pool.submit(safe_lookup, imdb_details, iid)
        tmdb = safe_lookup(tmdb_details, route, key) if route else {}
        primary = imdb.result()
    if not primary and not tmdb:
        return cached
    data = cached | tmdb | primary
    data["sources"] = [name for name, found in (("IMDb", primary), ("TMDB", tmdb)) if found]
    with lib.db() as c:
        c.execute("insert or replace into descriptions values(?,?,?)", (cache_key, json.dumps(data), time.time()))
    return data
