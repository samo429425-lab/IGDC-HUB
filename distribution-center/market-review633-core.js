'use strict';
(function(root){
 const positive=x=>Number.isFinite(x)&&x>0;
 const nonnegative=x=>Number.isFinite(x)&&x>=0;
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
 function query(p){return [p.brand,p.model||p.title].filter(Boolean).join(' ').replace(/[,<>]/g,' ').trim().slice(0,80);}
 const api={compare,sort,query};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterMarket633=api;
})(typeof window==='undefined'?globalThis:window);
