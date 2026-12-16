"""A private loopback swarm with generated media. No public trackers or peers."""
import os, socket, tempfile, threading, time
from pathlib import Path
from unittest.mock import patch
from urllib.request import urlopen, Request
import libtorrent as lt

tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
root = Path(tmp.name)
os.environ["REELROOM_HOME"] = str(root / "db")
with socket.socket() as sock:
    sock.bind(("127.0.0.1",0))
    os.environ["REELROOM_PORT"] = str(sock.getsockname()[1])
from backend import streaming as st, server, media, library as lib
video = root / "Example.mp4"
assert lib.ff(["-f","lavfi","-i","testsrc2=size=320x180:rate=12:duration=110","-f","lavfi","-i","sine=duration=110","-c:v","libx264","-preset","ultrafast","-c:a","aac",str(video)]).returncode == 0
fs = lt.file_storage()
lt.add_files(fs,str(video))
creator = lt.create_torrent(fs, 65536, lt.create_torrent.v1_only)
lt.set_piece_hashes(creator,str(root))
ti = lt.torrent_info(creator.generate())
settings = dict(close_redundant_connections=False,enable_lsd=False, enable_upnp=False, enable_natpmp=False, enable_dht=False,
                listen_interfaces="127.0.0.1:0",alert_mask=int(lt.alert.category_t.storage_notification))
seed = lt.session(settings)
handle = seed.add_torrent(dict(ti=ti,save_path=str(root)))
while not handle.status().is_seeding:
    time.sleep(.1)
http = server.LocalServer(("127.0.0.1",server.PORT),server.Handler)
threading.Thread(target=http.serve_forever,daemon=True).start()
row = dict(hash=str(ti.info_hash()),name="Example",quality="1080p",provider="Local",seeds=1)
item = dict(iid="tt1234567",kind="Movies",title="Example",imdb={"id":"tt1234567"})
connect = st.Torrent.connect
row["height"]=1080
failed = dict(row,hash="0"*40,seeds=50)
lower = dict(row,quality="720p",height=720,index=0,seeds=100)
ranked=sorted([dict(row,quality="3K",seeds=400),dict(row,quality="4K",seeds=500),
               lower,row,failed],key=st.source_rank,reverse=True)
assert ranked[:3]==[failed,row,lower]
attempts=[]
session = lt.session
def local(t):
    attempts.append(t.source["height"])
    if t.source["hash"]==failed["hash"]:
        raise ValueError("Simulated unavailable peer")
    with patch.object(lt,"session",lambda _:session(settings)),patch.object(st.releases,"magnet",lambda r:"magnet:?xt=urn:btih:"+r["hash"]):
        connect(t)
    def announce():
        while not t.closed:
            if not t.handle.status().num_peers:
                t.handle.connect_peer(("127.0.0.1",seed.listen_port()))
            time.sleep(.5)
    threading.Thread(target=announce,daemon=True).start()
with patch.object(st.Torrent,"connect",local),patch.object(st,"sources",return_value=[failed,row,lower]):
    info=st.start(dict(item=item,hash=row["hash"],request="test"),server.ORIGIN)
    assert info["duration"]>=109
    token=info["token"]
    url=server.ORIGIN+"/media/"+token+"/"
    path=media.session(token).path.directory
    request=Request(url+"native",headers={"Range":"bytes=1000000-1099999"})
    assert urlopen(request).read()==video.read_bytes()[1000000:1100000]
    assert urlopen(url+"preview?at=62").read()[:2]==b"\xff\xd8"
    media.progress(dict(token=token,sequence=1,position=81,duration=110,close=True))
    assert st.history()[0]["position"]==81000
    for _ in range(60):
        if not path.exists():break
        time.sleep(.1)
    assert not path.exists(),path
    print("PASS real torrent metadata, range playback, preview, progress and cleanup")
    from playwright.sync_api import sync_playwright
    show = dict(id="tt1234568",title="Test Show",score=8.2,votes=2300,kind="TV Series")
    movie = dict(id=item["iid"],title="Example",score=8.3,votes=1000,kind="Movie")
    data = dict(overview="Generated film",guide=[dict(season=1,episode=i,title=f"Part {i}") for i in (1,2)])
    with sync_playwright() as pw,patch.object(st,"catalogue",return_value=data):
        browser=pw.chromium.launch(channel="chrome")
        p=browser.new_page()
        errors=[]
        p.on("pageerror",lambda e:errors.append(str(e)))
        p.set_default_timeout(16000)
        p.route("**/release-browse",lambda r:r.fulfill(json={"movie":[movie],"series":[show]}))
        p.route("**/release-search",lambda r:r.fulfill(json={"titles":[show] if r.request.post_data_json["kind"]=="series" else [movie]}))
        p.route("**/release-poster/*",lambda r:r.fulfill(status=404))
        p.route("**/stream-hints",lambda r:r.fulfill(json={"titles":[show] if r.request.post_data_json["kind"]=="series" else [movie]}))
        p.route("**/stream-chart",lambda r:r.fulfill(json={"entries":[show] if r.request.post_data_json["kind"]=="series" else [movie]}))
        p.goto(server.ORIGIN)
        p.locator('nav [data-name="Streaming"]').click()
        p.locator('#streamQuery').fill("Test")
        p.locator("#streamHints button").first.wait_for()
        assert "8.2" in p.locator("#streamHints").inner_text()
        p.locator("#streamHints button").first.click()
        p.locator("#onlineEpisodes .card").first.wait_for()
        assert p.locator("#onlineEpisodes .card").count()==2
        p.locator("[data-online=back]").click()
        p.locator("#streamRails .quick-play").first.click()
        assert not p.locator("#sourceDialog").is_visible()
        for _ in range(240):
            if p.locator("#screen").evaluate("e=>e.currentTime>81"): break
            p.wait_for_timeout(250)
        else: raise AssertionError((errors,p.locator("#cinemaMessage").text_content()))
        assert p.locator("#changeSource").is_visible()
        assert attempts[-2:]==[1080,1080]
        assert p.locator("#streamQuality").input_value()=="0"
        p.locator("#streamQuality").select_option("720")
        for _ in range(200):
            if attempts[-1]==720 and p.locator("#screen").evaluate("e=>e.currentTime>81 && !e.paused"):break
            p.wait_for_timeout(250)
        else: raise AssertionError((attempts,errors,p.locator("#cinemaMessage").text_content()))
        assert p.locator("#timeline").evaluate("e=>parseFloat(e.style.getPropertyValue('--buffered'))>0")
        p.locator("#changeSource").click()
        p.locator("#sourceList button").first.wait_for()
        assert p.locator("#screen").evaluate("e=>e.paused")
        p.locator("#sourceDialog [data-close]").click()
        p.locator('[data-p="subs"]').click()
        p.locator("#captionFile").set_input_files({
            "name":"stream.srt","mimeType":"text/plain",
            "buffer":b"1\n00:00:01,000 --> 00:01:49,000\nStream caption\n"})
        p.locator("#subStatus").filter(has_text="stream.srt").wait_for()
        p.locator('#subDrawer [data-p="dismiss"]').click()
        p.locator("#captionText").filter(has_text="Stream caption").wait_for()
        p.locator("[data-p=exit]").click()
        removal=p.locator("#streamRails [data-online=hide]").first
        removal.evaluate("e=>e.closest('article').scrollIntoView({block:'center'})")
        removal.locator("xpath=ancestor::article").hover()
        removal.click()
        p.locator("#streamRails [data-online=hide]").wait_for(state="detached")
        assert st.history()[0]["position"]>=81000
        assert not errors,errors
        browser.close()
        print("PASS streaming search, episode list, source selection, resume, buffer and hiding")
http.shutdown()
http.server_close()
