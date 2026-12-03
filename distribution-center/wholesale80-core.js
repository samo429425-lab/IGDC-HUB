'use strict';
// Option reconciliation and evidence-based competition review. No authority to sell or pay.
(function(root){
 const W=typeof module==='object'&&module.exports?require('./wholesale70-core'):root.DCenterWholesale70;
 const P=typeof module==='object'&&module.exports?require('./wholesale72-core'):root.DCenterWholesale72;
 const V=typeof module==='object'&&module.exports?require('./wholesale78-core'):root.DCenterWholesale78;
 const flags={publish_allowed:false,order_allowed:false,payment_allowed:false,dispatch_allowed:false,payout_allowed:false};
 const str=(v,n=160)=>typeof v==='string'&&v.trim()&&v.length<=n&&!/[\x00-\x1f\x7f]/.test(v)?v.trim():'';
 const norm=v=>str(v,500).normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
 const own=(o,k)=>Object.prototype.hasOwnProperty.call(o||{},k);
 const fresh=(v,now,minutes=60)=>{const t=Date.parse(v);return Number.isFinite(t)&&t<=now&&now-t<=minutes*60000;};
 function supplierIdentity(o){return ['specialoffer','domeme','domeggook'].includes(o?.provider)&&str(o.id,80)&&str(o.sku,80)&&W.url(o.url)?JSON.stringify([o.provider,o.id,o.sku,W.url(o.url)]):null;}
 function reconcile(previous,current,now=Date.now()){
  const reasons=[],old=previous?.selected_option,identity=supplierIdentity(previous);let actual=null,inspection=null;
  if(!identity||identity!==supplierIdentity(current))reasons.push('supplier_product_identity_changed');
  for(const k of ['brand','model','title'])if(norm(previous?.[k])!==norm(current?.[k]))reasons.push('supplier_'+k+'_changed');
  if(!old||!str(old.key,2000)||!str(old.name))reasons.push('selected_option_missing');
  if(!fresh(current?.observed_at,now,10))reasons.push('fresh_supplier_read_required');
  if(!fresh(previous?.observed_at,now,1440))reasons.push('previous_option_expired');
  if(Date.parse(current?.observed_at)<Date.parse(previous?.observed_at))reasons.push('supplier_read_precedes_selection');
  if(current){inspection=V.inspect(current,now);if(inspection.status!=='source_options_observed')reasons.push(...(inspection.issues.length?inspection.issues:['supplier_options_missing']));actual=inspection.rows.find(x=>x.key===old?.key)||null;}
  if(!actual)reasons.push('selected_option_no_longer_available');else {reasons.push(...actual.reasons);if(actual.name!==old?.name||JSON.stringify(actual.attributes)!==JSON.stringify(old?.attributes))reasons.push('option_definition_changed');if(actual.adjustment!==old?.adjustment)reasons.push('option_adjustment_changed');}
  if(W.whole(current?.supply_price,1)===null||W.whole(previous?.base_supply_price,1)===null)reasons.push('base_supply_cost_unknown');else if(current.supply_price!==previous.base_supply_price)reasons.push('base_supply_cost_changed');
  return {schema:'igdc.wholesale80-option-recheck/1',status:reasons.length?'held':'fresh_option_observed',reasons:[...new Set(reasons)],provider:current?.provider||null,sku:current?.sku||null,observed_at:current?.observed_at||null,option:actual?{key:actual.key,name:actual.name,stock:actual.stock,adjustment:actual.adjustment}:null,base_supply_price:current?.supply_price??null,final_supply_price:null,price_confirmation_required:true,...flags};
 }
 function quoteBinding(previous,current,ctx,now=Date.now()){
  const r=reconcile(previous,current,now),reasons=[...r.reasons];const q=ctx?.quote;let price=null;
  if(!q||!ctx?.identity||!P.same(ctx.identity,q.identity))reasons.push('price_quote_identity_missing');
  else {const provider=previous?.provider==='specialoffer'?'스페셜오퍼':previous?.provider;if(![norm(provider),norm(previous?.provider)].includes(norm(q.provider))||q.sku!==previous?.sku||W.url(q.url)!==W.url(previous?.url)||norm(ctx.identity.variant)!==norm(previous?.selected_option?.name))reasons.push('price_quote_option_or_supplier_mismatch');if(current?.brand&&norm(current.brand)!==norm(ctx.identity.brand)||current?.model&&norm(current.model)!==norm(ctx.identity.model))reasons.push('source_brand_or_model_mismatch');if(!fresh(q.observed_at,now,1440))reasons.push('price_quote_expired');if(q.confirmed!==true||W.whole(q.cost,1)===null)reasons.push('final_option_cost_unconfirmed');if(W.whole(q.stock,1)===null||r.option&&Number(q.stock)>r.option.stock)reasons.push('quote_stock_exceeds_current_option');try{price=P.estimate(ctx.identity,q,ctx.observations,ctx.settings,now);if(!price.review_ready)reasons.push(...price.reasons);}catch(e){reasons.push(str(e.message)||'price_review_failed');}}
  return {...r,status:reasons.length?'held':'option_quote_reviewed',reasons:[...new Set(reasons)],final_supply_price:reasons.length?null:Number(q.cost),price_confirmation_required:!!reasons.length,price:price?{channel:price.policy.channel,total:price.total,profit:price.profit}:null,...flags};
 }
 // Observed offer samples are lower bounds, never a claim of exhaustive market supply.
 function competition(identity,rows,scope,now=Date.now()){
  let id;try{id=P.product(identity);}catch{return {status:'held',reasons:['product_identity_missing'],count:null,rank_allowed:false,...flags};}
  if(!Array.isArray(rows)||rows.length>200||scope?.country!=='KR'||!str(scope?.market)||!str(scope?.keyword))throw Error('competition_scope_invalid');
  const seen=new Set(),accepted=[],rejected=[];for(const [index,r] of rows.entries()){
   let code='';const url=W.url(r?.url),offerId=str(r?.offer_id,160),seller=str(r?.seller,160);if(!url||!offerId||!seller)code='offer_evidence_missing';else if(r.market!==scope.market||r.country!==scope.country||r.keyword!==scope.keyword)code='offer_scope_mismatch';else if(!P.same(id,r.identity))code='offer_identity_mismatch';else if(r.active!==true||r.confirmed!==true)code='offer_active_unconfirmed';else if(!fresh(r.observed_at,now,1440))code='offer_evidence_stale';else {const key='id:'+norm(offerId),urlKey='url:'+url;if(seen.has(key)||seen.has(urlKey))code='duplicate_offer';else{seen.add(key);seen.add(urlKey);accepted.push({seller,offer_id:offerId,url,observed_at:r.observed_at});}}if(code)rejected.push({index,code});
  }
  return {schema:'igdc.wholesale80-competition/1',status:'sample_observed_not_exhaustive',count:accepted.length,accepted,rejected,market:scope.market,keyword:scope.keyword,rank_allowed:false,complete_count:false,reasons:['complete_market_count_not_verified'],...flags};
 }
 // Existing approved catalogue only; do not leak private SKU, wholesale price or supplier terms.
 function publicOptions(details){const v=details?.variants;if(v==null||Array.isArray(v)&&!v.length)return {state:'standard',rows:[]};if(!Array.isArray(v)||v.length>30)return {state:'option_review_required',rows:[]};const seen=new Set(),rows=[];for(const o of v){const name=str(o?.name,100),sku=str(o?.sku,80);if(!name||!sku||seen.has(norm(sku))||typeof o.enabled!=='boolean'||!Number.isSafeInteger(o.stock)||o.stock<0||o.stock>1000000)return {state:'option_review_required',rows:[]};seen.add(norm(sku));if(o.enabled)rows.push({name,availability:o.stock>0?'recorded_in_stock':'recorded_out_of_stock'});}return {state:'option_review_required',rows};}
 const api=Object.freeze({supplierIdentity,reconcile,quoteBinding,competition,publicOptions});if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterWholesale80=api;
})(typeof window==='undefined'?globalThis:window);
