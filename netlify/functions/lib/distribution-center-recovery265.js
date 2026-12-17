'use strict';
// Existing archive recovery: no public price writes, no fabricated cost.
const V=require('../../../distribution-center/supply260-core');
const T=require('../../../distribution-center/target168-core');
const P=require('../../../distribution-center/price253-core');
const W=require('../distribution-center-wholesale-detail');
const Search=require('../distribution-center-target168');
const Strategy=require('./distribution-center-price-strategy353');
const norm=x=>String(x||'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
const amount=(v,min=0)=>Number.isSafeInteger(v)&&v>=min&&v<=1e9;
const providers=T.providers;
const directProviders=['domeggook','domeme'];
function searchable(row){return !!(row?.country==='KR'&&!row.pinned&&row.record&&norm(row.record.title)&&row.plan?.cost==null&&!row.plan?.cost_evidence);}
function comparisonEligible(row){return !!(row?.country==='KR'&&!row.pinned&&row.registration?.state!=='linked'&&row.record?.capture_type==='structured_product'&&norm(row.record.title)&&norm(row.record.brand)&&norm(row.record.model)&&!row.record.variant_conflict&&!row.record.identity_review);}
function eligible(row){return searchable(row)&&row.record.capture_type==='structured_product'&&!row.record.variant_conflict&&!row.record.identity_review;}
function barcodeConflict(record,offer){const a=Strategy.plan(record||{}).gtin,b=Strategy.plan(offer||{}).gtin;return !!(a&&b&&a!==b);}
function exact(record,offer){if(barcodeConflict(record,offer))return false;return !!(record&&offer&&norm(record.brand)&&norm(record.model)&&norm(record.title)&&norm(record.brand)===norm(offer.brand)&&norm(record.model)===norm(offer.model)&&norm(record.title)===norm(offer.title)&&!record.variant_conflict&&!record.identity_review&&record.capture_type==='structured_product');}
function candidate(record,o,now=Date.now()){if(!o||T.providerOf(o.url)!==o.provider||!/^[A-Za-z0-9_-]{1,80}$/.test(String(o.id)))return null;const source=P.source({source_url:o.url});const terms=P.quoteTerms(o,now)&&(o.moq!==1||P.singleQuoteTerms(o,now));const linked={source_url:o.url,title:o.title,brand:o.brand,model:o.model,capture_type:'structured_product'};return {provider:o.provider,id:String(o.id),url:o.url,title:String(o.title||'').slice(0,300),brand:String(o.brand||'').slice(0,150),model:String(o.model||'').slice(0,150),identity:exact(record,o)?'exact_fields':'review_only',cost:terms&&amount(o.supply_price,1)?o.supply_price:null,shipping:terms&&amount(o.shipping)?o.shipping:null,stock:amount(o.stock)?o.stock:null,ready:terms&&!!source&&directProviders.includes(o.provider)&&source.provider===o.provider&&source.id===String(o.id)&&exact(record,o),verified:!!source&&exact(record,o)&&V.check(linked,{status:'observed',offer:o},now).ok};}
async function search(row,provider,{read=Search.read,now=Date.now(),env=process.env,compareOnly=false,aiStore,aiHint=require('./distribution-center-price-ai370').hint}={}){
 if(!(compareOnly===true?comparisonEligible(row):searchable(row))||!providers.includes(provider))return {state:'ineligible',candidates:[]};
 const started=Date.now(),r=row.record,strategy=Strategy.plan(r),term=strategy.wholesale||V.query(r),AI=require('./distribution-center-price-ai370');
 if(!T.queryOK(term))return {state:'identity_missing',candidates:[]};
 const G=require('../../../distribution-center/management-group103'),group=G.valid(r.management_group)?r.management_group:G.ids[0];
 const q={provider,action:'list',target:term,keyword:term,brand:String(r.brand||'').slice(0,80),group,page:1,...(provider==='domesin'?{window:0,catalog:'registered',anchor:now}:{})};
 let result;try{result=await read(q,{env,now});}catch{return {state:'provider_unavailable',provider,candidates:[],partial:true,attempts:1,queries:[term]};}if(!result||typeof result!=='object')return {state:'provider_unavailable',provider,candidates:[],partial:true};
 const good=new Set(['empty','ok','observed','partial']),queries=[term],items=[];let attempts=1,additional_state=null,raw_count=0,rows_count=0,rawKnown=true,rowsKnown=true,more=false,lastState=result.status||'unavailable',ai_state=AI.configuration(env).enabled?'not_needed':'disabled';
 function collect(v){if(Number.isSafeInteger(v.raw_count))raw_count+=v.raw_count;else rawKnown=false;if(Array.isArray(v.rows)){rows_count+=v.rows.length;items.push(...v.rows.map(x=>candidate(r,x.offer,now)).filter(c=>c&&c.provider===provider));}else rowsKnown=false;more=more||v.has_more===true||v.pagination_unverified===true;}
 collect(result);const originalMore=result.has_more===true;
 async function extra(body,query){attempts++;if(query)queries.push(query);try{const v=await read(body,{env,now});additional_state=v?.status||'provider_unavailable';lastState=additional_state;if(v&&typeof v==='object'){const oldMore=more;if(!query)more=false;collect(v);if(!good.has(additional_state))more=oldMore||more;}return good.has(additional_state);}catch{additional_state=lastState='provider_unavailable';return false;}}
 const direct=directProviders.includes(provider),ready=()=>items.some(c=>c.ready&&c.stock!==0);
 // An unrelated or incomplete first page is not a reason to abandon the model search.
 if(direct&&good.has(lastState)&&!ready()){
  const title=strategy.wholesaleFallback||V.query({...r,model:''});const next=T.queryOK(title)?[title,...T.queries(title,'')].find(x=>norm(x)!==norm(term)&&T.queryOK(x)):null;
  if(next)await extra({...q,target:title,keyword:next},next);
 }
 // Share the existing AI quota/cache with retail; one extra query only, no AI prices.
 if(direct&&good.has(lastState)&&!ready()&&AI.configuration(env).enabled&&Date.now()-started<3000){
  try{const hint=await aiHint(row,{env,store:aiStore,now});ai_state=hint?.state||'no_hint';const next=AI.safeQuery(hint?.query,{...r,model:strategy.model||strategy.model_hint||''});if(next&&T.queryOK(next)&&!queries.some(x=>norm(x)===norm(next))){await extra({...q,target:next,keyword:next},next);}else if(next)ai_state='duplicate_or_overlong_hint';}catch{ai_state='ai_fallback_failed';}
 }
 // One additional page only on the original query, retaining all earlier evidence.
 if(direct&&originalMore&&attempts<4&&good.has(lastState)&&Date.now()-started<4000){const alternateMore=attempts>1&&more;await extra({...q,page:2});more=alternateMore||more;}
 const seen=new Map(),bad=new Set();for(const x of items){const k=x.provider+':'+x.id,old=seen.get(k);if(old&&JSON.stringify([old.cost,old.shipping,old.stock,old.model,old.title,old.brand,old.identity,old.ready,old.verified,old.url])!==JSON.stringify([x.cost,x.shipping,x.stock,x.model,x.title,x.brand,x.identity,x.ready,x.verified,x.url]))bad.add(k);if(!old)seen.set(k,x);}for(const k of bad)seen.delete(k);
 const landed=x=>amount(x.cost,1)&&amount(x.shipping)?x.cost+x.shipping:Infinity;const ranked=[...seen.values()].sort((a,b)=>Number(b.ready)-Number(a.ready)||landed(a)-landed(b)||a.id.localeCompare(b.id));
 return {state:lastState,provider,candidates:ranked.slice(0,20),partial:true,has_more:more||ranked.length>20,attempts,queries,raw_count:rawKnown?raw_count:null,rows_count:rowsKnown?rows_count:null,additional_state,ai_state,conflicts:bad.size};
}
async function resolve(row,choice,{detail=W.read,now=Date.now(),env=process.env,compareOnly=false}={}){if(!(compareOnly===true?comparisonEligible(row)&&!!choice:eligible(row)))return {ok:false,reason:'existing_cost_or_identity_protected'};const original=P.source(row.record),direct=choice==null;const s=direct?original:choice;if(!s||!directProviders.includes(s.provider)||typeof s.id!=='string'||!/^\d{1,15}$/.test(s.id))return {ok:false,reason:'supplier_id_unconfirmed'};const result=await detail({action:'detail',provider:s.provider,id:s.id},{key:String(env.DCENTER_DOMEGGOOK_API_KEY||'').trim(),now});const o=result?.offer;if(result?.status!=='observed')return {ok:false,reason:result?.status||'provider_unavailable'};if(!o||o.provider!==s.provider||String(o.id)!==s.id)return {ok:false,reason:'supplier_identity_mismatch'};if(barcodeConflict(row.record,o)||!direct&&!exact(row.record,o))return {ok:false,reason:'same_model_brand_title_unconfirmed'};const record=direct?row.record:{source_url:o?.url,title:row.record.title,brand:row.record.brand,model:row.record.model,capture_type:'structured_product'};const q=V.check(record,result,now);if(!q.ok)return q;return {...q,provider:s.provider,id:s.id,linked:!direct};}
function patch(row,q){if(!eligible(row)||!q?.ok||!amount(q.cost,1)||!amount(q.shipping)||!amount(q.stock,1))return null;const plan={...row.plan,cost:q.cost,fulfillment:row.plan?.fulfillment??q.shipping,cost_evidence:''};const link={provider:q.provider,id:q.id,url:q.source,observed_at:q.at,cost:q.cost,shipping:q.shipping,stock:q.stock};return {plan,record:{...row.record,supplier265:link}};}
function supplierRecord(record){const link=record?.supplier265;if(!link)return record;const copy={...record,source_url:link.url,catalog155:undefined};const s=P.source(copy);return s&&s.provider===link.provider&&s.id===link.id?copy:null;}
module.exports={searchable,eligible,comparisonEligible,barcodeConflict,exact,candidate,search,resolve,patch,supplierRecord,providers};
