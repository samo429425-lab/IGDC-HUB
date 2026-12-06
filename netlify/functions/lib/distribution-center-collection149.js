'use strict';
// Durable, owner-bound read-only catalog review. No publication, order, or payment.
const crypto=require('node:crypto'), S=require('./distribution-center-supply146'), C=require('../../../distribution-center/supply139-core'), G=require('../../../distribution-center/management-group103');
const maxPages=100,maxRows=1500,leaseMs=45000;
const okCodes=new Set(['observed','empty','empty_or_rejected','empty_recent_page','partial']);
const cleanId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const safeText=(v,n)=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=n&&!/[\x00-\x1f\x7f]|https?:\/\//i.test(v);
const digest=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
function parse(q){if(!q||typeof q!=='object'||Array.isArray(q)||Object.keys(q).some(k=>!['action','provider','group','keyword','job'].includes(k))||!['status','next'].includes(q.action)||!S.ids.includes(q.provider)||!G.valid(q.group)||!safeText(q.keyword,80)||!/[\p{L}\p{N}]/u.test(q.keyword)||!cleanId(q.job))throw Error('invalid_request');return q;}
function account(env,id){const A=require('./distribution-center-ownerclan-auth143');if(id==='ownerclan'){const c=A.config(env);return digest([c.sandbox,c.username,c.username?'':c.token]);}if(id==='domesin')return digest([env.DCENTER_DOMESIN_MEMBER||'']);return digest([env[id==='specialoffer'?'DCENTER_SPECIALOFFER_API_KEY':'DCENTER_DOMEGGOOK_API_KEY']||'']);}
function key(q,owner,env){return 'job/'+digest([owner,account(env,q.provider),q.provider,q.group,q.keyword,q.job]);}
function storeFor(e){return require('./distribution-center-supply142-watch').storeFor(e);}
function initial(){return {revision:149,state:'ready',page:1,cursor:null,cursors:[],pages:0,raw:0,rejected:0,rows:[],attempt:0,updated:0,code:'not_started'};}
function publicResult(s){return {state:s.state,code:s.code,pages:s.pages,raw_count:s.raw,rejected_count:s.rejected,matched:s.rows.length,rows:s.rows,updated_at:s.updated?new Date(s.updated).toISOString():null,can_continue:['ready','retry','running'].includes(s.state),scope:'bounded_catalog_review',publish_allowed:false,order_allowed:false,payment_allowed:false};}
function pageResult(s,data,q,now){
 if(data?.sandbox===true)return {...s,state:'held',code:'sandbox_only'};
 const code=S.safeCode(data?.status);if(!okCodes.has(code)){const retry=/^(provider_(timeout|network_error|network_or_tls_error|rate_limit|auth_cooldown|auth_network_error|http_error)|request_failed)$/.test(code);return {...s,state:retry?'retry':'held',code};}
 if(!Array.isArray(data.rows)||typeof data.has_more!=='boolean'||data.provider&&data.provider!==q.provider)return {...s,state:'retry',code:'response_unverified'};
 const p=C.page({...data,country:'KR',read_only:true},q.provider,q.group,q.keyword,{page:s.page,cursor:s.cursor},now);
 if(p.code==='response_limit'||p.code==='response_unverified')return {...s,state:'held',code:p.code};
 const map=new Map(s.rows.map(r=>[r.id,r]));const K=require('../../../distribution-center/catalog155-core');const originals=new Map(data.rows.map(o=>[o.id,o]));
 for(const r of p.rows){if(!cleanId(r.id))continue;const candidate=K.officialResult(originals.get(r.id),q.group,'',q.keyword);map.set(r.id,{id:r.id,title:r.title,cost:r.cost,shipping:r.shipping,stock:r.stock,moq:r.moq,kind:r.kind,observed_at:r.observed_at,source_status:r.source_status,option_stock_total:r.option_stock_total,record:candidate?.record||null,preview_images:candidate?.preview_images||[],review_only:candidate?.review_only===true});}
 if(map.size>maxRows||Buffer.byteLength(JSON.stringify([...map.values()]))>3500000)return {...s,state:'held',code:'review_capacity_reached'}; // do not silently drop a page
 const next=p.next,more=data.has_more===true,failedOnly=(Array.isArray(data.rejected)?data.rejected:[]).filter(x=>!originals.has(x.id)).length;
 let state='ready',resultCode=code;
 if(more&&(!next||next.cursor&&s.cursors.includes(next.cursor))){state='held';resultCode='pagination_unverified';}
 else if(!more)state='complete';
 else if(s.pages+1>=maxPages||map.size>=maxRows){state='held';resultCode='review_capacity_reached';}
 return {...s,state,code:resultCode,pages:s.pages+1,raw:s.raw+p.raw_count+failedOnly,rejected:s.rejected+p.rejected+failedOnly,rows:[...map.values()],page:next?.page??s.page,cursor:next?.cursor??null,cursors:next?.cursor?[...s.cursors,next.cursor]:s.cursors,attempt:0};
}
async function run(q,{owner,env=process.env,store,now=Date.now(),read=S.read,authorize=async()=>true}={}){
 if(!owner||!store)throw Error('storage_or_owner_required');const k=key(q,owner,env),old=await store.getWithMetadata(k,{type:'json',consistency:'strong'}),s=old?.data||initial();
 if(q.action==='status'||['held','complete'].includes(s.state))return publicResult(s);
 if(s.state==='running'&&s.lease_until>now)return publicResult(s);
 if(s.state==='retry'&&s.retry_after>now)return publicResult(s);
 if(s.attempt>=3){const held={...s,state:'held',code:'retry_limit',updated:now};const r=await store.setJSON(k,held,old?{onlyIfMatch:old.etag}:{onlyIfNew:true});return r?.modified?publicResult(held):{...publicResult(s),state:'concurrent_update'};}
 const route=S.routes(env)[q.provider];if(q.provider==='specialoffer'&&route==='configured_not_tested'&&((new Date(now).getUTCHours()+9)%24<1||(new Date(now).getUTCHours()+9)%24>=6))return {...publicResult(s),state:'configuration_required',code:'provider_collection_window_required',can_continue:false};if(route!=='configured_not_tested')return {...publicResult(s),state:'configuration_required',code:route,can_continue:false};
 const claim={...s,state:'running',attempt:s.attempt+1,lease_until:now+leaseMs,updated:now};const lock=await store.setJSON(k,claim,old?{onlyIfMatch:old.etag}:{onlyIfNew:true});if(!lock?.modified||!lock.etag)return {...publicResult(s),state:'concurrent_update'};
 let result;try{if(!await authorize())result={...claim,state:'retry',code:'authorization_changed'};else result=pageResult(claim,await read(q.provider,q.keyword,{env,now,page:s.page,cursor:s.cursor,group:q.group}),q,now);}catch{result={...claim,state:'retry',code:'request_failed'};}
 result.updated=now;delete result.lease_until;if(result.state==='retry'){result.retry_after=now+60000; if(result.attempt>=3)result.state='held';}else delete result.retry_after;
 const saved=await store.setJSON(k,result,{onlyIfMatch:lock.etag});return saved?.modified?publicResult(result):{...publicResult(s),state:'concurrent_update'};
}
module.exports={parse,key,initial,pageResult,publicResult,run,storeFor,maxPages,maxRows};
