'use strict';
// Demand evidence and external fulfilment rehearsal. No network or financial side effects.
(function(root){
 const W=typeof module==='object'&&module.exports?require('./wholesale70-core'):root.DCenterWholesale70;
 const P=typeof module==='object'&&module.exports?require('./wholesale72-core'):root.DCenterWholesale72;
 const T=typeof module==='object'&&module.exports?require('./wholesale74-core'):root.DCenterWholesale74;
 const flags=Object.freeze({publish_allowed:false,order_allowed:false,payment_allowed:false,dispatch_allowed:false,payout_allowed:false});
 const channels=Object.freeze({IGDC:{name:'IGDC',mode:'existing_catalog_review',docs:null},coupang:{name:'쿠팡',mode:'existing_read_adapter',docs:'https://developers.coupang.com/ko/api'},gmarket:{name:'G마켓',mode:'documented_not_connected',docs:'https://etapi.gmarket.com/'},auction:{name:'옥션',mode:'documented_not_connected',docs:'https://etapi.gmarket.com/'},smartstore:{name:'스마트스토어',mode:'not_connected',docs:'https://apicenter.commerce.naver.com/'},karrot:{name:'당근',mode:'manual_review_only',docs:null},other:{name:'기타',mode:'manual_review_only',docs:null}});
 const str=(v,n=160)=>typeof v==='string'&&v.trim().length<=n&&!/[\u0000-\u001f\u007f]/.test(v)?v.trim():'';
 const norm=v=>str(v).normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
 const integer=(x,min=0,max=1e9)=>W.whole(x,min,max);
 const fresh=(x,now,days=7)=>P.fresh(x,now,days);
 const mark=(code,detail={})=>({code,...detail,...flags});
 function safeRef(v){const ref=W.url(v);if(!ref)return '';const u=new URL(ref);u.search='';u.hash='';return u.href;}
 function evidence(identity,channel,raw,now=Date.now()){
  raw=raw||{};const errors=[];let id=null;try{id=P.product(identity);}catch{errors.push('product_identity_missing');}
  if(!Object.hasOwn(channels,channel))errors.push('channel_invalid');
  if(!id||!P.same(id,raw.identity))errors.push('evidence_identity_mismatch');
  if(raw.country!=='KR'||raw.channel!==channel)errors.push('evidence_scope_mismatch');
  const keyword=str(raw.keyword), category=str(raw.category), demandProvider=str(raw.demandProvider,80), supplyProvider=str(raw.supplyProvider,80);
  if(!keyword||!category||!demandProvider||!supplyProvider)errors.push('evidence_dimensions_missing');
  if(raw.searchMetric!=='absolute_30d_searches')errors.push('absolute_search_count_required');
  if(raw.listingMetric!=='active_matching_offers')errors.push('active_matching_offers_required');
  const searches=integer(raw.searches), listings=integer(raw.listings), demandUrl=safeRef(raw.demandUrl), supplyUrl=safeRef(raw.supplyUrl);
  if(searches===null||listings===null)errors.push('observed_counts_missing');
  if(!demandUrl||!supplyUrl)errors.push('evidence_source_missing');
  if(raw.confirmed!==true||raw.exactQuery!==true||raw.completeCount!==true)errors.push('manual_evidence_confirmation_required');
  if(raw.comparableScope!==true)errors.push('market_scope_comparability_unconfirmed');
  if(!fresh(raw.demandAt,now)||!fresh(raw.supplyAt,now))errors.push('market_evidence_stale');
  const start=Date.parse(raw.periodStart),end=Date.parse(raw.periodEnd),obs=Date.parse(raw.demandAt),supplyAt=Date.parse(raw.supplyAt);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end-start!==30*86400000||end>obs||end>now||now-end>7*86400000||Math.abs(supplyAt-end)>7*86400000)errors.push('period_not_comparable');
  if(listings===0&&raw.zeroConfirmed!==true)errors.push('zero_count_not_verified');
  return {status:errors.length?'held':'manual_evidence_reviewed',errors,identity:id,channel,country:'KR',keyword,category,demandProvider,supplyProvider,demandUrl,supplyUrl,searches,listings,periodStart:raw.periodStart||null,periodEnd:raw.periodEnd||null,demandAt:raw.demandAt||null,supplyAt:raw.supplyAt||null,measurement:'manual_review_not_live_verified',...flags};
 }
 function evaluate(input,now=Date.now()){
  const r=T.assess(input?.ctx,input?.qual,input?.terms,now), channel=r.price?.policy?.channel||input?.ctx?.settings?.channel||'', identity=r.price?.identity||input?.ctx?.identity;
  const e=evidence(identity,channel,input?.market,now), reasons=[...e.errors];
  if(!r.quality.review_ready)reasons.push(...r.quality.reasons);if(!r.price?.review_ready)reasons.push('profit_review_required');
  const ready=reasons.length===0, highDemand=ready&&e.searches>=1000, scarce=ready&&e.listings<=100;
  // Smoothing prevents a zero or very small listing count from inflating the ratio without bound.
  const score=ready?Math.round(e.searches/(e.listings+20)*1000)/1000:null;
  const key=e.identity&&Object.hasOwn(channels,channel)?JSON.stringify([P.key(e.identity),channel]):null;
  const group=ready?JSON.stringify([channel,norm(e.category),norm(e.demandProvider),norm(e.supplyProvider),new URL(e.demandUrl).hostname,new URL(e.supplyUrl).hostname,e.periodStart,e.periodEnd]):null;
  return {key,group,status:ready?'rank_candidate_review_only':'held',reasons:[...new Set(reasons)],quality:r.quality,market:e,score,highDemand,scarce,opportunity:highDemand&&scarce,price:r.price?{total:r.price.total,profit:r.price.profit,margin_bps:r.price.margin_bps,fee:r.price.fee}:null,funding:r.funding,trade_review_ready:r.review_ready,channel_mode:channels[channel]?.mode||'not_connected',...flags};
 }
 function rank(inputs,now=Date.now()){
  if(!Array.isArray(inputs)||inputs.length>200)throw Error('rank_input_limit');const groups=new Map(),held=[],seen=new Set();
  for(const input of inputs){const row=evaluate(input,now);if(row.key&&seen.has(row.key)){held.push({...row,status:'held',reasons:['duplicate_product_channel']});continue;}if(row.key)seen.add(row.key);if(!row.group){held.push(row);continue;}if(!groups.has(row.group))groups.set(row.group,[]);groups.get(row.group).push(row);}
  return {schema:'igdc.wholesale76-ranking/1',version:76,generated_at:new Date(now).toISOString(),method:{quality_tier_first:false,verified_quality_required:true,high_demand_low_competition_first:true,high_demand_threshold:1000,low_competition_threshold:100,ratio_denominator_offset:20,grouping:'same channel/category/providers/hosts/30-day period',evidence:'manual_not_live_verified'},groups:[...groups.values()].map(rows=>rows.sort((a,b)=>Number(b.opportunity)-Number(a.opportunity)||b.score-a.score||a.quality.tier-b.quality.tier||b.market.searches-a.market.searches||b.price.profit-a.price.profit||a.key.localeCompare(b.key)).map((r,i)=>({...r,rank:i+1}))),held,...flags};
 }
 // Offline event rehearsal. All events are synthetic, never write to a market or supplier.
 function rehearsal(input,events,now=Date.now()){
  const r=evaluate(input,now), trace=[], seen=new Set();let state='awaiting_payment';const out=code=>({schema:'igdc.wholesale76-rehearsal/1',simulation:true,state,code,trace,...flags});
  if(!r.trade_review_ready||r.status!=='rank_candidate_review_only')return out('trade_or_market_review_held');
  if(!Array.isArray(events)||events.length>50)return out('event_limit');
  for(const e of events){const id=str(e?.id,80),type=e?.type;if(!id||!str(type,40)){state='held';return out('event_identity_missing');}if(seen.has(id)){trace.push({type,code:'duplicate_event_ignored'});continue;}seen.add(id);
   let code='ok';if(type==='payment'&&state==='awaiting_payment'){if(e.confirmed!==true||e.currency!=='KRW'||e.amount!==r.price.total||e.quantity!==1){state='held';code='payment_mismatch';}else state='awaiting_supplier_check';}
   else if(type==='supplier_check'&&state==='awaiting_supplier_check'){if(e.stock<1||!Number.isSafeInteger(e.stock)||e.priceUnchanged!==true||e.noAdvance!==true){state='held';code='supplier_stock_price_or_funding_hold';}else state='awaiting_dispatch';}
   else if(type==='dispatch'&&state==='awaiting_dispatch'){if(e.accepted!==true){state='held';code='supplier_rejected';}else state='awaiting_delivery';}
   else if(type==='delivery'&&state==='awaiting_delivery'){if(e.confirmed!==true){state='held';code='delivery_unconfirmed';}else state='awaiting_settlement';}
   else if(type==='settlement'&&state==='awaiting_settlement'){if(e.confirmed!==true||e.gross!==r.price.total||e.fee!==r.price.fee||e.payout!==e.gross-e.fee||e.payout<0||e.currency!=='KRW'){state='held';code='settlement_mismatch';}else state='completed_simulation';}
   else if(type==='cancel'&&['awaiting_payment','awaiting_supplier_check','awaiting_dispatch'].includes(state)){state='cancelled';code='cancel_review_no_real_refund';}
   else if(type==='return'&&['awaiting_delivery','awaiting_settlement','completed_simulation'].includes(state)){state='return_review';code='return_refund_manual_review';}
   else {state='held';code='unexpected_event_order';}trace.push({type,code,state});if(state==='held'||state==='cancelled'||state==='return_review')return out(code);
  }return out(state==='completed_simulation'?'simulation_complete_no_transaction':'simulation_incomplete');
 }
 const api=Object.freeze({channels,evidence,evaluate,rank,rehearsal,safeRef});if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterWholesale76=api;
})(typeof window==='undefined'?globalThis:window);
