import unittest
from io import BytesIO
from unittest.mock import patch, Mock
from types import SimpleNamespace
from mutagen.id3 import APIC, ID3, TIT2
from PIL import Image
from spotify_covers import high_resolution_url, fetch_cover, dimensions, install_cover_hook

SOURCE = 'https://i.scdn.co/image/ab67616d00004851cd95dd62df317be0251098a7'


def artwork(size):
    with BytesIO() as output:
        Image.new('RGB', (size, size), 'navy').save(output, format='JPEG')
        return output.getvalue()


class CoverTests(unittest.TestCase):
    def tearDown(self):
        fetch_cover.cache_clear()

    def test_maps_only_known_spotify_album_art(self):
        self.assertEqual(high_resolution_url(SOURCE), SOURCE.replace('00004851','0000b273'))
        for value in ['https://example.com/a.jpg',None,'https://i.scdn.co/image/unknown']:
            self.assertEqual(high_resolution_url(value),value)

    def test_fetch_falls_back_to_original_on_high_resolution_error(self):
        response=Mock(content=artwork(64))
        response.raise_for_status.return_value=None
        with patch('spotify_covers.requests.get',side_effect=[OSError('unavailable'),response]):
            self.assertEqual(fetch_cover(SOURCE)[3],SOURCE)

    def test_native_id3_embedding_preserves_other_tags(self):
        from spotdl.utils import metadata
        saved=metadata.embed_cover
        tags=ID3()
        tags.add(TIT2(encoding=3, text=['Test track']))
        tags.add(APIC(encoding=3, mime='image/jpeg', type=3, desc='Cover', data=artwork(64)))
        before={k:v.pprint() for k,v in tags.items() if not k.startswith('APIC')}
        try:
            install_cover_hook()
            response=Mock(content=artwork(640))
            with patch('spotify_covers.requests.get',return_value=response) as request:
                metadata.embed_cover(tags,SimpleNamespace(cover_url=SOURCE),'mp3')
                request.assert_called_once_with(high_resolution_url(SOURCE), timeout=15)
            self.assertEqual(dimensions(tags.getall('APIC')[0].data),(640,640))
            self.assertEqual({k:v.pprint() for k,v in tags.items() if not k.startswith('APIC')},before)
        finally:
            metadata.embed_cover=saved

if __name__=='__main__': unittest.main()
