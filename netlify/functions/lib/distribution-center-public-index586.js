'use strict';
// Bounded search of one official public reference domain using the existing Brave
// subscription. No direct supplier-page scraping, trade offers, prices or writes.
const crypto=require('node:crypto');
const D=require('./distribution-center-discovery');
const Strategy=require('./distribution-center-price-strategy353');
const Identity=require('./distribution-center-identity587');
const Variant=require('./distribution-center-variant595');
const Directory=require('./distribution-center-supplier406');
const Profile=require('../../../distribution-center/source-profile-core');
const norm=x=>typeof x==='string'?x.normalize('NFKC').trim().toLowerCase():'';
const key=x=>norm(x).replace(/[\s_.-]+/g,'');
const allowedStates=new Set(['ok','empty','navigation_only','not_configured','provider_auth','provider_usage_limit','provider_limit','provider_request','provider_unavailable','provider_http_error','provider_timeout','provider_format','provider_network']);
const base=()=>({schema:'igdc.public-index-reference/1',revision:586,country:'KR',read_only:true,order_allowed:false,payment_allowed:false,purchase_allowed:false,publish_allowed:false,price_verified:false,trade_verified:false,rows:[],state:'disabled',live_search_performed:false});
// Warm-instance guard only; provider subscription quota is still authoritative.
function budgetLimit(env){const v=env.DCENTER_PUBLIC_INDEX_REQUESTS_PER_MINUTE;return v===undefined?4:typeof v==='string'&&/^(?:[1-9]|1[0-2])$/.test(v)?Number(v):0;}
function makeBudget(){const windows=new Map();return (credential,now,limit)=>{
 if(!Number.isFinite(now)||!Number.isSafeInteger(limit)||limit<1||limit>12||typeof credential!=='string'||!credential)return false;
 for(const [k,w] of windows)if(now>=w.start+60000)windows.delete(k);
 const k=crypto.createHash('sha256').update(credential).digest('hex'),w=windows.get(k);
 if(w){if(now<w.start||w.count>=limit)return false;w.count++;return true;}
 if(windows.size>=64)return false;windows.set(k,{start:now,count:1});return true;
 };}
const claimBudget=makeBudget();
function safeReference(x,lead,record,identity){
 if(!x||!['structured_candidate','url_candidate'].includes(x.confidence)||!D.url(x.source_url)||!D.sameHost(x.source_url,lead.website)||!x.title||typeof x.title!=='string')return null;
 const u=new URL(x.source_url);if(u.username||u.password||u.port||u.search||u.hash||u.pathname==='/')return null;
 if(Identity.conflict(record,x)||Variant.conflict(record,x))return null;
 const b=Profile.brandKey(record.brand),other=Profile.brandKey(x.brand);if(b&&other&&b!==other)return null;
 // Search SKU cannot prove manufacturer identity. An exact title/model token
 // only identifies a review lead, not a verified variant.
 const token=key(identity),model=key(x.model);
 const words=norm(x.title).split(/[^\p{L}\p{N}_.-]+/u).map(key);
 if(!token||!(model===token||words.includes(token)))return null;
 return {title:x.title.slice(0,150),source_url:u.href,supplier:lead.name,identity:'indexed_identity_hint',model_verified:false,price_verified:false,stock_verified:false,contract_verified:false,eligible_for_sale:false,purchase_allowed:false};
}
async function read(row,plan,{env=process.env,now=Date.now(),search=D.searchWithFallback,cache=D.cached,fetcher=fetch,budget=claimBudget}={}){
 const out=base();
 if(env.DCENTER_PUBLIC_INDEX_DISCOVERY_ENABLED!=='true')return out;
 if(!Directory.safetyConfigValid(env))return {...out,state:'supplier_safety_configuration_error'};
 const limit=budgetLimit(env);if(!limit)return {...out,state:'budget_configuration_error'};
 if(row?.country!=='KR'||row.pinned||row.record?.variant_conflict||row.record?.identity_review||plan?.country!=='KR'||plan.state!=='manual_review_candidates'||!Array.isArray(plan.rows))return {...out,state:'scope_or_identity_hold'};
 const r=row.record||{},p=Strategy.plan(r),identity=p.gtin||p.model;
 if(Identity.conflict(r,{})||Variant.conflict(r,{}))return {...out,state:'scope_or_identity_hold'};
 if(!identity||typeof identity!=='string'||identity.length>80)return {...out,state:'exact_identity_needed'};
 const creds=D.credentialList(env).filter(x=>x.provider==='brave');if(!creds.length)return {...out,state:'not_configured'};
 // Only first currently reviewable official domain, no paid fan-out or fallback to other providers.
 const lead=plan.rows.find(x=>x.state==='trade_terms_recheck'&&x.match==='brand_claim_reference')||plan.rows.find(x=>x.state==='trade_terms_recheck'&&x.match==='category_reference');
 if(!lead||!D.url(lead.website))return {...out,state:'no_reviewable_domain'};
 const term=[r.brand,identity].filter(x=>typeof x==='string').join(' ').normalize('NFKC').replace(/[^\p{L}\p{N} _.-]/gu,' ').replace(/\s+/g,' ').trim().slice(0,120);
 if(!term)return {...out,state:'exact_identity_needed'};
 try{
 const q=D.validate({action:'search',type:'supplier',name:lead.name,country:'KR',url:lead.website,term,page:0});
 const digest=crypto.createHash('sha256').update(JSON.stringify([q.url,q.name,q.term,creds[0].key])).digest('hex');
  let called=false;const stored=await cache('public-index586|'+digest,300000,async()=>{if(!budget(creds[0].key,now,limit))throw Object.assign(new Error('index budget limit'),{code:'INDEX_BUDGET_LIMIT'});called=true;return {result:await search(q,creds,fetcher,{cooldown:true,deadline:Date.now()+4500}),retrieved_at:new Date(now).toISOString()};});const result=stored?.result;
  const seen=new Set(),rows=[];for(const x of (Array.isArray(result?.rows)?result.rows:[]).slice(0,20)){const c=safeReference(x,lead,r,identity);if(c&&!seen.has(c.source_url)){seen.add(c.source_url);rows.push(c);}}
  const attempted=(result?.attempts||[]).some(x=>x.deferred!==true);
  return {...out,state:rows.length?'indexed_review_only':allowedStates.has(result?.status)?result.status:'provider_unavailable',supplier:lead.name,source:lead.website,rows:rows.slice(0,8),live_search_performed:called&&attempted,cached:!called,retrieved_at:stored?.retrieved_at,checked_at:new Date(now).toISOString(),scope:'one_official_domain_max_one_existing_search_provider',more:result?.more===true};
 }catch(e){return {...out,state:e?.code==='INDEX_BUDGET_LIMIT'?'local_request_budget':'provider_unavailable'};}
}
module.exports={read,safeReference,makeBudget,budgetLimit};
