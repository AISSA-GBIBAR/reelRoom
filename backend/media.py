"""Authenticated local media sessions, seeking, previews and watch progress."""

import functools
import json
import math
import re
import secrets
import subprocess
import threading
import time
from dataclasses import dataclass, field
from urllib.parse import urlsplit, parse_qs

from backend import library as lib

DEFAULTS = dict(
    player="app",
    language="AR",
    skip=5,
    shift=0.5,
    size=30,
    width=85,
    background="#000000",
    color="#ffffff",
    opacity=0.65,
    volume=1,
    speed=1,
    boost=True,
    sound="original",
)
FORMATS = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,asf,mpeg,mpegts,flv,ogg,rm,mxf,dv,mpegvideo,asf_o,h264,hevc,av1,ivf,m4v,nut,w64,amv,yuv4mpegpipe,flic,wtv"
LOCK = threading.RLock()
SESSIONS = {}
PREVIEWS = threading.BoundedSemaphore(2)


def prefs():
    with lib.db() as c:
        row = c.execute("select v from settings where k='playback_prefs'").fetchone()
    return DEFAULTS | (json.loads(row[0]) if row else {})


def number(val, low, high):
    x = float(val)
    if not math.isfinite(x) or not low <= x <= high:
        raise ValueError(f"Enter a number from {low} to {high}.")
    return x


def save_prefs(data):
    ranges = dict(
        skip=(0.1, 86400),
        shift=(0.01, 3600),
        size=(12, 80),
        width=(20, 100),
        opacity=(0, 1),
        volume=(0, 1),
        speed=(0.25, 3),
    )
    with LOCK:
        values = prefs()
        for k, v in data.items():
            if k in ranges:
                values[k] = number(v, *ranges[k])
            elif k in ("background", "color") and re.fullmatch(
                r"#[0-9a-fA-F]{6}", str(v)
            ):
                values[k] = v
            elif k == "player" and v in ("app", "windows"):
                values[k] = v
            elif k == "boost" and isinstance(v, bool):
                values[k] = v
            elif k == "sound" and v in ("original", "night", "dialogue", "clarity"):
                values[k] = v
            elif k == "language" and re.fullmatch(
                r"[A-Za-z]{2,3}(?:-[A-Za-z]{2,4})?", str(v)
            ):
                values[k] = v.upper()
            else:
                raise ValueError("Invalid player setting.")
        with lib.db() as c:
            c.execute(
                "insert or replace into settings values('playback_prefs',?)",
                (json.dumps(values),),
            )
    return values


def inputs(path):
    if hasattr(path, "url"):
        return ["-protocol_whitelist","http,tcp","-format_whitelist",FORMATS,"-i",path.url]
    return [
        "-protocol_whitelist",
        "file",
        "-format_whitelist",
        FORMATS,
        "-i",
        str(path),
    ]


@functools.lru_cache(maxsize=128)
def probe(path, stamp):
    args = inputs(path)
    if hasattr(path,"url"):
        args = ["-analyzeduration","900000","-probesize","1048576","-rw_timeout","10000000",*args]
    info = lib.ff(args).stderr.decode("utf-8", "replace")
    video = next(
        (s for s in info.splitlines() if "Video: " in s and "(attached pic)" not in s),
        "",
    )
    if not video:
        raise ValueError("FFmpeg could not read a video stream in this file.")

    def codec(kind, line):
        hit = re.search(kind + r": (\w+)", line)
        return hit[1] if hit else ""

    streams = [s.strip() for s in info.splitlines() if re.search(r"Stream #\d+:\d+", s)]
    audios = [s for s in streams if "Audio: " in s]
    audio = audios[0] if audios else ""
    tracks = []
    for line in audios:
        language = re.search(r"\(([a-zA-Z]{2,3})\): Audio:", line)
        tracks.append(
            " · ".join(
                filter(
                    None, [language[1] if language else "", line.split("Audio: ", 1)[1]]
                )
            )
        )
    dur = re.search(r"Duration: (\d+):(\d+):([\d.]+)", info)
    duration = (
        sum(float(t) * w for t, w in zip(dur.groups(), (3600, 60, 1))) if dur else 0
    )
    vc = codec("Video", video)
    ac = codec("Audio", audio)
    hdr = bool(re.search(r"smpte2084|arib-std-b67|DOVI configuration", info, re.I))
    mime = {
        "h264": "avc1.640028",
        "hevc": "hvc1.2.4.L153.B0",
        "av1": "av01.0.08M.08",
        "vp9": "vp9",
        "vp8": "vp8",
    }.get(vc, "")
    audio_mime = {
        "aac": "mp4a.40.2",
        "mp3": "mp3",
        "opus": "opus",
        "vorbis": "vorbis",
    }.get(ac, "")
    suffix = path.suffix.lower()
    container = (
        "video/mp4"
        if suffix in (".mp4", ".m4v", ".mov")
        else {".mkv": "video/x-matroska", ".webm": "video/webm"}.get(suffix, "")
    )
    direct = (
        (container + '; codecs="' + ",".join(filter(None, [mime, audio_mime])) + '"')
        if container and mime and (not ac or audio_mime)
        else ""
    )
    dimensions = re.search(r"\b(\d{2,5}x\d{2,5})\b", video)
    return dict(
        duration=duration,
        vc=vc,
        tracks=tracks,
        audioCodecs=[codec("Audio", line) for line in audios],
        resolution=dimensions[1] if dimensions else "",
        streamDetails=[
            line
            for line in streams
            if any(kind in line for kind in ("Video:", "Audio:", "Subtitle:"))
        ],
        fileType=path.suffix.lstrip(".").upper(),
        ac=ac,
        hdr=hdr,
        direct=direct,
        container=container,
        copyVideo=vc in ("h264", "hevc")
        and not ("High 10" in video or "yuv422" in video or "yuv444" in video),
        videoMime=('video/mp4; codecs="' + mime + '"') if mime else "",
    )


@dataclass
class Session:
    video: int
    opened: float
    info: dict
    path: object
    asset: str
    sequence: int = -1
    touched: float = field(default_factory=time.monotonic)
    choices: dict = field(default_factory=dict)
    stream: object = None
    remote: dict = None


def start(video, restart=False):
    path = lib.playable(video)
    st = path.stat()
    with lib.db() as c:
        info = probe(path, st.st_mtime_ns)
        prior = c.execute(
            "select position,finished from viewing where video=?", (video,)
        ).fetchone()
        position = lib.resume_ms(prior, restart) / 1000
        opened = time.time()
        c.execute(
            "insert into viewing(video,opened,position,duration) values(?,?,?,?) on conflict(video) do update set opened=excluded.opened,finished=0,position=excluded.position,duration=excluded.duration",
            (video, opened, round(position * 1000), round(info["duration"] * 1000)),
        )
    token = secrets.token_hex(24)
    with LOCK:
        for old, s in list(SESSIONS.items()):
            if time.monotonic() - s.touched > 3600:
                close(old)
        SESSIONS[token] = Session(
            video, opened, info, path, f"{video}-{st.st_size}-{st.st_mtime_ns}"
        )
    return dict(token=token, position=position, **info)


def session(token):
    with LOCK:
        s = SESSIONS.get(token)
        if not s:
            raise ValueError("Reopen this video to start a new session.")
        s.touched = time.monotonic()
        return s


def close(token):
    with LOCK:
        s = SESSIONS.pop(token, None)
        if s and s.stream and s.stream.poll() is None:
            s.stream.kill()
        if s and s.remote:
            threading.Thread(target=s.path.close, daemon=True).start()


def progress(data):
    with LOCK:
        s = session(data["token"])
        seq = int(data["sequence"])
        if seq > s.sequence:
            duration = number(data.get("duration") or s.info["duration"], 0, 1e9)
            pos = number(data["position"], 0, 1e9)
            if duration:
                pos = min(pos, duration)
            with lib.db() as c:
                c.execute(
                    ("update stream_history set position=?,duration=?,finished=? where id=? and opened=?" if s.remote else
                     "update viewing set position=?,duration=?,finished=? where video=? and opened=?"),
                    (
                        round(pos * 1000),
                        round(duration * 1000),
                        int(data.get("ended") is True),
                        s.video,
                        s.opened,
                    ),
                )
            s.sequence = seq
        if data.get("close"):
            close(data["token"])
    return {}


def native(handler, path, mime):
    size = path.size if hasattr(path,"chunks") else path.stat().st_size
    value = handler.headers.get("Range")
    first, last = 0, size - 1
    if value:
        match = re.fullmatch(r"bytes=(\d*)-(\d*)", value.strip())
        if match and any(match.groups()):
            a, b = match.groups()
            first = int(a) if a else max(0, size - int(b))
            last = min(int(b), size - 1) if a and b else size - 1
        else:
            first = size
        if first > last or first >= size:
            handler.send_response(416)
            handler.send_header("Content-Range", f"bytes */{size}")
            handler.end_headers()
            return
    handler.send_response(206 if value else 200)
    handler.send_header("Content-Type", mime or "application/octet-stream")
    handler.send_header("Accept-Ranges", "bytes")
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Content-Length", str(last - first + 1))
    if value:
        handler.send_header("Content-Range", f"bytes {first}-{last}/{size}")
    handler.end_headers()
    if hasattr(path,"chunks"):
        handler.close_connection = True
        try:
            for chunk in path.chunks(first,last):
                handler.wfile.write(chunk)
        except (RuntimeError, OSError):
            pass
        return
    with path.open("rb") as file:
        file.seek(first)
        remaining = last - first + 1
        while remaining:
            chunk = file.read(min(262144, remaining))
            if not chunk:
                break
            handler.wfile.write(chunk)
            remaining -= len(chunk)


def conversion(s, start, copy, audio=0, sound="original", encoding="aac"):
    args = [
        "-ss",
        f"{start:.3f}",
        *inputs(s.path),
        "-map",
        "0:V:0",
        "-map",
        f"0:a:{audio}?",
        "-sn",
        "-dn",
    ]
    if copy and s.info["copyVideo"]:
        args += ["-c:v", "copy"]
        if s.info["vc"] == "hevc":
            args += ["-tag:v", "hvc1"]
    else:
        vf = "scale=w='min(1920,iw)':h=-2:force_divisible_by=2,pad=ceil(iw/2)*2:ceil(ih/2)*2"
        if s.info["hdr"]:
            vf = (
                "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,"
                + vf
            )
        args += [
            "-vf",
            vf + ",format=yuv420p",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-tune",
            "zerolatency",
            "-crf",
            "21",
            "-g",
            "48",
            "-threads",
            "4",
        ]
    # Keep channel layout and leave headroom after equalization. Compensate
    # for the limiter's lookahead so the soundtrack stays aligned with video.
    limiter = "alimiter=limit=0.94:level=false:latency=true"
    if sound == "clarity":
        args += ["-af", "equalizer=f=280:t=q:w=1:g=-1.5,equalizer=f=2700:t=q:w=0.9:g=2,treble=g=1:f=8500," + limiter]
    elif sound == "night":
        args += ["-af", "acompressor=threshold=0.09:ratio=5:makeup=1.5," + limiter]
    elif sound == "dialogue":
        args += ["-af", "highpass=f=70,equalizer=f=2000:t=q:w=1:g=4," + limiter]
    codecs = s.info["audioCodecs"]
    if encoding == "copy" and sound == "original" and audio < len(codecs) and codecs[audio] in ("aac", "mp3", "ac3", "eac3", "flac", "alac", "opus"):
        args += ["-c:a", "copy", "-strict", "experimental"]
    elif encoding == "flac":
        args += ["-c:a", "flac", "-sample_fmt", "s32", "-compression_level", "1", "-strict", "experimental"]
    else:
        track = s.info["tracks"][audio] if audio < len(codecs) else ""
        bitrate = "768k" if re.search(r"\b[5-7]\.[01]\b|[6-8] channels", track) else "320k"
        args += ["-c:a", "aac", "-b:a", bitrate]
    return args + [
        "-movflags",
        "+frag_keyframe+empty_moov+default_base_moof",
        "-frag_duration",
        "500000",
        "-f",
        "mp4",
        "pipe:1",
    ]


def stream(handler, s, start, copy, audio=0, sound="original", encoding="aac"):
    proc = subprocess.Popen(
        [
            lib.imageio_ffmpeg.get_ffmpeg_exe(),
            "-nostdin",
            "-loglevel",
            "error",
            *conversion(s, start, copy, audio, sound, encoding),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    try:
        with LOCK:
            if s.stream and s.stream.poll() is None:
                s.stream.kill()
            s.stream = proc
        chunk = proc.stdout.read1(65536)
        if not chunk:
            return handler.send(
                {"error": "Conversion failed for this video."}, code=422
            )
        handler.send_response(200)
        handler.send_header("Content-Type", "video/mp4")
        handler.send_header("Cache-Control", "no-store")
        handler.send_header("Connection", "close")
        handler.end_headers()
        while chunk:
            handler.wfile.write(chunk)
            chunk = proc.stdout.read1(131072)
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.stdout.close()
        proc.wait()
        with LOCK:
            if s.stream is proc:
                s.stream = None


@functools.lru_cache(maxsize=96)
def preview(path, asset, second):
    with PREVIEWS:
        result = lib.ff(
            [
                "-ss",
                str(second),
                *inputs(path),
                "-map",
                "0:V:0",
                "-frames:v",
                "1",
                "-vf",
                "scale=240:-2",
                "-f",
                "image2pipe",
                "-c:v",
                "mjpeg",
                "pipe:1",
            ]
        )
    return result.stdout


def serve(handler):
    url = urlsplit(handler.path)
    match = re.fullmatch(r"/media/([a-f0-9]{48})/(native|stream|preview)", url.path)
    if not match:
        return handler.send({}, code=404)
    try:
        s = session(match[1])
        path = s.path if s.remote else lib.playable(s.video)
        if path != s.path:
            raise ValueError("Video moved. Reopen it.")
        query = parse_qs(url.query)
        sec = number(query.get("at", ["0"])[0], 0, s.info["duration"] or 1e8)
        if match[2] == "native":
            return native(handler, path, s.info["container"])
        if match[2] == "stream":
            track = int(query.get("audio", ["0"])[0])
            sound = query.get("sound", ["original"])[0]
            if not 0 <= track < max(1, len(s.info["tracks"])) or sound not in (
                "original",
                "dialogue",
                "clarity",
                "night",
            ):
                raise ValueError("Invalid audio selection")
            return stream(handler, s, sec, query.get("copy") == ["1"], track, sound, query.get("encoding", ["aac"])[0])
        data = preview(path, s.asset, int(sec))
        return handler.send(data, "image/jpeg") if data else handler.send({}, code=404)
    except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
        pass
    except (OSError, ValueError, subprocess.SubprocessError):
        handler.send({}, code=404)
