'use strict';
// Supplier quote workbench. Observations and operator-attested contracts, never transaction authorization.
(function(root){
 const common=typeof module==='object'&&module.exports;
 const G=common?require('./management-group103'):root.DCenter103Group;
 const W=common?require('./wholesale123-core'):root.DCenterWholesale123;
 const B=common?require('./brand124-core'):root.DCenter124;
 const P=common?require('./source-profile-core'):root.DCenterSourceProfile;
 const C=common?require('./capture-core'):root.DCenterCapture;
 const providers=[{id:'domeme',name:'도매매',path:'wholesale-search',doc:'https://openapi.domeggook.com/ko',kind:'page'}, {id:'domeggook',name:'도매꾹',path:'wholesale-search',doc:'https://openapi.domeggook.com/ko',kind:'page'}, {id:'ownerclan',name:'오너클랜',path:'ownerclan-read',doc:'https://ownerclan.com/V2/service/api-center-guide.php',kind:'cursor'}, {id:'domesin',name:'도매의신',path:'domesin-read',doc:'https://shop.domesin.com/index.html?p=my%2Fapi_manual.html',kind:'recent'}, {id:'specialoffer',name:'스페셜오퍼',path:'wholesale',doc:'https://specialoffer.kr/',kind:'catalog'}];
 // Public onboarding / quote routes; these do not assert a contract, API access or a price.
 const channels=[
  {name:'온채널',groups:['beauty','fashion','outdoor','digital','daily','food','living','other'],url:'https://www.onch3.co.kr/',docs:'https://api.onch3.co.kr/openapi',route:'사업자 승인 · 공급사 가격표 · 공식 API 규격 및 이용 권한 확인'},
  {name:'농협하나로유통 식자재사업',groups:['food','daily'],url:'https://www.nhhanaro.co.kr/mbshome/mbs/nahh005/subview.do?id=nahh005_010200000000',route:'사업장 회원 · 산지/식자재 낱개 직배송 및 거래 조건 문의'},
  {name:'온리유몰 B2B',groups:['food','living','daily'],url:'https://onlyumall.co.kr/',route:'사업자 공급가·대량 주문 양식 · 낱개 직배송 조건 확인'},
  {name:'CosmeBridge',groups:['beauty'],url:'https://www.cosmebridge.net/ko',route:'K-뷰티 제조사 견적 · 국내 판매권·최소 주문 확인'},
  {name:'브릴리안떼',groups:['beauty'],url:'https://www.brillantekr.com/',route:'해외 B2B 중심 · 국내 공급 및 판매 허용 여부 문의'},
  {name:'라르츠',groups:['beauty','fashion','outdoor','digital','daily','food','living','other'],url:'https://www.larz.kr/',route:'브랜드 재고소진 승인형 B2B · 수량/가격/채널 협의 · 선결제 견적 후보'},
  {name:'루핏',groups:['beauty','fashion','outdoor','digital','daily','living','other'],url:'https://loopit.kr/supplier',route:'승인형 브랜드 유통 · 오픈마켓 및 제3자 공급 기본 제한 · 별도 명시 승인 전 등록 금지'},
  {name:'국민클럽비투비',groups:['beauty','fashion','outdoor','digital','daily','food','living','other'],url:'https://kmclubb2b.com/home/landing/qna.php',route:'폐쇄몰 및 공동구매 전용 · 쿠팡 등 오픈마켓 판매 부적합 · 별도 서면 승인 필요'},
  {name:'공구비 09B',groups:['beauty','fashion','outdoor','digital','daily','food','living','other'],url:'https://09b.kr/m/',route:'공동구매 공급사 매칭 · 직접배송·정산·외부 판매 허용 확인'}
 ];
 function channelsFor(group){const A=common?require('./supplier172-core'):root.DCenter172;return [...channels.filter(x=>!A?.byURL(x)),...(A?.providers||[]).map(p=>({name:p.name,groups:p.groups,url:p.url,docs:p.docs,route:p.next+' · '+A.labels[p.api]}))].filter(x=>x.groups.includes(group));}
 const txt=(v,n=150)=>typeof v==='string'&&v.trim()&&v.length<=n&&!/[\x00-\x1f\x7f]/.test(v)?v.trim():'';
 const norm=v=>txt(v,300).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
 const exact=v=>txt(v,300).normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
 const num=(v,min=0,max=1e9)=>Number.isSafeInteger(v)&&v>=min&&v<=max?v:null;
 const safeURL=v=>{try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.href.length<=2048&&!P.blockedPath(u)?u.href:'';}catch{return '';}};
 const time=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT/.test(v)&&Number.isFinite(Date.parse(v))?Date.parse(v):NaN;
 const fresh=(v,now,ms)=>Number.isFinite(time(v))&&time(v)<=now&&now-time(v)<=ms;
 const flags={publish_allowed:false,order_allowed:false,payment_allowed:false};
 function request(id,keyword,page=1,cursor=null,status=false){const p=providers.find(x=>x.id===id);if(!p)throw Error('provider_invalid');if(status)return {path:p.path,body:{action:'status',...(['domeme','domeggook','specialoffer'].includes(id)?{provider:id}:{})}};if(!txt(keyword,80)||!norm(keyword)||/https?:\/\//i.test(keyword)||num(page,1,1000)===null)throw Error('query_invalid');if(p.kind==='cursor'&&page>1&&!txt(cursor,400))throw Error('cursor_missing');const body=p.kind==='cursor'?{action:'search',keyword,...(cursor?{after:cursor}:{})}:p.kind==='recent'?{action:'list',keyword,page}:p.kind==='catalog'?{action:'list',provider:id,page}:{action:'search',provider:id,keyword,page};return {path:p.path,body};}
 function observation(o,id,group,keyword,now=Date.now()){
  if(!o||o.provider!==id||!providers.some(p=>p.id===id)||!txt(o.id,80)||!txt(o.title,300)||!G.valid(group))return null;
  // Exact filter: no home page or unrelated category becomes a quote.
  const K=common?require('./catalog155-core'):root.DCenterCatalog155;if(!K||!K.accept(o,group,'',keyword).ok)return null;
  const cost=W.num(o.supply_price??o.member_supply_price??o.reported_price,1),ship=W.num(o.shipping),stock=W.num(o.stock,0,1e6),moq=W.num(o.moq,1,1e6),url=safeURL(o.url),reasons=[];
  if(!fresh(o.observed_at,now,600000))reasons.push('observation_stale');if(cost===null)reasons.push('supplier_price_missing');if(ship===null)reasons.push('shipping_unknown');if(stock===null||stock<1)reasons.push('stock_unknown_or_empty');if(moq!==1)reasons.push('single_unit_unconfirmed');if(o.active===false||/^(?:SOLD_OUT|soldout|sold_out|품절|단종|판매종료)$/i.test(o.source_status||''))reasons.push('not_active');if(!url)reasons.push('source_url_unconfirmed');
  const single=['domeme','domeggook'].includes(id)&&o.quote_eligible===true&&o.option_free===true&&o.unit===1&&o.active===true&&Array.isArray(o.reasons)&&!o.reasons.length&&!reasons.length;
  const candidate=single?W.toResult(o,group,''):W.reviewResult(o,group,'');const opts=Array.isArray(o.options)?o.options:[];const optionStock=opts.length&&opts.every(x=>Number.isSafeInteger(x.stock)&&x.stock>=0)?opts.reduce((n,x)=>n+x.stock,0):null;
  return {provider:id,id:o.id,title:o.title,brand:txt(o.brand),model:txt(o.model),url,observed_at:o.observed_at,cost,shipping:ship,stock,moq,total:single?cost+ship:null,kind:single?'single_unit_observation':'price_observation_only',option_count:opts.length,option_stock_total:optionStock,source_status:txt(o.source_status,80),image_present:!!o.images?.length,record:candidate?.record||null,reasons:[...new Set([...reasons,...(Array.isArray(o.reasons)?o.reasons.filter(x=>txt(x,100)).slice(0,40):[]),'contract_and_payment_unverified'])],...flags};
 }
 function page(data,id,group,keyword,prior,now=Date.now()){
  if(!data||data.country!=='KR'||data.read_only!==true||data.sandbox===true||data.provider&&data.provider!==id)return {code:data?.sandbox?'sandbox_only':'response_unverified',rows:[],next:null};
  const p=providers.find(x=>x.id===id);if(!p)throw Error('provider_invalid');const list=Array.isArray(data.rows)?data.rows:[];if(list.length>500)return {code:'response_limit',rows:[],next:null};
  const rows=list.map(o=>observation(o,id,group,keyword,now)).filter(Boolean);let next=null;const code=txt(data.status,80)||'response_unverified';
  if(data.has_more===true&&['observed','empty','empty_or_rejected','empty_recent_page','partial'].includes(code)){if(p.kind==='cursor'){const c=txt(data.next_cursor,400);if(c&&c!==prior.cursor&&prior.page<1000)next={page:prior.page+1,cursor:c};}else if(prior.page<1000)next={page:prior.page+1,cursor:null};}
  return {code,rows,next,raw_count:list.length,rejected:list.length-rows.length,scope:p.kind==='recent'?'recent_catalog_only':p.kind==='catalog'?'catalog_sample':'keyword_sample'};
 }
 function identity(v){const a={brand:txt(v?.brand),model:txt(v?.model),variant:txt(v?.variant),pack:num(v?.pack,1,10000)};if(!a.brand||!a.model||!a.variant||!a.pack)throw Error('exact_identity_required');return a;}
 function identityKey(v){const a=identity(v);return JSON.stringify([norm(B.canonical(a.brand)),exact(a.model),exact(a.variant),a.pack]);}
 function contract(raw,group,now=Date.now()){
  if(!raw||raw.currency!=='KRW'||raw.country!=='KR'||raw.group!==group||!G.valid(group))throw Error('country_currency_group_mismatch');
  const id=identity(raw.identity),supplier=txt(raw.supplier),sku=txt(raw.sku,80),evidence=txt(raw.evidence,300),url=safeURL(raw.url),kind=raw.kind;
  if(!supplier||!sku||!evidence||!url||!['manufacturer','authorized_distributor','wholesaler'].includes(kind))throw Error('supplier_evidence_required');
  if(!P.detailPath(new URL(url)))throw Error('product_detail_url_required');
  const cost=num(raw.cost,1),shipping=num(raw.shipping),stock=num(raw.stock,0,1e6),moq=num(raw.moq,1,1e6);const reasons=[];
  if(!fresh(raw.observed_at,now,7*86400000)||!(time(raw.valid_until)>now))reasons.push('quote_expired_or_stale');
  const quantity=raw.purchase_quantity===undefined?1:num(raw.purchase_quantity,1,1000000),shippingBasis=raw.shipping_basis===undefined&&quantity===1?'order':raw.shipping_basis;
  if([cost,shipping,stock,moq,quantity].some(x=>x===null))reasons.push('cost_shipping_stock_moq_missing');else{if(stock<quantity)reasons.push('out_of_stock_or_insufficient');if(quantity<moq)reasons.push('minimum_order_not_met');if(raw.funding!=='prepay'&&(moq!==1||quantity!==1))reasons.push('single_unit_unavailable');}if(!['order','unit'].includes(shippingBasis))reasons.push('shipping_basis_unknown');
  for(const k of ['confirmed','contract_confirmed','resale_rights','image_rights','authenticity','return_terms','domestic_delivery','tax_basis_confirmed'])if(raw[k]!==true)reasons.push(k+'_unconfirmed');
  if(raw.tax_basis!=='vat_included'&&raw.tax_basis!=='vat_exempt')reasons.push('tax_basis_unknown');
  const funding=raw.funding==='zero'&&raw.no_advance===true&&raw.direct_shipping===true&&raw.payment_route_confirmed===true&&raw.refund_route_confirmed===true?'zero_review':raw.funding==='prepay'&&raw.prepay_approved===true&&raw.budget_confirmed===true?'prepay_review':'funding_unconfirmed';
  if(funding==='funding_unconfirmed')reasons.push(funding);
  const r=raw.record;let record=null;try{if(r&&G.classify(r.title)===group&&r.source_url===url&&exact(r.model)===exact(id.model)&&B.matches(id.brand,r)&&r.image_url&&r.capture_type==='structured_product'&&!r.variant_conflict&&!r.identity_review&&!['SoldOut','OutOfStock'].includes(r.availability)){record=C.validate({schema:C.schema,permission_confirmed:true,page_url:url,records:[r]},url).rows[0];}}catch{}
  if(!record||!record.image_url||!record.description||raw.variant_pack_confirmed!==true)reasons.push('product_evidence_or_variant_unconfirmed');
  const orderTotal=!reasons.length?cost*quantity+shipping*(shippingBasis==='unit'?quantity:1):null;if(orderTotal!==null&&!Number.isSafeInteger(orderTotal))reasons.push('order_total_overflow');return {identity:id,supplier,sku,evidence,url,kind,cost,shipping,stock,moq,quantity,shipping_basis:shippingBasis,order_total:reasons.length?null:orderTotal,funding,tax_basis:raw.tax_basis,observed_at:raw.observed_at,valid_until:raw.valid_until,record:record?{...record,management_group:group}:null,landed:reasons.length?null:Math.ceil(orderTotal/quantity),reasons,review_ready:!reasons.length,...flags};
 }
 function compare(rows){const groups=new Map(),held=[],seen=new Set();for(const q of rows){if(!q.review_ready){held.push(q);continue;}const k=identityKey(q.identity)+'|'+q.funding+'|'+q.tax_basis+'|'+(q.quantity||1);const key=JSON.stringify([k,exact(q.supplier),q.sku]);if(seen.has(key)){held.push({...q,review_ready:false,reasons:['duplicate_supplier_sku']});continue;}seen.add(key);const a=groups.get(k)||[];a.push(q);groups.set(k,a);}return {groups:[...groups.values()].map(a=>a.sort((x,y)=>x.landed-y.landed||x.supplier.localeCompare(y.supplier))),held,...flags};}
 function archive(q,now=Date.now()){if(!fresh(q?.observed_at,now,7*86400000)||!(time(q?.valid_until)>now)||!q?.review_ready||(q.quantity||1)!==1||!q.record||q.cost===null||q.shipping===null)throw Error('quote_not_ready');return {...q.record,confirmed_supply_quote:{cost:q.cost,fulfillment:q.shipping,evidence:('관리자 확인 계약 공급가 '+q.observed_at+' 유효 '+q.valid_until+' '+q.evidence+' '+q.url).slice(0,500)}};}
 function observedArchive(q,now=Date.now()){if(!q?.record||q.kind!=='single_unit_observation'||!fresh(q.observed_at,now,600000)||q.cost===null||q.shipping===null||q.total!==q.cost+q.shipping)throw Error('live_quote_review_required');return {...q.record,confirmed_supply_quote:{cost:q.cost,fulfillment:q.shipping,evidence:('관리자 확인 공식 API 낱개 공급가 관측 '+q.observed_at+' '+q.url).slice(0,500)}};}
 function diagnostics(rows,contracts,events){const counts=items=>{const out={};for(const r of items)for(const reason of r.reasons||[]){if(/^[a-z0-9_]{1,100}$/i.test(reason))out[reason]=(out[reason]||0)+1;}return out;};return {revision:142,observation_hold_reasons:counts(rows),contract_hold_reasons:counts(contracts),observations:rows.length,observed_price:rows.filter(x=>x.cost!==null).length,single_unit:rows.filter(x=>x.total!==null).length,contract_reviews:contracts.length,contract_ready:contracts.filter(x=>x.review_ready).length,events:events.slice(-100).map(x=>({provider:txt(x.provider,40),stage:txt(x.stage,60),code:txt(x.code,100),count:num(x.count)??0,page:num(x.page)??0})),...flags};}
 // Round-robin brand/provider work, with a distinct cursor per query. No guessed continuation.
 function bulkPlan(brandNames,ids,country='KR'){
  const terms=new Map();for(const brand of brandNames)for(const q of B.searchTerms(brand,country))if(txt(q,80))terms.set(q,{q,brand:B.canonical(brand)});
  return [...terms.values()].flatMap(x=>providers.filter(p=>ids.includes(p.id)&&p.kind!=='catalog').map(p=>({id:p.id,...x,page:1,cursor:null,seen:[]})));
 }
 function bulkPage(data,job,group,now=Date.now()){const rows=Array.isArray(data?.rows)?data.rows:[];const filtered=rows.filter(o=>B.matches(job.brand,o));const p=page({...data,rows:filtered},job.id,group,'',job,now);return {...p,raw_count:rows.length,rejected:rows.length-p.rows.length};}
 function bulkNext(job,result){if(!result?.next)return null;const n=result.next;if(n.page!==job.page+1||n.cursor&&[...job.seen,job.cursor].includes(n.cursor))return null;return {...job,...n,seen:[...job.seen,job.cursor].filter(Boolean)};}
 const api={bulkPlan,bulkPage,bulkNext,providers,channelsFor,request,page,observation,identity,identityKey,contract,compare,archive,observedArchive,diagnostics};if(common)module.exports=api;else root.DCenter139=api;
})(typeof window==='undefined'?globalThis:window);
