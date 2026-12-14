"use strict";
/* Optional, production-only deletion notification planning. Only previously public
 * canonical detail URLs; two observations and live 404/410 required. Never delete data. */
const ORIGIN="https://igdcglobal.com", MAX_ROUTES=50000, WAIT_MS=8*3600000, MAX_CHECKS=8;
function publicDetailUrl(value){
 try{const u=new URL(value);if(u.origin!==ORIGIN||u.username||u.password||u.search||u.hash)return null;
  if(!/^\/(?:product\/[^/]+(?:\/[A-Z]{2})?|media-content\/[^/]+)$/.test(u.pathname))return null;
  if(u.pathname.length>800||/%2f|%5c|%00|\\|\.\./i.test(u.pathname))return null;return u.href;
 }catch(_){return null;}
}
function validRegistry(reg){
 const p=reg?.publicProjectionDiagnostics;
 return reg?.publicProjectionState==="canonical_ip_detail_projection"&&Number.isSafeInteger(p?.verifiedSnapshotCount)&&p.verifiedSnapshotCount>0&&p.conflictedProductCount===0&&Array.isArray(reg.targets);
}
function routeSet(reg){
 return new Set((reg?.targets||[]).filter(x=>["commerce","commerce-market","media"].includes(x.kind)).map(x=>publicDetailUrl(x.url)).filter(Boolean));
}
function reconcile(reg,prior,now=Date.now()){
 const current=routeSet(reg);
 if(!validRegistry(reg))return{state:"blocked-unverified-projection",history:null,candidates:[]};
 if(current.size>MAX_ROUTES)return{state:"capacity-exceeded",history:null,candidates:[]};
 if(prior!==null&&(!prior||prior.schema!=="igdc-search-public-route-history-v1"||!Array.isArray(prior.rows)||prior.rows.length>MAX_ROUTES||!Number.isSafeInteger(prior.snapshotCount)))return{state:"invalid-history",history:null,candidates:[]};
 if(prior&&reg.publicProjectionDiagnostics.verifiedSnapshotCount<prior.snapshotCount)return{state:"blocked-snapshot-regression",history:null,candidates:[]};
 const map=new Map();
 for(const r of prior?.rows||[]){
  if(!Array.isArray(r)||r.length!==2||!publicDetailUrl(r[0])||!(r[1]===null||Number.isSafeInteger(r[1])&&r[1]>=0&&r[1]<=now)||map.has(r[0]))return{state:"invalid-history",history:null,candidates:[]};
  map.set(r[0],r[1]);
 }
 // A major collapse may indicate a broken release, not intentional withdrawal.
 const previousPublic=[...map.values()].filter(x=>x===null).length;
 if(previousPublic>0&&current.size<previousPublic*.5)return{state:"blocked-large-public-count-drop",history:null,candidates:[]};
 for(const url of current)map.set(url,null);
 for(const [url,t] of map)if(!current.has(url)&&t===null)map.set(url,now);
 if(map.size>MAX_ROUTES)return{state:"capacity-exceeded",history:null,candidates:[]};
 const rows=[...map].sort((a,b)=>a[0].localeCompare(b[0]));
 const candidates=rows.filter(x=>x[1]!==null&&now-x[1]>=WAIT_MS).sort((a,b)=>a[1]-b[1]||a[0].localeCompare(b[0])).map(x=>x[0]);
 return{state:prior?"tracked":"baseline-created",history:{schema:"igdc-search-public-route-history-v1",snapshotCount:reg.publicProjectionDiagnostics.verifiedSnapshotCount,rows},candidates};
}
async function verifyGone(url,fetcher=globalThis.fetch){
 if(!publicDetailUrl(url))return false;
 const c=new AbortController(),t=setTimeout(()=>c.abort(),3500);
 try{const r=await fetcher(url,{method:"GET",redirect:"manual",signal:c.signal,cache:"no-store",headers:{"user-agent":"IGDC-ReadOnly-Withdrawal-Check/4.5",accept:"text/html"}});
  await r.body?.cancel?.().catch(()=>{});
  return r.status===404||r.status===410;
 }catch(_){return false;}finally{clearTimeout(t);}
}
function isEnabled(env=process.env){return env.CONTEXT==="production"&&String(env.SEARCH_EXPOSURE_AUTO_DELETE||"").toLowerCase()==="true";}
async function plan(reg,ledger,event,checkpoint,revisionMatches,options={}){
 const env=options.env||process.env,now=options.now??Date.now();
 if(!isEnabled(env))return{state:"not-enabled",urls:[],history:null};
 if(!["available","empty"].includes(checkpoint?.state)||!env.INDEXNOW_KEY)return{state:"blocked-checkpoint-or-indexnow",urls:[],history:null};
 if(!validRegistry(reg))return{state:"blocked-unverified-projection",urls:[],history:null};
 const saved=await ledger.readPublicRouteHistory(event);
 if(!["available","empty"].includes(saved.state))return{state:saved.state,urls:[],history:null};
 const r=reconcile(reg,saved.record??null,now);
 if(!r.history)return{state:r.state,urls:[],history:null};
 const done=new Set(r.candidates.filter(revisionMatches));
 r.history.rows=r.history.rows.filter(([url])=>!done.has(url));
 const candidates=r.candidates.filter(x=>!done.has(x)).slice(0,MAX_CHECKS);
 const outcomes=await Promise.all(candidates.map(async u=>[u,await verifyGone(u,options.fetcher)]));
 return{state:r.state,history:r.history,urls:outcomes.filter(x=>x[1]).map(x=>x[0]),candidateCount:r.candidates.length-done.size,checked:candidates.length,confirmedGone:outcomes.filter(x=>x[1]).length,previouslyAcknowledged:done.size};
}
module.exports={publicDetailUrl,validRegistry,reconcile,verifyGone,isEnabled,plan,MAX_ROUTES,WAIT_MS,MAX_CHECKS};
