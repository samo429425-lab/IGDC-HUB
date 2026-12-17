'use strict';
// Operator-recorded evidence only. This module neither authenticates external prices nor authorizes commerce.
(function(root){
 const R=typeof module==='object'&&module.exports?require('./research-core'):root.DCenterResearch;
 const modes=['postpay','split','supplier_direct','prepay'];
 const channels=['igdc','themango','windly','ownerclan','other','daangn','gmarket','coupang'];
 const norm=v=>typeof v==='string'?v.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '):'';
 const text=(v,n)=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=n&&!/[\x00-\x1f\x7f]/.test(v)?v.trim():null;
 const money=(v,min=0)=>Number.isSafeInteger(v)&&v>=min&&v<=1e9;
 const fresh=(v,now,max=86400000)=>{const t=Date.parse(v);return typeof v==='string'&&Number.isFinite(t)&&t<=now&&now-t<=max;};
 // Keep only public HTTPS source path in the exported report; no credentials or fragment; only whitelisted numeric product parameters.
 function source(v){if(!text(v,2048))return null;try{const u=new URL(v);if(u.protocol!=='https:'||u.username||u.password||u.port||!u.hostname.includes('.')||/^\d|:|\.(?:local|internal|localhost|test|invalid)$/.test(u.hostname)||u.pathname==='/'||u.hash)return null;
  if(u.search){const routes=[
   [/^(?:www\.|m\.)?coupang\.com$/i,/^\/vp\/products\/\d+\/?$/i,'itemid',{itemid:'itemId',vendoritemid:'vendorItemId'}],
   [/^(?:www\.|emart\.|department\.)?ssg\.com$/i,/^\/item\/itemView\.ssg$/i,'itemid',{itemid:'itemId',siteno:'siteNo',salestrno:'salestrNo'}],
   [/^(?:www\.)?goodrunner\.co\.kr$/i,/^\/product\/detail\.html$/i,'product_no',{product_no:'product_no',cate_no:'cate_no',display_group:'display_group'}],
   [/^(?:item\.|www\.)gmarket\.co\.kr$/i,/^\/Item$/i,'goodscode',{goodscode:'goodscode'}],
   [/^(?:(?:www|web[1-9][0-9]*)\.)?ownerclan\.com$/i,/^\/V2\/product\/view\.php$/i,'selfcode',{selfcode:'selfcode'},/^W[A-Z0-9]{4,15}$/i],
   [/^(?:m\.|www\.)?gsshop\.com$/i,/^\/prd\/prd\.gs$/i,'prdid',{prdid:'prdid'}]
  ];const rule=routes.find(r=>r[0].test(u.hostname)&&r[1].test(u.pathname));if(!rule)return null;const params=new Map();for(const [k,v] of u.searchParams){const key=k.toLowerCase();if(!Object.hasOwn(rule[3],key)||params.has(key)||!(rule[4]||/^\d{1,24}$/).test(v))return null;params.set(key,v);}if(!params.has(rule[2]))return null;const clean=new URLSearchParams([...params].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[rule[3][k],rule[4]?v.toUpperCase():v]));return u.origin+u.pathname+'?'+clean;}
  return u.origin+u.pathname;}catch{return null;}}
 // Group physical product URLs across known host aliases. Tracking parameters are never accepted.
 function sourceIdentity(v){const u=new URL(v);const h=u.hostname.toLowerCase(),p=u.searchParams;
  if(/^(?:www\.|emart\.|department\.)?ssg\.com$/.test(h)&&p.has('itemId'))return 'ssg:'+p.get('itemId');
  if(/^(?:(?:www|web[1-9][0-9]*)\.)?ownerclan\.com$/.test(h)&&p.has('selfcode'))return 'ownerclan:'+p.get('selfcode').toUpperCase();
  if(/^(?:m\.|www\.)?gsshop\.com$/.test(h)&&p.has('prdid'))return 'gsshop:'+p.get('prdid');
  if(/^(?:www\.)?goodrunner\.co\.kr$/.test(h)&&p.has('product_no'))return 'goodrunner:'+p.get('product_no');
  if(/^(?:www\.|m\.)?coupang\.com$/.test(h)&&/^\/vp\/products\/\d+\/?$/.test(u.pathname))return 'coupang:'+u.pathname.match(/\d+/)[0];
  if(/^(?:item\.|www\.)gmarket\.co\.kr$/.test(h)&&p.has('goodscode'))return 'gmarket:'+p.get('goodscode');
  return v;
 }
 function barcode(r){const values=[r?.gtin,r?.details?.barcode,r?.catalog155?.gtin].filter(v=>v!==undefined&&v!==null&&v!=='');const checked=values.map(v=>R?.gtin(v));return {present:values.length>0,value:checked.length&&checked.every(v=>v&&v===checked[0])?checked[0]:null};}
 function identity(r){const g=barcode(r);if(g.present&&!g.value)return null;if(g.value)return {kind:'gtin',value:g.value};if(norm(r?.brand)&&norm(r?.model)&&!['무브랜드','노브랜드','브랜드없음','기타','generic','unbranded','unknown','no brand'].includes(norm(r.brand)))return {kind:'brand_model',value:JSON.stringify([norm(r.brand),norm(r.model)])};return null;}
 function matches(r,q){const i=identity(r);if(!i||!q)return false;if(i.kind==='gtin')return R?.gtin(q.gtin)===i.value&&(!norm(r.brand)||norm(q.brand)===norm(r.brand))&&(!norm(r.model)||norm(q.model)===norm(r.model));return (!q.gtin||!!R?.gtin(q.gtin))&&norm(q.brand)===norm(r.brand)&&norm(q.model)===norm(r.model);}
 function scope(row){const r=row?.record||{};return row?.country==='KR'&&!row.pinned&&row.registration?.state==='unconfirmed'&&r.capture_type==='structured_product'&&!r.identity_review&&!r.variant_conflict&&/^[a-f0-9]{64}$/.test(row.id||'')&&Number.isSafeInteger(row.revision)&&row.revision>=0&&!!identity(r)&&!!norm(r.title);}
 function quote(raw,now=Date.now()){if(!raw||!['supply','retail'].includes(raw.kind)||!channels.includes(raw.channel)||!text(raw.seller,100)||!source(raw.source)||!fresh(raw.at,now)||!text(raw.option,100)||raw.currency!=='KRW'||raw.region!=='KR-mainland'||raw.quantity!==1||raw.condition!=='new'||raw.in_stock!==true||raw.tax_included!==true||raw.unconditional!==true||raw.identity_confirmed!==true||raw.shipping_confirmed!==true||raw.operator_confirmed!==true||!money(raw.price,1)||!money(raw.shipping)||!money(raw.extra)||!money(raw.price+raw.shipping+raw.extra,1))return null;
  const at=Date.parse(raw.at),end=raw.expires_at==null?at+86400000:Math.min(at+86400000,Date.parse(raw.expires_at));if(!Number.isFinite(end)||end<=now||end<=at)return null;
  if(raw.kind==='supply'&&['daangn','gmarket','coupang'].includes(raw.channel))return null;
  if(raw.kind==='retail'&&['daangn','gmarket','coupang'].includes(raw.channel)){
   const u=new URL(source(raw.source)),h=u.hostname,domain={daangn:['daangn.com','karrotmarket.com'],gmarket:['gmarket.co.kr','gmarket.com'],coupang:['coupang.com']}[raw.channel];if(!domain.some(d=>h===d||h.endsWith('.'+d)))return null;
   // Only product-specific routes are accepted as operator-recorded quotes. Search/listing pages remain public leads.
   if(raw.channel==='coupang'&&!/^\/vp\/products\/\d+\/?$/i.test(u.pathname))return null;
   if(raw.channel==='gmarket'&&(!/^\/Item$/i.test(u.pathname)||!/^\d{1,24}$/.test(u.searchParams.get('goodscode')||'')))return null;
   if(raw.channel==='daangn'&&!/^\/(?:kr\/buy-sell\/[^/]+|articles\/\d+|kr\/business-posts\/[^/]+)\/?$/i.test(u.pathname))return null;
  }
  if(raw.kind==='supply'&&(!modes.includes(raw.payment)||raw.domestic_stock!==true||raw.supplier_review_confirmed!==true||raw.resale_permission!==true||raw.direct_shipping!==true||raw.payment!=='prepay'&&raw.no_advance_confirmed!==true))return null;
  if(raw.kind==='retail'&&(raw.payment!==null||raw.supply_type!=null))return null;
  if(raw.kind==='supply'&&raw.supply_type!=null&&!['factory','wholesale'].includes(raw.supply_type))return null;
  return {kind:raw.kind,channel:raw.channel,seller:text(raw.seller,100),source:source(raw.source),at:new Date(at).toISOString(),expires_at:new Date(end).toISOString(),option:text(raw.option,100),payment:raw.payment,supply_type:raw.kind==='supply'?(raw.supply_type||null):null,price:raw.price,shipping:raw.shipping,extra:raw.extra,total:raw.price+raw.shipping+raw.extra,operator_recorded:true,independently_verified:false};
 }
 function compare(a,b){if(!a||!b)return null;const delta=b.total-a.total;return {igdc_total:a.total,other_total:b.total,difference:delta,advantage_pct:Math.round(delta/b.total*10000)/100,state:delta>0?'recorded_advantage':delta<0?'recorded_disadvantage':'recorded_equal'};}
 function review(row,input={},now=Date.now()){
  const result={schema:'igdc.competitive-price-review/1',revision:456,country:row?.country??null,id:row?.id??null,product_revision:row?.revision??null,generated_at:new Date(now).toISOString(),read_only:true,publish_allowed:false,order_allowed:false,payment_allowed:false,market_wide_verified:false,independently_verified:false,state:'scope_or_identity_hold',accepted:0,rejected:0,conflicts:0,quotes:[],supply:[],retail:null,limitations:['operator_recorded_not_independently_verified','one_unit_KR_mainland_new_unconditional_tax_included','no_automatic_trade_or_price_update','platform_subscription_cost_excluded','market_wide_lowest_not_proven']};
  if(!scope(row))return result;const option=norm(input.option);if(!text(input.option,100)||!Array.isArray(input.quotes)||input.quotes.length>50){result.state='input_invalid';return result;}
  const by=new Map(),facts=new Map(),bad=new Set();for(const raw of input.quotes){const q=quote(raw,now);if(!q||norm(q.option)!==option||!matches(row.record,raw)){result.rejected++;continue;}
   // Same source/seller cannot supply multiple conflicting observations within a comparable lane.
   const group=JSON.stringify([q.kind,sourceIdentity(q.source),q.payment]),fact=JSON.stringify([q.price,q.shipping,q.extra,q.supply_type,q.expires_at]);if(facts.has(group)&&facts.get(group)!==fact)bad.add(group);else facts.set(group,fact);const key=JSON.stringify([group,q.channel,norm(q.seller)]),old=by.get(key);if(!old||q.at>old.q.at)by.set(key,{q,group});
  }
  result.conflicts=bad.size;result.quotes=[...by.values()].filter(x=>!bad.has(x.group)).map(x=>x.q);result.accepted=result.quotes.length;
  const cheapest=xs=>xs.slice().sort((a,b)=>a.total-b.total||a.source.localeCompare(b.source))[0]||null;
  const independent=(a,b)=>a&&b&&norm(a.seller)!==norm(b.seller)&&sourceIdentity(a.source)!==sourceIdentity(b.source);
  // Zero funding is not interchangeable with prepay, and different settlement modes remain separate.
  for(const payment of modes){const qs=result.quotes.filter(q=>q.kind==='supply'&&q.payment===payment);const igdc=cheapest(qs.filter(q=>q.channel==='igdc'));const external=cheapest(qs.filter(q=>q.channel!=='igdc'));const other=independent(igdc,external)?external:null;result.supply.push({payment,igdc,external_min:external,comparison:compare(igdc,other),compared_against:other});}
  const retail=result.quotes.filter(q=>q.kind==='retail'),igdc=cheapest(retail.filter(q=>q.channel==='igdc')),externalRetail=cheapest(retail.filter(q=>q.channel!=='igdc')),market=independent(igdc,externalRetail)?externalRetail:null;result.retail={igdc,market_min:externalRetail,compared_against:market,comparison:compare(igdc,market)};
  result.state=result.conflicts?'conflicting_evidence_partial':result.supply.some(x=>x.comparison)||result.retail.comparison?'operator_comparison_available':'insufficient_comparable_evidence';return result;
 }
 const api={review,quote,scope,source,compare,sourceIdentity,identity,matches};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterCompetition451=api;
})(typeof window==='undefined'?globalThis:window);
