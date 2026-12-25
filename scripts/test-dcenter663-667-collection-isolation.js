'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8');
test('663 verified owner capability belongs to scope, not finance or stale token',()=>{
 const nodes=new Map();const $=id=>{if(!nodes.has(id))nodes.set(id,{value:'',hidden:false,replaceChildren(){},append(){},reset(){}});return nodes.get(id);};let token='owner-session';const env={URL,URLSearchParams,location:{search:'?manage_country=KR'},IGDCMemberAuth:{getIdToken:()=>token},DCenterCatalog:{countries:[{code:'KR',nameKo:'한국'}]},document:{getElementById:$,createElement:()=>({}),dispatchEvent(){},addEventListener(){}},Event:class{},CustomEvent:class{constructor(type,options={}){this.type=type;this.detail=options.detail;}},addEventListener(){},dispatchEvent(){},setInterval(){},queueMicrotask};env.window=env;env.parent=env;vm.runInNewContext(read('distribution-center/scope-ui.js'),env);
 assert.equal(env.DCenterFinanceOwner,false);const owner={country:'KR',role:'owner',owner:true,headquarters:true,countries:['KR']};env.DCenterApplyCountries(owner);assert.equal(env.DCenterFinanceOwner,true);assert.equal(env.DCenterScopeTokenMatches(token),true);
 assert.equal(Reflect.set(env,'DCenterFinanceOwner',false),false);assert.equal(env.DCenterFinanceOwner,true);
 token='next-session';assert.equal(env.DCenterFinanceOwner,false);env.DCenterApplyCountries({...owner,owner:false,role:'manager',headquarters:false});assert.equal(env.DCenterFinanceOwner,false);assert.equal(Reflect.set(env,'DCenterFinanceOwner',true),false);
 env.DCenterApplyCountries(owner);assert.equal(env.DCenterFinanceOwner,true);env.DCenterCloseScope();assert.equal(env.DCenterFinanceOwner,false);assert.equal(env.DCenterScopeTokenMatches(token),false);
 assert.doesNotMatch(read('distribution-center/finance-ui.js'),/window\.DCenterFinanceOwner\s*=(?!=)/);
});
test('664 fallback quota is independent of official supplier states and resets with fresh run',()=>{
 const R=require('../distribution-center/supply143-core'),r=R.routeState(),a={url:'https://www.domeggook.com/'},b={url:'https://domeme.domeggook.com/'};
 r.noteWeb('provider_usage_limit');assert.equal(r.webBlocked(),'provider_usage_limit');assert.equal(r.apiBlocked(a),'');assert.equal(r.apiBlocked(b),'');r.noteApi(a,'provider_auth_denied');assert.equal(r.apiBlocked(a),'provider_auth_denied');assert.equal(r.apiBlocked(b),'');r.clear();assert.equal(r.webBlocked(),'');assert.equal(r.apiBlocked(a),'');
});
function fixture(){
 // Reuse the existing production UI DOM harness, exposing only the actual run and state.
 let src=read('scripts/test-dcenter626-dom-simulation.js').split("\ntest('626-630")[0];
 src=src.replace("env.DCenter105=get('collection105-core');","env.DCenter105={...get('collection105-core'),plan:()=>({sources:env.sources,total:env.sources.length,next:null})};");
 src=src.replace("reset:()=>reset(),panel","reset:()=>reset(),run:()=>run(false),evidence:()=>evidence(),events:()=>events.slice(),panel");
 const module={exports:{}};new Function('require','module',src+'\nmodule.exports=fixture;')(require,module);
 const f=module.exports();const native=f.env.setTimeout;f.env.setTimeout=(cb,ms,...args)=>native(cb,ms===2700||ms===10000?0:ms,...args);return f;
}
const src=(name,url)=>({name,url,type:'supplier',country:'KR'});
const product=(provider,id)=>({provider,id,sku:id,url:provider==='domeme'?'https://domeme.domeggook.com/s/'+id:'https://domeggook.com/'+id,title:'스킨케어 보습 크림 '+id,images:['https://domeggook.com/photo/'+id+'.jpg'],image_reuse:'unknown',detail_state:'partial',stock:184,moq:1,supply_price:2000,shipping:3000,active:true,options:[{key:'1',label:'기본'}]});
test('665 actual collection run continues official reads after Brave quota and preserves product rows',async()=>{
 const {env,ui}=fixture();env.sources=[src('unconfigured','https://www.domeatoz.com/'),src('domeggook','https://www.domeggook.com/'),src('domeme','https://domeme.domeggook.com/')];const calls=[];
 env.fetch=async(url,opts)=>{const b=JSON.parse(opts.body);calls.push({url,b});let d;if(url.endsWith('wholesale-search'))d={schema:'igdc.wholesale-search/1',read_only:true,country:'KR',provider:b.provider,status:'observed',rows:[product(b.provider,b.provider==='domeme'?'2002':'1001')]};else if(url.endsWith('discovery'))d=b.action==='base'?{rows:[],site_ready:false,site_blocker:'approval_required',statuses:{feed:'not_configured'}}:{rows:[],status:'provider_usage_limit',site_blocker:'approval_required'};else throw Error('unexpected '+url);return {ok:true,status:200,json:async()=>({...d,country:'KR',management_country:'KR',read_only:true})};};
 await ui.run();assert.equal(ui.evidence().attempted,3);assert.equal(ui.evidence().web_blocker,'provider_usage_limit');assert.ok(ui.state().rows>=2);assert.equal(calls.filter(x=>x.url.endsWith('discovery')&&x.b.action==='search').length,1);assert.ok(calls.some(x=>x.b.provider==='domeggook'));assert.ok(calls.some(x=>x.b.provider==='domeme'));assert.ok(!calls.some(x=>x.url.includes('market-web636')));assert.ok(ui.events().some(x=>x.code==='provider_usage_limit'));
});
test('666 unauthorized role never calls owner-only APIs; diagnostic distinguishes missing owner',async()=>{
 const {env,ui}=fixture();env.DCenterFinanceOwner=false;env.DCenterResearchManager773=false;env.sources=[src('domeggook','https://www.domeggook.com/')];const calls=[];
 env.fetch=async(url,opts)=>{calls.push(url);return {ok:true,status:200,json:async()=>({rows:[],status:'provider_usage_limit',site_ready:false,site_blocker:'approval_required',statuses:{feed:'not_configured'}})};};
 await ui.run();assert.ok(!calls.some(x=>x.endsWith('wholesale-search')));assert.ok(ui.events().some(x=>x.code==='owner_scope_required'));
});
test('667 versioned integration preserves official provider-before-web order and market report remains independent',()=>{
 const h=read('distribution-center/index.html'),u=read('distribution-center/collection105-ui.js');for(const n of ['scope-ui','finance-ui','collection105-ui','supply143-core'])assert.ok(h.includes(n+'.js?v='+(n==='collection105-ui'?'795':n==='scope-ui'?'720':'667')));
 const run=u.slice(u.indexOf('async function run(more'),u.indexOf('async function saveRows'));assert.ok(run.indexOf('await providerReview')<run.indexOf("request('discovery'"));assert.ok(run.indexOf('await providerReview')<run.indexOf('await reverseResearch'));assert.ok(!run.includes('market-web636'));assert.ok(u.includes('official_api_original_reused'));
});
