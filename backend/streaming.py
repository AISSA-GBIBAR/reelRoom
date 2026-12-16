"""On-demand, temporary BitTorrent input for the normal Reelroom player."""
import atexit
import gzip
import queue
import json
import re
import secrets
import shutil
import tempfile
import threading
import time
from pathlib import Path
from functools import lru_cache
from concurrent.futures import ThreadPoolExecutor

from backend import library as lib, media, releases, details, discovery

CACHE = lib.HOME / "stream-cache"
PENDING = {}
LOCK = threading.RLock()


def history():
    with lib.db() as db:
        db.execute("""CREATE TABLE IF NOT EXISTS stream_history(
            id TEXT PRIMARY KEY, item TEXT, opened REAL, position INTEGER,
            duration INTEGER, finished INTEGER, hidden INTEGER)""")
        return [json.loads(item) | dict(position=p, duration=d, finished=bool(f), hidden=bool(h))
                for item, p, d, f, h in db.execute(
                    "SELECT item,position,duration,finished,hidden FROM stream_history ORDER BY opened DESC")]


def identity(v):
    iid = str(v.get("iid"))
    if not re.fullmatch(r"tt\d{4,12}", iid):
        raise ValueError("Select a title with an IMDb match.")
    if v.get("kind") == "TV Series":
        sn, en = int(v.get("season") or 0), int(v.get("episode") or 0)
        if not (0 < sn <= 9999 and 0 < en <= 99999):
            raise ValueError("Select a season and episode.")
        return f"{iid}:{sn}:{en}"
    return iid


@lru_cache(maxsize=128)
def catalogue(iid, series, day):
    kind = "series" if series else "movie"
    key = lib.settings().get("key")
    def extra():
        if not key:
            return {}
        hit = lib.tmdb("find/"+iid, key, external_source="imdb_id")
        prefix = "tv" if series else "movie"
        rows = hit.get(prefix+"_results") or []
        return details.tmdb_details(prefix+"/"+str(int(rows[0]["id"])), key) if rows else {}
    def meta():
        return releases.fetch(f"https://v3-cinemeta.strem.io/meta/{kind}/{iid}.json")["meta"]
    with ThreadPoolExecutor(3) as pool:
        im = pool.submit(details.safe_lookup, details.imdb_details, iid)
        tm = pool.submit(details.safe_lookup, extra)
        data = details.safe_lookup(meta)
        result = tm.result() | im.result()
    result.setdefault("overview", data.get("description"))
    episodes = []
    for ep in data.get("videos", []):
        hit = re.fullmatch(iid+r":(\d+):(\d+)", ep.get("id", ""))
        if hit and int(hit[1]) and int(hit[2]):
            episodes.append(dict(season=int(hit[1]), episode=int(hit[2]),
                                 title=ep.get("title") or ep.get("name") or "Episode "+hit[2],
                                 aired=str(ep.get("released") or "")[:10]))
    result["guide"] = sorted(episodes, key=lambda e:(e["season"], e["episode"]))
    return result


def resolution(row):
    for field in ("quality","name","detail"):
        match = re.search(r"(?i)(?<!\d)(4320|2160|1920|1800|1620|1600|1536|1440|1080|720|576|540|480|360)p?(?!\d)|\b([348])k\b|\buhd\b", str(row.get(field,"")))
        if match:
            if match[1] == "1920" and not match[0].lower().endswith("p"):
                continue
            return int(match[1]) if match[1] else {"3":1620,"8":4320}.get(match[2],2160)
    return 0


def source_rank(row):
    height = resolution(row)
    seeds, peers = (int(row.get(k) or 0) for k in ("seeds","peers"))
    # Prefer a healthy Full HD swarm, then lower bandwidth alternatives.
    return (height <= 1080, height == 1080, seeds > 0, height == 720, seeds, peers)


@lru_cache(maxsize=64)
def sources(key, bucket):
    iid, _, ep = key.partition(":")
    result = releases.options("series" if ep else "movie", iid, ep)
    return [dict(r,height=resolution(r)) for r in sorted(result["releases"],key=source_rank,reverse=True)]


class Torrent:
    """Only schedule verified pieces around reads, including MP4 tail seeks."""
    def __init__(self, source, token, origin):
        self.source = source
        self.url = f"{origin}/media/{token}/native"
        self.lock = threading.Lock()
        self.closed = False
        self.engine = None
        self.directory = None
        self.handle = None

    def connect(self):
        import libtorrent as lt
        CACHE.mkdir(exist_ok=True)
        self.directory = Path(tempfile.mkdtemp(prefix="rr-",dir=CACHE))
        self.engine = lt.session(dict(close_redundant_connections=False, enable_lsd=False, enable_upnp=False, enable_natpmp=False,
                                      listen_interfaces="0.0.0.0:0", alert_mask=int(lt.alert.category_t.storage_notification)))
        params = lt.parse_magnet_uri(releases.magnet(self.source))
        params.save_path = str(self.directory)
        flags = lt.torrent_flags
        params.flags |= flags.default_dont_download | flags.override_web_seeds | flags.override_trackers
        params.flags &= ~(flags.paused | flags.auto_managed)
        self.handle = self.engine.add_torrent(params)

    def prepare(self, episode):
        with self.lock:
            if self.closed:
                raise ValueError("Stream cancelled.")
            self.connect()
        h = self.handle
        until = time.monotonic()+12
        while not self.closed and not h.status().has_metadata and time.monotonic()<until:
            time.sleep(.15)
        if self.closed or not h.status().has_metadata:
            raise ValueError("No peers responded. Try another source.")
        metadata = h.torrent_file()
        files = metadata.files()
        if files.num_files() > 20000 or files.piece_length() > 32*1024**2:
            raise ValueError("This pack is too large. Choose another source.")
        videos = []
        for i in range(files.num_files()):
            name = files.file_path(i)
            if files.file_flags(i) & files.flag_symlink or Path(name).is_absolute() or ".." in Path(name).parts or ":" in name:
                raise ValueError("Unsupported torrent path.")
            if Path(name).suffix.lower() in {".mkv",".mp4",".webm",".avi",".m4v",".mov",".ts",".mpg",".mpeg",".wmv",".flv",".m2ts"}:
                videos.append(i)
        choice = self.source.get("index")
        if choice not in videos and episode and len(videos)>1:
            sn,en = map(int,episode.split(":"))
            videos = [i for i in videos if re.search(fr"(?i)(?:s0*{sn}[ ._-]*e|(?<!\d)0*{sn}x)0*{en}(?!\d)",files.file_path(i))]
        if not videos:
            raise ValueError("No matching video in this source.")
        idx = choice if choice in videos else max(videos, key=files.file_size)
        self.name = Path(files.file_path(idx)).name
        self.suffix = Path(self.name).suffix
        self.stem = Path(self.name).stem
        self.size = files.file_size(idx)
        self.offset = files.file_offset(idx)
        self.unit = files.piece_length()
        self.last = (self.offset+self.size-1)//self.unit
        if not self.size:
            raise ValueError("Empty video file.")
        self.schedule(self.offset//self.unit)
        if not h.have_piece(self.last):
            h.set_piece_deadline(self.last, 250)

    def schedule(self, n):
        for i in range(n,min(self.last+1,n+max(2,min(32,12*1024**2//self.unit)))):
            if not self.handle.have_piece(i):
                self.handle.set_piece_deadline(i,(i-n)*300)

    def chunks(self, first, last):
        import libtorrent as lt
        pos = self.offset+first
        while pos <= self.offset+last and not self.closed:
            n, start = divmod(pos, self.unit)
            h = self.handle
            self.schedule(n)
            end = time.monotonic()+12
            while not self.closed and not h.have_piece(n) and time.monotonic()<end:
                time.sleep(.08)
            if self.closed or not h.have_piece(n):
                return
            with self.lock:
                if self.closed:
                    return
                self.engine.pop_alerts()
                h.read_piece(n)
                data = None
                limit = time.monotonic()+4
                while data is None and time.monotonic()<limit:
                    self.engine.wait_for_alert(100)
                    for alert in self.engine.pop_alerts():
                        if isinstance(alert, lt.read_piece_alert) and alert.piece == n:
                            data = bytes(alert.buffer)
            if not data or start >= len(data):
                return
            chunk = data[start:start+self.offset+last-pos+1]
            yield chunk
            pos += len(chunk)

    def close(self):
        with self.lock:
            if self.closed:
                return
            self.closed = True
            if self.engine and self.handle:
                self.engine.remove_torrent(self.handle, 1)
            self.engine = None
            if self.directory:
                for _ in range(10):
                    shutil.rmtree(self.directory, ignore_errors=True)
                    if not self.directory.exists():
                        break
                    time.sleep(.1)


class Connection:
    """Give the preferred swarm a head start, then try one backup in parallel."""
    def __init__(self, rows, token, origin):
        self.streams = [Torrent(row,token,origin) for row in rows]
        self.cancelled = threading.Event()

    def close(self):
        self.cancelled.set()
        for t in self.streams:
            t.close()

    def first_ready(self, episode):
        done = queue.Queue()
        def prepare(t):
            try:
                t.prepare(episode)
                end = time.monotonic()+8
                while not t.closed and time.monotonic()<end:
                    if t.handle.have_piece(t.offset//t.unit):
                        done.put(t)
                        return
                    time.sleep(.08)
            except (OSError, RuntimeError, ValueError, ImportError, IndexError):
                pass
            done.put(None)

        primary = self.streams[0]
        threading.Thread(target=prepare,args=(primary,),daemon=True).start()
        waiting = 1
        if len(self.streams)>1:
            try:
                if done.get(timeout=3) is primary:
                    return primary
                waiting = 0
            except queue.Empty:
                pass
            if not self.cancelled.is_set():
                threading.Thread(target=prepare,args=(self.streams[1],),daemon=True).start()
                waiting += 1
        while waiting and not self.cancelled.is_set():
            winner = done.get(timeout=21)
            if winner:
                for t in self.streams:
                    if t is not winner:
                        threading.Thread(target=t.close,daemon=True).start()
                return winner
            waiting -= 1
        raise ValueError("No peers supplied video data.")


def start(data, origin):
    v = data["item"]
    key = identity(v)
    choices = sources(key, int(time.time()//300))
    row = next((r for r in choices if r["hash"] == data["hash"] and r.get("index")==data.get("index")), None)
    if not row:
        raise ValueError("Source expired. Refresh the source list.")
    token = secrets.token_hex(24)
    backup = data.get("backup") or {}
    alternate = next((r for r in choices if r["hash"] == backup.get("hash")
                      and r.get("index")==backup.get("index") and r!=row),None)
    connection = Connection([row,alternate] if alternate else [row],token,origin)
    request = data["request"]
    with LOCK:
        if len(PENDING) >= 3:
            raise ValueError("Please close another stream first.")
        PENDING[request] = connection
    try:
        torrent = connection.first_ready(key.partition(":")[2])
        row = torrent.source
        s = media.Session(key, time.time(), {"duration":0,"container":""}, torrent,
                          "stream-"+row["hash"]+"-"+str(row.get("index")))
        s.remote = {k:v.get(k) for k in ("iid","title","year","kind","series","season","episode","imdb","seriesImdb","overview")}
        with media.LOCK:
            media.SESSIONS[token] = s
        s.info = media.probe.__wrapped__(torrent, 0)
        if torrent.closed:
            raise ValueError("Stream cancelled.")
        previous = next((x for x in history() if identity(x)==key), {})
        pos = lib.resume_ms((previous.get("position",0),previous.get("finished")), data.get("restart"))
        if data.get("at") is not None:
            pos = round(media.number(data["at"],0,s.info["duration"] or 1e9)*1000)
        with lib.db() as db:
            db.execute("INSERT OR REPLACE INTO stream_history VALUES(?,?,?,?,?,0,0)",
                       (key,json.dumps(s.remote),s.opened,pos,round(s.info["duration"]*1000)))
        return dict(token=token, position=pos/1000, selected=row, **s.info)
    except Exception as exc:
        media.close(token)
        connection.close()
        if isinstance(exc,ValueError):
            raise ValueError("Could not buffer this video. "+str(exc)[:140]) from exc
        raise ValueError("Connection failed. Try another source.") from exc
    finally:
        with LOCK:
            PENDING.pop(request,None)


@lru_cache(maxsize=1)
def snapshot(stamp):
    with gzip.open(lib.HOME / "title.ratings.tsv.gz", "rb") as stream:
        return stream.read(64*1024*1024)


def hints(data):
    rows = releases.title_search(data.get("kind"),data.get("query"),True)
    path = lib.HOME / "title.ratings.tsv.gz"
    if not path.exists():
        return releases.rated(rows)
    with LOCK:
        scores = snapshot(path.stat().st_mtime_ns)
    out = []
    for original in rows:
        v = dict(original)
        prefix = b"\n"+v["id"].encode()+b"\t"
        start = scores.find(prefix)
        if start >= 0:
            score, votes = scores[start+len(prefix):scores.index(b"\n",start+1)].split()
            v.update(score=float(score),votes=int(votes))
        out.append(v)
    return out


@lru_cache(maxsize=8)
def chart(series, day):
    kind = "series" if series else "movie"
    try:
        entries = discovery.public_chart("chart/tvmeter/" if series else "chart/moviemeter/")
        if entries:
            return dict(source="IMDb chart",entries=releases.rated(entries))
    except (OSError,ValueError,KeyError):
        pass
    key = lib.settings().get("key")
    if key:
        try:
            media_type = "tv" if series else "movie"
            rows = lib.tmdb("trending/"+media_type+"/week",key)["results"][:12]
            def match(row):
                entry = discovery.catalog_title(row,media_type)
                info = lib.tmdb(media_type+"/"+str(row["id"])+"/external_ids",key)
                return entry | {"id":info.get("imdb_id")}
            with ThreadPoolExecutor(4) as pool:
                entries = [e for e in pool.map(lambda r: details.safe_lookup(match,r),rows) if e.get("id")]
            if entries:
                return dict(source="TMDB weekly trends · IMDb ratings",entries=releases.rated(entries))
        except (ValueError,OSError,KeyError):
            pass
    entries = releases.catalogue(kind,"skip=0",day)[:12]
    return dict(source="Cinemeta popular titles · IMDb ratings",entries=releases.rated(entries))


def action(route, data, origin):
    if route=="stream-alive":
        media.session(data["token"])
        return {}
    if route=="stream-chart":
        return chart(data.get("kind")=="series",int(time.time()//86400))
    if route=="stream-hints":
        return {"titles":hints(data)}
    if route=="stream-cancel":
        with LOCK:
            torrent = PENDING.get(data["request"])
        if torrent:
            torrent.close()
        return {}
    if route=="stream-start":
        return start(data, origin)
    v = data["item"]
    if route=="stream-details":
        iid = str(v.get("iid"))
        identity({"iid":iid})
        return catalogue(iid,v.get("kind")=="TV Series",int(time.time()//86400))
    key = identity(v)
    if route=="stream-sources":
        return {"choices":sources(key,int(time.time()//300))}
    if route=="stream-hide":
        with lib.db() as db:
            db.execute("UPDATE stream_history SET hidden=1 WHERE id=?", (key,))
        return {}
    raise ValueError("Unknown streaming action.")


def maintain():
    # One service owns this cache. Recover after an interrupted Windows shutdown.
    for folder in CACHE.glob("rr-????????"):
        if folder.is_dir() and not folder.is_symlink():
            shutil.rmtree(folder, ignore_errors=True)
    while True:
        time.sleep(60)
        with media.LOCK:
            for token, session in list(media.SESSIONS.items()):
                if session.remote and time.monotonic()-session.touched>300:
                    media.close(token)


@atexit.register
def shutdown():
    for stream in list(PENDING.values()):
        stream.close()
    for session in list(media.SESSIONS.values()):
        if session.remote:
            session.path.close()

