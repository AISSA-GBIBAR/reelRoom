"""Isolated integration check. Requires Playwright and installed Chrome."""

import os, tempfile, threading, shutil, json, time, io, urllib.request, urllib.error, socket
from pathlib import Path
from unittest.mock import patch
from playwright.sync_api import sync_playwright
from PIL import Image

tmp = tempfile.TemporaryDirectory()
base = Path(tmp.name)
os.environ["REELROOM_HOME"] = str(base / "db")
os.environ.pop("TMDB_API_KEY", None)
with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    os.environ["REELROOM_PORT"] = str(sock.getsockname()[1])
import app, library as lib
app.media.save_prefs({"player":"windows"})

# A folder named TV can contain an entire mixed library.
mixed = base / "TV"
film = mixed / "FILMs" / "Collection" / "Example (2012)" / "Example.1080p.mp4"
film.parent.mkdir(parents=True)
film.touch()
assert lib.detect(film)["year"] == "2012"
assert lib.detect(mixed / "Personal" / "Holiday.mp4")["kind"] == "Other Videos"
show = lib.detect(
    mixed / "Sons.of.Anarchy" / "Season 1" / "Sons.of.Anarchy.S01E13.The.Revelator.mkv"
)
assert (show["kind"], show["series"], show["season"], show["episode"]) == (
    "TV Series",
    "Sons of Anarchy",
    1,
    13,
)
with lib.db() as c:
    c.execute("insert into roots values(?)", (str(mixed),))
lib.scan()
with lib.db() as c:
    c.execute(
        "update videos set meta=?, edits=?, frame=?",
        (
            json.dumps(dict(lib.detect(film), kind="TV Series")),
            json.dumps({"title": "My corrected title"}),
            "cached.jpg",
        ),
    )
lib.scan()
corrected = lib.items()[0]
assert (corrected["kind"], corrected["title"], corrected["frame"]) == (
    "Movies",
    "My corrected title",
    "cached.jpg",
)
with lib.db() as c:
    c.execute("delete from roots where path=?", (str(mixed),))

root = base / "Videos"
season = root / "Café" / "Season 1"
season.mkdir(parents=True)
movie = root / "Arrival (2016).mp4"
assert (
    lib.ff(
        [
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=320x180:rate=10",
            "-t",
            "2",
            "-c:v",
            "mpeg4",
            str(movie),
        ]
    ).returncode
    == 0
)
ep = season / "Café.S01E02.Pilot.mp4"
shutil.copy(movie, ep)
shutil.copy(movie, root / "Holiday.mp4")
img = base / "custom.png"
Image.new("RGB", (110, 170), "orange").save(img)
played = []
server = app.ThreadingHTTPServer(("127.0.0.1", app.PORT), app.Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
threading.Thread(target=lib.worker, daemon=True).start()


def wait():
    for _ in range(300):
        if not lib.pending.is_set() and not lib.status["busy"]:
            return
        time.sleep(0.1)
    raise AssertionError(lib.status)


with patch.object(app, "choose", return_value=str(root)), patch.object(
    os, "startfile", side_effect=played.append
), sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True)
    page = browser.new_page(viewport={"width": 1320, "height": 850})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(app.ORIGIN)
    page.wait_for_selector("h1")
    page.screenshot(path=str(Path(tempfile.gettempdir()) / "reel-home.png"))
    page.get_by_text("Add video folder", exact=True).click()
    page.wait_for_selector(".card", timeout=20000)
    wait()
    print(
        "Scan",
        lib.status,
        [(v["title"], v["kind"], bool(v["art"])) for v in lib.items()],
        flush=True,
    )
    assert len(lib.items()) == 3 and all(v["art"] for v in lib.items())
    # Cached movie, series and episode scores must use their own IMDb IDs.
    sample = lib.items()
    film = next(v for v in sample if v["kind"] == "Movies")
    pilot = next(v for v in sample if v["kind"] == "TV Series")
    series_key = lib.query(pilot)
    with lib.db() as c:
        c.execute(
            "insert or replace into covers values(?,?)", (series_key, film["art"])
        )
        assert pilot["frame"]
        for k, i in [
            (lib.query(film), "tt1000001"),
            (series_key, "tt1000002"),
            (lib.episode_key(series_key, pilot), "tt1000003"),
        ]:
            c.execute(
                "insert into external_ids values(?,?,?,?)", (k, 1, i, time.time())
            )
    with lib.gzip.open(lib.HOME / "title.ratings.tsv.gz", "wb") as gz:
        gz.write(
            b"tconst\taverageRating\tnumVotes\ntt1000001\t7.4\t10\ntt1000002\t8.0\t80\ntt1000003\t9.1\t20\n"
        )
    with patch.object(
        lib, "urlopen", side_effect=AssertionError("Unexpected network use")
    ):
        lib.refresh_scores()
    page.reload()
    page.wait_for_selector(".card")
    assert page.locator('article a[href$="/tt1000001/"]').inner_text().find("7.4") >= 0
    assert page.locator('article a[href$="/tt1000002/"]').inner_text().find("8.0") >= 0
    page.screenshot(
        path=str(Path(tempfile.gettempdir()) / "reel-library.png"), full_page=True
    )
    page.locator("#search").fill("caf")
    page.keyboard.press("ArrowDown")
    page.keyboard.press("Enter")
    page.get_by_text("Season 1", exact=True).click()
    assert (
        page.locator(".card .poster img").get_attribute("src")
        == "/art/" + pilot["frame"]
    )
    assert "9.1" in page.locator('article a[href$="/tt1000003/"]').inner_text()
    with page.expect_response(lambda response: response.url == app.ORIGIN + "/play") as launch:
        page.locator(".card").click()
    assert launch.value.ok
    assert played == [str(ep)], played
    assert next(v for v in lib.items() if v["id"] == pilot["id"])["opened"] > 0
    page.locator(".edit").click()
    page.locator("[name=title]").fill("Renamed pilot")
    page.locator("[name=episode]").fill("4")
    page.locator("#upload").set_input_files(str(img))
    page.get_by_text("Save changes").click()
    page.wait_for_selector("#editor", state="hidden")
    wait()
    ep2 = season / "Café.S01E04.mp4"
    ep.rename(ep2)
    shutil.copy(movie, root / "Extra.mp4")
    page.get_by_text("Refresh", exact=True).click()
    page.wait_for_timeout(350)
    wait()
    page.reload()
    page.wait_for_selector(".card")
    page.locator("#search").fill("renamed")
    page.wait_for_selector("#opt0")
    v = next(v for v in lib.items() if v["title"] == "Renamed pilot")
    assert v["episode"] == 4 and v["custom"] == v["art"] and len(lib.items()) == 4
    page.set_viewport_size({"width": 390, "height": 844})
    page.locator(".brand").click()
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    page.locator("[data-act=settings]").click()
    page.wait_for_selector("#settings[open]")
    assert not errors, errors
    browser.close()
for origin, token in [("https://example.org", app.TOKEN), (app.ORIGIN, "bad")]:
    try:
        urllib.request.urlopen(
            urllib.request.Request(
                app.ORIGIN + "/play",
                data=b'{"id":1}',
                headers={"Origin": origin, "X-Reelroom": token},
            )
        )
        raise AssertionError()
    except urllib.error.HTTPError as e:
        assert e.code == 403
with patch.object(
    lib,
    "fetch",
    side_effect=[
        json.dumps(
            {
                "results": [
                    dict(
                        title="Arrival", release_date="2016-01-01", poster_path="/a.jpg"
                    )
                ]
            }
        ).encode(),
        img.read_bytes(),
    ],
):
    assert lib.lookup(json.dumps(["movie", "arrival", "2016"]), "test")
with lib.db() as c:
    c.execute("insert into roots values(?)", (str(season),))
lib.scan()
assert len(lib.items()) == 4
movie.unlink()
lib.scan()
assert len(lib.items()) == 3
root.rename(base / "Disconnected")
lib.scan()
assert not lib.items()
(base / "Disconnected").rename(root)
lib.scan()
assert any(v.get("custom") for v in lib.items())
server.shutdown()
server.server_close()
print(
    "PASS: browser, playback dispatch (mocked), thumbnails, simulated poster lookup, edits, renames, overlapping folders, disconnection and origin checks."
)
import logging

logging.shutdown()
tmp.cleanup()
