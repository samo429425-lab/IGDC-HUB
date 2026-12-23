'use strict';
const Auth=require('./lib/distribution-center-auth');
const Config=require('./lib/distribution-center-db-config');
const Core=require('./lib/igdc-front-source-policy.v1');
const Readiness=require('./lib/igdc-front-source-readiness.v1');
const Registry=require('./lib/search-exposure/registry');
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private,no-store','Netlify-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
async function db(table,params){if(!['dcenter_products','dcenter_grants','igdc_front_source_drafts_v1'].includes(table))throw Error('Invalid table');const {url,key}=Config.resolve();const r=await fetch(`${url}/rest/v1/${table}?${new URLSearchParams(params)}`,{headers:{apikey:key,Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(4000)});if(!r.ok)throw Object.assign(Error('검증 저장소 연결 실패'),{statusCode:503});return r.json();}
function makeHandler(deps={}){const owner=deps.owner||Auth.requireHeadquarters,read=deps.db||db,registry=deps.registry||Registry.buildRegistry;return async e=>{try{
 if(e.httpMethod!=='GET')return reply(405,{ok:false,error:'GET only'});
 const actor=await owner(e);if(!actor?.memberId)return reply(403,{ok:false,error:'본사 본사 관리자 전용'});
 const q=e.queryStringParameters||{},country=Core.country(q.country);if(q.action!=='inspect')return reply(400,{ok:false,error:'지원하지 않는 동작'});
 Readiness.pageParams(q.section,q.after);
 const rows=await read('igdc_front_source_drafts_v1',{country:'eq.'+country,select:'country,revision,policy',limit:'2'});if(!Array.isArray(rows)||rows.length>1)throw Error('Invalid settings');const row=rows[0];
 if(row&&(row.country!==country||!Number.isSafeInteger(row.revision)||row.revision<1||row.policy?.publicationAllowed!==false))throw Error('Invalid settings');
 const policy=Core.policy(row?.policy||{mode:'hq',centerSections:[]});const result=await Readiness.inspect({country,policy,db:read,registry,section:q.section,after:q.after});
 // A concurrent policy edit must not be presented as the current assessment.
 const latest=await read('igdc_front_source_drafts_v1',{country:'eq.'+country,select:'country,revision,policy',limit:'2'});
 if(!Array.isArray(latest)||latest.length!==rows.length||(row&&(latest[0]?.country!==country||latest[0]?.revision!==row.revision||latest[0]?.policy?.publicationAllowed!==false||JSON.stringify(Core.policy(latest[0]?.policy))!==JSON.stringify(policy))))return reply(409,{ok:false,error:'검토본이 변경되었습니다. 다시 확인하세요.'});
 return reply(200,{ok:true,revision:row?.revision||0,...result});
 }catch(e){const s=Number(e.statusCode);return reply([400,401,403,409].includes(s)?s:503,{ok:false,error:[400,401,403,409].includes(s)?e.message:'공급원 준비 상태 확인 실패'});}};}
exports.makeHandler=makeHandler;exports.handler=makeHandler();
