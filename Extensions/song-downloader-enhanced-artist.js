// Spicetify Downloader Extension - Enhanced with Artist Support and Playlist-v2 Fix
(async function() {
    // Wait for Spicetify to be ready
    while (!Spicetify.React || !Spicetify.ReactDOM) {
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    
    // Wait for Spicetify notifications to be available
    while (!Spicetify || !Spicetify.showNotification) {
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    
// Included inside the downloader extension's initialization scope.
const centerStyle = document.createElement('style');
centerStyle.textContent = `
#sd-toggle{position:fixed;right:24px;bottom:110px;z-index:9998;background:#1ed760;color:#071b0e;border:0;border-radius:24px;padding:12px 20px;font-weight:750;box-shadow:0 6px 28px #0008;cursor:pointer}
#sd-center{position:fixed;right:24px;top:90px;bottom:170px;width:440px;max-width:calc(100vw - 32px);z-index:9999;background:#171a19;color:#f7faf8;border:1px solid #39423d;border-radius:18px;box-shadow:0 18px 70px #000b;display:flex;flex-direction:column;font:14px/1.5 system-ui,sans-serif;overflow:hidden}
#sd-center[hidden]{display:none}#sd-center *{box-sizing:border-box}#sd-center button{cursor:pointer;color:inherit;background:#29332d;border:1px solid #45564b;border-radius:8px;padding:6px 12px;font:inherit}
#sd-center button:focus-visible,#sd-toggle:focus-visible{outline:2px solid #1ed760;outline-offset:3px}
#sd-center header{padding:20px 22px 12px;display:flex;justify-content:space-between;align-items:center}#sd-center h2{margin:0;font-size:22px;font-weight:750}#sd-center small{color:#a9b8ae}#sd-summary{padding:0 22px 12px;color:#b7c7bd}#sd-tabs{display:flex;gap:7px;padding:0 22px 14px}#sd-tabs button[aria-pressed=true]{background:#1ed760;color:#071b0e;border-color:#1ed760}
#sd-message{margin:0 22px 12px;color:#f5d491}#sd-message:empty{display:none}#sd-jobs{overflow:auto;padding:0 14px 14px;flex:1;min-height:90px}.sd-card{background:#222824;border:1px solid #344238;border-radius:12px;margin:0 0 10px;padding:14px}.sd-title{font-weight:700;overflow-wrap:anywhere;margin-bottom:8px}.sd-meta{display:flex;justify-content:space-between;gap:10px;color:#b7c7bd;font-size:12px}.sd-state{color:#65e694}.sd-failed .sd-state{color:#ff9393}.sd-error{color:#ffb7b7;font-size:12px;overflow-wrap:anywhere;margin-top:8px}.sd-path{font-size:11px;color:#93a99b;overflow-wrap:anywhere;margin-top:8px}.sd-card progress{width:100%;height:7px;accent-color:#1ed760;margin:12px 0 5px}.sd-card progress::-webkit-progress-bar{background:#405046;border-radius:8px}.sd-card progress::-webkit-progress-value{background:#1ed760;border-radius:8px}.sd-empty{text-align:center;color:#a9b8ae;padding:40px 16px}.sd-card button{margin-top:10px}
#sd-center footer{border-top:1px solid #344238;padding:12px 22px;color:#93a99b;font-size:11px;overflow-wrap:anywhere}@media(max-height:650px){#sd-center{top:60px;bottom:110px}}@media(prefers-reduced-motion:reduce){#sd-center *{animation:none!important}}
`;
document.head.append(centerStyle);
const center = document.createElement('section');
center.id = 'sd-center';
center.hidden = true;
center.setAttribute('aria-label', '下载中心');
center.innerHTML = `<header><div><small>SPOTIFY DOWNLOADS</small><h2>下载中心</h2></div><button id="sd-close" aria-label="收起下载中心">✕</button></header><div id="sd-summary" role="status">正在连接下载服务…</div><nav id="sd-tabs" aria-label="筛选下载任务"><button data-filter="all" aria-pressed="true">全部</button><button data-filter="active" aria-pressed="false">进行中</button><button data-filter="completed" aria-pressed="false">已完成</button><button data-filter="failed" aria-pressed="false">失败</button></nav><div id="sd-message" role="status"></div><div id="sd-jobs"></div><footer id="sd-footer">历史记录保留至下载服务重启；最多保留 100 条已结束任务。</footer>`;
const toggle = document.createElement('button');
toggle.id = 'sd-toggle'; toggle.textContent = '↓ 下载中心';
toggle.setAttribute('aria-expanded', 'false'); toggle.setAttribute('aria-controls', 'sd-center');
document.body.append(center, toggle);
let snapshot = null, filter = 'all', polling = false, lastRender = '';
const stages = { Queued:'等待下载', Preparing:'读取歌曲资料', 'Searching for song':'匹配音源', 'Getting audio meta':'读取音源', Downloading:'下载音频', Converting:'转换音频', 'Embedding metadata':'写入标签与封面', Done:'校验下载结果', Skipped:'文件已存在，正在校验', Error:'下载失败' };
function showCenter() { center.hidden = false; toggle.setAttribute('aria-expanded','true'); refreshCenter(); }
function hideCenter() { center.hidden = true; toggle.setAttribute('aria-expanded','false'); toggle.focus(); }
toggle.onclick = () => center.hidden ? showCenter() : hideCenter();
center.querySelector('#sd-close').onclick = hideCenter;
center.addEventListener('keydown', event => { if (event.key === 'Escape') hideCenter(); });
function centerMessage(message) { center.querySelector('#sd-message').textContent = message; }
function make(tag, className, text) { const element = document.createElement(tag); element.className = className; if(text !== undefined) element.textContent = text; return element; }
function renderCenter() {
    stages.AwaitingSource = '待选音源';
    stages.DownloadingSource = '正在下载并校验音频';
    stages.FallbackSearch = '正在使用备用搜索';
    stages.FallbackMatched = '备用音源已匹配';
    if (!snapshot) return;
    const jobs = snapshot.jobs || [];
    const active = jobs.filter(j => !['completed','failed'].includes(j.state));
    const done = jobs.filter(j => j.state === 'completed').length;
    const failed = jobs.filter(j => j.state === 'failed').length;
    const waiting=jobs.filter(j=>j.state==='awaiting_source').length;
    toggle.textContent = waiting ? `↓ 待选音源 · ${waiting}` : active.length ? `↓ 下载中 · ${active.length}` : '↓ 下载中心';
    center.querySelector('#sd-summary').textContent = `下载 ${snapshot.activeDownloads} · 排队 ${snapshot.queueLength} · 待选 ${waiting} · 完成 ${done} · 失败 ${failed}`;
    center.querySelector('#sd-footer').textContent = `保存至 ${snapshot.downloadDirectory || '配置目录'} · 进度为处理阶段综合进度；历史保留至服务重启。`;
    const signature = JSON.stringify([filter, jobs]);
    if (lastRender === signature) return;
    lastRender = signature;
    const visible = jobs.filter(j => filter === 'all' || (filter === 'active' ? !['completed','failed'].includes(j.state) : j.state === filter)).slice().reverse();
    const list = center.querySelector('#sd-jobs');
    list.replaceChildren();
    if (!visible.length) list.append(make('div','sd-empty', jobs.length ? '此分类暂无任务' : '右键歌曲 → 下载，即可在这里查看进度。'));
    for (const job of visible) {
        const card = make('article', `sd-card sd-${job.state}`);
        card.append(make('div','sd-title',job.name || '正在读取歌曲名称…'));
        const meta = make('div','sd-meta');
        const queuedIndex = jobs.filter(j=>j.state==='queued').findIndex(j=>j.id===job.id) + 1;
        const stage = job.state === 'completed' ? (job.existing ? '已有文件已校验' : '已完成') : job.state === 'failed' ? '下载失败' : stages[job.stage] || job.stage || '正在处理';
        meta.append(make('span','sd-state',job.state==='queued' ? `排队中 · 第 ${queuedIndex} 首` : stage));
        meta.append(make('span','',new Date(job.createdAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})));
        card.append(meta);
        if (!['failed','awaiting_source'].includes(job.state)) {
            const bar = make('progress',''); bar.max = 100;
            if (job.progress !== null && job.progress !== undefined) bar.value = job.progress;
            bar.setAttribute('aria-label', `${job.name} ${stage}`); card.append(bar);
            if (job.progress != null) card.append(make('small','',`${Math.round(job.progress)}% · ${job.type === 'track' ? '处理进度' : '当前曲目进度'}`));
        }
        if (job.currentTrack && job.type !== 'track') card.append(make('div','sd-path',job.currentTrack));
        if (job.error) card.append(make('div','sd-error', job.error));
        if (job.sourceTitle) card.append(make('div','sd-path', `音源：${job.sourceTitle}`));
        if (job.state === 'awaiting_source') {
            for (const [index,row] of job.candidates.entries()) {
                const seconds=Math.round(row.duration || 0);
                const duration=seconds ? Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0') : '时长未知';
                const line=make('div','sd-path');
                const link=make('a','',row.title); link.href=row.url; link.target='_blank'; link.rel='noopener noreferrer';
                line.append(link,document.createTextNode(' · '+row.platform+' · '+row.artist+' · '+duration+' '));
                const select=make('button','','选择此音源'); select.dataset.sourceJob=job.id; select.dataset.index=index;
                line.append(select); card.append(line);
            }
        }
        if (job.sourceUrl) { const link = make('a','sd-path','查看音源'); link.href=job.sourceUrl; link.target='_blank'; link.rel='noopener noreferrer'; card.append(link); }
        card.append(make('div','sd-path',job.outputPath));
        if (job.state === 'failed') { const retry = make('button','','重试下载'); retry.dataset.retry = job.id; card.append(retry); }
        list.append(card);
    }
}
center.querySelector('#sd-tabs').onclick = event => {
    const button = event.target.closest('[data-filter]'); if (!button) return;
    filter = button.dataset.filter;
    center.querySelectorAll('[data-filter]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
    renderCenter();
};
center.querySelector('#sd-jobs').onclick = async event => {
    const choice=event.target.closest('[data-source-job]');
    if(choice) {
        choice.disabled=true;
        try {
            const res=await fetch('http://127.0.0.1:3001/select-source',{method:'POST',headers:{'Content-Type':'application/json'},
                body:JSON.stringify({jobId:choice.dataset.sourceJob,index:Number(choice.dataset.index)})});
            const reply=await res.json();
            if(!reply.success)throw new Error(reply.error);
            centerMessage('');
        } catch(err) {centerMessage(err.message);}
        finally {choice.disabled=false; await refreshCenter();}
        return;
    }
    const button = event.target.closest('[data-retry]'); if (!button) return;
    const job = snapshot.jobs.find(j=>j.id===button.dataset.retry); if (!job) return;
    button.disabled = true;
    await submitDownload({url:job.url,type:job.type,name:job.name,retryId:job.id});
    button.disabled = false;
};
async function refreshCenter() {
    if (polling) return;
    polling = true;
    try {
        const response = await fetch('http://127.0.0.1:3001/status', {signal:AbortSignal.timeout(4000),cache:'no-store'});
        if (!response.ok) throw new Error('status');
        snapshot = await response.json(); renderCenter();
        const ys=snapshot.youtubeSession;
        if(ys)center.querySelector('#sd-footer').textContent='YouTube：'+(ys.online?'同步在线':'同步离线')+' · '+(ys.lastSync?new Date(ys.lastSync).toLocaleString():'尚未同步')+' · '+(ys.loggedOut?'需要登录':ys.paused?'队列暂停':ys.lastVerification?.result==='download_completed'?'最近下载成功':'有效性以实际下载为准');
    } catch {
        center.querySelector('#sd-summary').textContent = '下载服务未连接 · 请从“Spotify 下载增强”入口启动';
        toggle.textContent = '↓ 下载中心 · 未连接';
    } finally { polling = false; }
}
async function submitDownload(payload) {
    showCenter(); centerMessage('任务正在处理，详细状态见下方列表。');
    try {
        const response = await fetch('http://127.0.0.1:3001/download', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,accessToken:getAccessToken()})});
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.error || '下载失败');
        centerMessage(''); Spicetify.showNotification(result.awaiting?'请在下载中心选择音源。':result.existing?'已有文件已校验。':'下载完成，可在下载中心查看保存目录。',false,3000);
    } catch(error) { centerMessage(`下载未完成：${error.message}。连接中断时请先查看任务状态，避免重复提交。`); }
    finally { await refreshCenter(); }
}
setInterval(refreshCenter, 1500);
refreshCenter();

    // Helper function to get URI type using Spicetify.URI.fromString
    function getURIType(uri) {
        try {
            const parsedUri = Spicetify.URI.fromString(uri);
            return parsedUri.type;
        } catch (e) {
            console.warn('Failed to parse URI:', uri, e);
            return null;
        }
    }
    
    // Helper function to check if URI is a playlist (including playlist-v2)
    function isPlaylistUri(uri) {
        const type = getURIType(uri);
        return type === 'playlist' || type === 'playlist-v2';
    }
    
    // Try to start server if needed
    async function startServerIfNeeded() {
        try {
            const response = await fetch('http://127.0.0.1:3001/health');
            if (response.ok) return;
        } catch (e) {}
        
        try {
            const { exec } = require('child_process');
            const path = require('path');
            const extensionsPath = path.join(require('os').homedir(), 'AppData', 'Roaming', 'spicetify', 'Extensions');
            const managerPath = path.join(extensionsPath, 'server-manager.js');
            
            exec(`node "${managerPath}" --start`, (error, stdout, stderr) => {
                if (error) {
                    console.error('Failed to start server:', error);
                } else {
                    console.log('Server manager:', stdout);
                }
            });
        } catch (e) {
            console.warn('Could not auto-start server:', e);
        }
    }
    
    // Get Spotify access token
    function getAccessToken() {
        try {
            return Spicetify.Platform.AuthorizationAPI._tokenProvider?._token?.accessToken || 
                   Spicetify.Platform.AuthorizationAPI.getToken?.()?.access_token || null;
        } catch (e) {
            console.warn('Could not get access token:', e);
            return null;
        }
    }
    
    // Main download function
    async function downloadContent(uri, metadata) {
        const url = Spicetify.URI.fromString(uri).toURL();
        let type, name;
        
        if (Spicetify.URI.isTrack(uri)) {
            type = 'track';
            name = `${metadata?.title || metadata?.name || 'Unknown'} by ${metadata?.artist_name || metadata?.artists?.[0]?.name || 'Unknown'}`;
        } else if (isPlaylistUri(uri)) {
            type = 'playlist';
            name = metadata?.name || 'Unknown Playlist';
        } else if (Spicetify.URI.isAlbum(uri)) {
            type = 'album';
            name = `${metadata?.name || 'Unknown Album'} by ${metadata?.artist_name || metadata?.artists?.[0]?.name || 'Unknown Artist'}`;
        } else if (Spicetify.URI.isArtist(uri)) {
            type = 'artist';
            name = metadata?.name || 'Unknown Artist';
        }
        
        await submitDownload({url, type, name});
    }
    
    // Get track metadata
    async function getTrackMetadata(trackId) {
        try {
            const accessToken = getAccessToken();
            const response = await fetch(`https://api.spotify.com/v1/tracks/${trackId}`, {
                headers: {'Authorization': `Bearer ${accessToken}`}
            });
            
            if (response.ok) {
                const track = await response.json();
                return {
                    title: track.name,
                    artist_name: track.artists?.[0]?.name,
                    artists: track.artists
                };
            }
        } catch (e) {
            console.warn('Failed to get track metadata from API:', e);
        }
        return {title: 'Unknown', artist_name: 'Unknown'};
    }
    
    // Get album metadata
    async function getAlbumMetadata(albumId) {
        try {
            const accessToken = getAccessToken();
            const response = await fetch(`https://api.spotify.com/v1/albums/${albumId}`, {
                headers: {'Authorization': `Bearer ${accessToken}`}
            });
            
            if (response.ok) {
                const album = await response.json();
                return {
                    name: album.name,
                    artist_name: album.artists?.[0]?.name,
                    artists: album.artists
                };
            }
        } catch (e) {
            console.warn('Failed to get album metadata from API:', e);
        }
        return {name: 'Unknown Album', artist_name: 'Unknown Artist'};
    }
    
    // Get artist metadata
    async function getArtistMetadata(artistId) {
        try {
            const accessToken = getAccessToken();
            const response = await fetch(`https://api.spotify.com/v1/artists/${artistId}`, {
                headers: {'Authorization': `Bearer ${accessToken}`}
            });
            
            if (response.ok) {
                const artist = await response.json();
                return {name: artist.name};
            }
        } catch (e) {
            console.warn('Failed to get artist metadata from API:', e);
        }
        return {name: 'Unknown Artist'};
    }
    
    // Enhanced playlist metadata function with multiple fallback methods
    async function getPlaylistMetadata(playlistId) {
        // Method 1: Try Spicetify Platform API first
        try {
            const playlist = await Spicetify.Platform.PlaylistAPI.getPlaylist(playlistId);
            if (playlist && playlist.name) {
                console.log('Got playlist name from Platform API:', playlist.name);
                return {name: playlist.name};
            }
        } catch (e) {
            console.warn('Platform API failed for playlist:', e);
        }
        
        // Method 2: Try Spotify Web API with access token
        try {
            const accessToken = getAccessToken();
            if (accessToken) {
                const response = await fetch(`https://api.spotify.com/v1/playlists/${playlistId}`, {
                    headers: {'Authorization': `Bearer ${accessToken}`}
                });
                
                if (response.ok) {
                    const playlist = await response.json();
                    if (playlist && playlist.name) {
                        console.log('Got playlist name from Web API:', playlist.name);
                        return {name: playlist.name};
                    }
                }
            }
        } catch (e) {
            console.warn('Web API failed for playlist:', e);
        }
        
        // Method 3: Try DOM scraping as last resort
        try {
            // Look for playlist title in the current page
            const titleSelectors = [
                '[data-testid="playlist-page-title"]',
                '[data-testid="entityTitle"]',
                'h1[data-encore-id="text"]',
                'h1.Type__TypeElement-sc-goli3j-0',
                '.playlist-playlist-playlistContent h1',
                '.main-entityHeader-title',
                '.main-entityHeader-titleText'
            ];
            
            for (const selector of titleSelectors) {
                const element = document.querySelector(selector);
                if (element && element.textContent.trim()) {
                    const name = element.textContent.trim();
                    console.log('Got playlist name from DOM:', name);
                    return {name: name};
                }
            }
        } catch (e) {
            console.warn('DOM scraping failed for playlist:', e);
        }
        
        // Method 4: Try to get from current Spotify.Player state
        try {
            const playerState = Spicetify.Player.data;
            if (playerState && playerState.context && playerState.context.uri && playerState.context.uri.includes(playlistId)) {
                const contextTitle = playerState.context.metadata && playerState.context.metadata.context_description;
                if (contextTitle) {
                    console.log('Got playlist name from Player context:', contextTitle);
                    return {name: contextTitle};
                }
            }
        } catch (e) {
            console.warn('Player state failed for playlist:', e);
        }
        
        console.warn('All methods failed to get playlist name, using fallback');
        return {name: 'Unknown Playlist'};
    }
    
    // Register context menu item
    new Spicetify.ContextMenu.Item(
        "下载",
        async function(uris) {
            showCenter();
            centerMessage('正在读取所选项目…');
            const uri = uris[0];
            let metadata = {};
            
            if (Spicetify.URI.isTrack(uri)) {
                const trackId = Spicetify.URI.fromString(uri).id;
                metadata = {title:'正在读取歌曲',artist_name:'Spotify'};
            } else if (isPlaylistUri(uri)) {
                const playlistId = Spicetify.URI.fromString(uri).id;
                metadata = await getPlaylistMetadata(playlistId);
            } else if (Spicetify.URI.isAlbum(uri)) {
                const albumId = Spicetify.URI.fromString(uri).id;
                metadata = await getAlbumMetadata(albumId);
            } else if (Spicetify.URI.isArtist(uri)) {
                const artistId = Spicetify.URI.fromString(uri).id;
                metadata = await getArtistMetadata(artistId);
            }
            
            await downloadContent(uri, metadata);
        },
        function(uris) {
            const uri = uris[0];
            return Spicetify.URI.isTrack(uri) || isPlaylistUri(uri) || Spicetify.URI.isAlbum(uri) || Spicetify.URI.isArtist(uri);
        }
    ).register();
    
    // Try to start server on extension load
    await startServerIfNeeded();
})();
