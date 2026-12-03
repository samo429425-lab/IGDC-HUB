'use strict';
// Local review ledger. Never grants publishing, purchasing or settlement authority.
(function(root){
 const C=typeof module==='object'&&module.exports?require('./wholesale70-core'):root.DCenterWholesale70;
 const clean=(x,n=160)=>typeof x==='string'?x.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,n):'';
 const norm=x=>clean(x).normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
 const money=(v,min=0)=>C.whole(v,min,1e9);
 const int=(v,min,max)=>C.whole(v,min,max);
 const required=(b,code)=>{if(!b)throw Error(code);};
 const fresh=(s,now,days=7)=>{const t=Date.parse(s);return Number.isFinite(t)&&t<=now&&now-t<=days*86400000;};
 function gtin(x){if(typeof x!=='string'||!/^\d{8}$|^\d{12,14}$/.test(x)||/^0+$/.test(x))return null;const a=x.split('').map(Number),check=a.pop();return (a.reverse().reduce((s,n,i)=>s+n*(i%2===0?3:1),0)+check)%10===0?x.padStart(14,'0'):null;}
 function product(x){required(C.identity(x)&&x.currency==='KRW','identity_required');const p={brand:clean(x.brand),model:clean(x.model),variant:clean(x.variant),pack:int(x.pack,1,10000),currency:'KRW',gtin:null};required(p.brand&&p.model&&p.variant&&p.pack,'identity_invalid');if(x.gtin){p.gtin=gtin(x.gtin);required(p.gtin,'gtin_checksum_invalid');}return p;}
 function key(x){const p=product(x);return JSON.stringify([norm(p.brand),norm(p.model),norm(p.variant),p.pack,p.currency,p.gtin]);}
 function same(a,b){try{const x=product(a),y=product(b);return ['brand','model','variant'].every(k=>norm(x[k])===norm(y[k]))&&x.pack===y.pack&&x.currency===y.currency&&(!x.gtin&&!y.gtin||x.gtin===y.gtin);}catch{return false;}}
 function quote(raw,p,now=Date.now()){
  required(raw&&same(p,raw.identity),'identity_mismatch');const provider=clean(raw.provider),sku=clean(raw.sku,80),url=C.url(raw.url),source=clean(raw.evidence,500);required(provider&&sku&&url&&source,'supplier_evidence_missing');
  const q={identity:product(p),provider,sku,url,evidence:source,observed_at:raw.observed_at,cost:money(raw.cost,1),supplierShipping:money(raw.supplierShipping),recoverableVAT:money(raw.recoverableVAT),moq:int(raw.moq,1,1000000),stock:int(raw.stock,0,1000000),funding:['prepay','supplier_direct','postpay','split','unknown'].includes(raw.funding)?raw.funding:'unknown',confirmed:raw.confirmed===true,rights:raw.rights===true,authenticity:raw.authenticity===true,tradeTerms:raw.tradeTerms===true,sourceType:raw.sourceType==='official_api'?'official_api':'manual_evidence'};
  const reasons=[];if(!fresh(q.observed_at,now))reasons.push('supplier_evidence_stale');if(!q.confirmed)reasons.push('supply_price_unconfirmed');if(!q.rights)reasons.push('resale_or_image_rights_unconfirmed');if(!q.authenticity)reasons.push('authenticity_unconfirmed');if(!q.tradeTerms)reasons.push('terms_unconfirmed');if([q.cost,q.supplierShipping,q.recoverableVAT,q.moq,q.stock].some(x=>x===null))reasons.push('cost_stock_or_moq_missing');else{if(q.moq!==1)reasons.push('single_order_unavailable');if(q.stock<1)reasons.push('out_of_stock');if(q.recoverableVAT>Math.floor((q.cost+q.supplierShipping)/11))reasons.push('input_vat_exceeds_standard_rate');}
  if(q.funding==='unknown')reasons.push('funding_unconfirmed');return {...q,reasons,landed:reasons.length?null:q.cost+q.supplierShipping-q.recoverableVAT,review_ready:!reasons.length,publish_allowed:false};
 }
 function supplierKey(q){return JSON.stringify([norm(q.provider),norm(q.sku)]);}
 function compare(p,rows,now=Date.now()){
  required(Array.isArray(rows)&&rows.length<=100,'quote_limit');const out=[],held=[],seen=new Set();for(const [index,raw] of rows.entries()){try{const q=quote(raw,p,now),k=supplierKey(q);if(seen.has(k))throw Error('duplicate_supplier_sku');seen.add(k);(q.review_ready?out:held).push({...q,index});}catch(e){held.push({index,reasons:[e.message],review_ready:false});}}
  out.sort((a,b)=>a.landed-b.landed||a.index-b.index);return {eligible:out,held,publish_allowed:false};
 }
 function policy(raw,now){required(raw&&['IGDC','coupang','karrot','gmarket','auction','smartstore','other'].includes(raw.channel),'channel_required');required(clean(raw.category)&&C.url(raw.feeSource)&&fresh(raw.observed_at,now,30)&&raw.feeConfirmed===true,'fee_policy_unconfirmed');required(['standard','exempt','zero'].includes(raw.tax)&&raw.taxConfirmed===true&&clean(raw.taxEvidence,500),'tax_policy_unconfirmed');const p={channel:raw.channel,category:clean(raw.category),feeBps:int(raw.feeBps,0,9999),feeFixed:money(raw.feeFixed),other:money(raw.other),reserveBps:int(raw.reserveBps,0,9999),shippingCharge:money(raw.shippingCharge),shippingCost:money(raw.shippingCost),marginBps:int(raw.marginBps,0,9999),discountBps:int(raw.discountBps,0,9999),tax:raw.tax,feeSource:C.url(raw.feeSource),observed_at:raw.observed_at,taxEvidence:clean(raw.taxEvidence,500)};required(Object.values(p).every(x=>x!==null),'fee_or_cost_missing');required(p.feeBps+p.reserveBps<9000,'fee_reserve_excessive');return p;}
 // Gross KRW total includes customer shipping. Supplier shipping is acquisition/fulfilment cost;
 // shippingCost is extra shipping not already in the supplier quote. Fee VAT assumed nonrecoverable.
 function at(q,p,total){const vat=p.tax==='standard'?Math.round(total/11):0,net=total-vat,fee=Math.ceil(total*p.feeBps/10000)+p.feeFixed,reserve=Math.ceil(total*p.reserveBps/10000),expense=q.landed+p.shippingCost+p.other+fee+reserve,profit=net-expense;return {total,product_price:total-p.shippingCharge,output_vat:vat,net_revenue:net,fee,reserve,expense,profit,margin_bps:net>0?Math.floor(profit/net*10000):null,markup_bps:expense>0?Math.floor(profit/expense*10000):null};}
 function estimate(identity,raw,observations,settings,now=Date.now()){
  const id=product(identity),q=quote(raw,id,now);required(q.review_ready,q.reasons[0]||'quote_not_ready');const p=policy(settings,now);required(p.tax!=='exempt'||q.recoverableVAT===0,'exempt_input_vat_review');const b=C.benchmark(id,observations.filter(o=>same(id,o)),now);required(b.median!==null,'retail_evidence_insufficient');
  // Conservative cap in integer won. Choose highest permissible price under the configured market discount;
  // this avoids claiming a minimum price from a potentially non-monotonic rounding search.
  const ceiling=Math.floor(b.median*(10000-p.discountBps)/10000);required(ceiling>p.shippingCharge&&ceiling<=1e9,'market_ceiling_invalid');const total=settings.saleTotal==null||settings.saleTotal===''?ceiling:money(settings.saleTotal,1);required(total!==null&&total>p.shippingCharge,'sale_price_invalid');const r=at(q,p,total),reasons=[];if(total>ceiling)reasons.push('market_discount_not_met');if(r.profit<=0)reasons.push('no_positive_profit');if(r.margin_bps===null||r.margin_bps<p.marginBps)reasons.push('target_margin_not_met');return {schema:'igdc.wholesale-price-preview/1',identity:id,supplier:q,policy:p,benchmark:b,ceiling,...r,discount_bps:Math.floor((b.median-total)/b.median*10000),reasons,review_ready:!reasons.length,funding_review:q.funding==='prepay'?'prepay_track_paused':'direct_funding_not_verified',publish_allowed:false,order_allowed:false,payment_allowed:false};
 }
 const api=Object.freeze({product,key,same,gtin,quote,supplierKey,compare,policy,estimate,fresh});if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterWholesale72=api;
})(typeof window==='undefined'?globalThis:window);
