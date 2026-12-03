'use strict';
// KRW arithmetic, independent of payment-provider authorization. Never authorizes payment or funding.
const LIMIT=1000000000;
const money=x=>Number.isSafeInteger(x)&&x>=0&&x<=LIMIT;
const id=x=>typeof x==='string'&&x===x.trim()&&/^[A-Za-z0-9_-]{6,64}$/.test(x);
const flags=Object.freeze({payment_allowed:false,payout_allowed:false,order_allowed:false,dispatch_allowed:false,platform_funding_allowed:false});
function allocation(x){
 const fail=reason=>({status:'held',reasons:[reason],...flags});
 if(!x||x.currency!=='KRW'||x.mode!=='split'||!money(x.gross)||!x.gross||!money(x.supplier)||!x.supplier||!money(x.fee)||!money(x.other))return fail('invalid_split_amount');
 const margin=x.gross-x.supplier-x.fee-x.other;
 if(margin<=0)return fail('nonpositive_margin');
 return {status:'allocation_review_only',currency:'KRW',gross:x.gross,supplier:x.supplier,fee:x.fee,other:x.other,igdc:margin,...flags};
}
function reviewPayment(p,{order,mid,expected,now=Date.now()}={}){
 const fail=reason=>({status:'held',reasons:[reason],...flags});
 if(!id(order)||typeof mid!=='string'||!mid||!money(expected)||!expected)return fail('invalid_expected_payment');
 if(!p||p.orderId!==order||p.mId!==mid||p.currency!=='KRW')return fail('payment_scope_mismatch');
 if(p.status!=='DONE')return fail('payment_not_done');
 if(!money(p.totalAmount)||!money(p.balanceAmount)||p.totalAmount!==expected||p.balanceAmount!==expected)return fail('payment_amount_or_balance_mismatch');
 if(!(p.cancels===null||Array.isArray(p.cancels)&&p.cancels.length===0))return fail('cancellation_unconfirmed_or_present');
 const approved=Date.parse(p.approvedAt);if(!Number.isFinite(approved)||approved>now+60000)return fail('approval_time_unconfirmed');
 // balanceAmount is refundable balance, not transferable settlement balance.
 return {status:'payment_observed_review_only',currency:'KRW',amount:p.totalAmount,approved_at:new Date(approved).toISOString(),settlement_available_verified:false,supplier_funding_verified:false,order_binding_verified:false,...flags};
}
function reconcile({plan,payment,now=Date.now()}={}){
 const a=allocation(plan);if(a.status==='held')return {status:'held',allocation:a,reasons:a.reasons,...flags};
 const reasons=[];
 if(payment?.status!=='payment_observed_review_only'||payment.amount!==a.gross)reasons.push('payment_evidence_missing_or_mismatch');
 // Even successful API read is not a customer-order binding, payout entitlement or cash guarantee.
 reasons.push('trusted_order_binding_required','supplier_contract_and_funding_required','payout_and_refund_route_required');
 return {status:'held',allocation:a,reasons,checked_at:new Date(now).toISOString(),...flags};
}
module.exports={money,id,flags,allocation,reviewPayment,reconcile};
