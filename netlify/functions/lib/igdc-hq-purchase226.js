'use strict';
// An explicit HQ-to-sale binding only. The HQ research ledger and the approved
// sale record stay independent; existing sale ID/stock/pricing is authoritative.
const {safeHttps}=require('./commerce-product-standard.v1');
const core=require('./igdc-product-page-core.v1');
const crypto=require('node:crypto');
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const norm=v=>String(v||'').normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase();
const digest=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
async function resolve(record,market,id,store,publicRead){
 if(market!=='KR'||!uuid(id))throw core.error(400,'한국 판매 승인 상품 ID 확인 필요');
 const rows=await store('dcenter_products',{id:'eq.'+id.toLowerCase(),country:'eq.KR',status:'eq.approved',verification_status:'eq.verified',select:'id,country,title,brand,source_ref,seller_id,details',limit:'2'});
 if(!Array.isArray(rows)||rows.length!==1)throw core.error(409,'승인된 판매 상품 확인 필요');
 const p=rows[0],source=safeHttps(String(p.source_ref||'').replace(/^direct:\s*/i,''));
 if(p.id!==id.toLowerCase()||p.country!==market||!source||source!==safeHttps(record.sourceUrl)||!norm(record.title)||norm(record.title)!==norm(p.title)||record.brand&&norm(record.brand)!==norm(p.brand)||record.model&&norm(record.model)!==norm(p.details?.sku||p.details?.model)||typeof p.seller_id!=='string'||!p.seller_id)throw core.error(409,'원본 주소·상품명·브랜드·모델 또는 판매 책임 불일치');
 const offer=await publicRead(p.id);
 if(offer?.id!==p.id||offer.country!==market||norm(offer.title)!==norm(p.title)||!Number.isSafeInteger(offer.stock)||offer.stock<=0||offer.inventory_guard?.purchase_allowed===false||offer.option_display?.state!=='standard'||![offer.base,offer.tax_amount,offer.total,offer.shipping].every(n=>Number.isSafeInteger(n)&&n>=0)||offer.total<1||offer.base+offer.tax_amount!==offer.total)throw core.error(409,'판매가격·옵션·재고·공개 승인 확인 필요');
 const binding={id:p.id,proof:digest([core.identity(record,market),p.id,p.seller_id,source,norm(p.title),norm(p.brand),norm(p.details?.sku||p.details?.model)])};
 const purchase={id:p.id,country:market,title:offer.title,currency:'KRW',price:offer.total,shipping:offer.shipping,stock:Math.min(99,offer.stock),mode:'preparation_only',payment_allowed:false};return {binding,purchase};
}
async function read(record,market,plan,store,publicRead){
 const b=plan?.public_quote?.purchase226;if(!b||!uuid(b.id)||typeof b.proof!=='string'||!core.publicPlan(record,market,plan))return null;
 try{const d=await resolve(record,market,b.id,store,publicRead);return d.binding.proof===b.proof?d.purchase:null;}catch{return null;}
}
module.exports={resolve,read};
