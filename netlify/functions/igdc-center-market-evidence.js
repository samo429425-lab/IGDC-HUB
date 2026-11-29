'use strict';
const Auth=require('./lib/distribution-center-auth');
const Config=require('./lib/distribution-center-db-config');
const Policy=require('./lib/igdc-front-source-policy.v1');
const Evidence=require('./lib/igdc-center-market-evidence.v1');
const Public=require('./lib/igdc-center-public-access.v1');
const fail=(message,statusCode=400)=>Object.assign(Error(message),{statusCode});
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
async function db(table,params={},method='GET',body){if(!['dcenter_products','dcenter_grants',Evidence.TABLE].includes(table))throw fail('Invalid table',503);const {url,key}=Config.resolve();const r=await fetch(`${url}/rest/v1/${table}?${new URLSearchParams(params)}`,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(4500),redirect:'error'});if(!r.ok)throw fail('공급 증빙 저장소 연결 실패',r.status===409?409:503);return r.json();}
function single(a){if(!Array.isArray(a)||a.length>1)throw fail('저장소 응답 범위 불일치',503);return a[0];}
function makeHandler({store=db,owner=Auth.requireOwner}={}){return async e=>{try{
 const method=e.httpMethod;if(!['GET','POST'].includes(method))throw fail('지원하지 않는 요청',405);const actor=await owner(e);if(typeof actor?.memberId!=='string'||!actor.memberId||actor.memberId.length>200)throw fail('오너 권한 필요',403);
 let b=e.queryStringParameters||{};if(method==='POST'){if(typeof e.body!=='string'||e.body.length>16000)throw fail('요청 오류');try{b=JSON.parse(e.body);}catch{throw fail('JSON 오류');}}
 if(!b||typeof b!=='object'||Array.isArray(b)||!Evidence.uuid.test(b.id||'')||b.action!==(method==='GET'?'read':'save'))throw fail('상품 또는 요청 오류');const country=Policy.country(b.country);
 const get=()=>store('dcenter_products',{id:'eq.'+b.id,country:'eq.'+country,select:'id,country,section,seller_id,title,description,base,tax,tax_evidence,cost,shipping,image_url,source_ref,details,verification_note,status,verification_status',limit:'2'});const row=single(await get());Public.assertProduct(row,b.id,country);const grant=single(await store('dcenter_grants',{member_id:'eq.'+row.seller_id,limit:'2'}));Public.assertSeller(row,grant);const filter={product_id:'eq.'+b.id};const old=single(await store(Evidence.TABLE,{...filter,limit:'2'}));if(old&&(old.product_id!==b.id||old.country!==country||!Number.isSafeInteger(old.revision)||old.revision<1))throw fail('저장 증빙 불일치',503);
 const {s}=Evidence.strategy(row);const binding=Evidence.binding(row),revision=old?.revision||0;
 if(method==='GET')return reply(200,{ok:true,country,id:row.id,title:row.title,section:row.section,revision,binding,classes:s.allowedProductClasses,requires:s.requires||null,evidence:old?.evidence||null,eligible:!!Evidence.check(row,old)});
 if(b.binding!==binding||b.revision!==revision||revision>=2147483646)throw fail('상품 또는 증빙 변경됨. 다시 조회하세요.',409);const result=Evidence.evaluate(row,b.evidence);const latest=single(await get());if(!latest||latest.status!=='approved'||latest.verification_status!=='verified'||Evidence.binding(latest)!==binding)throw fail('상품 변경됨. 다시 조회하세요.',409);
 const next={product_id:row.id,country,section:row.section,binding,revision:revision+1,evidence:result.evidence,market_digest:result.marketEvidenceDigest,policy_digest:result.policyDigest,updated_by:actor.memberId,updated_at:new Date().toISOString()};const saved=single(await store(Evidence.TABLE,old?{...filter,revision:'eq.'+revision}:{},old?'PATCH':'POST',next));if(!saved||saved.product_id!==row.id||saved.revision!==next.revision||saved.binding!==binding||!Evidence.check(row,saved))throw fail('동시 변경 또는 응답 불일치',409);return reply(200,{ok:true,country,id:row.id,revision:saved.revision,binding,eligible:true});
 }catch(e){const status=[400,401,403,404,405,409].includes(e.statusCode)?e.statusCode:503;return reply(status,{ok:false,error:status===503?'공급 증빙 서비스 연결 실패':e.message});}};}
exports.makeHandler=makeHandler;exports.handler=makeHandler();
