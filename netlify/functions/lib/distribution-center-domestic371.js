'use strict';
// Domestic procurement discovery: approved supplier feeds only, bounded, read-only.
// Catalog observations are not verified cost, stock, contracts or authorization to sell.
const F=require('./distribution-center-feed');
const D=require('./distribution-center-discovery');
const Strategy=require('./distribution-center-price-strategy353');
const Profile=require('../../../distribution-center/source-profile-core');
const R=require('../../../distribution-center/research-core');
const O=require('../../../distribution-center/supplier172-core');
const crypto=require('node:crypto');
const norm=x=>typeof x==='string'?x.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '):'';
const text=(x,n=150)=>typeof x==='string'?x.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,n):'';
const money=(x,min=0)=>Number.isSafeInteger(x)&&x>=min&&x<=1e9?x:null;
const safeLink=x=>{try{const u=new URL(x);if(!D.url(u.href)||u.search||u.hash)return null;return u.origin+u.pathname;}catch{return null;}};
const paymentModes=new Set(['supplier_direct','split','postpay','prepay']);
function candidate(row,x,endpoint,now){
 if(!row||!x||typeof x!=='object'||!endpoint)return null;const r=row.record||{},p=Strategy.plan(r),d=x.details||{},brand=Profile.brandKey(norm(r.brand)),other=Profile.brandKey(norm(x.brand)),g=R.gtin(x.gtin||d.gtin||d.barcode),m=norm(x.model||d.model||d.mpn);
 if(!x||!norm(x.supplier)||norm(x.supplier)!==norm(endpoint.name)||!brand||brand!==other||!norm(x.title))return null;
 if((p.gtin&&g&&p.gtin!==g)||((p.model||p.model_hint)&&m&&norm(p.model||p.model_hint)!==m))return null;
 const identity=p.gtin&&g===p.gtin?'gtin_candidate':p.model&&m===norm(p.model)?'model_candidate':p.model_hint&&m===norm(p.model_hint)?'url_model_hint_candidate':norm(r.title)===norm(x.title)?'title_candidate':null;
 if(!identity)return null;
 const local=x.stock_country==='KR'&&x.dispatch_country==='KR',foreign=[x.stock_country,x.dispatch_country].some(v=>typeof v==='string'&&/^[A-Z]{2}$/.test(v)&&v!=='KR');
 const payment=paymentModes.has(x.payment_mode)?x.payment_mode:null;
 const when=Date.parse(x.observed_at),fresh=Number.isFinite(when)&&when<=now&&now-when<=86400000;
 const cost=x.currency==='KRW'?money(x.cost,1):null,shipping=x.currency==='KRW'?money(x.shipping):null,stock=money(x.stock),moq=money(x.moq,1);
 const reasons=['supplier_contract_unverified','option_identity_unverified','catalog_price_not_confirmed'];
 if(!local)reasons.push(foreign?'foreign_stock_or_dispatch':'domestic_stock_or_dispatch_unconfirmed');
 if(!fresh)reasons.push('observation_time_unconfirmed_or_stale');
 if(stock===null||stock===0)reasons.push('stock_unconfirmed_or_empty');
 if(moq!==1)reasons.push('single_unit_unconfirmed');
 if(cost===null||shipping===null)reasons.push('price_or_shipping_unconfirmed');
 if(payment==='prepay')reasons.push('prepayment_required');else reasons.push('cashflow_contract_unverified');
 return {supplier:text(endpoint.name),title:text(x.title,150),brand:text(x.brand),model:text(x.model||d.model||d.mpn,80),identity,source:safeLink(x.source_ref),cost,shipping,stock,moq,currency:x.currency==='KRW'?'KRW':null,stock_country:local?'KR':null,dispatch_country:local?'KR':null,domestic_state:local?'reported_domestic':foreign?'foreign_excluded':'unconfirmed',payment_mode:payment,observed_at:fresh?new Date(when).toISOString():null,verified:false,eligible_for_sale:false,reasons};
}
function compareCandidates(a,b){const rank=c=>c.domestic_state==='reported_domestic'&&['postpay','split','supplier_direct'].includes(c.payment_mode)&&c.moq===1&&c.stock>0&&c.observed_at&&c.cost!==null&&c.shipping!==null&&c.identity!=='title_candidate'?0:c.domestic_state==='reported_domestic'?1:2;const landed=c=>c.cost!==null&&c.shipping!==null?c.cost+c.shipping:Infinity;return rank(a)-rank(b)||landed(a)-landed(b)||a.supplier.localeCompare(b.supplier)||a.title.localeCompare(b.title);}
async function read(row,{env=process.env,now=Date.now(),readFeed=F.read,cache=D.cached,offset=0}={}){
 const base={id:row.id,country:row.country,revision:row.revision,read_only:true,checked_at:new Date(now).toISOString(),state:'not_configured',feeds:[],candidates:[],more:false,next:null,publish_allowed:false,order_allowed:false,payment_allowed:false};
 if(row.country!=='KR'||row.pinned||row.record?.identity_review||row.record?.variant_conflict)return {...base,state:'scope_or_identity_hold'};
 if(!Number.isSafeInteger(offset)||offset<0||offset>500||offset%4!==0)return {...base,state:'invalid_offset'};
 let entries;try{entries=F.config(env.DCENTER_APPROVED_FEEDS).filter(e=>['supplier','manufacturer'].includes(e.type)&&e.countries.includes('KR')&&!O.bySource(e));}catch{return {...base,state:'configuration_error'};}
 if(!entries.length)return base;
 const list=entries.slice(offset,offset+4),candidates=[],feeds=[];
 await Promise.all(list.map(async e=>{try{const key=crypto.createHash('sha256').update(JSON.stringify([e.url,e.type,e.name])).digest('hex');const rows=await cache('domestic371|'+key,60000,()=>readFeed(e));if(!Array.isArray(rows)||rows.length>500)throw Error('invalid_feed');const matches=rows.map(x=>x&&typeof x==='object'?candidate(row,x,e,now):null).filter(Boolean);const counts={supplier:text(e.name),state:'observed',rows:rows.length,candidates:matches.length,foreign_excluded:matches.filter(x=>x.domestic_state==='foreign_excluded').length};feeds.push(counts);candidates.push(...matches.filter(x=>x.domestic_state!=='foreign_excluded').sort(compareCandidates).slice(0,20));}catch{feeds.push({supplier:text(e.name),state:'unavailable',rows:0,candidates:0,foreign_excluded:0});}}));
 const order=(a,b)=>a.supplier.localeCompare(b.supplier)||(a.title||'').localeCompare(b.title||'');feeds.sort(order);candidates.sort(compareCandidates);
 const more=offset+4<entries.length;return {...base,state:feeds.some(x=>x.state==='observed')?'review_only':'unavailable',feeds,candidates:candidates.slice(0,40),more,next:more?offset+4:null,total_feeds:entries.length,truncated:candidates.length>40||feeds.some(x=>x.candidates>20)};
}
// Supplier-first discovery, independent of a previously captured retail product.
// Only locally stocked, supplier-reported non-prepay candidates; never a trade authorization.
async function browse({feed_index=0,offset=0}={}, {env=process.env,now=Date.now(),readFeed=F.read,cache=D.cached}={}){
 const base={country:'KR',read_only:true,publish_allowed:false,order_allowed:false,payment_allowed:false,checked_at:new Date(now).toISOString(),state:'not_configured',feed_index,offset,total_feeds:0,supplier:null,rows:[],rejections:{},next:null};
 if(!Number.isSafeInteger(feed_index)||feed_index<0||feed_index>=500||!Number.isSafeInteger(offset)||offset<0||offset>=500||offset%40!==0)return {...base,state:'invalid_cursor'};
 let entries;try{entries=F.config(env.DCENTER_APPROVED_FEEDS).filter(e=>['supplier','manufacturer'].includes(e.type)&&e.countries.includes('KR')&&!O.bySource(e));}catch{return {...base,state:'configuration_error'};}
 base.total_feeds=entries.length;if(!entries.length)return base;const e=entries[feed_index];if(!e)return {...base,state:'invalid_cursor'};base.supplier=text(e.name);const nextFeed=feed_index+1<entries.length?{feed_index:feed_index+1,offset:0}:null;
 try{const key=crypto.createHash('sha256').update(JSON.stringify([e.url,e.type,e.name])).digest('hex');const items=await cache('domestic371|'+key,60000,()=>readFeed(e));if(!Array.isArray(items)||items.length>500)throw Error('invalid_feed');const good=[],seen=new Map(),conflicts=new Set(),reject=k=>base.rejections[k]=(base.rejections[k]||0)+1;
 for(const x of items){if(!x||typeof x!=='object'||norm(x.supplier)!==norm(e.name)||!norm(x.title)||!norm(x.brand)){reject('supplier_identity_unconfirmed');continue;}if(x.stock_country!=='KR'||x.dispatch_country!=='KR'){reject('domestic_stock_or_dispatch_unconfirmed');continue;}if(!['supplier_direct','split','postpay'].includes(x.payment_mode)){reject('zero_payment_mode_unconfirmed');continue;}const model=text(x.model||x.details?.model||x.details?.mpn,80),gtin=R.gtin(x.gtin||x.details?.gtin||x.details?.barcode),url=safeLink(x.source_ref);if((!model&&!gtin)||!url){reject('product_identity_unconfirmed');continue;}const at=Date.parse(x.observed_at);if(!Number.isFinite(at)||at>now||now-at>86400000||x.currency!=='KRW'||money(x.cost,1)===null||money(x.shipping)===null||money(x.stock,1)===null||x.moq!==1){reject('price_stock_or_unit_unconfirmed');continue;}
 const row={supplier:base.supplier,title:text(x.title),brand:text(x.brand),model,gtin:gtin||null,source:url,cost:x.cost,shipping:x.shipping,stock:x.stock,moq:1,currency:'KRW',payment_mode:x.payment_mode,observed_at:new Date(at).toISOString(),identity:'supplier_catalog_identity_only',verified:false,eligible_for_sale:false};const id=JSON.stringify([url,norm(row.model),row.gtin,norm(row.title)]);if(seen.has(id)&&JSON.stringify(seen.get(id))!==JSON.stringify(row))conflicts.add(id);if(!seen.has(id))seen.set(id,row);}
 for(const [id,row] of seen){if(conflicts.has(id)){reject('conflicting_supplier_offer');continue;}good.push(row);}good.sort((a,b)=>(a.cost+a.shipping)-(b.cost+b.shipping)||a.source.localeCompare(b.source)||a.title.localeCompare(b.title));return {...base,state:'review_only',rows:good.slice(offset,offset+40),total_candidates:good.length,total_rows:items.length,next:offset+40<good.length?{feed_index,offset:offset+40}:nextFeed};
 }catch{return {...base,state:'unavailable',next:nextFeed};}
}
module.exports={read,candidate,browse,compareCandidates};
