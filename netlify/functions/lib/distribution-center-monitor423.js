'use strict';
// Read existing scheduled samples. No external calls, schedules, publication or transactions.
const W=require('./distribution-center-supply142-watch');
const G=require('../../../distribution-center/management-group103');
const S=require('./distribution-center-supply146');
const keys=new Set(['cost','shipping','stock','moq','source_status','option_stock_total','new_observation']);
const reasons=new Set(['observed_zero_stock','observed_zero_option_stock','stock_unknown','cost_increased','shipping_increased','source_status_changed']);
const count=v=>Number.isSafeInteger(v)&&v>=0&&v<=100000?v:null;
const money=v=>Number.isSafeInteger(v)&&v>=0&&v<=1e9?v:null;
const code=v=>typeof v==='string'&&/^[a-z][a-z0-9_]{0,79}$/.test(v)?v:null;
const timestamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?Date.parse(v):NaN;
function project(raw,group,now){
 const base={group,label:G.label(group),state:'not_observed',checked_at:null,age_minutes:null,sample_only:true,complete:false,providers:[],changes:[],alerts:[],observed_rows:0};
 if(!raw)return base;
 if(raw.schema!=='igdc.supply142-watch/1'||raw.revision!==146||raw.group!==group||raw.state!=='observed_sample')return {...base,state:'invalid_snapshot'};
 const at=timestamp(raw.at);if(!Number.isFinite(at)||at>now)return {...base,state:'invalid_timestamp'};
 const age=Math.floor((now-at)/60000),fresh=now-at<=180*60000;
 const providerRows=Array.isArray(raw.providers)?raw.providers:[],seen=new Set(),bad=new Set();
 for(const r of providerRows){if(!S.ids.includes(r?.provider))continue;if(seen.has(r.provider))bad.add(r.provider);seen.add(r.provider);}
 const providers=providerRows.filter(r=>S.ids.includes(r?.provider)&&!bad.has(r.provider)).map(r=>({provider:r.provider,status:code(r.code),matched:count(r.matched),more:r.has_more===true,retry_pending:r.retry_pending===true}));
 // Unknown/missing records are never inferred to be out of stock.
 const refs=new Map(),conflicts=new Set();let invalidRows=0;
 const rawRows=Array.isArray(raw.rows)?raw.rows:[],truncated=!Array.isArray(raw.rows)||rawRows.length>500;
 for(const r of rawRows.slice(0,500)){const observed=timestamp(r?.observed_at);if(!S.ids.includes(r?.provider)||typeof r.id!=='string'||!/^[A-Za-z0-9_-]{1,40}$/.test(r.id)||!Number.isFinite(observed)||observed>at||at-observed>600000||!providers.some(p=>p.provider===r.provider&&['observed','ok','empty','empty_recent_page'].includes(p.status))){invalidRows++;continue;}const k=r.provider+'|'+r.id;if(refs.has(k)){conflicts.add(k);continue;}refs.set(k,r);}
 const counts=new Map();for(const [key,r] of refs)if(!conflicts.has(key))counts.set(r.provider,(counts.get(r.provider)||0)+1);
 const mismatched=providers.filter(p=>p.matched===null||p.matched!==(counts.get(p.provider)||0)).map(p=>p.provider);
 const list=(source,field,allowed)=>{const out=[],used=new Set();for(const x of Array.isArray(source)?source.slice(0,500):[]){const k=x?.provider+'|'+x?.id;if(!refs.has(k)||conflicts.has(k)||used.has(k))continue;const values=Array.isArray(x[field])?[...new Set(x[field].filter(v=>allowed.has(v)))]:[];if(!values.length)continue;const r=refs.get(k);const observed=timestamp(r.observed_at);if(!Number.isFinite(observed)||observed>now||observed>at||at-observed>600000)continue;used.add(k);out.push({provider:r.provider,id:r.id,[field]:values,observed_at:new Date(observed).toISOString(),cost:money(r.cost),shipping:money(r.shipping),stock:money(r.stock),title:typeof r.title==='string'?r.title.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,150):''});}return out.slice(0,100);};
 const complete=fresh&&raw.complete===true&&!truncated&&!invalidRows&&!conflicts.size&&!mismatched.length&&providers.length===S.ids.length&&providers.every(p=>!p.retry_pending&&!p.more&&['observed','ok','empty','empty_recent_page'].includes(p.status));
 return {...base,state:!fresh?'stale_sample':complete?'observed_sample':'partial_sample',checked_at:new Date(at).toISOString(),age_minutes:age,complete,providers,observed_rows:refs.size-conflicts.size,conflicting_rows:conflicts.size,invalid_rows:invalidRows,truncated_rows:truncated,count_mismatch_providers:mismatched,changes:list(raw.changes,'changed',keys),alerts:list(raw.alerts,'reasons',reasons)};
}
async function status({event,env=process.env,now=Date.now(),store}={}){
 const base={schema:'igdc.procurement-monitor/1',revision:423,country:'KR',checked_at:new Date(now).toISOString(),read_only:true,publish_allowed:false,order_allowed:false,payment_allowed:false,live_search_performed:false,scope:'scheduled_category_samples_only',schedule:'47 * * * *',groups:[]};
 let enabled;try{enabled=W.config(env).enabled;}catch{return {...base,state:'configuration_error'};}
 if(!enabled)return {...base,state:'disabled'};
 try{store=store||W.storeFor(event);}catch{return {...base,state:'unavailable'};}
 const groups=await Promise.all(G.ids.map(async g=>{try{return project(await store.get('latest/'+g,{type:'json',consistency:'strong'}),g,now);}catch{return {...project(null,g,now),state:'unavailable'};}}));
 return {...base,state:groups.every(g=>g.state==='unavailable')?'unavailable':groups.every(g=>g.state==='not_observed')?'not_observed':'review_only',groups};
}
module.exports={project,status};
