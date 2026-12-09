'use strict';
// Read-only diagnostics. Currency registry and configured source count are not sale approvals.
const Auth=require('./lib/distribution-center-auth');
const Access=require('./lib/distribution-center-access');
const Center=require('./lib/distribution-center-core');
const Config=require('./lib/distribution-center-db-config');
const Activation=require('./lib/igdc-center-activation.v1');
const Release=require('./lib/igdc-front-source-release.v1');
const Research=require('./lib/distribution-center-research');
const Currency=require('../../distribution-center/currency-policy');
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private,no-store','Netlify-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
async function grant(id){const {url,key}=Config.resolve();const r=await fetch(url+'/rest/v1/dcenter_grants?'+new URLSearchParams({member_id:'eq.'+id,limit:'2'}),{headers:{apikey:key,Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(5000)});if(!r.ok)throw Center.error(503,'관리 승인 자료 조회 실패');const a=await r.json();if(!Array.isArray(a)||a.length>1||a.some(x=>x.member_id!==id))throw Center.error(503,'관리 승인 자료 불일치');return a[0]||null;}
function makeHandler({auth=Auth,access=Access,readGrant=grant,activation=Activation.read,config=Research.config,list=Research.list,naver=Research.naverKeys}={}){return async e=>{try{
 if(e.httpMethod!=='GET')return reply(405,{ok:false,error:'GET 요청 필요'});
 const action=e.queryStringParameters?.action;
 if(!['global','selected'].includes(action)||Object.keys(e.queryStringParameters||{}).length!==1)throw Center.error(400,'진단 범위 오류');
 const country=e.headers?.['x-dcenter-country']||e.headers?.['X-DCenter-Country'];if(!Center.countries.has(country))throw Center.error(400,'관리 국가 선택 필요');
 async function scope(){const m=await auth.authenticateMember(e),g=auth.headquartersClaim(m)?null:await readGrant(m.memberId);const s=await access.scope(e,m,g,country);if(s.country!==country||!['manager','director'].includes(s.role)||action==='global'&&s.headquarters!==true)throw Center.error(403,'관리 권한 확인 필요');return s;}
 const g=await scope(),countries=action==='global'?[...Center.countries].sort():[country];
 const [activationResult,feedResult]=await Promise.allSettled([activation(countries),Promise.resolve().then(()=>config())]);
 const state=activationResult.status==='fulfilled'?'read':'unavailable',feedState=feedResult.status==='fulfilled'?'configured_registry_read':'unavailable';
 const rows=countries.map(c=>{const a=state==='read'?activationResult.value.get(c):null;const currencies=Currency.countries[c];return {country:c,currency_reference:Array.isArray(currencies)?[...currencies]:null,activation:state!=='read'?'unavailable':!a?'not_configured':a.enabled?'enabled':'disabled',activation_revision:a?.revision??null,configured_research_feeds:feedState==='configured_registry_read'?list(feedResult.value,c).length:null,naver_trend:c==='KR'?(naver()?'keys_configured_not_live_verified':'keys_not_configured'):'not_applicable',center_sale_policy:c===Release.MARKET?'existing_krw_gate_requires_product_approval':'local_price_tax_policy_pending',real_sale_verified:false,checkout_verified:false};});
 const again=await scope();if(again.member_id!==g.member_id||again.country!==g.country||again.role!==g.role||again.headquarters!==g.headquarters)throw Center.error(403,'관리 권한 변경');
 return reply(200,{ok:true,schema:'igdc-180-market-readiness-v1',country,mode:action,activation_read:state,feed_registry_read:feedState,market_count:rows.length,markets:rows});
 }catch(e){return reply([400,401,403,405].includes(e.statusCode)?e.statusCode:503,{ok:false,error:e.statusCode?e.message:'국가별 운영·공급 설정 조회 실패'});}};}
exports.makeHandler=makeHandler;exports.handler=makeHandler();
