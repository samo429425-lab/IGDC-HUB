'use strict';
const auth=require('./lib/distribution-center-auth');
const config=require('./lib/distribution-center-db-config');
const research=require('./lib/igdc-global-tax-research.v1');
const crypto=require('node:crypto');
const fail=(statusCode,message)=>Object.assign(Error(message),{statusCode});
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
const table='igdc_global_tax_research_v1';
async function store(params={},method='GET',body){const {url,key}=config.resolve();const r=await fetch(`${url}/rest/v1/${table}?${new URLSearchParams(params)}`,{method,headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json',Prefer:'return=representation'},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(5000)});if(!r.ok)throw fail(r.status===409?409:503,'AI 조사 기록 저장소 연결 실패');return r.json();}
function makeHandler(deps={}){const db=deps.db||store,owner=deps.owner||auth.requireOwner,run=deps.run||research.run,cfg=deps.config||research.config;return async e=>{try{
 if(e.httpMethod!=='POST')return reply(405,{error:'POST required'});if(typeof e.body!=='string'||e.body.length>8000)throw fail(400,'요청 크기 오류');let b;try{b=JSON.parse(e.body);}catch{throw fail(400,'JSON 오류');}
 if(!b||!['read','research'].includes(b.action))throw fail(400,'지원하지 않는 동작');
 const m=await owner(e);if(!m?.memberId)throw fail(403,'본사 오너 전용');const scope=research.request(b),day=new Date().toISOString().slice(0,10),id=crypto.createHash('sha256').update(scope.country+'|'+day).digest('hex');
 if(b.action==='read'){const rows=await db({id:'eq.'+id,limit:'1'});const old=rows[0];if(!old||old.status!=='complete'||!old.result)throw fail(404,'오늘 완료된 조사 기록 없음');if(Object.keys(scope).some(k=>old.scope?.[k]!==scope[k]))throw fail(409,'저장된 조사 거래 범위가 다릅니다');return reply(200,old.result);}
 const c=cfg(scope.country);
 // Atomic unique reservation: once per market per UTC day. A failed or uncertain call counts too.
 const row={id,market:scope.country,utc_day:day,member_id:m.memberId,scope,status:'reserved'};
 const reserved=await db({},'POST',row);if(reserved.length!==1)throw fail(409,'오늘 해당 국가 AI 조사 한도 사용됨');
 try{const result=await run(scope,c);const saved=await db({id:'eq.'+id,status:'eq.reserved'},'PATCH',{status:'complete',result,updated_at:new Date().toISOString()});if(saved.length!==1)throw fail(409,'AI 조사 기록 저장 실패');return reply(200,result);}catch(err){try{await db({id:'eq.'+id,status:'eq.reserved'},'PATCH',{status:'failed',updated_at:new Date().toISOString()});}catch{}throw err;}
 }catch(err){return reply(err.statusCode||503,{error:err.statusCode?err.message:'AI 조사 연결 실패'});}};}
exports.handler=makeHandler();exports.makeHandler=makeHandler;
