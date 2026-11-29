'use strict';
// No publication, order or settlement side effects. Recompute every quote on the server.
const config=require('./lib/distribution-center-db-config');
const scope=require('./lib/igdc-global-quote-scope.v1');
const engine=require('../../distribution-center/global-quote-evidence.v1');
const crypto=require('node:crypto');
const error=(statusCode,message)=>Object.assign(Error(message),{statusCode});
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private,no-store','Netlify-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
const table='igdc_global_quote_drafts_v1';
const channelKey=v=>{if(typeof v!=='string'||!v.trim()||v.trim().length>120||/[\u0000-\u001f\u007f]/.test(v))throw error(400,'판매 채널 선택 필요');const k=v.normalize('NFKC').trim().toLowerCase();if(!k||k.length>120)throw error(400,'판매 채널 선택 필요');return k;};
async function store(name,params={},method='GET',body,prefer='return=representation'){
 if(![table,'dcenter_grants','dcenter_products'].includes(name))throw error(500,'Invalid store');
 const {url,key}=config.resolve();const r=await fetch(`${url}/rest/v1/${name}?${new URLSearchParams(params)}`,{method,headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json',Prefer:prefer},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(5000)});if(!r.ok)throw error(r.status===409?409:503,'가격 검토 저장소 연결 실패');return r.json();
}
const quoteKey=(ctx,channel)=>crypto.createHash('sha256').update(JSON.stringify([ctx.kind,ctx.id,ctx.country,ctx.memberId,channel])).digest('hex');
function sameScope(row,ctx){return !!row&&row.kind===ctx.kind&&row.product_id===ctx.id&&row.market===ctx.country&&row.member_id===ctx.memberId;}
function currentRow(row,ctx,channel){return sameScope(row,ctx)&&row.channel===channel&&row.id===quoteKey(ctx,channel)&&Number.isSafeInteger(row.revision)&&row.revision>0;}
function validRows(rows,limit){if(!Array.isArray(rows)||rows.length>limit)throw error(503,'가격 검토 저장소 응답 오류');return rows;}
function makeHandler(deps={}){const db=deps.db||store,resolve=deps.resolve||scope.resolve;return async e=>{try{
 let b=e.queryStringParameters||{};if(e.httpMethod==='POST'){if(typeof e.body!=='string'||e.body.length>30000)throw error(400,'요청 크기 오류');try{b=JSON.parse(e.body);}catch{throw error(400,'JSON 오류');}}else if(e.httpMethod!=='GET')return reply(405,{error:'Method not allowed'});
 if(!b||typeof b!=='object'||Array.isArray(b))throw error(400,'요청 오류');
 const ctx=await resolve(e,b,db);
 if(e.httpMethod==='GET'&&b.action==='list'){
  const rows=validRows(await db(table,{kind:'eq.'+ctx.kind,product_id:'eq.'+ctx.id,market:'eq.'+ctx.country,member_id:'eq.'+ctx.memberId,select:'id,kind,product_id,market,member_id,channel,revision,binding,input,result,updated_at',order:'updated_at.desc',limit:'51'}),51);
  if(rows.some(r=>!sameScope(r,ctx)))throw error(503,'가격 검토 저장 범위 불일치');
  const seen=new Set();const active=rows.slice(0,50).filter(r=>r.channel!==null&&r.channel!==undefined);
  if(active.some(r=>!currentRow(r,ctx,r.channel)||seen.has(r.channel)||(seen.add(r.channel),false)))throw error(503,'가격 검토 저장 식별자 불일치');
  return reply(200,{title:ctx.title,truncated:rows.length>50,drafts:active.map(r=>{let result=null;try{if(r.binding===ctx.binding&&r.input.country===ctx.country&&ctx.currencies.includes(r.input.currency)&&channelKey(r.input.channel)===r.channel)result=engine.preview(r.input);}catch{}return {channel:r.channel,stale:!result,result,updated_at:r.updated_at};})});
 }
 if(e.httpMethod==='GET'&&b.action!==undefined&&b.action!=='read')throw error(400,'지원하지 않는 요청');
 const channel=channelKey(b.channel);const key=quoteKey(ctx,channel);
 const filters={id:'eq.'+key,kind:'eq.'+ctx.kind,product_id:'eq.'+ctx.id,market:'eq.'+ctx.country,member_id:'eq.'+ctx.memberId,channel:'eq.'+channel};
 const [old]=validRows(await db(table,{...filters,limit:'2'}),1);
 if(old&&!currentRow(old,ctx,channel))throw error(503,'가격 검토 저장 식별자 불일치');
 if(e.httpMethod==='GET'){let result=null;if(old)try{if(old.binding===ctx.binding&&old.input.country===ctx.country&&ctx.currencies.includes(old.input.currency)&&channelKey(old.input.channel)===channel)result=engine.preview(old.input);}catch{}return reply(200,{title:ctx.title,currencies:ctx.currencies,draft:old?{revision:old.revision,stale:!result,input:old.input,result,updated_at:old.updated_at}:null});}
 if(b.action!=='save'||!b.input||b.input.country!==ctx.country||!ctx.currencies.includes(b.input.currency)||channelKey(b.input.channel)!==channel)throw error(400,'상품과 가격 정책 국가·통화·채널 불일치');
 if(!Number.isSafeInteger(b.revision)||b.revision<0||b.revision>=2147483646||b.revision!==(old?.revision||0))throw error(409,'가격 검토본 변경됨: 다시 불러오세요');
 let result;try{result=engine.preview(b.input);}catch(err){throw error(400,err.message);}
 const revision=(old?.revision||0)+1;
 const payload={id:key,kind:ctx.kind,product_id:ctx.id,market:ctx.country,channel,member_id:ctx.memberId,binding:ctx.binding,revision,input:b.input,result,updated_at:new Date().toISOString()};
 const rows=old?await db(table,{...filters,revision:'eq.'+old.revision},'PATCH',payload):await db(table,{},'POST',payload);
 if(!Array.isArray(rows)||rows.length!==1||!currentRow(rows[0],ctx,channel)||rows[0].revision!==revision||rows[0].binding!==ctx.binding)throw error(409,'동시 저장 또는 저장 확인 실패');return reply(200,{ok:true,revision,result});
 }catch(err){return reply(err.statusCode||503,{error:err.statusCode?err.message:'공통 가격 검토 서비스 연결 실패'});}};}
exports.makeHandler=makeHandler;exports.handler=makeHandler();
