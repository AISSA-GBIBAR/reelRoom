"""Launch the compiled desktop host and service against a disposable library."""
import os
import re
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.request import Request, urlopen
from playwright.sync_api import sync_playwright


def port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait_url(url):
    for _ in range(120):
        try:
            return urlopen(url, timeout=1).read()
        except OSError:
            time.sleep(.25)
    raise RuntimeError("Timeout waiting for " + url)


root = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    service, debug = port(), port()
    origin = f"http://127.0.0.1:{service}"
    dev = f"http://127.0.0.1:{debug}"
    os.environ.pop("TMDB_API_KEY", None)
    os.environ.update(REELROOM_HOME=tmp + "/data", REELROOM_PORT=str(service),
                      WEBVIEW2_USER_DATA_FOLDER=tmp + "/profile",
                      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f"--remote-debugging-port={debug}")
    from backend import library
    folder = Path(tmp) / "Movies"
    folder.mkdir()
    movie = folder / "Desktop Sample (2020).mp4"
    assert library.ff(["-f", "lavfi", "-i", "color=blue:size=320x180:duration=8",
                       "-c:v", "libx264", str(movie)]).returncode == 0
    with library.db() as c:
        c.execute("insert into roots values(?)", (str(folder),))
    startup = subprocess.STARTUPINFO()
    startup.dwFlags = subprocess.STARTF_USESHOWWINDOW
    startup.wShowWindow = 7
    host = subprocess.Popen([root / "build/desktop/Reelroom.exe"], startupinfo=startup)
    token = None
    try:
        token = re.search(rb'name="session" content="([0-9a-f]+)"', wait_url(origin))[1].decode()
        wait_url(dev + "/json/version")
        with sync_playwright() as pw:
            browser = pw.chromium.connect_over_cdp(dev)
            page = browser.contexts[0].pages[0]
            page.wait_for_selector(".card", timeout=20000)
            page.locator("#search").fill("desktop")
            page.locator("#opt0").click()
            page.wait_for_selector("#titlePage h1")
            page.locator("#titlePage [data-act=play]").click()
            page.wait_for_selector("#cinema[open]")
            for _ in range(60):
                if page.locator("#screen").evaluate("v => v.currentTime > 0"):
                    break
                time.sleep(.25)
            else:
                raise AssertionError("No playback")
            page.locator("[data-p=exit]").click()
            print("PASS WebView2 desktop, bundled service, search, details and playback.")
    finally:
        if host.poll() is None:
            host.terminate()
            host.wait()
        if token:
            urlopen(Request(origin + "/stop", data=b"{}",
                            headers={"Origin": origin, "X-Reelroom":token}), timeout=5).read()
            time.sleep(2)
