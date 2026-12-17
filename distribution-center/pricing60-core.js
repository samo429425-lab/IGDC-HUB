'use strict';
// Private price-planning worksheet. No public price writes. KR tax rules only.
(function(root){
 const watch=typeof module!=='undefined'&&module.exports?require('./price253-core'):root.DCenterPrice253;
 const policy=typeof module!=='undefined'&&module.exports?require('./product-policy-core'):root.DCenterProductPolicy;
 const text=(v,max)=>{if(v==null)return '';if(typeof v!=='string'||v.length>max)throw Error('증빙 또는 입력 길이 확인');return v.trim();};
 function number(v,max=1e9,decimal=false){if(v==null||v==='')return null;if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>max||(!decimal&&!Number.isSafeInteger(v))||(decimal&&Math.abs(v*100-Math.round(v*100))>1e-7))throw Error('금액 또는 비율 입력 확인');return v;}
 function normalize(p={}){if(!p||typeof p!=='object'||Array.isArray(p))throw Error('가격 자료 확인');const o={};for(const k of ['cost','fulfillment','other','shipping','market','base'])o[k]=number(p[k]);// Independent supplier price references, never summed or substituted into actual purchase cost.
  for(const k of ['factory_cost','wholesale_cost'])if(Object.hasOwn(p,k))o[k]=number(p[k]);o.fee=number(p.fee,100,true);o.margin=number(p.margin,99,true);o.discount=number(p.discount,99,true);o.tax=text(p.tax,10);if(o.tax&&!['standard','exempt','zero'].includes(o.tax))throw Error('세금 구분 확인');for(const k of ['cost_evidence','market_evidence','tax_evidence'])o[k]=text(p[k],500);o.market_date=text(p.market_date,10);if(o.market_date&&(!/^\d{4}-\d\d-\d\d$/.test(o.market_date)||!Number.isFinite(Date.parse(o.market_date))||new Date(o.market_date).toISOString().slice(0,10)!==o.market_date))throw Error('시장가 확인 날짜 오류');if(p.cost_review_suppressed===true)o.cost_review_suppressed=true;else if(p.cost_review_suppressed!=null&&p.cost_review_suppressed!==false)throw Error('원가 자동입력 설정 확인');o.channel_fees={};if(p.channel_fees!=null){if(typeof p.channel_fees!=='object'||Array.isArray(p.channel_fees))throw Error('채널별 수수료 확인');for(const [k,v] of Object.entries(p.channel_fees)){if(!channels.includes(k))throw Error('판매 채널 확인');const fee=number(v,100,true);if(fee!==null)o.channel_fees[k]=fee;}}if(p.watch253!=null){if(!watch)throw Error('감시 정책 모듈 확인');o.watch253=watch.settings(p.watch253);}return o;}
 // Explicit, per-unit tax-cost review. Do not infer tax exemptions or credits from search data.
 // Amounts are KRW: purchase amount includes VAT only if the operator says so; duty is separate.
 function taxCostReview(raw,country){
  if(country!=='KR'||!raw||!['standard','exempt','zero'].includes(raw.tax))throw Error('한국 거래 및 판매 과세 유형 확인 필요');
  if(!['included','excluded'].includes(raw.purchase_basis)||!text(raw.evidence,500))throw Error('매입 부가세 포함 여부 및 세금 증빙 필요');
  const v={};for(const k of ['purchase','purchase_vat','recoverable_vat','duty','shipping_pack']){v[k]=number(raw[k]);if(v[k]===null)throw Error('세금·배송 비용 확인 필요 (없으면 0)');}
  if(v.recoverable_vat>v.purchase_vat||raw.tax==='exempt'&&v.recoverable_vat!==0)throw Error('공제 가능 매입세액 확인 필요');
  if(v.recoverable_vat>0&&raw.credit_confirmed!==true)throw Error('매입세액 공제 가능 여부 확인 필요');
  if(raw.purchase_basis==='included'&&v.purchase_vat>v.purchase)throw Error('매입가 포함 세액 확인 필요');
  const gross=v.purchase+(raw.purchase_basis==='excluded'?v.purchase_vat:0),cost=gross-v.recoverable_vat,fulfillment=v.shipping_pack+v.duty;
  number(cost);number(fulfillment);if(gross>1e9)throw Error('총 매입 지출 범위 초과');
  return {cost,fulfillment,gross_purchase:gross,unrecoverable_vat:v.purchase_vat-v.recoverable_vat,duty:v.duty,output_tax_zero:raw.tax!=='standard',review_only:true,price_write_allowed:false};
 }
 const channels=['쿠팡','G마켓','옥션','당근','기타'];
 const today=(now)=>new Date(now.getTime()+9*3600000).toISOString().slice(0,10);
 function quote(raw,country,now=new Date()){
  const p=normalize(raw),reasons=[];if(country!=='KR')return {ready:false,reasons:['현재 한국 가격·세금 정책만 지원'],p};
  if(['cost','fulfillment','other','shipping','fee','margin','discount','market'].some(k=>p[k]===null)||!p.tax)reasons.push('매입가·비용·수수료·시장가·목표 마진 입력 필요');
  if(!p.cost_evidence||p.cost===0&&p.cost_evidence.length<10)reasons.push('실제 매입가 증빙 필요');if(!p.market_evidence||!p.market_date||p.market<=0)reasons.push('동일 상품 시장가 출처·확인일 필요');
  if(p.market_date){const d=(Date.parse(today(now))-Date.parse(p.market_date))/86400000;if(d<0||d>7)reasons.push('시장가격 7일 이내 재확인 필요');}
  if(p.tax&&p.tax!=='standard'&&!p.tax_evidence)reasons.push('면세·영세율 근거 필요');if(reasons.length)return {ready:false,reasons,p};
  let min;try{min=policy.targetPrice({cost:p.cost,fulfillment:p.fulfillment,other:p.other,shipping:p.shipping,fee:p.fee,margin:p.margin,tax:p.tax});}catch(e){return {ready:false,reasons:[e.message],p};}
  const ceiling=Math.floor(p.market*(1-p.discount/100)),minTotal=min.price+p.shipping;
  const calc=base=>{const tax=p.tax==='standard'?Math.round(base/10):0,total=base+tax+p.shipping,fee=Math.ceil(total*p.fee/100),expenses=p.cost+p.fulfillment+p.other+fee,profit=base-expenses;return {base,tax,total,fee,expenses,profit,margin:base>0?profit/base*100:null,markup:expenses>0?profit/expenses*100:null,discount:(p.market-total)/p.market*100};};
  // Choose near the requested discount, not an unnecessary price race to the bottom.
  let lo=0,hi=Math.min(1e9,Math.max(0,ceiling-p.shipping));while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(calc(mid).total<=ceiling)lo=mid;else hi=mid-1;}
  const recommendation=minTotal<=ceiling?Math.max(min.base,lo):min.base;
  const q=calc(p.base??recommendation);if(minTotal>ceiling)reasons.push('현재 공급가로 목표 마진과 시장가 경쟁력 동시 달성 불가');if(q.profit<=0||q.margin<p.margin-1e-8)reasons.push('역마진 또는 목표 순마진 미달');if(q.total>ceiling)reasons.push('목표 시장 할인율 미달');if(q.base>1e9)reasons.push('가격 범위 초과');return {...q,p,ready:!reasons.length,reasons,recommended:recommendation,minimum_total:minTotal,ceiling};
 }
 function estimate(raw,country,now=new Date(),{reviewCost=false}={}){
  const p=normalize(raw),q=quote(p,country,now);if(q.base!=null||country!=='KR')return q;
  if(['cost','fulfillment','other','shipping','fee'].some(k=>p[k]===null)||!p.tax||(!p.cost_evidence&&(!reviewCost||p.cost<=0))||p.cost===0&&p.cost_evidence.length<10||p.tax!=='standard'&&!p.tax_evidence)return q;
  // Unset margin: show a cost-based minimum for review using the existing price engine.
  // Never mark the quote ready, save a margin, or waive positive-profit / market gates.
  if(p.margin===null&&p.base===null){try{const x=policy.targetPrice({...p,margin:0}),total=x.price+p.shipping,expenses=p.cost+p.fulfillment+p.other+x.fee;return {...q,base:x.base,tax:x.tax,total,fee:x.fee,expenses,profit:x.profit,margin:x.margin,markup:expenses>0?x.profit/expenses*100:null,discount:null,ready:false,provisional:true,marginUnspecified:true,reasons:[...q.reasons,'마진율 미설정 · 실제 비용과 세금·수수료 기준 최소 검토가 (반올림 포함), 판매 승인 아님']};}catch(e){return {...q,reasons:[...q.reasons,e.message]};}}

  if(p.margin===null&&p.base!==null){try{const tax=p.tax==='standard'?Math.round(p.base/10):0,total=p.base+tax+p.shipping,fee=Math.ceil(total*p.fee/100),expenses=p.cost+p.fulfillment+p.other+fee,profit=p.base-expenses;return {...q,base:p.base,tax,total,fee,expenses,profit,margin:p.base>0?profit/p.base*100:null,markup:expenses>0?profit/expenses*100:null,discount:null,ready:false,provisional:true,marginUnspecified:true,reasons:[...q.reasons,'마진율 미설정 · 기존 입력 가격 유지, 판매 승인 아님']};}catch(e){return {...q,reasons:[...q.reasons,e.message]};}}
  try{const target=policy.targetPrice(p);const x=p.base==null?target:(()=>{const base=p.base,tax=p.tax==='standard'?Math.round(base/10):0,price=base+tax,fee=Math.ceil((price+p.shipping)*p.fee/100),profit=base-p.cost-p.fulfillment-p.other-fee;return {base,tax,price,fee,profit,margin:base>0?profit/base*100:null};})();const total=x.price+p.shipping,expenses=p.cost+p.fulfillment+p.other+x.fee;return {...q,base:x.base,tax:x.tax,total,fee:x.fee,expenses,profit:x.profit,margin:x.margin,markup:expenses>0?x.profit/expenses*100:null,discount:null,provisional:true};}catch(e){return {...q,reasons:[...q.reasons,e.message]};}
 }
 // Read-only resale assessment. Same fee/tax/revenue basis as existing quote; no automatic sale approval.
 function resaleReview(raw,country,typical={},now=new Date()){
  const p=normalize(raw),out={status:'missing_cost_conditions',basis:null,market_total:null,market_profit:null,market_margin:null,break_even_total:null,target_total:null,maximum_cost:null,channels:null,verified:false,shipping_revenue_included:false};
  if(country!=='KR'||['cost','fulfillment','other','shipping','fee'].some(k=>p[k]===null)||!p.tax||p.tax!=='standard'&&!p.tax_evidence)return out;
  if(p.fee>=100/(p.tax==='standard'?1.1:1)){out.status='fee_infeasible';return out;}
  const calc=base=>{const tax=p.tax==='standard'?Math.round(base/10):0,total=base+tax+p.shipping,fee=Math.ceil(total*p.fee/100),profit=base-p.cost-p.fulfillment-p.other-fee;return {base,total,fee,profit,margin:base>0?profit/base*100:null};};
  // Positive-profit floor (conservative rounding); targetPrice uses the same published calculation basis.
  try{const floor=policy.targetPrice({...p,margin:0});out.break_even_total=floor.price+p.shipping;}catch{out.status='price_range_or_fee_infeasible';return out;}
  if(p.margin!==null)try{const target=policy.targetPrice(p);out.target_total=target.price+p.shipping;}catch{}
  const age=p.market_date?(Date.parse(today(now))-Date.parse(p.market_date))/86400000:Infinity;
  if(p.market>0&&p.market_evidence&&age>=0&&age<=7){out.basis='confirmed_checkout';out.market_total=p.market;out.verified=true;}
  else if(typical.quote?.state==='review_ready'&&Number.isSafeInteger(typical.quote.market)&&typical.quote.market>0&&typical.quote.market<=1e9&&Number.isSafeInteger(typical.quote.count)&&typical.quote.count>=2){out.basis='approved_quote_comparison';out.market_total=typical.quote.market;out.channels=typical.quote.count;out.verified=true;}
  else if(Number.isSafeInteger(typical.display)&&typical.display>0&&typical.display<=1e9&&Number.isSafeInteger(typical.display_markets)&&typical.display_markets>0){out.basis='indexed_display_same_candidate';out.market_total=typical.display;out.channels=typical.display_markets;}
  else if(Number.isSafeInteger(typical.similar)&&typical.similar>0&&typical.similar<=1e9&&Number.isSafeInteger(typical.similar_markets)&&typical.similar_markets>0){out.basis='similar_only';out.market_total=typical.similar;out.channels=typical.similar_markets;}
  else {out.status='missing_market';return out;}
  // Match the market ceiling (including selected customer shipping) without exceeding it.
  const ceiling=Math.floor(out.market_total*(1-(p.discount??0)/100));out.market_ceiling=ceiling;
  if(ceiling<p.shipping){out.status='below_shipping';return out;}
  let lo=0,hi=Math.min(1e9,ceiling-p.shipping);while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(calc(mid).total<=ceiling)lo=mid;else hi=mid-1;}
  const q=calc(lo);out.market_profit=q.profit;out.market_margin=q.margin;out.maximum_cost=Math.floor(q.base-p.fulfillment-p.other-q.fee-Math.max(1,Math.ceil(q.base*(p.margin??0)/100)));out.status=q.profit<=0?'no_positive_profit':p.margin!==null&&(q.margin===null||q.margin+1e-8<p.margin)?'below_target':p.margin===null?'margin_unspecified':'target_possible';
  return out;
 }
 function channelQuotes(raw,country,now=new Date()){const p=normalize(raw),out={};for(const [channel,fee] of Object.entries(p.channel_fees)){let base=null;try{if(country==='KR'&&p.cost_evidence)base=policy.targetPrice({...p,fee}).base;}catch{}out[channel]=estimate({...p,fee,base},country,now);}return out;}
 function applyPolicy(raw,row,settings){const p=normalize(raw);if(!settings||row?.pinned||row?.sourcing?.mode!==settings.mode)throw Error('판매 방식 불일치 또는 고정 상품');if(settings.tax_evidence!==undefined||settings.tax!==undefined&&settings.tax!==p.tax)throw Error('과세 유형 및 증빙은 상품별로 확인하세요');for(const k of ['fulfillment','other','shipping','fee','margin','discount'])if(settings[k]!==undefined)p[k]=settings[k];if(settings.channel_fees!==undefined)p.channel_fees={...p.channel_fees,...settings.channel_fees};for(const [k,r] of [['fulfillment','fulfillment_rate'],['other','other_rate']])if(settings[r]!==undefined){if(p.cost===null||!p.cost_evidence)throw Error('공급가 확인 후 비율 비용 적용');const rate=number(settings[r],100,true);p[k]=Math.ceil(p.cost*rate/100);}if(row.sourcing?.fee_bps!=null&&p.fee!=null&&row.sourcing.fee_bps!==Math.round(p.fee*100))throw Error('저장된 판매 방식 수수료와 불일치 · 조달 조건 먼저 수정');if(settings.useReferenceMarket===true&&!p.market){const r=row.record?.retail;if(watch.reference(row.record).role!=='wholesale_reference'&&!row.record?.identity_review&&!row.record?.variant_conflict&&r?.currency==='KRW'&&Number.isSafeInteger(r.value)&&r.value>0){p.market=r.value;p.market_evidence='관리자 동일규격·배송 포함 가격 확인: '+String(row.record.source_url||'').slice(0,420);p.market_date=settings.market_date;}}
  return normalize(p);
 }
 // Explicitly confirmed supplier quote file, exact saved ID or exact source + model; never infer cost from retail.
 function importSupplier(raw,rows){if(!Array.isArray(raw)||raw.length>500)throw Error('공급 자료는 1~500행 JSON 배열');const out=new Map();for(const v of raw){if(!v||typeof v!=='object'||typeof v.id!=='string'||!v.id||out.has(v.id)||!rows.some(r=>r.id===v.id))throw Error('저장 상품 ID 불일치 또는 중복');if(v.currency!=='KRW'||v.confirmed!==true)throw Error('KRW 및 실제 공급가 확인 표시 필요');const cost=number(v.cost),evidence=text(v.evidence,500);if(cost===null||!evidence||cost===0&&evidence.length<10)throw Error('실제 공급가와 증빙 필요');out.set(v.id,{cost,cost_evidence:evidence});}return out;}
 const api={normalize,quote,estimate,resaleReview,channelQuotes,applyPolicy,importSupplier,channels,taxCostReview};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.DCenterPricing60=api;
})(typeof window==='undefined'?globalThis:window);
