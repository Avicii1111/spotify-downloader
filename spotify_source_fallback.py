"""Conservative yt-dlp search fallback, inspired by GitHub companion downloaders.

References and comparison: GITHUB-DOWNLOADER-REVIEW.md. No upstream code copied.
"""
import re
import unicodedata
from yt_dlp import YoutubeDL


def normalized(value):
    return ''.join(c for c in unicodedata.normalize('NFKC', str(value)).casefold() if c.isalnum())


def choose_candidate(song, entries):
    title = normalized(song.name)
    artists = [normalized(a) for a in song.artists if normalized(a)]
    duration = float(song.duration or 0)
    if not title or not artists or duration <= 0:
        return None
    candidates = []
    for entry in entries:
        if not entry or not re.fullmatch(r'[A-Za-z0-9_-]{11}', entry.get('id', '')):
            continue
        candidate_title = normalized(entry.get('title', ''))
        identity = candidate_title + normalized(entry.get('channel') or entry.get('uploader') or '')
        seconds = entry.get('duration')
        if not isinstance(seconds, (int, float)) or entry.get('is_live'):
            continue
        # Reject covers/live/karaoke unless the requested title itself asks for that version.
        versions = ('cover', 'karaoke', 'remix', 'live', '翻唱', '伴奏', '現場', '现场')
        if any(v in candidate_title and v not in title for v in versions):
            continue
        if title not in candidate_title or not any(a in identity for a in artists):
            continue
        difference = abs(seconds - duration)
        if difference > max(12, duration * 0.05):
            continue
        candidates.append((difference, entry))
    return min(candidates, key=lambda item: item[0])[1] if candidates else None


def find_fallback(downloader, song, emit):
    provider = next((p for p in downloader.audio_providers if p.name.casefold() == 'youtube'), None)
    if provider is None:
        return None
    emit(song, 'FallbackSearch', 25)
    options = {**provider.audio_handler.params, 'extract_flat': True, 'skip_download': True,
               'socket_timeout': 15, 'retries': 1, 'extractor_retries': 1}
    with YoutubeDL(options) as search:
        result = search.extract_info(f'ytsearch5:{song.artist} {song.name} audio', download=False)
    candidate = choose_candidate(song, (result or {}).get('entries', []))
    if not candidate:
        return None
    url = 'https://www.youtube.com/watch?v=' + candidate['id']
    emit(song, 'FallbackMatched', 30, sourceTitle=candidate['title'], sourceUrl=url)
    return url
