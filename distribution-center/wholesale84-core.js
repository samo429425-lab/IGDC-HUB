'use strict';
// Review of a server-selected operator policy. This is not a financial authorization.
(function(root){
 const flags=Object.freeze({publish_allowed:false,order_allowed:false,payment_allowed:false,dispatch_allowed:false,payout_allowed:false});
 const channels=new Set(['IGDC','coupang','gmarket','auction','smartstore','karrot','other']);
 const money=v=>Number.isSafeInteger(v)&&v>=0&&v<=1e9;
 const text=v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=200&&!/[\x00-\x1f\x7f]/.test(v);
 function review({row,grant,policy,channel,mode,quantity,enabled,activationRevision,now=Date.now()}={}){
  const reasons=[],track=mode==='prepay'?'prepay':['supplier_direct','postpay','split'].includes(mode)?'direct':'unknown';
  if(row?.country!=='KR'||enabled!==true)reasons.push('kr_country_not_active');
  if(!row||!text(row.id)||!text(row.section)||!text(row.seller_id)||!Number.isSafeInteger(row.revision))reasons.push('product_record_invalid');
  if(!grant||grant.member_id!==row?.seller_id||grant.active!==true||grant.hq_approved!==true||!['seller','manager','director'].includes(grant.role)||!(grant.country===row?.country||Array.isArray(grant.additional_countries)&&grant.additional_countries.includes(row?.country)))reasons.push('seller_grant_not_current');
  if(!channels.has(channel)||track==='unknown')reasons.push('channel_or_mode_invalid');
  if(!Number.isSafeInteger(quantity)||quantity<1||quantity>100)reasons.push('quantity_invalid');
  if(!money(row?.cost)||row.cost===0||!money(row?.shipping))reasons.push('catalogue_cost_missing');
  if(!Number.isSafeInteger(row?.stock)||row.stock<quantity)reasons.push('catalogue_stock_insufficient');
  if(!row?.details||typeof row.details!=='object'||!Array.isArray(row.details.variants))reasons.push('variant_data_unconfirmed');else if(row.details.variants.length)reasons.push('variant_quote_required');
  if(!policy||policy.active!==true||policy.member_id!==row?.seller_id||policy.country!==row?.country||!Number.isSafeInteger(grant?.scope_revision)||policy.grant_revision!==grant.scope_revision||!Number.isSafeInteger(activationRevision)||policy.activation_revision!==activationRevision||!(Date.parse(policy.valid_until)>now))reasons.push('hq_trade_policy_missing_expired_or_grant_changed');
  const scope=Array.isArray(policy?.scopes)&&policy.scopes.length<=200&&policy.scopes.some(s=>s?.channel===channel&&s.mode===mode&&((s.type==='product'&&s.value===row?.id)||(s.type==='section'&&s.value===row?.section)||(s.type==='brand'&&text(row?.brand)&&s.value===row.brand)));
  if(!scope)reasons.push('trade_scope_not_approved');
  const estimate=money(row?.cost)&&money(row?.shipping)&&Number.isSafeInteger(quantity)&&quantity>=1&&quantity<=100?(row.cost+row.shipping)*quantity:null;
  if(track==='prepay'){
   if(policy?.prepay_enabled!==true)reasons.push('prepay_not_enabled');
   if(policy?.funding_owner!==row?.seller_id||policy?.funding_evidence_verified!==true)reasons.push('operator_funding_evidence_missing');
   if(![policy?.budget_limit,policy?.order_limit,policy?.daily_limit].every(money)||!money(estimate)||estimate>policy.budget_limit||estimate>policy.order_limit||estimate>policy.daily_limit)reasons.push('estimated_cost_exceeds_policy_limits');
  }
  if(track==='direct'){
   // Policy attestation is not proof of funds or a current supplier quote.
   if(policy?.direct_enabled!==true||policy?.no_advance_verified!==true||policy?.payment_route_verified!==true||policy?.refund_route_verified!==true)reasons.push('direct_terms_not_approved');
  }
  return {schema:'igdc.wholesale84-policy-review/1',track,status:reasons.length?'held':'policy_review_only',reasons:[...new Set(reasons)],estimated_cost:estimate,estimate_only:true,remaining_budget_verified:false,atomic_reservation_required:track==='prepay',live_supplier_quote_required:true,live_transaction_verified:false,...flags};
 }
 const api={review,channels};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterWholesale84=api;
})(typeof window==='undefined'?globalThis:window);
