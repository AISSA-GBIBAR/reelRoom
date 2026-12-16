import base64, ctypes, json, logging, os, re, secrets, subprocess, sys, threading, webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import Request, urlopen
import time, socket
from backend import library as lib
from backend import discovery, details
from backend import playback
from backend import media
from backend import subtitles
from backend import releases, streaming

BASE = Path(__file__).resolve().parent.parent / "frontend"
PORT = int(os.environ.get("REELROOM_PORT", "48372"))
ORIGIN = f"http://127.0.0.1:{PORT}"
TOKEN = secrets.token_hex(32)
SERVICE_VERSION = 26
logging.basicConfig(filename=lib.HOME / "app.log", level=logging.WARNING)


def choose():
    python = (
        Path(sys.executable).with_name("python.exe")
        if os.name == "nt"
        else sys.executable
    )
    return (
        subprocess.check_output(
            [sys.executable, "--pick-folder"] if getattr(sys, "frozen", False)
            else [str(python), str(BASE.parent / "app.py"), "--pick-folder"],
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        .decode("utf8")
        .strip()
    )


def edit(d):
    i = int(d["id"])
    with lib.db() as c:
        row = c.execute("select * from videos where id=?", (i,)).fetchone()
        if not row:
            raise ValueError("Video unavailable")
        edits = json.loads(row["edits"])
        original = json.loads(row["meta"]) | edits
        if d.get("reset"):
            edits = {}
        else:
            for k in ("title", "series", "kind", "year"):
                edits[k] = str(d[k]).strip()[:300]
            for k in ("season", "episode"):
                edits[k] = max(0, min(99999, int(d[k] or 0)))
            if edits["kind"] not in lib.KINDS or not edits["title"]:
                raise ValueError("Enter a title and category.")
            if edits["kind"] == "TV Series" and not edits["series"]:
                raise ValueError("Enter the series name.")
            if edits["year"] and not re.fullmatch(r"\d{4}", edits["year"]):
                raise ValueError("Use a four-digit year.")
            cover_field = (
                "seriesCustom"
                if d.get("seriesCover") and edits["kind"] == "TV Series"
                else "custom"
            )
            if d.get("clear"):
                edits.pop(cover_field, None)
            if d.get("image"):
                edits[cover_field] = lib.save_image(
                    base64.b64decode(d["image"], validate=True)
                )
            rename = d.get("renameSeries") and original["kind"] == "TV Series"
            cover = d.get("seriesCover") and (d.get("image") or d.get("clear"))
            if (rename or cover) and edits["kind"] == "TV Series":
                group = (original if rename else edits)["series"].casefold()
                for other in c.execute("select * from videos").fetchall():
                    meta = json.loads(other["meta"])
                    old = json.loads(other["edits"])
                    v = meta | old
                    if v["kind"] == "TV Series" and v["series"].casefold() == group:
                        if rename:
                            old["series"] = edits["series"]
                        if cover and edits.get("seriesCustom"):
                            old["seriesCustom"] = edits["seriesCustom"]
                        elif cover:
                            old.pop("seriesCustom", None)
                        c.execute(
                            "update videos set edits=? where id=?",
                            (json.dumps(old), other["id"]),
                        )
        c.execute("update videos set edits=? where id=?", (json.dumps(edits), i))


def action(route, d):
    if route.startswith("stream-"):
        return streaming.action(route, d, ORIGIN)
    if route == "details":
        return details.title_details(int(d["id"]), bool(d.get("group")))
    if route in {"release-order", "release-search", "release-hints", "release-browse", "release-episodes", "release-options", "release-open", "release-files"}:
        return releases.action(route, d)
    if route == "state":
        items = lib.items(catalog=True)
        return dict(
            streams=streaming.history(), items=items, guides=details.guides(items),
            discovery=discovery.saved(),
            playerPrefs=media.prefs(),
            subdl=bool(lib.settings().get("subdl")),
            roots=[dict(path=f, online=Path(f).is_dir()) for f in lib.roots()],
            status=lib.status | {"busy": lib.status["busy"] or lib.pending.is_set()},
            key=bool(lib.settings().get("key") or os.getenv("TMDB_API_KEY")),
            home=str(lib.HOME),
        )
    if route == "player-start":
        return media.start(int(d["id"]), d.get("restart") is True)
    if route == "check-file":
        lib.playable(int(d["id"]))
        return {}
    if route == "delete-version":
        lib.delete_version(int(d["id"]), str(d["stamp"]))
        return {}
    if route == "dismiss-watching":
        entries = lib.items(catalog=True)
        target = next(v for v in entries if v["id"] == int(d["id"]))
        with lib.db() as c:
            c.executemany(
                "insert or replace into dismissed values(?,?)",
                [
                    (v["id"], time.time())
                    for v in entries
                    if v["versionKey"] == target["versionKey"]
                ],
            )
        return {}
    if route == "player-progress":
        return media.progress(d)
    if route == "player-prefs":
        return media.save_prefs(d)
    if route == "subdl-key":
        with lib.db() as c:
            c.execute(
                "insert or replace into settings values('subdl',?)",
                (str(d["key"]).strip(),),
            )
        return {}
    if route in {"sub-auto", "sub-search", "sub-select", "sub-upload", "sub-offset"}:
        return subtitles.action(route, d)
    if route == "play":
        playback.launch(int(d["id"]), d.get("restart") is True)
        return {}
    if route == "finish":
        video = int(d["id"])
        lib.playable(video)
        with lib.db() as c:
            c.execute(
                "insert into viewing(video,opened,finished) values(?,?,1) on conflict(video) do update set finished=1,position=0",
                (video, time.time()),
            )
        return {}
    if route == "add":
        folder = choose()
        if not folder:
            return {}
        p = Path(folder).resolve(strict=True)
        if not p.is_dir():
            raise ValueError("Choose a folder.")
        with lib.db() as c:
            c.execute("insert or ignore into roots values(?)", (str(p),))
    elif route == "remove":
        with lib.db() as c:
            c.execute("delete from roots where path=?", (d["path"],))
    elif route == "edit":
        edit(d)
    elif route == "key":
        with lib.db() as c:
            c.execute(
                "insert or replace into settings values(?,?)", ("key", d["key"].strip())
            )
    elif route not in ("refresh", "launch"):
        raise ValueError("Unknown action")
    lib.pending.set()
    return {}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, data, typ="application/json", code=200):
        if isinstance(data, dict):
            data = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", typ)
        self.send_header("Content-Length", str(len(data)))
        self.send_header(
            "Cache-Control",
            "private, max-age=86400" if typ == "image/jpeg" else "no-store",
        )
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-src https://www.youtube-nocookie.com https://www.imdb.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        )
        self.send_header("Referrer-Policy", "no-referrer")
        try:
            self.end_headers()
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def host(self):
        return self.headers.get("Host") == ORIGIN.split("//")[1]

    def do_GET(self):
        if not self.host():
            return self.send({}, code=403)
        path = self.path.split("?")[0]
        art = re.fullmatch(r"/order-art/([\w-]{1,100}\.jpg)", path)
        if art:
            try:
                return self.send(releases.order_art(art[1]), "image/jpeg")
            except (OSError, ValueError):
                return self.send({}, code=404)
        still = re.fullmatch(r"/episode-art/(tt\d{4,12})\.jpg", path)
        if still:
            try:
                return self.send(details.episode_art(still[1]), "image/jpeg")
            except (OSError, ValueError):
                return self.send({}, code=404)
        poster = re.fullmatch(r"/release-poster/(tt\d{4,12})\.jpg", path)
        if poster:
            try:
                return self.send(releases.poster(poster[1]), "image/jpeg")
            except (OSError, ValueError):
                return self.send({}, code=404)
        if path.startswith("/media/"):
            return media.serve(self)
        if path == "/health":
            return self.send({"app": "reelroom", "version": SERVICE_VERSION})
        if path == "/":
            return self.send(
                (BASE / "index.html")
                .read_bytes()
                .replace(b"__TOKEN__", TOKEN.encode()),
                "text/html; charset=utf-8",
            )
        types = {
            "/style.css": "text/css",
            "/ui.js": "application/javascript",
            "/streaming.js": "application/javascript",
            "/streaming.css": "text/css",
            "/player.js": "application/javascript",
            "/releases.js": "application/javascript",
            "/releases.css": "text/css",
            "/player.css": "text/css",
            "/horizon.svg": "image/svg+xml",
            "/icon.svg": "image/svg+xml",
        }
        if path in types:
            folder = {".css": "styles", ".js": "scripts"}.get(Path(path).suffix, "assets")
            return self.send((BASE / folder / path[1:]).read_bytes(), types[path])
        if re.fullmatch("/art/[a-f0-9]{64}.jpg", path):
            p = lib.ART / path[5:]
            if p.is_file():
                return self.send(p.read_bytes(), "image/jpeg")
        self.send({}, code=404)

    def do_POST(self):
        if (
            not self.host()
            or self.headers.get("Origin") != ORIGIN
            or self.headers.get("X-Reelroom") != TOKEN
        ):
            return self.send({}, code=403)
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if not 0 < n <= 16000000:
                raise ValueError("Request too large. Choose an image under 10 MB.")
            d = json.loads(self.rfile.read(n))
            if self.path == "/stop":
                self.send({})
                threading.Thread(target=self.server.shutdown, daemon=True).start()
                return
            result = action(self.path[1:], d)
        except lib.UnavailableVideo as e:
            return self.send({"error": str(e)}, code=410)
        except FileNotFoundError:
            return self.send(
                {
                    "error": "File unavailable. Check that the drive is connected and refresh the library."
                },
                code=410,
            )
        except Exception as e:
            msg = (
                "Choose a default Windows player for this file type."
                if getattr(e, "winerror", 0) == 1155
                else str(e)
            )
            return self.send({"error": msg or "Action failed"}, code=400)
        self.send(result)


class LocalServer(ThreadingHTTPServer):
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def main():
    browser = "--no-browser" not in sys.argv
    deadline = time.monotonic() + 20
    while True:
        try:
            server = LocalServer(("127.0.0.1", PORT), Handler)
            break
        except OSError as exc:
            if time.monotonic() > deadline:
                raise
            if exc.errno not in (13, 48, 98, 10013, 10048):
                raise
        try:
            with urlopen(ORIGIN + "/health", timeout=2) as response:
                health = json.load(response)
        except OSError:
            time.sleep(0.25)
            continue
        if health.get("app") != "reelroom":
            raise RuntimeError("The local port is already used by another application.")
        if health.get("version", 1) >= SERVICE_VERSION:
            if browser:
                webbrowser.open(ORIGIN + "/?launch")
            return
        # A shortcut launch after an upgrade replaces the previous local
        # service through its normal authenticated shutdown endpoint.
        html = urlopen(ORIGIN + "/", timeout=3).read()
        previous = re.search(rb'<meta name="session" content="([0-9a-f]{64})"', html)
        if not previous:
            raise RuntimeError(
                "Stop the previous Reelroom service in Settings, then reopen it."
            )
        req = Request(
            ORIGIN + "/stop",
            data=b"{}",
            headers={"Origin": ORIGIN, "X-Reelroom": previous[1].decode()},
        )
        with urlopen(req, timeout=4) as response:
            response.read()
        time.sleep(0.8)
    threading.Thread(target=streaming.maintain, daemon=True).start()
    threading.Thread(target=lib.worker, daemon=True).start()
    lib.pending.set()
    if browser:
        webbrowser.open(ORIGIN)
    with server:
        server.serve_forever()


def start():
    try:
        main()
    except Exception as e:
        logging.exception("Startup")
        if "--no-browser" in sys.argv:
            raise
        ctypes.windll.user32.MessageBoxW(0, str(e), "Reelroom could not start", 16)
