document.querySelector('#id').textContent=chrome.runtime.id;
async function show(){const s=await chrome.storage.local.get(['status','lastSync']);document.querySelector('#status').textContent=(s.status||'尚未配对')+(s.lastSync?' · '+new Date(s.lastSync).toLocaleString():'');}
document.querySelector('#save').onclick=async()=>{const token=document.querySelector('#token').value.trim();if(token){await chrome.storage.local.set({token});document.querySelector('#token').value='';}await chrome.runtime.sendMessage('sync');await show();};show();
