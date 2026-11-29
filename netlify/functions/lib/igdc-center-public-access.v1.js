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
module.exports={assertProduct,assertSeller,requireMarket,requireProduct,sellerGrant};
