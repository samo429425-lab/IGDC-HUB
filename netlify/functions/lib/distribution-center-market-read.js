'use strict';
const crypto=require('node:crypto');
const cp=require('./distribution-center-coupang');
const base='/v2/providers/seller_api/apis/api/v1/marketplace';
const statuses=['ACCEPT','INSTRUCT','DEPARTURE','DELIVERING','FINAL_DELIVERY','NONE_TRACKING'];
function bad(msg){throw Object.assign(Error(msg),{statusCode:400});}
function upstream(msg='쿠팡 응답 검증 실패',statusCode=502){throw Object.assign(Error(msg),{statusCode});}
function id(v){if(typeof v==='number'&&!Number.isSafeInteger(v))bad('정확한 ID 문자열 필요');if(!['string','number'].includes(typeof v)||!/^[1-9]\d{0,19}$/.test(String(v)))bad('상품/주문 ID 오류');return String(v);}
function optid(v){return v===null||v===undefined||v===0||v==='0'?null:id(v);}
function txt(v,max=250){return typeof v==='string'?v.slice(0,max):'';}
function nat(v){return Number.isSafeInteger(v)&&v>=0?v:null;}
function date(v){if(typeof v!=='string'||!/^20\d\d-\d\d-\d\d$/.test(v))bad('날짜 오류');const t=Date.parse(v+'T00:00:00Z');if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==v)bad('날짜 오류');return t;}
function account(member,raw=process.env.DCENTER_COUPANG_ACCOUNTS){const keys=cp.credentials(member,raw);if(!keys)return null;const row=JSON.parse(raw).find(x=>x&&x.member_id===member&&x.country==='KR'&&x.enabled===true);if(typeof row.vendor_id!=='string'||! /^[A-Z][A-Z0-9]{5,19}$/.test(row.vendor_id))return null;return {...keys,vendor:row.vendor_id};}
function sign(keys,path,query='',now=new Date()){const stamp=now.toISOString().slice(2,19).replace(/[-:]/g,'')+'Z';const sig=crypto.createHmac('sha256',keys.secret).update(stamp+'GET'+path+query).digest('hex');return `CEA algorithm=HmacSHA256, access-key=${keys.access}, signed-date=${stamp}, signature=${sig}`;}
async function request(keys,path,query='',fetcher=fetch){let r;try{r=await fetcher('https://api-gateway.coupang.com'+path+(query?'?'+query:''),{method:'GET',headers:{Authorization:sign(keys,path,query),Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(7000)});}catch{upstream('쿠팡 연결 실패 또는 시간 초과');}if(!r.ok)upstream('쿠팡 조회 실패 (HTTP '+r.status+')',r.status===429?429:502);const reader=r.body?.getReader();if(!reader)upstream();let size=0;const chunks=[];try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>4000000)upstream('쿠팡 응답 용량 초과');chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{upstream('쿠팡 응답 형식 오류');}}
function product(data,wanted,vendor){if(data?.code!=='SUCCESS'||!data.data||data.data.vendorId!==vendor||id(data.data.sellerProductId)!==wanted)upstream('상품 또는 판매자 계정 불일치');const d=data.data;if(!Array.isArray(d.items)||d.items.length>500)upstream('옵션 응답 오류');const items=d.items.map(x=>({vendor_item_id:optid(x.vendorItemId),sku:txt(x.externalVendorSku,150),barcode:txt(x.barcode,80),name:txt(x.itemName),price:nat(x.salePrice)}));return {seller_product_id:wanted,category:id(d.displayCategoryCode),title:txt(d.sellerProductName),brand:txt(d.brand),status:txt(d.statusName,100),items};}
async function getProduct(keys,wanted,fetcher=fetch){wanted=id(wanted);return product(await request(keys,base+'/seller-products/'+wanted,'',fetcher),wanted,keys.vendor);}
async function getInventory(keys,productId,itemId,fetcher=fetch,verifiedProduct=null){itemId=id(itemId);const p=verifiedProduct||await getProduct(keys,productId,fetcher);if(p.seller_product_id!==id(productId))bad('상품 불일치');if(!p.items.some(x=>x.vendor_item_id===itemId))bad('해당 상품에 속하지 않는 옵션');const d=await request(keys,base+'/vendor-items/'+itemId+'/inventories','',fetcher);if(d?.code!=='SUCCESS'||!d.data||id(d.data.sellerItemId)!==itemId)upstream();const x=d.data;if(nat(x.amountInStock)===null||nat(x.salePrice)===null||typeof x.onSale!=='boolean')upstream();return {seller_product_id:p.seller_product_id,vendor_item_id:itemId,stock:x.amountInStock,price:x.salePrice,on_sale:x.onSale};}
// Official product paging; only this account's registered products, no mutations.
const productStatuses=['IN_REVIEW','SAVED','APPROVING','APPROVED','PARTIAL_APPROVED','DENIED','DELETED'];
function listQuery(keys,q={}){const p=new URLSearchParams({vendorId:keys.vendor,maxPerPage:'50'});if(q.search!==undefined&&q.search!==''){if(typeof q.search!=='string'||q.search.length>20||/[\x00-\x1f\x7f]/.test(q.search))bad('상품명 검색 20자 이하');p.set('sellerProductName',q.search.trim());}if(q.status){if(!productStatuses.includes(q.status))bad('상품 상태 오류');p.set('status',q.status);}if(q.next){if(typeof q.next!=='string'||!/^\d{1,20}$/.test(q.next))bad('상품 페이지 토큰 오류');p.set('nextToken',q.next);}return p.toString();}
function listProducts(data,vendor){if(data?.code!=='SUCCESS'||!Array.isArray(data.data)||data.data.length>50)upstream('상품 목록 응답 오류');const seen=new Set(),rows=[];for(const x of data.data){if(x.vendorId!==vendor)upstream('판매자 계정 불일치');const key=id(x.sellerProductId);if(seen.has(key))upstream('중복 등록 상품');seen.add(key);rows.push({seller_product_id:key,title:txt(x.sellerProductName),brand:txt(x.brand),category:optid(x.displayCategoryCode),status:txt(x.statusName,100),created_at:txt(x.createdAt,50),product_id:optid(x.productId)});}const next=data.nextToken??'';if(typeof next!=='string'||(next&&!/^\d{1,20}$/.test(next)))upstream('상품 목록 페이지 토큰 오류');return {rows,next,complete:!next};}
async function getProducts(keys,q,fetcher=fetch){return listProducts(await request(keys,base+'/seller-products',listQuery(keys,q),fetcher),keys.vendor);}
function orderQuery(q){const a=date(q.from),b=date(q.to);if(b<a||b-a>6*86400000)bad('조회 기간 최대 7일');if(!statuses.includes(q.status))bad('주문 상태 오류');const p=new URLSearchParams({createdAtFrom:q.from+'+09:00',createdAtTo:q.to+'+09:00',maxPerPage:'50',status:q.status});if(q.next){if(typeof q.next!=='string'||q.next.length>500||/[\x00-\x1f\x7f]/.test(q.next))bad('페이지 토큰 오류');p.set('nextToken',q.next);}return p.toString();}
function money(v){return v&&v.currencyCode==='KRW'&&v.nanos===0&&nat(v.units)!==null?v.units:null;}
function orders(data){if(data?.code!==200&&data?.code!=='200')upstream();if(!Array.isArray(data.data)||data.data.length>50)upstream('주문 응답 범위 오류');const seen=new Set(),rows=[];for(const d of data.data){if(!statuses.includes(d.status)||!Array.isArray(d.orderItems)||d.orderItems.length>500)upstream();const order=id(d.orderId),box=id(d.shipmentBoxId);for(const x of d.orderItems){const seq=txt(x.sequenceNo,20);if(!/^\d{1,20}$/.test(seq))upstream();const key=[order,box,seq].join(':');if(seen.has(key))upstream('중복 발주 행');seen.add(key);const count=nat(x.shippingCount),cancel=nat(x.cancelCount),hold=nat(x.holdCountForCancel);rows.push({order_id:order,shipment_id:box,sequence:seq,date:txt(d.orderedAt,50),status:d.status,seller_product_id:optid(x.sellerProductId),vendor_item_id:id(x.vendorItemId),sku:txt(x.externalVendorSkuCode,150),name:txt(x.sellerProductName),quantity:count,cancelled:cancel,hold,available:count!==null&&cancel!==null&&hold!==null&&count>=cancel+hold?count-cancel-hold:null,order_amount:money(x.orderPrice),discount:money(x.discountPrice)});if(rows.length>1000)upstream('주문 상세 행 용량 초과');}}const next=data.nextToken??'';if(typeof next!=='string'||next.length>500||/[\x00-\x1f\x7f]/.test(next))upstream('페이지 토큰 오류');return {rows,next,complete:!next};}
async function getOrders(keys,q,fetcher=fetch){const query=orderQuery(q);return orders(await request(keys,'/v2/providers/openapi/apis/api/v5/vendors/'+keys.vendor+'/ordersheets',query,fetcher));}
function compare(local,remote,inventory,quote){const sku=local.details?.sku||'',barcode=local.details?.barcode||'';const matches=remote.items.filter(x=>(sku&&x.sku===sku)||(barcode&&x.barcode===barcode));const same=matches.length===1&&matches[0].vendor_item_id===inventory.vendor_item_id&&(!sku||matches[0].sku===sku)&&(!barcode||matches[0].barcode===barcode);return {local_id:local.id,local_revision:local.revision,identity:same?'identifier_match_review_required':'unmatched',local_stock:local.stock,channel_stock:inventory.stock,local_price:quote.price,channel_price:inventory.price,category_match:String(quote.category?.code||'')===remote.category,price_difference:inventory.price-quote.price,stock_difference:inventory.stock-local.stock,mutated:false};}
// External-market settlement observations, never authorization to allocate or dispatch.
const settlementFlags=Object.freeze({read_only:true,order_funding_verified:false,supplier_payment_verified:false,payout_to_igdc_verified:false,advance_funding_available:false,order_allowed:false,payment_allowed:false,dispatch_allowed:false,payout_allowed:false});
const signedMoney=v=>Number.isSafeInteger(v)&&Math.abs(v)<=1e12?v:null;
function revenueQuery(keys,q){
 const a=date(q.from),b=date(q.to);if(b<a||b-a>6*86400000)bad('매출인식일 조회 기간 최대 7일');
 const next=q.next??'';if(typeof next!=='string'||next.length>500||/[\x00-\x1f\x7f]/.test(next))bad('페이지 토큰 오류');
 return new URLSearchParams({vendorId:keys.vendor,recognitionDateFrom:q.from,recognitionDateTo:q.to,token:next,maxPerPage:'50'}).toString();
}
function validDay(v){return typeof v==='string'&&/^20\d\d-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(Date.parse(v+'T00:00:00Z')).toISOString().slice(0,10)===v;}
function dayOrNull(v){return validDay(v)?v:null;}
function revenueRows(data,q){
 if(![200,"200"].includes(data?.code)||!Array.isArray(data.data)||data.data.length>50||typeof data.hasNext!=='boolean')upstream('쿠팡 매출 응답 형식 오류');
 const rows=[];for(const d of data.data){
  if(!d||!['SALE','REFUND'].includes(d.saleType)||!validDay(d.recognitionDate)||q&&(d.recognitionDate<q.from||d.recognitionDate>q.to)||!Array.isArray(d.items)||d.items.length>500)upstream('쿠팡 매출 범위 오류');
  const order=id(d.orderId),ship=d.deliveryFee;if(!ship||typeof ship!=='object')upstream('배송비 근거 누락');
  const items=d.items.map(x=>{if(!x||signedMoney(x.saleAmount)===null||signedMoney(x.settlementAmount)===null||signedMoney(x.serviceFee)===null||signedMoney(x.serviceFeeVat)===null||!Number.isSafeInteger(x.quantity)||x.quantity===0||Math.abs(x.quantity)>100000)upstream('상품 정산 근거 오류');return {vendor_item_id:id(x.vendorItemId),name:txt(x.vendorItemName,200),quantity:x.quantity,sale_amount:x.saleAmount,service_fee:x.serviceFee,service_fee_vat:x.serviceFeeVat,settlement_amount:x.settlementAmount};});
  rows.push({order_id:order,sale_type:d.saleType,recognition_date:d.recognitionDate,settlement_date:dayOrNull(d.settlementDate),final_settlement_date:dayOrNull(d.finalSettlementDate),shipping_charge:signedMoney(ship.amount),shipping_fee:signedMoney(ship.fee),shipping_fee_vat:signedMoney(ship.feeVat),shipping_settlement:signedMoney(ship.settlementAmount),items});
 }
 const next=data.hasNext?data.nextToken:'';if(typeof next!=='string'||next.length>500||/[\x00-\x1f\x7f]/.test(next)||data.hasNext&&(!next||next===q?.next))upstream('매출 페이지 토큰 오류');
 return {rows,next,complete:!data.hasNext,source:'coupang_revenue_history',...settlementFlags};
}
async function getRevenue(keys,q,fetcher=fetch){return revenueRows(await request(keys,'/v2/providers/openapi/apis/api/v1/revenue-history',revenueQuery(keys,q),fetcher),q);}
function payoutQuery(q,now=Date.now()){
 const month=q.month;if(typeof month!=='string'||!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)||month>new Date(now+9*3600000).toISOString().slice(0,7))bad('매출인식월 오류');
 return new URLSearchParams({revenueRecognitionYearMonth:month}).toString();
}
function payoutRows(data,month){
 if(!Array.isArray(data)||data.length>200)upstream('쿠팡 지급 응답 형식 오류');
 const rows=data.map(x=>{
  if(!x||!['DONE','SUBJECT'].includes(x.status)||!['DAILY','MONTHLY','WEEKLY','ADDITIONAL','RESERVE'].includes(x.settlementType)||x.revenueRecognitionYearMonth!==month||!validDay(x.settlementDate)||signedMoney(x.finalAmount)===null)upstream('쿠팡 지급 근거 오류');
  // Do not expose returned account numbers or account-holder personal information.
  return {settlement_type:x.settlementType,settlement_date:x.settlementDate,status:x.status,final_amount:x.finalAmount,reserve_amount:signedMoney(x.lastAmount),target_amount:signedMoney(x.settlementTargetAmount)};
 });return {rows,source:'coupang_settlement_history',...settlementFlags};
}
async function getPayouts(keys,q,fetcher=fetch){return payoutRows(await request(keys,'/v2/providers/marketplace_openapi/apis/api/v1/settlement-histories',payoutQuery(q),fetcher),q.month);}
module.exports={settlementFlags,revenueQuery,revenueRows,getRevenue,payoutQuery,payoutRows,getPayouts,account,id,date,sign,request,product,getProduct,getInventory,orderQuery,money,orders,getOrders,compare,statuses,productStatuses,listQuery,listProducts,getProducts};
