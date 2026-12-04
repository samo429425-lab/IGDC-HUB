'use strict';
(function(root){
 const W=typeof module==='object'&&module.exports?require('./wholesale70-core'):root.DCenterWholesale70;
 const P=typeof module==='object'&&module.exports?require('./wholesale72-core'):root.DCenterWholesale72;
 const flags={publish_allowed:false,order_allowed:false,payment_allowed:false};
 const safe=(v,n=160)=>typeof v==='string'&&v.trim().length<=n&&!/[\x00-\x1f\x7f]/.test(v)?v.trim():'';
 const num=(v,min=0,max=1e9)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max?v:null;
 function ownerOffer(x,now=Date.now()){
  if(!/^[A-Za-z0-9_-]{1,80}$/.test(x?.key||'')||!safe(x.name,300))throw Error('supplier_identity_invalid');
  if(x.adultOnly!==false)throw Error('adult_status_unconfirmed');
  const reasons=[],options=[],seen=new Set();if(!Array.isArray(x.options)||x.options.length>200)reasons.push('option_structure_missing_or_truncated');else for(const o of x.options){const key=safe(o?.key,80),price=num(o?.price,0),stock=num(o?.quantity,0,1e6),attrs=Array.isArray(o?.optionAttributes)&&o.optionAttributes.length<=10?o.optionAttributes.map(a=>({name:safe(a?.name),value:safe(a?.value)})):null;if(!key||seen.has(key)||price===null||stock===null||!attrs||attrs.some(a=>!a.name||!a.value)){reasons.push('option_record_invalid');continue;}seen.add(key);options.push({key,reported_price:price,stock,attributes:attrs});}
  const cost=num(x.price,1),shipping=num(x.shippingFee);if(cost===null)reasons.push('source_price_missing');if(shipping===null)reasons.push('shipping_unknown');if(!options.length)reasons.push('option_availability_unknown');if(options.length&&!options.some(o=>o.stock>0))reasons.push('all_options_out_of_stock');
  const images=Array.isArray(x.images)?[...new Set(x.images.slice(0,10).map(W.url).filter(Boolean))]:[];if(!images.length)reasons.push('image_missing');if(x.openmarketSellable!==true)reasons.push('openmarket_permission_unconfirmed');if(typeof x.content!=='string'||!x.content.trim())reasons.push('detail_missing');const description=typeof x.content==='string'?x.content.slice(0,50000).replace(/<[^>]*>/g,' ').replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim().slice(0,1000):'';
  return {provider:'ownerclan',url:/^W[A-Z0-9]{4,15}$/i.test(x.key)?'https://www.ownerclan.com/V2/product/view.php?selfcode='+x.key:'',images,description,minimum_resale:num(x.fixedPrice,1),shipping_type:safe(x.shippingType),price_policy:safe(x.pricePolicy),openmarket_sellable:x.openmarketSellable===true,box_quantity:num(x.boxQuantity,1),production:safe(x.production),origin:safe(x.origin),id:x.key,sku:x.key,title:safe(x.name,300),model:safe(x.model),reported_price:cost,shipping,source_status:safe(x.status),options,tax_free:typeof x.taxFree==='boolean'?x.taxFree:null,returnable:typeof x.returnable==='boolean'?x.returnable:null,observed_at:new Date(now).toISOString(),reasons:[...new Set(reasons)],cost_confirmation_required:true,rights_confirmation_required:true,...flags};
 }
 function compare(old,current,now=Date.now()){
  const reasons=[];if(!old||!current||old.provider!==current.provider||old.id!==current.id)reasons.push('supplier_identity_changed');if(!P.fresh(current?.observed_at,now,10/1440))reasons.push('source_observation_stale');for(const k of ['reported_price','shipping','source_status','model','title'])if(old?.[k]!==current?.[k])reasons.push(k+'_changed');if(JSON.stringify(old?.options)!==JSON.stringify(current?.options))reasons.push('option_or_stock_changed');reasons.push(...(current?.reasons||[]));return {status:reasons.length?'held':'unchanged_review_only',reasons:[...new Set(reasons)],...flags};
 }
 function discount(raw,now=Date.now()){
  const reasons=[];if(!W.url(raw?.url)||!P.fresh(raw?.observed_at,now,1))reasons.push('discount_source_missing_or_stale');if(!(Date.parse(raw?.valid_until)>now))reasons.push('discount_expired_or_unknown');if(raw?.resaleAllowed!==true||raw?.singleUnit!==true||raw?.confirmed!==true)reasons.push('discount_trade_conditions_unverified');const cost=num(raw?.cost,1),normal=num(raw?.normalCost,1),stock=num(raw?.stock,1,1e6);if(cost===null||normal===null||stock===null||cost>=normal)reasons.push('discount_cost_or_stock_invalid');return {status:reasons.length?'held':'discount_candidate_review_only',reasons,discount_bps:reasons.length?null:Math.floor((normal-cost)/normal*10000),...flags};
 }
 const api={ownerOffer,compare,discount};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterWholesale81=api;
})(typeof window==='undefined'?globalThis:window);
