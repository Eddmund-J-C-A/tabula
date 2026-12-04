/* Scribae shared module: accounts, Drive, theme, offline (PWA) and the integration API (window.Scribae). */
(()=>{'use strict';
const cfg=window.SCRIBAE_CONFIG||{},API=(cfg.api||'').replace(/\/$/,''),LS=localStorage,R=document.documentElement;
let tok=LS.getItem('scribae.tok')||'',me=null,srv=false,H=null,info=null;const ev={};
const q=(s,r)=>(r||document).querySelector(s),esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const on=(e,f)=>(ev[e]=ev[e]||[]).push(f),emit=(e,d)=>(ev[e]||[]).forEach(f=>{try{f(d)}catch(x){console.error(x)}});
async function api(p,o={},t=tok){const r=await fetch(API+'/api'+p,{method:o.m||'GET',headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:o.b?JSON.stringify(o.b):undefined}),j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'Request failed ('+r.status+')');return j}
const setTok=t=>{tok=t;t?LS.setItem('scribae.tok',t):LS.removeItem('scribae.tok')};
/* Passwords are stretched here in the browser; the server only ever sees the derived key, never the password. */
async function derive(user,pass){const te=new TextEncoder(),k=await crypto.subtle.importKey('raw',te.encode(pass),'PBKDF2',false,['deriveBits']),b=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:te.encode('scribae|'+String(user).trim().toLowerCase()),iterations:600000},k,256);return[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('')}
/* theme: accent colour + light/dark, remembered per browser and per account */
const pushPrefs=()=>{if(me)api('/me',{m:'PUT',b:{prefs:{ac:LS.getItem('scribae.ac')||'',theme:LS.getItem('scribae.th')||'auto'}}}).catch(()=>{})};
function accent(c,save){if(!/^#[0-9a-f]{6}$/i.test(c))return;const n=parseInt(c.slice(1),16);R.style.setProperty('--ac',c);R.style.setProperty('--sl','rgba('+(n>>16)+','+(n>>8&255)+','+(n&255)+',.15)');LS.setItem('scribae.ac',c);if(save)pushPrefs()}
function mode(m,save){m==='light'||m==='dark'?R.setAttribute('data-theme',m):R.removeAttribute('data-theme');LS.setItem('scribae.th',m);if(save)pushPrefs()}
accent(LS.getItem('scribae.ac')||'');mode(LS.getItem('scribae.th')||'auto');
/* strips scripts, handlers and unsafe URLs from HTML before it enters a document */
const clean=h=>{const d=new DOMParser().parseFromString(h,'text/html');d.querySelectorAll('script,style,iframe,object,embed,link,meta,base,form,svg,math').forEach(n=>n.remove());d.querySelectorAll('*').forEach(n=>[...n.attributes].forEach(a=>{if(/^on/i.test(a.name)||(/^(href|src|xlink:href|action|formaction)$/i.test(a.name)&&/^\s*(javascript|vbscript|data):/i.test(a.value)&&!/^\s*data:image\//i.test(a.value)))n.removeAttribute(a.name)}));return d.body.innerHTML};
/* Drive: your server account when signed in, otherwise this browser */
const LD={get:()=>{try{return JSON.parse(LS.getItem('scribae.drive')||'{}')}catch(e){return{}}},set:o=>LS.setItem('scribae.drive',JSON.stringify(o))};
const cloud=()=>srv&&me;
/* which app a file belongs to, judged by its name */
const kindOf=n=>/\.tabula(\.json)?$/i.test(n)||/\.(csv|tsv|xlsx|xlsm|xlsb|xls|ods|fods)$/i.test(n)?'sheet':/\.scribae-doc(\.json)?$/i.test(n)||/\.(docx|doc|html?|md|txt)$/i.test(n)?'doc':null;
/* the Drive file the open document is linked to: "Save changes" updates it, "Save as new file" makes another */
const link=id=>{if(!H||!H.kind)return;H.id=id||null;try{id?LS.setItem('scribae.link.'+H.kind,id):LS.removeItem('scribae.link.'+H.kind)}catch(e){}};
/* files handed from the launcher to the right app for import (kept in IndexedDB so large files survive the page change) */
const idb=()=>new Promise((ok,no)=>{const r=indexedDB.open('scribae-handoff',1);r.onupgradeneeded=()=>r.result.createObjectStore('q',{keyPath:'id'});r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const tx=async(mode,f)=>{const d=await idb();return new Promise((ok,no)=>{const t=d.transaction('q',mode);let r;try{r=f(t.objectStore('q'))}catch(e){return no(e)}t.oncomplete=()=>ok(r&&r.result);t.onerror=()=>no(t.error);t.onabort=()=>no(t.error)})};
const hand={put:(fs,parent)=>tx('readwrite',s=>{fs.forEach((f,i)=>s.put({id:Math.random().toString(36).slice(2)+Date.now().toString(36),at:Date.now()+i,file:f,kind:kindOf(f.name),parent:parent||null}))}),list:()=>tx('readonly',s=>s.getAll()).then(r=>(r||[]).sort((a,b)=>a.at-b.at)),del:id=>tx('readwrite',s=>s.delete(id)),clear:()=>tx('readwrite',s=>s.clear())};
/* Drive: your account on the server when signed in, otherwise this browser. Items are sheets, docs, folders and any other file. */
const MAXF=10e6,PART=262144;
const newId=()=>[...crypto.getRandomValues(new Uint8Array(8))].map(x=>x.toString(16).padStart(2,'0')).join('');
const b64=blob=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result.slice(r.result.indexOf(',')+1));r.onerror=()=>no(r.error);r.readAsDataURL(blob)});
const fromB64=async d=>(await fetch('data:application/octet-stream;base64,'+d)).blob();
const BL=(()=>{const open=()=>new Promise((ok,no)=>{const r=indexedDB.open('scribae-files',1);r.onupgradeneeded=()=>r.result.createObjectStore('b');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const run=async(mode,f)=>{const d=await open();return new Promise((ok,no)=>{const t=d.transaction('b',mode);let r;try{r=f(t.objectStore('b'))}catch(e){return no(e)}t.oncomplete=()=>ok(r&&r.result);t.onerror=()=>no(t.error);t.onabort=()=>no(t.error)})};
return{put:(k,v)=>run('readwrite',s=>s.put(v,k)),get:k=>run('readonly',s=>s.get(k)),del:k=>run('readwrite',s=>s.delete(k))}})();
const local={
async list(kind){return Object.values(LD.get()).filter(f=>!kind||f.kind===kind).map(f=>({id:f.id,name:f.name,kind:f.kind,updated:f.updated,size:f.size!=null?f.size:(f.content||'').length,parent:f.parent||null,mime:f.mime||''})).sort((a,b)=>b.updated-a.updated)},
async get(id){const f=LD.get()[id];if(!f)throw new Error('No such file');return f},
async save(f){const d=LD.get(),id=f.id||newId(),old=d[id]||{},kind=f.kind||old.kind||'sheet';if(old.kind&&old.kind!==kind)throw new Error('That id already belongs to a different kind of item');
const par=f.parent!==undefined?(f.parent||null):(old.parent||null);if(par&&(!d[par]||d[par].kind!=='folder'))throw new Error('That folder does not exist');
const n={...old,id,name:f.name!=null?String(f.name).slice(0,120):old.name,kind,updated:Date.now(),parent:par};if(kind==='folder')n.size=0;else{n.content=f.content!=null?f.content:old.content;n.size=(n.content||'').length}d[id]=n;LD.set(d);return n},
mkdir:(name,parent)=>local.save({kind:'folder',name:name||'New folder',parent:parent||null}),
async meta(id,b){const d=LD.get(),f=d[id];if(!f)throw new Error('No such file');if(b.name!=null)f.name=String(b.name).trim().slice(0,120)||f.name;
if(b.parent!==undefined){const p=b.parent||null;if(p){if(!d[p]||d[p].kind!=='folder')throw new Error('That folder does not exist');for(let x=p,n=0;x&&n<100;x=(d[x]||{}).parent,n++)if(x===id)throw new Error('A folder cannot go inside itself')}f.parent=p}LD.set(d);return f},
async del(id){const d=LD.get(),kill=new Set([id]);let ch=true;while(ch){ch=false;for(const f of Object.values(d))if(f.parent&&kill.has(f.parent)&&!kill.has(f.id)){kill.add(f.id);ch=true}}
for(const k of kill){if(d[k]&&d[k].kind==='file')await BL.del(k).catch(()=>{});delete d[k]}LD.set(d)},
async quote(){return{enabled:false,cost:0}},
async del1(id){const d=LD.get();if(d[id]&&d[id].kind==='file')await BL.del(id).catch(()=>{});delete d[id];LD.set(d)},
async upload(file,parent,prog,id){id=id||newId();const d0=LD.get();if(parent&&(!d0[parent]||d0[parent].kind!=='folder'))throw new Error('That folder does not exist');await BL.put(id,file);
const d=LD.get();d[id]={id,name:file.name,kind:'file',size:file.size,mime:file.type||'',parent:parent||null,updated:Date.now()};try{LD.set(d)}catch(e){await BL.del(id).catch(()=>{});throw e}if(prog)prog(1);return d[id]},
async download(id){const f=LD.get()[id],blob=f&&await BL.get(id);if(!blob)throw new Error('The data for this file was not found');return{blob,name:f.name,mime:f.mime}}};
const mkCloud=gt=>{const A=(p,o)=>api(p,o,gt());return{
me:()=>A('/me'),
quote:b=>A('/pricing/quote',{m:'POST',b}),
async list(kind){const r=(await A('/files')).files;return kind?r.filter(f=>f.kind===kind):r},
get:id=>A('/files/'+id),
save:f=>A('/files',{m:'POST',b:f}),
mkdir:(name,parent)=>A('/files',{m:'POST',b:{kind:'folder',name,parent:parent||null}}),
meta:(id,b)=>A('/files/'+id+'/meta',{m:'POST',b}),
del:id=>A('/files/'+id,{m:'DELETE'}),
async upload(file,parent,prog,id){if(file.size>MAXF)throw new Error('Files can be up to 10 MB on the free plan');id=id||newId();const n=Math.max(1,Math.ceil(file.size/PART));
try{for(let i=0;i<n;i++){await A('/files/'+id+'/part',{m:'POST',b:{n:i,data:await b64(file.slice(i*PART,(i+1)*PART))}});if(prog)prog((i+1)/n)}
return await A('/files',{m:'POST',b:{id,kind:'file',name:file.name,parent:parent||null,mime:file.type||'',size:file.size,parts:n}})}
catch(e){A('/files/'+id+'/parts',{m:'DELETE'}).catch(()=>{});throw e}},
async download(id){const m=await A('/files/'+id),bl=[];for(let i=0;i<m.parts;i++)bl.push(await fromB64((await A('/files/'+id+'/part/'+i)).data));return{blob:new Blob(bl,{type:m.mime||'application/octet-stream'}),name:m.name,mime:m.mime}}}};
const cl=mkCloud(()=>tok),drive={};
['list','get','save','mkdir','meta','del','upload','download','quote'].forEach(k=>{drive[k]=(...a)=>(cloud()?cl:local)[k](...a)});
/* copy everything saved in this browser into the signed-in account (folders first, so parents exist) */
async function moveLocal(prog){const all=LD.get(),items=Object.values(all),depth=f=>{let n=0,x=f;while(x&&x.parent&&n<50){x=all[x.parent];n++}return n};items.sort((a,b)=>depth(a)-depth(b));let moved=0;const failed=[];
for(const f of items){const par=f.parent&&all[f.parent]?f.parent:null;try{
if(f.kind==='folder')await cl.save({id:f.id,kind:'folder',name:f.name,parent:par});
else if(f.kind==='file'){const blob=await BL.get(f.id);if(!blob)throw new Error('its data is missing');await cl.upload(new File([blob],f.name,{type:f.mime||''}),par,null,f.id)}
else await cl.save({id:f.id,name:f.name,kind:f.kind,content:f.content,parent:par});
await local.del1(f.id);moved++}catch(e){failed.push(f.name+': '+e.message)}if(prog)prog(moved+failed.length,items.length)}
return{moved,failed}}
/* UI */
const st=document.createElement('style');st.textContent='#sdlg{border:1px solid var(--ln);border-radius:10px;background:var(--bg);color:var(--fg);padding:16px;min-width:300px;max-width:92vw;max-height:80vh;overflow:auto}#sdlg::backdrop{background:rgba(0,0,0,.4)}#sdlg input{display:block;margin:6px 0;padding:6px 8px;border:1px solid var(--ln);border-radius:6px;width:100%;box-sizing:border-box;background:var(--bg);color:inherit}#sdlg h3{margin:0 0 8px}#sdlg .row{display:flex;gap:6px;align-items:center;padding:4px 0;border-bottom:1px solid var(--ln)}#sdlg .row span{flex:1;overflow-wrap:anywhere}#sdlg .pr{background:var(--ac);color:#fff}#sdlg .mu{color:var(--mu)}#sdlg button{font:inherit;color:inherit;background:none;border:1px solid var(--ln);border-radius:6px;padding:4px 8px;cursor:pointer}#sdlg .pr{color:#fff;background:var(--ac)}#sdlg input[type=checkbox]{display:inline;width:auto;margin:0 4px 0 0}#sdlg #kf{display:block;width:100%;margin:4px 0 8px;padding:6px 8px;border:1px solid var(--ln);border-radius:6px;background:var(--bg);color:inherit}#sdlg code{display:block;padding:6px 8px;margin:6px 0;border:1px solid var(--ln);border-radius:6px;font-size:12px;overflow-wrap:anywhere;user-select:all}';document.head.append(st);
function dlg(h){let d=q('#sdlg');if(!d){d=document.createElement('dialog');d.id='sdlg';document.body.append(d)}d.innerHTML=h+'<p><button data-x>Close</button></p>';q('[data-x]',d).onclick=()=>d.close();if(!d.open)d.showModal();return d}
const msg=(d,t)=>{let m=q('.msg',d);if(!m){m=document.createElement('p');m.className='msg mu';d.append(m)}m.textContent=t};
const label=()=>{const b=q('[data-a=acct]');if(b)b.textContent=srv?(me?me.name:'Sign in'):'Local mode';const c=q('[data-a=ac]'),t=q('[data-a=th]');if(c&&LS.getItem('scribae.ac'))c.value=LS.getItem('scribae.ac');if(t)t.value=LS.getItem('scribae.th')||'auto'};
async function auth(kind,u,p){if(!u||!p)throw new Error('Enter a username and a password');if(kind==='register'&&p.length<8)throw new Error('Password must be 8+ characters');const r=await api('/'+kind,{m:'POST',b:{user:u,pw:await derive(u,p)}});setTok(r.token);me=r.me;const pr=me.prefs||{};if(pr.ac)accent(pr.ac);if(pr.theme)mode(pr.theme);label();emit('auth',me);return me}
const logout=()=>{setTok('');me=null;label();emit('auth',null)};
const CL={sheet:'Sheets',doc:'Docs',folder:'Folders',image:'Images',video:'Video',audio:'Audio',pdf:'PDF files',archive:'Archives',text:'Text and code files',other:'Other files'};
async function creditsDlg(){const d=dlg('<h3>Credits</h3><div id="cb" class="mu">Loading…</div>');
try{const[pr,cr]=await Promise.all([api('/pricing'),api('/credits')]);
const rows=Object.entries(pr.rates).filter(([k,v])=>v.flat||(v.perMB&&k!=='folder')).map(([k,v])=>'<div class="row"><span>'+esc(CL[k]||k)+'</span><span>'+(v.flat?v.flat+' each':'')+(v.flat&&v.perMB&&k!=='folder'?' + ':'')+(v.perMB&&k!=='folder'?v.perMB+' per MB':'')+'</span></div>').join('');
q('#cb',d).innerHTML='<p><b>'+cr.tokens+'</b> credits'+(pr.exempt?' (admins are never charged)':'')+'.</p>'+
(pr.enabled?'<h4>What things cost</h4>'+(rows||'<p class="mu">Nothing is priced yet.</p>')+(pr.growth.perMB?'<p class="mu">Saving a Sheet or Doc that has grown by '+pr.growth.minKB+' KB or more beyond what you have already paid for costs '+pr.growth.perMB+' per MB of growth.</p>':'')+(pr.chat.perMessage?'<p class="mu">Chat messages (coming later): '+pr.chat.perMessage+' each.</p>':''):'<p class="mu">Nothing costs credits right now.</p>')+
'<h4>Recent activity</h4>'+(cr.history.length?cr.history.slice(0,20).map(h=>'<div class="row"><span>'+esc(h.note||h.kind)+' <small class="mu">'+new Date(h.t).toLocaleString()+'</small></span><span>−'+h.amount+'</span></div>').join(''):'<p class="mu">No charges yet.</p>')}catch(x){q('#cb',d).textContent=x.message}}
function resetDlg(){const d=dlg('<h3>Reset password</h3><p class="mu">Enter the reset code your admin gave you.</p><input id="ru" placeholder="Username" autocomplete="username"><input id="rc" placeholder="Reset code" autocomplete="off"><input id="rp" type="password" placeholder="New password (8+ characters)" autocomplete="new-password"><p><button class="pr" data-a="go">Set new password</button></p>');
d.onclick=async e=>{if(e.target.dataset.a!=='go')return;try{const u=q('#ru',d).value.trim(),p=q('#rp',d).value;if(p.length<8)throw new Error('Password must be 8+ characters');msg(d,'Working…');const r=await api('/reset',{m:'POST',b:{user:u,code:q('#rc',d).value.trim(),pw:await derive(u,p)}});setTok(r.token);me=r.me;const pr=me.prefs||{};if(pr.ac)accent(pr.ac);if(pr.theme)mode(pr.theme);label();emit('auth',me);d.close()}catch(x){msg(d,x.message)}}}
function acct(){
if(!srv)return dlg('<h3>Local mode</h3><p class="mu">No Scribae server is configured, so files stay in this browser. To enable accounts, a per-user Drive and the admin console, run <code>server.js</code> and set <code>api</code> in <code>config.js</code>.</p>');
if(!me){const d=dlg('<h3>Scribae account</h3><input id="su" placeholder="Username" autocomplete="username"><input id="sp" type="password" placeholder="Password (8+ characters)" autocomplete="current-password"><p><button class="pr" data-a="login">Sign in</button> <button data-a="register">Create account</button> <button data-a="reset">Reset with code</button></p>');
d.onclick=async e=>{const a=e.target.dataset.a;if(!a)return;if(a==='reset'){resetDlg();return}try{msg(d,'Working…');await auth(a,q('#su',d).value.trim(),q('#sp',d).value);d.close()}catch(x){msg(d,x.message)}};return}
api('/me').then(m=>{me=m;label()}).catch(()=>{});
const d=dlg('<h3>'+esc(me.name)+'</h3><p class="mu">'+esc(me.role)+' · '+me.tokens+' credits</p><input id="so" type="password" placeholder="Current password" autocomplete="current-password"><input id="sn" type="password" placeholder="New password" autocomplete="new-password"><p><button data-a="pw">Change password</button> <button data-a="keys">API keys</button> <button data-a="cr">Credits</button> '+(me.role==='admin'?'<a href="admin.html">Admin console</a> ':'')+'<button data-a="out">Sign out</button></p>');
d.onclick=async e=>{const a=e.target.dataset.a;try{if(a==='keys')keysDlg();else if(a==='cr')creditsDlg();else if(a==='out'){logout();d.close()}else if(a==='pw'){const o=q('#so',d).value,n=q('#sn',d).value;if(n.length<8)throw new Error('New password must be 8+ characters');msg(d,'Working…');const r=await api('/password',{m:'POST',b:{old:await derive(me.name,o),pw:await derive(me.name,n)}});setTok(r.token);msg(d,'Password changed')}}catch(x){msg(d,x.message)}}}
async function keysDlg(){const d=dlg('<h3>API keys</h3><p class="mu">A key lets your own script or site use your Drive. Keep it secret and never put one in a public page; each person should paste their own.</p><div id="kl" class="mu">Loading…</div><h3>New key</h3><input id="kn" placeholder="Name, e.g. my site"><label class="mu" for="kf">Limit this key to one folder (recommended for add-ons and other apps)</label><select id="kf"><option value="">Whole Drive</option></select><p><label><input type="checkbox" class="ks" value="read" checked>read</label> <label><input type="checkbox" class="ks" value="write">write</label> <label><input type="checkbox" class="ks" value="credits">credits</label> <select id="kx"><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option><option value="0">no expiry</option></select> <button class="pr" data-a="mk">Create key</button></p><div id="kv"></div>');
api('/files').then(r=>{const sel=q('#kf',d);r.files.filter(x=>x.kind==='folder').sort((a,b)=>a.name.localeCompare(b.name)).forEach(x=>{const o=document.createElement('option');o.value=x.id;o.textContent=x.name;sel.append(o)})}).catch(()=>{});
const paint=async()=>{try{const r=await api('/keys');q('#kl',d).innerHTML=(r.inbox.length?'<p><b>'+r.inbox.length+' delivered key(s) waiting.</b> <button data-a="show">Show</button></p>':'')+(r.keys.length?r.keys.map(k=>'<div class="row"><span>'+esc(k.name)+' <small class="mu">'+k.scopes.join(', ')+(k.folder?' · only “'+esc(k.folderName||'a folder')+'”':'')+' · '+(k.exp?(k.exp<Date.now()?'expired':'expires '+new Date(k.exp).toLocaleDateString()):'no expiry')+' · '+(k.last?'used '+new Date(k.last).toLocaleDateString():'never used')+'</small></span><button data-a="rv" data-i="'+k.id+'">Revoke</button></div>').join(''):'No keys yet.')}catch(x){msg(d,x.message)}};
d.onclick=async e=>{const a=e.target.dataset.a,i=e.target.dataset.i;if(!a)return;try{
if(a==='mk'){const sc=[...d.querySelectorAll('.ks:checked')].map(x=>x.value),r=await api('/keys',{m:'POST',b:{name:q('#kn',d).value,scopes:sc,days:+q('#kx',d).value,folder:q('#kf',d).value||null}});q('#kv',d).innerHTML='<p>Copy your key now – it will not be shown again:</p><code>'+esc(r.key)+'</code>';await paint()}
else if(a==='rv'){if(confirm('Revoke this key?')){await api('/keys/'+i,{m:'DELETE'});await paint()}}
else if(a==='show'){const r=await api('/inbox');q('#kv',d).innerHTML=r.keys.map(k=>'<p>Delivered key, expires '+new Date(k.exp).toLocaleDateString()+':</p><code>'+esc(k.key)+'</code><button data-a="done" data-i="'+k.id+'">I’ve saved it – remove from inbox</button>').join('')||'<p class="mu">Nothing waiting.</p>'}
else if(a==='done'){await api('/inbox/'+i,{m:'DELETE'});q('#kv',d).innerHTML='';await paint()}
}catch(x){msg(d,x.message)}};paint()}
async function drv(){if(!H||!H.kind)return;const nm=esc(H.getName());
const d=dlg('<h3>Drive'+(cloud()?'':' (this browser)')+'</h3><p>'+(H.id?'<button class="pr" data-a="save">Save changes</button> <button data-a="new">Save as new file</button>':'<button class="pr" data-a="new">Save “'+nm+'” to Drive</button>')+' <a href="index.html">All files</a></p><div id="sl" class="mu">Loading…</div>');
const paint=async()=>{try{const L=await drive.list(H.kind);q('#sl',d).innerHTML=L.length?L.map(f=>'<div class="row"><span>'+esc(f.name)+(f.id===H.id?' <small class="mu">(open)</small>':'')+' <small class="mu">'+new Date(f.updated).toLocaleString()+'</small></span><button data-a="open" data-i="'+esc(f.id)+'">Open</button><button data-a="del" data-i="'+esc(f.id)+'">Delete</button></div>').join(''):'Nothing saved yet.'}catch(x){msg(d,x.message)}};
d.onclick=async e=>{const a=e.target.dataset.a,i=e.target.dataset.i;if(!a)return;try{
if(a==='save'||a==='new'){let parent;if(a==='new'&&H.id){const cur=(await drive.list(H.kind)).find(f=>f.id===H.id);parent=cur?cur.parent:null}const r=await drive.save({id:a==='save'?H.id:undefined,name:H.getName(),kind:H.kind,content:H.getContent(),parent});link(r.id);await paint();msg(d,'Saved to Drive')}
else if(a==='open'){const f=await drive.get(i);if(await H.setContent(f.content,f.name)===false)throw new Error('Could not open that file');link(f.id);d.close()}
else if(a==='del'&&confirm('Delete this file from Drive?')){await drive.del(i);if(H.id===i)link(null);await paint()}
}catch(x){msg(d,x.message)}};paint()}
/* what an app does when it is opened from the launcher: ?open=ID[&export=FORMAT] or ?import=1 */
async function boot(h){const say=m=>{try{h.say&&h.say(m)}catch(e){}},P=new URLSearchParams(location.search),open=P.get('open'),fmt=P.get('export'),imp=P.get('import'),keep=()=>{if(location.search)history.replaceState(null,'',location.pathname)};
await ready;
if(open){keep();try{const f=await drive.get(open);if(await h.setContent(f.content,f.name)===false)throw new Error('the file could not be read');link(f.id);if(fmt&&h.exportAs)setTimeout(()=>h.exportAs(fmt),400)}catch(x){say('Could not open that file: '+x.message)}return}
if(imp){keep();try{const items=(await hand.list()).filter(i=>i.kind===h.kind);let n=0,bad=0;
for(const it of items){const okk=h.importFile?await h.importFile(it.file):false;await hand.del(it.id);if(!okk){bad++;continue}try{const r=await drive.save({name:h.getName(),kind:h.kind,content:h.getContent(),parent:it.parent||null});link(r.id);n++}catch(x){bad++;say('Opened, but could not save to Drive: '+x.message)}}
const rest=await hand.list();say((n?'Imported '+n+' file'+(n>1?'s':'')+' into your Drive. ':'Nothing was imported. ')+(bad?bad+' could not be imported. ':'')+(rest.length?rest.length+' more waiting - go back to the launcher to finish.':''))}catch(x){say('Import failed: '+x.message)}return}
const L=LS.getItem('scribae.link.'+h.kind);if(L)h.id=L}
function mount(h){H=h;h.id=null;h.el.innerHTML='<button data-a="drive">Drive</button><button data-a="acct">Account</button><input type="color" data-a="ac" value="#28564b" title="Accent colour" style="width:30px;height:26px;padding:0;border:0;background:none;cursor:pointer"><select data-a="th" title="Theme"><option value="auto">Auto</option><option value="light">Light</option><option value="dark">Dark</option></select>';
const c=q('[data-a=ac]',h.el),t=q('[data-a=th]',h.el);if(h.min){c.remove();t.remove();q('[data-a=drive]',h.el).remove()}h.el.onclick=e=>{const a=e.target.dataset.a;if(a==='drive')drv();else if(a==='acct')acct()};
c.oninput=()=>accent(c.value,0);c.onchange=()=>accent(c.value,1);t.onchange=()=>mode(t.value,1);label();if(h.kind)boot(h)}
/* start-up: detect the server, restore the session */
const ready=(async()=>{try{info=await api('/ping');srv=true;if(tok){try{me=await api('/me');const pr=me.prefs||{};if(pr.ac)accent(pr.ac);if(pr.theme)mode(pr.theme)}catch(e){setTok('')}}}catch(e){srv=false}label();emit('ready',{server:srv,me});return srv})();
/* embedding: a host page (listed in config.js embedOrigins) can send {scribae:'open',content,name} or {scribae:'get'} */
addEventListener('message',async e=>{const m=e.data;if(!H||!H.setContent||!m||!m.scribae||!(cfg.embedOrigins||[]).includes(e.origin))return;if(m.scribae==='open'){await H.setContent(m.content,m.name||'Untitled');H.id=null}else if(m.scribae==='get')e.source.postMessage({scribae:'doc',kind:H.kind,name:H.getName(),content:H.getContent()},e.origin)});
if('serviceWorker' in navigator&&/^https?:/.test(location.protocol))navigator.serviceWorker.register('sw.js').catch(()=>{});
window.Scribae={cfg,api,drive,on,emit,mount,accent,mode,clean,ready,derive,unlink:()=>link(null),kindOf,cloudDrive:t=>mkCloud(()=>t),moveLocal,localCount:()=>Object.keys(LD.get()).length,handoff:hand,localFiles:()=>Object.values(LD.get()),dropLocal:id=>{const d=LD.get();delete d[id];LD.set(d)},login:(u,p)=>auth('login',u,p),logout,get me(){return me},get info(){return info},get online(){return srv}};
})();
