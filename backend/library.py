import os, re, json, sqlite3, threading, random, subprocess, hashlib, io, logging, time
import difflib, gzip, shutil, tempfile, unicodedata
from urllib.error import HTTPError
from pathlib import Path
from contextlib import contextmanager
from urllib.request import urlopen, Request
from urllib.parse import urlencode
from PIL import Image, ImageOps
import imageio_ffmpeg

HOME = Path(
    os.environ.get(
        "REELROOM_HOME", Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Reelroom"
    )
)
ART = HOME / "art"
ART.mkdir(parents=True, exist_ok=True)
EXT = set(
    ".mp4 .mkv .avi .mov .wmv .webm .m4v .mpg .mpeg .ts .mts .m2ts .flv .3gp .ogv .vob .divx .asf .mxf .m2v .f4v .ogm .rm .rmvb .3g2 .mpe .qt .dv .m2t .m1v .mpv .m2p .mod .tod .3gpp .3gpp2 .amv .nut .ivf .h264 .264 .avc .h265 .265 .hevc .av1 .y4m .wtv .fli .flc .vro".split()
)
KINDS = ["Movies", "TV Series", "Other Videos"]
lock = threading.RLock()
pending = threading.Event()
status = {"busy": False, "message": "Ready"}


@contextmanager
def db():
    c = sqlite3.connect(HOME / "library.db", timeout=20)
    c.row_factory = sqlite3.Row
    try:
        with c:
            yield c
    finally:
        c.close()


with db() as c:
    c.executescript("""PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS roots(path TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS videos(id INTEGER PRIMARY KEY AUTOINCREMENT,path TEXT UNIQUE,identity TEXT,stamp TEXT,meta TEXT,edits TEXT DEFAULT '{}',frame TEXT DEFAULT '',active INTEGER DEFAULT 1);
    CREATE INDEX IF NOT EXISTS identity_idx ON videos(identity);
    CREATE TABLE IF NOT EXISTS covers(query TEXT PRIMARY KEY,file TEXT);
    CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT);
    CREATE TABLE IF NOT EXISTS external_ids(q TEXT PRIMARY KEY,tmdb INTEGER,imdb TEXT,checked REAL);
    CREATE TABLE IF NOT EXISTS ratings(imdb TEXT PRIMARY KEY,score REAL,votes INTEGER);
    CREATE TABLE IF NOT EXISTS episode_guides(imdb TEXT PRIMARY KEY,data TEXT,updated REAL);
    CREATE TABLE IF NOT EXISTS series_counts(imdb TEXT PRIMARY KEY,seasons INTEGER,episodes INTEGER,updated REAL);
    CREATE TABLE IF NOT EXISTS episode_minutes(q TEXT PRIMARY KEY,minutes INTEGER);
    CREATE TABLE IF NOT EXISTS runtimes(video INTEGER PRIMARY KEY,stamp TEXT,ms INTEGER);
    CREATE TABLE IF NOT EXISTS viewing(video INTEGER PRIMARY KEY,opened REAL,finished INTEGER DEFAULT 0,position INTEGER DEFAULT 0,duration INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS discovery(section TEXT PRIMARY KEY,updated REAL,data TEXT);
    CREATE TABLE IF NOT EXISTS dismissed(video INTEGER PRIMARY KEY, hidden_at REAL);
    CREATE TABLE IF NOT EXISTS film_collections(tmdb INTEGER PRIMARY KEY, name TEXT, released TEXT, checked REAL);
    """)


def roots():
    with db() as c:
        return [r[0] for r in c.execute("select path from roots")]


def settings():
    with db() as c:
        return dict(c.execute("select k,v from settings"))


def clean(s):
    s = re.sub(
        r"(?i)\b(2160p|1080[pi]|720p|480p|4k|bluray|web[- .]?dl|webrip|hdtv|x26[45]|h26[45]|hevc|brrip|dvdrip)\b.*",
        "",
        s,
    )
    return re.sub(r"\s+", " ", re.sub(r"[._]+", " ", s)).strip(" []()-")


def detect(p):
    raw = p.stem
    year_pattern = r"(?<!\d)((?:19|20)\d\d)(?!\d)"
    year = re.search(year_pattern, raw)
    folder_year = re.search(year_pattern, p.parent.name)
    ep = re.search(
        r"(?i)(?<![a-z0-9])(?:s(\d{1,3})[ ._-]*e|(\d{1,2})x)(\d{1,4})(?!\d)", raw
    )
    sf = re.fullmatch(r"(?i)(?:season|saison|s)[ ._-]*(\d+)", p.parent.name)
    single = re.search(r"(?i)(?:^|[ ._-])(?:ep(?:isode)?|e)[ ._-]*(\d+)", raw)
    # A mixed collection may itself be called TV. Prefer episode evidence,
    # then the closest specific category folder. A bare TV is ambiguous.
    labels = {
        **dict.fromkeys(("movies", "films", "film", "movie", "cinema"), "movie"),
        **dict.fromkeys(("series", "tv shows", "tv series", "shows"), "series"),
        **dict.fromkeys(("personal videos", "home videos", "other videos"), "other"),
    }
    parents = [f.name.casefold() for f in p.parents]
    category = next((labels[n] for n in parents if n in labels), None)
    movie = (
        category == "movie"
        or (
            category is None
            and bool(
                year
                and any(ch.isalpha() for ch in raw[: year.start()])
                and not re.match(
                    r"(?i)(vid|img|dsc|pxl|vacation|family|holiday|recording|video)\b",
                    clean(raw),
                )
            )
        )
        or (
            category is None
            and bool(folder_year and clean(p.parent.name[: folder_year.start()]))
        )
    )
    tv = bool(ep or sf or single or category == "series")
    title = clean(raw) or raw
    if movie and year and not tv:
        title = clean(raw[: year.start()]) or title
    season = int(ep[1] or ep[2]) if ep else int(sf[1]) if sf else 1
    number = re.search(r"^\s*(\d{1,4})\b", raw) if sf else None
    episode = int(ep[3] if ep else single[1] if single else number[1] if number else 0)
    series = clean(raw[: ep.start()]) if ep else ""
    if tv:
        series = (
            series
            or clean((p.parent.parent if sf else p.parent).name)
            or "Unknown series"
        )
        if ep:
            title = clean(raw[ep.end() :]) or f"Episode {episode}"
    return dict(
        title=title,
        kind=KINDS[1 if tv else 0 if movie else 2],
        series=series,
        season=season,
        episode=episode,
        year=(
            (year or folder_year)[1]
            if movie and not tv and (year or folder_year)
            else ""
        ),
    )


def inside(p, folders):
    return any(p.is_relative_to(Path(f)) for f in folders)


def register(p):
    st = p.stat()
    identity = f"{st.st_dev}-{st.st_ino}" if st.st_ino else ""
    stamp = f"{st.st_size}-{st.st_mtime_ns}"
    with db() as c:
        old = c.execute("select * from videos where path=?", (str(p),)).fetchone()
        if not old and identity:
            matches = c.execute(
                "select * from videos where identity=? and stamp=?", (identity, stamp)
            ).fetchall()
            if len(matches) == 1 and not Path(matches[0]["path"]).exists():
                old = matches[0]
        # Re-evaluate inferred fields after detector changes, even for unchanged
        # videos. Manual overrides and cached frames live in separate columns.
        data = (str(p), identity, stamp, json.dumps(detect(p)))
        if (
            old
            and old["path"] == str(p)
            and old["stamp"] == stamp
            and old["active"]
            and old["meta"] == data[3]
        ):
            return old["id"]
        if old:
            c.execute(
                "update videos set path=?,identity=?,stamp=?,meta=?,active=1,frame=? where id=?",
                (*data, old["frame"] if old["stamp"] == stamp else "", old["id"]),
            )
            return old["id"]
        return c.execute(
            "insert into videos(path,identity,stamp,meta) values(?,?,?,?)", data
        ).lastrowid


def scan():
    folders = roots()
    seen = set()
    errors = []
    for folder in folders:
        for base, dirs, files in os.walk(folder, onerror=errors.append):
            for d in dirs.copy():
                try:
                    if (
                        getattr(os.lstat(Path(base) / d), "st_file_attributes", 0)
                        & 1024
                    ):
                        dirs.remove(d)
                except OSError as e:
                    errors.append(e)
                    dirs.remove(d)
            for name in files:
                p = Path(base) / name
                if p.suffix.lower() not in EXT:
                    continue
                try:
                    if p.is_symlink() or not p.is_file():
                        continue
                    seen.add(register(p))
                except OSError as e:
                    errors.append(e)
    with db() as c:
        c.executemany(
            "update videos set active=0 where id=?",
            [
                (r[0],)
                for r in c.execute("select id from videos where active=1")
                if r[0] not in seen
            ],
        )
    return len(errors)


def query(v):
    if v["kind"] == KINDS[2]:
        return ""
    tv = v["kind"] == KINDS[1]
    return json.dumps(
        [
            "tv" if tv else "movie",
            (v["series"] if tv else v["title"]).casefold(),
            "" if tv else v["year"],
        ]
    )


def items(catalog=False):
    folders = roots()
    if not folders:
        return []
    with db() as c:
        dismissed = dict(c.execute("select video,hidden_at from dismissed"))
        collections = {
            r[0]: (r[1], r[2])
            for r in c.execute("select tmdb,name,released from film_collections")
        }
        posters = dict(c.execute("select query,file from covers"))
        published = dict(c.execute("select q,minutes from episode_minutes"))
        runtimes = dict(c.execute("select v.id,r.ms from runtimes r join videos v on v.id=r.video and v.stamp=r.stamp"))
        history = {
            r[0]: (r[1], bool(r[2]), r[3], r[4])
            for r in c.execute(
                "select video,opened,finished,position,duration from viewing"
            )
        }
        ids = {
            r[0]: dict(id=r[1], score=r[2], votes=r[3], tmdb=r[4])
            for r in c.execute(
                "select q,x.imdb,score,votes,x.tmdb from external_ids x left join ratings r on x.imdb=r.imdb where x.imdb != ''"
            )
        }
        if catalog:
            prefixes = [str(Path(f)).rstrip("/\\") + os.sep for f in folders]
            clause = " or ".join("instr(lower(path),lower(?))=1" for _ in prefixes)
            rows = c.execute(
                "select * from videos where " + clause, prefixes
            ).fetchall()
        else:
            rows = c.execute("select * from videos where active=1").fetchall()
    out = []
    for r in rows:
        if not inside(Path(r["path"]), folders):
            continue
        v = json.loads(r["meta"]) | json.loads(r["edits"])
        q = query(v)
        file_key = f"{q}/file/{r['id']}/{r['stamp']}"
        poster = posters.get(file_key) or posters.get(q, "")
        v["seriesImdb"] = ids.get(q) if v["kind"] == KINDS[1] else None
        v["imdb"] = ids.get(episode_key(q, v) if v["kind"] == KINDS[1] else q)
        if v["kind"] == KINDS[0]:
            v["imdb"] = ids.get(file_key) or v["imdb"]
        episode_still = (
            posters.get(episode_key(q, v), "") if v["kind"] == KINDS[1] else ""
        )
        artwork = (
            (episode_still or r["frame"])
            if v["kind"] == KINDS[1]
            else (poster or r["frame"])
        )
        opened, finished, position, duration = history.get(r["id"], (0, False, 0, 0))
        tid = (v.get("imdb") or {}).get("tmdb")
        collection, released = (
            collections.get(tid, ("", "")) if v["kind"] == KINDS[0] else ("", "")
        )
        path = Path(r["path"])
        available = path.is_file() if catalog else True
        if v["kind"] == KINDS[0]:
            identity = (
                ("movie", title_key(v["title"]), v["year"])
                if v["year"]
                else ("file", r["id"])
            )
        elif v["kind"] == KINDS[1] and v["episode"] > 0:
            identity = ("episode", title_key(v["series"]), v["season"], v["episode"])
        else:
            identity = ("file", r["id"])
        v.update(
            available=available,
            stamp=r["stamp"],
            versionKey=json.dumps(identity),
            hiddenFromContinue=dismissed.get(r["id"], 0) >= opened,
            collection=collection,
            released=released or v["year"],
            id=r["id"],
            path=r["path"],
            frame=r["frame"],
            poster=poster,
            backdrop=posters.get(file_key + "/backdrop")
            or posters.get(q + "/backdrop", ""),
            art=v.get("custom") or artwork,
            seriesArt=(
                v.get("seriesCustom") or poster or artwork
                if v["kind"] == KINDS[1]
                else ""
            ),
            opened=opened,
            finished=finished,
            still=episode_still,
            position=position,
            publishedMinutes=published.get(episode_key(q,v)) if v["kind"] == KINDS[1] else None,
            duration=runtimes.get(r["id"]) or duration,
        )
        out.append(v)
    # Reconcile an unidentified copy only when its title/year or episode maps to one IMDb ID.
    known = {}
    for v in out:
        if v["imdb"]:
            known.setdefault(v["versionKey"], set()).add(v["imdb"]["id"])
    for v in out:
        ids = known.get(v["versionKey"], set())
        if v["imdb"] or len(ids) == 1:
            v["versionKey"] = (
                v["kind"] + "/" + (v["imdb"]["id"] if v["imdb"] else next(iter(ids)))
            )
    return out


class UnavailableVideo(ValueError):
    pass


def resume_ms(row, restart=False):
    """Viewing columns are position in milliseconds and finished."""
    return row[0] if row and not restart and not row[1] and row[0] >= 60000 else 0


def playable(i):
    with db() as c:
        r = c.execute("select path from videos where id=?", (int(i),)).fetchone()
    if not r:
        raise UnavailableVideo(
            "This video is unavailable. Check your drive and refresh the library."
        )
    try:
        p = Path(r[0]).resolve(strict=True)
        if not p.is_file():
            raise FileNotFoundError
    except OSError:
        raise UnavailableVideo(
            "This video is unavailable. Check that the drive is connected and the file is still there."
        ) from None
    if not inside(p, roots()) or p.suffix.lower() not in EXT or not p.is_file():
        raise ValueError("This video is outside your library.")
    return p


def delete_version(video, stamp):
    with db() as c:
        c.execute("begin immediate")
        entries = items(catalog=True)
        entry = next((v for v in entries if v["id"] == video), None)
        if (
            not entry
            or sum(v["versionKey"] == entry["versionKey"] for v in entries) < 2
        ):
            raise ValueError(
                "Refresh the library. This title no longer has multiple versions."
            )
        p = playable(video)
        if p != Path(entry["path"]):
            raise ValueError("This file path changed. Refresh the library.")
        row = c.execute(
            "select path,stamp,identity from videos where id=?", (video,)
        ).fetchone()
        stat = p.stat()
        if (
            not row
            or row["path"] != str(p)
            or stamp != row["stamp"]
            or stamp != f"{stat.st_size}-{stat.st_mtime_ns}"
            or (row["identity"] and row["identity"] != f"{stat.st_dev}-{stat.st_ino}")
        ):
            raise ValueError("This version changed. Refresh before deleting it.")
        p.unlink()
        for table in ("viewing", "dismissed"):
            c.execute(f"delete from {table} where video=?", (video,))
        c.execute("delete from videos where id=?", (video,))


def update_collections(videos, key):
    if not key:
        return
    with db() as c:
        seen = {
            r[0]
            for r in c.execute(
                "select tmdb from film_collections where checked>?",
                (time.time() - 90 * 86400,),
            )
        }
    for v in videos:
        tid = (v.get("imdb") or {}).get("tmdb")
        if v["kind"] != KINDS[0] or not tid or tid in seen:
            continue
        if pending.is_set():
            return
        try:
            data = tmdb(f"movie/{int(tid)}", key)
        except (OSError, ValueError):
            return
        with db() as c:
            c.execute(
                "insert or replace into film_collections values(?,?,?,?)",
                (
                    tid,
                    (data.get("belongs_to_collection") or {}).get("name", ""),
                    data.get("release_date") or "",
                    time.time(),
                ),
            )
        seen.add(tid)


def save_image(data):
    name = hashlib.sha256(data).hexdigest() + ".jpg"
    with Image.open(io.BytesIO(data)) as im:
        if im.width * im.height > 40000000:
            raise ValueError("Image too large")
        im.thumbnail((1280, 1080))
        ImageOps.exif_transpose(im).convert("RGB").save(ART / name, quality=88)
    return name


def ff(args):
    return subprocess.run(
        [imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-hide_banner", *args],
        capture_output=True,
        timeout=35,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )


def frame(p):
    # Allow only local input, and exclude playlist/manifest demuxers.
    inp = [
        "-protocol_whitelist",
        "file",
        "-format_whitelist",
        "mov,matroska,webm,avi,asf,mpeg,mpegts,flv,ogg,rm,mxf,dv,mpegvideo,asf_o,3gp,m4a,3g2,mj2",
        "-i",
        str(p),
    ]
    m = re.search(rb"Duration: (\d+):(\d+):([\d.]+)", ff(inp).stderr)
    duration = sum(float(x) * w for x, w in zip(m.groups(), [3600, 60, 1])) if m else 0
    for t in [duration * random.uniform(0.15, 0.82), duration * 0.42, 0]:
        data = ff(
            [
                "-ss",
                str(t),
                *inp,
                "-map",
                "0:V:0",
                "-frames:v",
                "1",
                "-vf",
                "scale=min(960\,iw):-2",
                "-f",
                "image2pipe",
                "-vcodec",
                "mjpeg",
                "pipe:1",
            ]
        ).stdout
        if data:
            return save_image(data)
    return ""


def fetch(url, token=""):
    headers = {"User-Agent": "Reelroom/1.0"}
    if token:
        headers["Authorization"] = "Bearer " + token
    with urlopen(Request(url, headers=headers), timeout=6) as r:
        return r.read(12000000)


def tmdb(path, key, **params):
    token = key if len(key) > 40 else ""
    if not token:
        params["api_key"] = key
    return json.loads(
        fetch("https://api.themoviedb.org/3/" + path + "?" + urlencode(params), token)
    )


def title_key(s):
    return " ".join(
        re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", s or "").casefold())
    )


def match(q, key, path=None):
    kind, title, year = json.loads(q)
    # Release folders often append a premiere year to the series name.
    if kind == "tv" and not year:
        dated = re.fullmatch(r"(.+?)\s+\(?((?:19|20)\d{2})\)?", title)
        if dated:
            title, year = dated.groups()
    params = {"query": title, "include_adult": "false"}
    if year:
        params["first_air_date_year" if kind == "tv" else "year"] = year
    result = tmdb("search/" + kind, key, **params)
    ranked = []
    for r in result["results"]:
        date = r.get("first_air_date" if kind == "tv" else "release_date")
        if year and not (date or "").startswith(year):
            continue
        names = [
            title_key(r.get(k))
            for k in ("name", "original_name", "title", "original_title")
        ]
        metric = max(
            difflib.SequenceMatcher(
                None, title_key(title), name, autojunk=False
            ).ratio()
            for name in names
        )
        ranked.append((metric, r))
    ranked.sort(key=lambda p: p[0], reverse=True)
    if not ranked:
        return {}
    best = ranked[0][0]
    if best < (0.94 if year else 1):
        return {}
    if len(ranked) > 1 and best - ranked[1][0] < 0.025:
        tied = [hit for score, hit in ranked if best - score < 0.025]
        if not (path and year and kind == "movie" and best == 1 and len(tied) <= 5):
            return {}
        probe = ff(["-protocol_whitelist", "file", "-i", str(path)])
        m = re.search(rb"Duration: (\d+):(\d+):([\d.]+)", probe.stderr)
        if not m:
            return {}
        mins = int(m[1]) * 60 + int(m[2]) + float(m[3]) / 60
        details = [tmdb(f"movie/{hit['id']}", key) for hit in tied]
        if not all(hit.get("runtime") for hit in details):
            return {}
        ordered = sorted(details, key=lambda hit: abs(hit["runtime"] - mins))
        if (
            abs(ordered[0]["runtime"] - mins) <= 2
            and abs(ordered[1]["runtime"] - mins) >= 6
        ):
            return ordered[0]
        return {}
    return ranked[0][1]


def poster_for(hit):
    path = hit.get("poster_path") or ""
    if not re.fullmatch(r"/[\w.-]+", path):
        return ""
    return save_image(fetch("https://image.tmdb.org/t/p/w500" + path))


def lookup(q, key):
    return poster_for(match(q, key))


def episode_key(q, v):
    return f"{q}/season/{v['season']}/episode/{v['episode']}"


def cached_id(q):
    with db() as c:
        return c.execute(
            "select tmdb,imdb,checked from external_ids where q=?", (q,)
        ).fetchone()


def identify(q, key, endpoint=None, *, refresh=False):
    row = None if refresh else cached_id(q)
    if row and time.time() - row["checked"] < (30 if row["imdb"] else 1) * 86400:
        return row["tmdb"]
    hit = {} if endpoint else match(q, key)
    tid = hit.get("id") if not endpoint else endpoint[0]
    imdb = ""
    if tid:
        route = endpoint[1] if endpoint else f"{json.loads(q)[0]}/{tid}"
        try:
            candidate = tmdb(route + "/external_ids", key).get("imdb_id") or ""
            if re.fullmatch(r"tt[0-9]+", candidate):
                imdb = candidate
        except HTTPError as e:
            if e.code != 404:
                raise
    with db() as c:
        c.execute(
            "insert or replace into external_ids values(?,?,?,?)",
            (q, tid, imdb, time.time()),
        )
    return tid


def refresh_scores(for_discovery=False):
    with db() as c:
        wanted = {
            r[0].encode()
            for r in c.execute("select distinct imdb from external_ids where imdb!=''")
        }
        for (data,) in c.execute("select data from episode_guides"):
            wanted.update(ep["id"].encode() for ep in json.loads(data))
    if not wanted and not for_discovery:
        return
    snapshot = HOME / "title.ratings.tsv.gz"
    fresh = snapshot.is_file() and time.time() - snapshot.stat().st_mtime < 86400
    temp = None
    try:
        if not fresh:
            with tempfile.NamedTemporaryFile(dir=HOME, delete=False) as f:
                temp = Path(f.name)
                with urlopen(
                    "https://datasets.imdbws.com/title.ratings.tsv.gz", timeout=30
                ) as response:
                    shutil.copyfileobj(response, f)
        with gzip.open(temp or snapshot, "rb") as f:
            if f.readline().strip() != b"tconst\taverageRating\tnumVotes":
                raise ValueError("Invalid IMDb ratings dataset")
            scores = []
            for line in f:
                iid, score, votes = line.rstrip().split(b"\t")
                if iid in wanted:
                    scores.append((iid.decode(), float(score), int(votes)))
        if temp:
            if snapshot.exists():
                # Keep the previous successful daily snapshot for vote growth.
                previous = HOME / "previous-ratings.tsv.gz"
                with tempfile.NamedTemporaryFile(dir=HOME, delete=False) as out:
                    previous_temp = Path(out.name)
                try:
                    shutil.copy2(snapshot, previous_temp)
                    os.replace(previous_temp, previous)
                finally:
                    previous_temp.unlink(missing_ok=True)
            os.replace(temp, snapshot)
        with db() as c:
            c.execute("delete from ratings")
            c.executemany("insert into ratings values(?,?,?)", scores)
    finally:
        if temp:
            temp.unlink(missing_ok=True)


def refresh_imdb(videos, key):
    if not key:
        return ""
    problems = False
    parents = {}
    seen = set()
    for v in videos:
        if pending.is_set():
            return ""
        q = query(v)
        if not q:
            continue
        try:
            if q not in parents:
                parents[q] = identify(q, key)
            if not parents[q] and v["kind"] == KINDS[0]:
                with db() as c:
                    stamp = c.execute(
                        "select stamp from videos where id=?", (v["id"],)
                    ).fetchone()[0]
                file_key = f"{q}/file/{v['id']}/{stamp}"
                row = cached_id(file_key)
                if (
                    not row
                    or time.time() - row["checked"] > (30 if row["imdb"] else 1) * 86400
                ):
                    hit = match(q, key, playable(v["id"]))
                    iid = hit.get("imdb_id") or ""
                    if not re.fullmatch(r"tt[0-9]+", iid):
                        iid = ""
                    cover = poster_for(hit) if iid else ""
                    with db() as c:
                        c.execute(
                            "insert or replace into external_ids values(?,?,?,?)",
                            (file_key, hit.get("id"), iid, time.time()),
                        )
                        if cover:
                            c.execute(
                                "insert or replace into covers values(?,?)",
                                (file_key, cover),
                            )
            if parents[q] and v["kind"] == KINDS[1] and v["episode"] > 0:
                eq = episode_key(q, v)
                if eq not in seen:
                    seen.add(eq)
                    identify(
                        eq,
                        key,
                        (
                            parents[q],
                            f"tv/{parents[q]}/season/{v['season']}/episode/{v['episode']}",
                        ),
                    )
        except (OSError, ValueError):
            problems = True
            break
    try:
        refresh_scores()
    except (OSError, ValueError, EOFError):
        problems = True
    return " · IMDb update unavailable" if problems else ""


def episode_stills(series_key, season, key, seasons):
    """Load each season's episode list once per scan."""
    cache_key = (series_key, season)
    if cache_key not in seasons:
        tid = identify(series_key, key)
        episodes = (
            tmdb(f"tv/{tid}/season/{season}", key).get("episodes", []) if tid else []
        )
        seasons[cache_key] = {
            e["episode_number"]: e.get("still_path") for e in episodes
        }
    return seasons[cache_key]


def cache_backdrop(video, q, key):
    with db() as conn:
        stamp = conn.execute(
            "select stamp from videos where id=?", (video["id"],)
        ).fetchone()[0]
    file_key = f"{q}/file/{video['id']}/{stamp}"
    row = cached_id(file_key)
    art_key = file_key if row and row["tmdb"] else q
    row = row if art_key == file_key else cached_id(q)
    if not row or not row["tmdb"]:
        return
    kind = json.loads(q)[0]
    path = tmdb(f"{kind}/{row['tmdb']}", key).get("backdrop_path")
    if path and re.fullmatch(r"/[\w.-]+", path):
        name = save_image(fetch("https://image.tmdb.org/t/p/w1280" + path))
        with db() as conn:
            conn.execute(
                "insert or replace into covers values(?,?)",
                (art_key + "/backdrop", name),
            )


def enrich():
    key = settings().get("key", "") or os.getenv("TMDB_API_KEY", "")
    seasons = {}
    backdrops = set()
    attempted = set()
    failures = 0
    network = True
    videos = items()
    for index, video in enumerate(videos, 1):
        if pending.is_set():
            break
        status["message"] = f"Checking covers {index} of {len(videos)}"
        q = query(video)
        is_episode = video["kind"] == KINDS[1]
        artwork = video["art"]
        try:
            if (
                q
                and key
                and network
                and not video["backdrop"]
                and (not is_episode or q not in backdrops)
            ):
                cache_backdrop(video, q, key)
                backdrops.add(q)
            if key and network and q and not video["poster"] and q not in attempted:
                attempted.add(q)
                cover = lookup(q, key)
                if cover:
                    with db() as c:
                        c.execute(
                            "insert or replace into covers values(?,?)", (q, cover)
                        )
                    if not is_episode:
                        artwork = cover
            if (
                is_episode
                and key
                and network
                and not video["still"]
                and video["episode"] > 0
            ):
                still = episode_stills(q, video["season"], key, seasons).get(
                    video["episode"]
                )
                if still and re.fullmatch(r"/[\w.-]+", still):
                    artwork = save_image(
                        fetch("https://image.tmdb.org/t/p/w780" + still)
                    )
                    with db() as c:
                        c.execute(
                            "insert or replace into covers values(?,?)",
                            (episode_key(q, video), artwork),
                        )
        except HTTPError as error:
            if error.code != 404:
                network = False
        except (OSError, ValueError):
            network = False
        if not artwork:
            try:
                name = frame(playable(video["id"]))
                if not name:
                    failures += 1
                with db() as c:
                    c.execute(
                        "update videos set frame=? where id=?", (name, video["id"])
                    )
            except (OSError, ValueError, subprocess.SubprocessError):
                failures += 1
    return failures, network


def cache_runtimes():
    """Measure unwatched files once, keeping the result when a drive is offline."""
    from backend.media import probe
    with db() as c:
        todo = c.execute("""select v.id,v.stamp from videos v left join runtimes r
            on v.id=r.video and v.stamp=r.stamp where v.active=1 and r.video is null""").fetchall()
    for i, (video, stamp) in enumerate(todo, 1):
        if pending.is_set():
            break
        status["message"] = f"Reading runtimes {i} of {len(todo)}"
        try:
            path = playable(video)
            ms = round(probe(path, path.stat().st_mtime_ns)["duration"] * 1000)
            if ms > 0:
                with db() as c:
                    c.execute("insert or replace into runtimes values(?,?,?)", (video, stamp, ms))
        except (ValueError, OSError, subprocess.SubprocessError):
            continue


def published_runtimes(key):
    """Backfill missing lengths by season, without changing playback history."""
    if not key:
        return
    missing = {(query(v), v["season"]) for v in items(catalog=True)
               if v["kind"] == KINDS[1] and not v["duration"] and not v["publishedMinutes"]}
    for q, season in missing:
        if pending.is_set():
            return
        try:
            tid = identify(q, key)
            if not tid:
                continue
            rows = tmdb(f"tv/{tid}/season/{season}", key).get("episodes", [])
            with db() as c:
                c.executemany("insert or replace into episode_minutes values(?,?)", [
                    (episode_key(q, dict(season=season, episode=e["episode_number"])), e["runtime"])
                    for e in rows if e.get("runtime") and e.get("episode_number")
                ])
        except HTTPError as e:
            if e.code != 404:
                return
        except (OSError, ValueError):
            return


def worker():
    while pending.wait():
        pending.clear()
        status.update(busy=True, message="Scanning folders…")
        try:
            errors = scan()
            cache_runtimes()
            published_runtimes(settings().get("key") or os.getenv("TMDB_API_KEY"))
            fail, network = enrich()
            status.update(message="Updating IMDb ratings…")
            msg = "Up to date" + refresh_imdb(
                [v for v in items(catalog=True) if v["available"] or v["kind"] == KINDS[1]],
                settings().get("key") or os.getenv("TMDB_API_KEY")
            )
            update_collections(
                items(catalog=True), settings().get("key") or os.getenv("TMDB_API_KEY")
            )
            if not pending.is_set():
                from . import discovery

                status.update(message="Updating discovery shelves…")
                try:
                    discovery.refresh(
                        settings().get("key") or os.getenv("TMDB_API_KEY")
                    )
                except (ValueError, OSError, EOFError):
                    msg += " · Discovery update unavailable"
            if not pending.is_set() and (settings().get("key") or os.getenv("TMDB_API_KEY")):
                from . import details
                status.update(message="Updating IMDb episode counts…")
                try:
                    details.refresh_counts()
                except (ValueError, OSError, EOFError):
                    logging.info("IMDb episode counts unavailable")
            if errors:
                msg += f" · {errors} inaccessible location" + ("s" if errors != 1 else "")
            if not network:
                msg += " · Check TMDB key or internet"
            if fail and network:
                msg += f" · {fail} covers unavailable"
            status.update(message=msg)
        except Exception:
            logging.exception("Scan failed")
            status.update(message="Scan failed. Check the log in Settings.")
        finally:
            status["busy"] = False
