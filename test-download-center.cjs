const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const wait = ms => new Promise(r=>setTimeout(r,ms));

test('queue, deduplication, streamed progress, error report and retry', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(),'spotify-visual-test-'));
    fs.mkdirSync(path.join(root,'Extensions'));
    fs.copyFileSync(path.join(__dirname,'Extensions/download-server.js'),path.join(root,'Extensions/download-server.js'));
    fs.writeFileSync(path.join(root,'runner.cjs'), `
        const fs=require('fs');
        console.log('SPOTIFY_PROGRESS '+JSON.stringify({name:'测试歌曲 - 歌手',stage:'Downloading',progress:55}));
        setTimeout(()=>{
            if(process.argv[2].includes('BBBB'))fs.writeFileSync(process.argv[process.argv.indexOf('--save-errors')+1],'AudioProviderError');
            console.log('SPOTIFY_PROGRESS '+JSON.stringify({name:'测试歌曲 - 歌手',stage:'Done',progress:100}));
        },1100);
    `);
    fs.writeFileSync(path.join(root,'config.json'),JSON.stringify({downloadDirectory:path.join(root,'music'),serverPort:31091,maxConcurrentDownloads:1,progressPython:process.execPath,progressRunner:path.join(root,'runner.cjs')}));
    const child=spawn(process.execPath,[path.join(root,'Extensions/download-server.js')],{windowsHide:true,stdio:'ignore'});
    const base='http://127.0.0.1:31091';
    const status=()=>fetch(base+'/status').then(r=>r.json());
    const post=id=>fetch(base+'/download',{method:'POST',body:JSON.stringify({url:'https://open.spotify.com/track/'+id.repeat(22),type:'track',name:'测试'})}).then(r=>r.json());
    try {
        for(let i=0;i<40;i++){try{await status();break;}catch{await wait(100);}}
        const a=post('A'); await wait(100);
        const duplicate=post('A'); const b=post('B');
        await wait(250);
        const middle=await status();
        assert.equal(middle.jobs.length,2);
        assert.equal(middle.activeDownloads,1);
        assert.equal(middle.queueLength,1);
        assert.equal(middle.jobs[0].progress,55);
        assert.equal(middle.jobs[0].name,'测试歌曲 - 歌手');
        assert.equal(middle.jobs[1].state,'queued');
        const results=await Promise.all([a,duplicate,b]);
        assert.deepEqual(results.map(r=>r.success),[true,true,false]);
        const end=await status();
        assert.equal(end.jobs[0].state,'completed');
        assert.equal(end.jobs[0].progress,100);
        assert.equal(end.jobs[1].state,'failed');
        assert.match(end.jobs[1].error,/AudioProviderError/);
        assert.equal(end.activeDownloads,0);
        const retry=await fetch(base+'/download',{method:'POST',body:JSON.stringify({url:end.jobs[1].url,type:'track',name:'retry',retryId:end.jobs[1].id})}).then(r=>r.json());
        assert.equal(retry.success,false);
        assert.equal((await status()).jobs.length,3);
        assert.equal((await status()).jobs[2].outputPath,end.jobs[1].outputPath);
        const invalid=await fetch(base+'/download',{method:'POST',body:JSON.stringify({url:'https://example.com',type:'bad'})}).then(r=>r.json());
        assert.equal(invalid.success,false);
    } finally { child.kill(); /* Keep small test fixtures for inspection. */ }
});
