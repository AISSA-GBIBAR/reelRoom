"""Release-aware SubDL search and local subtitle storage."""

import base64
import html
import io
import json
import re
import secrets
import subprocess
import time
import zipfile
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from backend import library as lib
from backend import media

LIMIT = 4 * 1024 * 1024
FORMATS = {".srt": "srt", ".vtt": "webvtt", ".ass": "ass", ".ssa": "ass"}
with lib.db() as c:
    c.execute(
        "create table if not exists subtitles(asset text, lang text, name text, cues text, offset real default 0, primary key(asset,lang))"
    )


class Redirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        host = urlsplit(newurl)
        if host.scheme != "https" or host.hostname not in (
            "api.subdl.com",
            "dl.subdl.com",
            "subdl.com",
        ):
            raise ValueError("SubDL returned an unexpected download address.")
        out = super().redirect_request(req, fp, code, msg, headers, newurl)
        if out and host.hostname != "api.subdl.com":
            out.remove_header("Authorization")
        return out


def request(endpoint, params):
    key = lib.settings().get("subdl", "")
    if not key:
        raise ValueError("Add a SubDL key in Settings to search online.")
    req = Request(
        "https://api.subdl.com/api/v2/" + endpoint + "?" + urlencode(params),
        headers={"Authorization": "Bearer " + key, "User-Agent": "Reelroom/1"},
    )
    try:
        with build_opener(Redirect()).open(req, timeout=12) as result:
            data = result.read(12 * 1024 * 1024 + 1)
    except HTTPError as e:
        message = {
            401: "Check your SubDL API key.",
            403: "SubDL denied this request.",
            429: "SubDL's request limit was reached. Try again later.",
        }
        raise ValueError(
            message.get(e.code, f"SubDL returned HTTP {e.code}.")
        ) from None
    except (TimeoutError, URLError, OSError):
        raise ValueError(
            "SubDL is unavailable. Try again or load a subtitle file."
        ) from None
    if len(data) > 12 * 1024 * 1024:
        raise ValueError("SubDL download is too large.")
    return data


def release(name):
    value = Path(str(name)).name
    # Strip only recognized container/subtitle suffixes. Release groups are significant.
    if Path(value).suffix.lower() in lib.EXT | FORMATS.keys():
        value = Path(value).stem
    return " ".join(re.findall(r"[^\W_]+", value.casefold()))


def lang_code(value):
    code = str(value).upper()
    if not re.fullmatch(r"[A-Z]{2,3}(?:-[A-Z]{2,4})?", code):
        raise ValueError("Invalid subtitle language.")
    return code


def local(s, lang):
    with lib.db() as c:
        r = c.execute(
            "select name,cues,offset from subtitles where asset=? and lang=?",
            (s.asset, lang),
        ).fetchone()
    if r:
        return dict(name=r["name"], cues=json.loads(r["cues"]), offset=r["offset"])


def timestamp(stamp):
    result = 0
    for part in stamp.split(":"):
        result = result * 60 + float(part)
    return result


def decode(data, lang):
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1256" if lang == "AR" else "cp1252", errors="replace")


def import_file(s, lang, name, data, automatic=False):
    suffix = Path(name).suffix.lower()
    if suffix not in FORMATS or len(data) > LIMIT:
        raise ValueError("Choose an SRT, WebVTT, ASS or SSA file under 4 MB.")
    cmd = [
        lib.imageio_ffmpeg.get_ffmpeg_exe(),
        "-nostdin",
        "-v",
        "error",
        "-protocol_whitelist",
        "pipe",
        "-f",
        FORMATS[suffix],
        "-i",
        "pipe:0",
        "-f",
        "webvtt",
        "pipe:1",
    ]
    out = subprocess.run(
        cmd,
        input=decode(data, lang).encode(),
        capture_output=True,
        timeout=15,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    cues = []
    for block in re.split(
        r"\n\s*\n",
        out.stdout.decode("utf-8", errors="replace").replace("\r", "").strip(),
    ):
        hit = re.search(r"(?m)^([\d:.]+) --> ([\d:.]+)[^\n]*\n(.+)", block, re.S)
        if hit:
            text = html.unescape(re.sub(r"<[^>]+>", "", hit[3])).strip()
            if text:
                cues.append([timestamp(hit[1]), timestamp(hit[2]), text])
    if not cues:
        raise ValueError("This file has no readable subtitle cues.")
    cues.sort(key=lambda x: x[0])
    name = Path(name).name[:300]
    with lib.db() as c:
        conflict = "ignore" if automatic else "replace"
        inserted = c.execute(
            f"insert or {conflict} into subtitles values(?,?,?,?,0)",
            (s.asset, lang, name, json.dumps(cues)),
        ).rowcount
    if not inserted:
        return local(s, lang)
    return dict(name=name, cues=cues, offset=0)


def search(s, lang):
    now = time.monotonic()
    cached = s.choices.get(("search", lang))
    if cached and now - cached[0] < 300:
        return cached[1]
    video = s.remote or next((v for v in lib.items() if v["id"] == s.video), None)
    if not video:
        raise ValueError("Refresh the library and reopen this title.")
    tv = video["kind"] == "TV Series"
    wanted = video["seriesImdb"] if tv else video["imdb"]
    params = dict(
        languages=lang,
        type="tv" if tv else "movie",
        releases=1,
        unpack=1,
        subs_per_page=30,
    )
    if wanted:
        params["imdb_id"] = wanted["id"]
    else:
        params.update(
            film_name=video["series"] if tv else video["title"], year=video["year"]
        )
    if tv:
        params.update(
            season=video["season"],
            episode=video["episode"],
            season_number=video["season"],
            episode_number=video["episode"],
        )
    data = json.loads(request("subtitles/search", params))
    if data.get("status") is False:
        raise ValueError("SubDL could not complete this search.")
    target = release(s.path.name)
    is_release = bool(
        re.search(
            r"(?i)(?:\b(?:blu[ ._-]?ray|webrip|remux|brrip|bdrip|dvdrip|hdtv|xvid|web[ ._-]?dl|x26[45]|hevc|avc)\b|\d{3,4}p)",
            s.path.stem.replace("_", "."),
        )
    )
    options = []
    for sub in data.get("subtitles", []):
        if str(sub.get("language", "")).upper() != lang:
            continue
        nid = str(sub.get("n_id", ""))
        if not re.fullmatch(r"[A-Za-z0-9_-]+", nid):
            continue
        files = sub.get("unpack_files") or []
        for member in files or [{}]:
            if member.get("language") and str(member["language"]).upper() != lang:
                continue
            if tv:
                sn = member.get("season", sub.get("season"))
                ep = member.get("episode", sub.get("episode"))
                if str(sn) != str(video["season"]) or str(ep) != str(video["episode"]):
                    continue
            filename = member.get("name", "")
            if filename and Path(filename).suffix.lower() not in FORMATS:
                continue
            names = [member.get("release_name"), filename]
            multiple_episodes = (
                tv
                and sub.get("episode_end")
                and str(sub["episode_end"])
                != str(sub.get("episode_from") or sub.get("episode"))
            )
            if len(files) <= 1 and not sub.get("full_season") and not multiple_episodes:
                names.append(sub.get("release_name"))
                if isinstance(sub.get("releases"), list):
                    names.extend(sub["releases"])
            exact = is_release and any(release(n) == target for n in names if n)
            label = (
                member.get("release_name")
                or sub.get("release_name")
                or filename
                or "Subtitle"
            )
            choice = secrets.token_hex(10)
            s.choices[choice] = (nid, filename, lang)
            options.append(dict(choice=choice, label=str(label)[:300], exact=exact))
    options.sort(key=lambda row: not row["exact"])
    s.choices[("search", lang)] = (now, options)
    return options


def download(s, choice, lang, automatic=False):
    record = s.choices.get(choice)
    if not record or record[2] != lang:
        raise ValueError("Search again to select this subtitle.")
    nid, member, _ = record
    data = request("subtitles/" + nid + "/download", {"format": "zip"})
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            files = [
                f
                for f in archive.infolist()
                if not f.is_dir()
                and Path(f.filename).suffix.lower() in FORMATS
                and f.file_size <= LIMIT
            ]
            if member:
                files = [
                    f
                    for f in files
                    if Path(f.filename.replace("\\", "/")).name.casefold()
                    == Path(member.replace("\\", "/")).name.casefold()
                ]
            if len(files) != 1:
                raise ValueError(
                    "This subtitle archive has no unambiguous matching file."
                )
            return import_file(
                s, lang, files[0].filename, archive.read(files[0]), automatic
            )
    except zipfile.BadZipFile:
        raise ValueError("SubDL returned an unreadable subtitle archive.") from None


def action(route, d):
    s = media.session(d["token"])
    lang = lang_code(d.get("language", "AR"))
    if route == "sub-offset":
        with lib.db() as c:
            c.execute(
                "update subtitles set offset=? where asset=? and lang=?",
                (media.number(d["offset"], -86400, 86400), s.asset, lang),
            )
        return {}
    if route == "sub-upload":
        return import_file(
            s, lang, d["name"], base64.b64decode(d["content"], validate=True)
        )
    if route == "sub-select":
        return download(s, d["choice"], lang)
    if route == "sub-auto":
        cached = local(s, lang)
        if cached:
            return {"track": cached}
        for code in () if s.remote else (
            [lang.lower(), "ara", "arabic"] if lang == "AR" else [lang.lower()]
        ):
            for ext in FORMATS:
                file = s.path.with_name(s.path.stem + "." + code + ext)
                if file.is_file() and file.stat().st_size <= LIMIT:
                    return {
                        "track": import_file(
                            s, lang, file.name, file.read_bytes(), automatic=True
                        )
                    }
        if not lib.settings().get("subdl") or not s.remote and not any(
            v["id"] == s.video and v["kind"] in lib.KINDS[:2] for v in lib.items()
        ):
            return {"options": []}
    options = search(s, lang)
    if route == "sub-auto" and options and options[0]["exact"]:
        return {"track": download(s, options[0]["choice"], lang, automatic=True)}
    return {"options": options}
