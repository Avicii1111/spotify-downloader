const http = require('http');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { randomUUID } = require('crypto');

// Load configuration
let config;
try {
    const configPath = path.join(__dirname, '..', 'config.json');
    config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    for (const key of ['downloadDirectory', 'cookieFile', 'spotifyMetadataHelper', 'progressPython', 'progressRunner', 'recordingRunner', 'youtubeSessionHelper', 'youtubeSyncPairing']) {
        if (config[key] && config[key] !== 'CHANGE_ME') config[key] = path.resolve(path.dirname(configPath), config[key]);
    }
    config.downloadDirectory ||= path.join(os.homedir(), 'Music', 'Spotify Downloads');
    
    // Validate download directory
    if (config.downloadDirectory === 'CHANGE_ME') {
        console.error('\n❌ CONFIGURATION ERROR:');
        console.error('Please edit config.json and set your download directory!');
        console.error('Current value: "CHANGE_ME"');
        console.error('\nExample: "C:\\\\Users\\\\YourName\\\\Music\\\\Spotify Downloads"');
        console.error('\nSee INSTALL.md for detailed instructions.');
        process.exit(1);
    }
    
    // Ensure download directory exists
    if (!fs.existsSync(config.downloadDirectory)) {
        fs.mkdirSync(config.downloadDirectory, { recursive: true });
        console.log(`✅ Created download directory: ${config.downloadDirectory}`);
    }
    
} catch (error) {
    console.error('❌ Failed to load config.json:', error.message);
    console.error('\nMake sure config.json exists and is valid JSON.');
    console.error('See INSTALL.md for setup instructions.');
    process.exit(1);
}

let session;
let sessionPaused=false;
let recovery=null;
if(config.youtubeSessionHelper) session=require(config.youtubeSessionHelper).create(config, ({changed,authenticated})=>{
 if(config.recordingRunner){
  if(authenticated && changed && recovery?.state==='failed' && !recovery.autoRetried){
   const job=recovery; recovery=null;
   if(jobs.some(j=>j!==job && j.url===job.url && j.outputPath===job.outputPath && j.createdAt>=job.createdAt))return;
   job.autoRetried=true;
   delete job.error;
   queueDownload(job.url,job.outputPath,job.type,job.name,job).catch(()=>{});
  }
  return;
 }
 if(!authenticated){sessionPaused=true;return;}
 if(changed&&recovery&&recovery.type==='track'&&!recovery.autoRetried){
  const j=recovery;recovery=null;sessionPaused=false;
  j.autoRetried=true;
  executeDownload(j.url,j.outputPath,j.type,j.name,j).catch(()=>{});
 }else if(changed&&!recovery){sessionPaused=false;processQueue();}
});
if(!config.recordingRunner && session?.status().loggedOut)sessionPaused=true;
const PORT = config.serverPort || 3001;
const BASE_DOWNLOAD_PATH = config.downloadDirectory;
const MAX_CONCURRENT_DOWNLOADS = config.maxConcurrentDownloads || 3;

let activeDownloads = 0;
let downloadQueue = [];
const inFlightDownloads = new Map();
const jobs = [];
const terminal = job => ['completed', 'failed'].includes(job.state);
function change(job, values) { Object.assign(job, values, { updatedAt: Date.now() }); }
function consumeProgress(job, stream) {
    let buffer = '';
    stream.setEncoding('utf8');
    stream.on('data', chunk => {
        buffer += chunk;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop().slice(-65536);
        for (const line of lines) {
            const marker = line.indexOf('SPOTIFY_PROGRESS ');
            if (marker < 0) continue;
            try {
                const event = JSON.parse(line.slice(marker + 17));
                if (typeof event.stage !== 'string') continue;
                change(job, { stage: event.stage, currentTrack: event.name,
                    progress: Number.isFinite(event.progress) ? Math.min(99, Math.max(0, event.progress)) : null });
                if (job.type === 'track' && event.name) job.name = event.name;
                if (event.sourceTitle) job.sourceTitle = String(event.sourceTitle);
                if (/^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/.test(event.sourceUrl || '')) job.sourceUrl = event.sourceUrl;
            } catch { /* Ignore unrelated console output. */ }
        }
    });
}

// Store access token for Spotify API calls
let spotifyAccessToken = null;

// Ensure base directory exists
if (!fs.existsSync(BASE_DOWNLOAD_PATH)) {
    fs.mkdirSync(BASE_DOWNLOAD_PATH, { recursive: true });
}

function sanitizeFilename(name) {
    return String(name || 'Unknown').replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/g, '') || 'Unknown';
}

async function resolveRecording(job, prepared, cookies) {
    const args = [config.recordingRunner, prepared.queryPath, job.outputPath];
    const stdout = await new Promise((resolve, reject) => {
        const child = execFile(config.progressPython, args, {
            windowsHide:true, maxBuffer:4*1024*1024, env:{...process.env,PYTHONIOENCODING:'utf-8',PYTHONUTF8:'1'}
        }, (err, out) => err ? reject(new Error('音源处理进程退出（'+(err.code || err.signal)+'）')) : resolve(out));
        consumeProgress(job,child.stdout);
        child.stdin.on('error',reject);
        child.stdin.end(JSON.stringify({runner:config.progressRunner,cookies,ytArgs:config.ytDlpArgs,chosen:job.chosen}));
    });
    const line = stdout.split(/\r?\n/).findLast(s=>s.startsWith('RECORDING_RESULT '));
    if(!line) throw new Error('音源处理进程没有返回结果');
    const result = JSON.parse(line.slice('RECORDING_RESULT '.length));
    delete job.chosen;
    if(result.state==='awaiting_source' && result.candidates?.length) {
        change(job,{state:'awaiting_source',stage:'AwaitingSource',progress:null,candidates:result.candidates.slice(0,5),reasons:result.reasons});
        return {awaiting:true};
    }
    if(result.state!=='completed' || !result.file || !fs.existsSync(result.file)) {
        change(job,{reasons:result.reasons});
        if(session && Object.entries(result.reasons || {}).some(([platform,kind])=>platform.startsWith('YouTube') && kind==='login')){
            recovery=job; session.record('login_required');
        }
        throw new Error(result.error || '未生成音频文件');
    }
    change(job,{state:'completed',stage:'Done',progress:100,finishedAt:Date.now(),file:result.file,
        existing:result.existing,sourceTitle:result.sourceTitle,sourceUrl:result.sourceUrl});
    if(session && !result.existing && result.sourceUrl?.startsWith('https://www.youtube.com/watch?'))session.record('download_completed');
    return {existing:result.existing};
}

async function executeDownload(url, outputPath, type, name, job) {
    activeDownloads++;
    change(job, { state: 'running', stage: 'Preparing', startedAt: Date.now() });
    const errorReportPath = path.join(os.tmpdir(), `spotify-download-errors-${randomUUID()}.txt`);
    let preparedTrack;
    let taskCookies;
    try {
        if (!config.recordingRunner && config.cookieFile && !fs.existsSync(config.cookieFile)) {
            throw new Error('YouTube login cookies are not imported yet. Save the YouTube Netscape cookies file to ' + config.cookieFile);
        }
        console.log(`[${activeDownloads}/${MAX_CONCURRENT_DOWNLOADS}] Starting ${type} download: ${name} (${url})`);
        if (type === 'track' && config.spotifyMetadataHelper) {
            preparedTrack = await require(config.spotifyMetadataHelper).prepareTrack(url);
            const song = JSON.parse(fs.readFileSync(preparedTrack.queryPath, 'utf8'))[0];
            change(job, { name: `${song.name} - ${song.artist}` });
            if(config.recordingRunner) {
                if(config.cookieFile && fs.existsSync(config.cookieFile) && !session?.status().loggedOut && session) {
                    taskCookies=session.snapshot();
                }
                const cookies=taskCookies || (!session && fs.existsSync(config.cookieFile || '') ? config.cookieFile : null);
                return await resolveRecording(job,preparedTrack,cookies);
            }
        }
        const outputTemplate = path.join(outputPath, '{title} - {artist}.{output-ext}');
        const args = [preparedTrack?.queryPath || url, '--output', outputTemplate, '--save-errors', errorReportPath, '--threads', '1'];
        if (config.cookieFile && fs.existsSync(config.cookieFile) && !session?.status().loggedOut) {
            taskCookies = session ? session.snapshot() : null;
            args.push('--cookie-file', taskCookies || config.cookieFile);
        }
        if (config.ytDlpArgs) args.push('--yt-dlp-args=' + config.ytDlpArgs);
        if (config.audioProviders?.length) args.push('--audio', ...config.audioProviders);
        const { error, stdout, stderr } = await new Promise(resolve => {
            change(job, { stage: 'Searching for song' });
            const executable = config.progressPython || config.spotdlExecutable || 'spotdl';
            const runArgs = config.progressPython ? [config.progressRunner, ...args] : args;
            const child = execFile(executable, runArgs, { windowsHide: true, maxBuffer: 8 * 1024 * 1024,
                env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' } },
                (error, stdout, stderr) => resolve({ error, stdout, stderr }));
            consumeProgress(job, child.stdout);
        });
        let failure = error;
        try {
            if (fs.existsSync(errorReportPath)) {
                const report = fs.readFileSync(errorReportPath, 'utf8').trim();
                if (report && !failure) {
                    const errorTypes = [...new Set([...report.matchAll(/\b([A-Za-z]\w*(?:Error|Exception))\b/g)].map(match => match[1]))];
                    const detail = errorTypes.length ? ` (${errorTypes.slice(0, 3).join(', ')})` : '';
                    const hint = errorTypes.includes('LookupError') ? '未找到可用音源，请稍后重试或选择其他版本。' : '下载器报告失败，请查看插件目录下的 Logs。';
                    failure = new Error(`${hint}${detail}`);
                }
            }
        } catch (reportError) {
            failure = failure || new Error(`Could not verify the spotDL error report (${reportError.code || 'read error'}).`);
        }
        if (failure) {
            if(session){
                const kind=require(config.youtubeSessionHelper).classify(stdout+'\n'+stderr+'\n'+failure.message);
                session.record(kind);
                const hints={login_required:'YouTube 需要重新登录或验证；已暂停队列',rate_limited:'YouTube 请求限流，请稍后重试',network:'网络或代理连接失败',extractor:'YouTube 提取器或媒体访问失败',source_missing:'未找到匹配音源',download_error:'下载失败，请检查日志'};
                failure=new Error(hints[kind]);
                if(!config.recordingRunner && kind==='login_required'){sessionPaused=true;recovery=job;}
            }
            if (stdout) console.error(stdout);
            if (stderr) console.error(stderr);
            throw failure;
        }
        if (stderr) console.warn(`Download stderr: ${stderr}`);
        console.log(`Download completed: ${name}`);
        console.log(`Output: ${stdout}`);
        if(session)session.record('download_completed');
        change(job, { state: 'completed', stage: 'Done', progress: 100, finishedAt: Date.now() });
        return stdout;
    } catch (error) {
        if(!config.recordingRunner && session && /重新登录/.test(error.message)){sessionPaused=true;recovery=job;session.record('login_required');}
        change(job, { state: 'failed', stage: 'Error', error: error.code ? `下载进程失败（${error.code}），请查看下载日志。` : error.message, finishedAt: Date.now() });
        console.error(`Download failed: ${error.message}`);
        throw error;
    } finally {
        try {
            if (fs.existsSync(errorReportPath)) fs.unlinkSync(errorReportPath);
        } catch (error) {
            console.warn(`Could not remove the temporary spotDL error report (${error.code || 'cleanup error'}).`);
        }
        try {
            if (preparedTrack) await preparedTrack.cleanup();
        } catch (error) {
            console.warn(`Could not remove temporary track metadata (${error.code || 'cleanup error'}).`);
        }
        if(taskCookies)fs.rmSync(taskCookies,{force:true});
        activeDownloads--;
        processQueue();
    }
}

function processQueue() {
    if (!sessionPaused && downloadQueue.length > 0 && activeDownloads < MAX_CONCURRENT_DOWNLOADS) {
        const { resolve, reject, url, outputPath, type, name, job } = downloadQueue.shift();
        executeDownload(url, outputPath, type, name, job)
            .then(resolve)
            .catch(reject);
    }
}

function queueDownload(url, outputPath, type, name, resumeJob) {
    const key = JSON.stringify([url, type, outputPath]);
    const existing = inFlightDownloads.get(key);
    if (existing) {
        console.log(`Download already in progress, reusing request: ${name}`);
        return existing;
    }

    if(!resumeJob && jobs.some(j=>j.url===url && j.type===type && j.outputPath===outputPath && j.state==='awaiting_source')) {
        return Promise.resolve({awaiting:true});
    }
    const job = resumeJob || {id:randomUUID(),url,type,name,outputPath,createdAt:Date.now()};
    change(job,{state:'queued',stage:'Queued',progress:null});
    if(!resumeJob)jobs.push(job);
    while (jobs.filter(terminal).length > 100) jobs.splice(jobs.findIndex(terminal), 1);
    const pending = new Promise((resolve, reject) => {
        if (!sessionPaused && activeDownloads < MAX_CONCURRENT_DOWNLOADS) {
            // Execute immediately
            executeDownload(url, outputPath, type, name, job)
                .then(resolve)
                .catch(reject);
        } else {
            // Add to queue
            console.log(`Download queued: ${name} (Queue length: ${downloadQueue.length + 1})`);
            downloadQueue.push({ resolve, reject, url, outputPath, type, name, job });
        }
    });
    const tracked = pending.finally(() => inFlightDownloads.delete(key));
    inFlightDownloads.set(key, tracked);
    return tracked;
}

// Enhanced function to fetch album/playlist/artist tracks
async function fetchTracks(url, type, accessToken) {
    try {
        let tracks = [];
        let apiUrl;
        
        // Extract ID from Spotify URL
        const urlParts = url.split('/');
        const id = urlParts[urlParts.length - 1].split('?')[0];
        
        if (type === 'album') {
            apiUrl = `https://api.spotify.com/v1/albums/${id}/tracks?limit=50`;
        } else if (type === 'playlist') {
            apiUrl = `https://api.spotify.com/v1/playlists/${id}/tracks?limit=50`;
        } else if (type === 'artist') {
            // For artists, get top tracks
            apiUrl = `https://api.spotify.com/v1/artists/${id}/top-tracks?market=US`;
        }
        
        let response = await fetch(apiUrl, {
            headers: {
                'Authorization': `Bearer ${accessToken}`
            }
        });
        
        if (!response.ok) {
            throw new Error(`API request failed: ${response.status}`);
        }
        
        let data = await response.json();
        
        // Process tracks
        if (type === 'album') {
            tracks = data.items.map(track => ({
                name: track.name,
                artist: track.artists?.[0]?.name || 'Unknown',
                url: track.external_urls.spotify
            }));
        } else if (type === 'playlist') {
            tracks = data.items
                .filter(item => item.track && item.track.type === 'track')
                .map(item => ({
                    name: item.track.name,
                    artist: item.track.artists?.[0]?.name || 'Unknown',
                    url: item.track.external_urls.spotify
                }));
        } else if (type === 'artist') {
            // For artists, get top tracks (no pagination needed)
            tracks = data.tracks.map(track => ({
                name: track.name,
                artist: track.artists?.[0]?.name || 'Unknown',
                url: track.external_urls.spotify
            }));
        }
        
        // Handle pagination
        while (data.next) {
            response = await fetch(data.next, {
                headers: {
                    'Authorization': `Bearer ${accessToken}`
                }
            });
            
            if (!response.ok) break;
            
            data = await response.json();
            
            if (type === 'album') {
                const moreTracks = data.items.map(track => ({
                    name: track.name,
                    artist: track.artists?.[0]?.name || 'Unknown',
                    url: track.external_urls.spotify
                }));
                tracks.push(...moreTracks);
            } else if (type === 'playlist') {
                const moreTracks = data.items
                    .filter(item => item.track && item.track.type === 'track')
                    .map(item => ({
                        name: item.track.name,
                        artist: item.track.artists?.[0]?.name || 'Unknown',
                        url: item.track.external_urls.spotify
                    }));
                tracks.push(...moreTracks);
            }
        }
        
        return tracks;
    } catch (error) {
        console.error('Error fetching tracks:', error);
        return [];
    }
}

// Enhanced function to handle album/playlist downloads with track-level parallelism
async function handleEnhancedDownload(url, outputPath, type, name, accessToken) {
    console.log(`Starting enhanced ${type} download: ${name}`);
    
    // Fetch individual tracks
    const tracks = await fetchTracks(url, type, accessToken);
    
    if (tracks.length === 0) {
        console.log(`No tracks found for ${name}, falling back to standard download`);
        return await queueDownload(url, outputPath, type, name);
    }
    
    console.log(`Found ${tracks.length} tracks in ${name}`);
    
    // Queue each track individually
    const downloadPromises = tracks.map(track => {
        const trackName = `${track.name} - ${track.artist}`;
        return queueDownload(track.url, outputPath, 'track', trackName);
    });
    
    // Wait for all tracks to complete
    try {
        const results = await Promise.allSettled(downloadPromises);
        const failed = results.filter(result => result.status === 'rejected');
        if (failed.length) throw new Error(`${failed.length}/${tracks.length} 首下载失败，请在下载中心重试。`);
        if(results.some(r=>r.value?.awaiting))return {awaiting:true};
        console.log(`All tracks completed for ${name}`);
        return `Enhanced download completed: ${tracks.length} tracks`;
    } catch (error) {
        console.error(`Some tracks failed in ${name}:`, error);
        throw error;
    }
}

const server = http.createServer(async (req, res) => {
    if(req.url==='/youtube-session/sync'&&session){session.handle(req,res).catch(()=>{if(!res.headersSent){res.writeHead(500);res.end('Sync unavailable');}});return;}

    // Enable CORS
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    
    if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
    }
    
    if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', message: 'Server is running' }));
        return;
    }
    
    if (req.method === 'GET' && req.url === '/status') {
        res.setHeader('Cache-Control', 'no-store');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ 
            activeDownloads, 
            maxConcurrent: MAX_CONCURRENT_DOWNLOADS,
            queueLength: downloadQueue.length,
            queuedItems: downloadQueue.map(item => item.name),
            youtubeSession: session?{...session.status(),paused:sessionPaused}:null, jobs, downloadDirectory: BASE_DOWNLOAD_PATH
        }));
        return;
    }
    
    if(req.method==='POST' && req.url==='/select-source') {
        if ((req.headers.origin && req.headers.origin!=='https://xpui.app.spotify.com') ||
            !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
            res.writeHead(403,{'Content-Type':'application/json'});
            res.end(JSON.stringify({success:false,error:'请求来源无效'}));
            return;
        }
        try {
            let body='';
            for await (const chunk of req) {
                body+=chunk;
                if(body.length>2048)throw new Error('请求过长');
            }
            const {jobId,index}=JSON.parse(body);
            const job=jobs.find(j=>j.id===jobId);
            if(!job || job.state!=='awaiting_source' || !Number.isInteger(index) || !job.candidates[index]) {
                throw new Error('候选已失效，请刷新下载中心。');
            }
            job.chosen=job.candidates[index];
            delete job.candidates;
            delete job.error;
            await queueDownload(job.url,job.outputPath,job.type,job.name,job);
            res.writeHead(200,{'Content-Type':'application/json'});
            res.end(JSON.stringify({success:true}));
        } catch(error) {
            res.writeHead(400,{'Content-Type':'application/json'});
            res.end(JSON.stringify({success:false,error:error.message}));
        }
        return;
    }
    if (req.method === 'POST' && req.url === '/set-token') {
        let body = '';
        req.on('data', chunk => {
            body += chunk.toString();
        });
        
        req.on('end', () => {
            try {
                const { accessToken } = JSON.parse(body);
                spotifyAccessToken = accessToken;
                console.log('Access token updated');
                
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: true, message: 'Access token set' }));
            } catch (error) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: false, error: error.message }));
            }
        });
        return;
    }
    
    if (req.method === 'POST' && req.url === '/download') {
        let body = '';
        req.on('data', chunk => {
            body += chunk.toString();
        });
        
        req.on('end', async () => {
            try {
                const { url, type, name, accessToken, retryId } = JSON.parse(body);
                const parsed = new URL(url);
                if (parsed.protocol !== 'https:' || parsed.hostname !== 'open.spotify.com' ||
                    !['track', 'album', 'playlist', 'artist'].includes(type) ||
                    !new RegExp(`^/(?:intl-[A-Za-z-]+/)?${type}/[A-Za-z0-9]{22}/?$`).test(parsed.pathname)) {
                    throw new Error('无效的 Spotify 下载链接或类型。');
                }
                
                // Update access token if provided
                if (accessToken) {
                    spotifyAccessToken = accessToken;
                }
                
                let outputPath, result;
                
                if (retryId) {
                    const previous = jobs.find(job => job.id === retryId && job.state === 'failed');
                    if (!previous || previous.url !== url || previous.type !== type) throw new Error('重试任务不存在，请重新从 Spotify 添加下载。');
                    if(!config.recordingRunner && session?.status().loggedOut)throw new Error("请先登录 YouTube");
                    sessionPaused=false;recovery=null;
                    result = await queueDownload(url, previous.outputPath, type, previous.name);
                } else if (type === 'track') {
                    outputPath = BASE_DOWNLOAD_PATH;
                    // Individual tracks use normal download
                    result = await queueDownload(url, outputPath, type, name);
                } else if (type === 'playlist' || type === 'album' || type === 'artist') {
                    const folderName = sanitizeFilename(name);
                    outputPath = path.join(BASE_DOWNLOAD_PATH, folderName);
                    
                    // Create folder if it doesn't exist
                    if (!fs.existsSync(outputPath)) {
                        fs.mkdirSync(outputPath, { recursive: true });
                    }
                    
                    // Use enhanced download for albums/playlists/artists
                    if (spotifyAccessToken) {
                        result = await handleEnhancedDownload(url, outputPath, type, name, spotifyAccessToken);
                    } else {
                        console.log('No access token available, using standard download');
                        await queueDownload(url, outputPath, type, name);
                    }
                }
                
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success:true, awaiting:!!result?.awaiting, existing:!!result?.existing }));
                
            } catch (error) {
                console.error('Server error:', error);
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: false, error: error.message }));
            }
        });
    } else {
        res.writeHead(404);
        res.end('Not found');
    }
});

server.listen(PORT, '127.0.0.1', () => {
    console.log(`Spotify Download Server running on http://localhost:${PORT}`);
    console.log(`Base download path: ${BASE_DOWNLOAD_PATH}`);
    console.log('Ready to receive download requests...');
});

// Handle graceful shutdown
process.on('SIGINT', () => {
    console.log('\nShutting down server...');
    server.close(() => {
        console.log('Server closed.');
        process.exit(0);
    });
});
