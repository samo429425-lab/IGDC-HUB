'use strict';
// Owner-only bounded read: a country overview or a section-specific page.
// No changes to live snapshots, policy, product rows, seller grants or assignments.
const Core=require('./igdc-front-source-policy.v1');
const Center=require('./distribution-center-core');
const Product=require('../../../distribution-center/product-policy-core');
const {safeHttps}=require('./commerce-product-standard.v1');
const LIMIT=200, PAGE=50, BATCH=20;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function invalid(message,statusCode=503){throw Object.assign(Error(message),{statusCode});}
function safeRows(rows,limit){if(!Array.isArray(rows)||rows.length>limit||rows.some(x=>!x||typeof x!=='object'||Array.isArray(x)))invalid('상품 검증 응답 오류');return rows;}
function pageParams(section,after){
 if(section!==undefined&&section!==''&&!Core.keys.includes(section))invalid('섹션 설정 오류',400);
 const s=section||'';
 if(after!==undefined&&after!==''&&(!s||typeof after!=='string'||!uuid.test(after)))invalid('조회 위치 오류',400);
 return {section:s,after:after||'',limit:s?PAGE:LIMIT};
}
function holdsFor(row,grant,country){
 const reasons=[];
 if(row?.details?.front_board178!==undefined&&row.details.front_board178!=='shown')reasons.push('front_match_required');
 if(!grant||grant.member_id!==row.seller_id||!Center.sellerActive(grant,country)||!['seller','manager','director'].includes(grant?.role))reasons.push('seller_inactive');
 if(!Number.isSafeInteger(row.stock)||row.stock<=0||row.stock>1000000)reasons.push('stock_unavailable');
 if(!safeHttps(row.image_url))reasons.push('image_missing');
 if(typeof row.title!=='string'||!row.title.trim()||typeof row.description!=='string'||!row.description.trim())reasons.push('description_missing');
 if(!Number.isSafeInteger(row.base)||row.base<=0||row.base>1000000000||!Number.isSafeInteger(row.shipping)||row.shipping<0||row.shipping>100000000||!['standard','exempt','zero'].includes(row.tax))reasons.push('price_invalid');
 if(country!=='KR')reasons.push('market_tax_not_enabled');
 if(row.tax!=='standard'&&(typeof row.tax_evidence!=='string'||!row.tax_evidence.trim()))reasons.push('tax_evidence_missing');
 if(row.details?.variants?.length)reasons.push('variant_checkout_not_enabled');
 if(typeof row.source_ref!=='string'||!row.source_ref.trim())reasons.push('source_evidence_missing');
 try{
  const q=Product.businessQuote(row,'IGDC');
  if(!q||!q.ready)reasons.push('sourcing_or_profit_unverified');
 }catch{reasons.push('product_details_invalid');}
 return reasons;
}
async function inspect({country,policy,db,registry,section,after}){
 country=Core.country(country);const scope=pageParams(section,after),plan=Core.plan(policy);
 const sections=new Map(plan.filter(x=>!scope.section||x.section===scope.section).map(x=>[x.section,{...x,centerObserved:0,centerEligible:0,centerHeld:0,centerScanComplete:false,holds:{}}]));
 const query={country:'eq.'+country,status:'eq.approved',verification_status:'eq.verified',select:'id,seller_id,country,section,title,description,base,tax,tax_evidence,cost,source_ref,stock,image_url,shipping,details,status,verification_status',order:'id.asc',limit:String(scope.limit+1)};
 if(scope.section)query.section='eq.'+scope.section;
 if(scope.after)query.id='gt.'+scope.after;
 const rows=safeRows(await db('dcenter_products',query),scope.limit+1);
 const complete=rows.length<=scope.limit,sampled=rows.slice(0,scope.limit);let previous=scope.after.toLowerCase();
 for(const r of rows){
  if(r.country!==country||r.status!=='approved'||r.verification_status!=='verified'||typeof r.id!=='string'||!uuid.test(r.id)||r.id.toLowerCase()<=previous||(scope.section&&r.section!==scope.section))invalid('상품 국가·섹션 또는 정렬 ID 불일치');
  previous=r.id.toLowerCase();
 }
 const ids=[...new Set(sampled.map(r=>r.seller_id).filter(x=>typeof x==='string'&&x.length>0&&x.length<=200&&!/[\x00-\x1f]/.test(x)))];
 const grants=new Map();
 const literal=s=>'"'+s.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"';
 for(let i=0;i<ids.length;i+=BATCH*4){
  const chunks=Array.from({length:4},(_,j)=>ids.slice(i+j*BATCH,i+(j+1)*BATCH)).filter(x=>x.length);
  await Promise.all(chunks.map(async chunk=>{
   const list=safeRows(await db('dcenter_grants',{member_id:'in.('+chunk.map(literal).join(',')+')',select:'member_id,role,active,hq_approved,country,additional_countries',limit:String(chunk.length+1)}),chunk.length);
   for(const g of list){if(!chunk.includes(g.member_id)||grants.has(g.member_id))invalid('판매자 권한 응답 불일치');grants.set(g.member_id,g);}
  }));
 }
 let unmapped=0;
 for(const row of sampled){const s=sections.get(row.section);if(!s){unmapped++;continue;}s.centerObserved++;const reasons=holdsFor(row,grants.get(row.seller_id),country);if(reasons.length){s.centerHeld++;for(const reason of reasons)s.holds[reason]=(s.holds[reason]||0)+1;}else s.centerEligible++;}
 // A partial or later page must not claim a full section or zero inventory.
 const fullScan=complete&&!scope.after;
 for(const s of sections.values()){
  s.centerScanComplete=fullScan;
  s.state=s.requestedSource==='hq'?'hq_existing_pipeline_unchanged':!fullScan?'center_partial_scan_review_only':s.centerEligible===0?'center_no_observed_eligible_product':'center_candidates_review_only';
 }
 let hqRegistryCount=null;
 if(!scope.after){const targets=registry().targets;if(!Array.isArray(targets))invalid('공개 등록부 오류');hqRegistryCount=targets.filter(x=>x.kind==='commerce'&&x.eligibleMarkets?.includes(country)).length;}
 return {country,publicationAllowed:false,actualFrontChanged:false,scanComplete:fullScan,pageComplete:complete,scope:scope.section||null,pageLimit:scope.limit,after:scope.after||null,nextAfter:!complete&&scope.section?sampled.at(-1)?.id||null:null,scanned:sampled.length,unmapped,hqRegistryCount,hqRegistryScope:'registered_products_not_slot_counts',sections:[...sections.values()],checkedAt:new Date().toISOString()};
}
module.exports={inspect,LIMIT,PAGE,pageParams,holdsFor};
