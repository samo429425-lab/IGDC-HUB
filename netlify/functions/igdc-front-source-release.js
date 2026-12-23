'use strict';
const crypto=require('node:crypto');
const Auth=require('./lib/distribution-center-auth');
const Config=require('./lib/distribution-center-db-config');
const Policy=require('./lib/igdc-front-source-policy.v1');
const Core=require('./lib/igdc-front-source-release.v1');
const rpc='rpc/igdc_commit_front_source_release_v1';
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private,no-store','Netlify-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
const fail=(message,statusCode=503)=>Object.assign(Error(message),{statusCode});
async function db(table,params={},method='GET',body){if(![Core.TABLE,'igdc_front_source_drafts_v1','igdc_center_activation_v1','dcenter_products','dcenter_grants','igdc_center_market_evidence_v1','rpc/igdc_front_source_section_v1',rpc].includes(table))throw fail('Invalid table');const {url,key}=Config.resolve();const r=await fetch(`${url}/rest/v1/${table}?${new URLSearchParams(params)}`,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(4500)});if(!r.ok)throw fail('공개 설정 저장소 연결 또는 변경 충돌',r.status===409?409:503);return r.json();}
function routerConfigured(env){if(env.IGDC_CENTER_FRONT_PUBLICATION_ENABLED!=='1'||typeof env.IGDC_CENTER_FRONT_ROUTER_SECRET!=='string'||env.IGDC_CENTER_FRONT_ROUTER_SECRET.length<32||env.IGDC_CENTER_FRONT_ROUTER_SECRET.length>512)return false;try{const u=new URL(env.IGDC_CENTER_FRONT_ROUTER_ORIGIN);return u.protocol==='https:'&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash;}catch{return false;}}
function authenticated(e,secret){if(typeof secret!=='string'||secret.length<32||secret.length>512)return false;const got=e.headers?.['x-igdc-release-router']||e.headers?.['X-Igdc-Release-Router'];if(typeof got!=='string'||got.length!==secret.length)return false;const a=Buffer.from(got),b=Buffer.from(secret);return a.length===b.length&&crypto.timingSafeEqual(a,b);}
function makeHandler({store=db,owner=Auth.requireHeadquarters,env=process.env}={}){return async e=>{try{
 const method=e.httpMethod;if(!['GET','POST'].includes(method))throw fail('지원하지 않는 요청',405);let b=e.queryStringParameters||{};if(method==='POST'){if(typeof e.body!=='string'||e.body.length>4000)throw fail('요청 오류',400);try{b=JSON.parse(e.body);}catch{throw fail('JSON 오류',400);}}if(!b||typeof b!=='object'||Array.isArray(b))throw fail('요청 오류',400);
 const country=Policy.country(b.country);const enabled=routerConfigured(env);
 if(method==='GET'&&b.action==='delivery'){if(!enabled||!authenticated(e,env.IGDC_CENTER_FRONT_ROUTER_SECRET))throw fail('접근 권한 없음',403);return reply(200,{ok:true,...await Core.delivery(store,country,b.page)});}
 const actor=await owner(e);if(typeof actor?.memberId!=='string'||!actor.memberId||actor.memberId.length>200)throw fail('본사 관리자 권한 필요',403);
 const live=await Core.current(store,country);const revision=live?.revision||0;
 if(method==='GET'&&b.action==='read'){const conf=await Core.configuration(store,country);return reply(200,{ok:true,country,revision,release:live,draftRevision:conf.draft?.revision||0,activationRevision:conf.activation?.revision||0,activationEnabled:conf.activation?.enabled===true,routerEnabled:enabled,marketEligible:country===Core.MARKET,checkoutEnabled:false});}
 if(method!=='POST'||!['publish','rollback'].includes(b.action)||b.country!==b.confirmCountry)throw fail('국가 및 공개 명령을 확인하세요.',400);
 if(!Number.isSafeInteger(b.revision)||b.revision!==revision)throw fail('공개 설정이 변경되었습니다.',409);
 let prepared=null;if(b.action==='publish'){if(!enabled)throw fail('공개 라우터가 아직 연결되지 않았습니다.',409);prepared=await Core.prepare(store,country,{...b,livePolicy:live?.policy,liveActivationRevision:live?.activation_revision,requireSection:true});if(b.section!==undefined&&(!Policy.keys.includes(b.section)||Policy.changes(live?.policy,prepared.conf.draft.policy).some(k=>k!==b.section)))throw fail('다른 섹션의 미승인 설정이 있습니다. 해당 섹션만 공개할 수 없습니다.',409);}
 const saved=Core.validRelease(await store(rpc,{},'POST',{p_country:country,p_expected_revision:revision,p_draft_revision:b.action==='publish'?b.draftRevision:0,p_activation_revision:b.action==='publish'?b.activationRevision:0,p_actor:actor.memberId,p_action:b.action}),country);
 if(saved.revision!==revision+1||saved.action!==b.action||prepared&&JSON.stringify(Policy.policy(saved.policy))!==JSON.stringify(prepared.conf.draft.policy))throw fail('저장 결과 불일치',409);
 return reply(200,{ok:true,country,revision:saved.revision,release:saved,routerEnabled:enabled,checkoutEnabled:false});
 }catch(e){const status=[400,401,403,405,409].includes(e.statusCode)?e.statusCode:503;return reply(status,{ok:false,error:status===503?'공개 승인 서비스 또는 저장소 확인 필요':e.message});}};}
exports.makeHandler=makeHandler;exports.authenticated=authenticated;exports.routerConfigured=routerConfigured;exports.handler=makeHandler();
