const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {once} = require('node:events');

test('a waiting recording frees the queue and is resumed once by its stored candidate', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(),'spotify-source-queue-'));
    const ext = path.join(root,'Extensions');
    fs.mkdirSync(ext);
    const backend = path.join(ext,'download-server.js');
    fs.copyFileSync(path.join(__dirname,'Extensions/download-server.js'),backend);
    const metadata = path.join(root,'metadata.cjs');
    fs.writeFileSync(metadata, "exports.prepareTrack=async url=>({queryPath:require('path').join(__dirname,url.slice(-1)+'.json'),cleanup:async()=>{}})");
    for(const id of ['A','B']) fs.writeFileSync(path.join(root,id+'.json'),JSON.stringify([{name:id,artist:'test'}]));
    const runner=path.join(root,'worker.cjs');
    fs.writeFileSync(runner, [
        "const fs=require('fs'),path=require('path');",
        "const name=path.basename(process.argv[2],'.json');",
        "const settings=JSON.parse(fs.readFileSync(0,'utf8'));",
        "const source={platform:'YouTube',title:'Take 1',artist:'test',duration:31,url:'https://www.youtube.com/watch?v=abcdefghijk'};",
        "const file=path.join(__dirname,name+'.mp3');",
        "let result;",
        "if(name==='A' && !settings.chosen){ result={state:'awaiting_source',candidates:[source]}; }",
        "else if(name==='A' && settings.chosen.url!==source.url){result={state:'failed',error:'unexpected source'};}",
        "else {fs.writeFileSync(file,name);result={state:'completed',file,sourceUrl:source.url,sourceTitle:source.title};}",
        "setTimeout(()=>console.log('RECORDING_RESULT '+JSON.stringify(result)),100);"
    ].join('\n'));
    fs.writeFileSync(path.join(root,'config.json'),JSON.stringify({downloadDirectory:root,serverPort:31574,maxConcurrentDownloads:1,
        spotifyMetadataHelper:metadata,recordingRunner:runner,progressPython:process.execPath}));
    const child=spawn(process.execPath,[backend],{stdio:'ignore',windowsHide:true});
    const ended=once(child,'exit');
    const base='http://127.0.0.1:31574';
    const post=async(route,body,extra={})=>(await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json',...extra},body:JSON.stringify(body)})).json();
    const submit=id=>post('/download',{url:'https://open.spotify.com/track/'+id.repeat(22),type:'track',name:id});
    try{
        for(let i=0;i<40;i++){try{await fetch(base+'/health');break;}catch{await new Promise(r=>setTimeout(r,50));}}
        const a=submit('A'), dup=submit('A'), b=submit('B');
        assert.equal((await a).awaiting,true); assert.equal((await dup).awaiting,true); assert.equal((await b).success,true);
        assert.equal((await submit('A')).awaiting,true);
        const status=async()=>(await fetch(base+'/status')).json();
        const before=await status();
        assert.equal(before.activeDownloads,0); assert.equal(before.jobs.length,2);
        const job=before.jobs.find(j=>j.state==='awaiting_source');
        assert.equal(job.candidates.length,1);
        assert.equal((await post('/select-source',{jobId:job.id,index:0},{Origin:'https://example.org'})).success,false);
        const select=()=>post('/select-source',{jobId:job.id,index:0});
        const replies=await Promise.all([select(),select()]);
        assert.deepEqual(replies.map(r=>r.success).sort(),[false,true]);
        const after=await status();
        assert.equal(after.jobs.length,2);
        assert.equal(after.jobs.find(j=>j.id===job.id).state,'completed');
    }finally{
        child.kill(); await ended;
        fs.rmSync(root,{force:true,recursive:true});
    }
});
