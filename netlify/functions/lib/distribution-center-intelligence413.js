'use strict';
// Read-only bridge to the existing HQ country supplier research ledger. No new paid API,
// no automatic import, no approval, no disclosure of raw research payload or credentials.
const D=require('./distribution-center-discovery');
const F=require('./distribution-center-feed');
const S=require('./distribution-center-supply146');
const Directory=require('./distribution-center-supplier406');
const Store=require('./global-slot-console-supabase');
const Risk=require('./commerce-hard-risk.v1');
const clean=(v,n=150)=>typeof v==='string'&&v.length<=n&&!/[\x00-\x1f\x7f<>]/.test(v)?v.trim():'';
const norm=v=>clean(v,300).normalize('NFKC').toLowerCase();
const excluded=new Set(['hold','held','blocked','suppressed','rejected','reject','disabled','excluded','removed','purged','purge','dismiss','remove_from_list','block','unblock']);
const kinds=new Set(['supplier','manufacturer','wholesale','wholesaler','distributor','importer','producer','factory','cooperative','responsible_seller','open_wholesale','unclassified']);
const SOURCE='commerce-country-supplier-discovery';
const PAGE=50;
const paths=[['source_payload->aiAutomation->>country','source_payload->aiAutomation->>region'],['source_payload->>targetCountry','source_payload->>targetRegion']];
function base(country,now){return {schema:'igdc.supplier-ledger-review/1',revision:413,country,checked_at:new Date(now).toISOString(),read_only:true,publish_allowed:false,order_allowed:false,payment_allowed:false,rows:[],state:'not_observed',partial:true,source:'existing_hq_country_supplier_ledger',industry_rank_verified:false};}
function safeSite(raw){let original;try{original=new URL(raw);}catch{return null;}if(original.search||original.hash)return null;const v=D.url(raw);if(!v)return null;return new URL(v).href;}
function project(raw,country,now,env=process.env){const p=raw?.source_payload||{},a=p.aiAutomation||{},s=p.supplierProfile||{},e=p.brokerageVerification||{},t=p.supplierTrust||{};
 if(raw?.source_ref!==SOURCE||p.entityKind==='supplier_control_tombstone'||(a.country||p.targetCountry)!==country||(a.region||p.targetRegion||'NATIONWIDE')!=='NATIONWIDE')return null;
 // Both historical schema paths must agree whenever both are present.
 if([a.country,p.targetCountry].some(v=>v!=null&&v!==''&&v!==country)||[a.region,p.targetRegion].some(v=>v!=null&&v!==''&&v!=='NATIONWIDE'))return null;
 if([raw.status,a.operatorDecision,s.operatorReviewState,t.operatorReviewState].some(v=>excluded.has(norm(v))))return null;
 if([p.confirmedRiskSignals,a.confirmedRiskSignals,t.confirmedRiskSignals].some(v=>Array.isArray(v)&&v.length)||Risk.collect(raw).length)return null;
 if(typeof raw.status!=='string'||!raw.status.trim())return null;
 const name=clean(s.name||raw.title),website=safeSite(s.officialUrl||raw.official_url);if(!name||!website||!safeSite(raw.official_url)||!D.sameHost(website,raw.official_url)||!D.sameHost(raw.official_url,website))return null;
 const type=norm(s.type||e.supplierType);if(!kinds.has(type))return null;
 // Reuse the same configured supplier safety gate as the procurement feed, without approving a trade.
 if(!Directory.safetyConfigValid(env)||Directory.configuredRisk(name,website,env))return null;
 // Only already inspected businesses; no arbitrary index leads or inferred contact details.
 if(e.official!==true||e.responsibleEntity!==true||e.legalIdentity!==true||e.supplierResearchEligible!==true)return null;
 const at=Date.parse(raw.updated_at);if(!Number.isFinite(at)||at>now||now-at>90*86400000)return null;
 const verified=e.supplierReviewEligible===true&&e.trustEvidenceReady===true;
 return {name,website,type,country,observed_at:new Date(at).toISOString(),research_state:verified?'hq_review_evidence_recorded':'hq_research_evidence_recorded',evidence:{official:e.official===true,legal_identity:e.legalIdentity===true,responsible_entity:e.responsibleEntity===true,shipping:e.shipping===true,returns:e.returns===true,contact_channel:e.contactChannel===true,review_eligible:e.supplierReviewEligible===true},industry_rank:null,contract_verified:false,eligible_for_sale:false,price_verified:false};
}
const kindLabels={supplier:'공급사 공급업체 위탁',manufacturer:'제조사 제조업체 생산',wholesale:'도매 도매몰',wholesaler:'도매 도매몰',distributor:'총판 유통사',importer:'수입사 수입원',producer:'제조사 생산',factory:'공장 제조사',cooperative:'협동조합',responsible_seller:'판매사',open_wholesale:'오픈 도매마켓 도매',unclassified:'미분류'};
function termsMatch(row,q){const fields=[row.name,row.type,row.website,kindLabels[row.type]||''].map(v=>typeof v==='string'?v.normalize('NFKC').toLowerCase():'');return norm(q).split(/\s+/).filter(Boolean).every(v=>fields.some(f=>f.includes(v)));}
async function ledger({country='KR',query='',offset=0}={}, {now=Date.now(),store=Store,env=process.env}={}){
 const out=base(country,now);if(country!=='KR'||typeof query!=='string'||query.length>100||/[\x00-\x1f\x7f<>]/.test(query)||!Number.isSafeInteger(offset)||offset<0||offset>1000||offset%PAGE)return {...out,state:'invalid_scope_or_filter'};
 if(!Directory.safetyConfigValid(env))return {...out,state:'supplier_safety_configuration_error'};
 const reads=await Promise.allSettled(paths.map(([c,r])=>{const params=new URLSearchParams({select:'id,title,official_url,status,source_ref,source_payload,updated_at',source_ref:'eq.'+SOURCE,[c]:'eq.'+country,[r]:'eq.NATIONWIDE',order:'updated_at.desc,id.asc',limit:String(PAGE+1),offset:String(offset)});return store.request(store.rest('gslot_candidates',params.toString()),{method:'GET',signal:AbortSignal.timeout(6500)});}));
 const byId=new Map(),bySite=new Map();let failed=0,seen=0,conflicts=0,more=false;const rejected={scope_or_evidence:0,identity_conflict:0};
 for(const result of reads){if(result.status!=='fulfilled'||!Array.isArray(result.value)||result.value.length>PAGE+1){failed++;continue;}if(result.value.length>PAGE)more=true;for(const raw of result.value.slice(0,PAGE)){seen++;const id=clean(raw?.id,100);if(!id){rejected.scope_or_evidence++;continue;}const row=project(raw,country,now,env);const signature=JSON.stringify(row);if(byId.has(id)){if(byId.get(id).signature!==signature){byId.get(id).conflict=true;conflicts++;}continue;}byId.set(id,{row,signature,conflict:false});}}
 for(const {row,conflict} of byId.values()){if(!row||conflict){rejected.scope_or_evidence++;continue;}const host=new URL(row.website).hostname.replace(/^www\./,'');const old=bySite.get(host);if(old?.conflict)continue;if(old&&(norm(old.name)!==norm(row.name)||old.type!==row.type)){bySite.set(host,{conflict:true});conflicts++;continue;}if(!old||Date.parse(row.observed_at)>Date.parse(old.observed_at))bySite.set(host,row);}
 const rows=[...bySite.values()].filter(r=>!r.conflict&&termsMatch(r,query)).sort((a,b)=>Number(b.evidence.review_eligible)-Number(a.evidence.review_eligible)||a.name.localeCompare(b.name,'ko'));
 return {...out,state:failed===2?'unavailable':failed?'partial_read':rows.length?'review_only':'no_matching_evidence',offset,next:more&&offset<1000?offset+PAGE:null,partial:failed>0||more||offset>0,coverage_scope:'hq_nationwide_ledger_page_only',page_limit_reached:more&&offset>=1000,paths_observed:2-failed,paths_failed:failed,scanned_rows:seen,conflicts,rejected,rows};
}
// Configuration health only. Presence is not authentication or successful collection.
function health({env=process.env,now=Date.now()}={}){let feed_count=null,feed_state='not_configured',directory_state='not_configured',contacts=0,ranked=0;try{feed_count=F.procurementEntries(env.DCENTER_APPROVED_FEEDS,'KR').length;feed_state=feed_count?'configured_not_tested':'not_configured';}catch{feed_state='configuration_error';}
 try{const d=Directory.directory('',{env,now,limit:1});directory_state=d.state;contacts=d.configured_contacts;ranked=d.rank_evidence_count;}catch{directory_state='configuration_error';}
 const contact=require('./distribution-center-contact417').list({env,now});const retail=require('./distribution-center-market-quote320');const site=require('./distribution-center-site-collection');let quotePages=0,quoteConfig='not_configured',retailSites=0,siteConfig='not_configured';try{for(const market of ['coupang','gmarket','auction','ssg','lotteon','oliveyoung'])quotePages+=retail.quoteEntries(env.DCENTER_APPROVED_RETAIL_QUOTE_FEEDS,market).length;quoteConfig=quotePages?'configured_not_tested':'not_configured';}catch{quoteConfig='configuration_error';quotePages=null;}try{retailSites=site.config(env.DCENTER_APPROVED_PRODUCT_SITES||'[]').filter(x=>x.type==='shop'&&x.countries.includes('KR')).length;siteConfig=retailSites?'configured_not_tested':'not_configured';}catch{siteConfig='configuration_error';retailSites=null;}const presence=k=>typeof env[k]==='string'&&!!env[k].trim();return {schema:'igdc.procurement-health/1',revision:414,country:'KR',checked_at:new Date(now).toISOString(),read_only:true,publish_allowed:false,order_allowed:false,payment_allowed:false,live_test:false,providers:S.routes(env),search_providers:D.credentialList(env).map(c=>c.provider),approved_feed_state:feed_state,approved_feed_pages:feed_count,approved_retail_map_present:presence('DCENTER_APPROVED_RETAIL_PRODUCT_MAP'),approved_retail_quotes_present:presence('DCENTER_APPROVED_RETAIL_QUOTE_FEEDS'),approved_site_present:presence('DCENTER_APPROVED_PRODUCT_SITES'),retail_quote_state:quoteConfig,retail_quote_pages:quotePages,retail_site_state:siteConfig,retail_site_count:retailSites,directory_state,supplier_safety_config_state:Directory.safetyConfigValid(env)?'valid_unverified':'configuration_error',configured_contacts:contacts,rank_evidence_count:ranked,approved_contact_state:contact.state,approved_contact_pages:contact.rows.length,hq_ledger_configured:presence('GSLOT_SUPABASE_URL')&&['GSLOT_SUPABASE_SECRET_KEY','GSLOT_SUPABASE_SERVICE_ROLE_KEY','GSLOT_SUPABASE_SERVICE_KEY'].some(presence),auth_configuration:require('./distribution-center-auth').configurationStatus(env),archive_db:require('./distribution-center-db-config').status(env),limits:'configuration_only_no_live_authentication_no_trade_contract'};}
module.exports={project,ledger,health,termsMatch};
