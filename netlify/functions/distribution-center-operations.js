'use strict';
const CenterDB=require('./lib/distribution-center-db-config');
const access=require('./lib/distribution-center-access');
const Public=require('./lib/igdc-center-public-access.v1');
const Options=require('./lib/distribution-center-option-public.v1');
const Inventory107=require('./lib/distribution-center-inventory107');
const {authenticateMember}=require('./lib/distribution-center-auth');
const c=require('./lib/distribution-center-core');
const crypto=require('crypto');
const response=(statusCode,data)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private,no-store','Netlify-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(data)});
function config(){const {url,key}=CenterDB.resolve();return {url:url.replace(/\/$/,''),key};}
async function request(path,method='GET',body,extra={}){const {url,key}=config();const r=await fetch(url+path,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation',...extra},body:body===undefined?undefined:Buffer.isBuffer(body)?body:JSON.stringify(body),signal:AbortSignal.timeout(10000),redirect:'error'});if(!r.ok)throw c.error(r.status===409?409: r.status===400?400:503,'저장 요청 실패');return r.json();}
const db=(table,q={},method='GET',body)=>request('/rest/v1/'+table+'?'+new URLSearchParams(q),method,body);
const eq=x=>'eq.'+x;
function id(x){if(typeof x!=='string'||!(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x)))throw c.error(400,'ID 오류');return x.toLowerCase();}
function str(x,max){if(typeof x!=='string'||!x.trim()||x.length>max)throw c.error(400,'내용을 확인하세요');return x.trim();}
function imageType(b){if(b.length<12)return null;if(b[0]===255&&b[1]===216&&b[2]===255)return 'jpeg';if(b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'png';if(b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP')return 'webp';return null;}
function videoType(b){if(b.length<16)return null;if(b.toString('ascii',4,8)==='ftyp'&&b.readUInt32BE(0)>=16&&b.readUInt32BE(0)<=b.length&&['isom','iso2','mp41','mp42','avc1','M4V ','iso5','iso6','dash'].includes(b.toString('ascii',8,12)))return {ext:'mp4',mime:'video/mp4'};if(b.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]))&&b.subarray(0,256).includes(Buffer.from([0x42,0x82,0x84,0x77,0x65,0x62,0x6d])))return {ext:'webm',mime:'video/webm'};return null;}
exports.videoType=videoType;
async function grant(m,e){const [g]=await db('dcenter_grants',{member_id:eq(m.memberId),limit:'1'});return await access.scope(e,m,g,e.headers?.['x-dcenter-country']||e.headers?.['X-DCenter-Country']);}
exports.handler=async e=>{try{const method=e.httpMethod,q=e.queryStringParameters||{};if(!['GET','POST'].includes(method))throw c.error(405,'지원하지 않는 요청');const token=(e.headers?.authorization||e.headers?.Authorization||'').split(' ')[1]||'';let claims;try{claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url'));}catch{throw c.error(401,'로그인 필요');}if(!Number.isFinite(claims.exp)||claims.exp<=Date.now()/1000)throw c.error(401,'로그인 만료');const m=await authenticateMember(e);if(method==='GET'){if(q.view==='buyer')return response(200,{orders:await db('dcenter_orders',{buyer_id:eq(m.memberId),order:'created_at.desc',limit:'100'}),questions:await db('dcenter_questions',{buyer_id:eq(m.memberId),order:'created_at.desc',limit:'100'})});const g=await grant(m,e);const filters={order:'created_at.desc',limit:'100'};filters.country=eq(g.country);if(g.role==='seller')filters.seller_id=eq(m.memberId);return response(200,{orders:await db('dcenter_orders',filters),questions:await db('dcenter_questions',filters)});}
if(!e.body||e.body.length>3000000)throw c.error(400,'요청 크기 오류');let b;try{b=JSON.parse(e.body);}catch{throw c.error(400,'JSON 오류');}if(!b||typeof b!=='object'||Array.isArray(b))throw c.error(400,'요청 오류');
// Checkout preparation is buyer-scoped; existing test order action and seller access remain unchanged.
const Checkout226=require('./lib/distribution-center-checkout226');
if(Checkout226.actions.has(b.action)){
 if(e.body.length>25000)throw c.error(400,'주문 준비 요청 크기 오류');
 return response(200,await Checkout226.handle({body:b,member:m,db,readProduct:id=>Public.readProduct(db,id,'KR')}));
}
if(b.action==='order'){if(!Array.isArray(b.items)||b.items.length<1||b.items.length>30)throw c.error(400,'상품 목록 오류');const seen=new Set();const items=b.items.map(x=>{if(!x||typeof x!=='object'||Array.isArray(x))throw c.error(400,'상품 목록 오류');if(Object.keys(x).some(k=>!['id','quantity'].includes(k)))throw c.error(400,'옵션 주문 미연결');const product_id=id(x.id);if(seen.has(product_id)||!Number.isSafeInteger(x.quantity)||x.quantity<1||x.quantity>99)throw c.error(400,'수량 오류');seen.add(product_id);return {product_id,quantity:x.quantity};});const requestId=id(b.request_id);
// Extra read-only guard for legacy approved option rows. Existing transactional SQL remains authoritative.
const optionRows=await db('dcenter_products',{id:'in.('+items.map(x=>x.product_id).join(',')+')',select:'id,country,details',limit:'30'});if(!Array.isArray(optionRows)||optionRows.length!==items.length||items.some(x=>!optionRows.some(p=>p.id===x.product_id))||optionRows.some(p=>Options.publicOptions(p.details).state!=='standard'))throw c.error(409,'옵션별 주문 연결 확인 필요');
if(optionRows.some(p=>Inventory107.guard(p)))throw c.error(409,'공통 재고 연동 미검증: 주문 보류');
// Existing RPC retains its idempotency and transactional stock behavior. Require installed guard.
if(await request('/rest/v1/rpc/igdc_center_order_guard_ready_v12','POST',{})!==true)throw c.error(503,'주문 보호 SQL 확인 필요');
return response(201,await request('/rest/v1/rpc/dcenter_create_order_requests','POST',{p_buyer:m.memberId,p_request:requestId,p_items:items}));}
if(b.action==='question'){const [p]=await db('dcenter_products',{id:eq(id(b.product_id)),status:'eq.approved',verification_status:'eq.verified',limit:'1'});if(!p)throw c.error(404,'상품 없음');const sellerGrant=Public.sellerGrant(await db('dcenter_grants',{member_id:eq(p.seller_id),limit:'2'}));await Public.requireProduct({row:p,id:b.product_id,grant:sellerGrant,activationDb:params=>db('igdc_center_activation_v1',params)});return response(201,(await db('dcenter_questions',{},'POST',{product_id:p.id,buyer_id:m.memberId,seller_id:p.seller_id,country:p.country,question:str(b.question,2000)}))[0]);}
const g=await grant(m,e);if(b.action==='upload_video'){
 // Bounded upload for short clips; existing image storage remains unchanged.
 if(typeof b.data!=='string'||b.data.length>2800000||!(/^[A-Za-z0-9+/]+={0,2}$/).test(b.data))throw c.error(400,'영상 데이터 오류');
 const bytes=Buffer.from(b.data,'base64');const type=videoType(bytes);if(!type||bytes.length>2000000)throw c.error(400,'MP4/WebM 2MB 이하만 허용');
 const path=crypto.randomUUID()+'.'+type.ext;try{await request('/storage/v1/object/dcenter-videos/'+path,'POST',bytes,{'Content-Type':type.mime,'x-upsert':'false'});}catch(err){throw c.error(err.statusCode===409?409:503,'영상 저장 실패 · dcenter-videos 저장 공간 설정 및 용량 확인');}
 return response(201,{url:config().url+'/storage/v1/object/public/dcenter-videos/'+path});
 }if(b.action==='upload'){if(typeof b.data!=='string'||b.data.length>2800000||!(/^[A-Za-z0-9+/]+={0,2}$/).test(b.data))throw c.error(400,'이미지 오류');const bytes=Buffer.from(b.data,'base64'),type=imageType(bytes);if(!type||bytes.length>2000000)throw c.error(400,'JPEG/PNG/WebP 2MB 이하만 허용');const path=crypto.randomUUID()+'.'+type;await request('/storage/v1/object/dcenter-images/'+path,'POST',bytes,{'Content-Type':'image/'+type,'x-upsert':'false'});return response(201,{url:config().url+'/storage/v1/object/public/dcenter-images/'+path});}
if(b.action==='answer'){const [row]=await db('dcenter_questions',{id:eq(id(b.id)),limit:'1'});if(!row||!c.allowed(g,m,row))throw c.error(404,'문의 없음');const [updated]=await db('dcenter_questions',{id:eq(row.id),answered_at:'is.null'},'PATCH',{answer:str(b.answer,4000),answered_at:new Date().toISOString()});if(!updated)throw c.error(409,'이미 답변 완료');return response(200,updated);}
throw c.error(400,'지원하지 않는 작업');}catch(err){return response(err.statusCode||500,{error:err.statusCode?err.message:'유통센터 처리 오류'});}};
exports.imageType=imageType;
