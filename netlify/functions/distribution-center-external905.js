'use strict';
// Independent private ledger. No writes to dcenter_products, publication or marketplace endpoints.
const C=require('./lib/distribution-center-core'),A=require('./lib/distribution-center-access'),Auth=require('./lib/distribution-center-auth'),DB=require('./lib/distribution-center-db-config'),P=require('../../distribution-center/product-policy-core'),crypto=require('node:crypto');
const TABLE='dcenter_external_ledger_v905',channels=['쿠팡','당근','G마켓','옥션','기타'],uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),eq=v=>'eq.'+v;
const response=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private,no-store','Netlify-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
async function db(table,params={},method='GET',body){const {url,key}=DB.resolve();const r=await fetch(url+'/rest/v1/'+table+'?'+new URLSearchParams(params),{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10000)});if(!r.ok)throw C.error(r.status===409?409:503,'외부 판매 원장 DB 연결 확인 필요');return r.json();}
function product(input){const p=C.product(input||{});if(!/^direct:\s*\S.{2,}$/i.test(p.source_ref)||p.details.archive_id)throw C.error(400,'직접 등록 상품과 출처 증빙을 확인하세요.');return p;}
function packet(row,channel){const p=row.product,q=P.quote(p,channel),override=p.details?.channels?.[channel];return {schema:'igdc.external-listing-preparation/1',country:row.country,currency:'KRW',channel,ledger_id:row.id,revision:row.revision,mode:'manual_preparation',transmitted:false,registration_confirmed:false,product:{title:override?.title||p.title,brand:p.brand,description:override?.description||p.description,image_url:p.image_url,images:p.details?.images||[],video:p.details?.video||'',section:p.section,price:q?.price??null,base:q?.base??p.base,tax:p.tax,shipping:p.shipping,stock:p.stock,variants:p.details?.variants||[],notice:p.details?.notice||'',origin:p.details?.origin||'',category:p.details?.categories?.[channel]||null},notice:'수동 등록 참고 자료입니다. 공식 판매처 분류·필수 정보·판매 자격 및 가격 확인이 필요합니다.'};}
function makeHandler({store=db,authenticate=Auth.authenticateMember,scope=A.scope}={}){return async e=>{try{
 const member=await authenticate(e),[grant]=await store('dcenter_grants',{member_id:eq(member.memberId),limit:'1'}),requested=e.headers?.['x-dcenter-country']||e.headers?.['X-DCenter-Country'];
 if(!requested)throw C.error(400,'관리 국가 지정 필요');
 const g=await scope(e,member,grant,requested);if(!['manager','director'].includes(g.role)||g.country!==requested)throw C.error(403,'관리 국가 권한 필요');
 // Current shared editor is KRW/Korean tax only; no cross-market price or channel fallback.
 if(g.country!=='KR')throw C.error(409,'이 국가의 통화·세금 및 현지 판매 채널 연결 검증 전입니다.');
 const country=g.country,where={country:eq(country)},base={country,transmitted:false};
 if(e.httpMethod==='GET'){const offset=Number(e.queryStringParameters?.offset||0);if(!Number.isSafeInteger(offset)||offset<0||offset>1000000)throw C.error(400,'조회 위치 오류');const rows=await store(TABLE,{...where,select:'*',order:'updated_at.desc,id.asc',limit:'51',offset:String(offset)});if(!Array.isArray(rows)||rows.some(r=>r.country!==country))throw C.error(503,'원장 국가 응답 불일치');return response(200,{...base,rows:rows.slice(0,50),more:rows.length>50});}
 if(e.httpMethod!=='POST'||!e.body||e.body.length>100000)throw C.error(400,'요청 오류');let b;try{b=JSON.parse(e.body);}catch{throw C.error(400,'JSON 오류');}
 if(b.confirmCountry!==country)throw C.error(409,'관리 국가 변경');
 if(b.action==='create'){if(!uuid(b.request_id))throw C.error(400,'등록 요청 ID 오류');const p=product(b.product),h=crypto.createHash('sha256').update(JSON.stringify([member.memberId,country,b.request_id])).digest('hex'),id=h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-8'+h.slice(17,20)+'-'+h.slice(20,32);
 const entry={id,country,created_by:member.memberId,product:p,prepared_channels:[],revision:0};try{const [row]=await store(TABLE,{},'POST',entry);if(!row||row.country!==country||row.id!==id)throw C.error(503,'저장 응답 확인 필요');return response(201,{...base,row});}catch(err){if(err.statusCode!==409)throw err;const [row]=await store(TABLE,{...where,id:eq(id),limit:'1'});if(!row||row.created_by!==member.memberId||row.revision!==0||!require('node:util').isDeepStrictEqual(row.product,p))throw C.error(409,'등록 요청 충돌');return response(200,{...base,row});}}
 if(!['edit','prepare','delete'].includes(b.action)||!uuid(b.id)||!Number.isSafeInteger(b.revision)||b.revision<0)throw C.error(400,'상품 작업 오류');
 const [old]=await store(TABLE,{...where,id:eq(b.id),limit:'1'});if(!old||old.country!==country)throw C.error(404,'외부 원장 상품 없음');if(old.revision!==b.revision)throw C.error(409,'상품 변경됨 · 다시 조회하세요.');
 const cas={...where,id:eq(b.id),revision:eq(b.revision)};
 if(b.action==='delete'){const rows=await store(TABLE,cas,'DELETE');if(rows.length!==1)throw C.error(409,'상품 변경됨');return response(200,{...base,deleted:true,id:b.id});}
 let patch;
 if(b.action==='edit')patch={product:C.preserveOriginal(old.product,product(b.product)),prepared_channels:[]};
 else {if(!channels.includes(b.channel))throw C.error(400,'현지 판매처를 선택하세요.');if(P.quote(old.product,b.channel).price<=0||old.product.stock<=0)throw C.error(409,'판매가 및 재고 확인 필요');patch={prepared_channels:[...new Set([...(old.prepared_channels||[]),b.channel])]};}
 const [row]=await store(TABLE,cas,'PATCH',{...patch,revision:b.revision+1,updated_at:new Date().toISOString()});if(!row||row.country!==country||row.id!==b.id||row.revision!==b.revision+1)throw C.error(409,'상품 변경됨 · 다시 조회하세요.');
 return response(200,{...base,row,...(b.action==='prepare'?{packet:packet(row,b.channel)}:{})});
 }catch(err){return response(err.statusCode||500,{error:err.statusCode?err.message:'외부 판매 원장 처리 오류'});}};}
exports.handler=makeHandler();exports.makeHandler=makeHandler;exports.packet=packet;
