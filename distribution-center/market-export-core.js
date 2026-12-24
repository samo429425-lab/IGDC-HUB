'use strict';
(function(root){
const MAX=300;
function safeUrl(v,local=false){if(typeof v!=='string'||v.length>2800000)return '';if(local&&/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v))return v;try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}}
function fingerprint(ids,targets,revisions){return JSON.stringify([ids.slice().sort(),targets.slice().sort(),revisions.slice().sort((a,b)=>String(a[0]).localeCompare(String(b[0])))]);}
function packet(items,local=false){
 if(!Array.isArray(items)||items.length>MAX)throw Error('등록 자료 범위 오류');
 const seen=new Set(),rows=[];
 for(const x of items){
  if(!x||typeof x!=='object'||Array.isArray(x))throw Error('등록 자료 형식 오류');
  if(x.status!=='prepared_only')continue;
  if(typeof x.id!=='string'||!x.id.trim()||typeof x.channel!=='string'||!x.channel.trim()||typeof x.title!=='string'||!x.title.trim()||typeof x.description!=='string'||!x.description.trim())throw Error('상품 식별자·채널·설명 누락');
  if(!x.category||typeof x.category.code!=='string'||!x.category.code.trim()||!Array.isArray(x.category.path)||!x.category.path.length||x.category.path.some(v=>typeof v!=='string'||!v.trim()))throw Error('마켓 카테고리 오류');
  if(!Number.isSafeInteger(x.price)||x.price<=0||!Number.isSafeInteger(x.stock)||x.stock<=0||!Number.isSafeInteger(x.base)||x.base<=0||!Number.isSafeInteger(x.tax_amount)||x.tax_amount<0||!Number.isSafeInteger(x.shipping)||x.shipping<0||x.price!==x.base+x.tax_amount)throw Error('등록 자료 가격·재고 오류');
  if(x.currency!=='KRW'||x.country!=='KR')throw Error('등록 대상 국가·통화 오류');
  const key=x.id+'|'+x.channel;if(seen.has(key))throw Error('중복 등록 자료');seen.add(key);
  const d=x.details||{};const image=safeUrl(x.image_url,local);if(!image)throw Error('대표 이미지 주소 오류');
  rows.push({product_id:x.id,revision:x.revision,channel:x.channel,category_code:x.category.code,category_path:x.category.path.join(' > '),title:x.title,brand:x.brand||'',description:x.description,country:x.country,currency:x.currency,base:x.base,tax_amount:x.tax_amount,price:x.price,stock:x.stock,shipping:x.shipping,image_url:image,images:(Array.isArray(d.images)?d.images:[]).map(v=>safeUrl(v,local)).filter(Boolean),video:safeUrl(d.video),video_poster:safeUrl(d.video_poster),sku:d.sku||'',barcode:d.barcode||'',origin:d.origin||'',notice:d.notice||''});
 }
 return {format:'igdc-market-review-v2',mode:local?'simulation':'server_verified_preparation',transmitted:false,items:rows};
}
function csv(data){const cols=['product_id','channel','category_code','category_path','title','brand','description','country','currency','base','tax_amount','price','stock','shipping','image_url','sku','barcode','origin','notice'];const escape=v=>{let s=String(v??'');if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};return '\uFEFF'+[cols.join(','),...data.items.map(x=>cols.map(k=>escape(x[k])).join(','))].join('\r\n');}
// Compare the entire sanitized packet and all decisions, not only product IDs.
function reviewStamp(data,items){if(!data||data.transmitted!==false||!Array.isArray(data.items)||!Array.isArray(items))throw Error('검증 자료 누락');const sort=(a,b)=>JSON.stringify([a.product_id??a.id,a.channel]).localeCompare(JSON.stringify([b.product_id??b.id,b.channel]));const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;return JSON.stringify(canonical([data.mode,data.items.slice().sort(sort),items.map(x=>({id:x.id,channel:x.channel,revision:x.revision,status:x.status,reasons:x.reasons,category:x.category,price:x.price,stock:x.stock,cost:x.cost,markup_rate:x.markup_rate,margin_amount:x.margin_amount,margin_rate:x.margin_rate,fee_estimate:x.fee_estimate,fulfillment_cost:x.fulfillment_cost,other_sale_cost:x.other_sale_cost,partial_profit_estimate:x.partial_profit_estimate,profit_estimate:x.profit_estimate})).sort(sort)]));}
const api={packet,csv,fingerprint,safeUrl,reviewStamp};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.DCenterMarketExport=api;
})(typeof window==='undefined'?globalThis:window);
