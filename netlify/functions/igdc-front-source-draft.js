'use strict';
const Core=require('./lib/igdc-front-source-policy.v1');
const Auth=require('./lib/distribution-center-auth');
const Config=require('./lib/distribution-center-db-config');
const table='igdc_front_source_drafts_v1';
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode});
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','Netlify-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
async function store(params,method='GET',body){
 const {url,key}=Config.resolve();const response=await fetch(`${url}/rest/v1/${table}?${new URLSearchParams(params)}`,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(5000)});
 if(!response.ok)throw fail(response.status===409?409:503,'운영 설정 검토본 저장소 연결 실패');
 return response.json();
}
function makeHandler({db=store,owner=Auth.requireHeadquarters}={}){return async event=>{try{
 const method=event.httpMethod;if(method!=='GET'&&method!=='POST')return reply(405,{ok:false,error:'지원하지 않는 요청'});
 const actor=await owner(event);
 if(!actor||typeof actor.memberId!=='string'||!actor.memberId||actor.memberId.length>200)throw fail(403,'본사 관리자 권한 필요');
 let data=event.queryStringParameters||{};
 if(method==='POST'){if(typeof event.body!=='string'||event.body.length>700000)throw fail(400,'요청 오류');try{data=JSON.parse(event.body);}catch{throw fail(400,'JSON 오류');}}
 if(!data||typeof data!=='object'||Array.isArray(data))throw fail(400,'요청 오류');
 const country=Core.country(data.country);const filter={country:'eq.'+country};
 if(method==='GET'&&data.action!=='read'||method==='POST'&&data.action!=='save')throw fail(400,'지원하지 않는 동작');
 const rows=await db({...filter,limit:'1'});if(!Array.isArray(rows)||rows.length>1)throw fail(503,'저장소 응답 오류');const old=rows[0];
 if(old&&(old.country!==country||!Number.isSafeInteger(old.revision)||old.revision<1))throw fail(503,'저장된 국가 설정 확인 필요');
 if(old){if(old.policy?.publicationAllowed!==false)throw fail(503,'저장된 검토 정책 확인 필요');try{Core.policy(old.policy);}catch{throw fail(503,'저장된 검토 정책 확인 필요');}}
 if(method==='GET'){const policy=Core.policy(old?old.policy:{mode:'hq',centerSections:[]});return reply(200,{ok:true,country,revision:old?.revision||0,configured:!!old,policy,plan:Core.plan(policy),publicationAllowed:false});}
 const revision=old?.revision||0;if(!Number.isSafeInteger(data.revision)||data.revision!==revision||revision>=2147483646)throw fail(409,'설정이 변경되었습니다. 다시 조회하세요.');
 if(old&&(old.policy?.layouts715||old.policy?.mixedSections)&&(!Object.hasOwn(data,'layouts715')||!Object.hasOwn(data,'mixedSections')))throw fail(409,'섹션별 신규 배치 설정 보호 · 신규 관리자 화면에서 변경하세요.');if(old?.policy?.sources725&&!Object.hasOwn(data,'sources725'))throw fail(409,'섹션별 상품 출처 보호 · 신규 관리자 화면에서 변경하세요.');const policy=Core.policy(data);if(country!=='KR'&&(policy.layouts715||policy.mixedSections))throw fail(409,'현지 공개 정책 미승인');const row={country,revision:revision+1,policy,updated_by:actor.memberId,updated_at:new Date().toISOString()};
 const saved=old?await db({...filter,revision:'eq.'+revision},'PATCH',row):await db({},'POST',row);
 if(!Array.isArray(saved)||saved.length!==1||saved[0].country!==country||saved[0].revision!==row.revision||JSON.stringify(Core.policy(saved[0].policy))!==JSON.stringify(policy))throw fail(409,'동시 저장 충돌. 다시 조회하세요.');
 return reply(200,{ok:true,country,revision:row.revision,configured:true,policy,plan:Core.plan(policy),publicationAllowed:false});
 }catch(e){const status=Number(e.statusCode);return reply([400,401,403,409,503].includes(status)?status:503,{ok:false,error:[400,401,403,409].includes(status)?e.message:'운영 설정 검토 서비스 연결 실패'});}};}
exports.makeHandler=makeHandler;exports.handler=makeHandler();
