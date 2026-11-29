'use strict';
// Shared, read-only screening of manually entered or AI-proposed policy evidence.
// A syntactically valid source is NOT verified law; this module cannot approve sales.
(function(root){
 const node=typeof module!=='undefined'&&module.exports;
 const engine=node?require('./channel-profit-core.v1'):root.IGDCChannelProfit;
 const currency=node?require('./currency-policy'):root.DCenterCurrency;
 const fail=m=>{throw Error(m);};
 function source(v){if(typeof v!=='string'||v.length>1000)fail('Source URL required');let u;try{u=new URL(v);}catch{fail('Source URL required');}if(u.protocol!=='https:'||u.username||u.password||!u.hostname.includes('.'))fail('HTTPS source required');return u.href;}
 const country=v=>typeof v==='string'&&Object.hasOwn(currency.countries,v);
 const text=(v,k)=>{if(typeof v!=='string'||!v.trim()||v.length>120)fail(k+' required');return v.trim();};
 function scope(x){if(!x||!country(x.country)||!country(x.originCountry)||!country(x.sellerCountry))fail('Destination, origin and seller country required');if(x.country==='KP'||x.originCountry==='KP'||x.sellerCountry==='KP'||!currency.allowed(x.country,x.currency))fail('Market currency unavailable');return {country:x.country,originCountry:x.originCountry,sellerCountry:x.sellerCountry,currency:x.currency,region:text(x.region,'Destination tax region'),channel:text(x.channel,'Channel'),category:text(x.category,'Category'),model:text(x.model,'Transaction model'),taxPayer:text(x.taxPayer,'Tax liable party')};}
 function validate(x,now=Date.now()){
  const s=scope(x);if(!['direct','dropship','agency'].includes(s.model)||!['seller','marketplace'].includes(s.taxPayer))fail('Explicit transaction model and tax liable party required');
  // Flat, single-rate preview only: multi-jurisdiction/compound/threshold taxes need a verified ruleset.
  if(x.taxPolicy?.calculation!=='single_rate')fail('Complex or unknown tax policy: hold');
  if(x.taxPolicy?.taxBase!=='net_product_and_optional_shipping')fail('Tax base not supported');
  if(s.originCountry!==s.country||s.sellerCountry!==s.country||s.model==='agency'||s.taxPayer!=='seller')fail('Cross-border, agency or marketplace-remitted tax needs separate approved policy');
  for(const [k,p] of [['fee',x.feePolicy],['tax',x.taxPolicy]]){
   if(!p||p.reviewStatus!=='manual_preview')fail(k+' policy must be reviewed for preview');
   source(p.source);
   for(const key of Object.keys(s))if(p[key]!==s[key])fail(k+' policy scope mismatch: '+key);
   const start=Date.parse(p.effectiveFrom),observed=Date.parse(p.observedAt),until=Date.parse(p.validUntil);
   if(![start,observed,until].every(Number.isFinite)||start>observed||observed>now||until<=now||until<=observed||until-observed>31*86400000)fail(k+' policy effective date invalid or review exceeds 31 days');
  }
  if(x.hqRateBps!==undefined&&x.hqRateBps!==2000)fail('HQ 20% default only; contract override not enabled');
  if(!['free','paid','pickup'].includes(x.shippingMode))fail('Conditional or combined shipping requires a separate basket policy');
  return s;
 }
 function preview(x,now=Date.now()){const s=validate(x,now),result=engine.target(x,now);return {...result,scope:s,policyState:'manual_preview_not_verified',saleAllowed:false,settlementAllowed:false};}
 const api=Object.freeze({preview,validate});if(node)module.exports=api;else root.IGDCGlobalQuoteEvidence=api;
})(typeof window==='undefined'?globalThis:window);
