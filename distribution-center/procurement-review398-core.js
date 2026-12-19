'use strict';
// Read-only procurement decision support, shared with a future HQ adapter.
// Supplier feed statements and search index prices are not contracts or executable quotes.
(function(root){
 const P=typeof module==='object'&&module.exports?require('./pricing60-core'):root.DCenterPricing60;
 const B=typeof module==='object'&&module.exports?require('./price300-batch'):root.DCenterPrice300Batch;
 function supplierQuoteActive(x,now=Date.now()){return !!x&&x.quote_terms_valid!==false&&(x.price_valid_until==null||Number.isFinite(Date.parse(x.price_valid_until))&&Date.parse(x.price_valid_until)>now)&&(x.valid_from==null||Number.isFinite(Date.parse(x.valid_from))&&Date.parse(x.valid_from)<=now);}
 const cash=(n,min=0)=>Number.isSafeInteger(n)&&n>=min&&n<=1e9;
 const fresh=(at,now,max=86400000)=>{const t=Date.parse(at);return Number.isFinite(t)&&t<=now&&now-t<=max;};
 function supplierObservationActive(x,now=Date.now()){return supplierQuoteActive(x,now)&&fresh(x.observed_at,now);}

 // One deadline for a screen snapshot. No polling or network calls are needed for known expiry.
 function nextObservationDeadline(rows,now=Date.now()){
  let next=Infinity;for(const r of Array.isArray(rows)?rows:[]){if(!supplierObservationActive(r,now))continue;const ttl=Date.parse(r.observed_at)+86400001,until=r.price_valid_until==null?Infinity:Date.parse(r.price_valid_until);next=Math.min(next,ttl,until);}
  return Number.isFinite(next)?next:null;
 }
 // Market and approved checkout quotes expire independently of supplier observations.
 function nextMarketDeadline(results,now=Date.now()){
  let next=Infinity;const ttl=(v,strict=false)=>{const t=Date.parse(v);if(Number.isFinite(t)&&t<=now&&t+86400000+(strict?0:1)>now)next=Math.min(next,t+86400000+(strict?0:1));};
  const until=v=>{const t=Date.parse(v);if(Number.isFinite(t)&&t>now)next=Math.min(next,t);};
  for(const r of Array.isArray(results)?results:[]){if(!r||r.read_only!==true||r.benchmark!==null)continue;ttl(r.checked_at);
   for(const x of [...(Array.isArray(r.offers)?r.offers:[]),...(Array.isArray(r.page_observations)?r.page_observations:[])]){ttl(x?.checked_at);until(x?.expires_at);}
   for(const x of Array.isArray(r.checkout_quotes)?r.checkout_quotes:[]){ttl(x?.at,true);until(x?.expires_at);}
  }return Number.isFinite(next)?next:null;
 }
 const priceActive=(o,now)=>o?.expires_at===undefined||Number.isFinite(Date.parse(o.expires_at))&&Date.parse(o.expires_at)>now;
 const safe=(v,n=150)=>typeof v==='string'?v.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,n):'';
 const modes=['postpay','split','supplier_direct','prepay'];
 const exactIds=['gtin_candidate','model_candidate','url_model_hint_candidate'];
 const stateRank={quote_review_possible:0,display_review_possible:1,market_unconfirmed:2,cost_conditions_missing:3,price_above_target:4,prepayment_required:5,identity_unconfirmed:6,local_terms_unconfirmed:7,stale_or_unavailable:8,conflicting_supplier_offer:9,supplier_risk_hold:10};
 function market(row,results,now=Date.now()){
  const q=B.quoteSummary(row,results,now);const quotes=q.offers.map(x=>x.total).filter(n=>cash(n,1));
  const observed=[];for(const r of Array.isArray(results)?results:[]){if(r?.id!==row.id||r.country!==row.country||r.revision!==row.revision||r.source!==row.record?.source_url||!['coupang','gmarket','auction','ssg','lotteon','oliveyoung'].includes(r.market)||r.read_only!==true||r.benchmark!==null||!fresh(r.checked_at,now))continue;
   const same=(Array.isArray(results)?results:[]).filter(x=>x?.market===r.market&&x.id===row.id&&x.country===row.country&&x.revision===row.revision&&x.source===row.record?.source_url&&x.read_only===true&&x.benchmark===null);if(same.length!==1)continue;
   const offers=new Map(),bad=new Set();for(const o of Array.isArray(r.offers)?r.offers:[]){if(!priceActive(o,now)||o?.currency!=='KRW'||o.comparable!==true||o.verified!==false||o.checkout_total!==null||!['brand_model_candidate_only','gtin_candidate_only'].includes(o.identity)||!cash(o.price,1)||typeof o.key!=='string'||!o.key.startsWith(r.market+':'))continue;if(offers.has(o.key)&&offers.get(o.key)!==o.price)bad.add(o.key);offers.set(o.key,o.price);}for(const o of Array.isArray(r.page_observations)?r.page_observations:[]){if(!priceActive(o,now)||o?.source!=='approved_live_product_page'||!['exact_title_model','gtin_brand_model_display_only'].includes(o.identity)||o.market!==r.market||o.currency!=='KRW'||o.checkout_total!==null||o.shipping!==null||!fresh(o.checked_at,now)||!cash(o.price,1)||typeof o.key!=='string'||!o.key.startsWith(r.market+':'))continue;if(offers.has(o.key)&&offers.get(o.key)!==o.price)bad.add(o.key);offers.set(o.key,o.price);}for(const k of bad)offers.delete(k);if(offers.size)observed.push({market:r.market,price:Math.min(...offers.values())});}
  const displays=observed.map(x=>x.price);const quoteMin=quotes.length>=2?Math.min(...quotes):null,displayMin=displays.length?Math.min(...displays):null;
  return {quote_min:quoteMin,quote_channels:quotes.length,display_min:displayMin,display_channels:displays.length,display_below_quote:quoteMin!==null&&displayMin!==null&&displayMin<quoteMin,comparison_basis:quoteMin!==null&&!(displayMin!==null&&displayMin<quoteMin)?'approved_quote_min':displayMin!==null?'indicative_display_min':null,comparison_total:quoteMin===null?displayMin:displayMin===null?quoteMin:Math.min(quoteMin,displayMin)};
 }
 function feeMatches(plan,row){return row?.sourcing?.fee_bps==null||Number.isFinite(plan.fee)&&row.sourcing.fee_bps===Math.round(plan.fee*100);}
 function comparisonCeiling(market,discount){return cash(market,1)&&Number.isFinite(discount)&&discount>=0&&discount<=100?Math.min(market-1,Math.floor(market*(1-discount/100))):null;}
 // One read-only price decision, using the existing pricing engine and the exact current market scope.
 function decision(row,plan,results,now=Date.now()){
  const out={state:'scope_or_identity_hold',read_only:true,publish_allowed:false,price_write_allowed:false,order_allowed:false,market:null,recommended_total:null,recommended_base:null,estimated_profit:null,maximum_cost:null,indicative_benchmark:null,indicative_maximum_cost:null};
  if(row?.country!=='KR'||row.pinned||row.registration?.state!=='unconfirmed'||row.record?.capture_type!=='structured_product'||row.record?.identity_review||row.record?.variant_conflict||!safe(row.record?.brand)||!safe(row.record?.model)||!safe(row.record?.source_url))return out;
  const m=market(row,results,now);out.market=m;let p;try{p=P.normalize(plan||{});}catch{return {...out,state:'invalid_price_conditions'};}
  const purchasePending=p.cost_review_suppressed||!p.cost_evidence||!cash(p.cost,1);
  // Reverse sourcing: a market-derived procurement ceiling does not require a known purchase price.
  // Keep the existing purchase hold and never convert this ceiling into a confirmed cost or sale.
  const hold=state=>({...out,state:purchasePending?'purchase_evidence_required':state});
  // A lower display price can guide sourcing but must not become a confirmed market benchmark.
  const conditions=cash(p.fulfillment)&&cash(p.other)&&cash(p.shipping)&&p.fee!==null&&p.margin!==null&&p.discount!==null&&!!p.tax&&(p.tax==='standard'||!!p.tax_evidence)&&feeMatches(p,row);
  if(conditions&&cash(m.display_min,1)){
   const ceiling=comparisonCeiling(m.display_min,p.discount);
   if(ceiling>0){const r=P.resaleReview({...p,cost:0,market:null,market_evidence:'',discount:0,base:null},row.country,{display:ceiling,display_markets:m.display_channels},new Date(now));out.indicative_benchmark=m.display_min;out.indicative_maximum_cost=r.maximum_cost;}
  }
  if(!cash(m.quote_min,1)||m.quote_channels<2)return hold('independent_market_quotes_required');
  if(m.display_below_quote)return hold('lower_market_lead_requires_check');
  if(!cash(p.fulfillment)||!cash(p.other)||!cash(p.shipping)||p.fee===null||p.margin===null||p.discount===null||!p.tax||p.tax!=='standard'&&!p.tax_evidence)return hold('cost_conditions_missing');
  if(!feeMatches(p,row))return hold('fee_mismatch');
  const age=p.market_date?(Date.parse(new Date(now+9*3600000).toISOString().slice(0,10))-Date.parse(p.market_date))/86400000:Infinity;
  const benchmark=cash(p.market,1)&&p.market_evidence&&age>=0&&age<=7?Math.min(p.market,m.quote_min):m.quote_min;
  const ceiling=comparisonCeiling(benchmark,p.discount);
  out.benchmark=benchmark;
  if(ceiling<1)return hold('price_above_target');
  // The market comparison includes shipping. Keep a strict price advantage even at zero requested discount.
  const reviewed={...p,market:ceiling,discount:0,market_evidence:'approved current quote comparison (review only)',market_date:new Date(now+9*3600000).toISOString().slice(0,10),base:null};
  // Zero is only a hypothetical cost for the existing read-only reverse calculation.
  // No actual cost, evidence, profit or sale price is inferred from it.
  const r=P.resaleReview({...reviewed,cost:0},row.country,{},new Date(now));
  out.maximum_cost=r.maximum_cost;
  if(purchasePending)return hold('purchase_evidence_required');
  const q=P.quote(reviewed,row.country,new Date(now));
  if(!q.ready||!cash(q.total,1)||q.total>ceiling)return {...out,state:'price_above_target'};
  if(p.base!==null){const fixed=P.quote({...reviewed,base:p.base},row.country,new Date(now));if(!fixed.ready)return {...out,state:'manual_price_requires_review',recommended_total:q.total,recommended_base:q.base,estimated_profit:q.profit};return {...out,state:'manual_price_meets_review',recommended_total:fixed.total,recommended_base:fixed.base,estimated_profit:fixed.profit};}
  return {...out,state:'candidate_price_review',recommended_total:q.total,recommended_base:q.base,estimated_profit:q.profit};
 }
 // Recompute supplied bulk evidence; keep each quantity in a separate group.
 function bulkEvidence(c,a){const q=c.bulk_quote;if(!q||q.verified!==false||q.currency!=='KRW'||a.payment_mode!=='prepay'||!a.local_unit_reported||!a.source||!a.observed_at||!Number.isSafeInteger(a.moq)||a.moq<2||a.stock<a.moq||q.quantity!==a.moq||!cash(a.cost,1)||!cash(a.shipping)||!['unit','lot'].includes(q.cost_basis)||!['unit','order'].includes(q.shipping_basis))return null;const total=a.cost*(q.cost_basis==='unit'?a.moq:1)+a.shipping*(q.shipping_basis==='unit'?a.moq:1);if(!Number.isSafeInteger(total)||total>1e12||q.total!==total||q.average_unit_cost!==Math.ceil(total/a.moq))return null;return {quantity:a.moq,total,average_unit_cost:q.average_unit_cost,verified:false};}
 function estimate(plan,candidate,comparison,now,row=null){if(!P||!cash(comparison,1))return null;try{const p=P.normalize(plan||{});if(!cash(p.other)||!cash(p.shipping)||p.fee===null||p.margin===null||p.discount===null||!p.tax||p.tax!=='standard'&&!p.tax_evidence)return null;
   if(!feeMatches(p,row))return null;const ceiling=comparisonCeiling(comparison,p.discount);if(ceiling<1)return null;
   // Without overlapping-charge evidence, assume each supply and internal
   // fulfillment charge is payable. A lower overlap scenario is informational.
   if(!cash(p.fulfillment)||!cash(candidate.shipping)||!cash(candidate.cost,1))return null;
   const fulfillment=p.fulfillment+candidate.shipping;if(!cash(fulfillment))return null;
   const calc=f=>P.resaleReview({...p,cost:candidate.cost,fulfillment:f,market:ceiling,discount:0,market_evidence:'simulation only',market_date:new Date(now+9*3600000).toISOString().slice(0,10)},'KR',{},new Date(now));
   const r=calc(fulfillment);if(!Number.isFinite(r.maximum_cost))return null;
   const overlap=Math.max(p.fulfillment,candidate.shipping),alt=overlap<fulfillment?calc(overlap):null;
   return {market_ceiling:r.market_ceiling,maximum_cost:r.maximum_cost,estimated_profit:r.market_profit,estimated_margin:r.market_margin,fulfillment_assumed:fulfillment,margin_target:p.margin,status:r.status,simulation_only:true,shipping_cost_review:{supplier_shipping:candidate.shipping,internal_fulfillment:p.fulfillment,conservative_total:fulfillment,overlap_possible:overlap<fulfillment,overlap_not_verified:true,overlap_maximum_cost:Number.isFinite(alt?.maximum_cost)?alt.maximum_cost:null}};
  }catch{return null;}}
 function coverage(pages){
  pages=Array.isArray(pages)?pages:[];const valid=pages.filter(p=>p&&p.read_only===true&&Array.isArray(p.feeds)&&p.feeds.length<=4&&p.feeds.every(f=>f&&typeof f==='object')&&Number.isSafeInteger(p.offset)&&p.offset>=0&&p.offset<=500&&p.offset%4===0);const totals=new Set(valid.map(p=>p.total_feeds));const v=[...totals][0];const expected=totals.size===1&&Number.isSafeInteger(v)&&v>0&&v<=500?v:null;
  const modesSeen=new Set(valid.filter(p=>p.state==='review_only').map(p=>p.research_mode));const offsets=new Set(valid.map(p=>p.offset)),planned=expected===null?null:Math.ceil(expected/4);const observed=valid.reduce((n,p)=>n+p.feeds.filter(f=>f.state==='observed').length,0);const failed=valid.reduce((n,p)=>n+p.feeds.filter(f=>f.state!=='observed').length,0);const truncated=valid.some(p=>p.truncated===true),invalid=pages.length-valid.length;
  const snapshots=new Set(valid.map(p=>p.feed_snapshot));const keys=valid.flatMap(p=>p.feeds.map(f=>f.feed_key));const consistent=snapshots.size===1&&typeof [...snapshots][0]==='string'&&/^[a-f0-9]{64}$/.test([...snapshots][0])&&keys.every(k=>typeof k==='string'&&/^[a-f0-9]{64}$/.test(k))&&new Set(keys).size===keys.length;
  const conflictingRecords=valid.reduce((n,p)=>n+p.feeds.reduce((a,f)=>a+(Number.isSafeInteger(f.conflicting_records)&&f.conflicting_records>=0?f.conflicting_records:0),0),0);const complete=conflictingRecords===0&&consistent&&expected!==null&&expected>0&&expected<=500&&modesSeen.size===1&&['zero','prepay','all'].includes([...modesSeen][0])&&offsets.size===planned&&valid.length===planned&&Array.from({length:planned},(_,i)=>i*4).every(o=>offsets.has(o))&&valid.every(p=>p.state==='review_only'&&p.total_feeds===expected&&p.offset<expected&&p.feeds.length===Math.min(4,expected-p.offset))&&observed===expected&&!failed&&!invalid&&!truncated;
  return {configured_pages:expected,observed_pages:observed,failed_pages:failed,conflicting_records:conflictingRecords,unobserved_pages:expected===null?null:Math.max(0,expected-observed-failed),invalid_batches:invalid,configuration_consistent:consistent,failed_batches:valid.filter(p=>p.state!=='review_only').length,truncated,complete,scope:'configured_supplier_db_only',market_wide_verified:false};
 }
 // Cash exposure is a review of supplier-reported terms, not a contract.
 // No postpay/split/direct label by itself proves zero cash is required.
 function funding(candidate){
  const out={state:'terms_unconfirmed',minimum_reported_upfront:null,quantity:null,currency:'KRW',verified:false,zero_capital_verified:false,purchase_allowed:false,requires:['customer_settlement_timing','supplier_due_date','deposit_and_credit_limit','refund_chargeback_reserve','shipping_payment_timing','binding_contract']};
  if(!candidate||['conflicting_supplier_offer','supplier_risk_hold'].includes(candidate.state))return {...out,state:'review_hold'};
  if(candidate.payment_mode==='prepay'){
   if(!exactIds.includes(candidate.identity)||candidate.domestic_state!=='reported_domestic'||!candidate.local_unit_reported||!candidate.observed_at||!candidate.source||!cash(candidate.stock,1))return {...out,state:'prepay_amount_unconfirmed'};
   const bulk=candidate.bulk_quote;if(bulk&&bulk.verified===false&&Number.isSafeInteger(bulk.total)&&bulk.total>0&&bulk.total<=1e12&&cash(bulk.quantity,2)&&candidate.stock>=bulk.quantity)return {...out,state:'prepay_reported',minimum_reported_upfront:bulk.total,quantity:bulk.quantity};
   if(candidate.moq===1&&Number.isSafeInteger(candidate.landed_cost)&&candidate.landed_cost>0&&candidate.landed_cost<=2e9)return {...out,state:'prepay_reported',minimum_reported_upfront:candidate.landed_cost,quantity:1};
   return {...out,state:'prepay_amount_unconfirmed'};
  }
  if(['postpay','split','supplier_direct'].includes(candidate.payment_mode))return {...out,state:'cash_timing_unconfirmed'};
  return out;
 }
 function assess(row,pages,results,plan,now=Date.now()){
  const out={id:row?.id,country:row?.country,revision:row?.revision,checked_at:new Date(now).toISOString(),read_only:true,eligible_for_sale:false,order_allowed:false,payment_allowed:false,publish_allowed:false,market:null,candidates:[],supplier_count:0,observed_pages:0,conflicts:0,lowest_observed:{all:null,zero:null,prepay:null,verified:false}};
  if(row?.country!=='KR'||row.pinned||row.registration?.state==='linked'||row.record?.identity_review||row.record?.variant_conflict)return {...out,state:'scope_or_identity_hold'};
  out.market=market(row,results,now);const scoped=(Array.isArray(pages)?pages:[]).filter(p=>p?.id===row.id&&p.country===row.country&&p.revision===row.revision&&p.read_only===true&&p.publish_allowed===false&&p.order_allowed===false&&p.payment_allowed===false);out.coverage=coverage(scoped);out.coverage.scope_excluded_batches=(Array.isArray(pages)?pages.length:0)-scoped.length;if(out.coverage.scope_excluded_batches)out.coverage.complete=false;const snapshots=new Set(scoped.map(p=>p.feed_snapshot).filter(Boolean));out.observed_pages=scoped.length;if(scoped.some(p=>p.state==='supplier_safety_configuration_error'||p.state==='configuration_error'||p.state==='scope_or_identity_hold')){out.coverage.complete=false;return {...out,state:'supplier_scope_recheck_required'};}if(scoped.some(p=>p.state==='feed_configuration_changed')||snapshots.size>1)return {...out,state:'feed_configuration_changed'};const observedModes=new Set(scoped.map(p=>p.research_mode).filter(Boolean));if(observedModes.size>1)return {...out,state:'research_mode_changed'};const offsets=scoped.map(p=>p.offset).filter(Number.isSafeInteger);if(new Set(offsets).size!==offsets.length)return {...out,state:'duplicate_batch'};const validTimes=scoped.filter(p=>p.checked_at!==undefined);if(validTimes.some(p=>!fresh(p.checked_at,now)))return {...out,state:'stale_batch'};out.observed_pages=0;const unique=new Map(),conflicts=new Set(),rawEvidence=new Map();const supplierKey=x=>safe(x).normalize('NFKC').trim().toLowerCase();const heldSuppliers=new Set();for(const page of scoped){for(const f of Array.isArray(page.feeds)?page.feeds:[]){if(f?.supplier_safety_state==='risk_hold'&&supplierKey(f.supplier))heldSuppliers.add(supplierKey(f.supplier));}for(const c of Array.isArray(page.candidates)?page.candidates:[]){if(c?.supplier_review?.safety?.state==='risk_hold'&&supplierKey(c.supplier))heldSuppliers.add(supplierKey(c.supplier));}} const hashOK=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);for(const page of scoped){for(const e of Array.isArray(page.offer_evidence)?page.offer_evidence.slice(0,2000):[]){if(!hashOK(e?.key)||e.signature!==null&&!hashOK(e.signature))continue;if(e.signature===null||rawEvidence.has(e.key)&&rawEvidence.get(e.key)!==e.signature)rawEvidence.set(e.key,null);else rawEvidence.set(e.key,e.signature);}}
  for(const page of scoped){if(page?.id!==row.id||page.country!==row.country||page.revision!==row.revision||page.read_only!==true||page.publish_allowed!==false||page.order_allowed!==false||page.payment_allowed!==false)continue;out.observed_pages++;if(page.state!==undefined&&page.state!=='review_only')continue;for(const c of Array.isArray(page.candidates)?page.candidates:[]){if(c?.verified!==false||c.eligible_for_sale!==false||c.domestic_state==='foreign_excluded')continue;const supplier=safe(c.supplier),title=safe(c.title);if(!supplier||!title)continue;const key=hashOK(c.offer_hash)?'hash:'+c.offer_hash:JSON.stringify([supplier.toLowerCase(),safe(c.source,500),safe(c.model),title,c.bulk_quote?.quantity??null]);const facts=[supplierKey(supplier),safe(c.source,500),c.cost,c.shipping,c.stock,c.moq,c.payment_mode,c.stock_country,c.dispatch_country,c.identity,c.domestic_state,c.currency,c.observed_at,c.quote_terms_valid,c.price_valid_until,c.valid_from,c.bulk_quote,c.supplier_review?.safety?.state??null];if(Array.isArray(page.offer_evidence)&&hashOK(c.offer_hash)&&!page.offer_evidence.some(e=>e?.key===c.offer_hash&&hashOK(e.signature)))conflicts.add(key);if(unique.has(key)&&JSON.stringify(unique.get(key).facts)!==JSON.stringify(facts))conflicts.add(key);if(!unique.has(key))unique.set(key,{c,facts});}}
  for(const [key,{c}] of unique){const a={offer_hash:hashOK(c.offer_hash)?c.offer_hash:null,supplier:safe(c.supplier),title:safe(c.title),model:safe(c.model),source:safe(c.source,500),supplier_review_state:c.supplier_review?.state==='operator_review_recorded'?'operator_review_recorded':'evidence_pending',identity:safe(c.identity,50),cost:cash(c.cost,1)?c.cost:null,shipping:cash(c.shipping)?c.shipping:null,stock:cash(c.stock)?c.stock:null,moq:cash(c.moq,1)?c.moq:null,payment_mode:modes.includes(c.payment_mode)?c.payment_mode:null,domestic_state:safe(c.domestic_state,50),observed_at:fresh(c.observed_at,now)?new Date(c.observed_at).toISOString():null,zero_contract_verified:false,eligible_for_sale:false,price_verified:false,estimate:null,local_unit_reported:c.currency==='KRW'&&c.stock_country==='KR'&&c.dispatch_country==='KR'};
   const safety=c.supplier_review?.safety;
   a.supplier_safety_state=heldSuppliers.has(supplierKey(a.supplier))||safety?.state==='risk_hold'?'risk_hold':a.source&&safety?.state==='safety_review_recorded'&&Array.isArray(safety.reasons)&&safety.reasons.length===0&&safety.independently_verified===false&&safety.contract_verified===false&&safety.purchase_allowed===false&&safety.publish_allowed===false?'safety_review_recorded':'safety_evidence_pending';
   a.supplier_safety_verified=false;a.purchase_allowed=false;a.publish_allowed=false;
   a.quote_active=supplierObservationActive(c,now);a.price_valid_until=typeof c.price_valid_until==='string'?safe(c.price_valid_until,40):null;a.landed_cost=a.quote_active&&a.moq===1&&a.cost!==null&&a.shipping!==null?a.cost+a.shipping:null;a.bulk_quote=a.quote_active?bulkEvidence(c,a):null;
   if(conflicts.has(key)||hashOK(c.offer_hash)&&rawEvidence.get(c.offer_hash)===null)a.state='conflicting_supplier_offer';else if(a.supplier_safety_state==='risk_hold')a.state='supplier_risk_hold';else if(!a.quote_active)a.state='stale_or_unavailable';else if(a.payment_mode==='prepay'){a.state='prepayment_required';if(exactIds.includes(a.identity)&&a.domestic_state==='reported_domestic'&&c.stock_country==='KR'&&c.dispatch_country==='KR'&&a.moq===1&&a.observed_at&&a.stock>0&&c.currency==='KRW'&&a.landed_cost!==null&&out.market.comparison_total!==null)a.estimate=estimate(plan,a,out.market.comparison_total,now,row);}else if(!exactIds.includes(a.identity))a.state='identity_unconfirmed';else if(a.domestic_state!=='reported_domestic'||c.stock_country!=='KR'||c.dispatch_country!=='KR'||a.moq!==1||!a.payment_mode)a.state='local_terms_unconfirmed';else if(!a.observed_at||a.stock===null||a.stock<=0||c.currency!=='KRW'||a.landed_cost===null)a.state='stale_or_unavailable';else if(out.market.comparison_total===null)a.state='market_unconfirmed';else {a.estimate=estimate(plan,a,out.market.comparison_total,now,row);a.state=!a.estimate?'cost_conditions_missing':a.estimate.maximum_cost<a.cost||a.estimate.status!=='target_possible'?'price_above_target':out.market.comparison_basis==='approved_quote_min'?'quote_review_possible':'display_review_possible';}
   if(['conflicting_supplier_offer','supplier_risk_hold','stale_or_unavailable'].includes(a.state)){a.cost=null;a.shipping=null;a.stock=null;a.landed_cost=null;a.bulk_quote=null;a.estimate=null;}a.funding_review=funding(a);out.candidates.push(a);
  }
  const comparable=out.candidates.filter(a=>!['conflicting_supplier_offer','supplier_risk_hold'].includes(a.state)&&exactIds.includes(a.identity)&&a.domestic_state==='reported_domestic'&&a.local_unit_reported&&a.moq===1&&a.stock>0&&a.observed_at&&a.landed_cost!==null&&a.payment_mode&&a.source).sort((a,b)=>a.landed_cost-b.landed_cost);const best=xs=>xs[0]?{supplier:xs[0].supplier,source:xs[0].source,landed_cost:xs[0].landed_cost,supplier_review_state:xs[0].supplier_review_state,supplier_safety_state:xs[0].supplier_safety_state,verified:false}:null;out.lowest_observed={safety_reviewed:best(comparable.filter(a=>a.supplier_safety_state==='safety_review_recorded')),all:best(comparable),zero:best(comparable.filter(a=>a.payment_mode!=='prepay')),prepay:best(comparable.filter(a=>a.payment_mode==='prepay')),compared:comparable.length,reviewed_all:best(comparable.filter(a=>a.supplier_review_state==='operator_review_recorded')),reviewed_zero:best(comparable.filter(a=>a.supplier_review_state==='operator_review_recorded'&&a.payment_mode!=='prepay')),reviewed_prepay:best(comparable.filter(a=>a.supplier_review_state==='operator_review_recorded'&&a.payment_mode==='prepay')),scope:'returned_candidate_rows_only',verified:false};
  const bulkGroups=new Map();for(const a of out.candidates){if(!a.bulk_quote||['conflicting_supplier_offer','supplier_risk_hold'].includes(a.state)||!exactIds.includes(a.identity))continue;const q=a.bulk_quote,prior=bulkGroups.get(q.quantity);if(!prior||q.total<prior.total)bulkGroups.set(q.quantity,{...q,supplier:a.supplier,source:a.source,supplier_review_state:a.supplier_review_state});}out.bulk_prepay_observed=[...bulkGroups.values()].sort((a,b)=>a.quantity-b.quantity);
  out.candidates.sort((a,b)=>stateRank[a.state]-stateRank[b.state]||(a.landed_cost??Infinity)-(b.landed_cost??Infinity)||a.supplier.localeCompare(b.supplier));out.conflicts=conflicts.size+[...rawEvidence.values()].filter(v=>v===null).length;if(out.conflicts>0)out.coverage.complete=false;out.supplier_count=new Set(out.candidates.map(x=>x.supplier.toLowerCase())).size;out.state=out.observed_pages?'review_only':'not_observed';return out;
 }
 // Select an internal paced work chunk, never cap the operator's selection to the chunk size.
 function pendingRows(rows,observations){
  if(!Array.isArray(rows)||!(observations instanceof Map))return [];
  const unique=new Map(),conflicts=new Set();for(const r of rows){if(!r||r.country!=='KR'||typeof r.id!=='string'||!Number.isSafeInteger(r.revision)||r.revision<0||typeof r.record?.source_url!=='string'||!r.record.source_url)continue;const prior=unique.get(r.id);if(prior&&(prior.revision!==r.revision||prior.record.source_url!==r.record.source_url||prior.pinned!==r.pinned||prior.registration?.state!==r.registration?.state||!!prior.record.identity_review!==!!r.record.identity_review||!!prior.record.variant_conflict!==!!r.record.variant_conflict))conflicts.add(r.id);else if(!prior)unique.set(r.id,r);}
  const pending=[];for(const r of unique.values()){if(conflicts.has(r.id)||r.pinned||r.registration?.state==='linked'||r.record.identity_review||r.record.variant_conflict)continue;const o=observations.get(r.id),current=o?.revision===r.revision&&o.source===r.record.source_url?o:null;if(current?.next===null)continue;pending.push({row:r,offset:current?.next??0});}
  return pending.sort((a,b)=>a.offset-b.offset).map(x=>x.row);
 }
 // Current archive records are authoritative; retained results may not outlive their row or route.
 // A transport success can still contain failed supplier feeds. Keep the failed cursor
 // instead of treating a partly observed batch as a completed search.
 // A raw page is diagnostic only; its displayed amounts must resolve to a current,
 // non-conflicting candidate in the existing aggregated review.
 function reviewOffer(raw,review){
  if(!raw||!Array.isArray(review?.candidates))return null;
  const matches=review.candidates.filter(c=>raw.offer_hash?c.offer_hash===raw.offer_hash:c.supplier===raw.supplier&&c.source===raw.source&&(raw.title==null||c.title===raw.title)&&(raw.model==null||c.model===raw.model));
  if(matches.length!==1)return null;
  const c=matches[0];if(['conflicting_supplier_offer','supplier_risk_hold','stale_or_unavailable'].includes(c.state)||c.quote_active!==true)return null;
  return c;
 }
 function retrySupplierPage(p){return p?.state==='request_failed'&&(p.http==null||[0,429,502,503,504].includes(p.http))||p?.state==='unavailable'||p?.state==='review_only'&&Array.isArray(p.feeds)&&p.feeds.some(f=>f?.state==='unavailable');}
 function supplierRetryDeadline(retryAfter,now=Date.now(),minimum=10000){
  const ms=Number.isFinite(retryAfter)&&retryAfter>=0?Math.min(Number.MAX_SAFE_INTEGER-now,retryAfter*1000):0;
  return now+Math.max(minimum,ms);
 }
 function catalogContinuation(pages){
  const tail=Array.isArray(pages)?pages.at(-1):null;
  return !!tail?.next&&(pages.length<100||!!tail.retry_at);
 }
 // Page continuation must acknowledge the exact cursor and same approved-feed configuration.
 function validSupplierBatch(p,offset,expected=null){
  if(!p||!Number.isSafeInteger(offset)||offset<0||offset%4!==0||p.offset!==offset||typeof p.more!=='boolean'||(p.next!==null&&(!Number.isSafeInteger(p.next)||p.next!==offset+4||p.next>500))||p.more!==(p.next!==null))return false;
  if(['review_only','unavailable'].includes(p.state)){
   if(typeof p.feed_snapshot!=='string'||!/^[a-f0-9]{64}$/.test(p.feed_snapshot)||expected&&p.feed_snapshot!==expected||!Number.isSafeInteger(p.total_feeds)||p.total_feeds<=offset||p.total_feeds>500||!Array.isArray(p.feeds)||p.feeds.length!==Math.min(4,p.total_feeds-offset)||p.more!==(offset+4<p.total_feeds))return false;
   if(new Set(p.feeds.map(f=>f?.feed_key)).size!==p.feeds.length||p.feeds.some(f=>typeof f?.feed_key!=='string'||!/^[a-f0-9]{64}$/.test(f.feed_key)||!['observed','unavailable'].includes(f.state)))return false;
  }
  return true;
 }
 function scopedEntries(entries,rows,country,mode){
  if(country!=='KR'||!['zero','prepay','all'].includes(mode))return [];
  const current=new Map((Array.isArray(rows)?rows:[]).filter(r=>r&&typeof r.id==='string').map(r=>[r.id,r]));
  return (Array.isArray(entries)?entries:[]).filter(e=>{const r=current.get(e?.id);return !!r&&r.country===country&&!r.pinned&&r.registration?.state!=='linked'&&!r.record?.identity_review&&!r.record?.variant_conflict&&typeof r.record?.source_url==='string'&&r.record.source_url===e.source&&r.revision===e.revision&&Array.isArray(e.pages)&&e.pages.every(p=>p?.id===r.id&&p.country===country&&p.revision===r.revision&&(p.research_mode===mode||p.state==='request_failed'&&p.research_mode===undefined)&&p.read_only===true&&p.publish_allowed===false&&p.order_allowed===false&&p.payment_allowed===false);});
 }
 function report(country,products,now=Date.now()){
  const input=Array.isArray(products)?products:[],eligible=country==='KR'?input.filter(p=>p?.country===country&&p.read_only===true&&p.eligible_for_sale===false&&p.publish_allowed!==true&&p.order_allowed!==true&&p.payment_allowed!==true):[];
  const rows=eligible.slice(0,500),counts={},fundingCounts={prepay_reported:0,prepay_amount_unconfirmed:0,cash_timing_unconfirmed:0,terms_unconfirmed:0,review_hold:0,unreported:0};
  let complete=0,partial=0,risk=0,shippingAssumption=0,expiredOrInvalid=0,scopeHolds=0;
  for(const p of rows){if(p.coverage?.complete===true)complete++;else partial++;if(p.state==='supplier_scope_recheck_required')scopeHolds++;
   for(const c of Array.isArray(p.candidates)?p.candidates:[]){if(!c||typeof c!=='object')continue;
    const state=Object.hasOwn(stateRank,c.state)?c.state:'unrecognized';counts[state]=(counts[state]||0)+1;
    if(c.supplier_safety_state==='risk_hold')risk++;if(c.quote_active===false)expiredOrInvalid++;
    const f=c.funding_review,k=f?.verified===false&&f.zero_capital_verified===false&&f.purchase_allowed===false&&Object.hasOwn(fundingCounts,f.state)?f.state:'unreported';fundingCounts[k]++;
    if(c.estimate?.simulation_only===true&&c.estimate.shipping_cost_review?.overlap_not_verified===true)shippingAssumption++;
   }
  }
  return {schema:'igdc.procurement-review/1',revision:600,country,generated_at:new Date(now).toISOString(),observed:rows.some(p=>p.observed_pages>0),read_only:true,publish_allowed:false,order_allowed:false,payment_allowed:false,counts,products:rows,eligible_products:eligible.length,reported_products:rows.length,truncated:eligible.length>rows.length,review_summary:{scope_excluded_products:input.length-eligible.length,configured_scope_complete_products:complete,partial_or_unconfirmed_products:partial,risk_hold_candidate_rows:risk,supplier_scope_hold_products:scopeHolds,expired_or_invalid_quote_rows:expiredOrInvalid,funding_candidate_rows:fundingCounts,shipping_assumption_candidate_rows:shippingAssumption,zero_capital_verified:false,market_wide_verified:false},limitations:['supplier_statement_not_verified_contract','display_price_not_checkout_total','no_automatic_approval','local_review_only','cashflow_and_fulfillment_assumptions_unverified']};
 }
 // Foreground, operator-started bounded scan. No automatic writes, no paid search,
 // and no retry loop on a rejected response. Caller owns the selected product scope.
 async function scan({load,pending,active,stopped,wait=()=>new Promise(r=>setTimeout(r,3500)),maxBatches=3}){
  if(!Number.isSafeInteger(maxBatches)||maxBatches<1||maxBatches>3)throw Error('scan_budget_invalid');
  let batches=0,requests=0;
  const result=state=>({state,batches,requests,remaining:active()?pending():null,read_only:true,order_allowed:false,payment_allowed:false,publish_allowed:false});
  while(batches<maxBatches){if(!active())return result('scope_changed');if(stopped())return result('stopped');if(!pending())return result('finished_configured_scope');
   if(batches){await wait();if(!active())return result('scope_changed');if(stopped())return result('stopped');}
   const r=await load();batches++;requests+=Number.isSafeInteger(r?.attempted)&&r.attempted>=0?r.attempted:0;
   if(!active())return result('scope_changed');if(stopped())return result('stopped');if(r?.blocked)return result('paused_after_error');if(!r?.attempted&&pending())return result('no_progress');
  }
  return result(pending()?'batch_limit':'finished_configured_scope');
 }
 const api={assess,market,decision,report,coverage,bulkEvidence,scan,pendingRows,estimate,funding,supplierQuoteActive,scopedEntries,supplierObservationActive,nextObservationDeadline,feeMatches,comparisonCeiling,retrySupplierPage,reviewOffer,supplierRetryDeadline,catalogContinuation,nextMarketDeadline,validSupplierBatch};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterProcurement398=api;
})(typeof window==='undefined'?globalThis:window);
