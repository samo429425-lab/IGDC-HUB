'use strict';
const S=require('./distribution-center-split91');
const ref=(x,max=35)=>typeof x==='string'&&x===x.trim()&&x.length>=1&&x.length<=max&&/^[A-Za-z0-9_-]+$/.test(x);
const signed=x=>Number.isSafeInteger(x)&&Math.abs(x)<=Number.MAX_SAFE_INTEGER-1000000000;
const states=new Set(['APPROVAL_PENDING','REQUESTED','IN_PROGRESS','COMPLETED','FAILED','CANCELED','DELETED','REJECTED','APPROVAL_REJECTED','APPROVAL_EXPIRED']);
const held=reason=>({status:'held',reasons:[reason],...S.flags});
function balance(b,cost){
 if(!S.money(cost)||!cost||b?.availableAmount?.currency!=='KRW'||b?.pendingAmount?.currency!=='KRW'||!signed(b.availableAmount.value)||!signed(b.pendingAmount.value))return held('invalid_balance_or_cost');
 const available=b.availableAmount.value,pending=b.pendingAmount.value;
 return {status:available>=cost?'aggregate_balance_observed':'aggregate_balance_insufficient',currency:'KRW',available,pending,required:cost,shortfall:Math.max(0,cost-available),order_funding_verified:false,...S.flags};
}
function seller(x,id){
 if(!ref(id)||x?.id!==id||!['APPROVAL_REQUIRED','PARTIALLY_APPROVED','KYC_REQUIRED','APPROVED'].includes(x.status))return held('seller_identity_or_status_unknown');
 return {status:x.status==='APPROVED'?'seller_kyc_observed':'seller_approval_incomplete',provider_status:x.status,order_supplier_binding_verified:false,...S.flags};
}
function payout(x,{id,destination,reference,cost}={}){
 if(!ref(id)||!ref(destination)||!ref(reference,50)||!S.money(cost)||!cost||x?.id!==id||x.destination!==destination||x.refPayoutId!==reference||x.amount?.currency!=='KRW'||x.amount?.value!==cost||!states.has(x.status))return held('payout_identity_amount_or_status_mismatch');
 return {status:x.status==='COMPLETED'&&!x.error?'payout_observed_review_only':'payout_not_completed',provider_status:x.status,currency:'KRW',amount:cost,order_binding_verified:false,refund_route_verified:false,...S.flags};
}
module.exports={ref,balance,seller,payout};
