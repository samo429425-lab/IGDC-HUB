'use strict';
// Public reads/requests use the same country activation policy as seller access.
// Administrative recovery is deliberately separate. Missing configuration is not authorization.
const Core=require('./distribution-center-core');
const Activation=require('./igdc-center-activation.v1');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function assertProduct(row,expectedId,expectedCountry){
 if(!row||!uuid.test(expectedId||'')||typeof row.id!=='string'||row.id.toLowerCase()!==expectedId.toLowerCase()||!Core.countries.has(row.country)||row.country==='KP'||row.status!=='approved'||row.verification_status!=='verified'||typeof row.seller_id!=='string'||!row.seller_id||expectedCountry!==undefined&&expectedCountry!==row.country)throw Core.error(404,'공개 상품 없음');
 // The existing price engine is KRW/Korean VAT only. Do not present that as another country's price.
 if(row.country!=='KR')throw Core.error(409,'해당 국가의 판매 가격 정책 확인 필요');
 return row;
}
async function requireMarket(country,db=Activation.store){
 if(!Core.countries.has(country)||country==='KP')throw Core.error(404,'공개 상품 없음');
 const rows=await Activation.read([country],db);
 if(rows.get(country)?.enabled===false)throw Core.error(404,'해당 국가의 유통센터 운영이 중지되었습니다.');
}
function sellerGrant(rows){if(!Array.isArray(rows)||rows.length>1)throw Core.error(503,'판매자 권한 응답 불일치');return rows[0];}
function assertSeller(row,grant){if(!grant||grant.member_id!==row.seller_id||!['seller','manager','director'].includes(grant.role)||!Core.sellerActive(grant,row.country))throw Core.error(404,'공개 상품 없음');}
async function requireProduct({row,id,country,grant,activationDb}){assertProduct(row,id,country);assertSeller(row,grant);await requireMarket(row.country,activationDb);return row;}
// One public read/price boundary for details, cart and order preparation.
async function readProduct(db,id,country){
 if(!uuid.test(id||''))throw Core.error(400,'상품 ID 오류');
 const eq=x=>'eq.'+x,rows=await db('dcenter_products',{id:eq(id),status:'eq.approved',verification_status:'eq.verified',select:'id,seller_id,title,description,brand,section,base,tax,stock,shipping,image_url,country,details,status,verification_status',limit:'1'});
 const row=rows[0];if(!row)throw Core.error(404,'판매 상품 없음');
 const grant=sellerGrant(await db('dcenter_grants',{member_id:eq(row.seller_id),limit:'2'}));
 await requireProduct({row,id,country,grant,activationDb:params=>db('igdc_center_activation_v1',params)});
 const details=row.details,Standard=require('./commerce-product-standard.v1'),Options=require('./distribution-center-option-public.v1'),Inventory=require('./distribution-center-inventory107');
 const publicRow=Object.fromEntries(['id','title','description','brand','section','base','tax','stock','shipping','image_url','country'].map(k=>[k,row[k]])),guard=Inventory.guard(row);
 return {...publicRow,...(guard?{inventory_guard:guard}:{}),specifications:{origin:typeof details?.origin==='string'?details.origin.slice(0,100):'',notice:typeof details?.notice==='string'?details.notice.slice(0,2000):''},media:Standard.sellerMedia(details),option_display:Options.publicOptions(details),...Core.price(row.base,row.tax)};
}
module.exports={assertProduct,assertSeller,requireMarket,requireProduct,sellerGrant,readProduct};
