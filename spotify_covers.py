"""Fetch original Spotify artwork at 640px; never upscale a thumbnail."""
from functools import lru_cache
from io import BytesIO
import logging
import re
import requests
from PIL import Image
from mutagen.id3 import APIC

logger = logging.getLogger(__name__)


def high_resolution_url(url):
    match = re.fullmatch(r'https://i\.scdn\.co/image/ab67616d(?:00004851|00001e02|0000b273)([0-9a-f]{24})', url or '')
    return 'https://i.scdn.co/image/ab67616d0000b273' + match[1] if match else url


def dimensions(data):
    with Image.open(BytesIO(data)) as picture:
        picture.verify()
        return picture.size


@lru_cache(maxsize=32)
def fetch_cover(url):
    if not url:
        raise ValueError('Missing artwork URL')
    candidates = list(dict.fromkeys([high_resolution_url(url), url]))
    for candidate in candidates:
        try:
            response = requests.get(candidate, timeout=15)
            response.raise_for_status()
            data = response.content
            width, height = dimensions(data)
            with Image.open(BytesIO(data)) as picture:
                mime = Image.MIME[picture.format]
            if width < 1 or height < 1:
                raise ValueError('Empty artwork')
            return data, mime, (width, height), candidate
        except Exception:
            if candidate == candidates[-1]:
                raise


def install_cover_hook():
    from spotdl.utils import metadata
    original = metadata.embed_cover

    def embed_cover(audio_file, song, encoding):
        if not song.cover_url:
            return audio_file
        try:
            data, mime, size, url = fetch_cover(song.cover_url)
        except Exception as error:
            logger.warning('Cover download failed: %s', type(error).__name__)
            return audio_file
        if encoding == 'mp3':
            # Keep non-front-cover pictures. Do not downsize any existing front cover.
            fronts = [p for p in audio_file.getall('APIC') if p.type == 3]
            if any(dimensions(p.data)[0] >= size[0] and dimensions(p.data)[1] >= size[1] for p in fronts):
                return audio_file
            for key in [p.HashKey for p in fronts]:
                del audio_file[key]
            audio_file.add(APIC(encoding=3, mime=mime, type=3, desc='Cover', data=data))
            logger.info('Embedded artwork: %sx%s', *size)
            return audio_file
        # Other formats keep spotDL's native embedding, using the validated larger source.
        source = song.cover_url
        try:
            song.cover_url = url
            return original(audio_file, song, encoding)
        finally:
            song.cover_url = source

    metadata.embed_cover = embed_cover
