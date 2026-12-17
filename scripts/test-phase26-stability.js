'use strict';
// Local fixtures only. No network calls or production database writes.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const base=path.resolve(__dirname,'..'),lib=base+'/netlify/functions/lib/';
const Store=require(lib+'global-slot-console-supabase'),Auth=require(lib+'distribution-center-auth');
const CP=require(lib+'commerce-publication-diagnostic-checkpoint.v1');
const report=require('../netlify/functions/commerce-publication-issues-report')._test;
const repair=require('../netlify/functions/commerce-candidate-placement-repair');
const route=require(lib+'igdc-product-route.v1'),renderer=require(lib+'igdc-product-page-render.v1');
const clone=x=>structuredClone(x);
let passed=0;
function ok(name,fn){return Promise.resolve().then(fn).then(()=>{passed++;console.log('PASS '+name);});}
(async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'igdc-p26-checkpoint-'));
 const canonical={schema:'igdc-canonical-admin-publication-issues-v1',releaseId:'cs-test-26',generatedAt:'2026-12-01T00:00:00Z',rows:[{candidateId:'a',assignmentId:'x',page:'home',section:'home_1',country:'KR',region:'NATIONWIDE',reasons:['NO_EVIDENCE'],extra:'private data not allowed'}]};
 const bridge={recordedSafetyGateBeforeHandoff:true,safetyHeld:[{candidateId:'b',page:'home',section:'home_1',country:'KR',reasons:['RECHECK'],checkedAt:'2026-12-01',title:'Fixture'}]};
 const doc=CP.make(canonical,bridge,canonical.generatedAt);let stored;
 const mock={rest:(table,query)=>table+'?'+(query||''),request:async(url,init)=>{assert.ok(url.startsWith('gslot_policies?'));if(init.method==='POST'){stored=JSON.parse(init.body)[0];return null;}return stored?[{rule:stored.rule}]:[];}};
 try{
 await ok('checkpoint strips arbitrary source payload',()=>{assert.equal(doc.rows[0].extra,undefined);assert.equal(doc.safetyCheckpoint.rows.length,1);});
 await ok('checkpoint missing is not zero',async()=>{assert.equal((await CP.restore(temp,canonical.releaseId,mock)).ok,false);assert.equal(fs.existsSync(path.join(temp,'netlify/functions/data/commerce-publication-canonical-issues.v1.json')),false);});
 await ok('checkpoint save and exact release restore',async()=>{assert.equal((await CP.save(doc,mock)).ok,true);assert.equal((await CP.restore(temp,canonical.releaseId,mock)).ok,true);assert.deepEqual(JSON.parse(fs.readFileSync(path.join(temp,'netlify/functions/data/commerce-publication-canonical-issues.v1.json'))),doc);});
 await ok('other release cannot restore old issue records',async()=>assert.equal((await CP.restore(temp,'cs-other',mock)).ok,false));
 await ok('storage failure does not publish or restore fake data',async()=>{const bad={...mock,request:async()=>{throw Error('fixture timeout')}};assert.equal((await CP.save(doc,bad)).ok,false);assert.equal((await CP.restore(temp,canonical.releaseId,bad)).ok,false);});
 await ok('oversized checkpoint refused',async()=>{assert.equal((await CP.save({...doc,rows:Array(6001).fill(doc.rows[0])},mock)).ok,false);});
 await ok('truncation disclosed',()=>assert.equal(CP.make({...canonical,rows:Array(6001).fill(canonical.rows[0])},bridge,canonical.generatedAt).rejectedTruncated,true));
 // Stub only the two diagnostic files; unrelated file reads are unchanged.
 const oldRead=fs.readFileSync,oldSelect=Store.select,oldUpdate=Store.update,oldUser=Auth.requireCommerceHeadquarters;
 let diagnostic=null,state=true;
 try{
 fs.readFileSync=function(file,...args){if(String(file).endsWith('commerce-publication-canonical-issues.v1.json')||String(file).endsWith('commerce-candidate-review-queue.v1.json')){if(diagnostic&&String(file).endsWith('commerce-publication-canonical-issues.v1.json'))return JSON.stringify(diagnostic);const e=Error('fixture missing');e.code='ENOENT';throw e;}return oldRead.call(this,file,...args);};
 Store.select=async(_t,q)=>q.includes('scope_hub=eq.')?[]:state?[{id:'state',rule:{}}]:[];
 await ok('missing diagnostics displayed as partial with null totals',async()=>{const r=await report.report();assert.equal(r.summary.partial,true);assert.equal(r.summary.publicationSafetyHolds,null);assert.equal(r.summary.canonicalPublicationHolds,null);assert.equal(r.sections.length,23);assert.ok(r.sections.every(x=>x.complete===false));});
 diagnostic=doc;
 await ok('restored exact release supplies both issue categories',async()=>{const r=await report.report();assert.equal(r.summary.partial,false);assert.equal(r.summary.publicationSafetyHolds,1);assert.equal(r.summary.canonicalPublicationHolds,1);assert.equal(r.sections[0].issueCount,2);});
 diagnostic={...doc,rejectedTruncated:true};
 await ok('truncated audit never labelled complete',async()=>assert.equal((await report.report()).summary.partial,true));
 diagnostic=doc;state=false;
 await ok('missing maintenance state never labelled complete',async()=>assert.equal((await report.report()).summary.partial,true));
 Auth.requireCommerceHeadquarters=async()=>({roles:['admin'],sub:'fixture',headquartersRole:'admin'});
 const original={id:'one',status:'approval_pending',source_ref:'country-product-ranking-review',title:'Fixture face serum 50 ml',official_url:'https://seller.example.com/products/serum-123',thumbnail_url:'https://seller.example.com/image.jpg',updated_at:'2026-12-01T00:00:00Z',source_payload:{slotDecision:'slot_candidate',marketScope:{marketCountry:'KR',marketRegion:'NATIONWIDE'},previousApprovedPlacement:{page:'distribution',section:'distribution-sponsor'},productName:'Fixture face serum 50 ml'}};
 const assignment={id:'as-1',candidate_id:'one',hub_key:'distribution',slot_key:'distribution-sponsor',country_code:'KR',region_code:'NATIONWIDE',state:'active'};
 async function attempt({row=original,assignments=[assignment],cas=true,changed=false,role='admin'}={}){let writes=0;Auth.requireCommerceHeadquarters=async()=>{if(!['owner','admin'].includes(role))throw Object.assign(Error('fixture: headquarters authorization required'),{statusCode:403});return {roles:[role],sub:'fixture',headquartersRole:role};};Store.select=async(t,q)=>t==='gslot_slot_assignments'?clone(assignments):[clone({...row,updated_at:changed&&q.startsWith('select=id,source_payload')?'2026-12-01T00:00:01Z':row.updated_at})];Store.update=async(t,q,p)=>{writes++;assert.equal(t,'gslot_candidates');assert.ok(q.includes('&updated_at=eq.'));assert.ok(p.source_payload.approvedPlacement);return cas?[{id:'one'}]:[];};const response=await repair.handler({httpMethod:'POST',body:JSON.stringify({countryCode:'KR',subdivisionCode:'NATIONWIDE',candidateIds:['one']})});return {response,body:JSON.parse(response.body),writes};}
 await ok('private placement repair leaves assignment rows intact',async()=>{const r=await attempt();assert.equal(r.body.restored,1);assert.equal(r.body.assignmentsModified,false);assert.equal(r.writes,1);});
 await ok('duplicate assignment requires review without write',async()=>{const r=await attempt({assignments:[assignment,{...assignment,id:'as-2'}]});assert.equal(r.body.reviewRequired,1);assert.equal(r.writes,0);});
 await ok('foreign-market assignment protected',async()=>{const r=await attempt({assignments:[{...assignment,country_code:'US'}]});assert.equal(r.body.results[0].reason,'assignment_scope_mismatch');assert.equal(r.writes,0);});
 await ok('existing placement conflicts are not hidden',async()=>{const r=await attempt({row:{...original,source_payload:{...original.source_payload,approvedPlacement:{page:'home',section:'home_1'}}}});assert.equal(r.body.results[0].reason,'saved_placement_assignment_mismatch');assert.equal(r.writes,0);});
 await ok('concurrent candidate modification rejected before write',async()=>{const r=await attempt({changed:true});assert.equal(r.body.reviewRequired,1);assert.equal(r.writes,0);});
 await ok('CAS miss is not counted as successful repair',async()=>{const r=await attempt({cas:false});assert.equal(r.body.restored,0);assert.equal(r.body.results[0].reason,'placement_repair_compare_and_swap_failed');});
 await ok('nonadministrator cannot repair',async()=>{const r=await attempt({role:'member'});assert.equal(r.response.statusCode,403);assert.equal(r.writes,0);});
 }finally{fs.readFileSync=oldRead;Store.select=oldSelect;Store.update=oldUpdate;Auth.requireCommerceHeadquarters=oldUser;}
 const targets=[{kind:'commerce',id:'fixture',sourceUrl:'https://seller.example.com/products/serum-123',eligibleMarkets:['KR'],markets:[{country:'KR',nationwide:true}]}];
 const request={id:'fixture',source:targets[0].sourceUrl,geo:{country:'KR'},lang:'ko'};
 await ok('product detail route valid market',()=>assert.equal(route.resolve(targets,request),'/product/fixture/KR?lang=ko'));
 await ok('product detail rejects wrong seller and country',()=>{assert.equal(route.resolve(targets,{...request,source:'https://bad.example.com/product'}),null);assert.equal(route.resolve(targets,{...request,geo:{country:'US'}}),null);});
 await ok('product page renders safe HTML, reviews and no checkout',()=>{const html=renderer.render({t:{id:'fixture',title:'<script>fixture</script>',price:1000,currency:'KRW'},lang:'ko',market:'KR',visitor:'KR',visitorEligible:true,canonical:'https://igdc.example/product/fixture/KR',title:'fixture',desc:'fixture',graph:[],outboundUrl:targets[0].sourceUrl,markets:'',marketLabel:'한국'});assert.ok(html.includes('&lt;script&gt;fixture&lt;/script&gt;'));assert.ok(html.includes('id="reviews"'));assert.ok(html.includes('현재 IGDC 자체 결제는 준비 중입니다.'));assert.ok(!html.includes('<script>fixture</script>'));});
 console.log('PHASE26 PASS '+passed+' fixture cases');
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
