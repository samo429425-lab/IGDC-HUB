'use strict';
// Korean sourcing observations and demand priority; never a transaction authorization.
(function(root){
const W=typeof module==='object'&&module.exports?require('./wholesale70-core'):root.DCenterWholesale70;
const D=typeof module==='object'&&module.exports?require('./wholesale76-core'):root.DCenterWholesale76;
const P=typeof module==='object'&&module.exports?require('./wholesale72-core'):root.DCenterWholesale72;
const V=typeof module==='object'&&module.exports?require('./wholesale80-core'):root.DCenterWholesale80;
const A=typeof module==='object'&&module.exports?require('./wholesale81-core'):root.DCenterWholesale81;
const K=typeof module==='object'&&module.exports?require('./catalog155-core'):root.DCenterCatalog155;
const Benefit=typeof module==='object'&&module.exports?require('./benefit162-core'):root.DCenterBenefit162;
const flags={publish_allowed:false,order_allowed:false,payment_allowed:false};
const str=(v,n=100)=>typeof v==='string'&&v.trim()&&v.length<=n&&!/[\x00-\x1f\x7f]/.test(v)?v.trim():'';
const count=(v,min=0,max=1e9)=>W.whole(v,min,max);
function options(raw){
 if(raw===''||raw==null)return {rows:[],issues:['option_structure_unconfirmed']};
 if(typeof raw!=='string'||raw.length>50000)return {rows:[],issues:['option_format_invalid']};
 const lines=raw.trim().split(/\r?\n/),head=lines.shift(),m=/^\[([^\[\]]+)\]$/.exec(head),labels=m?m[1].split('=').map(x=>str(x,80)):[];
 if(!labels.length||labels.length>2||labels.some(x=>!x)||new Set(labels).size!==labels.length||!lines.length||lines.length>200)return {rows:[],issues:['option_header_or_count_invalid']};
 const rows=[],issues=[],seen=new Set();for(const line of lines){const parts=line.split('=');if(parts.length!==6){issues.push('option_field_count_invalid');continue;}const [a,b,p,l,base,s]=parts,values=[str(a,80),str(b,80)].slice(0,labels.length),key=JSON.stringify(values),price=count(p,1),limit=count(l),basic=count(base);if(values.some(x=>!x)||(labels.length===1&&b!=='')||seen.has(key)||price===null||limit===null||basic===null||!['0','1'].includes(s)){issues.push('option_value_invalid_or_duplicate');continue;}seen.add(key);rows.push({key,attributes:labels.map((name,i)=>({name,value:values[i]})),member_price:price,minimum_price:limit||null,basic_price:basic||null,sold_out:s==='1',stock:null});}
 return {rows,issues:[...new Set(issues)]};
}
function domesinOffer(x,expected,now=Date.now()){
 if(!/^[A-Za-z0-9_-]{1,20}$/.test(expected)||x?.icode!==expected||!str(x.iname,300))throw Error('supplier_identity_invalid');
 if(count(x.adult,0,1)!==0)throw Error('adult_status_not_eligible');
 const reasons=[],parsed=options(x.select_option),cost=count(x.price,1),delivery=count(x.delivery_type,0,3),shipping=delivery===0?count(x.delivery_amount):delivery===1?0:null;
 if(cost===null)reasons.push('member_supply_price_missing');if(shipping===null)reasons.push('shipping_requires_quote');if(count(x.status,0,3)!==0)reasons.push('not_selling');if(count(x.itype??x.i_type,0,1)!==0)reasons.push('new_condition_unverified');if(count(x.is_overseas,0,1)!==0)reasons.push('domestic_shipping_unverified');if(count(x.item_sale_type,0,4)!==0)reasons.push('restricted_sale_type');if(count(x.isreturn,0,1)!==1)reasons.push('return_conditions_unverified');if(typeof x.text_option!=='string'||x.text_option.trim())reasons.push('text_option_review');if(count(x.islimit,0,1)!==0&&count(x.limit_price??x.amount_limit,1)===null)reasons.push('minimum_price_unverified');if(count(x.tax,0,1)===null)reasons.push('tax_unknown');
 reasons.push(...parsed.issues,'numeric_option_stock_unverified','resale_rights_unverified','funding_terms_unverified');if(parsed.rows.length&&!parsed.rows.some(o=>!o.sold_out))reasons.push('all_options_sold_out');
 const description=typeof (x.i_content??x.content)==='string'?(x.i_content??x.content).slice(0,50000).replace(/<[^>]*>/g,' ').replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim().slice(0,1000):'';if(!description)reasons.push('detail_missing');return {provider:'domesin',coupon_offer:Benefit?.coupon(x,'domesin')||null,description,category_code:String(x.cid??'').slice(0,80),category_path:str(x.category_name??x.category_path,500),production:str(x.icompany),origin:str(x.icountry),detail_images:K?.detailImages(x.i_content??x.content,'https://domesin.com/')||[],video_url:K?.detailVideo(x.i_content??x.content,'https://domesin.com/')||'',detail_state:description?'complete':'partial',image_reuse:'unknown',active:count(x.status,0,3)===null?undefined:count(x.status,0,3)===0,...(x.iid!=null&&/^[1-9]\d{0,11}$/.test(String(x.iid))?{url:'https://domesin.com/shop.html?p=view.html&iid='+x.iid}:{}),id:expected,sku:expected,title:str(x.iname,300),brand:str(x.brand??x.ibrand),model:str(x.model??x.imodel),currency:'KRW',member_supply_price:cost,reference_consumer_price:count(x.price_consumer??x.amount_g,1),shipping,minimum_price:count(x.islimit,0,1)===1?count(x.limit_price??x.amount_limit,1):null,stock:null,options:parsed.rows,images:Array.isArray(x.img)?[...new Set(x.img.slice(0,10).map(W.url).filter(Boolean))]:[],observed_at:new Date(now).toISOString(),reasons:[...new Set(reasons)],...flags};
}
// Keep upstream comparability and quality/profit checks; do not infer zero competitors from partial pages.
function rank(inputs,now=Date.now()){
 const result=D.rank(inputs,now);return {...result,schema:'igdc.wholesale83-ranking/1',groups:result.groups.map(rows=>rows.map(r=>({...r,priority_class:r.opportunity?'high_demand_low_competition':r.highDemand?'high_demand':'other_review',competition_status:'manual_complete_count_claim_not_live_verified'}))),...flags};
}
// Authorized evidence export only. A bounded sample is never interpreted as the entire market.
function competition({identity,rows,scope,manifest}={},now=Date.now()){
 const result=V.competition(identity,rows,scope,now),reasons=[];
 if(!manifest||manifest.country!==scope.country||manifest.market!==scope.market||manifest.keyword!==scope.keyword||!P.same(identity,manifest.identity))reasons.push('export_scope_mismatch');
 if(!W.url(manifest?.source)||!P.fresh(manifest?.observed_at,now,1)||manifest?.authorized!==true)reasons.push('export_source_unverified');
 if(manifest?.complete!==true||manifest?.allPages!==true||manifest?.exactActiveOffers!==true||manifest?.filteredBeforeExport!==true)reasons.push('export_completeness_unverified');
 if(!Array.isArray(rows)||count(manifest?.total,0,200)!==rows.length)reasons.push('export_total_mismatch');
 if(result.status!=='sample_observed_not_exhaustive'||result.rejected?.length)reasons.push('export_has_rejected_or_duplicate_rows');
 if(rows?.length===0&&manifest?.zeroConfirmed!==true)reasons.push('zero_count_unconfirmed');
 const sellers=new Set((result.accepted||[]).map(r=>r.seller.normalize('NFKC').toLowerCase().trim()));
 return {schema:'igdc.wholesale83-competition/1',status:reasons.length?'held':'complete_export_review_only',reasons,observed_offers:result.count,observed_sellers:sellers.size,review_count:reasons.length?null:result.count,live_verified:false,rank_allowed:false,...flags};
}
function discountedQuote(input,now=Date.now()){
 const d=A.discount(input?.discount,now),reasons=[...d.reasons];let price=null;
 try{const q=input?.ctx?.quote,discount=input?.discount;if(!q||!P.same(input.ctx.identity,discount?.identity)||W.url(q.url)!==W.url(discount?.url)||q.sku!==discount?.sku||q.provider!==discount?.provider||count(q.cost,1)!==discount?.cost)throw Error('discount_quote_identity_or_cost_mismatch');price=P.estimate(input.ctx.identity,q,input.ctx.observations,input.ctx.settings,now);if(!price.review_ready)reasons.push(...price.reasons);}catch(e){reasons.push(str(e.message)||'price_review_failed');}
 return {schema:'igdc.wholesale83-discount/1',status:reasons.length?'held':'discount_profit_review_only',reasons:[...new Set(reasons)],discount_bps:d.discount_bps,profit:price?.profit??null,margin_bps:price?.margin_bps??null,...flags};
}
const api={options,domesinOffer,rank,competition,discountedQuote};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterWholesale83=api;
})(typeof window==='undefined'?globalThis:window);
