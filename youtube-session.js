'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const login=new Set(['SAPISID','__Secure-1PAPISID','__Secure-3PAPISID','LOGIN_INFO','SID']);
function encode(cookies){
 if(!Array.isArray(cookies)||cookies.length>300)throw Error('Invalid cookies');
 const rows=[];let authenticated=false;
 for(const c of cookies){
  if(!c||typeof c.domain!=='string'||!/(^|\.)youtube\.com$/.test(c.domain)||c.partitionKey)throw Error('Invalid domain');
  for(const k of ['name','value','path'])if(typeof c[k]!=='string'||/[\r\n\t\0]/.test(c[k]))throw Error('Invalid field');
  if(!c.name||!c.path.startsWith('/')||typeof c.secure!=='boolean'||typeof c.httpOnly!=='boolean'||typeof c.hostOnly!=='boolean'||typeof c.session!=='boolean')throw Error('Invalid flags');
  const expiry=c.session?0:Math.floor(c.expirationDate);
  if(!Number.isSafeInteger(expiry)||expiry<0)throw Error('Invalid expiry');
  if(expiry&&expiry<=Date.now()/1000)continue;
  if(login.has(c.name)&&c.value)authenticated=true;
  const domain=c.hostOnly?c.domain.replace(/^\./,''):'.'+c.domain.replace(/^\./,'');
  rows.push([c.httpOnly?'#HttpOnly_'+domain:domain,c.hostOnly?'FALSE':'TRUE',c.path,c.secure?'TRUE':'FALSE',expiry,c.name,c.value].join('\t'));
 }
 rows.sort();return {text:'# Netscape HTTP Cookie File\r\n'+rows.join('\r\n')+'\r\n',authenticated};
}
function classify(text){
 if(/429|too many requests|rate.limit/i.test(text))return 'rate_limited';
 if(/sign in to confirm|cookies.*(?:expired|no longer valid)|login.required|重新登录/i.test(text))return 'login_required';
 if(/timed? ?out|ECONN|ENOTFOUND|network is unreachable|proxy error/i.test(text))return 'network';
 if(/PO Token|signature extraction|nsig|challenge solving|HTTP Error 403/i.test(text))return 'extractor';
 return /LookupError|no results|not found/i.test(text)?'source_missing':'download_error';
}
function create(config,onSync){
 let state={lastSync:null,lastVerification:null,loggedOut:false,revision:null};
 const statePath=config.cookieFile+'.state.json';
 try{state={...state,...JSON.parse(fs.readFileSync(statePath,'utf8'))};}catch(e){if(e.code!=='ENOENT')throw e;}
 function save(){fs.writeFileSync(statePath+'.tmp',JSON.stringify(state));fs.renameSync(statePath+'.tmp',statePath);}
 return {status:()=>({...state,online:!!state.lastSync&&Date.now()-state.lastSync<150000}),
 record(result){state.lastVerification={result,at:Date.now()};save();},
 snapshot(){if(state.loggedOut)throw Error('YouTube 需要重新登录');const p=path.join(path.dirname(config.cookieFile),'task-'+crypto.randomUUID()+'.txt');fs.copyFileSync(config.cookieFile,p);return p;},
 async handle(req,res){
  const reply=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
  let pairing;try{pairing=JSON.parse(fs.readFileSync(config.youtubeSyncPairing,'utf8'));}catch{return reply(503,{error:'Not paired'});}
  const origin='chrome-extension://'+pairing.extensionId;
  if(req.headers.origin!==origin)return reply(403,{error:'Forbidden origin'});
  res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');
  if(req.method==='OPTIONS'){res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');res.setHeader('Access-Control-Allow-Methods','POST');return reply(204,{});}
  const actual=Buffer.from(req.headers.authorization||''),expected=Buffer.from('Bearer '+pairing.token);
  if(req.method!=='POST'||actual.length!==expected.length||!crypto.timingSafeEqual(actual,expected))return reply(403,{error:'Unauthorized'});
  let body='',size=0;
  try{
   for await(const chunk of req){size+=chunk.length;if(size>262144)return reply(413,{error:'Too large'});body+=chunk;}
   const {text,authenticated}=encode(JSON.parse(body).cookies);
   const revision=crypto.createHash('sha256').update(text).digest('hex');const changed=revision!==state.revision;
   if(authenticated&&changed){fs.writeFileSync(config.cookieFile+'.syncing',text);fs.renameSync(config.cookieFile+'.syncing',config.cookieFile);}
   state={...state,lastSync:Date.now(),loggedOut:!authenticated,revision};save();
   reply(200,{success:true,authenticated,changed});onSync({changed,authenticated});
  }catch{if(!res.headersSent)reply(400,{error:'Invalid sync request'});}
 }
 };
}
module.exports={create,encode,classify};
