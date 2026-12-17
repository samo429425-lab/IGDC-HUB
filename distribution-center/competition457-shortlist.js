'use strict';
// Selective daily review. Operator-recorded evidence, not sales forecasts or publication approval.
(function(root){
 const C=typeof module==='object'&&module.exports?require('./competition451-core'):root.DCenterCompetition451;
 const X=typeof module==='object'&&module.exports?require('./competition455-core'):root.DCenterCompetition455;
 const norm=v=>typeof v==='string'?v.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '):'';
 const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
 const G=typeof module==='object'&&module.exports?require('./management-group103'):root.DCenter103Group;
 const channels=['daangn','coupang','gmarket','igdc'];
 const limits=[20,30,40,50];
 const references=[{channel:'gmarket',url:'https://item.esmplus.com/gmarket-service-fee.html',note:'카테고리별 판매서비스 이용료 및 실제 계정 조건 확인'},{channel:'daangn',url:'https://business.daangn.com/store-request-landing',note:'실제 판매채널 승인·수수료·정산 확인 필요'},{channel:'coupang',url:'https://marketplace.coupang.com/guide-blog/guide-news6',note:'카테고리 수수료·월 서비스 이용료 포함 실제 계정 조건 확인'}];
 const demandReference={url:'https://developers.naver.com/products/service-api/datalab/datalab.md',note:'데이터랩 검색·클릭 트렌드는 상대값이며 절대 검색 횟수나 구매자 수가 아님. 절대 수치는 별도 근거 필요.'};
 function demand(input,now){
  if(!input||!['demand_at','listing_at','period_start','period_end'].every(k=>typeof input[k]==='string'&&input[k].length<=40))return null;
  const ds=C.source(input.demand_source),ls=C.source(input.listing_source),d=Date.parse(input.demand_at),l=Date.parse(input.listing_at),start=Date.parse(input.period_start),end=Date.parse(input.period_end);
  if(input.demand_metric!=='search_events'||input.listing_metric!=='active_listing_count'||input.demand_scope_confirmed!==true||!norm(input.keyword)||input.keyword.length>100||!int(input.demand_count,1,1e8)||!int(input.listing_count,0,1e8)||!int(input.minimum_demand,1,1e8)||!int(input.minimum_ratio_bps,1,10000000)||!ds||!ls||![d,l,start,end].every(Number.isFinite)||d>now||l>now||now-d>86400000||now-l>86400000||Math.abs(d-l)>86400000||end>d||end>l||d-end>2*86400000||l-end>2*86400000||end-start!==30*86400000)return null;
  // Zero results require confirmation and are not proof of zero supply; no infinite ratio.
  if(!input.listing_count)return null;
  const ratio=input.demand_count/input.listing_count;
  if(input.demand_count<input.minimum_demand||ratio*10000<input.minimum_ratio_bps)return null;
  return {keyword:input.keyword.trim(),demand_count:input.demand_count,listing_count:input.listing_count,demand_per_listing:Math.round(ratio*100)/100,demand_source:ds,listing_source:ls,demand_at:new Date(d).toISOString(),listing_at:new Date(l).toISOString(),period_start:new Date(start).toISOString(),period_end:new Date(end).toISOString(),cohort:JSON.stringify([new URL(ds).hostname,new URL(ls).hostname,new Date(start).toISOString(),new Date(end).toISOString(),'KR','search_events','active_listing_count']),expiry:Math.min(d,l)+86400000};
 }
 // Same scope and independence rules as daily evaluation. Do not infer transaction conditions.
 function suggestPrice(row,input,now=Date.now()){
  const hold=state=>({state,scenario_only:true,price_write_allowed:false,publish_allowed:false});
  if(!C.scope(row)||!input||!['postpay','split','supplier_direct','prepay'].includes(input.payment))return hold('scope_or_channel');
  const r=C.review(row,{option:input.option,quotes:input.quotes},now);
  if(r.conflicts||r.rejected)return hold('conflicting_or_invalid_quotes');
  const lane=r.supply.find(x=>x.payment===input.payment),market=r.retail?.market_min;
  if(!lane?.igdc||!market||C.sourceIdentity(lane.igdc.source)===C.sourceIdentity(market.source)||norm(lane.igdc.seller)===norm(market.seller))return hold('missing_independent_market_or_supply');
  if(!lane.igdc.supply_type)return hold('supply_type_unconfirmed');
  return X.recommendSale(lane.igdc,market,input.costs,input.minimum_contribution??1);
 }
 function evaluate(row,input,now=Date.now()){
  const hold=reason=>({state:'hold',reason,eligible:false});
  if(!C.scope(row)||!input||!channels.includes(input.channel))return hold('scope_or_channel');
  const category=G?.of(row);if(!G?.valid(category))return hold('category_unconfirmed');
  if(!['postpay','split','supplier_direct','prepay'].includes(input.payment)||!['zero','prepay'].includes(input.funding_mode)||(input.funding_mode==='zero')===(input.payment==='prepay'))return hold('funding_mode');
  if(input.channel_rules_confirmed!==true||input.content_rights_confirmed!==true||input.returns_confirmed!==true||input.payout_funding_confirmed!==true)return hold('channel_conditions');
  const d=demand(input,now);if(!d)return hold('demand_evidence');
  const r=C.review(row,{option:input.option,quotes:input.quotes},now);if(r.conflicts||r.rejected)return hold('conflicting_or_invalid_quotes');
  const lane=r.supply.find(x=>x.payment===input.payment),market=r.retail?.market_min;
  if(!lane?.igdc||!market||C.sourceIdentity(lane.igdc.source)===C.sourceIdentity(market.source)||norm(lane.igdc.seller)===norm(market.seller))return hold('missing_independent_market_or_supply');
  if(!lane.igdc.supply_type)return hold('supply_type_unconfirmed');
  const e=X.economics(lane.igdc,input.costs);if(e.state!=='scenario_meets_target'||e.contribution<=0||!int(input.minimum_contribution,1,1e9)||e.contribution<input.minimum_contribution)return hold('profit_or_price_policy');
  if(input.costs.sale_total>=market.total)return hold('not_below_recorded_market');
  const key=JSON.stringify(C.identity(row.record));
  const best=type=>r.quotes.filter(q=>q.kind==='supply'&&q.channel==='igdc'&&q.payment===input.payment&&q.supply_type===type).sort((a,b)=>a.total-b.total)[0]||null;
  const factory=best('factory'),wholesale=best('wholesale');
  const summarize=q=>q?{price:q.price,shipping:q.shipping,extra:q.extra,total:q.total,source:q.source,at:q.at}:null;
  const {expiry,...demandFields}=d;
  return {state:'candidate_review_only',eligible:true,key,category,id:row.id,revision:row.revision,title:row.record.title,brand:row.record.brand||'',model:row.record.model||'',option:input.option,channel:input.channel,payment:input.payment,funding_mode:input.funding_mode,supply_type:lane.igdc.supply_type,selected_supply:summarize(lane.igdc),factory:summarize(factory),wholesale:summarize(wholesale),sale_total:input.costs.sale_total,supply_total:lane.igdc.total,market_total:market.total,market_saving:market.total-input.costs.sale_total,contribution:e.contribution,contribution_margin_pct:e.contribution_margin_pct,total_cash_cost:e.total_cash_cost,cost_breakdown:{transaction_cost:input.costs.transaction_cost+e.variable_fee,transaction_fee_bps:e.transaction_fee_bps,other_cost:input.costs.other_cost,tax_reserve:input.costs.tax_reserve,allocated_per_order:e.allocated_per_order},market_channel:market.channel,market_source:market.source,market_at:market.at,supplier:lane.igdc.seller,...demandFields,expires_at:new Date(Math.min(...r.quotes.map(q=>Date.parse(q.expires_at)),expiry)).toISOString(),operator_recorded:true,independently_verified:false,publish_allowed:false};
 }
 function select(entries,{limit=30,mode='zero',category='',cohort='',now=Date.now()}={}){
  if(!limits.includes(limit)||!['zero','prepay','all'].includes(mode)||category&&!G.valid(category)||!Array.isArray(entries)||entries.length>2000)return {state:'invalid_input',candidates:[],groups:[],read_only:true};
  const accepted=[],holds={};const hold=k=>{holds[k]=(holds[k]||0)+1;};for(const entry of entries){const v=evaluate(entry?.row,entry?.input,now);if(!v.eligible){hold(v.reason);continue;}accepted.push(v);}
  // Same product with inconsistent category, model variant, revision or demand evidence is withheld, not counted twice.
  const facts=new Map(),lanes=new Map(),bad=new Set();for(const v of accepted){const fact=JSON.stringify([v.category,v.id,v.revision,norm(v.option),norm(v.keyword),v.cohort,v.demand_count,v.listing_count]);if(facts.has(v.key)&&facts.get(v.key)!==fact)bad.add(v.key);else facts.set(v.key,fact);const lane=JSON.stringify([v.key,v.channel,v.payment]),price=JSON.stringify([v.selected_supply,v.market_total,v.market_source,v.sale_total,v.total_cash_cost,v.contribution]);if(lanes.has(lane)&&lanes.get(lane)!==price)bad.add(v.key);else lanes.set(lane,price);}for(const k of bad)hold('duplicate_evidence_conflict');
  const rank=(a,b)=>(mode==='all'?Number(a.funding_mode==='prepay')-Number(b.funding_mode==='prepay'):0)||b.demand_count/b.listing_count-a.demand_count/a.listing_count||b.contribution_margin_pct-a.contribution_margin_pct||b.contribution-a.contribution||b.market_saving-a.market_saving||a.key.localeCompare(b.key)||a.channel.localeCompare(b.channel);
  const groups=[];for(const g of G.groups){if(category&&category!==g.id)continue;const eligible=accepted.filter(v=>v.category===g.id&&!bad.has(v.key)&&(mode==='all'||v.funding_mode===mode));const cohorts=[...new Set(eligible.map(v=>v.cohort))].sort();const selectedCohort=cohort&&cohorts.includes(cohort)?cohort:cohorts.length===1?cohorts[0]:'';const comparable=eligible.filter(v=>v.cohort===selectedCohort).sort(rank);const grouped=new Map();for(const v of comparable){if(!grouped.has(v.key))grouped.set(v.key,{...v,alternatives:[]});else {const first=grouped.get(v.key);if((v.channel!==first.channel||v.payment!==first.payment)&&!first.alternatives.some(x=>x.channel===v.channel&&x.payment===v.payment))first.alternatives.push(v);}}
   const candidates=[...grouped.values()].slice(0,limit);groups.push({id:g.id,label:g.label,cohorts,cohort:selectedCohort,state:cohorts.length>1&&!selectedCohort?'choose_comparable_cohort':'review_only',eligible_unique:grouped.size,selected:candidates.length,candidates});}
  const candidates=groups.flatMap(g=>g.candidates);return {schema:'igdc.daily-selective-sales-review/3',state:groups.some(g=>g.state==='choose_comparable_cohort')?'choose_comparable_cohort':'review_only',generated_at:new Date(now).toISOString(),country:'KR',limit,limit_per_category:limit,category:category||'all',funding_mode:mode,reviewed:entries.length,eligible_unique:groups.reduce((n,g)=>n+g.eligible_unique,0),selected:candidates.length,holds,groups,candidates,read_only:true,publish_allowed:false,order_allowed:false,price_write_allowed:false,independently_verified:false,profit_guaranteed:false,rank_basis:mode==='all'?'zero_funding_first_then_same_category_same_cohort_search_events_per_active_listing_then_margin':'same_category_same_cohort_search_events_per_active_listing_then_margin',demand_is_not_sales_forecast:true,channel_references:references.map(x=>({...x})),demand_reference:{...demandReference}};
 }
 const inputKeys=['channel','payment','funding_mode','keyword','demand_metric','listing_metric','demand_count','listing_count','demand_source','listing_source','demand_at','listing_at','period_start','period_end','minimum_demand','minimum_ratio_bps','minimum_contribution','demand_scope_confirmed','channel_rules_confirmed','content_rights_confirmed','returns_confirmed','payout_funding_confirmed'];
 const costKeys=['sale_total','monthly','setup','months','units_per_month','transaction_cost','transaction_fee_bps','other_cost','tax_reserve','minimum_allowed_sale','target_margin_bps','floor_checked'];
 function packBatch(entries,now=Date.now()){if(!Array.isArray(entries)||entries.length>2000)return null;const items=[];for(const e of entries){if(!evaluate(e?.row,e?.input,now).eligible)continue;const q=X.pack(e.row,e.input.option,e.input.quotes,now);if(!q)continue;const input=Object.fromEntries(inputKeys.map(k=>[k,e.input[k]]));input.demand_source=C.source(input.demand_source);input.listing_source=C.source(input.listing_source);input.costs=Object.fromEntries(costKeys.map(k=>[k,e.input.costs[k]]));items.push({quote_input:q,input});}return {schema:'igdc.daily-review-input/1',country:'KR',operator_recorded:true,independently_verified:false,items};}
 function batchIds(packet){if(packet?.schema!=='igdc.daily-review-input/1'||packet.country!=='KR'||packet.operator_recorded!==true||packet.independently_verified!==false||!Array.isArray(packet.items)||!packet.items.length||packet.items.length>2000)return null;const ids=[];for(const item of packet.items){const id=item?.quote_input?.product?.id;if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)||!item.input||typeof item.input!=='object'||!item.input.costs||typeof item.input.costs!=='object')return null;ids.push(id);}return [...new Set(ids)];}
 function unpackBatch(packet,rows,now=Date.now()){const ids=batchIds(packet);if(!ids||!Array.isArray(rows)||rows.some(r=>!ids.includes(r.id)))return {state:'invalid_input',entries:[],rejected:0};const map=new Map(rows.map(r=>[r.id,r])),entries=[],seen=new Map(),bad=new Set();let rejected=0;for(const item of packet.items){const row=map.get(item.quote_input.product.id),q=X.unpack(row,item.quote_input,now);if(!q.ok){rejected++;continue;}const input={...Object.fromEntries(inputKeys.map(k=>[k,item.input[k]])),costs:Object.fromEntries(costKeys.map(k=>[k,item.input.costs[k]])),option:q.option,quotes:q.quotes};if(!evaluate(row,input,now).eligible){rejected++;continue;}const key=JSON.stringify([row.id,input.channel,input.payment]),fact=JSON.stringify(input);if(seen.has(key)){if(seen.get(key)!==fact)bad.add(key);continue;}seen.set(key,fact);entries.push({row,input,key});}return {state:'review_only',entries:entries.filter(e=>!bad.has(e.key)).map(({row,input})=>({row,input})),rejected:rejected+bad.size,conflicting:bad.size};}
 const api={evaluate,suggestPrice,select,demand,references,limits,packBatch,batchIds,unpackBatch};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterCompetition457=api;
})(typeof window==='undefined'?globalThis:window);
