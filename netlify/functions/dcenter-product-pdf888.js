'use strict';
const crypto=require('crypto');
const DB=require('./lib/distribution-center-db-config');
const {authenticateMember}=require('./lib/distribution-center-auth');
const access=require('./lib/distribution-center-access');
const C=require('./lib/distribution-center-core');
const {direct}=require('./lib/dcenter-direct888');
const TABLE='dcenter_product_pdf888',BUCKET='dcenter-product-pdfs',MAX=2000000;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const eq=x=>'eq.'+x;
const error=C.error;
const headers={'Cache-Control':'private,no-store','Netlify-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const reply=(statusCode,data)=>({statusCode,headers:{...headers,'Content-Type':'application/json; charset=utf-8'},body:JSON.stringify(data)});
function pdf(data){
 if(typeof data!=='string'||data.length>Math.ceil(MAX/3)*4||data.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))throw error(400,'PDF 데이터 오류');
 const bytes=Buffer.from(data,'base64');
 if(bytes.toString('base64')!==data||bytes.length<16||bytes.length>MAX||!/^%PDF-1\.[0-9]|^%PDF-2\.0/.test(bytes.subarray(0,8).toString('ascii'))||!bytes.subarray(-1024).toString('ascii').trimEnd().endsWith('%%EOF'))throw error(400,'2MB 이하 정상 PDF만 첨부할 수 있습니다.');
 return bytes;
}
function filename(x){if(typeof x!=='string'||x.length>150||!x.trim()||/[\x00-\x1f\x7f/\\]/.test(x)||! /\.pdf$/i.test(x))throw error(400,'PDF 파일명 오류');return x.trim();}
function objectPath(product,path){if(!uuid(product)||typeof path!=='string'||!path.startsWith(product+'/')||!uuid(path.slice(product.length+1,-4))||!path.endsWith('.pdf'))throw error(503,'첨부 자료 주소 불일치');return path;}
function service({url,key}){
 const base=url.replace(/\/$/,'');
 return async(path,method='GET',body,extra={})=>{
  const r=await fetch(base+path,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation',...extra},body:body===undefined?undefined:Buffer.isBuffer(body)?body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw error(r.status===409?409:503,'PDF 저장소 또는 원장 요청 실패');
  return r;
 };
}
async function handle(e,{request,member,g}){
 const db=async(table,q={},method='GET',body)=> (await request('/rest/v1/'+table+'?'+new URLSearchParams(q),method,body)).json();
 const method=e.httpMethod,q=e.queryStringParameters||{};
 if(!['GET','POST'].includes(method))throw error(405,'요청 방식 오류');
 let b=q;if(method==='POST'){if(!e.body||e.body.length>2800000)throw error(400,'첨부 크기 오류');try{b=JSON.parse(e.body);}catch{throw error(400,'JSON 오류');}}
 if(!b||!uuid(b.id))throw error(400,'상품 ID 오류');
 const lookup=async()=>{const rows=await db('dcenter_products',{id:eq(b.id),country:eq(g.country),limit:'2'});const row=rows[0];if(rows.length!==1||!C.allowed(g,member,row)||!direct(row))throw error(404,'직접 등록 상품 없음');return row;};
 const row=await lookup();
 const rows=await db(TABLE,{product_id:eq(row.id),limit:'2'});if(rows.length>1)throw error(503,'첨부 원장 중복');const old=rows[0];
 const metadata=x=>x?{name:x.filename,size:x.byte_size,revision:x.revision,updated_at:x.updated_at}:null;
 if(method==='GET'){
  if(!q.download)return reply(200,{pdf:metadata(old)});
  if(!old)throw error(404,'첨부 자료 없음');
  const path=objectPath(row.id,old.object_path);
  const r=await request('/storage/v1/object/authenticated/'+BUCKET+'/'+path);
  const bytes=Buffer.from(await r.arrayBuffer());if(bytes.length!==old.byte_size||bytes.length>MAX)throw error(503,'첨부 파일 크기 불일치');
  return {statusCode:200,headers:{...headers,'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="product.pdf"','Content-Security-Policy':"sandbox; default-src 'none'"},isBase64Encoded:true,body:bytes.toString('base64')};
 }
 if(!['draft','withdrawn'].includes(row.status)||b.revision!==row.revision||!Number.isSafeInteger(b.revision)||b.attachment_revision!==(old?.revision??null))throw error(409,'상품 또는 첨부 버전 변경 · 다시 조회하세요.');
 if(b.action==='detach'){
  if(!old||b.confirm!==true)throw error(409,'첨부 삭제 확인 필요');
  const path=objectPath(row.id,old.object_path);
  const removed=await db(TABLE,{product_id:eq(row.id),revision:eq(old.revision)},'DELETE');
  if(removed.length!==1||removed[0].object_path!==path)throw error(409,'첨부 삭제 결과 미확인 · 재조회 필요');
  let storageRemoved=true;try{await request('/storage/v1/object/'+BUCKET+'/'+path,'DELETE');}catch{storageRemoved=false;}
  return reply(200,{pdf:null,storageRemoved});
 }
 const bytes=pdf(b.data),name=filename(b.name),path=objectPath(row.id,row.id+'/'+crypto.randomUUID()+'.pdf');
 const storage='/storage/v1/object/'+BUCKET+'/'+path;
 await request(storage,'POST',bytes,{'Content-Type':'application/pdf','x-upsert':'false'});
 let record;
 try{
  const now=await lookup();if(now.revision!==row.revision||now.status!==row.status)throw error(409,'상품 변경 · 재조회 필요');
  const data={product_id:row.id,object_path:path,filename:name,byte_size:bytes.length,revision:(old?.revision??-1)+1,updated_at:new Date().toISOString()};
  const out=await db(TABLE,old?{product_id:eq(row.id),revision:eq(old.revision)}:{},old?'PATCH':'POST',data);
  if(out.length!==1||out[0].object_path!==path||out[0].revision!==data.revision)throw error(409,'첨부 동시 변경 · 재조회 필요');
  record=out[0];
 }catch(err){
  // Ambiguous DB responses are reconciled before removing anything. Never delete a possibly linked object.
  try{const check=await db(TABLE,{product_id:eq(row.id),limit:'2'});if(check.length===1&&check[0].object_path===path)record=check[0];else if(check.length<=1)await request(storage,'DELETE');}catch{}
  if(!record)throw err;
 }
 if(old)try{await request('/storage/v1/object/'+BUCKET+'/'+objectPath(row.id,old.object_path),'DELETE');}catch{}
 return reply(201,{pdf:metadata(record)});
}
exports.handler=async e=>{try{
 const member=await authenticateMember(e),request=service(DB.resolve());
 const grants=await (await request('/rest/v1/dcenter_grants?'+new URLSearchParams({member_id:eq(member.memberId),limit:'1'}))).json();
 const g=await access.scope(e,member,grants[0],e.headers?.['x-dcenter-country']||e.headers?.['X-DCenter-Country']);
 return await handle(e,{request,member,g});
 }catch(err){return reply(err.statusCode||500,{error:err.statusCode?err.message:'PDF 처리 오류'});}};
exports._test={pdf,filename,objectPath,handle};
