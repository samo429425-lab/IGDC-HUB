'use strict';
// Independent source selection contract. Never writes either ledger or a canonical release.
const Policy=require('./igdc-front-source-policy.v1');
const Readiness=require('./igdc-front-source-readiness.v1');
const Center=require('./distribution-center-core');
const {safeHttps}=require('./commerce-product-standard.v1');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const err=(message,statusCode=409)=>Object.assign(Error(message),{statusCode});
function sourceFor(policy,section){if(!Policy.keys.includes(section))throw err('섹션 확인 필요',400);return Policy.plan(policy).find(x=>x.section===section).requestedSource;}
function centerCard(row,grant,country,section){
 if(!row||row.country!==country||row.section!==section||!UUID.test(row.id||'')||row.status!=='approved'||row.verification_status!=='verified'||grant?.member_id!==row.seller_id)return null;
 if(Readiness.holdsFor(row,grant,country).length)return null;
 const image=safeHttps(row.image_url);if(!image)return null;
 const price=Center.price(row.base,row.tax);
 return {id:'center:'+row.id,section,country,title:row.title.trim().slice(0,150),image,price:price.total,shipping:row.shipping,currency:'KRW',path:'/distribution-center/product.html?id='+encodeURIComponent(row.id)+'&country='+country,source:'center',checkoutEnabled:false};
}
function select({country,section,policy,enabled,rows=[],grants=new Map()}){
 country=Policy.country(country);const source=sourceFor(policy,section);
 if(source==='hq')return {country,section,source,state:'hq_existing_canonical_pipeline',cards:[],previewOnly:true};
 if(enabled!==true)return {country,section,source,state:'center_disabled',cards:[],previewOnly:true};
 if(!Array.isArray(rows)||rows.length>51)throw err('상품 조회 범위 오류',503);
 const ids=new Set(),cards=[];let last='',index=0;for(const row of rows){if(!row||row.country!==country||row.section!==section||!UUID.test(row.id||'')||ids.has(row.id)||row.id.toLowerCase()<=last)throw err('상품 범위·정렬 불일치',503);ids.add(row.id);last=row.id.toLowerCase();if(index++>=50)continue;const card=centerCard(row,grants.get(row.seller_id),country,section);if(card)cards.push(card);}
 return {country,section,source,state:cards.length?'center_verified_preview':'center_no_eligible_in_page',cards,previewOnly:true,scanned:rows.length};
}
module.exports={sourceFor,centerCard,select};
