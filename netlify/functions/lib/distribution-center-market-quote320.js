'use strict';
// Deployment-approved retail quote feeds only. No checkout, orders or user-supplied fetch URLs.
const feed=require('./distribution-center-feed');
const D=require('./distribution-center-discovery');
const {productKey}=require('./distribution-center-market-url310');
const norm=x=>typeof x==='string'?x.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '):'';
const money=(x,min=0)=>Number.isSafeInteger(x)&&x>=min&&x<=1e9;
const channels=['coupang','gmarket','auction','ssg','lotteon','oliveyoung']; // Used listings are not comparable with new retail goods.
const FRESH=86400000;
const GTIN=require('../../../distribution-center/research-core').gtin;
function barcode(values){const supplied=values.filter(v=>v!==undefined&&v!==null&&v!=='');const checked=supplied.map(GTIN);return {present:supplied.length>0,value:checked.length&&checked.every(v=>v&&v===checked[0])?checked[0]:null};}
function recordBarcode(r){return barcode([r.gtin,r.details?.barcode,r.catalog155?.gtin]);}
function pageBarcode(p){return barcode([p.gtin,p.gtin8,p.gtin12,p.gtin13,p.gtin14]);}
// A GTIN can resolve naming differences, not variant differences. Preserve exact-title fallback.
function pageIdentity(r,p){
 const brand=typeof p.brand==='string'?p.brand:p.brand?.name,model=p.mpn||(typeof p.model==='string'?p.model:p.model?.name);
 if(!norm(p.name)||norm(brand)!==norm(r.brand)||norm(model)!==norm(r.model))return null;
 const a=recordBarcode(r),b=pageBarcode(p);if(a.present&&!a.value||b.present&&!b.value||a.value&&b.value&&a.value!==b.value)return null;
 if(p.hasVariant||p.isVariantOf||p.isRelatedTo)return null;
 if(norm(p.name)===norm(r.title))return 'exact_title_model';
 // A different title carrying explicit option, quantity or accessory cues is not safely interchangeable.
 const sensitive=/(?:\b(?:size|pack|set|bundle|refill|case|replacement|used|sample|tester)\b|사이즈|세트|묶음|리필|호환|케이스|부품|중고|샘플|테스터|(?:\d+(?:\.\d+)?)\s*(?:ml|kg|mg|mm|cm|g|l|개입|개|매|팩|병|박스)(?![a-z]))/i;
 if(!a.value||a.value!==b.value||sensitive.test(r.title)||sensitive.test(p.name)||p.size||p.color||p.additionalProperty||p.isAccessoryOrSparePartFor||p.isConsumableFor)return null;
 return 'gtin_brand_model_display_only';
}
function eligible(row){const r=row?.record;return row?.country==='KR'&&!row.pinned&&r?.capture_type==='structured_product'&&!r.identity_review&&!r.variant_conflict&&!!norm(r.brand)&&!!norm(r.model)&&!!norm(r.title);}
function canonicalProduct(raw,market){try{const u=new URL(raw);const key=productKey(raw,market);if(!key||u.hash)return '';const allowed={coupang:['itemid','vendoritemid'],gmarket:['goodscode'],auction:['itemno'],ssg:['itemid','siteno','salestrno'],lotteon:[],oliveyoung:['goodsno']}[market]||[];if([...u.searchParams.keys()].some(k=>!allowed.includes(k.toLowerCase())))return '';const fixed={coupang:['itemId','vendorItemId'],ssg:['itemId','siteNo','salestrNo'],oliveyoung:['goodsNo']}[market];if(fixed&&[...u.searchParams.keys()].some(k=>!fixed.includes(k)))return '';return key;}catch{return '';}}
function quote(row,x,market,now){if(!eligible(row)||!channels.includes(market)||!x||x.schema!=='igdc.retail-quote/1'||x.market!==market||x.country!=='KR'||x.currency!=='KRW'||x.region!=='KR-mainland'||x.quantity!==1||x.condition!=='new'||x.variant!=='single' ||x.available!==true||x.tax_included!==true||x.unconditional!==true||x.shipping_confirmed!==true)return null;
 const r=row.record,key=canonicalProduct(x.url,market),at=Date.parse(x.observed_at);if(!key||new URL(x.url).hash||!Number.isFinite(at)||at>now||now-at>FRESH||norm(r.brand)!==norm(x.brand)||norm(r.model)!==norm(x.model)||norm(r.title)!==norm(x.title))return null;
 const a=recordBarcode(r),b=pageBarcode(x);if(a.present&&!a.value||b.present&&!b.value||a.value&&b.value&&a.value!==b.value)return null;
 if(!pageOfferTerms(x,now)||!money(x.price,1)||!money(x.shipping)||!money(x.total,1)||x.price+x.shipping!==x.total)return null;
 const expires=Math.min(at+FRESH,...[x.priceValidUntil,x.validThrough].filter(v=>v!==undefined).map(dayEnd));
 if(!Number.isFinite(expires)||expires<=now||expires<=at)return null;
 return {key,url:new URL(x.url).href,market,brand:r.brand,model:r.model,title:r.title,currency:'KRW',price:x.price,shipping:x.shipping,total:x.total,at:new Date(at).toISOString(),region:'KR-mainland',quantity:1,condition:'new',variant:'single',available:true,tax_included:true,unconditional:true,shipping_confirmed:true,origin:'approved_retail_quote_feed',expires_at:new Date(expires).toISOString(),...(b.value?{gtin:b.value}:{})};
}
// A retail channel can publish approved same-origin shards. No feed-supplied next URLs.
function quoteEntries(raw,market){
 if(!raw)return [];
 const parsed=JSON.parse(raw);
 if(!Array.isArray(parsed)||parsed.some(x=>x?.permission_confirmed!==true||x.type!=='shop'||!channels.includes(x.name)||x.countries?.length!==1||x.countries[0]!=='KR'))throw Error('invalid_quote_config');
 const entries=feed.config(raw),endpoint=feed.select(entries,{name:market,type:'shop'},'KR');if(!endpoint)return [];
 const spec=parsed[entries.indexOf(endpoint)],extra=spec.page_urls??[];
 if(!Array.isArray(extra)||extra.length>3)throw Error('invalid_quote_shards');
 const urls=[endpoint.url];for(const raw of extra){const u=new URL(raw);if(u.origin!==new URL(endpoint.url).origin||u.username||u.password||u.hash||u.href.length>2048||urls.includes(u.href))throw Error('invalid_quote_shard');urls.push(u.href);}
 return urls.map(url=>({...endpoint,url}));
}
async function read(row,market,{env=process.env,now=Date.now(),readFeed=feed.read,cache=D.cached}={}){
 const result={quote_state:'not_configured',checkout_quotes:[],quote_conflicts:0,quote_pages_configured:0,quote_pages_observed:0,quote_pages_failed:0};
 if(!eligible(row)||!channels.includes(market))return {...result,quote_state:'identity_or_market_ineligible'};
 let entries;try{entries=quoteEntries(env.DCENTER_APPROVED_RETAIL_QUOTE_FEEDS,market);}catch{return {...result,quote_state:'quote_configuration_error'};}
 if(!entries.length)return result;
 const reads=await Promise.allSettled(entries.map(e=>Promise.resolve().then(()=>cache('retail-quote320|'+market+'|'+e.url,60000,()=>readFeed(e)))));
 const data=reads.filter(x=>x.status==='fulfilled'&&Array.isArray(x.value)&&x.value.length<=500),coverage={quote_pages_configured:entries.length,quote_pages_observed:data.length,quote_pages_failed:entries.length-data.length};
 // Do not select a false lowest checkout quote if an approved shard was unavailable.
 if(data.length!==entries.length)return {...result,...coverage,quote_state:data.length?'quote_partial_read':reads.some(x=>x.status==='fulfilled')?'quote_schema_invalid':'quote_provider_unavailable'};
 const good=new Map(),conflicts=new Set();for(const x of data.flatMap(r=>r.value)){const q=quote(row,x,market,now);if(!q)continue;const old=good.get(q.key);if(old&&(old.total!==q.total||old.price!==q.price||old.shipping!==q.shipping)){conflicts.add(q.key);continue;}if(!old||Date.parse(q.at)>Date.parse(old.at))good.set(q.key,q);}for(const k of conflicts)good.delete(k);
 const quotes=[...good.values()].sort((a,b)=>a.total-b.total||a.key.localeCompare(b.key)).slice(0,10);
 return {...coverage,quote_state:quotes.length?'approved_feed_quote_candidates':conflicts.size?'quote_conflict':'no_comparable_quote',checkout_quotes:quotes,quote_conflicts:conflicts.size};
}
// Explicitly approved product sites only, using the existing DNS/TLS/read-size guarded collector.
// Live HTML price still is not a checkout total: no logged-in session or payment action.
const Site=require('./distribution-center-site-collection');
const dayEnd=v=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return Date.parse(v);const t=Date.parse(v+'T23:59:59.999+09:00');return Number.isFinite(t)&&new Date(t+9*3600000).toISOString().slice(0,10)===v?t:NaN;};
function offerExpiry(o,now){return Math.min(now+FRESH,...[o?.priceValidUntil,o?.validThrough].filter(v=>v!==undefined).map(dayEnd));}
function pageOfferTerms(o,now){
 if(o.priceValidUntil!==undefined){const t=dayEnd(o.priceValidUntil);if(!Number.isFinite(t)||t<now)return false;}
 if(o.validFrom!==undefined){const t=Date.parse(o.validFrom);if(!Number.isFinite(t)||t>now)return false;}
 if(o.validThrough!==undefined){const t=dayEnd(o.validThrough);if(!Number.isFinite(t)||t<now)return false;}
 if(o.eligibleQuantity!==undefined){const q=o.eligibleQuantity;if(!q||typeof q!=='object'||Array.isArray(q)||q.unitCode&&q.unitCode!=='C62'||q.minValue!==undefined&&(!Number.isSafeInteger(q.minValue)||q.minValue>1||q.minValue<0)||q.maxValue!==undefined&&(!Number.isSafeInteger(q.maxValue)||q.maxValue<1)||q.value!==undefined&&q.value!==1||q.minValue===undefined&&q.maxValue===undefined&&q.value===undefined)return false;}
 if(o.eligibleCustomerType!==undefined||o.validForMemberTier!==undefined||o.eligibleTransactionVolume!==undefined||o.priceSpecification!==undefined)return false;
 return true;
}
function pageOffer(row,market,url,html,now){if(!eligible(row)||!channels.includes(market)||!canonicalProduct(url,market))return null;const key=canonicalProduct(url,market),r=row.record;const link=v=>{try{return canonicalProduct(new URL(typeof v==='object'?v['@id']:v,url).href,market);}catch{return '';}};let found=[];try{for(const block of Site.blocks(html)){let parsed;try{parsed=JSON.parse(block);}catch{continue;}for(const p of D.structuredProducts(parsed)){if(!p.url||link(p.url)!==key)continue;found.push(p);}}}catch{return null;}if(found.length!==1)return null;const p=found[0],identity=pageIdentity(r,p);if(!identity)return null;const a=[].concat(p.offers||[]);if(a.length!==1||!a[0]||a[0]['@type']!=='Offer'&&a[0]['@type']!=='https://schema.org/Offer')return null;const o=a[0];if(o.url&&link(o.url)!==key||o.priceCurrency!=='KRW'||o.itemCondition!=='https://schema.org/NewCondition'||o.availability!=='https://schema.org/InStock')return null;if(!pageOfferTerms(o,now))return null;const parsed=D.price(o.price,o.priceCurrency);if(!parsed||!money(parsed.value,1))return null;const expires=offerExpiry(o,now);return {key,market,url,price:parsed.value,currency:'KRW',checked_at:new Date(now).toISOString(),expires_at:new Date(expires).toISOString(),shipping:null,checkout_total:null,source:'approved_live_product_page',identity};}
// Explicit operator-supplied matching URLs; independent of search index availability.
// A mapping is a lead, never a verified price. The approved site and actual product markup
// must still independently match the captured brand, model and title.
function mappedPages(row,market,env=process.env){
 const result={state:'not_configured',urls:[]};if(!env.DCENTER_APPROVED_RETAIL_PRODUCT_MAP)return result;
 try{const raw=JSON.parse(env.DCENTER_APPROVED_RETAIL_PRODUCT_MAP);if(!Array.isArray(raw)||raw.length>500)throw Error('invalid');
 const by=new Set();for(const x of raw){if(!x||x.permission_confirmed!==true||x.country!=='KR'||!channels.includes(x.market)||!['brand','model','title'].every(k=>typeof x[k]==='string'&&x[k].length<=300&&norm(x[k]))||!canonicalProduct(x.url,x.market))throw Error('invalid');if(x.market===market&&['brand','model','title'].every(k=>norm(x[k])===norm(row.record[k])))by.add(new URL(x.url).href);}
 return {state:by.size?'matching_mapping':'no_matching_mapping',urls:[...by]};}catch{return {state:'mapping_configuration_error',urls:[]};}
}
async function livePages(row,market,offers,{env=process.env,now=Date.now(),readPage=Site.readPage,clock=Date.now}={}){const out={page_state:'site_not_configured',page_observations:[]};if(!eligible(row)||!channels.includes(market))return {...out,page_state:'identity_or_market_ineligible'};let entries;try{entries=Site.config(env.DCENTER_APPROVED_PRODUCT_SITES||'[]');}catch{return {...out,page_state:'site_configuration_error'};}const approved=entries.filter(x=>x.type==='shop'&&norm(x.name)===market&&x.countries.includes('KR'));const mapping=mappedPages(row,market,env);out.mapping_state=mapping.state;out.mapped_candidate_count=mapping.urls.length;out.mapped_approved_count=0;if(!approved.length)return out;const targets=[]; // Independently usable, explicitly approved original product URL when the search index is unavailable.
 const original=row.record.source_url;const candidates=[...mapping.urls.map(url=>({url,identity:'page_identity_unconfirmed',mapped:true})),...(canonicalProduct(original,market)?[{url:original,identity:'page_identity_unconfirmed'}]:[]),...(Array.isArray(offers)?offers:[])];
 for(const o of candidates){if(!['brand_model_candidate_only','gtin_candidate_only','page_identity_unconfirmed'].includes(o.identity)||!canonicalProduct(o.url,market))continue;const e=approved.find(x=>x.host===new URL(o.url).hostname&&(x.pages.includes(o.url)||x.prefixes.some(p=>new URL(o.url).pathname.startsWith(p)))&&Site.allowed(x,o.url,true)===o.url);if(e&&!targets.some(t=>canonicalProduct(t.url,market)===canonicalProduct(o.url,market))){targets.push({e,url:o.url});if(o.mapped)out.mapped_approved_count++;}if(targets.length>=2)break;}if(!targets.length)return {...out,page_state:'no_approved_candidate_path'};const deadline=clock()+4000,reads=await Promise.allSettled(targets.map(async t=>pageOffer(row,market,t.url,await readPage(t.e,t.url,deadline),now)));const observations=reads.flatMap(x=>x.status==='fulfilled'&&x.value?[x.value]:[]);return {...out,page_state:observations.length?'live_display_price_only':reads.every(x=>x.status==='rejected')?'site_unavailable':'page_terms_or_identity_unconfirmed',page_observations:observations};}
// Direct operator-provided lead: only a deployment-approved retail product path may be read.
// No index, AI, checkout, feed, credentials or write operation; page price is display evidence only.
async function directPage(row,raw,{env=process.env,now=Date.now(),readPage=Site.readPage,clock=Date.now}={}){
 const base={schema:'igdc.direct-retail-review/1',id:row?.id,country:row?.country,revision:row?.revision,source:row?.record?.source_url,market:null,checked_at:new Date(now).toISOString(),read_only:true,publish_allowed:false,order_allowed:false,payment_allowed:false,benchmark:null,state:'identity_or_market_ineligible',offers:[],page_observations:[],checkout_quotes:[],search_attempts:[],live_search_performed:false};
 if(!eligible(row)||typeof raw!=='string'||raw.length>2048)return base;
 const matches=channels.filter(m=>canonicalProduct(raw,m));if(matches.length!==1)return {...base,state:'invalid_product_address'};
 const market=matches[0],url=new URL(raw).href,out={...base,market};
 let entries;try{entries=Site.config(env.DCENTER_APPROVED_PRODUCT_SITES||'[]');}catch{return {...out,state:'site_configuration_error'};}
 const entry=entries.find(x=>x.type==='shop'&&norm(x.name)===market&&x.countries.includes('KR')&&x.host===new URL(url).hostname);
 if(!entry)return {...out,state:'site_not_configured'};
 // A generic discovery rule is not approval to fetch an arbitrary operator-pasted URL.
 if(!(entry.pages.includes(url)||entry.prefixes.some(p=>new URL(url).pathname.startsWith(p)))||Site.allowed(entry,url,true)!==url)return {...out,state:'no_approved_candidate_path'};
 try{const o=pageOffer(row,market,url,await readPage(entry,url,clock()+4000),now);return {...out,state:o?'live_display_price_only':'page_terms_or_identity_unconfirmed',page_observations:o?[o]:[]};}catch{return {...out,state:'site_unavailable'};}
}
module.exports={directPage,pageOfferTerms,offerExpiry,eligible,quote,read,canonicalProduct,pageOffer,livePages,mappedPages,pageIdentity,quoteEntries};
