'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const get=n=>require('../distribution-center/'+n);
class N{
 constructor(tag,text=''){this.tagName=tag.toUpperCase();this.children=[];this.textContent=text;this.style={};this.dataset={};this.value='';this.checked=false;this.disabled=false;this.className='';this.classList={contains:k=>this.className.split(' ').includes(k),add:k=>{this.className+=' '+k;}};}
 append(...ns){for(const n of ns){if(n&&typeof n==='object'){n.parentElement=this;}this.children.push(n);}if(this.tagName==='SELECT'&&!this.value&&this.options.length)this.value=this.options[0].value;}
 prepend(...ns){this.children.unshift(...ns);}
 replaceChildren(...ns){this.children=[];if(this.tagName==='SELECT')this.value='';this.append(...ns);}
 after(...ns){this.parentElement?.append(...ns);}
 get options(){return this.children.filter(x=>x.tagName==='OPTION');}
 setAttribute(k,v){this[k]=v;}
 addEventListener(k,v){this['on'+k]=v;}
 closest(){return null;}
 focus(){} scrollIntoView(){} remove(){} querySelector(){return null;}
}
function fixture(){
 const env={console,URL,TextEncoder,AbortController,AbortSignal,Date,Map,Set,JSON,crypto:globalThis.crypto,setTimeout,clearTimeout,setInterval,clearInterval,queueMicrotask,Event:class{constructor(type){this.type=type;}},CustomEvent:class{constructor(type,opts){this.type=type;this.detail=opts.detail;}},confirm:()=>true,Option:class extends N{constructor(t,v){super('option',t);this.value=v;}}};
 env.window=env;env.globalThis=env;
 const host=new N('div'),group=new N('div');group.id='dc103-source-groups';const heading=new N('div');heading.className='section-heading';const headingTitle=new N('div');headingTitle.append(new N('h2','1. 상품 출처 선택'));heading.append(headingTitle);host.append(heading,group);
 const ids={'country-tools':host,'dc103-source-groups':group,'scope-country':new N('select'),'search-country':new N('select')};for(const id of ['scope-country','search-country'])ids[id].value='KR';
 const events=new Map();env.document={getElementById:id=>ids[id]||null,createElement:t=>new N(t),createTextNode:t=>new N('text',t),addEventListener:(k,f)=>{if(!events.has(k))events.set(k,[]);events.get(k).push(f);},dispatchEvent:e=>{for(const f of events.get(e.type)||[])f(e);},querySelector:()=>null};
 env.addEventListener=()=>{};env.DCenterCatalog155=get('catalog155-core');env.DCenter105=get('collection105-core');env.DCenter103Group=get('management-group103');env.DCenterCapture=get('capture-core');env.DCenterSourceProfile=get('source-profile-core');env.DCenter124=get('brand124-core');env.DCenter126Batch=get('batch126-core');env.DCenter143=get('supply143-core');env.DCenter131=get('supplier131-core');env.DCenter172=get('supplier172-core');env.DCenter260=get('supply260-core');env.DCenterTarget168=get('target168-core');env.DCenterFinanceOwner=true;env.DCenterResearchManager773=true;env.DCenter105Sources=()=>[];env.DCenter103CollectionGroup=()=>env.group;env.group='beauty';env.epoch=1;env.DCenterScopeEpoch=()=>env.epoch;env.DCenterScopeTokenMatches=t=>t==='fixture';env.IGDCMemberAuth={getIdToken:()=>'fixture'};env.DCenter155Preview={picture:(p)=>p.append(new N('button','사진')),close(){}};env.DCenter122Trace={record(){}};env.exports632=[];env.DCenterReview632={...get('review632-core'),download:d=>env.exports632.push(d)};env.writes=[];env.saved=new Set();env.failAt=-1;
 env.fetch=async(url,opts)=>{const b=JSON.parse(opts.body);assert.equal(b.action,'save');env.writes.push(b);if(env.writes.length===env.failAt)return {ok:false,status:503,json:async()=>({error:'temporary failure'})};let a=0,e=0;for(const r of b.records){if(env.saved.has(r.source_url))e++;else{a++;env.saved.add(r.source_url);}}return {ok:true,json:async()=>({country:'KR',added:a,existing:e,intake208_verified:true})};};
 let code=fs.readFileSync(require.resolve('../distribution-center/collection105-ui'),'utf8').replace(/\}\)\(\);\s*$/,`window.test626={seed(start,n){mark=scope();const rows=[];for(let i=start;i<start+n;i++){const r=K.officialResult({provider:'domeggook',id:String(i),url:'https://domeggook.com/'+i,title:'스킨케어 보습 크림 '+String(i).padStart(4,'0'),images:['https://domeggook.com/photo/'+i+'.jpg'],image_reuse:'unknown',detail_state:'partial',stock:99,moq:10,supply_price:2000,shipping:3000,active:true,options:[{key:'1',label:'기본'}]},mark.group);if(r)rows.push(r);}results=C.merge(results,rows);render();},state:()=>({rows:results.length,selected:selection.size,page:page626,mode:mode.value}),mode:v=>{mode.value=v;mode.onchange()},workspace:()=>{ensure774();lane774='general';},target(start,n){captureGeneral774();lane774='target';const origin=scope();for(let i=start;i<start+n;i++){const r=K.officialResult({provider:'domeggook',id:String(i),url:'https://domeggook.com/'+i,title:'스킨케어 보습 크림 '+String(i).padStart(4,'0'),images:['https://domeggook.com/photo/'+i+'.jpg'],image_reuse:'unknown',detail_state:'partial',stock:99,moq:10,supply_price:2000,shipping:3000,active:true,options:[{key:'1',label:'기본'}]},origin.group);receive750({target:{title:r.title,group:origin.group},route:'api',state:'ok',context:origin,rows:[{row:r,product:window.DCenterReview632.research(r,origin.group,'wholesale',false,false,true),condition:{state:'pass'}}]});}},general(){lane774='general';mark=null;results=[];render();},workspaceState:()=>({count:targetRows750()?.length||0,selected:targetSelected750.size,lanes:targetRows750()?.map(r=>r.lane774)||[]}),reset:()=>reset(),panel};})();`);
 vm.runInNewContext(code,env);
 const walk=n=>[n,...n.children.flatMap(x=>x instanceof N?walk(x):[])],nodes=()=>walk(host),button=t=>nodes().find(n=>n.tagName==='BUTTON'&&n.textContent===t),cards=()=>nodes().filter(n=>n.tagName==='ARTICLE'&&n.className==='dc66-card'),check=n=>n.children[0].children[0];
 return {env,ui:env.test626,button,cards,check,headingTitle};
}
test('626-630 actual collection DOM event simulation and partial write recovery',async()=>{const f=fixture(),{env,ui}=f;ui.mode('all');ui.seed(1,130);assert.equal(f.cards().length,100);assert.equal(env.writes.length,0);let c=f.check(f.cards()[0]);assert.equal(c.disabled,false);c.checked=true;c.onchange();assert.equal(ui.state().selected,1);f.button('현재 페이지 전체 선택').onclick();assert.equal(ui.state().selected,100);f.button('다음').onclick();assert.equal(f.cards().length,30);assert.equal(ui.state().selected,100);c=f.check(f.cards()[0]);c.checked=true;c.onchange();assert.equal(ui.state().selected,101);env.failAt=2;await f.button('선택 상품 최신 리서치 상품 목록 원장 저장').onclick();assert.equal(env.saved.size,50);assert.equal(ui.state().selected,51);await f.button('선택 상품 최신 리서치 상품 목록 원장 저장').onclick();assert.equal(env.saved.size,101);assert.equal(ui.state().selected,0);assert.deepEqual(env.writes.map(w=>w.records.length),[50,50,50,1]);assert.ok(env.writes.every(w=>w.intake208&&w.records.every(r=>r.research_lane626==='wholesale'&&!r.confirmed_supply_quote)));ui.seed(120,35);assert.equal(ui.state().rows,154);ui.mode('brand');assert.equal(ui.state().rows,0);ui.mode('all');assert.equal(ui.state().rows,154);env.epoch++;ui.reset();assert.equal(ui.state().rows,0);});

test('629 actual candidate ledger DOM: 100 rows, category and source filtering, selection survives page turn',async()=>{
 const downloads=[];const env={DCenterReview632:{...get('review632-core'),download:d=>downloads.push(d)},console,Option:class extends N{constructor(t,v){super('option',t);this.value=v;}},DCenterArchive63:get('archive63-core'),DCenter103Group:get('management-group103'),DCenter155Preview:{picture:p=>p.append(new N('button','사진'))},document:{addEventListener(){}},setTimeout,clearTimeout};env.window=env;
 vm.runInNewContext(fs.readFileSync(require.resolve('../distribution-center/candidate205-ui'),'utf8'),env);
 const sourceRows=Array.from({length:130},(_,i)=>({id:String(i+1).padStart(64,'0'),revision:1,country:'KR',section:'',registration:{state:'unconfirmed'},record:{title:'Product '+i,management_group:i%2?'fashion':'beauty',research_lane626:i%3===0?'brand':i%3===1?'wholesale':'direct'}}));
 const mark={country:'KR'},panel=new N('section'),stage=new N('section'),controls=new N('div'),readQueries=[];
 const make=(tag,t,cls)=>{const n=new N(tag,t);n.className=cls||'';return n;},button=(t,f)=>{const n=make('button',t);n.onclick=f;return n;};
 const api=env.DCenter205Board.mount({make,button,label:(t,c)=>{const n=make('label',t);n.append(c);return n;},ctx:()=>mark,ok:()=>true,source:()=> 'center',headquarters:()=>true,sections:()=>[],panel,stage,onOpen:()=>{},onClose:()=>{},req:async(name,m,body,q)=>{assert.equal(name,'distribution-center-archive');assert.equal(m.country,'KR');assert.equal(body,null);readQueries.push({...q});let rows=sourceRows.filter(r=>!q.board_group||r.record.management_group===q.board_group).filter(r=>!q.board_lane||r.record.research_lane626===q.board_lane);const offset=q.after?rows.findIndex(r=>r.id===q.after)+1:q.offset||0;return {country:'KR',section:'',board_pool:q.board_pool,rows:rows.slice(offset,offset+50),more:offset+50<rows.length};}});
 const walk=n=>[n,...n.children.flatMap(x=>x instanceof N?walk(x):[])],buttons=t=>walk(panel).filter(x=>x.tagName==='BUTTON'&&x.textContent===t),cards=()=>walk(panel).filter(x=>x.tagName==='ARTICLE'),settle=()=>new Promise(r=>setImmediate(r));
 api.appendButtons(controls);walk(controls).find(n=>n.tagName==='BUTTON'&&n.textContent.startsWith('최신 리서치')).onclick();await settle();assert.equal(cards().length,100);assert.deepEqual(readQueries.map(q=>q.offset),[0,50]);
 const c=cards()[0].children[0].children[0];c.checked=true;c.onchange();buttons('다음 100개')[0].onclick();await settle();assert.equal(cards().length,30);assert.match(walk(panel).find(x=>x.tagName==='SPAN'&&x.textContent.includes('누적')).textContent,/누적 1/);
 const group=walk(panel).find(n=>n.tagName==='SELECT'&&n.options.some(o=>o.textContent==='전체 상품군')),lane=walk(panel).find(n=>n.tagName==='SELECT'&&n.options.some(o=>o.textContent==='전체 리서치 출처'));group.value='beauty';group.onchange();await settle();assert.equal(cards().length,65);lane.value='brand';lane.onchange();await settle();assert.equal(cards().length,22);assert.equal(readQueries.at(-1).board_group,'beauty');assert.equal(readQueries.at(-1).board_lane,'brand');lane.value='';lane.onchange();await settle();await buttons('현재 상품군 원장 전체 JSON 다운로드')[0].onclick();assert.equal(downloads[0].count,65);assert.equal(downloads[0].scope.group,'beauty');assert.equal(downloads[0].scope.complete,true);assert.ok(downloads[0].products.every(p=>p.group==='beauty'));assert.ok(readQueries.at(-1).after);
});

test('632 group report exports all 130 rows, combines lanes, excludes other group and clears on revoked scope',()=>{const f=fixture(),{env,ui}=f;ui.mode('all');ui.seed(1,130);f.button('선택 상품군 리서치 결과 JSON 다운로드').onclick();assert.equal(env.exports632[0].count,130);assert.equal(env.exports632[0].scope.group,'beauty');assert.equal(env.exports632[0].products[0].observed_supplier_cost.verified_purchase_cost,false);ui.mode('brand');ui.seed(200,3);f.button('선택 상품군 리서치 결과 JSON 다운로드').onclick();assert.equal(env.exports632[1].count,133);assert.equal(env.exports632[1].products.filter(p=>p.research_lane==='brand').length,3);env.group='fashion';ui.reset();f.button('선택 상품군 리서치 결과 JSON 다운로드').onclick();assert.equal(env.exports632.length,2);env.group='beauty';ui.reset();env.epoch++;ui.reset();f.button('선택 상품군 리서치 결과 JSON 다운로드').onclick();assert.equal(env.exports632.length,2);assert.equal(env.writes.length,0);});

test('635 actual integrated market screen callback saves only selected cross-lane rows, rejects changed scope',async()=>{
 const f=fixture(),{env,ui}=f;ui.mode('all');ui.seed(1,3);f.button('현재 페이지 전체 선택').onclick();ui.mode('brand');ui.seed(10,3);f.button('현재 페이지 전체 선택').onclick();
 let opened;env.DCenterMarket633Open=x=>opened=x;
 f.button('상품 공급 원가 및 시장 조사').onclick();
 assert.equal(opened.mount.id,'dc656-market-section');assert.equal(opened.packet.count,6);assert.equal(env.writes.length,0);
 const first=opened.packet.products.findIndex(x=>x.research_lane==='wholesale'),second=opened.packet.products.findIndex(x=>x.research_lane==='brand');
 const ret=await opened.save([first,second,second]);assert.equal(env.saved.size,2);assert.equal(new Set(ret.saved).size,2);assert.deepEqual(new Set(env.writes[0].records.map(x=>x.research_lane626)),new Set(['wholesale','brand']));
 env.epoch++;assert.equal(opened.active(),false);await opened.save([0,1,2]);assert.equal(env.saved.size,2);
});
test('633 duplicate offer across same group lanes preserves lane provenance',()=>{
 const f=fixture(),{env,ui}=f;ui.mode('all');ui.seed(1,3);ui.mode('brand');ui.seed(1,3);
 f.button('선택 상품군 리서치 결과 JSON 다운로드').onclick();assert.equal(env.exports632[0].count,3);assert.ok(env.exports632[0].products.every(p=>p.research_lanes.length===2));
});

test('641 top research tools are adjacent inside source title, not collection panel',()=>{const f=fixture();const actions=f.headingTitle.children[1];assert.equal(actions.className,'dc641-source-actions');assert.deepEqual(actions.children.map(x=>x.id),['dc643-popularity','dc633-market-review','dc656-market-toggle','dc632-research-json']);assert.equal(f.ui.panel.children[0].children.length,1);});
test('642 selected source detail callback validates exact supplier ID and retains observation only',async()=>{
 const f=fixture(),{env,ui}=f;ui.mode('all');ui.seed(1,1);f.button('현재 페이지 전체 선택').onclick();
 let opened;env.DCenterMarket633Open=x=>opened=x;f.button('상품 공급 원가 및 시장 조사').onclick();const p=opened.packet.products[0];
 let calls=0;env.fetch=async(url,opts)=>{calls++;const b=JSON.parse(opts.body);assert.equal(b.action,'detail');assert.equal(b.id,'1');return {ok:true,json:async()=>({country:'KR',read_only:true,status:'observed',offer:{provider:'domeggook',id:'1',sku:'1',url:p.source_url,title:p.title,observed_at:new Date().toISOString(),supply_price:1900,shipping:3000,stock:12,moq:10,active:true,images:[p.image_url],options:[]}})}};
 const result=await opened.supplierRead(0,new AbortController().signal);assert.equal(result.state,'observed');assert.equal(result.fields.observed_supplier_cost.amount,1900);assert.equal(result.fields.observed_supplier_cost.verified_purchase_cost,false);assert.equal(p.observed_supplier_cost.amount,2000);assert.equal(calls,1);env.epoch++;assert.notEqual((await opened.supplierRead(0,new AbortController().signal)).state,'observed');assert.equal(calls,1);
});

test('643-647 two header reports use only main selection; overview cannot save and unselected products never enter packet',async()=>{
 const f=fixture(),{env,ui}=f;ui.mode('all');ui.seed(1,3);
 let opened;env.DCenterMarket633Open=x=>opened=x;
 assert.equal(f.button('상품 공급 원가 및 시장 조사').disabled,true);
 const cb=f.check(f.cards()[1]);cb.checked=true;cb.onchange();
 f.button('인기 상품·상품 상세 정보').onclick();assert.equal(opened.mode,'overview');assert.equal(opened.packet.count,1);assert.equal(opened.packet.products[0].selected,true);const title=opened.packet.products[0].title;
 assert.equal((await opened.save([0])).saved.length,0);assert.equal(env.writes.length,0);
 f.button('상품 공급 원가 및 시장 조사').onclick();assert.equal(opened.mode,'deep');assert.equal(opened.packet.count,1);assert.equal(opened.packet.products[0].title,title);assert.equal(env.writes.length,0);
});

test('656 header list toggle opens overview, updates aria and shows existing report without re-query',()=>{const f=fixture(),{env,ui}=f;ui.mode('all');ui.seed(1,1);let opened,calls=0;env.DCenterMarket633Open=x=>{calls++;opened=x;};const b=f.button('목록 열기');assert.equal(b.disabled,true);f.button('현재 페이지 전체 선택').onclick();assert.equal(b.disabled,false);b.onclick();assert.equal(calls,1);assert.equal(opened.mode,'overview');assert.equal(opened.mount.hidden,true);opened.onVisibility(true,true);assert.equal(f.button('현재 페이지 전체 선택').parentElement.hidden,true);assert.equal(b.textContent,'목록 닫기');assert.equal(b['aria-expanded'],'true');env.DCenterMarket633Toggle=()=>{opened.onVisibility(false,true);return true;};b.onclick();assert.equal(calls,1);assert.equal(b.textContent,'목록 열기');assert.equal(b['aria-expanded'],'false');assert.equal(f.button('현재 페이지 전체 선택').parentElement.hidden,false);});

test('774-777 cumulative actual collection cards: both modes remain, selected duplicates save once, switching scope clears',async()=>{
 const f=fixture(),{ui,env}=f;ui.workspace();ui.target(1,3);assert.equal(f.cards().length,3);
 f.check(f.cards()[0]).checked=true;f.check(f.cards()[0]).onchange();
 ui.general();ui.seed(1,4);assert.equal(f.cards().length,7);assert.equal(ui.workspaceState().selected,1);
 assert.deepEqual([...new Set(ui.workspaceState().lanes)].sort(),['general','target']);
 f.button('전체 결과 선택 (최대 500개)').onclick();await f.button('선택 상품 최신 리서치 상품 목록 원장 저장').onclick();
 assert.equal(env.saved.size,4);assert.equal(env.writes.reduce((n,w)=>n+w.records.length,0),4);assert.equal(f.cards().length,7);assert.equal(ui.workspaceState().selected,0);
 ui.target(8,2);assert.equal(f.cards().length,9);assert.equal(env.saved.size,4);
 env.epoch++;ui.reset();assert.equal(ui.workspaceState().count,0);assert.equal(f.cards().length,0);
});
