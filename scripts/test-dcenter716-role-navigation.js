'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const code=fs.readFileSync('assets/js/dcenter-entry.v24.js','utf8');
function boot({path='/admin',tok='token',reply={allowed:true,headquarters:true,country:'KR',countries:['KR']}}={}){
 let current=new URL(path,'https://example.com'),idToken=tok,data=reply,requests=[],events={},calls=[],timers=[];
 const link={hidden:true,style:{display:'none',removeProperty(k){delete this[k]}},setAttribute(){},addEventListener(n,f){events['link:'+n]=f}};
 const frame={contentWindow:{location:{href:'about:blank'}},__igdcPendingSrc:'',set src(v){this.contentWindow.location.href=v;calls.push(v)}};
 const status={};
 const doc={documentElement:{lang:'ko'},getElementById:id=>({'igdc-dcenter-entry-v24':link,mainFrame:frame,'igdc-admin-entry-status716':status}[id]),addEventListener(n,f){events[n]=f}};
 const location={get pathname(){return current.pathname},get search(){return current.search},get origin(){return current.origin}};
 const history={replaceState(s,t,u){current=new URL(u,current)},pushState(s,t,u){current=new URL(u,current)}};
 const window={IGDCMemberAuth:{getIdToken:()=>idToken},restoreFrameWithoutHistory(src){frame.src=new URL(src,current).href},addEventListener(n,f){events[n]=f}};
 const ctx={window,document:doc,location,history,URL,URLSearchParams,AbortController,Date,setTimeout(){return 1},clearTimeout(){},setInterval(f){timers.push(f)},fetch:async(url,opts)=>{requests.push([url,opts]);return data instanceof Error?Promise.reject(data):{ok:data!==null,status:data?200:403,json:async()=>data}}};
 vm.runInNewContext(code,ctx);return {link,frame,status,events,calls,requests,timers,role:()=>window.IGDCAdminEntry716.role(),open:()=>window.IGDCAdminEntry716.open(),url:()=>current.pathname+current.search,change:(t,d)=>{idToken=t;data=d;},flush:()=>new Promise(r=>setImmediate(r))};
}
test('716 owner/admin authority enters existing HQ dashboard',async()=>{const x=boot();await x.flush();a.equal(x.role(),'hq');a.equal(x.frame.contentWindow.location.href,'https://example.com/admin.html?lang=ko');a.equal(x.link.hidden,false)});
for(const role of ['director','manager'])test('716 '+role+' views assigned country only even from legacy route',async()=>{const x=boot({path:'/distribution-center-console?manage_country=US',reply:{allowed:true,headquarters:false,country:'KR',countries:['KR'],role}});await x.flush();a.equal(x.role(),'center');a.match(x.frame.contentWindow.location.href,/distribution-center\/index\.html\?lang=ko&manage_country=KR$/);a.equal(x.url(),'/admin?lang=ko&manage_country=KR');a.equal(x.calls.some(v=>v.includes('/admin.html')),false)});
test('716 missing permission and bad grant never expose HQ',async()=>{for(const reply of [null,{allowed:true,headquarters:false,role:'manager',country:'KR',countries:['KR','US']},new Error('unavailable')]){const x=boot({reply});await x.flush();a.equal(x.role(),null);a.equal(x.link.hidden,true);a.equal(x.frame.contentWindow.location.href,'about:blank')}});
test('716 account switch immediately clears prior HQ',async()=>{const x=boot();await x.flush();x.change('new',{allowed:true,headquarters:false,role:'manager',country:'US',countries:['US']});x.timers[0]();a.equal(x.role(),null);a.equal(x.frame.contentWindow.location.href,'about:blank');await x.flush();a.equal(x.role(),'center');a.match(x.frame.contentWindow.location.href,/manage_country=US/);x.change(null,null);x.timers[0]();a.equal(x.role(),null);a.equal(x.frame.contentWindow.location.href,'about:blank')});
test('716 one menu opens unified page, public page unaffected by initial role lookup',async()=>{const x=boot({path:'/home'});await x.flush();a.equal(x.calls.length,0);x.open();a.equal(x.url(),'/admin?lang=ko');a.match(x.frame.contentWindow.location.href,/admin\.html/);const html=fs.readFileSync('index.html','utf8');a.equal((html.match(/data-page-index="7"/g)||[]).length,1);a.match(html,/Number\(a\.getAttribute\('data-page-index'\)\)/)});
test('727 temporary auth service interruption preserves the same verified HQ view; real denial clears immediately',async()=>{
 const x=boot();await x.flush();x.frame.contentWindow.location.href='https://example.com/commerce-country-control.html';const before=x.calls.length;
 x.change('token',new Error('network timeout'));x.events['igdc:member-auth-ready']();await x.flush();
 a.equal(x.role(),'hq');a.equal(x.frame.contentWindow.location.href,'https://example.com/commerce-country-control.html');a.equal(x.calls.length,before);
 x.change('token',null);x.events['igdc:member-auth-ready']();await x.flush();a.equal(x.role(),null);a.equal(x.frame.contentWindow.location.href,'about:blank');
});
