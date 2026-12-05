"""Resolve a single Spotify recording, download in staging and publish a verified MP3."""
import json
from collections import deque
from threading import Timer
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

from dataclasses import asdict
from mutagen import MutagenError
from mutagen.mp3 import MP3
from recording_sources import Candidate, Catalog, choose, failure_kind, norm, public_url, query_title

LABELS = dict(login='音源要求登录或验证',rate='平台限流',network='网络或代理失败',
              conversion='转换或音频验证失败',media='音源不可用',missing='未找到匹配版本',conflict='同名文件的录音信息不符，已保留原件')


def event(marker, data):
    print(marker+' '+json.dumps(data,ensure_ascii=False),flush=True)


def progress(song,stage,row=None):
    data=dict(name=song['name']+' - '+song['artist'],stage=stage)
    if row:
        data.update(sourceTitle=row.title,sourceUrl=row.url)
    event('SPOTIFY_PROGRESS',data)


class AttemptError(Exception):
    def __init__(self,kind):
        super().__init__(LABELS[kind])
        self.kind=kind


def verify(file,song,seconds):
    result=subprocess.run(['ffprobe','-v','error','-select_streams','a:0','-show_entries',
                           'stream=codec_name:format=duration','-of','json',str(file)],
                          capture_output=True,timeout=45)
    if result.returncode:
        raise AttemptError('conversion')
    info=json.loads(result.stdout)
    length=float(info.get('format',{}).get('duration') or 0)
    target=seconds or song['duration']
    if not info.get('streams') or info['streams'][0].get('codec_name')!='mp3' or length<=0 or abs(length-target)>5:
        raise AttemptError('conversion')
    try:
        tags=MP3(file).tags
    except MutagenError as exc:
        raise AttemptError('conversion') from exc
    if not tags or norm(str(tags.get('TIT2',''))) != norm(song['name']):
        raise AttemptError('conversion')
    artists = [norm(a) for a in getattr(tags.get('TPE1'),'text',[])]
    expected=[norm(a) for a in song['artists']]
    # ID3v2.3 stores all performers in one frame separated by the configured delimiter.
    artist_ok = norm(song['artist']) in artists or ''.join(artists)==''.join(expected)
    if not artist_ok or norm(str(tags.get('TALB',''))) != norm(song['album_name']):
        raise AttemptError('conversion')


def download(song,row,output,settings):
    with TemporaryDirectory(prefix='spotify-stage-',dir=output) as tmp:
        root=Path(tmp)
        query=root/'track.spotdl'
        query.write_text(json.dumps([{**song,'download_url':row.url}],ensure_ascii=False),encoding='utf-8')
        cmd=[sys.executable,settings['runner'],str(query),'--output','{title} - {artist}.{output-ext}',
             '--format','mp3','--threads','1','--save-errors',str(root/'errors.txt'),'--print-errors']
        if row.platform.startswith('YouTube'):
            if settings.get('cookies'):
                cmd+=['--cookie-file',settings['cookies']]
            if settings.get('ytArgs'):
                cmd+=['--yt-dlp-args='+settings['ytArgs']]
        # A relative output template avoids spotDL sanitizing the caller's directory names.
        diagnostics=deque(maxlen=180)
        with subprocess.Popen(cmd,cwd=root,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,
                              encoding='utf-8',errors='replace') as child:
            deadline=Timer(180,child.kill)
            deadline.start()
            try:
                for line in child.stdout:
                    if line.startswith('SPOTIFY_PROGRESS '):
                        try:
                            data=json.loads(line.split(' ',1)[1])
                            event('SPOTIFY_PROGRESS',{k:data[k] for k in ('name','stage','progress') if k in data})
                        except ValueError:
                            pass
                    else:
                        diagnostics.append(line[:2048])
                code=child.wait()
                if not deadline.is_alive() and code:
                    raise AttemptError('network')
            finally:
                deadline.cancel()
        report=(root/'errors.txt').read_text('utf-8',errors='replace') if (root/'errors.txt').exists() else ''
        if report.strip() or code:
            raise AttemptError(failure_kind(' '.join((' '.join(diagnostics)+' '+report).split())))
        files=list(root.glob('*.mp3'))
        if len(files)!=1:
            raise AttemptError('conversion')
        file=files[0]
        verify(file,song,row.duration)
        dest=output/file.name
        # Windows rename on this volume is atomic and refuses to replace an existing file.
        try:
            file.rename(dest)
            existing=False
        except FileExistsError:
            try:
                verify(dest,song,row.duration)
            except AttemptError as exc:
                raise AttemptError('conflict') from exc
            existing=True
        return dict(state='completed',file=str(dest),existing=existing,
                    sourceUrl=None if existing else row.url,sourceTitle=None if existing else row.title)


def run(song,output,settings,catalog=None,fetch=download):
    failures={}
    attempted=set()
    uncertain={}
    blocked=set()
    def attempt(row):
        attempted.add(row.url)
        progress(song,'DownloadingSource',row)
        try:
            return fetch(song,row,output,settings)
        except AttemptError as exc:
            failures[row.platform]=exc.kind
            if exc.kind in ('login','rate'):
                blocked.update(('YouTube Music','YouTube') if row.platform.startswith('YouTube') else (row.platform,))
            if exc.kind in ('conversion','conflict'):
                raise
        return None

    if settings.get('chosen'):
        row=Candidate(**settings['chosen'])
        if not public_url(row.url,row.platform):
            raise ValueError('无效的候选音源')
        result=attempt(row)
        if result:
            return result
    else:
        catalog=catalog or Catalog()
        title=query_title(song['name'])
        queries=list(dict.fromkeys([title+' '+song['artist'],title+' '+song['album_name']]))
        for platform in ('YouTube Music','YouTube','SoundCloud','Bandcamp'):
            if platform in blocked:
                continue
            complete={}
            for query in queries:
                progress(song,'搜索 '+platform)
                try:
                    rows=catalog.search(platform,query)
                except Exception as exc:
                    failures[platform]=failure_kind(exc)
                    break
                for row in rows:
                    if row.url in attempted or not public_url(row.url,platform):
                        continue
                    if not row.duration and choose(song,[row])[1]:
                        try:
                            row=catalog.detail(row)
                        except Exception as exc:
                            failures[platform]=failure_kind(exc)
                    complete[row.url]=row
            exact,possible=choose(song,complete.values())
            for row in possible:
                uncertain.setdefault(row.url,row)
            for row in exact:
                result=attempt(row)
                if result:
                    return result
        candidates=[asdict(row) for url,row in uncertain.items()
                    if url not in attempted and row.platform not in blocked][:5]
        if candidates:
            return dict(state='awaiting_source',candidates=candidates,reasons=failures)
    errors='；'.join(p+'：'+LABELS[k] for p,k in failures.items()) or LABELS['missing']
    return dict(state='failed',error=errors,reasons=failures)


if __name__=='__main__':
    try:
        settings=json.load(sys.stdin)
        song=json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))[0]
        target=Path(sys.argv[2])
        target.mkdir(parents=True,exist_ok=True)
        result=run(song,target,settings)
    except (AttemptError,ValueError,OSError,subprocess.SubprocessError) as exc:
        result=dict(state='failed',error=str(exc))
    event('RECORDING_RESULT',result)
