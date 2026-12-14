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


def guides(items):
    ids = {v["seriesImdb"]["id"] for v in items if v.get("seriesImdb")}
    with lib.db() as c:
        scores = {iid: dict(score=score, votes=votes)
                  for iid, score, votes in c.execute("select imdb,score,votes from ratings")}
        return {iid: [ep | scores.get(ep["id"], {}) for ep in json.loads(data)]
                for iid, data in c.execute("select imdb,data from episode_guides") if iid in ids}


def episode_art(eid):
    """Cache IMDb artwork on first view. Only serve known guide episodes."""
    key = "imdb-still/" + eid
    with lib.db() as c:
        cached = c.execute("select file from covers where query=?", (key,)).fetchone()
        if cached and (lib.ART / cached[0]).is_file():
            return (lib.ART / cached[0]).read_bytes()
        match = next(((iid, ep) for iid, data in c.execute("select imdb,data from episode_guides")
                      for ep in json.loads(data) if ep["id"] == eid), None)
    if not match:
        raise ValueError("Unknown episode")
    iid, ep = match
    try:
        hits = json.loads(lib.fetch(f"https://v3.sg.media-imdb.com/suggestion/t/{eid}.json"))
        url = next((hit.get("i", {}).get("imageUrl", "") for hit in hits["d"]
                    if hit.get("id") == eid), "")
        if not re.fullmatch(r"https://m\.media-amazon\.com/images/M/[\w@.-]+\.jpg", url):
            raise ValueError("No IMDb still")
        name = lib.save_image(lib.fetch(url.replace("._V1_.jpg", "._V1_UX780_.jpg")))
    except (OSError, ValueError, KeyError, AttributeError):
        sn, en = ep["season"], ep["episode"]
        name = lib.save_image(lib.fetch(f"https://episodes.metahub.space/{iid}/{sn}/{en}/w780.jpg"))
    with lib.db() as c:
        c.execute("insert or replace into covers values(?,?)", (key, name))
    return (lib.ART / name).read_bytes()


def refresh_counts():
    """Index numbered IMDb episodes for the library, keeping previous guides offline."""
    items = lib.items(catalog=True)
    shows = {v["seriesImdb"]["id"]: v["seriesImdb"].get("tmdb")
             for v in items if v.get("seriesImdb")}
    with lib.db() as c:
        updated = dict(c.execute("select imdb,updated from episode_guides"))
    if all(time.time() - updated.get(iid, 0) < 7 * 86400 for iid in shows):
        return
    wanted = {iid.encode(): {} for iid in shows}
    with lib.urlopen("https://datasets.imdbws.com/title.episode.tsv.gz", timeout=30) as response, \
            lib.gzip.GzipFile(fileobj=response) as stream:
        for line in stream:
            fields = line.split(b"\t")
            if len(fields) != 4 or fields[1] not in wanted:
                continue
            eid, parent, sn, en = fields
            if sn.isdigit() and en.strip().isdigit() and int(sn) > 0 and int(en) > 0:
                wanted[parent][int(sn), int(en)] = eid.decode()
    key = lib.settings().get("key") or os.getenv("TMDB_API_KEY")
    previous = guides(items)
    for iid, tid in shows.items():
        episodes = wanted[iid.encode()]
        if not episodes:
            continue
        seasons = sorted({sn for sn, en in episodes})
        meta = {(ep["season"], ep["episode"]): {k: v for k, v in ep.items() if k not in ("score", "votes")}
                for ep in previous.get(iid, [])}
        if tid and key:
            for sn in seasons:
                info = safe_lookup(lib.tmdb, f"tv/{tid}/season/{sn}", key)
                for ep in info.get("episodes", []):
                    meta[sn, ep["episode_number"]] = dict(title=ep.get("name"), minutes=ep.get("runtime"),
                                                           aired=ep.get("air_date"))
        rows = [meta.get((sn, en), {}) | dict(season=sn, episode=en, id=eid)
                for (sn, en), eid in sorted(episodes.items())]
        with lib.db() as c:
            c.execute("insert or replace into episode_guides values(?,?,?)", (iid, json.dumps(rows), time.time()))
            c.execute("insert or replace into series_counts values(?,?,?,?)",
                      (iid,len(seasons),len(rows),time.time()))


    lib.refresh_scores()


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
                episodes=info.get("number_of_episodes"), countSource="TMDB" if series else None,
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
        counts = c.execute("select seasons,episodes from series_counts where imdb=?", (iid,)).fetchone() if series and group else None
    totals = dict(seasons=counts[0], episodes=counts[1], countSource="IMDb") if counts else {}
    key = lib.settings().get("key") or os.getenv("TMDB_API_KEY")
    cached = json.loads(row[0] if row else old[0] if old else "{}")
    needs_counts = series and group and not counts and not cached.get("countsChecked")
    if not key or (row and not needs_counts and time.time() - row[1] < 86400 * 30):
        return cached | totals
    with ThreadPoolExecutor(max_workers=2) as pool:
        imdb = pool.submit(safe_lookup, imdb_details, iid)
        tmdb = safe_lookup(tmdb_details, route, key) if route else {}
        primary = imdb.result()
    if not primary and not tmdb:
        return cached | totals
    data = cached | tmdb | primary
    if series and group:
        data["countsChecked"] = True
    data["sources"] = [name for name, found in (("IMDb", primary), ("TMDB", tmdb)) if found]
    with lib.db() as c:
        c.execute("insert or replace into descriptions values(?,?,?)", (cache_key, json.dumps(data), time.time()))
    return data | totals
