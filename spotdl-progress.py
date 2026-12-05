"""Emit structured progress without changing the installed spotDL package."""
import json
import sys
import time
from spotdl.download.progress_handler import SongTracker
from spotdl.console import console_entry_point
from spotdl.download.downloader import Downloader
from spotify_source_fallback import find_fallback
from spotify_covers import install_cover_hook

original_update = SongTracker.update
last = {}

def emit(song, stage, progress, **extra):
    print('SPOTIFY_PROGRESS ' + json.dumps({
        'name': song.display_name, 'stage': stage, 'progress': progress,
        'url': song.url, **extra,
    }, ensure_ascii=False), file=sys.stdout, flush=True)

original_search = Downloader.search

def search(self, song):
    try:
        return original_search(self, song)
    except LookupError as original_error:
        try:
            result = find_fallback(self, song, emit)
            if result:
                return result
        except Exception as fallback_error:
            print(f'备用搜索未完成: {type(fallback_error).__name__}', file=sys.stderr)
        raise original_error

def update(self, message=""):
    original_update(self, message)
    key = self.song.url
    now = time.monotonic()
    previous = last.get(key, ("", 0))
    if message != previous[0] or now - previous[1] >= 0.4:
        last[key] = (message, now)
        print("SPOTIFY_PROGRESS " + json.dumps({
            "name": self.song.display_name, "stage": message,
            "progress": self.progress, "url": key,
        }, ensure_ascii=False), file=sys.stdout, flush=True)

SongTracker.update = update
Downloader.search = search
install_cover_hook()
console_entry_point()
