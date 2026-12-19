'use strict';
// Public company directory. Configured, source-attributed business contacts only.
// Directory references are not approved feeds, contracts or proof of domestic stock.
const W=require('../../../distribution-center/wholesale70-core');
const F=require('./distribution-center-feed');
const O=require('../../../distribution-center/supplier172-core');
const Leads=require('./distribution-center-supplier-leads582');
const Search=require('./distribution-center-supplier-search583');
const norm=x=>typeof x==='string'?x.normalize('NFKC').trim().toLowerCase():'';
const clean=(x,n=150)=>typeof x==='string'&&x.length<=n&&!/[\x00-\x1f\x7f<>]/.test(x)?x.trim():'';
const modes=['prepay','postpay','split','supplier_direct'];
const types=['wholesale','open_wholesale','manufacturer','importer','distributor','supplier'];
function publicURL(x){const v=W.url(x);if(!v)return null;const u=new URL(v);return u.search||u.hash?null:u.href;}
const host=x=>{try{return new URL(x).hostname.toLowerCase().replace(/^www\./,'');}catch{return '';}};
const sameSite=(a,b)=>{const x=host(a),y=host(b);return !!x&&!!y&&(x===y||x.endsWith('.'+y)||y.endsWith('.'+x));};
// These records prioritize manual due diligence only, never approve purchases or sales.
function safetyReview(row,website,now){
 const ev=row?.due_diligence,at=Date.parse(ev?.reviewed_at),reasons=[];
 const checks=[['business_identity','identity_source','business_identity_reviewed'],['supply_rights','trade_source','supply_rights_reviewed'],['settlement','settlement_source','settlement_reviewed'],['fulfillment','fulfillment_source','fulfillment_reviewed'],['returns','returns_source','returns_reviewed']];
 for(const [key,source,flag] of checks){if(!publicURL(ev?.[source])||ev?.[flag]!==true)reasons.push(key+'_pending');}
 if(publicURL(ev?.identity_source)&&sameSite(ev.identity_source,website))reasons.push('independent_identity_source_pending');
 if(!Number.isFinite(at)||at>now||now-at>30*86400000)reasons.push('review_stale_or_missing');
 if(ev?.reviewed_by_operator!==true)reasons.push('operator_review_pending');
 if(ev?.adverse_findings===true)reasons.push('adverse_findings');else if(ev?.adverse_findings!==false)reasons.push('adverse_findings_check_pending');
 return {state:ev?.adverse_findings===true?'risk_hold':reasons.length?'safety_evidence_pending':'safety_review_recorded',reasons,independently_verified:false,contract_verified:false,purchase_allowed:false,publish_allowed:false};
}
const withinSite=(website,target)=>{const x=host(website),y=host(target);return !!x&&!!y&&(x===y||y.endsWith('.'+x));};
function evidence(row,website,now){
 const ev=row?.due_diligence,identity=publicURL(ev?.identity_source),trade=publicURL(ev?.trade_source),at=Date.parse(ev?.reviewed_at);
 const reasons=[];if(!identity)reasons.push('business_identity_source_missing');if(!trade)reasons.push('supply_terms_source_missing');if(!Number.isFinite(at)||at>now||now-at>90*86400000)reasons.push('review_date_missing_or_stale');
 if(ev?.business_identity_reviewed!==true)reasons.push('business_identity_review_pending');if(ev?.supply_rights_reviewed!==true)reasons.push('supply_rights_review_pending');if(ev?.reviewed_by_operator!==true)reasons.push('operator_review_pending');
 return {state:reasons.length?'evidence_pending':'operator_review_recorded',reasons,identity_source:identity,trade_source:trade,reviewed_at:Number.isFinite(at)&&at<=now?new Date(at).toISOString():null,independently_verified:false,safety:safetyReview(row,website,now)};
}
function rankEvidence(raw,website,now){
 const source=publicURL(raw?.source_url),publisher=clean(raw?.publisher),metric=clean(raw?.metric),market=clean(raw?.market),period=clean(raw?.period),published=Date.parse(raw?.published_at);
 if(!source||sameSite(source,website)||raw?.independent_source!==true||!publisher||!metric||!market||!period||!Number.isSafeInteger(raw.rank)||raw.rank<1||!Number.isSafeInteger(raw.population)||raw.population<raw.rank||raw.population<2||!Number.isFinite(published)||published>now||now-published>366*86400000)return null;
 const cohort=JSON.stringify([norm(publisher),norm(metric),norm(market),norm(period),source,new Date(published).toISOString(),raw.population]);
 return {rank:raw.rank,population:raw.population,publisher,metric,market,period,source_url:source,published_at:new Date(published).toISOString(),cohort,state:'operator_supplied_rank_evidence',independently_verified:false};
}
function contact(row,now){const name=clean(row?.name),website=publicURL(row?.website),source=publicURL(row?.contact_source);if(!name||!website||!source||!types.includes(row.type)||row.country!=='KR'||row.public_business_contact!==true)return null;
 if(!withinSite(website,source))return null;
 const at=Date.parse(row.observed_at);if(!Number.isFinite(at)||at>now)return null;
 const phone=clean(row.phone,40),email=clean(row.email,160),address=clean(row.address,300);return {name,type:row.type,country:'KR',website,contact_source:source,phone:/^\+?[\d() .-]{7,30}$/.test(phone)&&phone.replace(/\D/g,'').length>=7?phone:null,email:/^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i.test(email)?email:null,address:address||null,map_url:address?'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(address):null,observed_at:new Date(at).toISOString(),contact_state:now-at<=90*86400000?'reported_public_contact':'contact_recheck_required',categories:clean(row.categories,300),payment_modes:Array.isArray(row.payment_modes)?[...new Set(row.payment_modes.filter(x=>modes.includes(x)))]:[],due_diligence:evidence(row,website,now),industry_rank:rankEvidence(row.industry_rank,website,now),contract_verified:false,eligible_for_sale:false};}
function directory(query='',{env=process.env,now=Date.now(),type='all',review='all',offset=0,limit=100}={}){const base={schema:'igdc.supplier-directory/1',revision:407,country:'KR',checked_at:new Date(now).toISOString(),read_only:true,publish_allowed:false,order_allowed:false,payment_allowed:false,rows:[],state:'reference_only',configured_contacts:0,invalid_contacts:0};if(typeof query!=='string'||query.length>100||/[\x00-\x1f\x7f]/.test(query))return {...base,state:'invalid_query'};if(!['all',...types].includes(type)||!['all','reviewed','ranked'].includes(review)||!Number.isSafeInteger(offset)||offset<0||offset>1000||!Number.isSafeInteger(limit)||limit<1||limit>100)return {...base,state:'invalid_filter'};const by=new Map();const ref=(name,website,type,categories,extra={})=>{const u=publicURL(website);if(!u||!clean(name))return;by.set(norm(name),{name,website:u,type,categories,country:'KR',phone:null,email:null,address:null,contact_source:null,contact_state:'not_observed',payment_modes:[],due_diligence:{state:'evidence_pending',reasons:['not_reviewed'],independently_verified:false},industry_rank:null,contract_verified:false,eligible_for_sale:false,...extra});};
 for(const r of W.registry)ref(r.name,r.url,'wholesale',r.category,{reference:'existing_igdc_registry',api_state:r.api,documentation:W.url(r.docs)||null});
 ref('도매장터','https://www.domaejangteo.com/','open_wholesale','도매 특가·재고처분',{reference:'existing_igdc_source_directory'});
 for(const [name,website,categories] of [['삼성전자','https://www.samsung.com/','전자·가전'],['LG전자','https://www.lg.com/','전자·가전'],['아모레퍼시픽','https://www.apgroup.com/','뷰티·화장품'],['LG생활건강','https://www.lghnh.com/','뷰티·생활'],['CJ제일제당','https://www.cj.co.kr/','식품']])ref(name,website,'manufacturer',categories,{reference:'existing_igdc_manufacturer_directory'});
 // Public research leads stay nested/separate: never replace operator evidence or mark a feed approved.
 for(const lead of Leads.catalog({now})){const k=norm(lead.name),old=by.get(k);if(old){if(old.website&&Leads.own(lead.website,old.website))old.research_lead=lead;continue;}ref(lead.name,lead.website,lead.type,lead.categories,{reference:'official_public_research_lead',research_lead:lead});}
 try{for(const e of F.config(env.DCENTER_APPROVED_FEEDS)){if(!e.countries.includes('KR')||!['supplier','manufacturer'].includes(e.type))continue;const old=by.get(norm(e.name));if(old){old.feed_configured=!O.bySource(e);continue;}by.set(norm(e.name),{name:clean(e.name),website:null,type:e.type,country:'KR',phone:null,email:null,address:null,contact_source:null,contact_state:'not_observed',payment_modes:[],due_diligence:{state:'evidence_pending',reasons:['not_reviewed'],independently_verified:false},industry_rank:null,feed_configured:!O.bySource(e),contract_verified:false,eligible_for_sale:false,reference:'configured_feed_name_only'});}}catch{base.feed_configuration_error=true;}
 try{const raw=JSON.parse(env.DCENTER_PUBLIC_SUPPLIER_DIRECTORY||'[]');if(!safetyConfigValid(env))throw Error('invalid');const seen=new Set(),bad=new Set(),contacts=new Map();for(const x of raw){const c=contact(x,now);if(!c){base.invalid_contacts++;continue;}const k=norm(c.name);if(seen.has(k)){bad.add(k);continue;}seen.add(k);contacts.set(k,c);}for(const [k,c] of contacts){if(bad.has(k)||by.get(k)?.website&&!sameSite(by.get(k).website,c.website)){base.invalid_contacts++;continue;}by.set(k,{...by.get(k),...c,reference:'operator_configured_public_source'});base.configured_contacts++;}}catch{base.state='configuration_error';}
 // Ranking is only comparable inside the exact same published cohort. Conflicting ranks are withheld.
 const cohorts=new Map();for(const r of by.values()){const rank=r.industry_rank;if(!rank)continue;const arr=cohorts.get(rank.cohort)||[];arr.push(r);cohorts.set(rank.cohort,arr);}
 for(const arr of cohorts.values()){const counts=new Map();for(const r of arr)counts.set(r.industry_rank.rank,(counts.get(r.industry_rank.rank)||0)+1);for(const r of arr)if(counts.get(r.industry_rank.rank)>1){r.industry_rank=null;r.rank_conflict=true;}}
 const result=[...by.values()].filter(r=>(type==='all'||r.type===type)&&Search.directoryMatches(r,query)&&(review==='all'||review==='ranked'&&!!r.industry_rank||review==='reviewed'&&r.contact_state==='reported_public_contact'&&r.due_diligence?.state==='operator_review_recorded'));
 for(const r of result)if(r.research_lead)r.public_research_hold=base.state==='configuration_error'||configuredRisk(r.name,r.website,env)||r.due_diligence?.safety?.state==='risk_hold';
 const priority=r=>r.due_diligence?.state==='operator_review_recorded'&&r.contact_state==='reported_public_contact'?0:1;
 result.sort((a,b)=>priority(a)-priority(b)||Number(!a.industry_rank)-Number(!b.industry_rank)||(a.industry_rank?.cohort||'').localeCompare(b.industry_rank?.cohort||'')||((a.industry_rank?.rank||0)-(b.industry_rank?.rank||0))||a.name.localeCompare(b.name,'ko'));
 base.rows=result.slice(offset,offset+limit);base.total=result.length;base.offset=offset;base.limit=limit;base.next=offset+limit<result.length?offset+limit:null;base.truncated=offset>0||base.next!==null;base.filters={type,review};base.directory_total=by.size;base.public_research_lead_count=result.filter(x=>!!x.research_lead).length;base.automation_reference_count=Leads.comparison().length;base.rank_evidence_count=result.filter(x=>x.industry_rank).length;base.review_record_count=result.filter(x=>priority(x)===0).length;base.rank_policy='same_publisher_metric_market_period_only';base.independent_verification=false;if(base.state!=='configuration_error'&&base.configured_contacts)base.state='public_source_review';return base;}
// An explicit adverse record must survive duplicate or incomplete contact records.
// Scope to a configured Korean company and its own website; this is a hold, not a finding of fraud.
 // Invalid adverse-record identity is a configuration error, not a clean supplier.
 function safetyConfigValid(env){
  try{const raw=JSON.parse(env.DCENTER_PUBLIC_SUPPLIER_DIRECTORY||'[]');if(!Array.isArray(raw)||raw.length>500)return false;
   return raw.every(r=>{if(r?.due_diligence?.adverse_findings!==true)return true;if(typeof r.country==='string'&&/^[A-Z]{2}$/.test(r.country)&&r.country!=='KR')return true;return r.country==='KR'&&!!clean(r.name)&&!!publicURL(r.website);});
  }catch{return false;}
 }
 function configuredRisk(name,endpoint,env){try{const raw=JSON.parse(env.DCENTER_PUBLIC_SUPPLIER_DIRECTORY||'[]');if(!Array.isArray(raw)||raw.length>500||!norm(name)||!publicURL(endpoint))return false;return raw.some(r=>r?.country==='KR'&&norm(r.name)===norm(name)&&publicURL(r.website)&&withinSite(r.website,endpoint)&&r.due_diligence?.adverse_findings===true);}catch{return false;}}
function referenceFor(name,endpoint,{env=process.env,now=Date.now()}={}){const d=directory(name,{env,now});const r=d.rows.find(x=>norm(x.name)===norm(name)&&x.website&&withinSite(x.website,endpoint));const pending={state:'safety_evidence_pending',reasons:['supplier_reference_or_contact_pending'],independently_verified:false,contract_verified:false,purchase_allowed:false,publish_allowed:false};if(configuredRisk(name,endpoint,env))return {state:'evidence_pending',industry_rank:null,independently_verified:false,safety:{...pending,state:'risk_hold',reasons:['adverse_findings']}};if(!r||d.state==='configuration_error')return {state:'evidence_pending',industry_rank:null,safety:pending};const recorded=r.contact_state==='reported_public_contact';const safety=r.due_diligence?.safety;return {state:recorded?r.due_diligence?.state||'evidence_pending':'evidence_pending',industry_rank:r.industry_rank||null,reference_website:r.website,contact_state:r.contact_state,independently_verified:false,safety:safety?.state==='risk_hold'||recorded&&safety?safety:pending};}
module.exports={directory,contact,rankEvidence,referenceFor,configuredRisk,safetyConfigValid};
