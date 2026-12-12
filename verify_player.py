"""Browser playback checks with generated videos and an isolated library."""

import io, json, os, socket, tempfile, threading, zipfile, time
from pathlib import Path
from unittest.mock import patch
from playwright.sync_api import sync_playwright

temp = tempfile.TemporaryDirectory()
base = Path(temp.name)
os.environ["REELROOM_HOME"] = str(base / "db")
with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    os.environ["REELROOM_PORT"] = str(sock.getsockname()[1])
import app, library as lib, media, subtitles

root = base / "Movies"
root.mkdir()
film = root / "A Film (2022).BluRay.1080p-GROUP.mp4"
mk = root / "B Film (2021).mkv"


def generate(out, codecs):
    res = lib.ff(
        [
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=320x180:r=12",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=120:sample_rate=44100",
            "-t",
            "32",
            *codecs,
            str(out),
        ]
    )
    assert res.returncode == 0, res.stderr[-800:]


generate(film, ["-c:v", "libx264", "-g", "12", "-c:a", "aac", "-ac", "2"])
generate(
    mk,
    [
        "-c:v",
        "libx265",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p10le",
        "-color_trc",
        "smpte2084",
        "-color_primaries",
        "bt2020",
        "-colorspace",
        "bt2020nc",
        "-c:a",
        "ac3",
    ],
)
# Extend duration using stream copy so five-minute seeking is tested without encoding a feature.
for clip in (film, mk):
    extended = clip.with_name("extended" + clip.suffix)
    loop = lib.ff(
        [
            "-stream_loop",
            "10",
            "-i",
            str(clip),
            "-map",
            "0",
            "-c",
            "copy",
            str(extended),
        ]
    )
    assert loop.returncode == 0, loop.stderr[-800:]
    extended.replace(clip)
with lib.db() as c:
    c.execute("insert into roots values(?)", (str(root),))
    c.execute("insert into settings values('subdl','test')")
lib.scan()
movies = sorted(lib.items(), key=lambda item: item["title"])
with lib.db() as c:
    c.execute(
        "insert into viewing(video,opened,finished) values(?,?,1)",
        (movies[1]["id"], time.time()),
    )
    c.execute(
        "insert into external_ids values(?,?,?,?)",
        (lib.query(movies[1]), 1, "tt1000001", time.time()),
    )
    c.execute("insert into ratings values(?,?,?)", ("tt1000001", 8.0, 100))
text = "1\n00:00:00,010 --> 00:00:30,000\nمرحبا\n".encode()
archive = io.BytesIO()
with zipfile.ZipFile(archive, "w") as z:
    z.writestr(film.stem + ".srt", text)


def provider(route, params):
    if "download" in route:
        return archive.getvalue()
    return json.dumps(
        {
            "status": True,
            "subtitles": [
                {
                    "n_id": "xyz",
                    "language": "AR",
                    "release_name": film.stem,
                    "unpack_files": [
                        {
                            "name": film.stem + ".srt",
                            "language": "AR",
                            "release_name": film.stem,
                        }
                    ],
                }
            ],
        }
    ).encode()


server = app.LocalServer(("127.0.0.1", app.PORT), app.Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
try:
    with patch.object(
        subtitles, "request", side_effect=provider
    ), sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        page = browser.new_page(viewport={"width": 1280, "height": 760})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(app.ORIGIN)
        page.locator("article .card").first.click()

        def wait_for(expr, timeout=12000):
            deadline = time.monotonic() + timeout / 1000
            while time.monotonic() < deadline:
                if page.evaluate(expr):
                    return
                page.wait_for_timeout(100)
            raise AssertionError(
                (
                    expr,
                    errors,
                    page.locator("#cinemaMessage").text_content(),
                    page.locator("#screen").evaluate(
                        "v=>[v.error?.message,v.readyState,v.duration,v.currentTime,v.paused]"
                    ),
                    page.locator("#subStatus").text_content(),
                )
            )

        def waitplay():
            wait_for(
                "document.querySelector('#screen').currentTime > .3 && !document.querySelector('#screen').paused",
                timeout=18000,
            )

        waitplay()
        assert "/native" in page.locator("#screen").get_attribute("src")
        wait_for("document.querySelector('#captionText').textContent==='مرحبا'")
        page.keyboard.press("c")
        assert page.locator("#captionText").text_content() == ""
        page.keyboard.press("c")
        page.keyboard.press("f")
        wait_for("!!document.fullscreenElement")
        assert page.evaluate(
            "getComputedStyle(document.documentElement).overflowY==='hidden' && document.documentElement.clientWidth===innerWidth"
        )
        page.keyboard.press("f")
        wait_for("!document.fullscreenElement")
        page.locator('[data-p="forward"]').click()
        wait_for("document.querySelector('#screen').currentTime>=5")

        def interval(seconds):
            page.get_by_role("button", name="Player settings", exact=True).click()
            page.locator("#playerSkip").fill(str(seconds))
            page.locator("#playerSkip").press("Tab")
            page.locator('#playerDrawer [data-p="dismiss"]').click()
            assert (
                page.locator('[data-p="forward"]').get_attribute("title")
                == f"Forward {seconds}s"
            )

        interval(300)
        page.locator('[data-p="forward"]').click()
        wait_for("document.querySelector('#screen').currentTime>=300")
        page.locator('[data-p="rewind"]').click()
        wait_for("document.querySelector('#screen').currentTime<30")
        interval(5)
        page.locator('[data-p="subs"]').click()
        page.locator('[data-p="later"]').click()
        assert "+0.5" in page.locator("#offsetValue").text_content()
        page.locator("#captionFile").set_input_files(
            {"name": "my.srt", "mimeType": "text/plain", "buffer": text}
        )
        wait_for("document.querySelector('#subStatus').textContent==='my.srt'")
        page.locator('#subDrawer [data-p="dismiss"]').click()
        page.locator("#timeline").hover()
        wait_for("document.querySelector('#hoverFrame img').naturalWidth>0")
        page.locator('[data-p="toggle"]').click()
        position = page.locator("#screen").evaluate("v=>v.currentTime")
        page.locator('[data-p="exit"]').click()
        page.locator(".watch-badge").first.wait_for()
        page.locator("article .card").first.click()
        waitplay()
        assert (
            abs(page.locator("#screen").evaluate("v=>v.currentTime") - position) < 1.6
        )
        page.locator('[data-p="queue"]').click()
        assert page.locator("#screen").evaluate("v=>v.paused")
        assert page.locator("#queueList img").count() == 2
        assert "Completed" in page.locator("#queueList").inner_text()
        assert "Resume" in page.locator("#queueList").inner_text()
        assert "8.0/10" in page.locator("#queueList").inner_text()
        arrow = page.locator('[data-p="queue"]').bounding_box()
        assert abs(arrow["x"] + arrow["width"] / 2 - 640) < 2
        page.locator('#queueDrawer [data-p="dismiss"]').click()
        waitplay()
        page.locator('[data-p="queue"]').click()
        page.locator("#queueList button").last.click()
        waitplay()
        assert "/stream" in page.locator("#screen").get_attribute("src")
        page.evaluate(
            """window.seekMessages=[];new MutationObserver(()=>{let m=document.querySelector('#cinemaMessage');if(!m.hidden)seekMessages.push(m.textContent)}).observe(document.querySelector('#cinemaMessage'),{childList:true,attributes:true})"""
        )
        page.locator('[data-p="forward"]').click()
        wait_for(
            "Number(document.querySelector('#timeline').value)>=5 && document.querySelector('#screen').readyState>=2 && document.querySelector('#seekFrame').hidden"
        )
        interval(300)
        page.locator('[data-p="forward"]').click()
        wait_for(
            "Number(document.querySelector('#timeline').value)>=305 && document.querySelector('#screen').readyState>=2 && document.querySelector('#seekFrame').hidden"
        )
        page.locator('[data-p="rewind"]').click()
        wait_for(
            "Number(document.querySelector('#timeline').value)<30 && document.querySelector('#screen').readyState>=2 && document.querySelector('#seekFrame').hidden"
        )
        assert not page.evaluate("seekMessages.some(x=>/loading|buffering/i.test(x))")
        page.locator("#timeline").evaluate(
            "e=>{e.value=Number(e.max)-.6;e.dispatchEvent(new Event('change'))}"
        )
        wait_for(
            "document.querySelector('#cinemaMessage').textContent.includes('Completed')",
            timeout=20000,
        )
        page.locator('[data-p="exit"]').click()
        page.get_by_text("✓ Completed", exact=True).first.wait_for()
        assert not errors, errors
        browser.close()
finally:
    server.shutdown()
    server.server_close()
    import logging

    logging.shutdown()
    temp.cleanup()
print(
    "PASS direct H.264/AAC stereo, HDR HEVC/AC3 conversion, search/download, subtitle upload, sync, shortcuts, timeline preview, queue, resume and completed badges."
)
