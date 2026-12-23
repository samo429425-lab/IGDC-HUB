'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('distribution-center/index.html','utf8'),hq=fs.readFileSync('assets/js/admin-commerce-country-control.js','utf8'),app=fs.readFileSync('distribution-center/app.js','utf8'),loader=fs.readFileSync('distribution-center/auth-loader.js','utf8');
test('741 first paint hides login and reconnect controls, HQ pending screen shows loading not a credential challenge',()=>{
 a.match(html,/<a id="login"[^>]+hidden>/);
 a.match(html,/<button type="button" id="dc-reconnect" hidden>/);
 a.match(html,/#login\[hidden\],#dc-reconnect\[hidden\]/);
 a.match(html,/id="notice" role="status">상품 원장 불러오는 중/);
 const p=fs.readFileSync('commerce-country-control.html','utf8');
 a.match(p,/html\[data-hq-access="pending"\] #igdc-hq-access-actions\{display:none!important\}/);
 a.match(p,/id="igdc-hq-access-message">관리 작업창 불러오는 중/);
});
test('741 HQ and scoped country inherit exact parent token and hide login on connection without new auth script',async()=>{
 for(const mode of ['hq','center']){
  let token='fixture-token',inserted=0;const els={login:{hidden:false},'dc-reconnect':{hidden:false},'dc-default-reconnect':{hidden:false},notice:{},identity:{}};
  const w={addEventListener(){}};const frameId=mode==='hq'?'hq-center-ledger-frame236':'mainFrame';
  const parent={location:{origin:'https://test.invalid',pathname:mode==='hq'?'/commerce-country-control.html':'/admin'},document:{getElementById:id=>id===frameId?{contentWindow:w}:null,addEventListener(){},removeEventListener(){}},IGDCMemberAuth:{getIdToken:()=>token},IGDCHqLedgerToken245:fr=>fr===w?token:null,IGDCAdminEntry716:{centerSession:(fr,t,c)=>fr===w&&t===token&&c==='KR'?{country:c,role:'manager'}:null}};
  w.parent=parent;const ctx={window:w,location:{origin:parent.location.origin,search:'?manage_country=KR'},document:{getElementById:id=>els[id],createElement:()=>({}),head:{append(){inserted++}}},URLSearchParams,Event};vm.runInNewContext(loader,ctx);await w.DCenterAuthReady;
  a.equal(w.IGDCMemberAuth.getIdToken(),'fixture-token');a.equal(w.DCenterParentSession728(),true);a.equal(inserted,0);
  for(const id of ['login','dc-reconnect','dc-default-reconnect'])a.equal(els[id].hidden,true);
  token=null;a.equal(w.DCenterParentSession728(),false);a.equal(w.IGDCMemberAuth.getIdToken(),null);
 }
});
test('741 data-load errors are not treated as an extra login; actual denial and missing tokens differentiated',async()=>{
 const fn=app.slice(app.indexOf('async function run(fn)'),app.indexOf('form.onsubmit='));
 for(const [token,http,inherited,expected] of [['t',503,true,'관리 세션 유지'],['t',403,true,'denied'],[null,401,false,'로그인 세션이 없습니다']]){
  const nodes=Object.fromEntries(['workspace','identity','login','dc-reconnect','dc-default-reconnect'].map(k=>[k,{hidden:k==='workspace'}]));let notice='';
  const ctx={busy:false,reconnectRequested:false,window:{IGDCMemberAuth:{getIdToken:()=>token},DCenterParentSession728:()=>inherited,DCenterEmbeddedHQ236:true},$:id=>nodes[id],msg:t=>notice=t,URLSearchParams,location:{search:'?manage_country=KR'}};
  vm.createContext(ctx);vm.runInContext(fn,ctx);await ctx.run(async()=>{throw Object.assign(new Error('denied'),{http});});
  a.equal(nodes.login.hidden,!!token);a.equal(nodes['dc-reconnect'].hidden,!token);a.ok(notice.includes(expected));a.equal(nodes.workspace.hidden,true);
 }
});
test('742 intrinsic content changes expand and collapse the frame once; detached frame observer is disposed; modal has outer viewport bounds',()=>{
 let contentHeight=425,modal=false,rectTop=300,viewport=900,rafQueue=[],frameHandler={},winEvents={},childEvents={},docEvents={},observed=null,disconnected=0,attrs={},vars={},heightWrites=[];
 const root={setAttribute(k,v){attrs[k]=v},style:{setProperty(k,v){vars[k]=v}}};
 const content={getBoundingClientRect:()=>({height:contentHeight})};
 const d={documentElement:root,querySelector:q=>q==='main.console'?content:q==='dialog:modal'&&modal?{}:null,body:{},location:{origin:'https://test.invalid'},addEventListener:(n,f)=>docEvents[n]=f,removeEventListener:(n)=>delete docEvents[n]};
 let frame={id:'hq-center-ledger-frame236',isConnected:true,contentDocument:d,contentWindow:{addEventListener:(n,f)=>childEvents[n]=f},style:{set height(v){heightWrites.push(v)}},getBoundingClientRect:()=>({top:rectTop,height:parseInt(heightWrites.at(-1))}),addEventListener:(n,f)=>frameHandler[n]=f};
 const win={get innerHeight(){return viewport},requestAnimationFrame(f){rafQueue.push(f);return rafQueue.length},cancelAnimationFrame(){rafQueue=[]},addEventListener(n,f){winEvents[n]=f},removeEventListener(n){delete winEvents[n]}};
 let resize,mut;
 const ctx={window:win,location:d.location,$:()=>frame,ResizeObserver:class{constructor(fn){resize=fn}observe(v){observed=v}disconnect(){disconnected++}},MutationObserver:class{constructor(fn){mut=fn}observe(){}disconnect(){disconnected++}}};
 vm.createContext(ctx);vm.runInContext(hq.slice(hq.indexOf('  function fitCenterFrame716('),hq.indexOf('  // Scope-bound read-only invalidation')),ctx);ctx.fitCenterFrame716(frame);frameHandler.load();
 a.equal(attrs['data-igdc-flow742'],'true');a.equal(observed,content);a.deepEqual(heightWrites,['427px']);
 const flush=()=>{const arr=rafQueue;rafQueue=[];for(const f of arr)f();};
 contentHeight=3200;resize();resize();flush();a.deepEqual(heightWrites,['427px','3202px']);
 resize();flush();a.equal(heightWrites.length,2);
 rectTop=-1400;modal=true;mut();flush();a.equal(vars['--igdc-flow-dialog-top'],'1416px');a.equal(vars['--igdc-flow-dialog-height'],'868px');
 viewport=700;winEvents.resize();flush();a.equal(vars['--igdc-flow-viewport'],'700px');a.equal(vars['--igdc-flow-dialog-height'],'668px');
 modal=false;contentHeight=410;resize();flush();a.equal(heightWrites.at(-1),'412px');
 frame.__igdcFlowCleanup742();a.equal(disconnected,2);a.equal(winEvents.scroll,undefined);
 frame.isConnected=false;resize();flush();a.equal(heightWrites.at(-1),'412px');
});
test('743 text and essential button boundary contrast, two distinct dark surfaces',()=>{
 const lum=hex=>{let c=hex.match(/.{2}/g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]};
 const ratio=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
 a.ok(ratio('ffffff','1264ad')>=4.5);a.ok(ratio('8bc7fa','294650')>=3);a.ok(ratio('8bc7fa','423c5e')>=3);
 a.match(html,/#dc105-collection \.dc681-target\{background:#294650/);a.match(html,/#dc105-collection \.dc681-target\{background:#423c5e/);
});
