'use strict';
// Independent read model: never mutate candidate, PSOM, seller, payment or stock records.
const crypto=require('node:crypto');
const pricing=require('../../../distribution-center/product-policy-core');
const {safeHttps,researchView}=require('./commerce-product-standard.v1');
const error=(statusCode,message)=>Object.assign(Error(message),{statusCode});
const idValid=v=>typeof v==='string'&&/^[\p{L}\p{N}_.:@-]{1,220}$/u.test(v);
const countries=new Set(require('../../../distribution-center/countries.json').map(x=>x.code));
const countryValid=v=>typeof v==='string'&&countries.has(v)&&v!=='KP';
const clean=(v,max=200)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max):'';
function identity(record,country){
 if(!record||!idValid(record.id)||!countryValid(country)||!record.eligibleMarkets?.includes(country)||!safeHttps(record.sourceUrl))throw error(404,'Verified product not found for this market.');
 return crypto.createHash('sha256').update(JSON.stringify([record.id,country,record.sourceUrl,record.title,record.brand||'',record.model||''])).digest('hex');
}
function offerBinding(record,country){return crypto.createHash('sha256').update(JSON.stringify([identity(record,country),record.price??null,record.currency||'',record.fingerprint||''])).digest('hex');}
function quote(input,country){
 if(country!=='KR')throw error(400,'Only verified KRW tax rules are enabled.');
 if(!input||!['standard','exempt','zero'].includes(input.tax))throw error(400,'Tax classification required.');
 if(input.tax!=='standard'&&clean(input.taxEvidence,500).length<10)throw error(400,'Tax evidence required.');
 if(clean(input.evidence,500).length<10)throw error(400,'Supply price evidence required.');
 let q;try{q=pricing.targetPrice(input);}catch(err){throw error(400,err.message);}
 return {base:q.base,tax:q.tax,price:q.price,shipping:input.shipping,currency:'KRW',fee:q.fee,profit:q.profit,margin:q.margin};
}
// Explicit seller-supplied variants only. No invented sizes, quantities or pricing.
function variants(input){
 if(input==null)return [];
 if(!Array.isArray(input)||input.length>200)throw error(400,'Invalid options.');
 const seen=new Set();return input.map(v=>{
  const sku=clean(v?.sku,80);if(!sku||seen.has(sku.toLowerCase())||!v.attributes||typeof v.attributes!=='object'||Array.isArray(v.attributes))throw error(400,'Unique SKU and option attributes required.');seen.add(sku.toLowerCase());
  const entries=Object.entries(v.attributes);if(!entries.length||entries.length>12)throw error(400,'Invalid option attributes.');
  const attributes=Object.fromEntries(entries.map(([k,val])=>{if(!/^[a-z][a-z0-9_]{0,39}$/.test(k)||typeof val!=='string'||!clean(val,100))throw error(400,'Invalid option value.');return [k,clean(val,100)];}));
  if(!Number.isSafeInteger(v.price)||v.price<1||v.price>1e9||!Number.isSafeInteger(v.stock)||v.stock<0||v.stock>1e6)throw error(400,'Verified variant price and stock required.');
  if(v.image&&!safeHttps(v.image))throw error(400,'Invalid variant image.');
  return {sku,attributes,price:v.price,stock:v.stock,image:safeHttps(v.image)};
 });
}
// Optional benchmark must be explicitly evidenced; no guessed market price.
function benchmark(input,price,now=Date.now()){
 if(input==null)return null;
 if(!input||typeof input!=='object'||Array.isArray(input)||!Number.isSafeInteger(input.market)||input.market<=0||input.market>1e9||typeof input.discount!=='number'||!Number.isFinite(input.discount)||input.discount<0||input.discount>=100||clean(input.evidence,500).length<10||typeof input.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(input.date))throw error(400,'Market price, date and evidence required.');
 const day=Date.parse(new Date(now+9*3600000).toISOString().slice(0,10)),date=Date.parse(input.date);
 if(!Number.isFinite(date)||new Date(date).toISOString().slice(0,10)!==input.date||date>day||day-date>7*86400000)throw error(400,'Market comparison must be within seven days.');
 if(price.price+price.shipping>Math.floor(input.market*(1-input.discount/100)))throw error(400,'Target margin and market discount cannot both be met.');
 return {market:input.market,discount:input.discount,evidence:clean(input.evidence,500),date:input.date};
}
function optionQuotes(input,base,country){
 if(input==null)return {public:[],private:[]};
 if(!Array.isArray(input)||input.length>30)throw error(400,'Up to 30 explicitly verified options per product.');
 const raw=input.map(v=>{if(!v||typeof v!=='object'||Array.isArray(v)||typeof v.evidence!=='string'||clean(v.evidence,500).length<10)throw error(400,'Option source evidence required.');const q=quote({...base,cost:v.cost,evidence:v.evidence},country);return {sku:v.sku,attributes:v.attributes,price:q.price,stock:v.stock,image:v.image||'',q,cost:v.cost,evidence:clean(v.evidence,500)};});
 const pub=variants(raw);const signatures=new Set();for(const v of pub){const key=JSON.stringify(Object.entries(v.attributes).sort().map(([k,x])=>[k,x.toLowerCase()]));if(signatures.has(key))throw error(400,'Duplicate option combination.');signatures.add(key);}
 return {public:pub,private:raw.map((v,i)=>({sku:pub[i].sku,attributes:pub[i].attributes,stock:pub[i].stock,image:pub[i].image,cost:v.cost,evidence:v.evidence,quote:v.q}))};
}
function publicPlan(record,country,row,now=Date.now()){
 if(!row||row.product_id!==record.id||row.market!==country||row.identity!==identity(record,country)||row.status!=='preview'||!Number.isFinite(Date.parse(row.valid_until))||Date.parse(row.valid_until)<=now)return null;
 const p=row.public_quote;if(!p||p.currency!=='KRW'||p.binding!==offerBinding(record,country)||country!=='KR'||![p.price,p.shipping].every(n=>Number.isSafeInteger(n)&&n>=0)||p.price<1)return null;
 let options=[];try{options=variants(p.options);}catch{return null;}
 return {price:p.price,shipping:p.shipping,currency:p.currency,options,mode:'planned_not_for_sale'};
}
function reviewInput(b){if(!b||!Number.isInteger(b.rating)||b.rating<1||b.rating>5||typeof b.content!=='string'||b.content.length>2000||b.content.trim().length<10)throw error(400,'Rating 1–5 and review text 10–2000 characters required.');return {rating:b.rating,content:b.content.trim()};}
function productView(record){return researchView(record);}
module.exports={identity,offerBinding,quote,variants,benchmark,optionQuotes,publicPlan,reviewInput,productView,idValid,countryValid,error};
