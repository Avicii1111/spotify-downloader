import unittest
from types import SimpleNamespace
from spotify_source_fallback import choose_candidate
from spotify_source_fallback import find_fallback
from unittest.mock import patch, MagicMock

class MatchingTests(unittest.TestCase):
    def setUp(self):
        self.song = SimpleNamespace(name='新生代', artists=['羅大佑'], duration=282)
        self.good = dict(id='abcdefghijk', title='羅大佑 新生代', duration=282)

    def test_selects_matching_title_artist_duration(self):
        self.assertEqual(choose_candidate(self.song, [self.good]), self.good)

    def test_rejects_unrelated_versions_and_untrusted_ids(self):
        for patch in [dict(title='其他歌曲'), dict(title='新生代',channel='其他歌手'),
                      dict(duration=400), dict(duration=None), dict(is_live=True),
                      dict(title='羅大佑 新生代 live'), dict(id='../bad')]:
            with self.subTest(patch=patch):
                self.assertIsNone(choose_candidate(self.song, [{**self.good, **patch}]))

    def test_prefers_closest_duration(self):
        other = {**self.good, 'duration':290}
        self.assertEqual(choose_candidate(self.song,[other,self.good]),self.good)

    def test_provider_integration_and_progress(self):
        self.song.artist = '羅大佑'
        provider = SimpleNamespace(name='YouTube',audio_handler=SimpleNamespace(params={'cookiefile':'local-cookie-file'}))
        emit=MagicMock()
        with patch('spotify_source_fallback.YoutubeDL') as ydl:
            ydl.return_value.__enter__.return_value.extract_info.return_value={'entries':[self.good]}
            self.assertEqual(find_fallback(SimpleNamespace(audio_providers=[provider]),self.song,emit),'https://www.youtube.com/watch?v=abcdefghijk')
            self.assertEqual(ydl.call_args.args[0]['cookiefile'],'local-cookie-file')
            self.assertEqual(emit.call_count,2)

if __name__ == '__main__': unittest.main()
