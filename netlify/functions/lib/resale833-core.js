'use strict';
// Financial evidence validation only. No provider write or payment credentials.
const crypto=require('node:crypto');
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(x);
const money=x=>Number.isSafeInteger(x)&&x>=0&&x<=100000000000;
const qty=x=>Number.isSafeInteger(x)&&x>0&&x<=10000;
const channels=['DAANGN','COUPANG','GMARKET','AUCTION','ELEVENST','IGDC'];
const fail=code=>{throw Object.assign(Error(code),{code});};
function price(p){
 if(!p||!['gross','cost','fee','shipping','other','refundReserve'].every(k=>money(p[k]))||!p.gross||!p.cost)fail('invalid_money');
 const total=p.cost+p.fee+p.shipping+p.other;
 if(total>p.gross||p.refundReserve>p.gross-total)fail('insufficient_margin_or_reserve');
 return {gross:p.gross,cost:p.cost,fee:p.fee,shipping:p.shipping,other:p.other,net:p.gross-total,refundReserve:p.refundReserve,availableProfit:p.gross-total-p.refundReserve};
}
function binding(x){
 if(!x||!channels.includes(x.channel)||!['KR'].includes(x.country)||!['HQ','CENTER','AI'].includes(x.origin)||!['seller','listing','option','product','supplier','supplierSku','order','line','revision'].every(k=>id(x[k]))||!qty(x.quantity))fail('invalid_binding');
 const b=Object.fromEntries(['channel','country','origin','seller','listing','option','product','supplier','supplierSku','order','line','revision','quantity'].map(k=>[k,x[k]]));
 for(const k of ['providerAccount','shipment','supplierOption'])if(x[k]!==undefined){if(!id(x[k]))fail('invalid_binding');b[k]=x[k];}
 if((b.providerAccount!==undefined||b.shipment!==undefined)&&(!b.providerAccount||!b.shipment))fail('invalid_binding');
 return b;
}
function key(x){const b=binding(x);return crypto.createHash('sha256').update(JSON.stringify(b.providerAccount?['864',b.channel,b.providerAccount,b.order,b.shipment,b.line]:[b.channel,b.seller,b.order,b.line])).digest('hex');}
function reservationKey(x){const b=binding(x);return crypto.createHash('sha256').update(JSON.stringify(b.supplierOption?['864',b.country,b.supplier,b.supplierSku,b.supplierOption]:[b.country,b.supplier,b.supplierSku])).digest('hex');}
function gate({order,inventory,deposit,delivery,contract,refund,now=Date.now()}={}){
 const reasons=[];let p,b;
 try{b=binding(order?.binding);p=price(order?.price);}catch(e){return {status:'held',reasons:[e.code||'invalid_order'],live:false};}
 const fresh=(time,age)=>Number.isSafeInteger(time)&&time<=now&&now-time<=age;
 if(!contract||contract.supplier!==b.supplier||contract.verified!==true||contract.refundRoute!==true||contract.directShip!==true||contract.currency!=='KRW'||!Number.isSafeInteger(contract.until)||contract.until<=now)reasons.push('supplier_contract_unverified');
 if(!inventory||inventory.key!==reservationKey(b)||inventory.orderKey!==key(b)||inventory.quantity!==b.quantity||inventory.atomic!==true||!id(inventory.receipt)||!fresh(inventory.checkedAt,30000)||!Number.isSafeInteger(inventory.expiresAt)||inventory.expiresAt<=now)reasons.push('supplier_reservation_unverified');
 if(!deposit||deposit.orderKey!==key(b)||deposit.currency!=='KRW'||deposit.status!=='BOOKED_AVAILABLE'||!id(deposit.receipt)||!money(deposit.amount)||deposit.amount!==p.gross-p.fee||!fresh(deposit.checkedAt,300000))reasons.push('actual_order_funds_unverified');
 if(!delivery||delivery.orderKey!==key(b)||!id(delivery.receipt)||delivery.final!==true||delivery.cancelled!==false||delivery.permitted!==true||!fresh(delivery.checkedAt,30000))reasons.push('delivery_or_cancellation_unverified');
 if(!refund||refund.orderKey!==key(b)||refund.verified!==true||!money(refund.coveredAmount)||refund.coveredAmount<p.gross||!fresh(refund.checkedAt,300000))reasons.push('full_refund_coverage_unverified');
 if(order.cancelled!==false)reasons.push('cancelled_or_unknown');
 // Evidence objects are NOT a production authorization. Refund reserve and external
 // write permissions require an independent provider and operations approval.
 return {status:reasons.length?'held':'review_ready',reasons,calculation:p,orderKey:key(b),stockKey:reservationKey(b),live:false,sendAllowed:false};
}
function account(env=process.env){
 const bank=env.IGDC_RESALE_KR_BANK_NAME,holder=env.IGDC_RESALE_KR_ACCOUNT_HOLDER,number=env.IGDC_RESALE_KR_ACCOUNT_NUMBER;
 if(env.IGDC_RESALE_KR_ACCOUNT_APPROVED!=='true'||typeof bank!=='string'||typeof holder!=='string'||typeof number!=='string'||!/^[\p{L}\p{N} .()&-]{1,60}$/u.test(bank)||!/^[\p{L}\p{N} .()&-]{1,100}$/u.test(holder)||!/^\d{2,16}(?:-\d{1,16}){0,5}$/.test(number)||number.replace(/-/g,'').length<8||number.replace(/-/g,'').length>20)return null;
 return {bank,holder,number};
}
module.exports={id,money,qty,binding,key,reservationKey,price,gate,account};
