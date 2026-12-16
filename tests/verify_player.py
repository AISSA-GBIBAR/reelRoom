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
from backend import server as app, library as lib, media, subtitles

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


generate(
    film,
    [
        "-map",
        "0:v",
        "-map",
        "1:a",
        "-map",
        "1:a",
        "-metadata:s:a:0",
        "language=eng",
        "-metadata:s:a:1",
        "language=ara",
        "-c:v",
        "libx264",
        "-g",
        "12",
        "-c:a",
        "aac",
        "-ac",
        "2",
    ],
)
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
lib.enrich()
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
        page.locator(f'article .quick-play[data-id="{movies[0]["id"]}"]').first.click()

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
        page.get_by_role("button", name="Video information", exact=True).click()
        assert "h264" in page.locator("#mediaDetails").inner_text()
        assert "Original audio" in page.locator("#audioDelivery").inner_text()
        assert not page.locator("#playerSkip").is_visible()
        page.locator('#playerDrawer [data-p="dismiss"]').click()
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
        # Open a real preview over the paused frame and change a live subtitle setting.
        page.locator('[data-p="subs"]').click()
        page.locator('#subDrawer [data-p="subtitle-style"]').click()
        wait_for("document.querySelector('#stylePreview').open && document.querySelector('#screen').paused")
        assert page.locator("#sampleText").inner_text().strip()
        page.locator("#subColor").fill("#aaffcc")
        assert page.locator("#sampleText").evaluate("e=>getComputedStyle(e).color") == "rgb(170, 255, 204)"
        page.locator("#styleDone").click()
        waitplay()
        page.locator('#subDrawer [data-p="dismiss"]').click()
        page.locator('[data-p="toggle"]').click()
        page.locator('[data-p="preferences"]').click()
        page.locator('[data-pane="audio"]').click()
        page.locator('#playerDrawer [data-p="subtitle-style"]').click()
        page.keyboard.press("Escape")
        page.locator("#stylePreview").wait_for(state="hidden")
        assert page.locator("#screen").evaluate("v=>v.paused")
        page.locator('#playerDrawer [data-p="dismiss"]').click()
        page.locator('[data-p="toggle"]').click()
        page.locator('[data-p="forward"]').click()
        wait_for("document.querySelector('#screen').currentTime>=5")

        def interval(seconds):
            page.get_by_role("button", name="Player settings", exact=True).click()
            page.locator("#playerSkip").fill(str(seconds))
            with page.expect_response(
                lambda r: r.url == app.ORIGIN + "/player-prefs"
            ) as saved:
                page.locator("#playerSkip").press("Tab")
            assert saved.value.ok, saved.value.text()
            page.locator('#playerDrawer [data-p="dismiss"]').click()
            wait_for(
                f"""document.querySelector('[data-p="forward"]').title==='Forward {seconds}s'"""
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
        # Brief previews must not count as a resume or a Continue Watching entry.
        assert page.locator("#screen").evaluate("v=>v.currentTime") < 60
        page.locator('[data-p="exit"]').click()
        quick = page.locator(f'article .quick-play[data-id="{movies[0]["id"]}"]').first
        quick.wait_for(state="attached")
        assert not page.locator('[data-act=dismiss-watching]').count()
        assert not page.locator('.restart').count()
        quick.click()
        waitplay()
        assert page.locator("#screen").evaluate("v=>v.currentTime") < 4
        page.locator("#screen").evaluate("v=>{v.pause();v.currentTime=85}")
        wait_for("!document.querySelector('#screen').seeking")
        position = page.locator("#screen").evaluate("v=>v.currentTime")
        page.locator('[data-p="exit"]').click()
        page.locator(".watch-badge").first.wait_for()
        page.locator(f'article .quick-play[data-id="{movies[0]["id"]}"]').first.click()
        waitplay()
        assert (
            abs(page.locator("#screen").evaluate("v=>v.currentTime") - position) < 1.6
        ), (
            position,
            page.locator("#screen").evaluate("v=>v.currentTime"),
            page.locator("#playingTitle").text_content(),
            [(v["title"], v["position"]) for v in lib.items()],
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
        # Hiding from the shelf leaves the resume time available on the movie card.
        removal = page.locator('[data-act="dismiss-watching"]').first
        removal.locator("xpath=ancestor::article").hover()
        removal.click()
        wait_for("!document.querySelector('[data-act=dismiss-watching]')")
        page.locator('nav [data-name="Movies"]').click()
        movie_card = page.locator(f'#content .card[data-id="{movies[0]["id"]}"]')
        assert "Resume" in movie_card.inner_text()
        page.locator(f'#content .quick-play[data-id="{movies[0]["id"]}"]').click()
        waitplay()
        assert abs(page.locator("#screen").evaluate("v=>v.currentTime") - position) < 3
        page.locator('[data-p="preferences"]').click()
        page.locator("#speedChoice").select_option("1.5")
        assert page.locator("#screen").evaluate("v=>v.playbackRate") == 1.5
        assert "h264" in page.locator("#mediaDetails").text_content()
        page.get_by_role("button", name="Audio & subtitles").click()
        boost = page.locator("#soundBoost")
        assert boost.is_checked()
        boost.uncheck()
        wait_for("!state.playerPrefs.boost")
        boost.check()
        wait_for("state.playerPrefs.boost")
        assert "ara" in page.locator("#audioChoice option").nth(1).text_content()
        page.locator("#audioChoice").select_option("1")
        wait_for(
            "document.querySelector('#screen').currentSrc.includes('audio=1') && document.querySelector('#screen').currentTime>.1"
        )
        page.locator("#soundChoice").select_option("clarity")
        wait_for(
            "document.querySelector('#screen').currentSrc.includes('sound=clarity') && document.querySelector('#screen').currentTime>.1"
        )
        page.locator("#soundChoice").select_option("night")
        wait_for(
            "document.querySelector('#screen').currentSrc.includes('sound=night') && document.querySelector('#screen').currentTime>.1"
        )
        page.locator('[data-p="exit"]').click()
        page.locator("#cinema").wait_for(state="hidden")
        restart = page.locator(".restart").first
        restart.locator("xpath=ancestor::article").hover()
        page.once("dialog", lambda d: d.dismiss())
        restart.click()
        assert not page.locator("#cinema").is_visible()
        page.once("dialog", lambda d: d.accept())
        restart.click()
        waitplay()
        assert page.locator("#screen").evaluate("v=>v.currentTime") < 4
        page.locator('[data-p="exit"]').click()
        page.locator("#cinema").wait_for(state="hidden")
        # Only the disposable second copy is deleted from the test drive.
        import shutil

        extra = root / "Other copy" / film.name
        extra.parent.mkdir()
        shutil.copyfile(film, extra)
        lib.register(extra)
        page.reload()
        page.locator('nav [data-name="Movies"]').click()
        versions = page.get_by_role("button", name="2 versions")
        versions.locator("xpath=ancestor::article").hover()
        versions.click()
        page.locator("#versionsDialog[open] .version-row").nth(1).wait_for()
        assert page.locator(".version-row").count() == 2
        page.once("dialog", lambda dialog: dialog.accept())
        page.locator(".version-row").filter(has_text="Other copy").get_by_title(
            "Delete this file from disk"
        ).click()
        page.locator("#versionsDialog").wait_for(state="hidden")
        assert film.exists() and not extra.exists()
        parked = base / "disconnected"
        root.rename(parked)
        page.reload()
        page.locator('.rail [data-act="nav"][data-name="Movies"]').click()
        assert page.locator("#unavailable .card").count() == 2
        page.locator("#unavailable .card").first.click()
        assert not page.locator("#cinema").is_visible()
        page.wait_for_selector("#titlePage .offline-label")
        page.locator("[data-act=return-title]").click()
        page.wait_for_selector("#unavailable")
        parked.rename(root)
        page.get_by_role("button", name="Refresh", exact=True).click()
        wait_for(
            "!document.querySelector('#unavailable') && document.querySelectorAll('#content .card').length===2"
        )
        assert not errors, errors
        browser.close()
finally:
    server.shutdown()
    server.server_close()
    import logging

    logging.shutdown()
    temp.cleanup()
print(
    "PASS playback, five-minute seeks, queue, subtitles, audio tracks, speed, offline drives, version deletion and saved resume history."
)
