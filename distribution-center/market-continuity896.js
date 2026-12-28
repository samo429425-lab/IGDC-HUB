'use strict';
// Private, review-only handoff. Identity is independent of pool/section/revision.
// Observations never confer confirmed purchase cost, checkout proof or publication rights.
(function(root){
 const E=typeof module==='object'&&module.exports?require('./review632-core'):root.DCenterReview632;
 const TTL=86400000, MAX=1e9;
 const num=v=>Number.isSafeInteger(v)&&v>=0&&v<=MAX?v:null;
 const pos=v=>num(v)>0?v:null;
 const text=(v,n=200)=>typeof v==='string'?v.trim().slice(0,n):'';
 const date=(v,now=Date.now())=>{const t=typeof v==='string'?Date.parse(v):NaN;return Number.isFinite(t)&&t<=now&&now-t<TTL?new Date(t).toISOString():null;};
 const safeUrl=v=>E.url(v);
 function identity(p){
  if(!p||p.identity_conflict||p.identity_review)return null;
  const source=safeUrl(p.source_url),title=text(p.title),brand=text(p.brand,150),model=text(p.model,100),sku=text(p.supplier_sku,80);
  if(!source||!title)return null;
  return {source_url:source,title,brand,model,supplier_sku:sku};
 }
 const key=p=>{const i=identity(p);return i?JSON.stringify(i):null;};
 function observation(o,now){
  if(!o||!['web_exact_candidate_reference','similar_family_reference'].includes(o.identity))return null;
  const url=safeUrl(o.url),checked=date(o.checked_at,now),priceTime=date(o.price_checked_at||o.checked_at,now);
  if(!url||!checked)return null;
  const price=o.currency==='KRW'&&priceTime?pos(o.price):null;
  const metric=['reviews','purchases','sold'].includes(o.metric)&&num(o.count)!==null?o.metric:null;
  if(price===null&&!metric)return null;
  return {url,identity:o.identity,checked_at:checked,price_checked_at:price===null?null:priceTime,price,currency:price!==null?'KRW':null,metric,count:metric?num(o.count):null,period:text(o.period,80),evidence:text(o.evidence,300),price_basis:'saved_review_reference',review_only:true};
 }
 function supply(s,p,now){
  const f=s?.fields,at=date(s?.observed_at,now);
  if(!f||s.state!=='observed'||!at||safeUrl(s.source)!==identity(p)?.source_url)return null;
  const cost=f.observed_supplier_cost?.currency==='KRW'?pos(f.observed_supplier_cost.amount):null;
  if(cost===null)return null;
  return {state:'observed',source:safeUrl(s.source),observed_at:at,at:Date.parse(at),review_only:true,fields:{observed_supplier_cost:{amount:cost,currency:'KRW',verified_purchase_cost:false},supplier_cost_observed_at:at,stock_observed_at:at,shipping_observed:num(f.shipping_observed),stock:num(f.stock),minimum_order:num(f.minimum_order),minimum_resale:num(f.minimum_resale),options:(Array.isArray(f.options)?f.options:[]).slice(0,30).map(o=>({label:text(o.label,200),price:num(o.price),stock:num(o.stock),sold_out:o.sold_out===true})),options_truncated:f.options_truncated===true||(f.options?.length||0)>30,image_rights:f.image_rights==='denied'?'denied':'unknown',identity_review:f.identity_review===true}};
 }
 function sanitize(p,s,now=Date.now()){
  if(!identity(p)||!s)return null;
  const observations=new Map();
  for(const o of (Array.isArray(s.web?.observations)?s.web.observations:[]).slice(0,80)){const v=observation(o,now);if(v){const k=v.url+'|'+(v.metric||''),old=observations.get(k);if(!old||Date.parse(v.price_checked_at||v.checked_at)>=Date.parse(old.price_checked_at||old.checked_at))observations.set(k,v);}}
  // Client-provided checkout quotes, demand scores, ranks and approval flags are deliberately ignored.
  const supplierResult=supply(s.supplierResult,p,now);
  if(!observations.size&&!supplierResult)return null;
  return {web:{observations:[...observations.values()].sort((a,b)=>Date.parse(b.price_checked_at||b.checked_at)-Date.parse(a.price_checked_at||a.checked_at)).slice(0,40)},supplierResult,review_only:true};
 }
 function combine(p,old,next,now=Date.now()){
  old=sanitize(p,old,now);next=sanitize(p,next,now);if(!old||!next)return next||old;
  const supplierResult=!old.supplierResult?next.supplierResult:!next.supplierResult?old.supplierResult:next.supplierResult.at>=old.supplierResult.at?next.supplierResult:old.supplierResult;
  return sanitize(p,{web:{observations:[...old.web.observations,...next.web.observations]},supplierResult},now);
 }
 function reviewDraft(p,v,now=Date.now()){
  if(!identity(p)||!v)return null;
  const checked=date(v.reference?.price_checked_at||v.reference?.checked_at,now),source=safeUrl(v.reference?.url);
  const market=checked&&source?pos(v.market):null;
  const supplyTime=date(p.supplier_cost_observed_at||p.observed_at,now);
  const purchase=supplyTime&&p.observed_supplier_cost?.currency==='KRW'?pos(p.observed_supplier_cost.amount):null;
  return {market,market_source:market!==null?source:null,market_checked_at:market!==null?checked:null,market_basis:v.marketKind||'unavailable',purchase,shipping:purchase!==null?num(p.shipping_observed):null,supply_source:purchase!==null?safeUrl(p.source_url):null,supply_checked_at:purchase!==null?supplyTime:null,range:v.marketRange||null,recommendation:v.recommendation||'conditional_review',review_only:true};
 }
 function emptyPatch(plan,draft){
  if(!draft?.review_only)return {};
  const patch={};
  // Existing confirmed OR manually entered amounts always win.
  if(plan.cost==null&&!plan.cost_evidence&&draft.purchase>0&&plan.cost_review_suppressed!==true)patch.cost=draft.purchase;
  if(Object.hasOwn(patch,'cost')&&plan.fulfillment==null&&plan.shipping==null&&num(draft.shipping)!==null)patch.fulfillment=draft.shipping;
  if(plan.market==null&&!plan.market_evidence&&draft.market>0)patch.market=draft.market;
  return patch;
 }
 async function supplierRead(p,lookup,active,signal){
  const at=Date.now(),fail=state=>({state,at});
  if(!identity(p)||!active()||signal?.aborted)return fail('상품 식별 또는 범위 확인 필요');
  const G=root.DCenter103Group,K=root.DCenterCatalog155,B=root.DCenter124,q=root.DCenter131?.apiRoute(p);
  if(!q||!G||!K||!B)return fail('공식 상세 API 미연결');
  try{const d=await lookup(q.path,q.body,signal);
   if(!active()||signal?.aborted)return fail('조사 중단');
   const o=d?.offer||(Array.isArray(d?.rows)&&d.rows.length===1?d.rows[0]:null);
   if(d?.read_only!==true||d.country!=='KR'||d.sandbox===true||d.status!=='observed'||!o||o.provider!==q.provider||o.id!==(q.body.id||q.body.key))return fail('공급처 응답 미확인');
   if(safeUrl(o.url)!==safeUrl(p.source_url)||!G.cleanTitle(o.title)||G.cleanTitle(o.title)!==G.cleanTitle(p.title)||!K.accept(o,p.group).ok||p.model&&o.model&&G.cleanTitle(p.model)!==G.cleanTitle(o.model)||p.brand&&o.brand&&G.cleanTitle(p.brand)!==G.cleanTitle(o.brand)||p.supplier_sku&&String(o.sku??o.id)!==p.supplier_sku)return fail('상품 동일성 미확인');
   const quote=B.observation(o),meta=K.observation(o);
   if(quote.reasons.includes('observation_stale')||quote.price===null||!date(meta.observed_at))return fail('현재 공급가 미확인');
   return {state:'observed',at,source:safeUrl(o.url),observed_at:meta.observed_at,fields:{observed_supplier_cost:{amount:quote.price,currency:'KRW',verified_purchase_cost:false},shipping_observed:quote.shipping,stock:quote.stock,minimum_order:quote.moq,minimum_resale:meta.minimum_resale,options:meta.options,options_truncated:meta.options_truncated,image_rights:meta.image_reuse==='denied'?'denied':p.image_rights,identity_review:p.identity_review===true}};
  }catch(e){return fail(e.statusCode===429||e.http===429?'공급처 호출 제한':'공급처 조회 실패');}
 }
 const api={TTL,identity,key,date,observation,supply,sanitize,combine,reviewDraft,emptyPatch,supplierRead};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterMarket896=api;
})(typeof window==='undefined'?globalThis:window);
