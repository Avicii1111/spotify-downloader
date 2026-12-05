"""Discover public recording pages and compare metadata with the requested track."""
from dataclasses import dataclass, replace
from functools import partial
import re
import unicodedata
from urllib.parse import urlsplit
import requests
from yt_dlp import YoutubeDL
from ytmusicapi import YTMusic


@dataclass(frozen=True)
class Candidate:
    platform: str
    title: str
    artist: str
    album: str
    duration: float | None
    url: str


def norm(s):
    return ''.join(c for c in unicodedata.normalize('NFKC', s or '').casefold() if c.isalnum())


def parts(s):
    pieces = [x.strip(' ()（）') for x in re.split(r'\s+[-–—－]\s+|[（(]', s or '') if x.strip(' ()（）')]
    if len(pieces) != 2:
        return []
    east = re.compile(r'[\u3040-\u30ff\u3400-\u9fff]')
    if any(east.search(x) for x in pieces) and any(re.fullmatch(r"[A-Za-zÀ-ž .'’\-]+",x) for x in pieces):
        return [norm(x) for x in pieces]
    return []


def query_title(title):
    # A leading minus can make the catalogue exclude the requested edition.
    return re.sub(r'\s+', ' ', re.sub(r'[-–—－()（）]', ' ', unicodedata.normalize('NFKC',title))).strip()


def versions(s):
    text = unicodedata.normalize('NFKC', s).casefold()
    # Look for edition labels, while preserving "Night" inside an ordinary title.
    markers = {
        'night': r'(?:[-–—(（]\s*night\b|\bnight\s*(?:ver(?:sion)?\b|[-–—)]|$)|[-～（(]夜)',
        'live': r'\blive\b|现场|現場|ライブ',
        'cover': r'\b(?:cover|tribute)\b|翻唱|弾いてみた|翻奏',
        'remix': r'\bremix\b|混音', 'karaoke': r'\bkaraoke\b|カラオケ|伴奏',
        'loop': r'\b(?:loop(?:ed)?|extended|hours?)\b|耐久',
        'demo': r'\bdemo\b|デモ版', 'acoustic': r'\b(?:acoustic|unplugged)\b|アコースティック',
        'arrangement': r'\b(?:arrangement|arranged|orchestral version|piano ver(?:sion)?)\b|アレンジ',
    }
    return {k for k, pattern in markers.items() if re.search(pattern, text)}


def choose(song, rows):
    exact, plausible = [], []
    name = song['name']
    title = norm(name)
    artists = [norm(a) for a in song['artists'] if norm(a)]
    album = norm(song.get('album_name'))
    for row in rows:
        if versions(name) != versions(row.title):
            continue
        titles = {norm(row.title), *parts(row.title)}
        # Music uploads often prefix the title with the artist.
        title_ok = title in titles or any(norm(row.title) == a+title for a in artists)
        related = title_ok or (len(title) >= 3 and title in norm(row.title))
        if not related:
            continue
        difference = abs(row.duration-song['duration']) if row.duration and song['duration'] else None
        if difference is not None and difference > max(15, song['duration']*.07):
            continue
        credits = {norm(a.removesuffix(' - Topic')) for a in row.artist.split(' / ')}
        artist_ok = any(a in credits for a in artists)
        if title_ok and artist_ok and difference is not None and difference <= 5:
            exact.append(row)
        else:
            plausible.append(row)
    if len(exact) > 1:
        official = [r for r in exact if r.platform == 'YouTube Music' and album and norm(r.album) == album]
        if len(official) == 1:
            return official, [r for r in exact+plausible if r not in official][:5]
        return [], (exact+plausible)[:5]
    return exact, plausible[:5]


def failure_kind(msg):
    msg = str(msg).casefold()
    for kind, pattern in [
        ('rate',r'\b429\b|too many requests|rate.limit'),
        ('login',r'sign in|log in|login.required|cookies.*(?:expired|invalid)|authentication required'),
        ('network',r'timeout|timed out|connection|proxy|network|name resolution'),
        ('conversion',r'ffmpeg.*(?:error|failed)|conversion failed|ffprobe'),
    ]:
        if re.search(pattern,msg):
            return kind
    return 'media'


def public_url(url, platform):
    p = urlsplit(url or '')
    host = p.hostname or ''
    if p.scheme != 'https' or p.username or p.password or p.netloc != host:
        return False
    if platform in ('YouTube','YouTube Music'):
        return host == 'www.youtube.com' and p.path == '/watch' and bool(re.fullmatch(r'v=[\w-]{11}',p.query,re.ASCII))
    if platform == 'SoundCloud':
        return host == 'soundcloud.com' and bool(re.fullmatch(r'/[\w%-]+/[\w%-]+/?',p.path))
    return platform == 'Bandcamp' and host.endswith('.bandcamp.com') and p.path.startswith('/track/')


class Catalog:
    def __init__(self):
        self.session = requests.Session()
        self.session.request = partial(self.session.request,timeout=8)
        self.youtube_music = YTMusic(requests_session=self.session)
        self.options = dict(quiet=True,no_warnings=True,skip_download=True,cachedir=False,
                            socket_timeout=8,retries=0,extractor_retries=0)

    def search(self, platform, query):
        if platform == 'YouTube Music':
            rows = self.youtube_music.search(query, filter='songs', limit=10)
            return [Candidate(platform,r['title'],' / '.join(a['name'] for a in r.get('artists',[])),
                              (r.get('album') or {}).get('name',''),r.get('duration_seconds'),
                              'https://www.youtube.com/watch?v='+r['videoId'])
                    for r in rows if r.get('videoId') and r.get('title') and r.get('isAvailable') is not False]
        if platform == 'Bandcamp':
            res = self.session.get('https://bandcamp.com/api/fuzzysearch/2/app_autocomplete',
                                   params={'q':query,'param_with_locations':'true'})
            res.raise_for_status()
            rows=[]
            for hit in res.json().get('results',[]):
                if hit.get('type') != 't':
                    continue
                url=(hit.get('item_url_path') or hit.get('item_url_root') or '').split('?')[0]
                if public_url(url, platform):
                    rows.append(Candidate(platform,hit.get('name',''),hit.get('band_name',''),
                                          hit.get('album_name',''),None,url))
                else:
                    detail=self.session.get('https://bandcamp.com/api/mobile/25/tralbum_details',
                                            params={'band_id':hit['band_id'],'tralbum_id':hit['id'],'tralbum_type':'t'})
                    detail.raise_for_status()
                    d=detail.json()
                    tracks=d.get('tracks') or []
                    if tracks and tracks[0].get('is_streamable') and d.get('bandcamp_url'):
                        rows.append(Candidate(platform,d['title'],d['band']['name'],d.get('album_title',''),
                                              tracks[0].get('duration'),d['bandcamp_url']))
                if len(rows)>=5:
                    break
            return rows
        prefix='ytsearch8:' if platform=='YouTube' else 'scsearch8:'
        with YoutubeDL({**self.options,'extract_flat':True}) as ydl:
            result=ydl.extract_info(prefix+query,download=False)
        rows=[]
        for entry in (result or {}).get('entries',[]):
            if not entry or entry.get('is_live') or not entry.get('title'):
                continue
            url = ('https://www.youtube.com/watch?v='+str(entry.get('id','')) if platform=='YouTube'
                   else entry.get('webpage_url') or entry.get('url',''))
            if platform=='SoundCloud' and not public_url(url,platform):
                # Flat SoundCloud search can yield API IDs rather than public permalinks.
                track_id=str(entry.get('id',''))
                if not track_id.isdigit():
                    continue
                with YoutubeDL(self.options) as ydl:
                    entry=ydl.extract_info('https://api.soundcloud.com/tracks/'+track_id, download=False)
                url=entry.get('webpage_url','')
            rows.append(Candidate(platform,entry.get('track') or entry['title'],
                                  entry.get('artist') or entry.get('channel') or entry.get('uploader',''),
                                  entry.get('album',''),entry.get('duration'),url))
        return rows

    def detail(self,row):
        with YoutubeDL(self.options) as ydl:
            data=ydl.extract_info(row.url,download=False)
        return replace(row,duration=data.get('duration'),artist=row.artist or data.get('artist') or data.get('uploader',''))
