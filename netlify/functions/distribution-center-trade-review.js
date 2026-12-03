'use strict';
// Existing product lookup for authenticated, country-scoped review. No writes / payment / ordering.
const DB=require('./lib/distribution-center-db-config');
const access=require('./lib/distribution-center-access');
const auth=require('./lib/distribution-center-auth');
const C=require('./lib/distribution-center-core');
const Public=require('./lib/igdc-center-public-access.v1');
const Review=require('../../distribution-center/wholesale74-core');
const response=(statusCode,data)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify({schema:'igdc.trade-catalog-review/1',read_only:true,...data})});
async function db(table,params){const {url,key}=DB.resolve();const r=await fetch(url+'/rest/v1/'+table+'?'+new URLSearchParams(params),{method:'GET',headers:{apikey:key,Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(8000)});if(!r.ok)throw C.error(503,'db_read_failed');const data=await r.json();if(!Array.isArray(data))throw C.error(503,'db_response_invalid');return data;}
const eq=x=>'eq.'+x;
function makeHandler({read=db,authenticate=auth.authenticateMember,scope=access.scope,requireProduct=Public.requireProduct}={}){return async e=>{let stage='request';try{
 if(e.httpMethod!=='GET')return response(405,{stage,code:'method_not_allowed'});const id=e.queryStringParameters?.id;if(!Review.uuid(id))return response(400,{stage,code:'product_id_invalid'});
 stage='authorization';const m=await authenticate(e);const [grant]=await read('dcenter_grants',{member_id:eq(m.memberId),limit:'1'});const g=await scope(e,m,grant,e.headers?.['x-dcenter-country']||e.headers?.['X-DCenter-Country']);if(g.country!=='KR')return response(403,{stage,code:'kr_scope_required'});
 stage='product_lookup';const rows=await read('dcenter_products',{id:eq(id.toLowerCase()),country:eq(g.country),...(g.role==='seller'?{seller_id:eq(m.memberId)}:{}),limit:'2',select:'id,country,seller_id,brand,supplier,source_ref,base,tax,stock,shipping,details,status,verification_status,revision'});if(rows.length!==1||!C.allowed(g,m,rows[0])||rows[0].id.toLowerCase()!==id.toLowerCase())return response(404,{stage,code:'authorized_product_not_found'});const row=rows[0];
 stage='publication';let pub='not_public';try{const sg=Public.sellerGrant(await read('dcenter_grants',{member_id:eq(row.seller_id),limit:'2'}));await requireProduct({row,id,country:g.country,grant:sg,activationDb:p=>read('igdc_center_activation_v1',p)});pub='publication_gate_verified';}catch(err){pub=err.statusCode===404?'not_public':'publication_unverified';}
 const price=C.price(row.base,row.tax);return response(200,{stage,code:'catalog_read',row:{id:row.id,country:row.country,brand:row.brand,supplier:row.supplier,source_ref:row.source_ref,sku:row.details?.sku||'',barcode:row.details?.barcode||'',variant_count:Array.isArray(row.details?.variants)?row.details.variants.length:-1,stock:row.stock,tax:row.tax,shipping:row.shipping,total:price.total+row.shipping,revision:row.revision,public_status:pub}});
 }catch(err){return response(err.statusCode||503,{stage,code:stage==='authorization'?'access_denied_or_unavailable':'catalog_read_failed'});}};}
exports.makeHandler=makeHandler;exports.handler=makeHandler();
