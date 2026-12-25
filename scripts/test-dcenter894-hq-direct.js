'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('commerce-country-control.html','utf8'),code=fs.readFileSync('assets/js/admin-commerce-country-control.js','utf8'),child=fs.readFileSync('distribution-center/app.js','utf8');
const block=code.slice(code.indexOf('  // 894: mount'),code.indexOf('  function wireHqLedger236'));
function fixture(){
 const panel={open:true},held={open:false},excluded={open:false},status={textContent:''},calls=[],events={},shown=[],opens=[];let valid=true,mutating=false;
 const document={addEventListener:(k,fn)=>events[k]=fn,dispatchEvent:e=>{calls.push(e.type);}};
 const ctx={window:null,document,Event:class{constructor(type){this.type=type;}},CustomEvent:class{constructor(type,opts){this.type=type;this.detail=opts.detail;}},$:id=>id==='directProduct885'?panel:id==='directProduct885Status'?status:id==='directHeld895'?held:id==='excludedLedgerPanel'?excluded:null,hqLedgerAccess245:()=>valid,hqLedgerCountry245:()=>true,selectedCountry:'KR',selectedSubdivision:'NATIONWIDE',acceptedToken:'token',checkHqAccess:()=>{},setInterval:()=>{},AbortSignal,URLSearchParams,fetch:async(url,opts)=>{calls.push({url,opts});return {ok:true,json:async()=>({country:ctx.selectedCountry,headquarters:true,role:'manager',products:[],next891:null})};},openDirect885:(...args)=>opens.push(args),DCenterDirect891:{show:(...args)=>shown.push(args),busy:()=>mutating}};
 ctx.window=ctx;vm.runInNewContext(block,ctx);
 return {ctx,panel,held,excluded,status,calls,shown,opens,events,permit:v=>valid=v,busy:v=>mutating=v};
}
test('894 HQ screen owns a visible manager anchor under four direct buttons and loads 891 manager',()=>{
 const part=html.match(/<details id="directProduct885"[\s\S]*?<\/details>/)[0];
 a.match(part,/data-direct888="latest"[\s\S]*data-direct888="reserve"[\s\S]*data-direct888="section"[\s\S]*id="dc891-catalog-anchor"/);
 a.match(html,/direct-ledger891\.js\?v=895/);
 a.match(html,/admin-commerce-country-control\.js[^"]*rev894=1/);
});
test('894 open, choose three inline pools without editor navigation, close and scope change invalidate',()=>{
 const f=fixture();f.ctx.syncDirect894();
 a.deepEqual(f.shown.at(-1),['catalog','all',true]);
 for(const pool of ['latest','reserve','section']){f.events.click({target:{dataset:{direct888:pool}}});a.deepEqual(f.shown.at(-1),['catalog',pool,true]);}
 a.equal(f.opens.length,0);
 const old=f.ctx.DCenterDirect891Bridge.context();f.ctx.selectedCountry='JP';f.ctx.syncDirect894();a.equal(f.ctx.DCenterDirect891Bridge.valid(old),false);a.deepEqual(f.shown.at(-1),['catalog','all',true]);
 f.panel.open=false;f.ctx.syncDirect894();a.equal(f.ctx.DCenterDirect891Bridge.context(),null);
 a.ok(f.calls.filter(x=>x==='dcenter:revoked').length>=3);
});
test('894 backend reads authenticated selected country; no request after revocation',async()=>{
 const f=fixture();f.ctx.syncDirect894();await f.ctx.DCenterDirect891Bridge.api(null,'?direct_pool=all&direct_cursor891=1');
 const r=f.calls.find(x=>x.url);a.equal(r.opts.headers['X-DCenter-Country'],'KR');a.equal(r.opts.headers.Authorization,'Bearer token');
 f.permit(false);await a.rejects(f.ctx.DCenterDirect891Bridge.api(null,'?direct_pool=all'),/관리 범위 변경/);
});
test('894 changing scope during modification clears old view then restores new scope after busy ends',()=>{
 const f=fixture();f.ctx.syncDirect894();const old=f.ctx.DCenterDirect891Bridge.context();f.busy(true);f.ctx.selectedCountry='JP';f.ctx.syncDirect894();a.equal(f.ctx.DCenterDirect891Bridge.valid(old),false);a.equal(f.shown.length,1);f.busy(false);f.ctx.syncDirect894();a.equal(f.shown.length,2);
});
test('894 actual direct edit and details call existing child editor, child save notifies HQ',()=>{
 const f=fixture(),p={id:'item',country:'KR'};f.ctx.syncDirect894();f.ctx.DCenterDirect891Bridge.edit(p);f.ctx.DCenterDirect891Bridge.detail(p);
 a.deepEqual(f.opens,[[null,p,'edit'],[null,p,'detail']]);
 a.match(code,/w\.DCenterDirect891Bridge\.edit\(item\)/);a.match(child,/saved\.source_ref\|\|data\.source_ref[\s\S]{0,80}dcenter:ledger631-changed/);
});

test('895 HQ hold panel has separate anchor; opening and closing switches to the same authenticated ledger',()=>{const f=fixture();f.ctx.syncDirect894();f.excluded.open=true;f.held.open=true;f.events.toggle({target:{id:'directHeld895',open:true}});a.deepEqual(f.shown.at(-1),['held','held',true]);f.held.open=false;f.events.toggle({target:{id:'directHeld895',open:false}});a.deepEqual(f.shown.at(-1),['catalog','all',true]);a.match(html,/id="directHeld895"[\s\S]*?id="dc895-held-anchor"/);});
