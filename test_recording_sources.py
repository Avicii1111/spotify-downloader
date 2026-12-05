import unittest
from recording_sources import choose, Candidate, failure_kind

SONG = dict(name='Ku, Land of the Scarlet Sunset -Night-', artists=['Yasunori Nishiki'],
            album_name='OCTOPATH TRAVELER II Original Soundtrack', duration=240)
def item(title, artist='Yasunori Nishiki', duration=241, album=SONG['album_name']):
    return Candidate('YouTube Music', title, artist, album, duration, 'https://www.youtube.com/watch?v=abcdefghijk')

class RecordingTests(unittest.TestCase):
    def test_versions(self):
        night = item('Ku, Land of the Scarlet Sunset –Night–')
        self.assertEqual(choose(SONG,[item('Ku, Land of the Scarlet Sunset'),night])[0], [night])
        self.assertFalse(choose(SONG,[item(SONG['name']+' (Piano Cover)')])[0])
    def test_bilingual(self):
        song=dict(name='静希草十郎',artists=['Hideyuki Fukasawa'],duration=310,album_name='OST')
        source=item('静希草十郎 - Shizuki Soujuro','Hideyuki Fukasawa',310,album='OST')
        self.assertEqual(choose(song,[source])[0],[source])
    def test_edition_suffix_is_not_a_translation(self):
        song=dict(SONG,name='Example')
        for suffix in [' (Acoustic)',' - Demo',' - Unplugged',' (Early Session)']:
            with self.subTest(suffix=suffix):
                self.assertFalse(choose(song,[item('Example'+suffix)])[0])

    def test_known_ambiguity_survives_query_change(self):
        from download_recording import run
        from dataclasses import replace
        song=dict(SONG,artist=SONG['artists'][0])
        first=item(SONG['name'],album='Deluxe')
        other=replace(first,album='Collection',url='https://www.youtube.com/watch?v=12345678901')
        class Catalog:
            def search(self,platform,query):
                if platform!='YouTube Music':
                    return []
                return [first,other] if query.endswith(song['artist']) else [first]
        result=run(song,None,{},Catalog(),lambda *args: dict(state='completed'))
        self.assertEqual(result['state'],'awaiting_source')
        self.assertEqual(len(result['candidates']),2)

    def test_unconfirmed(self):
        source=item(SONG['name'],duration=None)
        self.assertEqual(choose(SONG,[source]),([], [source]))
    def test_login_failure_continues_to_another_platform(self):
        from download_recording import run, AttemptError
        from dataclasses import replace
        song=dict(SONG,artist=SONG['artists'][0])
        official=item(SONG['name'])
        other=replace(official,platform='SoundCloud',url='https://soundcloud.com/test/recording')
        class FakeCatalog:
            def search(self,platform,query):
                return {'YouTube Music':[official],'SoundCloud':[other]}[platform]
        tried=[]
        def fetch(song,row,output,settings):
            tried.append(row.platform)
            if row==official:
                raise AttemptError('login')
            return dict(state='completed',sourceUrl=row.url)
        result=run(song,None,{},FakeCatalog(),fetch)
        self.assertEqual(result['sourceUrl'],other.url)
        self.assertEqual(tried,['YouTube Music','SoundCloud'])

    def test_errors(self):
        self.assertEqual(failure_kind('Sign in to confirm'), 'login')
        self.assertEqual(failure_kind('HTTP Error 429'), 'rate')
