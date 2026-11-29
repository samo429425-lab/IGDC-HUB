'use strict';
// Phase 4 calculation candidate. No fee schedule, settlement, payment or publish authority.
// All monetary values are integer minor units in the selected currency. Supply costs
// and expenses exclude recoverable tax; input any nonrecoverable tax as an expense.
(function(root){
 const currency=typeof module!=='undefined'&&module.exports?require('./currency-policy'):root.DCenterCurrency;
 const D=10000n, MAX=1000000000000n;
 const fail=s=>{throw Error(s);};
 function money(n,k){if(!Number.isSafeInteger(n)||n<0||BigInt(n)>MAX)fail('Invalid amount: '+k);return BigInt(n);}
 function bps(n,k){if(!Number.isInteger(n)||n<0||n>10000)fail('Invalid rate: '+k);return BigInt(n);}
 function evidence(p,now){if(!p||typeof p.source!=='string'||p.source.trim().length<10||!Number.isFinite(Date.parse(p.validUntil))||!Number.isFinite(Date.parse(p.observedAt))||Date.parse(p.observedAt)>now||Date.parse(p.validUntil)<=now||Date.parse(p.validUntil)<=Date.parse(p.observedAt))fail('Current policy evidence required');}
 const ceil=(x,d)=>(x+d-1n)/d;
 const tax=(x,r)=>ceil(x*r,D);
 function normalize(x,now=Date.now()){
  if(!x||!currency?.allowed(x.country,x.currency)||x.country==='KP'||typeof x.channel!=='string'||!x.channel.trim()||typeof x.category!=='string'||!x.category.trim())fail('Market, currency, channel and category required');
  if(!['free','paid','conditional','pickup','international','combined'].includes(x.shippingMode))fail('Shipping policy required');
  evidence(x.feePolicy,now);evidence(x.taxPolicy,now);
  if(x.feePolicy.country!==x.country||x.feePolicy.currency!==x.currency||x.feePolicy.channel!==x.channel||x.feePolicy.category!==x.category||x.taxPolicy.country!==x.country||x.taxPolicy.currency!==x.currency)fail('Policy scope mismatch');
  if(typeof x.taxPolicy.shippingTaxable!=='boolean'||!Array.isArray(x.feePolicy.fees)||x.feePolicy.fees.length>12)fail('Explicit fee and tax rules required');
  const ship=money(x.shippingCharge,'shippingCharge'),shippingCost=money(x.shippingCost,'shippingCost');
  if((x.shippingMode==='free'||x.shippingMode==='pickup')&&ship!==0n)fail('Free/pickup charge must be zero');
  const taxRate=bps(x.taxPolicy.rateBps,'tax');
  const fees=x.feePolicy.fees.map(f=>{if(!['product','shipping','total'].includes(f.basis))fail('Invalid fee basis');return {basis:f.basis,rate:bps(f.rateBps,'fee'),fixed:money(f.fixed,'fixed fee')};});
  // A varying percentage fee may include collected tax in its base.
  const variable=fees.filter(f=>f.basis!=='shipping').reduce((a,f)=>a+f.rate,0n);
  if(variable*(D+taxRate)>=D*D)fail('No feasible positive product revenue');
  const hq=x.hqRateBps===undefined?2000n:bps(x.hqRateBps,'HQ');
  if(hq!==2000n){evidence(x.contractPolicy,now);if(x.contractPolicy.rateBps!==x.hqRateBps||x.contractPolicy.country!==x.country)fail('Contract rate scope mismatch');}
  if(hq>=D)fail('Invalid HQ rate');
  return {ship,shippingCost,taxRate,fees,hq,shippingTaxable:x.taxPolicy.shippingTaxable,cost:money(x.cost,'cost'),other:money(x.otherCosts,'otherCosts'),goal:money(x.targetSellerProfit,'targetSellerProfit'),step:money(x.priceStep,'priceStep')||fail('Positive price step required'),currency:x.currency,country:x.country,channel:x.channel};
 }
 function at(p,base){
  const productTax=tax(base,p.taxRate),shippingTax=p.shippingTaxable?tax(p.ship,p.taxRate):0n,product=base+productTax,shipping=p.ship+shippingTax,total=product+shipping;
  const fee=p.fees.reduce((a,f)=>a+ceil((f.basis==='product'?product:f.basis==='shipping'?shipping:total)*f.rate,D)+f.fixed,0n);
  const profit=base+p.ship-p.cost-p.shippingCost-p.other-fee;
  const hq=profit>0n?ceil(profit*p.hq,D):0n;
  return {base,productTax,shippingTax,product,shipping,total,fee,profit,hq,seller:profit-hq};
 }
 function output(p,q){return {...Object.fromEntries(Object.entries(q).map(([k,v])=>[k,Number(v)])),currency:p.currency,country:p.country,channel:p.channel,hqRateBps:Number(p.hq),mode:'preview_only'};}
 function quote(x,now){const p=normalize(x,now);return output(p,at(p,money(x.productBase,'productBase')));}
 function target(x,now){
  const p=normalize(x,now),ok=q=>q.seller>=p.goal&&q.profit>=0n;
  let lo=1n,hi=MAX/p.step;
  if(hi<lo||!ok(at(p,hi*p.step)))fail('Target not attainable within limit');
  // Rounding can cause local nonmonotonicity. The returned amount is verified,
  // not asserted to be the mathematically lowest possible price.
  while(lo<hi){const mid=(lo+hi)/2n;if(ok(at(p,mid*p.step)))hi=mid;else lo=mid+1n;}
  const q=at(p,lo*p.step);if(!ok(q))fail('Target verification failed');return output(p,q);
 }
 const api=Object.freeze({quote,target});if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.IGDCChannelProfit=api;
})(typeof window==='undefined'?globalThis:window);
