"""Track the PotPlayer session opened from Reelroom."""

import ctypes
import os
import threading
import time

from backend import library as lib

_lock = threading.Lock()
_cancel = None


def matching_window(filename):
    user = ctypes.windll.user32
    # PotPlayer commonly reuses the existing window after a shell open.
    for classname in ("PotPlayer64", "PotPlayer"):
        window = 0
        while True:
            window = user.FindWindowExW(0, window, classname, None)
            if not window:
                break
            title = ctypes.create_unicode_buffer(2048)
            user.GetWindowTextW(window, title, len(title))
            if title.value.casefold().split(" - potplayer")[0] == filename.casefold():
                return window
    return 0


def player_value(window, command, value=0):
    result = ctypes.c_size_t()
    ok = ctypes.windll.user32.SendMessageTimeoutW(
        window, 0x400, command, value, 2, 300, ctypes.byref(result)
    )
    return result.value if ok else 0


def follow(video_id, path, resume, opened, cancel):
    started = False
    for _ in range(30):
        if cancel.wait(0.5):
            return
        window = matching_window(path.name)
        if window and player_value(window, 0x5002):
            started = True
            break
    if not started:
        return
    if resume > 2000:
        player_value(window, 0x5005, resume)
    while not cancel.is_set() and matching_window(path.name) == window:
        duration = player_value(window, 0x5002)
        position = player_value(window, 0x5004)
        if duration and 0 < position <= duration:
            finished = duration >= 10000 and duration - position < min(
                4500, duration * 0.03
            )
            with lib.db() as c:
                c.execute(
                    "update viewing set position=?,duration=?,finished=? where video=? and opened=? and finished=0",
                    (position, duration, int(finished), video_id, opened),
                )
            if finished:
                return
        cancel.wait(2)


def launch(video_id):
    global _cancel
    path = lib.playable(video_id)
    with _lock:
        with lib.db() as c:
            row = c.execute(
                "select position,finished from viewing where video=?", (video_id,)
            ).fetchone()
            resume = row[0] if row and not row[1] else 0
            os.startfile(str(path))
            opened = time.time()
            c.execute(
                "insert into viewing(video,opened,position) values(?,?,?) on conflict(video) do update set opened=excluded.opened,position=excluded.position,finished=0",
                (video_id, opened, resume),
            )
        if _cancel:
            _cancel.set()
        _cancel = threading.Event()
        threading.Thread(
            target=follow, args=(video_id, path, resume, opened, _cancel), daemon=True
        ).start()
