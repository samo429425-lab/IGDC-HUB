'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const T=require('../distribution-center/target168-core'),C=require('../distribution-center/target-research681-core'),G=require('../distribution-center/management-group103');
const col=fs.readFileSync('distribution-center/collection105-ui.js','utf8'),ui=fs.readFileSync('distribution-center/target-research681-ui.js','utf8');
test('751 compact single control routes uploaded 120 products, manual input, and general search without redundant rows',async()=>{
 class Node{constructor(tag,t=''){this.tagName=tag;this.textContent=t;this.children=[];this.value='';this.classList={add(){},remove(){}};this.dataset={};this.disabled=false;}append(...x){this.children.push(...x);if(this.tagName==='select'&&!this.value)this.value=this.children[0]?.value||'';}prepend(...x){this.children.unshift(...x);}replaceChildren(...x){this.children=[];this.append(...x);}setAttribute(){}dispatchEvent(){}click(){if(!this.disabled)return this.onclick?.();}}
 const env={window:null,DCenter681:C,document:{createElement:t=>new Node(t),createTextNode:t=>new Node('text',t)},Option:class extends Node{constructor(t,v){super('option',t);this.value=v;}},AbortController,Event,URL,Blob,setTimeout,JSON};env.window=env;vm.runInNewContext(ui,env);
 let targetCalls=[],generalCalls=[],cancel=0;const u=env.DCenter681UI.mount({classify:G.classify,categoryLabel:G.label,scope:()=>({token:'ok',country:'KR'}),execute:async(rows,mode,signal,emit)=>{targetCalls.push({rows,mode});emit({target:rows[0],route:'api',rows:[],index:0,state:'empty'});},generalExecute:async m=>generalCalls.push(m),generalCancel:()=>cancel++,cancel:()=>{},review:()=>{},commonResults:true});
 const all=n=>[n,...n.children.filter(x=>x instanceof Node).flatMap(all)],find=(tag,t)=>all(u.root).find(x=>x.tagName===tag&&(t===undefined||x.textContent===t));
 a.equal(all(u.root).filter(x=>x.tagName==='button'&&x.textContent==='상품 검색 실행').length,1);a.equal(find('button','검색 조건 확인'),undefined);
 await u.search.go.click();a.deepEqual(generalCalls,['both']);
 const drop=all(u.root).find(x=>x.className==='dc681-drop'),file={name:'products.json',size:8000,text:async()=>JSON.stringify({뷰티:Array.from({length:120},(_,i)=>'상품 '+i)})};
 drop.ondrop({preventDefault(){},dataTransfer:{files:[file]}});await new Promise(r=>setTimeout(r,5));a.match(find('strong','검색 요청 120개 · 결과 수량 목표 아님 · 대량 조회: 외부 API 사용량 발생 가능').textContent,/120개/);
 a.equal(all(u.root).filter(x=>x.tagName==='input'&&x.type==='checkbox').length,1);a.equal(all(u.root).filter(x=>x.tagName==='select').length,2);
 u.search.select.value='browser';await u.search.go.click();a.equal(targetCalls[0].rows.length,120);a.equal(targetCalls[0].mode,'browser');a.equal(generalCalls.length,1);
 u.useGeneral();await u.search.go.click();a.deepEqual(generalCalls,['both','browser']);a.equal(targetCalls.length,1);u.kind.value='target';await u.search.go.click();a.equal(targetCalls[1].rows.length,120);find('button','파일 제거').click();await u.search.go.click();a.deepEqual(generalCalls,['both','browser','browser']);
 // Invalid import must not silently trigger ordinary collection.
 drop.ondrop({preventDefault(){},dataTransfer:{files:[{name:'wrong.pdf',size:10,text:async()=>''}]}});await new Promise(r=>setTimeout(r,5));await u.search.go.click();a.equal(generalCalls.length,3);a.equal(targetCalls.length,2);
});
test('752 exact query plan visits configured provider once and no alias/date/page expansion',()=>{
 const p=T.singlePass('세타필 모이스춰라이징 로션','',T.providers);a.equal(p.length,5);a.equal(new Set(p.map(x=>x.provider)).size,5);a.ok(p.every(x=>x.page===1&&x.keyword==='세타필 모이스춰라이징 로션'));
 a.deepEqual(p.find(x=>x.provider==='domesin'),{provider:'domesin',action:'list',keyword:'세타필 모이스춰라이징 로션',page:1,window:0,catalog:'registered'});
 a.equal(T.singlePass('123456','',['domeggook'])[0].action,'detail');
 a.equal(T.singlePass('로션','세타필',['domeggook','domeggook'])[0].keyword,'세타필 로션');
});
test('753 API executor stops after first page even if more pages or zero results; blocked source skipped next target',async()=>{
 let calls=[];const window={DCenterFinanceOwner:true,DCenterResearchManager773:true,DCenter143:{blocked:s=>s==='provider_rate_limit'},DCenter122Trace:{record(){}}};
 const ctx={window,T,AbortController,AbortSignal,Date,Set,Map,JSON,Promise,setTimeout:f=>f(),busy:false,batch:null,epoch:0,controller:null,targetState:null,singleRun755:{blocked:new Set(),apiLimit:false},attempted:0,done:0,failed:0,results:[],targetNames:Object.fromEntries(T.providers.map(x=>[x,x])),status:{},valid:()=>true,render(){},targetAdd(){},targetStat:(j,d)=>({provider:j.provider,status:d.status}),targetCall:async(j,m)=>{calls.push({...j,term:m.keyword});return {status:j.provider==='domeme'?'provider_rate_limit':'empty',rows:[],has_more:true,next_cursor:'more'};}};
 vm.createContext(ctx);vm.runInContext(col.slice(col.indexOf(' async function targetRun('),col.indexOf('\n function renderTarget('))+'\nthis.run=targetRun',ctx);
 await ctx.run({keyword:'세타필',brand:''},['domeggook','domeme','ownerclan']);a.equal(calls.length,3);a.ok(calls.every(x=>x.page===1));a.equal(ctx.targetState.queue.length,0);
 await ctx.run({keyword:'다른 제품',brand:''},['domeggook','domeme','ownerclan']);a.equal(calls.length,5);a.equal(calls.filter(x=>x.provider==='domeme').length,1);
});
function targetedFixture({blocked=false,abortAt=Infinity}={}){
 let api=[],browser=[],packets=[],progress=[],m={token:'valid',country:'KR',group:'beauty',keyword:''};const ctl=new AbortController();
 const window={DCenterScopeTokenMatches:()=>true,DCenterSupplier670:{observedMethod:()=> 'api'}};
 const ctx={window,AbortController,Date,Set,Map,JSON,Promise,setTimeout:f=>f(),clearTimeout(){},prepare650Timer:null,busy:false,batch:null,combined681:false,sequence681:0,singleRun755:null,keywordBeforeFile755:null,keyword:{value:''},targetView750:null,targetState:null,preparePaused650:false,results:[],browserRows681:null,preflightCode:'started',batchLast:null,mark:m,routeScope681:()=>m,same681:()=>true,valid:()=>true,loadLedger795:async()=>{},knownTarget795:()=>false,clearTarget750(){},captureGeneral774(){},lane774:"general",ensure774(){},receive750(){},remember626(){},render(){},choose681:t=>{m={...m,group:t.group,keyword:t.title};ctx.mark=m;return true;},scope:()=>m,run:async()=>{api.push(m.keyword);ctx.results=[{key:m.keyword}];if(api.length===abortAt)ctl.abort();},beginBatch:async()=>{browser.push(m.keyword);if(blocked){ctx.singleRun755.browserBlocked='browser_extension_143_required';ctx.preflightCode='browser_extension_143_required';}else ctx.browserRows681=[{key:m.keyword+'-browser'}];},packet681:(target,route,rows,state,index)=>({target,route,rows,state,index})};vm.createContext(ctx);const start=col.indexOf(' async function targeted681(');vm.runInContext(col.slice(start,col.indexOf('\n',start+1))+'\nthis.runTargeted=targeted681',ctx);
 return {api,browser,packets,progress,run:targets=>ctx.runTargeted(targets,'both',ctl.signal,p=>packets.push(p),p=>progress.push(p))};
}
test('754 120 distinct requests finish once on both routes even with 0 or few goods; repeated condition reuses retrieval',async()=>{
 const t=Array.from({length:120},(_,i)=>({title:'상품 '+i,group:'beauty'}));t.push({...t[0],max_purchase:5000});
 const x=targetedFixture();await x.run(t);a.equal(x.api.length,120);a.equal(x.browser.length,120);a.equal(x.packets.length,242);
 const b=targetedFixture({blocked:true});await b.run(t);a.equal(b.api.length,120);a.equal(b.browser.length,1);a.equal(b.packets.length,242);
 const stopped=targetedFixture({abortAt:2});await stopped.run(t);a.equal(stopped.api.length,2);a.equal(stopped.browser.length,1);
});
test('755 automatic browser list never extends, manual pagination not removed, unified card and explicit detail retained',()=>{
 const ext=require('./read-browser-archive889.cjs').read('batch.js'),worker=require('./read-browser-archive889.cjs').read('batch-worker.js'),html=fs.readFileSync('distribution-center/index.html','utf8');
 a.match(ext,/if\(!automatic&&!detail&&packet\)/);a.match(worker,/if\(j.automatic\)return \{ok:true,added:\[\],jobs_count:j.jobs.length\}/);a.match(worker,/DCenter140.append/);a.match(html,/IGDC_Browser_143.zip/);a.match(col,/version!==143/);a.match(col,/general681=targetUI681.search/);a.doesNotMatch(col,/const b=\(r.classification==='review'\?'분류 확인 필요/);a.match(col,/IGDC 상품 상세보기/);a.match(col,/선택 상품 최신 리서치 상품 목록 원장 저장/);
});
