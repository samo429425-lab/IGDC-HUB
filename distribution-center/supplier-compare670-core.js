'use strict';
(function(root){
 const methods=['official_api','browser','direct','unknown'];
 const method=v=>methods.includes(v)?v:'unknown';
 const text=v=>typeof v==='string'?v.trim():'';
 const norm=v=>text(v).normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
 const money=v=>Number.isSafeInteger(v)&&v>=0&&v<=1e9?v:null;
 const qty=v=>Number.isSafeInteger(v)&&v>0&&v<=1000000?v:null;
 const source=(r)=>{try{const u=new URL(r);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port?u.href:'';}catch{return '';}};
 const observedMethod=r=>method(r?.research_method670||r?.record?.research_method670||(r?.officialObservation?'official_api':'unknown'));
 function convert(p,record={},country='KR'){
  const prices=p.prices||{},c=p.observed_supplier_cost||{},retail=p.observed_retail||{};
  const actual=prices.currency==='KRW'&&prices.purchase_cost_evidence_present===true?money(prices.purchase_cost):null;
  const observed=c.currency==='KRW'?money(c.amount):null;
  const retailCost=retail.currency==='KRW'?money(retail.amount):null;
  const amount=country==='KR'?(actual??observed??retailCost):null;
  return {id:p.ledger_id||null,country,source:source(record.source_url||p.source_url),title:text(record.title||p.title),brand:text(p.brand),model:text(p.model),manufacturer:text(p.manufacturer),lane:p.research_lane,method:observedMethod(record),supplier:p.supplier||p.source_label||'',sku:p.supplier_sku||'',amount,basis:actual!==null?'원장 매입 검토값':observed!==null?'공급처 관측가':retailCost!==null?'브라우저 판매 표시가':'미확인',stock:money(p.stock),moq:qty(p.minimum_order),shipping:money(p.shipping_observed),minimumResale:money(p.minimum_resale),at:p.observed_at||null,options:p.options||[],blocked:!!(p.identity_conflict||record.variant_conflict||p.options_truncated||p.image_rights==='denied'||p.detail_state==='unavailable'||/outofstock|soldout|품절|단종/i.test(p.availability||'')),prices,image:source(p.image_url),registration:p.registration_state||'',saved:!!p.ledger_id};
 }
 // Exact full title (not token similarity); disallow option-level comparisons without resolved variants.
 function specKey(title){return (norm(title).match(/\d+(?:\.\d+)?\s*(?:ml|kg|mm|cm|pc|g|l|매|개|종|입|팩|병|세트)/gi)||[]).map(s=>s.replace(/\s/g,'')).sort().join('|');}
 function modelKey(r){const m=norm(r.model),b=norm(r.brand);return b&&m.length>=4&&/[a-z]/i.test(m)&&/\d/.test(m)&&m!==norm(r.sku)?b+'|'+m:'';}
 function identity(a,b){
  if(!a.source||!b.source||!a.title||!b.title||a.country!==b.country||a.blocked||b.blocked)return 'none';
  if(norm(a.title)!==norm(b.title))return modelKey(a)&&modelKey(a)===modelKey(b)&&specKey(a.title)===specKey(b.title)?'review':'none';
  if(a.options.length||b.options.length)return 'review';
  for(const k of ['brand','model','manufacturer'])if(a[k]&&b[k]&&norm(a[k])!==norm(b[k]))return 'review';
  const brand=norm(a.brand)&&norm(a.brand)===norm(b.brand),maker=norm(a.manufacturer)&&norm(a.manufacturer)===norm(b.manufacturer);
  const model=norm(a.model)&&norm(a.model)===norm(b.model)&&norm(a.model)!==norm(a.sku)&&norm(b.model)!==norm(b.sku);
  const spec=/\d\s*(?:ml|g|kg|l|mm|cm|매|개|종|입|팩|병|세트|pc)\b|\d\s*(?:매|개|종|입|팩|병|세트)/i.test(a.title);
  return (brand||maker)&&(model||spec)?'matched_candidate':'review';
 }
 function delivery(policy,n,subtotal){
  if(!qty(n)||money(subtotal)===null||!policy)return null;
  const a=money(policy.amount);if(a===null)return null;
  switch(policy.type){case 'fixed':return a;case 'per_unit':return money(a*n);case 'free_threshold':return money(policy.threshold)===null?null:subtotal>=policy.threshold?0:a;case 'tier':return qty(policy.units)?money(Math.ceil(n/policy.units)*a):null;default:return null;}
 }
 function cost(r,n,policy){
  if(!qty(n)||money(r.amount)===null)return null;
  const merchandise=money(r.amount*n);if(merchandise===null)return null;
  const shipping=delivery(policy,n,merchandise);
  const total=shipping===null?null:money(merchandise+shipping);
  return {merchandise,shipping,total,stockOK:r.stock!==null&&r.stock>=n,moqOK:r.moq!==null&&r.moq<=n};
 }
 function compare(a,b,n,now=Date.now()){
  const match=identity(a,b);if(match==='none')return null;
  const pa=cost(a,n,{type:'fixed',amount:a.shipping}),pb=cost(b,n,{type:'fixed',amount:b.shipping});
  const fresh=x=>Number.isFinite(Date.parse(x.at))&&now-Date.parse(x.at)>=0&&now-Date.parse(x.at)<=7*864e5;
  const unitDelta=a.amount!==null&&b.amount!==null?a.amount-b.amount:null;
  const delta=pa?.total!=null&&pb?.total!=null?pa.total-pb.total:null;
  let reason=match!=='matched_candidate'?'동일 규격·옵션 수동 확인':a.source===b.source?'같은 공급처 관측 변경 · 원본 확인':!fresh(a)||!fresh(b)?'관측일 미확인 또는 7일 초과':!pa?.stockOK||!pb?.stockOK||!pa?.moqOK||!pb?.moqOK?'재고·최소주문 조건 확인':delta===null?'배송 조건 미확인':delta===0?'가정 총비용 동일':delta>0?'대안 우선 검토 · 배송 1회 가정':'기존 공급처 우선 검토 · 배송 1회 가정';
  if(reason.startsWith('대안 우선')&&b.minimumResale!==null&&a.prices.market_price!=null&&b.minimumResale>a.prices.market_price)reason='최소 판매가가 기존 시장가보다 높음 · 보류';
  const recommend=reason.startsWith('대안 우선');
  return {match,unitDelta,delta,reason,recommend,pa,pb};
 }
 function groups(saved,session,n,selected=[],now=Date.now()){
  const index=new Map();for(const r of [...saved,...session]){const k=norm(r.title);if(!k||!r.source)continue;for(const key of [k,modelKey(r)&&'#'+modelKey(r)].filter(Boolean)){if(!index.has(key))index.set(key,[]);index.get(key).push(r);}}
  const ids=new Set(selected),out=[];for(const a of saved){if(ids.size&&!ids.has(a.id))continue;const list=[];const seen=new Set();for(const b of [...(index.get(norm(a.title))||[]),...(modelKey(a)?index.get('#'+modelKey(a))||[]:[])]){if(a===b||a.id&&a.id===b.id||a.source===b.source&&a.amount===b.amount&&a.stock===b.stock&&a.shipping===b.shipping&&a.moq===b.moq&&a.method===b.method)continue;const key=JSON.stringify([b.source,b.method,b.amount,b.stock,b.shipping,b.moq,b.at,b.id]);if(seen.has(key))continue;seen.add(key);const r=compare(a,b,n,now);if(r)list.push({offer:b,...r});}if(list.length)out.push({anchor:a,offers:list.sort((x,y)=>Number(y.recommend)-Number(x.recommend)||(y.delta??-Infinity)-(x.delta??-Infinity))});}return out;
 }
 // Same per-unit tax convention as pricing60. Customer shipping is a separate order line.
 function quantityQuote(v){
  const n=qty(v.quantity),base=money(v.base),purchase=money(v.purchase),other=money(v.other),fulfillment=money(v.fulfillment),fee=v.fee;
  if(!n||base===null||purchase===null||other===null||fulfillment===null||typeof fee!=='number'||!Number.isFinite(fee)||fee<0||fee>100||!['standard','zero','exempt'].includes(v.tax)||v.tax!=='standard'&&v.taxConfirmed!==true)return null;
  const subtotal=money(base*n),tax=money((v.tax==='standard'?Math.round(base/10):0)*n),buy=money(purchase*n);if(subtotal===null||tax===null||buy===null)return null;
  const supplierShipping=delivery(v.supplierShipping,n,buy),customerShipping=delivery(v.customerShipping,n,subtotal+tax);
  if(supplierShipping===null||customerShipping===null)return null;
  const customerTotal=money(subtotal+tax+customerShipping),feeTotal=customerTotal===null?null:money(Math.ceil(customerTotal*fee/100));
  const costTotal=money(buy+supplierShipping+fulfillment+other*n+(feeTotal??0));
  if(customerTotal===null||feeTotal===null||costTotal===null)return null;
  return {subtotal,tax,buy,supplierShipping,customerShipping,customerTotal,feeTotal,costTotal,profitBeforeTaxCredit:subtotal+customerShipping-costTotal};
 }
 const api={method,observedMethod,convert,identity,delivery,cost,compare,groups,quantityQuote};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterSupplier670=api;
})(typeof window!=='undefined'?window:globalThis);
