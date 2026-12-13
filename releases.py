"""Search title metadata and hand user-selected releases to Windows."""

import json
import os
import re
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen


def fetch(url):
    req = Request(
        url, headers={"User-Agent": "Reelroom/1.0", "Accept": "application/json"}
    )
    with urlopen(req, timeout=12) as response:
        return json.loads(response.read(6_000_000))


def title_search(kind, query):
    query = str(query).strip()
    if kind not in ("movie", "series") or not 1 <= len(query) <= 200:
        raise ValueError("Choose Movies or TV series and enter a title.")
    data = fetch(
        f"https://v3-cinemeta.strem.io/catalog/{kind}/top/search={quote(query, safe='')}.json"
    )
    return [
        {
            "id": v["id"],
            "title": v.get("name", ""),
            "year": v.get("releaseInfo") or v.get("year", ""),
        }
        for v in data["metas"]
        if re.fullmatch(r"tt\d+", v.get("id", ""))
    ]


def episode_list(imdb):
    meta = fetch(f"https://v3-cinemeta.strem.io/meta/series/{imdb}.json")["meta"]
    episodes = []
    for v in meta.get("videos", []):
        hit = re.fullmatch(imdb + r":(\d+):(\d+)", v.get("id", ""))
        if hit:
            episodes.append(
                {
                    "season": int(hit[1]),
                    "episode": int(hit[2]),
                    "title": v.get("title", ""),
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
                for k in ("type", "video_codec", "audio_channels", "size")
                if t.get(k)
            ),
            provider="YTS",
        )
        for m in data["data"].get("movies", [])
        if m.get("imdb_code") == imdb
        for t in m.get("torrents", [])
    ]


def indexed(kind, key):
    data = fetch(
        f"https://torrentio.strem.fun/providers=yts,torrentgalaxy/stream/{kind}/{key}.json"
    )
    rows = []
    for stream in data["streams"]:
        lines = stream.get("title", "").splitlines()
        if not lines:
            continue
        source = re.search(r"⚙\ufe0f?\s*(YTS|TorrentGalaxy)\b", lines[-1], re.I)
        if not source:
            continue
        rows.append(
            dict(
                hash=stream.get("infoHash"),
                index=stream.get("fileIdx") if kind == "series" else None,
                quality=stream.get("name", "").split("\n")[-1] or "Unknown quality",
                name=lines[0],
                detail=" · ".join(lines[1:-1] + [lines[-1][: source.start()].strip()]),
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
    if route == "release-open":
        try:
            os.startfile(magnet(data))
        except OSError as exc:
            raise ValueError(
                "Choose a default torrent app for magnet links in Windows Settings."
            ) from exc
        return {}
    try:
        if route == "release-search":
            return {"titles": title_search(data.get("kind"), data.get("query", ""))}
        imdb = str(data.get("id", ""))
        if not re.fullmatch(r"tt\d{4,12}", imdb):
            raise ValueError("Select a title first.")
        if route == "release-episodes":
            return {"episodes": episode_list(imdb)}
        return options(data.get("kind"), imdb, str(data.get("episode", "")))
    except (OSError, KeyError, json.JSONDecodeError) as exc:
        raise ValueError(
            "The title catalogue is unavailable. Try again shortly."
        ) from exc
