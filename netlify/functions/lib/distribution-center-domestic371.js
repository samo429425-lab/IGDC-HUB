'use strict';
// Domestic procurement discovery: approved supplier feeds only, bounded, read-only.
// Catalog observations are not verified cost, stock, contracts or authorization to sell.
const F=require('./distribution-center-feed');
const D=require('./distribution-center-discovery');
const Strategy=require('./distribution-center-price-strategy353');
const Price=require('../../../distribution-center/price253-core');
const Profile=require('../../../distribution-center/source-profile-core');
const R=require('../../../distribution-center/research-core');
const O=require('../../../distribution-center/supplier172-core');
const Directory=require('./distribution-center-supplier406');
const Search=require('./distribution-center-supplier-search583');
const Index=require('./distribution-center-public-index586');
const Identity=require('./distribution-center-identity587');
const Variant=require('./distribution-center-variant595');
const Group=require('../../../distribution-center/management-group103');
const crypto=require('node:crypto');
const norm=x=>typeof x==='string'?x.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '):'';
const text=(x,n=150)=>typeof x==='string'?x.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,n):'';
const money=(x,min=0)=>Number.isSafeInteger(x)&&x>=min&&x<=1e9?x:null;
const safeLink=x=>{try{const u=new URL(x);if(!D.url(u.href)||u.search||u.hash)return null;return u.origin+u.pathname;}catch{return null;}};
const feedKey=e=>crypto.createHash('sha256').update(JSON.stringify([e.url,e.type,e.name])).digest('hex');
// Changing supplier due-diligence configuration invalidates earlier pages too. Only a digest leaves the server.
const snapshotKey=(entries,env)=>crypto.createHash('sha256').update(JSON.stringify([entries.map(feedKey),env.DCENTER_PUBLIC_SUPPLIER_DIRECTORY||'[]'])).digest('hex');
// Compare only explicitly stated sizes with the same unit. A missing option stays unverified.
function explicitSize(title){const m=/(?:^|[\s,–—-])(?:size|사이즈)\s*[:=]?\s*(\d{1,3}(?:\.\d{1,2})?)(?:\s*(mm|cm|us|uk|eu))?(?=$|[\s,–—-])/i.exec(title||'');return m?{value:Number(m[1]),unit:(m[2]||'unspecified').toLowerCase()}:null;}
// Only unambiguous explicit quantities are compared; absence or multiple distinct values are not proof.
function quantities(title){const values=new Map();for(const m of String(title||'').normalize('NFKC').matchAll(/(?:^|[^\p{L}\p{N}])([0-9]{1,7}(?:\.[0-9]{1,3})?)\s*(ml|kg|mg|g|l|개입|입|개|팩|병|매)(?![\p{L}\p{N}])/giu)){const unit=m[2].toLowerCase();const kind=['ml','l'].includes(unit)?'volume':['mg','g','kg'].includes(unit)?'mass':['개입','입','개'].includes(unit)?'count':unit;const value=Math.round(Number(m[1])*({l:1000,kg:1000,mg:0.001}[unit]??1)*1000)/1000;if(value>0){if(!values.has(kind))values.set(kind,new Set());values.get(kind).add(value);}}return values;}
function optionConflict(a,b){const x=explicitSize(a),y=explicitSize(b);if(x&&y&&x.unit===y.unit&&x.value!==y.value)return true;const aa=quantities(a),bb=quantities(b);for(const [kind,values] of aa){const other=bb.get(kind);if(values.size===1&&other?.size===1&&[...values][0]!==[...other][0])return true;}return false;}
// Compare raw supplier assertions before selecting a payment lane. Otherwise an
// out-of-stock or prepayment duplicate could disappear from the zero-capital view.
const digest=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
function rawIdentity(x,endpoint){if(!x||typeof x!=='object'||norm(x.supplier)!==norm(endpoint.name))return null;const url=safeLink(x.source_ref);if(!url||!D.sameHost(url,endpoint.url))return null;const g=[x.gtin,x.details?.gtin,x.details?.barcode,x.catalog155?.gtin].map(v=>R.gtin(typeof v==='string'?v.trim():null)).find(Boolean)||null;const item=g?['gtin',g]:['model_title',norm(x.model||x.details?.model||x.details?.mpn),norm(x.title)];return digest([norm(x.supplier),url,Profile.brandKey(norm(x.brand)),item,Number.isSafeInteger(x.moq)&&x.moq>1&&x.quote_quantity===x.moq&&['unit','lot'].includes(x.cost_basis)&&['unit','order'].includes(x.shipping_basis)?x.moq:null]);}
function rawOffers(rows,endpoint){
 const by=new Map(),bad=new Set(),unmatched=[];
 for(const x of rows){if(!x||typeof x!=='object'||norm(x.supplier)!==norm(endpoint.name)){unmatched.push(x);continue;}
  const url=safeLink(x.source_ref);if(!url||!D.sameHost(url,endpoint.url)){unmatched.push(x);continue;}
  const key=rawIdentity(x,endpoint);
  const facts=JSON.stringify([Identity.inspect(x).state,Variant.facts(x),norm(x.title),x.cost,x.shipping,x.stock,x.moq,x.currency,x.stock_country,x.dispatch_country,x.payment_mode,x.observed_at,x.cost_basis,x.shipping_basis,x.quote_quantity,x.price_valid_until,x.valid_from]);
  if(by.has(key)){if(by.get(key).facts!==facts)bad.add(key);}else by.set(key,{x,facts});
 }
 return {rows:[...unmatched,...[...by].filter(([k])=>!bad.has(k)).map(([,v])=>v.x)],conflicts:bad.size,evidence:[...by].map(([key,v])=>({key,signature:bad.has(key)?null:digest(v.facts)}))};
}
// A bulk quote is comparable only at its explicitly stated order quantity.
// Do not divide a lot price or shipping fee without an explicit pricing basis.
function bulkQuote(x,now){
 if(!Price.quoteTerms(x,now))return null;
 if(x?.payment_mode!=='prepay'||x.currency!=='KRW'||x.stock_country!=='KR'||x.dispatch_country!=='KR'||!Number.isSafeInteger(x.moq)||x.moq<2||x.moq>100000||x.quote_quantity!==x.moq||!Number.isSafeInteger(x.stock)||x.stock<x.moq)return null;
 const at=Date.parse(x.observed_at);if(!Number.isFinite(at)||at>now||now-at>86400000||money(x.cost,1)===null||money(x.shipping)===null||!['unit','lot'].includes(x.cost_basis)||!['unit','order'].includes(x.shipping_basis))return null;
 const total=x.cost*(x.cost_basis==='unit'?x.moq:1)+x.shipping*(x.shipping_basis==='unit'?x.moq:1);if(!Number.isSafeInteger(total)||total<1||total>1e12)return null;
 return {quantity:x.moq,total,cost_basis:x.cost_basis,shipping_basis:x.shipping_basis,currency:'KRW',average_unit_cost:Math.ceil(total/x.moq),verified:false};
}
// Legacy one-unit feeds remain supported. Explicit contradictory quantity/basis
// or expiry must never be treated as a current one-unit purchase price.
function unitQuoteConflict(x,now){
 return x.moq===1?!Price.singleQuoteTerms(x,now):!Price.quoteTerms(x,now);
}
const paymentModes=new Set(['supplier_direct','split','postpay','prepay']);
function quoteDates(x,now){return {quote_terms_valid:!unitQuoteConflict(x,now),price_valid_until:x.price_valid_until==null?null:Number.isFinite(Date.parse(x.price_valid_until))?new Date(x.price_valid_until).toISOString():null,valid_from:x.valid_from==null?null:Number.isFinite(Date.parse(x.valid_from))?new Date(x.valid_from).toISOString():null};}
function candidate(row,x,endpoint,now){
 if(!row||!x||typeof x!=='object'||!endpoint)return null;const r=row.record||{},p=Strategy.plan(r),d=x.details||{},brand=Profile.brandKey(norm(r.brand)),other=Profile.brandKey(norm(x.brand)),g=Identity.inspect(x).gtin,recordGtin=Identity.inspect(r).gtin,m=norm(x.model||d.model||d.mpn);
 if(!x||!norm(x.supplier)||norm(x.supplier)!==norm(endpoint.name)||!brand||brand!==other||!norm(x.title))return null;
 if(Identity.conflict(r,x)||Variant.conflict(r,x)||optionConflict(r.title,x.title))return null;
 if((recordGtin&&g&&recordGtin!==g)||((p.model||p.model_hint)&&m&&norm(p.model||p.model_hint)!==m))return null;
 const identity=recordGtin&&g===recordGtin?'gtin_candidate':p.model&&m===norm(p.model)?'model_candidate':p.model_hint&&m===norm(p.model_hint)?'url_model_hint_candidate':norm(r.title)===norm(x.title)?'title_candidate':null;
 if(!identity)return null;
 const local=x.stock_country==='KR'&&x.dispatch_country==='KR',foreign=[x.stock_country,x.dispatch_country].some(v=>typeof v==='string'&&/^[A-Z]{2}$/.test(v)&&v!=='KR');
 const payment=paymentModes.has(x.payment_mode)?x.payment_mode:null;
 const when=Date.parse(x.observed_at),fresh=Number.isFinite(when)&&when<=now&&now-when<=86400000;
 const quoteConflict=unitQuoteConflict(x,now);const cost=x.currency==='KRW'&&!quoteConflict?money(x.cost,1):null,shipping=x.currency==='KRW'&&!quoteConflict?money(x.shipping):null,stock=money(x.stock),moq=money(x.moq,1);
 const reasons=['supplier_contract_unverified','option_identity_unverified','catalog_price_not_confirmed'];
 if(!local)reasons.push(foreign?'foreign_stock_or_dispatch':'domestic_stock_or_dispatch_unconfirmed');
 if(!fresh)reasons.push('observation_time_unconfirmed_or_stale');
 if(stock===null||stock===0)reasons.push('stock_unconfirmed_or_empty');
 if(moq!==1)reasons.push('single_unit_unconfirmed');if(quoteConflict)reasons.push('unit_quote_quantity_basis_or_expiry_conflict');
 if(cost===null||shipping===null)reasons.push('price_or_shipping_unconfirmed');
 if(payment==='prepay')reasons.push('prepayment_required');else reasons.push('cashflow_contract_unverified');
 return {supplier:text(endpoint.name),source_type:endpoint.type==='manufacturer'?'manufacturer_feed':'supplier_feed',price_kind:'catalog_observation_only',manufacturing_cost:null,title:text(x.title,150),brand:text(x.brand),model:text(x.model||d.model||d.mpn,80),identity,offer_hash:rawIdentity(x,endpoint),source:D.sameHost(x.source_ref,endpoint.url)?safeLink(x.source_ref):null,cost,shipping,stock,moq,currency:x.currency==='KRW'?'KRW':null,stock_country:local?'KR':null,dispatch_country:local?'KR':null,domestic_state:local?'reported_domestic':foreign?'foreign_excluded':'unconfirmed',payment_mode:payment,...quoteDates(x,now),bulk_quote:bulkQuote(x,now),observed_at:fresh?new Date(when).toISOString():null,verified:false,eligible_for_sale:false,reasons};
}
function compareCandidates(a,b){const rank=c=>c.domestic_state==='reported_domestic'&&['postpay','split','supplier_direct'].includes(c.payment_mode)&&c.moq===1&&c.stock>0&&c.observed_at&&c.cost!==null&&c.shipping!==null&&c.identity!=='title_candidate'?0:c.domestic_state==='reported_domestic'?1:2;const landed=c=>c.cost!==null&&c.shipping!==null?c.cost+c.shipping:Infinity;return rank(a)-rank(b)||landed(a)-landed(b)||a.supplier.localeCompare(b.supplier)||a.title.localeCompare(b.title);}
function comparable(c){return c.domestic_state==='reported_domestic'&&c.moq===1&&c.stock>0&&c.observed_at&&c.identity!=='title_candidate'&&c.cost!==null&&c.shipping!==null;}
function lowestObserved(rows){const by=new Map(),bad=new Set();for(const c of rows){const key=offerKey(c);const facts=offerFacts(c);if(by.has(key)&&by.get(key).facts!==facts)bad.add(key);else if(!by.has(key))by.set(key,{c,facts});}const list=[...by].filter(([k,v])=>!bad.has(k)&&v.c.source&&comparable(v.c)&&v.c.supplier_review?.safety?.state!=='risk_hold').map(([,v])=>v.c).sort(compareAll);const best=a=>a.length?{offer_hash:a[0].offer_hash||null,supplier:a[0].supplier,cost:a[0].cost,shipping:a[0].shipping,landed:a[0].cost+a[0].shipping,source:a[0].source,payment_mode:a[0].payment_mode,quote_terms_valid:a[0].quote_terms_valid,price_valid_until:a[0].price_valid_until,valid_from:a[0].valid_from,observed_at:a[0].observed_at,supplier_review:a[0].supplier_review,verified:false}:null;return {all:best(list),prepay:best(list.filter(x=>x.payment_mode==='prepay')),zero:best(list.filter(x=>['postpay','split','supplier_direct'].includes(x.payment_mode))),compared:list.length,conflicts:bad.size,scope:'current_configured_feed_batch_only',verified:false};}
// Keep price minima for each payment class even when reviewed suppliers fill the display quota.
// Conflicting records are withheld before truncating, including duplicates outside the display set.
function offerKey(c){return c.offer_hash||JSON.stringify([norm(c.supplier),c.source,norm(c.model),norm(c.title),c.bulk_quote?.quantity??null]);}
function offerFacts(c){return JSON.stringify([c.cost,c.shipping,c.stock,c.moq,c.payment_mode,c.observed_at,c.identity,c.domestic_state,c.bulk_quote,c.supplier_review?.safety?.state??null]);}
function retainBest(rows,limit,rank,evidence=rows){
 const by=new Map(),bad=new Set();for(const c of evidence){const k=offerKey(c),f=offerFacts(c);if(by.has(k)&&by.get(k)!==f)bad.add(k);else by.set(k,f);}
 const unique=new Map();for(const c of rows){const k=offerKey(c);if(!bad.has(k)&&!unique.has(k))unique.set(k,c);}
 const clean=[...unique.values()],best=clean.filter(c=>c.source&&comparable(c)&&c.supplier_review?.safety?.state!=='risk_hold').sort(compareAll),keep=new Map();
 const reviewed=best.filter(c=>c.supplier_review?.state==='operator_review_recorded'),safetyReviewed=best.filter(c=>c.supplier_review?.safety?.state==='safety_review_recorded');for(const group of [best,best.filter(c=>c.payment_mode==='prepay'),best.filter(c=>['postpay','split','supplier_direct'].includes(c.payment_mode)),reviewed,reviewed.filter(c=>c.payment_mode==='prepay'),reviewed.filter(c=>c.payment_mode!=='prepay'),safetyReviewed,safetyReviewed.filter(c=>c.payment_mode!=='prepay'),safetyReviewed.filter(c=>c.payment_mode==='prepay')])if(group[0]&&keep.size<limit)keep.set(offerKey(group[0]),group[0]);
 const bulk=new Map();for(const c of clean){if(!c.bulk_quote||!c.source||c.identity==='title_candidate'||c.supplier_review?.safety?.state==='risk_hold')continue;const q=c.bulk_quote;const old=bulk.get(q.quantity);if(!old||q.total<old.bulk_quote.total)bulk.set(q.quantity,c);}for(const c of [...bulk.values()].sort((a,b)=>a.bulk_quote.quantity-b.bulk_quote.quantity)){if(keep.size>=limit)break;keep.set(offerKey(c),c);}
 for(const c of clean.sort(rank)){if(keep.size>=limit)break;keep.set(offerKey(c),c);}return [...keep.values()].sort(rank);
}
function compareAll(a,b){const total=c=>c.domestic_state==='reported_domestic'&&c.moq===1&&c.stock>0&&c.observed_at&&c.identity!=='title_candidate'&&c.cost!==null&&c.shipping!==null?c.cost+c.shipping:Infinity;return total(a)-total(b)||a.supplier.localeCompare(b.supplier)||a.title.localeCompare(b.title);}
// Public references complement, never replace, the approved-feed observations.
function safetyConfigValid(env){return Directory.safetyConfigValid(env);}
function referencePlan(row,mode,env,now){
 const base={schema:'igdc.supplier-research-plan/1',revision:583,country:'KR',read_only:true,purchase_allowed:false,order_allowed:false,payment_allowed:false,publish_allowed:false,trade_verified:false,price_verified:false,live_search_performed:false,rows:[]};
 if(Directory.directory('',{env,now,limit:1}).state==='configuration_error')return {...base,state:'configuration_error'};
 const r=row.record||{},declared=Group.of(row),group=Group.valid(declared)?declared:Group.classify(r.title);
 if(!Group.valid(group))return {...base,state:'classification_review_needed'};
 const model=Strategy.plan(r).model||'';
 return Search.plan({group,brand:typeof r.brand==='string'?r.brand:'',model,mode,limit:12},{now,isHeld:(name,url)=>Directory.referenceFor(name,url,{env,now}).safety?.state==='risk_hold'});
}
async function read(row,{env=process.env,now=Date.now(),readFeed=F.read,cache=D.cached,offset=0,mode="zero",expected_feed_snapshot=null,indexRead=Index.read}={}){
 const base={id:row.id,country:row.country,revision:row.revision,read_only:true,checked_at:new Date(now).toISOString(),state:'not_configured',research_mode:mode,offset,feeds:[],candidates:[],more:false,next:null,publish_allowed:false,order_allowed:false,payment_allowed:false};
 if(row.country!=='KR'||row.pinned||row.record?.identity_review||row.record?.variant_conflict||Identity.conflict(row.record,{})||Variant.conflict(row.record,{}))return {...base,state:'scope_or_identity_hold'};
 if(!['zero','all','prepay'].includes(mode)||!Number.isSafeInteger(offset)||offset<0||offset>500||offset%4!==0)return {...base,state:'invalid_offset'};
 let entries;try{entries=F.procurementEntries(env.DCENTER_APPROVED_FEEDS,'KR');}catch{return {...base,state:'configuration_error'};}
 if(!entries.length){if(offset!==0||expected_feed_snapshot!==null)return {...base,state:'feed_configuration_changed'};const reference_plan=referencePlan(row,mode,env,now);if(!safetyConfigValid(env))return {...base,state:'supplier_safety_configuration_error',reference_plan};const public_index=await indexRead(row,reference_plan,{env,now});return {...base,reference_plan,public_index};}
 if(offset>=entries.length)return {...base,state:'invalid_offset'};
 const snapshot=snapshotKey(entries,env);if(expected_feed_snapshot!==null&&expected_feed_snapshot!==snapshot)return {...base,feed_snapshot:snapshot,state:'feed_configuration_changed'};
 if(offset===0)base.reference_plan=referencePlan(row,mode,env,now);
 if(!safetyConfigValid(env))return {...base,state:'supplier_safety_configuration_error',feed_snapshot:snapshot};
 const list=entries.slice(offset,offset+4),feeds=[],allObserved=[],offerEvidence=[];const compare=mode==='zero'?compareCandidates:compareAll;const rank=(a,b)=>Number(a.supplier_review?.safety?.state==='risk_hold')-Number(b.supplier_review?.safety?.state==='risk_hold')||Number(!comparable(a))-Number(!comparable(b))||Number(a.supplier_review?.state!=='operator_review_recorded')-Number(b.supplier_review?.state!=='operator_review_recorded')||compare(a,b);
 await Promise.all(list.map(async e=>{const supplierReview=Directory.referenceFor(e.name,e.url,{env,now});try{const key=crypto.createHash('sha256').update(JSON.stringify([e.url,e.type,e.name])).digest('hex');const rows=await cache('domestic371|'+key,60000,()=>readFeed(e));if(!Array.isArray(rows)||rows.length>500)throw Error('invalid_feed');const projected=new Map();for(const x of rows){const c=candidate(row,x,e,now);if(c)projected.set(x,c);}const matching=rows.filter(x=>projected.has(x));const matchedKeys=new Set(matching.map(x=>rawIdentity(x,e)).filter(Boolean));const clean=rawOffers(rows.filter(x=>projected.has(x)||matchedKeys.has(rawIdentity(x,e))),e);offerEvidence.push(...clean.evidence);const matches=clean.rows.map(x=>projected.get(x)).filter(Boolean);const counts={feed_key:feedKey(e),supplier:text(e.name),shard:e.shard,shard_count:e.shard_count,state:'observed',supplier_safety_state:supplierReview.safety?.state,rows:rows.length,candidates:matches.length,foreign_excluded:matching.filter(x=>projected.get(x).domestic_state==='foreign_excluded').length,conflicting_records:clean.conflicts};feeds.push(counts);const selected=matches.filter(x=>x.domestic_state!=='foreign_excluded'&&(mode==='all'&&paymentModes.has(x.payment_mode)||mode==='prepay'&&x.payment_mode==='prepay'||mode==='zero'&&['postpay','split','supplier_direct'].includes(x.payment_mode))).map(x=>({...x,supplier_review:supplierReview}));allObserved.push(...selected);}catch{feeds.push({feed_key:feedKey(e),supplier:text(e.name),shard:e.shard,shard_count:e.shard_count,state:'unavailable',supplier_safety_state:supplierReview.safety?.state,rows:0,candidates:0,foreign_excluded:0});}}));
 const order=(a,b)=>a.supplier.localeCompare(b.supplier)||(a.title||'').localeCompare(b.title||'');feeds.sort(order);const evidenceMap=new Map();for(const e of offerEvidence){if(!e.signature||evidenceMap.has(e.key)&&evidenceMap.get(e.key)!==e.signature)evidenceMap.set(e.key,null);else evidenceMap.set(e.key,e.signature);}const held=new Set(feeds.filter(f=>f.supplier_safety_state==='risk_hold').map(f=>norm(f.supplier)));const usable=allObserved.filter(c=>!c.offer_hash||evidenceMap.get(c.offer_hash)!==null).map(c=>held.has(norm(c.supplier))&&c.supplier_review?.safety?.state!=='risk_hold'?{...c,supplier_review:{...c.supplier_review,safety:{state:'risk_hold',reasons:['same_supplier_name_risk_review_required'],independently_verified:false,contract_verified:false,purchase_allowed:false,publish_allowed:false}}}:c);const candidates=retainBest(usable,Math.min(40,list.length*20),rank);
 const more=offset+4<entries.length;const lowest=lowestObserved(usable);lowest.conflicts+=[...evidenceMap.values()].filter(v=>v===null).length;return {...base,feed_snapshot:snapshot,offer_evidence:[...evidenceMap].map(([key,signature])=>({key,signature})),lowest_observed:lowest,state:feeds.some(x=>x.state==='observed')?'review_only':'unavailable',feeds,candidates,more,next:more?offset+4:null,total_feeds:entries.length,research_mode:mode,truncated:allObserved.length>Math.min(40,list.length*20)};
}
// Supplier-first discovery, independent of a previously captured retail product.
// Only locally stocked, supplier-reported non-prepay candidates; never a trade authorization.
async function browse({feed_index=0,offset=0,mode="zero",expected_feed_snapshot=null,expected_page_snapshot=null}={}, {env=process.env,now=Date.now(),readFeed=F.read,cache=D.cached}={}){
 const base={country:'KR',read_only:true,publish_allowed:false,order_allowed:false,payment_allowed:false,checked_at:new Date(now).toISOString(),state:'not_configured',research_mode:mode,feed_index,offset,total_feeds:0,supplier:null,rows:[],rejections:{},next:null};
 if(!['zero','prepay','all'].includes(mode)||!Number.isSafeInteger(feed_index)||feed_index<0||feed_index>=500||!Number.isSafeInteger(offset)||offset<0||offset>=500||offset%40!==0)return {...base,state:'invalid_cursor'};
 let entries;try{entries=F.procurementEntries(env.DCENTER_APPROVED_FEEDS,'KR');}catch{return {...base,state:'configuration_error'};}
 base.total_feeds=entries.length;if(!entries.length)return safetyConfigValid(env)?base:{...base,state:'supplier_safety_configuration_error'};base.feed_snapshot=snapshotKey(entries,env);if(expected_feed_snapshot!==null&&expected_feed_snapshot!==base.feed_snapshot)return {...base,state:'feed_configuration_changed'};if(!safetyConfigValid(env))return {...base,state:'supplier_safety_configuration_error'};const e=entries[feed_index];if(!e)return {...base,state:'invalid_cursor'};base.supplier=text(e.name);base.shard=e.shard;base.shard_count=e.shard_count;const nextFeed=feed_index+1<entries.length?{feed_index:feed_index+1,offset:0}:null;
 const supplierReview=Directory.referenceFor(e.name,e.url,{env,now});if(supplierReview.safety?.state==='risk_hold')return {...base,state:'supplier_risk_hold',rejections:{supplier_risk_hold:1},next:nextFeed};
 try{const key=crypto.createHash('sha256').update(JSON.stringify([e.url,e.type,e.name])).digest('hex');const items=await cache('domestic371|'+key,60000,()=>readFeed(e));if(!Array.isArray(items)||items.length>500)throw Error('invalid_feed');const good=[],seen=new Map(),conflicts=new Set(),reject=k=>base.rejections[k]=(base.rejections[k]||0)+1;
 const filtered=rawOffers(items,e);if(filtered.conflicts)base.rejections.conflicting_supplier_offer=filtered.conflicts;
 for(const x of filtered.rows){if(!x||typeof x!=='object'||norm(x.supplier)!==norm(e.name)||!norm(x.title)||!norm(x.brand)){reject('supplier_identity_unconfirmed');continue;}if(x.stock_country!=='KR'||x.dispatch_country!=='KR'){reject('domestic_stock_or_dispatch_unconfirmed');continue;}if(mode==='zero'&&!['supplier_direct','split','postpay'].includes(x.payment_mode)||mode==='prepay'&&x.payment_mode!=='prepay'||mode==='all'&&!paymentModes.has(x.payment_mode)){reject('zero_payment_mode_unconfirmed');continue;}if(Identity.conflict(x,{})||Variant.conflict(x,{})){reject('product_identity_conflict');continue;}const model=text(x.model||x.details?.model||x.details?.mpn,80),gtin=Identity.inspect(x).gtin,url=safeLink(x.source_ref);if((!model&&!gtin)||!url||!D.sameHost(url,e.url)){reject('product_identity_unconfirmed');continue;}const at=Date.parse(x.observed_at);if(unitQuoteConflict(x,now)||!Number.isFinite(at)||at>now||now-at>86400000||x.currency!=='KRW'||money(x.cost,1)===null||money(x.shipping)===null||money(x.stock,1)===null||!Number.isSafeInteger(x.moq)||x.stock<x.moq||x.moq<1||x.moq>100000||(mode==='zero'&&x.moq!==1)){reject('price_stock_or_unit_unconfirmed');continue;}
 const row={supplier:base.supplier,source_type:e.type==='manufacturer'?'manufacturer_feed':'supplier_feed',price_kind:'catalog_observation_only',manufacturing_cost:null,title:text(x.title),brand:text(x.brand),model,gtin:gtin||null,source:url,cost:x.cost,shipping:x.shipping,stock:x.stock,moq:x.moq,unit_comparable:x.moq===1,supplier_review:supplierReview,currency:'KRW',payment_mode:x.payment_mode,...quoteDates(x,now),bulk_quote:bulkQuote(x,now),observed_at:new Date(at).toISOString(),identity:'supplier_catalog_identity_only',verified:false,eligible_for_sale:false};const id=rawIdentity(x,e)||JSON.stringify([url,norm(row.model),row.gtin,norm(row.title)]);if(seen.has(id)&&JSON.stringify(seen.get(id))!==JSON.stringify(row))conflicts.add(id);if(!seen.has(id))seen.set(id,row);}
 for(const [id,row] of seen){if(conflicts.has(id)){reject('conflicting_supplier_offer');continue;}good.push(row);}good.sort((a,b)=>Number(!a.unit_comparable)-Number(!b.unit_comparable)||(a.cost+a.shipping)-(b.cost+b.shipping)||a.source.localeCompare(b.source)||a.title.localeCompare(b.title));const page_snapshot=crypto.createHash('sha256').update(JSON.stringify(good.map(r=>[r.source,r.model,r.gtin,r.title,r.brand,r.cost,r.shipping,r.stock,r.moq,r.payment_mode,r.observed_at,r.quote_terms_valid,r.price_valid_until,r.valid_from,r.bulk_quote,r.supplier_review]))).digest('hex');if(expected_page_snapshot!==null&&expected_page_snapshot!==page_snapshot)return {...base,state:'feed_content_changed',page_snapshot};return {...base,state:'review_only',page_snapshot,rows:good.slice(offset,offset+40),total_candidates:good.length,total_rows:items.length,next:offset+40<good.length?{feed_index,offset:offset+40}:nextFeed};
 }catch{return {...base,state:'unavailable',next:nextFeed};}
}
module.exports={read,candidate,browse,compareCandidates,compareAll,lowestObserved,retainBest,optionConflict,rawOffers,bulkQuote,safetyConfigValid};
