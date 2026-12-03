'use strict';
// Review-only. Neither browser attestations nor a successful review authorize live commerce.
(function(root){
 const W=typeof module==='object'&&module.exports?require('./wholesale70-core'):root.DCenterWholesale70;
 const P=typeof module==='object'&&module.exports?require('./wholesale72-core'):root.DCenterWholesale72;
 const text=(x,n=200)=>typeof x==='string'&&x.trim().length<=n&&!/[\u0000-\u001f\u007f]/.test(x)?x.trim():'';
 const norm=x=>text(x,500).normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
 const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
 const flags={publish_allowed:false,order_allowed:false,payment_allowed:false,dispatch_allowed:false,payout_allowed:false};
 const qualityTypes=['official_brand','verified_cooperative','verified_small_brand','popular_unbranded'];
 const cooperativeTypes=['agriculture','livestock','fishery','forestry','food'];
 const fundingTypes=['prepay','supplier_direct','postpay','split'];
 const mark=(id,status,code)=>({id,status,code});
 const validEvidence=(x,now)=>!!W.url(x?.url)&&P.fresh(x?.observed_at,now,30)&&!!text(x?.note,500);
 function quality(q,now=Date.now()){
  q=q||{};const reasons=[];const tier=qualityTypes.indexOf(q.type)+1;
  if(!tier)reasons.push('quality_class_missing');if(!validEvidence(q,now))reasons.push('quality_evidence_missing_or_stale');
  if(q.safety!==true)reasons.push('quality_safety_unverified');if(q.origin!==true)reasons.push('product_origin_unverified');if(q.supplierVerified!==true)reasons.push('supplier_identity_unverified');
  if(['official_brand','verified_small_brand'].includes(q.type)&&q.brandRights!==true)reasons.push('brand_authenticity_and_distribution_unverified');
  if(q.type==='verified_cooperative'){if(!cooperativeTypes.includes(q.category))reasons.push('cooperative_category_invalid');if(q.cooperativeVerified!==true)reasons.push('cooperative_relationship_unverified');if(q.traceability!==true)reasons.push('food_origin_traceability_unverified');}
  if(q.type==='popular_unbranded'){if(q.popularityVerified!==true||!W.url(q.popularityUrl)||!P.fresh(q.popularityAt,now,30))reasons.push('popularity_evidence_missing');}
  return {tier:reasons.length?null:tier,quality_type:qualityTypes.includes(q.type)?q.type:null,reasons,review_ready:!reasons.length};
 }
 function funding(mode,channel,terms,now=Date.now()){
  terms=terms||{};const reasons=[];const track=mode==='prepay'?'track1_prepaid':fundingTypes.includes(mode)?'track2_direct':'unclassified';
  if(track==='track1_prepaid')return {track,status:'paused',reasons:['prepay_operation_paused'],igdc_advance_required:'yes',...flags};
  if(track==='unclassified')reasons.push('funding_mode_unconfirmed');
  if(!validEvidence(terms,now))reasons.push('funding_terms_missing_or_stale');
  const until=Date.parse(terms.valid_until);if(!Number.isFinite(until)||until<=now)reasons.push('funding_terms_expired');
  if(terms.channel!==channel||terms.mode!==mode)reasons.push('funding_channel_or_mode_mismatch');
  if(terms.noAdvance!==true)reasons.push('igdc_advance_not_excluded');
  if(terms.verifiedAgreement!==true)reasons.push('supplier_agreement_unverified');
  if(terms.dispatchWithoutAdvance!==true)reasons.push('dispatch_without_advance_unverified');
  if(terms.cancelRefund!==true)reasons.push('refund_responsibility_unverified');
  if(terms.orderInterface!==true)reasons.push('order_interface_unverified');
  if(mode==='postpay'&&terms.afterSettlement!==true)reasons.push('postpay_due_after_settlement_unverified');
  if(['supplier_direct','split'].includes(mode)&&terms.paymentRoute!==true)reasons.push('direct_payment_route_unverified');
  if(channel!=='IGDC'&&terms.channelFunding!==true)reasons.push('external_channel_funding_unverified');
  return {track,status:reasons.length?'held':'candidate_terms_reviewed',reasons,igdc_advance_required:reasons.length?'unknown':'no_advance_claim_reviewed',...flags};
 }
 function assess(ctx,qual,terms,now=Date.now()){
  const result={schema:'igdc.wholesale74-review/1',version:74,generated_at:new Date(now).toISOString(),country:'KR',quality:quality(qual,now),funding:null,price:null,checks:[],review_ready:false,...flags};
  result.checks.push(mark('quality',result.quality.review_ready?'pass':'warning',result.quality.reasons[0]||'manual_quality_evidence_reviewed'));
  try{if(!ctx||!ctx.settings)throw Error('price_preview_required');result.price=P.estimate(ctx.identity,ctx.quote,ctx.observations,ctx.settings,now);result.checks.push(mark('price',result.price.review_ready?'pass':'warning',result.price.reasons[0]||'price_recalculated'));result.funding=funding(result.price.supplier.funding,result.price.policy.channel,terms,now);result.checks.push(mark('funding',result.funding.status==='candidate_terms_reviewed'?'warning':'not_connected',result.funding.reasons[0]||'manual_terms_not_live_verified'));result.review_ready=result.quality.review_ready&&result.price.review_ready&&result.funding.status==='candidate_terms_reviewed';}catch(e){result.checks.push(mark('price','fail',text(e.message,100)||'price_review_failed'));}
  result.checks.push(mark('payment','not_connected','no_verified_pg_or_direct_payment'),mark('dispatch','not_tested','no_real_supplier_order'),mark('settlement','not_tested','no_real_settlement'));
  return result;
 }
 function catalogMatch(review,row){const reasons=[];const p=review?.price;const s=p?.supplier;if(!p||p.policy.channel!=='IGDC')reasons.push('igdc_price_preview_required');if(!row||!uuid(row.id)||row.country!=='KR')reasons.push('authorized_catalog_row_required');if(reasons.length)return {status:'held',reasons,...flags};
  if(!norm(p.identity.brand)||norm(row.brand)!==norm(p.identity.brand))reasons.push('brand_mismatch');if(norm(row.supplier)!==norm(s.provider))reasons.push('supplier_mismatch');if(norm(row.sku)!==norm(s.sku))reasons.push('supplier_sku_mismatch');if(W.url(row.source_ref)!==W.url(s.url))reasons.push('supplier_source_mismatch');if(p.identity.gtin&&P.gtin(row.barcode)!==p.identity.gtin)reasons.push('gtin_mismatch');if(!p.identity.gtin)reasons.push('gtin_not_available_for_strict_match');if(row.variant_count!==0)reasons.push('variant_purchase_not_supported');if(row.stock<1||!Number.isSafeInteger(row.stock))reasons.push('catalog_stock_unavailable');if(row.public_status!=='publication_gate_verified')reasons.push('catalog_public_read_unverified');if(row.total!==p.total||row.tax!==p.policy.tax||row.shipping!==p.policy.shippingCharge)reasons.push('catalog_price_or_tax_mismatch');if(!review.review_ready)reasons.push('trade_review_not_ready');
  // Existing catalog has no authoritative package identity or actual settlement linkage.
  return {status:reasons.length?'held':'identity_price_matched_review_only',reasons,remaining:['variant_pack_binding_not_verified','checkout_dispatch_settlement_not_connected'],...flags};
 }
 // Deterministic, isolated scenario rehearsal: no network, no storage, no financial action.
 function rehearsal(review,{quantity=1,paid,amount,currency='KRW',stock,priceUnchanged=false,supplierAccepts=false,duplicate=false}={}){
  const trace=['review'];const result=(code)=>({schema:'igdc.trade-rehearsal/1',simulation:true,code,trace,...flags});if(!review?.review_ready||review.price?.policy?.channel!=='IGDC')return result('review_held');if(quantity!==1)return result('single_order_only');trace.push('checkout_simulated');if(paid!==true)return result('payment_not_confirmed');if(currency!=='KRW'||amount!==review.price.total)return result('payment_amount_or_currency_mismatch');trace.push('payment_simulated');if(duplicate)return result('duplicate_event_ignored');if(!Number.isSafeInteger(stock)||stock<1)return result('stock_unavailable_hold');if(!priceUnchanged)return result('supplier_price_changed_hold');trace.push('fulfillment_simulated');if(!supplierAccepts)return result('supplier_rejected_hold');trace.push('dispatch_simulated','settlement_simulated');return result('simulation_complete_no_transaction');
 }
 const api=Object.freeze({quality,funding,assess,catalogMatch,rehearsal,uuid});if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterWholesale74=api;
})(typeof window==='undefined'?globalThis:window);
