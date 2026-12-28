'use strict';
(function(root){
 const positive=x=>Number.isFinite(x)&&x>0;
 const nonnegative=x=>Number.isFinite(x)&&x>=0;
 const recent=(t,now)=>Number.isFinite(Date.parse(t))&&Date.parse(t)<=now&&now-Date.parse(t)<86400000;
 const validTime=(t,now)=>Number.isFinite(Date.parse(t))&&Date.parse(t)>now;
 function compare(p,markets,demand,policy={},now=Date.now()){
  const quote=[],offer=[];for(const d of markets||[]){if(d.country!=='KR'||d.read_only!==true)continue;
   for(const q of d.checkout_quotes||[])if(!p.identity_review&&!d.identity_pending&&q.currency==='KRW'&&positive(q.total)&&nonnegative(q.shipping)&&positive(q.price)&&q.price+q.shipping===q.total&&q.quantity===1&&q.condition==='new'&&q.variant==='single'&&q.available===true&&q.tax_included===true&&q.unconditional===true&&q.shipping_confirmed===true&&q.origin==='approved_retail_quote_feed'&&validTime(q.expires_at,now)&&q.brand===p.brand&&q.model===p.model&&q.title===p.title)quote.push({...q,market:d.market});
   for(const o of [...(d.offers||[]),...(d.page_observations||[])])if(o.currency==='KRW'&&positive(o.price)&&o.identity!=='similar_family_reference'&&o.identity&&(!o.expires_at||validTime(o.expires_at,now)))offer.push({...o,market:d.market});
  }quote.sort((a,b)=>a.total-b.total);offer.sort((a,b)=>a.price-b.price);
  const q=quote[0],o=offer[0],market=q?.total??o?.price??null,kind=q?'checkout_quote':o?'listing_reference':'unavailable';
  const cost=p.observed_supplier_cost?.currency==='KRW'&&positive(p.observed_supplier_cost.amount)?p.observed_supplier_cost.amount:null;
  const shipping=nonnegative(p.shipping_observed)?p.shipping_observed:null;
  const other=nonnegative(policy.other)?policy.other:null,fee=nonnegative(policy.fee)&&policy.fee<100?policy.fee:null,target=nonnegative(policy.target)&&policy.target<100?policy.target:null;
  const reasons=[];if(p.identity_conflict)reasons.push('상품 식별 충돌');if(p.identity_review)reasons.push('상품 동일성 추가 검증 필요');if(p.stock===0)reasons.push('품절');if(p.minimum_order>1)reasons.push('최소 주문 '+p.minimum_order+'개');if(p.options?.length||p.options_truncated)reasons.push('옵션별 원가 확인');if(p.image_rights==='denied')reasons.push('이미지 이용 불가');if(!p.internal_save_eligible)reasons.push('원장 저장 요건 미충족');if(cost===null)reasons.push('공급가 미확인');if(shipping===null)reasons.push('배송비 미확인');if(!q)reasons.push('동일 조건 결제가 미확인');
  const minResale=positive(p.minimum_resale)?p.minimum_resale:0;
  const profit=market!==null&&cost!==null&&shipping!==null&&other!==null&&fee!==null?Math.floor(market*(1-fee/100)-cost-shipping-other):null;
  const margin=profit!==null?profit/market*100:null,maximumCost=market!==null&&shipping!==null&&other!==null&&fee!==null&&target!==null?Math.floor(market*(1-(fee+target)/100)-shipping-other):null;
  const demandLower=demand?.status==='observed_monthly_searches'&&nonnegative(demand.lower)?demand.lower:null;
  const blocked=p.identity_conflict||p.stock===0||p.image_rights==='denied'||!p.internal_save_eligible;
  const state=blocked?'hold':profit!==null&&(profit<=0||market<minResale)?'exclude':profit!==null&&target!==null&&margin>=target&&q&&p.minimum_order===1&&p.stock>0&&!p.options?.length&&!p.options_truncated?'priority':profit!==null&&target!==null&&margin>=target?'conditional':'review';
  return {state,kind,market,cost,shipping,profit,margin,maximumCost,demandLower,quoteCount:quote.length,referenceCount:offer.length,bestQuote:q||null,bestReference:o||null,reasons,verified_profit:false};
 }
 const order={priority:0,conditional:1,review:2,hold:3,exclude:4};
 function sort(a,b){return order[a.analysis.state]-order[b.analysis.state]||(b.analysis.demandLower??-1)-(a.analysis.demandLower??-1)||(b.analysis.margin??-Infinity)-(a.analysis.margin??-Infinity)||a.product.title.localeCompare(b.product.title);}
 function query(p){return [p.brand,(p.model&&!/^(해당\s*없음|없음|미확인|n\/?a|none)$/i.test(p.model)?p.model:p.title)].filter(Boolean).join(' ').replace(/[,<>]/g,' ').trim().slice(0,80);}
 // Purchase observation and cost-to-supply estimate are distinct; no margin in supply cost.
 function supplyCost(a,market,policy={}){
  const purchase=a.cost,shipping=a.shipping,other=nonnegative(policy.other)?policy.other:null,fee=nonnegative(policy.fee)&&policy.fee<100?policy.fee:null;
  const subtotal=[purchase,shipping,other].every(nonnegative)?purchase+shipping+other:null;
  const fees=fee===0?0:fee!==null&&positive(market)?market*fee/100:null;
  const total=subtotal!==null&&fees!==null?Math.ceil(subtotal+fees):null;
  return {purchase,shipping,other,fee_percent:fee,fee_tax_estimate:fees,subtotal,total,verified:false};
 }
 // Only time-bounded, directly observed completed sales are turnover evidence.
 function turnover885(metrics,now=Date.now()){
  const valid=[];
  for(const m of metrics||[]){if(m.metric!=='sold'||!Number.isSafeInteger(m.count)||m.count<0||!recent(m.checked_at,now))continue;
   const period=String(m.period||'').replace(/\s/g,'');const match=/^(?:최근|지난)(1|7|30)일(?:간)?$/.exec(period);if(!match)continue;
   // A period asserted by a model or an undated source is not enough.
   const evidence=String(m.evidence||'').replace(/\s/g,'');if(!evidence.includes(period.replace(/간$/,'')))continue;
   if(!/(판매|판매완료|판매량)/.test(evidence))continue;
   const days=Number(match[1]);valid.push({count:m.count,days,perDay:m.count/days,url:m.url,checked_at:m.checked_at});
  }
  // No aggregation across potentially overlapping seller listings.
  return valid.sort((a,b)=>a.days-b.days||a.perDay-b.perDay)[0]||null;
 }
 function report(rows,policy={},now=Date.now()){
 const list=rows.map(r=>{const a=r.analysis,p=r.product,web=(mergeWeb(r.popularityWeb,r.web)?.observations||[]),exact=web.filter(x=>x.identity==='web_exact_candidate_reference'),similar=web.filter(x=>x.identity==='similar_family_reference'),allPrices=exact.filter(x=>positive(x.price)&&x.currency==='KRW'&&Object.hasOwn(platforms,marketPlatform(x.url))),recentPrices=allPrices.filter(x=>recent(x.price_checked_at||x.checked_at,now)),prices=(recentPrices.length?recentPrices:allPrices).sort((a,b)=>a.price-b.price),legacy=a.bestQuote||a.bestReference||null,webLower=prices.length&&(!positive(a.market)||prices[0].price<a.market),reference=webLower?prices[0]:legacy||prices[0]||null,market=webLower?prices[0].price:a.market??prices[0]?.price??null,marketKind=webLower||!legacy&&prices.length?'listing_reference':a.kind;
 const host=o=>{const h=marketPlatform(o.url);if(!Object.hasOwn(platforms,h))return null;const a=h.split('.');if(a.length<=2)return h;return a.slice(/^(co|or|ne|go|ac)\.kr$/.test(a.slice(-2).join('.'))?-3:-2).join('.');};
 const hostPrices=new Map();for(const x of prices){const h=host(x);if(h&&!hostPrices.has(h))hostPrices.set(h,x.price);}const marketPrices=[...hostPrices.values()].sort((a,b)=>a-b),sourceCount=marketPrices.length;
 const metrics=[...new Map([...((r.popularityWeb?.observations||[]).filter(x=>x.identity==='web_exact_candidate_reference')),...exact].filter(x=>['reviews','purchases','sold'].includes(x.metric)&&nonnegative(x.count)&&Object.hasOwn(platforms,marketPlatform(x.url))).map(x=>[x.url+'|'+x.metric,x])).values()];
 const saleTarget=positive(market)?Math.max(1,Math.floor(market*0.99)):null; const supply=supplyCost(a,market,policy),estimatedProfit=market!==null&&supply.total!==null?Math.floor(market-supply.total):null; const competitiveSupply=supplyCost(a,saleTarget,policy),competitiveProfit=saleTarget!==null&&competitiveSupply.total!==null?Math.floor(saleTarget-competitiveSupply.total):null,competitiveMargin=competitiveProfit!==null&&saleTarget>0?competitiveProfit/saleTarget*100:null;
 const estimatedMargin=estimatedProfit!==null&&market>0?estimatedProfit/market*100:null,target=nonnegative(policy.target)&&policy.target<100?policy.target:null;
 const maximumCost=market!==null&&a.shipping!==null&&nonnegative(policy.other)&&nonnegative(policy.fee)&&target!==null?Math.floor(market*(1-(policy.fee+target)/100)-a.shipping-policy.other):null;
 const difference=market!==null&&a.cost!==null?market-a.cost:null,blocked=a.state==='hold'||p.identity_conflict||p.stock===0||p.image_rights==='denied';
 const contrary=positive(p.minimum_resale)&&market!==null&&market<p.minimum_resale;
 const rank=blocked?'hold':market===null||a.cost===null?'unconfirmed':difference<=0||estimatedProfit!==null&&estimatedProfit<=0||contrary?'exclude':a.state==='priority'&&marketKind==='checkout_quote'?'priority':sourceCount>=2&&estimatedMargin!==null&&target!==null&&estimatedMargin>=target&&!p.identity_review&&p.minimum_order===1&&p.stock>0&&!p.options?.length&&!p.options_truncated?'price_candidate':'review';
 const demandKnown=metrics.some(m=>m.count>0)||(a.demandLower??0)>0;
 const supplyKnown=p.stock>0&&p.minimum_order===1&&a.shipping!==null&&!p.options?.length&&!p.options_truncated&&!p.identity_review;
 const freshHosts=new Set(recentPrices.filter(o=>o.currency==='KRW'&&o.review_only!==true).map(host).filter(Boolean)); const fresh=marketKind==='checkout_quote'||reference&&reference.review_only!==true&&recentPrices.includes(reference)&&freshHosts.size>=2;
 const supplierFresh=recent(p.supplier_cost_observed_at||p.observed_at,now),stockFresh=recent(p.stock_observed_at||p.observed_at,now); const wholesaleObserved=!!p.source_url&&(p.observed_supplier_cost?.verified_purchase_cost===true||(['domeggook','domeme','ownerclan','domesin','specialoffer'].includes(p.supplier)&&!!p.supplier_sku)||p.research_intake691?.method==='official_api'); const viable=competitiveProfit!==null&&competitiveProfit>0&&target!==null&&competitiveMargin>=target&&saleTarget<market&&(!positive(p.minimum_resale)||saleTarget>=p.minimum_resale); // Test resilience at a further 5% markdown; this is a scenario, not a predicted price.
 const stressSale=positive(saleTarget)?Math.floor(saleTarget*0.95):null,stressSupply=supplyCost(a,stressSale,policy),stressProfit=positive(stressSale)&&stressSupply.total!==null?stressSale-stressSupply.total:null;
 const targetMaxPurchase=positive(saleTarget)&&competitiveSupply.fee_tax_estimate!==null&&nonnegative(a.shipping)&&nonnegative(policy.other)&&target!==null?Math.floor(saleTarget-Math.ceil(saleTarget*policy.fee/100)-a.shipping-policy.other-Math.ceil(saleTarget*target/100)):null;
 const breakEven=competitiveSupply.subtotal!==null&&competitiveSupply.fee_percent!==null?Math.ceil(competitiveSupply.subtotal/(1-competitiveSupply.fee_percent/100)):null;
 const checks={demand:demandKnown,supply_conditions:supplyKnown,market_fresh:fresh===true,supplier_fresh:supplierFresh&&!p.supplier_review_only896,stock_fresh:stockFresh&&!p.supplier_review_only896,wholesale:wholesaleObserved,competitive_margin:viable,stress_profit:stressProfit!==null&&stressProfit>0};
 const recommendation= ['priority','price_candidate'].includes(rank)&&Object.values(checks).every(Boolean)?'priority_review':rank==='hold'?'hold':rank==='exclude'||competitiveProfit!==null&&competitiveProfit<=0||positive(p.minimum_resale)&&saleTarget!==null&&saleTarget<p.minimum_resale?'exclude':'conditional_review';
 const gaps=Object.keys(checks).filter(k=>!checks[k]);
 const purchaseCostVerified=p.observed_supplier_cost?.verified_purchase_cost===true;
 const recommendation_reasons=[purchaseCostVerified?'매입원가 확인 자료 별도 검토':'관측 공급가 · 실제 매입원가 미확정',demandKnown?'수요 지표 확인':'수요 미확인',supplyKnown?'재고·낱개 주문·배송 관측 확인':'공급 조건 추가 확인',estimatedMargin===null?'예상 마진 미확인':'예상 마진 '+estimatedMargin.toFixed(1)+'%',sourceCount?'독립 시장 출처 '+sourceCount+'곳':'독립 웹 가격 출처 미확인',fresh?'최근 가격 근거':'최근 가격 재확인 필요',supplierFresh?'최근 공급 관측':'공급가·재고 재확인 필요',wholesaleObserved?'공급처 원가 근거 있음':'도매·제조 공급 원가 근거 미확인',viable?'시중가보다 낮은 판매가에서도 목표 마진 충족':'경쟁 판매가 기준 목표 마진 미확인 또는 미달',stockFresh?'최근 재고 관측':'재고 재확인 필요',stressProfit!==null&&stressProfit>0?'추가 5% 가격 하락 시에도 예상 이익 유지':'추가 가격 하락 시 수익 위험','실매입·반품·판매권 별도 검증'];
 return {...r,turnover885:turnover885(metrics,now),recommendation,recommendation_reasons,purchaseCostVerified,supplierFresh,stockFresh,wholesaleObserved,saleTarget,stressSale,stressProfit,targetMaxPurchase,breakEven,recommendation_checks:checks,recommendation_gaps:gaps,freshSourceCount:freshHosts.size,reusableSourceCount:new Set(recentPrices.map(host).filter(Boolean)).size,competitiveProfit,competitiveMargin,competitiveSupply,finalSaleApproved:false,reference,market,marketKind,similar,metrics,supply,estimatedProfit,estimatedMargin,maximumCost,difference,rank,sourceCount,marketRange:sourceCount?{min:marketPrices[0],max:marketPrices[sourceCount-1],median:sourceCount%2?marketPrices[(sourceCount-1)/2]:(marketPrices[sourceCount/2-1]+marketPrices[sourceCount/2])/2}:null};});
 const popular=list.filter(r=>r.metrics.length||r.analysis.demandLower!==null);
 const ranks={priority:0,price_candidate:1,review:2,unconfirmed:3,hold:4,exclude:5};
 const candidates=list.filter(r=>r.difference>0&&r.competitiveProfit!==null&&r.competitiveProfit>0&&['priority','price_candidate','review'].includes(r.rank)).sort((a,b)=>Number(b.recommendation==='priority_review')-Number(a.recommendation==='priority_review')||ranks[a.rank]-ranks[b.rank]||(b.competitiveMargin??-Infinity)-(a.competitiveMargin??-Infinity)||(b.stressProfit??-Infinity)-(a.stressProfit??-Infinity)||b.difference-a.difference);
 return {list,popular,candidates,similar:list.flatMap(r=>r.similar.map(o=>({r,o}))),marketCount:list.filter(r=>r.market!==null).length,missingCost:list.filter(r=>r.analysis.cost===null).length,metricCount:list.filter(r=>r.metrics.length).length,suppliers:new Set(list.map(r=>r.product.supplier).filter(Boolean)).size,decisionCounts:Object.fromEntries(Object.keys(ranks).map(k=>[k,list.filter(r=>r.rank===k).length]))};
 }
 const platforms={coupang:'쿠팡',karrot:'당근',gmarket:'G마켓',auction:'옥션',ssg:'SSG',lotteon:'롯데온',oliveyoung:'올리브영',eleven:'11번가',naver:'네이버',danawa:'다나와'};
 function marketPlatform(url){try{const h=new URL(url).hostname.toLowerCase();for(const [k,domains] of Object.entries({coupang:['coupang.com'],karrot:['daangn.com','karrotmarket.com'],gmarket:['gmarket.co.kr','gmarket.com'],auction:['auction.co.kr'],ssg:['ssg.com'],lotteon:['lotteon.com'],oliveyoung:['oliveyoung.co.kr'],eleven:['11st.co.kr'],naver:['naver.com'],danawa:['danawa.com']}))if(domains.some(d=>h===d||h.endsWith('.'+d)))return k;return h;}catch{return '';}}
 function marketBreakdown(r,policy={},requested=[]){
  const groups=new Set(['coupang','karrot','gmarket','auction',...requested.filter(k=>Object.hasOwn(platforms,k))]);for(const d of r.markets||[])if(d.market)groups.add(d.market);for(const o of mergeWeb(r.popularityWeb,r.web)?.observations||[]){if(o.identity==='web_exact_candidate_reference'&&positive(o.price)){const k=marketPlatform(o.url);if(k)groups.add(k);}}
  return [...groups].map(k=>{const markets=(r.markets||[]).filter(d=>d.market===k),web={observations:(mergeWeb(r.popularityWeb,r.web)?.observations||[]).filter(o=>marketPlatform(o.url)===k)};const a=compare(r.product,markets,r.demand,policy),v=report([{...r,analysis:a,web,popularityWeb:null}],policy).list[0];return {market:k,label:platforms[k]||k,price:v.market,basis:v.marketKind,difference:v.difference,estimated_supply_cost:v.supply.total,cost_components:v.supply,estimated_profit:v.estimatedProfit,estimated_margin:v.estimatedMargin,maximum_purchase_cost:v.maximumCost,checked_at:v.reference?.price_checked_at||v.reference?.checked_at||null,url:v.reference?.url||null};});
 }
 // Unknown refresh fields never overwrite observed facts; zero is a valid stock/shipping value.
 function mergeObservation(base,fields={}){
  const next={...base};
  for(const k of ['stock','shipping_observed','minimum_order','minimum_resale'])if(nonnegative(fields[k]))next[k]=fields[k];
  if(nonnegative(fields.stock)&&fields.stock_observed_at)next.stock_observed_at=fields.stock_observed_at;
  if(positive(fields.observed_supplier_cost?.amount)&&fields.observed_supplier_cost.currency==='KRW'){next.observed_supplier_cost=fields.observed_supplier_cost;if(fields.supplier_cost_observed_at)next.supplier_cost_observed_at=fields.supplier_cost_observed_at;}
  if(Array.isArray(fields.options)&&fields.options.length){next.options=fields.options;next.options_truncated=fields.options_truncated===true;}
  if(fields.options_truncated===true)next.options_truncated=true;
  if(fields.image_rights==='denied')next.image_rights='denied';
  if(fields.identity_review===true)next.identity_review=true;
  return next;
 }
 function mergeWeb(old,fresh){
  if(!fresh)return old||null;
  // Keep successful evidence if a new attempt is limited; replace only matching observations.
  const map=new Map((old?.observations||[]).map(o=>[o.url+'|'+(o.metric||''),o]));
  for(const o of fresh.observations||[]){const k=o.url+'|'+(o.metric||''),prev=map.get(k);if(prev&&Date.parse(prev.checked_at)>Date.parse(o.checked_at))continue; if(prev&&Date.parse(prev.checked_at)===Date.parse(o.checked_at)&&prev.review_only!==true&&o.review_only===true)continue; map.set(k,prev&&prev.identity===o.identity&&prev.currency===o.currency&&o.price==null&&prev.price>0?{...o,price:prev.price,price_basis:prev.price_basis,price_checked_at:prev.price_checked_at||prev.checked_at,review_only:prev.review_only===true||o.review_only===true}:o);}
  return {...fresh,observations:[...map.values()]};
 }
 // Local-only investigation: no external calls and no fabricated prices.
 function investigation807(v){
   const p=v.product||{},a=v.analysis||{},c=v.competitiveSupply||{},range=v.marketRange;
   const targetCut=nonnegative(a.cost)&&Number.isFinite(v.targetMaxPurchase)?Math.max(0,a.cost-v.targetMaxPurchase):null;
   const cutPercent=targetCut!==null&&positive(a.cost)?targetCut/a.cost*100:null;
   const minOrder=Number.isSafeInteger(p.minimum_order)&&p.minimum_order>0?p.minimum_order:null;
   const moqCost=minOrder!==null&&positive(a.cost)&&Number.isSafeInteger(a.cost*minOrder)?a.cost*minOrder:null;
   return {freshSources:v.freshSourceCount??0,marketRange:range||null,priceBasis:v.marketKind,sourceTime:v.reference?.price_checked_at||v.reference?.checked_at||null,
    supplierTime:p.supplier_cost_observed_at||p.observed_at||null,stockTime:p.stock_observed_at||p.observed_at||null,minimumOrder:minOrder,minimumOrderPurchaseOnly:moqCost,
    purchaseReduction:targetCut,purchaseReductionPercent:cutPercent,fees:c.fee_tax_estimate??null,other:c.other??null,priceSpread:range&&positive(range.min)?(range.max-range.min)/range.min*100:null,
    needsSupplier:!v.supplierFresh||!v.stockFresh||!positive(a.cost)||!nonnegative(a.shipping)||minOrder===null||!nonnegative(p.stock),
    needsMarket:v.marketKind!=='checkout_quote'&&(v.reusableSourceCount??v.freshSourceCount??0)<2,
    aiEligible:v.rank!=='hold'&&v.rank!=='exclude'&&(v.competitiveProfit===null||v.competitiveProfit>0)&&!p.identity_review&&!p.identity_conflict&&positive(a.cost)&&nonnegative(a.shipping)&&minOrder===1&&p.stock>0&&!p.options?.length&&!p.options_truncated&&v.marketKind!=='checkout_quote'&&(v.freshSourceCount??0)<2};
 }
 const api={compare,sort,query,report,marketBreakdown,supplyCost,mergeObservation,mergeWeb,turnover885,investigation807};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterMarket633=api;
})(typeof window==='undefined'?globalThis:window);
