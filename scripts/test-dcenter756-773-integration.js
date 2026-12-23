'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Access=require('../netlify/functions/lib/distribution-center-access'),G=require('../netlify/functions/lib/distribution-center-research-access773'),S=require('../distribution-center/source725-core');
const q=c=>({headers:{'x-dcenter-country':c}});
const member=(role,id='member')=>({memberId:id,roles:[role]});
const grant=(country='KR',role='manager',extra={})=>({member_id:'member',active:true,hq_approved:true,role,country,additional_countries:['US'],...extra});
const scope=(enabled=true)=>Access.makeScope({headquarters:async(e,m)=>({...m,headquartersRole:m.roles[0]==='owner'?'owner':'admin'}),db:async()=>enabled?[]:[{country:'KR',enabled:false,revision:1}]});
function guard(m,g,enabled=true){return G.makeGuard({authenticate:async()=>m,grant:async()=>g,scope:scope(enabled)});}
test('756-759 HQ owner and admin and assigned active KR manager use read research; no other country, seller, inactive or revoked grant',async()=>{
 for(const r of ['owner','admin'])assert.equal((await guard(member(r),null)(q('KR'))).researchScope.headquarters,true);
 const m=member('site_manager_distribution');const scoped=await guard(m,grant())(q('KR'));assert.equal(scoped.researchScope.owner,false);assert.deepEqual(scoped.researchScope.countries,['KR']);
 for(const [u,g,on,c] of [[m,grant(),true,'US'],[m,grant('US'),true,'KR'],[m,grant('KR','seller'),true,'KR'],[m,grant('KR','manager',{active:false}),true,'KR'],[m,grant('KR','manager',{member_id:'other'}),true,'KR'],[m,grant(),false,'KR'],[m,null,true,'KR'],[member('admin'),null,true,'JP']])await assert.rejects(guard(u,g,on)(q(c)),e=>e.statusCode===403);
});
test('760-763 HQ research stays separate from focused shared list; scope and token changes reject stale frame',()=>{
 const h=fs.readFileSync('assets/js/admin-commerce-country-control.js','utf8');const piece=h.slice(h.indexOf('  var boardFrame773=null;'),h.indexOf('  function openGroup725('));
 const frame={id:'hq-board-frame773',isConnected:true,remove(){this.isConnected=false;}};const ctx={$:()=>frame,scopeKey:()=>ctx.scope,scope:'KR|NATIONWIDE',acceptedToken:'t',hqLedgerAccess245:()=>ctx.allowed,allowed:true,selectedSubdivision:'NATIONWIDE'};vm.createContext(ctx);vm.runInContext(piece,ctx);ctx.boardFrame773={frame,scope:ctx.scope,token:'t'};assert.equal(ctx.activeBoard773(frame),true);ctx.acceptedToken='other';assert.equal(ctx.activeBoard773(frame),false);ctx.acceptedToken='t';ctx.scope='JP|NATIONWIDE';assert.equal(ctx.activeBoard773(frame),false);ctx.scope='KR|NATIONWIDE';ctx.allowed=false;assert.equal(ctx.activeBoard773(frame),false);ctx.closeBoard773();assert.equal(frame.isConnected,false);
 assert.match(h,/host.append\(f\)/);assert.match(h,/mountSource725\(m,key\)/);assert.match(h,/data-channel-select773/);assert.match(h,/transmitted:false/);assert.match(h,/sourceKind725\(unified/);assert.match(h,/IGDCHqFocusBoard773/);
});
test('764-767 three sources and all seven legal combinations, country manager has no HQ choices',()=>{
 class N{constructor(t){this.tag=t;this.children=[];this.style={};this.hidden=false;this.attrs={};}append(...v){this.children.push(...v);}setAttribute(k,v){this.attrs[k]=v;}addEventListener(){}focus(){}}
 const doc={createElement:t=>new N(t),createTextNode:t=>t},e={preventDefault(){},stopPropagation(){}};let selected;
 const n=S.control(doc,['hq','ai','center'],x=>selected=x,{allowed:['center']});assert.equal(n.children[1].children.length,2);assert.match(n.children[0].textContent,/국가 상품/);n.children[1].children[1].onclick(e);assert.deepEqual(selected,['center']);
 for(let i=1;i<8;i++){const a=S.SOURCES.filter((_,j)=>i&1<<j);assert.deepEqual(S.normalize(a),a);}
});
test('768-770 wholesale search policy and recommendation estimates explicitly do not approve final selling',()=>{
 const h=fs.readFileSync('netlify/functions/lib/commerce-supplier-research-plan.v1.js','utf8');assert.match(h,/factory direct wholesale B2B supplier/);assert.match(h,/공장도 공급가 사업자 도매/);
 const C=require('../distribution-center/market-review633-core');const r=C.report([{product:{title:'sample',observed_supplier_cost:{currency:'KRW',amount:10000,verified_purchase_cost:false},stock:3,minimum_order:1},analysis:{state:'review',market:22000,cost:10000,shipping:1000,demandLower:30,kind:'listing_reference'},markets:[]}],{fee:5,other:0,target:20}).list[0];assert.equal(r.purchaseCostVerified,false);assert.equal(r.finalSaleApproved,false);assert.ok(r.recommendation_reasons.some(t=>t.includes('실제 매입원가 미확정')));
});
test('771 focused section / pool mounts in the original selected row without switching main research tab; same scope is reused',()=>{
 const h=fs.readFileSync('assets/js/admin-commerce-country-control.js','utf8'),code=h.slice(h.indexOf('  var boardFrame773=null;'),h.indexOf('  function mountSource725('));
 const node=(tag)=>({tag,id:'',hidden:false,isConnected:false,children:[],append(...x){for(const n of x){this.children.push(n);n.isConnected=true;if(n.id)nodes[n.id]=n;}},replaceChildren(){this.children=[];},remove(){this.isConnected=false;delete nodes[this.id];}});
 const nodes={},host=node('section'),panel={open:true,querySelector:()=>host};
 const ctx={$:id=>nodes[id]||null,scopeKey:()=>ctx.selectedCountry+'|NATIONWIDE',selectedCountry:'KR',selectedSubdivision:'NATIONWIDE',acceptedToken:'t',hqLedgerAccess245:()=>ctx.allowed,allowed:true,hqLedgerCountry245:()=>true,window:{IGDCSource725:S},PRODUCT_SECTION_MAP:{'home|home_1':{}},URLSearchParams,document:{createElement:node},fitCenterFrame716:f=>f.fit=true};vm.createContext(ctx);vm.runInContext(code,ctx);
 assert.equal(ctx.openGroup725('home|home_1',['hq','center'],panel),true);const first=nodes['hq-board-frame773'];assert.ok(first.fit);const url=new URL(first.src,'https://fixture.invalid');assert.equal(url.searchParams.get('section725'),'home|home_1');assert.equal(url.searchParams.get('sources725'),'hq,center');assert.equal(url.searchParams.get('manage_country'),'KR');
 assert.equal(ctx.openGroup725('home|home_1',['hq','center'],panel),true);assert.equal(nodes['hq-board-frame773'],first);
 assert.equal(ctx.openGroup725('latest_research',['center'],panel),true);assert.equal(first.isConnected,false);assert.equal(new URL(nodes['hq-board-frame773'].src,'https://fixture.invalid').searchParams.get('pool725'),'latest');
 ctx.selectedSubdivision='SEOUL';assert.equal(ctx.openGroup725('unassigned',['center'],panel),false);
});
