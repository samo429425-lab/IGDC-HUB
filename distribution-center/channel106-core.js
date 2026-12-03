'use strict';
(function(root){
 const natural=n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000;
 const token=v=>typeof v==='string'&&v.trim()!==''&&v.length<=150?v.trim():'';
 // A read observation is not an order, reservation, inventory write or proof of synchronization.
 function observe(local,remote,inventory){
  const out={state:'unmatched',local_id:local?.id,local_revision:local?.revision,channel:'coupang',local_stock:null,remote_stock:null,remote_on_sale:null,shared_stock_verified:false,write_performed:false,oversell_guard:'not_verified'};
  if(!local||!remote||!inventory||!Array.isArray(remote.items)||remote.seller_product_id!==inventory.seller_product_id||!natural(inventory.stock)||typeof inventory.on_sale!=='boolean')return out;
  const variants=local.details?.variants;if(variants!=null&&!Array.isArray(variants)||remote.items.some(x=>!x||typeof x!=='object')||remote.items.filter(x=>x.vendor_item_id===inventory.vendor_item_id).length!==1)return out;const options=Array.isArray(variants)&&variants.length?variants:[{sku:local.details?.sku,barcode:local.details?.barcode,stock:local.stock,enabled:true}];
  const matches=[];for(const option of options){const sku=token(option?.sku),barcode=token(option?.barcode);if(!sku&&!barcode)continue;const hits=remote.items.filter(x=>(sku?token(x.sku)===sku:true)&&(barcode?token(x.barcode)===barcode:true));if(hits.length===1&&hits[0].vendor_item_id===inventory.vendor_item_id)matches.push(option);}
  if(matches.length!==1||!natural(matches[0].stock)||typeof matches[0].enabled!=='boolean')return out;
  const opt=matches[0];const state=!inventory.on_sale?'stopped':inventory.stock===0?'sold_out':'on_sale';const diff=inventory.stock-opt.stock;
  return {...out,state,option_scoped:Array.isArray(variants)&&variants.length>0,local_stock:opt.stock,remote_stock:inventory.stock,remote_on_sale:inventory.on_sale,remote_product:remote.seller_product_id,remote_item:inventory.vendor_item_id,stock_difference:diff,oversell_guard:!opt.enabled&&inventory.on_sale?'disabled_option_still_on_sale':diff!==0?'stock_mismatch':inventory.on_sale&&inventory.stock>0?'concurrent_sale_unverified':'not_verified'};
 }
 function validObservation(data,local){return !!data&&data.read_only===true&&data.source==='coupang_api_read_only'&&data.local_id===local.id&&data.local_revision===local.revision&&data.channel==='coupang'&&data.shared_stock_verified===false&&data.write_performed===false&&['unmatched','on_sale','stopped','sold_out'].includes(data.state)&&Number.isFinite(Date.parse(data.checked_at))&&Math.abs(Date.now()-Date.parse(data.checked_at))<120000&&(data.state==='unmatched'||natural(data.local_stock)&&natural(data.remote_stock)&&typeof data.remote_on_sale==='boolean');}
 function text(d){if(d.state==='unmatched')return '상품·옵션 식별자 일치 미확인';const state={on_sale:'판매 중',stopped:'판매 중지',sold_out:'품절'}[d.state];return `${d.option_scoped?'옵션별 확인 · ':''}${state} · 쿠팡 ${d.remote_stock}개 / IGDC 등록 ${d.local_stock}개 · ${d.stock_difference===0?'수량 일치 (동기화 검증 아님)':'재고 불일치 '+d.stock_difference+'개'} · 공통 재고 연동 미검증${d.oversell_guard==='disabled_option_still_on_sale'?' · 주의: 비활성 옵션이 외부 판매 중':''}`;}
 const api={observe,validObservation,text};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.DCenter106=api;
})(typeof window==='undefined'?globalThis:window);
