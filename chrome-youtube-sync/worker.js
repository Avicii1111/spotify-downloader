let timer,busy=false;
async function sync(){
 if(busy)return;busy=true;
 try{
  const {token}=await chrome.storage.local.get('token');if(!token)return;
  const cookies=(await chrome.cookies.getAll({domain:'youtube.com'})).filter(c=>!c.partitionKey);
  const r=await fetch('http://127.0.0.1:3001/youtube-session/sync',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({cookies}),signal:AbortSignal.timeout(5000)});
  if(!r.ok)throw Error('同步服务拒绝请求（'+r.status+'），请检查配对');
  const s=await r.json();await chrome.storage.local.set({status:s.authenticated?'已同步；实际有效性以下载结果为准':'需要在此 Chrome 配置中登录 YouTube',lastSync:Date.now()});
 }catch{await chrome.storage.local.set({status:'尚未同步：请确认下载后台运行且配对正确'});}finally{busy=false;}
}
async function start(){await chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});await chrome.alarms.create('sync',{periodInMinutes:1});await sync();}
chrome.runtime.onInstalled.addListener(start);chrome.runtime.onStartup.addListener(start);
chrome.alarms.onAlarm.addListener(a=>{if(a.name==='sync')sync();});
chrome.cookies.onChanged.addListener(({cookie})=>{if(/(^|\.)youtube\.com$/.test(cookie.domain)){clearTimeout(timer);timer=setTimeout(sync,2000);}});
chrome.runtime.onMessage.addListener((m,s,reply)=>{if(m==='sync'){sync().then(()=>reply(true));return true;}});
