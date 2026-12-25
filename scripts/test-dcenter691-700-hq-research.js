'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const read=p=>fs.readFileSync(p,'utf8');
const source=read('netlify/functions/lib/commerce-country-automation.v1.js');
const fn=source.slice(source.indexOf('async function importTargetResearch691('),source.indexOf('async function syncProductResearchPreview('));
const url='https://vendor.example/product/123';
const seed={source_url:url,title:'제품',capture_type:'structured_product',observation:{stock:184,shipping_observed:3000,minimum_order:2,observed_supplier_cost:{amount:3150,currency:'KRW'},market_price:4020,market_source:'https://market.example/product/123'}};
function fixture({prior=null,verified=true,durable=true,fail=false}={}){
 const calls=[],prod={productUrl:url,productPageLive:true,inspectionComplete:true,productDetailProof:true,imageUrl:'https://vendor.example/photo.jpg',productName:'제품'};
 const safe=u=>typeof u==='string'&&u.startsWith('https://')?u:'';
 const scope={country:'KR',region:'NATIONWIDE'};
 const ctx={URL,Date,Number,Error,plain:x=>x&&typeof x==='object'?x:{},array:x=>Array.isArray(x)?x:[],text:x=>typeof x==='string'?x.trim():'',lower:x=>String(x||'').toLowerCase(),
 researchScope:x=>({...scope,region:x.subdivisionCode||scope.region}),require:n=>n.includes('site-collection')?{address:safe}:{url:safe},ProductRanking:{canonicalProductUrl:safe,isSpecificProductUrl:u=>u===url,buildPortfolio:x=>({products:x})},
 SupplierSourceGuard:{reason:()=>''},registeredProductCandidateByUrl:async()=>prior,RegionalSelector:{inspectProductResearchStep:async(r,opts)=>{calls.push(['inspect',r,opts]);return {items:[verified?prod:{...prod,productDetailProof:false}]};}},
 productUrl:x=>x.productUrl,productResearchStagingQualityReady:()=>true,syncProductResearchPreview:async(actor,s,p,o)=>{calls.push(['write',actor,s,p,o]);if(fail)throw Error('db');return {registered:true,candidateId:'candidate1',status:'research_preview_created'};},durableProductCandidate:async()=>durable?{id:'candidate1',source_payload:{}}:null};
 vm.runInNewContext(fn+'\nthis.run=importTargetResearch691',ctx);
 return {calls,run:(records=[seed],extra={})=>ctx.run('owner',{countryCode:'KR',permission_confirmed:true,records,...extra})};
}
test('selected HQ save retains first observation as review-only, not an approval',async()=>{
 const f=fixture(),r=await f.run();a.equal(r.country,'KR');a.equal(r.ledger,'hq_private_latest_research');a.equal(r.results[0].registered,true);a.equal(r.safety.countryArchiveWrite,false);a.equal(r.safety.automaticPublication,false);
 const [i,w]=f.calls;a.equal(i[2].strictPublicRead691,true);a.equal(i[2].allowSupplierRecovery,false);a.equal(i[1][0].price,undefined);
 const obs=w[3].managementControl.researchIntake691;a.equal(obs.stock,184);a.equal(obs.observedCost,3150);a.equal(obs.marketPrice,4020);a.equal(obs.verifiedPurchaseCost,false);a.equal(obs.reviewOnly,true);a.equal(w[4].importOnly691,true);
});
test('existing ledger item preserved without repeating network inspection; hold never restored',async()=>{
 const f=fixture({prior:{id:'existing',source_payload:{slotDecision:'undecided'}}});a.equal((await f.run()).results[0].status,'existing_preserved');a.equal(f.calls.length,0);
 const h=fixture({prior:{id:'held',source_payload:{slotDecision:'hold'}}});a.equal((await h.run()).results[0].registered,false);a.equal(h.calls.length,0);
});
test('unverified source, ambiguous variants, duplicate and failed durable read do not claim registration',async()=>{
 let f=fixture({verified:false});a.equal((await f.run()).results[0].registered,false);a.equal(f.calls.length,1);
 f=fixture({durable:false});a.equal((await f.run()).results[0].registered,false);
 f=fixture();const x=await f.run([{...seed,variant_conflict:true},seed,seed]);a.equal(x.results[0].registered,false);a.equal(x.results[1].registered,true);a.equal(x.results[2].registered,false);a.equal(f.calls.length,2);
});
test('scope and request limits enforced before any external requests',async()=>{
 const f=fixture();for(const extra of [{permission_confirmed:false},{subdivisionCode:'KR-11'}])await a.rejects(f.run([seed],extra),/범위|전국/);
 await a.rejects(f.run(Array(5).fill(seed)),/1~4/);a.equal(f.calls.length,0);
});
test('HQ transport separate from country save, private mode scope bound and direct route supported',()=>{
 const c=read('distribution-center/collection105-ui.js'),hq=read('assets/js/admin-commerce-country-control.js'),server=read('netlify/functions/commerce-country-control.js'),selector=read('netlify/functions/regional-brokerage-autoselector.js');
 a.match(server,/requireCommerceHeadquarters\(event\).*requireRole\(actor,write\)/);
 a.match(server,/product_research_target_import691.*method!=="POST"/);
 a.match(c,/if\(hqMode691\).*return saveHQ691\(work,m\)/);
 a.match(c,/receiptKey=.*hqMode691/);a.match(c,/batchPlan691\(m\)/);a.match(c,/direct\.hidden=!hqMode691&&mode\.value!=='direct'/);
 a.match(hq,/IGDCHqResearchChanged691=function\(frameWindow,c\).*IGDCHqLedgerToken245\(frameWindow\)/);a.match(hq,/q\.set\('hq_research','1'\)/);
 a.match(selector,/Site.readPage\(/);a.match(selector,/strictPublicRead691===true\?false:allowSupplierRecovery/);
 a.match(source,/if\(options.importOnly691===true&&existing\)return/);
});
test('HQ reopens prior supplier observation without treating it as confirmed cost',()=>{
 const H=require('../distribution-center/market-handoff674-core'),E=require('../distribution-center/review632-core'),G=require('../distribution-center/management-group103');
 const p=H.hqProduct({kind:'registered',candidate:{title:'운동화',productUrl:url,imageUrl:'https://vendor.example/photo.jpg',managementControl:{researchIntake691:{schema:'hq-research-intake691/1',reviewOnly:true,stock:184,shipping:3000,moq:2,observedCost:3150,currency:'KRW'}}}},E,G);
 a.equal(p.stock,184);a.equal(p.shipping_observed,3000);a.equal(p.observed_supplier_cost.amount,3150);a.equal(p.observed_supplier_cost.verified_purchase_cost,false);
});
test('personal AI model migration and one paid search tool call',()=>{
 const s=read('netlify/functions/distribution-center-personal-ai681.js');a.match(s,/model:'gpt-6-luna'/);a.match(s,/body.max_tool_calls=1/);a.match(s,/store:false/);
});
