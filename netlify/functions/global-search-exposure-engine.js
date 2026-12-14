"use strict";
// IGDC / MARU organic discovery v4.1. No click, rank, traffic or index claims.
const crypto=require("crypto");
const {buildRegistry,selectChangedUrls}=require("./lib/search-exposure/registry");
const indexnow=require("./search-adapters/indexnow");
const configurable=require("./search-adapters/configurable-submit");
const baidu=require("./search-adapters/baidu");
const ledger=require("./lib/igdc-search-exposure-run-ledger");
const history=require("./lib/igdc-search-public-route-history.v1");
const SITE="https://igdcglobal.com",SITEMAP=SITE+"/sitemap-global.xml";
function bodyOf(event){try{const x=JSON.parse(event&&event.body||"{}");return x&&typeof x==="object"&&!Array.isArray(x)?x:{};}catch(_e){return {};}}
function ownedUrl(value){
 try{const u=new URL(String(value||""));return u.protocol==="https:"&&u.hostname==="igdcglobal.com"&&!u.username&&!u.password&&!u.hash?u.href:"";}catch(_e){return "";}
}
function admin(event){
 const secret=String(process.env.SEARCH_EXPOSURE_ADMIN_TOKEN||"");
 if(!secret)return false;
 const headers=event&&event.headers||{};
 const raw=String(headers.authorization||headers.Authorization||"");
 if(!raw.startsWith("Bearer "))return false;
 const lhs=Buffer.from(raw.slice(7)),rhs=Buffer.from(secret);
 return lhs.length===rhs.length&&crypto.timingSafeEqual(lhs,rhs);
}
function safeError(e){const code=String(e?.code||"");return /^[A-Z][A-Z0-9_]{1,60}$/.test(code)?code:"Search execution error";}
async function guard(name,fn){
 try{
  const value=await fn();
  if(!value||typeof value!=="object"||typeof value.status!=="string")return{adapter:name,status:"failed",reason:"Adapter did not return a status"};
  return value;
 }catch(e){return{adapter:name,status:"failed",reason:safeError(e)};}
}
const SKIP=new Set(["disabled","noop","sitemap-managed","crawl-managed"]);
function summary(jobs){
 const submitted=jobs.filter(x=>x.status==="submitted").length;
 const partial=jobs.filter(x=>x.status==="partial-failure").length;
  const pending=jobs.filter(x=>x.status==="pending-verification").length;
  const failed=jobs.filter(x=>x.status==="failed").length;
 const skipped=jobs.filter(x=>SKIP.has(x.status)).length;
  return{submitted,pending,partial,failed,skipped,submissionAdapters:jobs.length};
}

const SUBMISSION_ADAPTERS=["indexnow","china-search","regional-search","baidu"];
const sha=s=>crypto.createHash("sha256").update(s).digest("hex");
function revision(url,item,isDeleted){
 return sha(JSON.stringify(isDeleted?[url,"deleted"]:[
 url,item&&item.updatedAt||"",item&&item.marketVerifiedAt||"",
 item&&item.fingerprint||"",item&&item.marketEvidenceDigest||"",
 item&&item.title||"",item&&item.description||"",item&&item.image||"",(item&&item.price)??null,item&&item.currency||"",item&&item.keywords||[],item&&item.sourceUrl||"",item&&item.eligibleMarkets||[],item&&item.markets?.map(m=>[m.country,m.evidenceDigest,m.regions,m.nationwide])||[]]));
}
const RETRY_PENDING_MS=24*3600*1000, RETRY_FAILURE_MS=24*3600*1000;
function configured(){
 return [Boolean(String(process.env.INDEXNOW_KEY||"").trim()),Boolean(String(process.env.CHINA_SEARCH_SUBMIT_ENDPOINT||"").trim()),Boolean(String(process.env.REGIONAL_SEARCH_SUBMIT_ENDPOINT||"").trim()),Boolean(String(process.env.BAIDU_SITE_TOKEN||"").trim())];
}
function rankOf(item){return item.kind==="software"?0:item.kind==="hub"?1:item.kind==="commerce"?2:item.kind==="commerce-market"?3:4;}
function receiptMatches(record,revisionValue,now){
 if(!record||record.revision!==revisionValue||!Number.isFinite(Number(record.at)))return false;
 return record.state==="pending"?now-Number(record.at)<RETRY_PENDING_MS:record.state==="retry"?now-Number(record.at)<RETRY_FAILURE_MS:record.state==="accepted"||record.state===undefined;
}
function currentCoverage(reg,checkpoint,now=Date.now()){
 const targets=new Map();for(const item of reg?.targets||[]){const u=ownedUrl(item.url);if(u)targets.set(u,item);}
 const known=["available","empty"].includes(checkpoint?.state),enabled=configured();
 const adapters=SUBMISSION_ADAPTERS.map((name,i)=>{
  const result={adapter:name,configured:enabled[i],targetCount:targets.size,accepted:null,pending:null,retry:null,unseenOrChanged:null,readyToSend:null,coverageRate:null};
  if(!known)return result;
  let accepted=0,pending=0,retry=0,unseen=0,ready=0;
  const entries=checkpoint.entries?.[name]||{};
  for(const [url,item] of targets){
   const r=entries[sha(url)],v=revision(url,item,false);
   if(!r||r.revision!==v){unseen++;ready++;continue;}
   if(r.state==="pending"){pending++;if(!receiptMatches(r,v,now))ready++;}
   else if(r.state==="retry"){retry++;if(!receiptMatches(r,v,now))ready++;}
   else if(r.state==="accepted"||r.state===undefined){if(Number.isFinite(Number(r.at)))accepted++;else{unseen++;ready++;}}
   else{unseen++;ready++;}
  }
  return {...result,accepted,pending,retry,unseenOrChanged:unseen,readyToSend:ready,coverageRate:targets.size?accepted/targets.size:null};
 });
 return{state:known?"measured":"unavailable",registryHash:reg?.hash||null,checkpointState:checkpoint?.state||"unknown",targetCount:targets.size,adapters,note:"Matches current URL revisions only. Accepted notifications are not indexed URLs or search exposure."};
}
function makePlan(reg,deleted,checkpoint,force,enabled,batchLimit,now,autoDeleted=[]){
 const targets=new Map();
 for(const item of reg.targets||[]){const u=ownedUrl(item.url);if(u)targets.set(u,item);}
 const deletedSet=new Set(deleted.filter(url=>!targets.has(url)&&/^https:\/\/igdcglobal\.com\/(?:product\/|media-content\/|igdc-amplify-)/.test(url)));
 const urls=[...targets.keys()].sort((a,b)=>rankOf(targets.get(a))-rankOf(targets.get(b))||a.localeCompare(b));
 const autoSet=new Set(autoDeleted.map(history.publicDetailUrl).filter(u=>u&&!targets.has(u)&&!deletedSet.has(u)));
 const candidates=[...deletedSet,...urls];
 const revisions=new Map([...autoSet,...candidates].map(url=>[url,revision(url,targets.get(url),deletedSet.has(url)||autoSet.has(url))]));
 const reliable=checkpoint.state==="empty"||checkpoint.state==="available";
 const entries=checkpoint.entries||{},pendingCounts=[];
 const selected=SUBMISSION_ADAPTERS.map((name,i)=>{
  if(!enabled[i]||(!reliable&&!force)){pendingCounts.push(null);return [];}
  const todo=(name==="indexnow"?[...autoSet,...candidates]:candidates).filter(url=>force||!receiptMatches(entries[name]&&entries[name][sha(url)],revisions.get(url),now));
  pendingCounts.push(todo.length);return todo.slice(0,batchLimit);
 });
 return{reliable,selected,revisions,pendingCounts,deletedSet};
}
function acknowledged(checkpoint,plan,jobs,now){
 if(!plan.reliable)return null;
 const entries=checkpoint.entries||{},delta={};let count=0,pending=0,retry=0;
 SUBMISSION_ADAPTERS.forEach((name,i)=>{
  if(!jobs[i]||!["submitted","pending-verification","partial-failure","failed"].includes(jobs[i].status)||!plan.selected[i].length)return;
  const state=jobs[i].status==="submitted"?"accepted":jobs[i].status==="pending-verification"?"pending":"retry";
  const block={...entries[name]},keys=[];
  for(const url of plan.selected[i]){
   const key=sha(url);
   block[key]={revision:plan.revisions.get(url),at:now,state};
   keys.push(key);if(state==="accepted")count++;else if(state==="pending")pending++;else retry++;
  }
  entries[name]=block;delta[name]=keys;
 });
 return count+pending+retry?{entries,delta,count,pending,retry}:null;
}
async function run(options={}){
 const reg=buildRegistry(),force=options.force===true;
 const n=Number(options.hours),hours=Number.isFinite(n)?Math.max(1,Math.min(720,n)):96;
 const checkpoint=await ledger.readCheckpoints(options.event),now=Date.now();
 const deleted=(Array.isArray(options.deletedUrls)?options.deletedUrls:[]).map(ownedUrl).filter(Boolean).slice(0,200);
 const context=String(process.env.CONTEXT||"").toLowerCase();
 const allowedEnvironment=!context||context==="production";
 const enabled=configured().map(x=>x&&allowedEnvironment);
 // Withdrawal history is opt-in and only notifies IndexNow after live 404/410.
 const lifecycle=await history.plan(reg,ledger,options.event,checkpoint,url=>{
  const r=checkpoint.entries?.indexnow?.[sha(url)];return r?.revision===revision(url,null,true)&&r.state==="accepted";
 },{now}).catch(()=>({state:"history-unavailable",urls:[],history:null}));
 // Save the observed history before sending; if storage fails, suppress automatic notifications.
 const historyWrite=lifecycle.history?await ledger.storePublicRouteHistory(lifecycle.history,options.event):null;
 const autoDeleted=historyWrite?.state==="stored"?lifecycle.urls:[];
 const batchLimit=force?1000:300,plan=makePlan(reg,deleted,checkpoint,force,enabled,batchLimit,now,autoDeleted);
 const urls=[...new Set(plan.selected.flat())];
 const send=(i,fn)=>!allowedEnvironment?Promise.resolve({adapter:SUBMISSION_ADAPTERS[i],status:"disabled",reason:"non-production-deploy"}):
  !enabled[i]?Promise.resolve({adapter:SUBMISSION_ADAPTERS[i],status:"disabled",reason:"not-configured"}):
  !plan.reliable&&!force?Promise.resolve({adapter:SUBMISSION_ADAPTERS[i],status:"failed",reason:"durable-checkpoint-unavailable"}):
  guard(SUBMISSION_ADAPTERS[i],fn);
 const jobs=await Promise.all([
  send(0,()=>indexnow.submit(plan.selected[0])),
  send(1,()=>configurable.submit("china-search","CHINA_SEARCH",plan.selected[1])),
  send(2,()=>configurable.submit("regional-search","REGIONAL_SEARCH",plan.selected[2])),
  send(3,()=>baidu.submit(plan.selected[3]))
 ]);
 const accepted=acknowledged(checkpoint,plan,jobs,now);
 const checkpointSaved=accepted?await ledger.storeCheckpoints(accepted.entries,options.event,accepted.delta):null;
 const duplicatesSkipped=plan.reliable?plan.selected.reduce((total,v,i)=>total+(enabled[i]?Math.max(0,reg.targets.length-(plan.pendingCounts[i]||0)):0),0):0;
 const audit=summary(jobs),stored=checkpointSaved&&checkpointSaved.state==="stored";
 const freshCandidates=plan.pendingCounts.reduce((sum,v)=>sum+(v||0),0);
 const usedUnacknowledged=plan.selected.reduce((sum,v)=>sum+v.length,0);
 const remainingAfterCheckpoint=plan.reliable?Math.max(0,freshCandidates-(stored?accepted.count:0)):null;
 const errors=audit.failed+audit.partial+(checkpointSaved&&!stored?1:0);
 const status=errors?(audit.submitted||audit.partial?"partial-failure":"submission-failed"):
              audit.submitted?"submitted":audit.pending?"pending-verification":urls.length?"sitemap-only":"no-changes";
 const results=[
  jobs[0],
  {adapter:"google",status:"sitemap-managed",sitemap:SITEMAP,note:"Crawl discovery only; Google generic Indexing API is not used"},
  {adapter:"naver",status:"sitemap-managed",sitemap:SITEMAP,note:"IndexNow receipt in indexnow.providers when configured; otherwise sitemap and Search Advisor"},
  {adapter:"daum",status:"sitemap-managed",sitemap:SITEMAP,note:"Daum Search Registration is an external owner action, not a generic submission API"},
  {adapter:"yahoo",status:"crawl-managed",sitemap:SITEMAP,note:"Yahoo search commonly uses Bing discovery, not an independent push API"},
  jobs[1],jobs[2],jobs[3],
  {adapter:"google-play",status:"store-console-managed",note:"Store search discovery is measured in Play Console; website URL submissions cannot change store ranking"},
  {adapter:"bilibili",status:"not-a-web-search-engine",note:"Bilibili platform discovery requires an authorized content presence; no automated uploads or ranking simulation"}
 ];
 return{ok:errors===0,status,version:"igdc-global-search-exposure-v4.5.0-front-verified",
  generatedAt:new Date().toISOString(),
  registry:{version:reg.version,hash:reg.hash,counts:reg.counts,total:reg.targets.length,commerce:reg.commerceCount,countryMarketPages:reg.marketCommerceCount,media:reg.mediaCount,countries:Object.keys(reg.countryCounts||{}).length,countryCounts:reg.countryCounts,publicProjectionState:reg.publicProjectionState},
  changeWindowHours:force?null:hours,changedUrls:urls.length,submissionSummary:audit,
  discovery:{unacknowledgedCandidates:freshCandidates,batchLimit,
   usedUnacknowledged,
   remainingAfterBatch:Math.max(0,freshCandidates-usedUnacknowledged),remainingAfterCheckpoint,
   byAdapter:SUBMISSION_ADAPTERS.map((adapter,i)=>({adapter,configured:enabled[i],pending:plan.pendingCounts[i],selected:plan.selected[i].length})),
   note:"This is a real changed-URL notification queue. It does not conduct user searches or determine ranking."},
  deduplication:{checkpointState:checkpoint.state,duplicatesSkipped,acknowledgedRevisions:accepted?accepted.count:0,
    checkpointWrite:checkpointSaved?checkpointSaved.state:"no-write",pendingRevisions:accepted?accepted.pending:0,retryDeferred:accepted?accepted.retry:0,storesUrls:false},
  deletionLifecycle:{state:lifecycle.state,candidateCount:lifecycle.candidateCount??null,checked:lifecycle.checked??null,confirmedGone:lifecycle.confirmedGone??null,historyWrite:historyWrite?.state||"no-write",automaticQueued:autoDeleted.length,automaticSelected:plan.selected[0].filter(u=>autoDeleted.includes(u)).length},
  sitemap:SITEMAP,results};
}
exports.handler=async event=>{
 const headers={"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-robots-tag":"noindex, nofollow"};
 try{
  const q=event&&event.queryStringParameters||{},b=bodyOf(event),isAuthorized=admin(event);
  const forceRequested=q.force==="1"||b.force===true;
  const deletions=Array.isArray(b.deletedUrls)&&b.deletedUrls.length>0;
  const hoursRequested=q.hours!==undefined||b.hours!==undefined;
  if((forceRequested||deletions||hoursRequested)&&!isAuthorized)return{statusCode:403,headers,body:JSON.stringify({ok:false,error:"Administrator authorization required"})};
  const force=forceRequested&&String(process.env.SEARCH_EXPOSURE_ALLOW_FORCE||"").toLowerCase()==="true";
  if(forceRequested&&!force)return{statusCode:403,headers,body:JSON.stringify({ok:false,error:"Force submission is not enabled"})};
  const report=await run({force,hours:isAuthorized?Number(q.hours||b.hours||96):96,deletedUrls:deletions&&isAuthorized?b.deletedUrls:[],event});
  // Persist sanitized execution evidence, never blocking a search submission.
  const recorded=await ledger.store(report,event);
  report.executionAudit={storage:recorded.state,stored:recorded.state==="stored"};
  try{console.info("[IGDC_SEARCH_EXPOSURE_RUN]",JSON.stringify({
   generatedAt:report.generatedAt,status:report.status,changedUrls:report.changedUrls,
   submitted:report.submissionSummary.submitted,partial:report.submissionSummary.partial,
   failed:report.submissionSummary.failed,skipped:report.submissionSummary.skipped,
   registryHash:report.registry.hash,auditStorage:recorded.state
  }));}catch(_e){}
  return{statusCode:report.ok?200:502,headers,body:JSON.stringify(report)};
 }catch(e){return{statusCode:500,headers,body:JSON.stringify({ok:false,error:safeError(e)})};}
};
exports.run=run;
exports.currentCoverage=currentCoverage;
exports._test={makePlan,receiptMatches,acknowledged,revision,ownedUrl,currentCoverage};
