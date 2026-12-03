'use strict';
// Pure review logic. Server-side authorization and atomic reservations must precede real transactions.
(function(root){
 const flags={publish_allowed:false,order_allowed:false,payment_allowed:false,dispatch_allowed:false,payout_allowed:false};
 const id=v=>typeof v==='string'&&v.length>0&&v.length<=200&&!/[\x00-\x1f\x7f]/.test(v);
 const money=v=>Number.isSafeInteger(v)&&v>=0&&v<=1e9;
 function review(context,policy,now=Date.now()){
  const c=context||{},p=policy||{},r=[];const track=c.mode==='prepay'?'prepay':['supplier_direct','postpay','split'].includes(c.mode)?'direct':'unknown';
  if(c.country!=='KR'||p.country!==c.country)r.push('country_scope_mismatch');if(!id(c.operator)||c.operator!==p.operator)r.push('operator_scope_mismatch');if(!id(c.product)||!id(c.section)||!id(c.channel))r.push('product_scope_missing');if(!money(c.amount)||c.amount===0)r.push('amount_invalid');if(p.active!==true||!(Date.parse(p.valid_until)>now))r.push('approval_missing_or_expired');
  if(track==='unknown')r.push('funding_mode_unknown');if(track==='direct'){if(c.advanceRequired!==false||c.termsVerified!==true||c.paymentRouteVerified!==true||c.refundVerified!==true)r.push('no_advance_route_unverified');}
  if(track==='prepay'){
   if(p.prepay!==true)r.push('prepay_not_approved');if(p.fundingOwner!==c.operator||p.fundingVerified!==true)r.push('operator_funds_unverified');
   const matches=Array.isArray(p.scopes)&&p.scopes.some(s=>s&&s.channel===c.channel&&((s.type==='product'&&s.value===c.product)||(s.type==='section'&&s.value===c.section)||(s.type==='brand'&&id(c.brand)&&s.value===c.brand)));if(!matches)r.push('prepay_scope_not_approved');
   if(![p.budget,p.reserved,p.spent,p.perOrder,p.dailyLimit,p.dailyUsed].every(money)||!money(c.amount)||c.amount>p.perOrder||c.amount+p.spent+p.reserved>p.budget||c.amount+p.dailyUsed>p.dailyLimit)r.push('budget_or_limit_exceeded');
  }
  return {schema:'igdc.wholesale82-track-review/1',track,status:r.length?'held':'policy_review_only',reasons:[...new Set(r)],atomic_reservation_required:track==='prepay',live_transaction_verified:false,...flags};
 }
 const api={review};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterWholesale82=api;
})(typeof window==='undefined'?globalThis:window);
