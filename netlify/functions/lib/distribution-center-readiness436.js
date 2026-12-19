'use strict';
// Consolidated read-only readiness. Never search external providers, place orders or approve sales.
const I=require('./distribution-center-intelligence413');
const H=require('./distribution-center-research420');
const M=require('./distribution-center-monitor423');
const valid=(x,schema)=>x?.schema===schema&&x.country==='KR'&&x.read_only===true&&x.publish_allowed===false&&x.order_allowed===false&&x.payment_allowed===false;
function summarize(h,r,m){
 const groups=Array.isArray(m?.groups)?m.groups:[],states={configuration:h?'observed':'unavailable',supplier_safety:h?.supplier_safety_config_state||'unavailable',research:r?.state||'unavailable',monitor:m?.state||'unavailable'};
 return {states,configured_supply_providers:h?Object.values(h.providers||{}).filter(v=>v==='configured_not_tested').length:null,supply_feed_pages:h?.approved_feed_pages??null,retail_quote_pages:h?.retail_quote_pages??null,retail_sites:h?.retail_site_count??null,rank_evidence_count:h?.rank_evidence_count??null,observed_research_records:r?.research?.active_supplier_records??null,recent_research:r?.research?.freshness==='recent',recent_complete_samples:!m?null:groups.filter(g=>g.state==='observed_sample'&&g.complete===true).length,partial_or_stale_samples:!m?null:groups.filter(g=>['partial_sample','stale_sample'].includes(g.state)).length,unavailable_samples:!m?null:groups.filter(g=>['not_observed','unavailable','invalid_snapshot','invalid_timestamp'].includes(g.state)).length,live_prices_verified:false,trade_contracts_verified:false,industry_rank_independently_verified:false};
}
// Reports received is not the same as commerce-ready. These checks are only actionable setup/evidence checks.
function assess(h,r,m){
 const out=[];const put=(id,state,reason)=>out.push({id,state,reason});
 const count=v=>Number.isSafeInteger(v)&&v>=0?v:null;
 const supply=h?Object.values(h.providers||{}):[];
 const configured=supply.filter(v=>v==='configured_not_tested').length,feed=count(h?.approved_feed_pages);
 put('supply',!h?'unknown':h.supplier_safety_config_state==='configuration_error'||h.approved_feed_state==='configuration_error'?'action_required':configured||feed>0?'configured_unverified':feed===0?'action_required':'unknown',!h?'report_unavailable':h.supplier_safety_config_state==='configuration_error'?'supplier_safety_configuration_error':h.approved_feed_state==='configuration_error'?'feed_configuration_error':configured||feed>0?'test_supplier_access':'no_supply_route');
 const quotes=count(h?.retail_quote_pages),sites=count(h?.retail_site_count);
 put('market',!h?'unknown':[h.retail_quote_state,h.retail_site_state].includes('configuration_error')?'action_required':quotes>0||sites>0?'configured_unverified':quotes===0&&sites===0?'action_required':'unknown',!h?'report_unavailable':[h.retail_quote_state,h.retail_site_state].includes('configuration_error')?'retail_configuration_error':quotes>0||sites>0?'verify_retail_evidence':'no_independent_retail_route');
 put('research',!r||['unavailable','partial_read','scope_or_schema_mismatch'].includes(r.state)?'unknown':r.research?.operator_paused===true?'action_required':r.state==='observed_checkpoint'&&r.research?.freshness==='recent'?'observed_only':'action_required',!r||['unavailable','partial_read','scope_or_schema_mismatch'].includes(r.state)?'report_unavailable':r.research?.operator_paused===true?'research_paused':r.state==='observed_checkpoint'&&r.research?.freshness==='recent'?'review_supplier_evidence':'research_checkpoint_missing_or_stale');
 const groups=Array.isArray(m?.groups)?m.groups:[];
 const observed=groups.filter(g=>g.state==='observed_sample'&&g.complete===true).length;
 put('monitor',!m||m.state==='unavailable'?'unknown':m.state==='disabled'||m.state==='configuration_error'||!observed?'action_required':'observed_only',!m||m.state==='unavailable'?'report_unavailable':m.state==='disabled'?'monitor_disabled':m.state==='configuration_error'?'monitor_configuration_error':!observed?'no_recent_complete_sample':'sample_not_full_inventory');
 put('trust',!h||count(h.rank_evidence_count)===null?'unknown':h.rank_evidence_count>0?'configured_unverified':'action_required',!h||count(h.rank_evidence_count)===null?'report_unavailable':h.rank_evidence_count>0?'verify_rank_sources':'rank_evidence_missing');
 put('trade','action_required','verify_contract_and_settlement');
 return {schema:'igdc.procurement-action-checks/1',state:'live_validation_required',checks:out,live_ready:false};
}
async function status({event,env=process.env,now=Date.now(),health=I.health,research=H.status,monitor=M.status}={}){
 const specs=[[()=>health({env,now}),'igdc.procurement-health/1'],[()=>research({now}),'igdc.hq-supplier-research-status/1'],[()=>monitor({event,env,now}),'igdc.procurement-monitor/1']];
 const replies=await Promise.allSettled(specs.map(([f])=>Promise.resolve().then(f)));
 const [h,r,m]=replies.map((x,i)=>x.status==='fulfilled'&&valid(x.value,specs[i][1])?x.value:null);
 return {schema:'igdc.procurement-readiness/1',revision:436,country:'KR',checked_at:new Date(now).toISOString(),read_only:true,publish_allowed:false,order_allowed:false,payment_allowed:false,live_search_performed:false,state:[h,r,m].every(Boolean)?'reports_available':[h,r,m].some(Boolean)?'partial_reports':'unavailable',summary:summarize(h,r,m),assessment:assess(h,r,m),configuration:h,research:r,monitor:m,limitations:['configuration_is_not_authentication','scheduled_samples_are_not_live_stock','rank_evidence_is_not_verified_ranking','trade_contract_required']};
}
module.exports={status,summarize,assess};
