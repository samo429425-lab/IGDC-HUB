'use strict';
(function(root){
const registry=[
 ['domesin','도매의신','https://www.domesin.com/','https://shop.domesin.com/index.html?p=my%2Fapi_manual.html','종합 도매·위탁배송','documented','회원등급별 공급가; 결제 조건 별도'],
 ['domeme','도매매','https://domeme.domeggook.com/','https://openapi.domeggook.com/ko','종합 도매·위탁배송','documented','배송대행·API 승인 확인'],
 ['domeggook','도매꾹','https://www.domeggook.com/','https://openapi.domeggook.com/ko','종합 도매·수량 매입','documented','수량별 공급가·최소 주문 확인'],
 ['ownerclan','오너클랜','https://www.ownerclan.com/','https://ownerclan.com/V2/service/api-center-guest-view.php','종합 도매·위탁배송','documented','사업자 권한·상품별 판매 조건 확인'],
 ['onchannel','온채널','https://www.onch3.co.kr/','https://api.onch3.co.kr/openapi','종합 도매·위탁배송','documented','가격 준수·판매 신청·포인트 결제 확인'],
 ['specialoffer','스페셜오퍼','https://specialoffer.kr/','https://specialoffer.kr/shop/open_api_v2.php','종합 도매·위탁배송','adapter','판매회원 API 키 필요; 지급 조건 별도'],
 ['domeatoz','도매아토즈','https://www.domeatoz.com/','https://domeatoz.com/','종합 도매·위탁배송','candidate','회원 공개 공급가; API 미확인'],
 ['dometopia','도매토피아','https://dometopia.com/','https://dometopia.com/page/index?tpl=etc%2Fonline_info.html','생활·주방·잡화','candidate','배송대행·이미지 이용 조건 확인'],
 ['sellermatch','셀러매치','https://www.sellermatch.co.kr/','https://www.sellermatch.co.kr/','공급사 발굴·전문 도매','candidate','개별 공급사 거래 조건 확인'],
 ['onlyumall','온리유몰','https://onlyumall.co.kr/','https://onlyumall.co.kr/company','농수축산·식품·생활용품','candidate','사업자 도매; 공급가·재고·배송·판매권 개별 확인'],
 ['dome4u','도매포유','https://www.dome4u.co.kr/','https://www.dome4u.co.kr/home/customer/','생활·종합 도매·위탁배송','candidate','유료 API 제외 · 무료 DB 검토'],
 ['wholesaledepot','도매창고','https://www.wholesaledepot.co.kr/','https://www.wholesaledepot.co.kr/join','종합 도매·위탁배송','candidate','판매회원 승인 대기 · 무료 DB 안내'],
 ['sellerfriend','셀러프렌드','https://www.sellerfriend.co.kr/','https://www.sellerfriend.co.kr/','생활·종합 도매','candidate','사업자 회원 승인 대기 · 상품 DB 안내'],
 ['sellstar','셀스타','https://sellstar.kr/','https://sellstar.kr/','직접 정산형 후보','candidate','외부 마켓 및 IGDC 직접 연동 미확인']
].map(([id,name,url,docs,category,api,note])=>Object.freeze({id,name,url,docs,category,api,note,country:'KR',terms:'unverified',funding:'unverified'}));
Object.freeze(registry);
const clean=(x,n=150)=>typeof x==='string'?x.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,n):'';
const norm=x=>clean(x,200).normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
function url(v){try{const u=new URL(v);if(u.protocol!=='https:'||u.username||u.password||u.port||u.href.length>2048||!u.hostname.includes('.')||/^\d+(?:\.\d+){3}$/.test(u.hostname)||/\.(?:local|internal|localhost|test|invalid|lan|home|example)$/i.test(u.hostname))return '';if([...u.searchParams.keys()].some(k=>/token|password|secret|auth|session|api.?key|signature/i.test(k)))return '';u.hash='';return u.href;}catch{return '';}}
const whole=(x,min=0,max=1e9)=>{if(typeof x==='string'&&/^\d+$/.test(x))x=Number(x);return Number.isSafeInteger(x)&&x>=min&&x<=max?x:null;};
function select(id){return registry.find(x=>x.id===id)||null;}
function classify(source){return source?.type==='supplier'?'wholesale_candidate':source?.type==='manufacturer'?'manufacturer_candidate':'retail_reference';}
function specialRows(data,now=new Date().toISOString()){
 if(!Array.isArray(data?.data)||data.data.length>100)throw Error('provider_shape_invalid');
 const rows=[],rejected=[],seen=new Set();for(const [i,x] of data.data.entries()){
 const id=clean(String(x?.goods_no??''),40),code=clean(x?.goods_code,80),title=clean(x?.name),ref=url(x?.goods_info_url||x?.detail_url);if(!/^\d{1,20}$/.test(id)||!code||!title||seen.has(id)){rejected.push({index:i,code:'identity_invalid_or_duplicate'});continue;}seen.add(id);
 const detail='https://specialoffer.kr/shop/view.php?index_no='+id;
 const images=[...new Set([1,2,3,4,5,6].map(n=>url(x['image_'+n])).filter(Boolean))];
 const exact=(v,n)=>typeof v==='string'&&v.trim().length<=n&&!/[\u0000-\u001f\u007f]/.test(v)?v.trim():'';const options=Array.isArray(x.option_values)?x.option_values.slice(0,200).map(o=>({values:Array.isArray(o?.values)&&o.values.length<=10?o.values.map(v=>exact(v,100)):[],price:whole(o?.option_price,-1e8,1e8),stock:whole(o?.stock_quantity,0,1e6)})):null;
 const cost=whole(x.supply_price,1),stock=whole(x.stock_qty,0,1e6),shipping=whole(x.shipping_fee,0,1e8),state=String(x.state??'');
 const flags=[];if(cost===null)flags.push('explicit_supply_price_missing');if(stock===null)flags.push('stock_unknown');else if(stock===0)flags.push('out_of_stock');if(shipping===null)flags.push('shipping_unknown');if(!images.length)flags.push('image_missing');if(state!=='1')flags.push('sale_state_not_active');if(options===null||options.length||Array.isArray(x.add_supply_values)&&x.add_supply_values.length)flags.push('variant_or_addon_review');if(!Array.isArray(x.add_supply_values))flags.push('addon_data_unknown');if(x.is_overseas_shipping!=='N')flags.push('delivery_origin_review');
 rows.push({provider:'specialoffer',category_code:String(x.category_code??'').slice(0,80),category_path:clean(x.category_name??x.category_path,500),production:clean(x.maker),origin:clean(x.origin),detail_images:(typeof module==='object'&&module.exports?require('./catalog155-core'):root.DCenterCatalog155)?.detailImages(x.contents,detail)||[],video_url:(typeof module==='object'&&module.exports?require('./catalog155-core'):root.DCenterCatalog155)?.detailVideo(x.contents,detail)||'',detail_state:x.contents?'complete':'partial',image_reuse:'unknown',active:state?state==='1':undefined,id,sku:code,title,brand:clean(x.brand_name),model:clean(x.model_name),description:clean(typeof x.contents==='string'?x.contents.replace(/<[^>]*>/g,' '):'',2000),seller:clean(x.seller_code,60),url:ref===detail?ref:detail,images,currency:'KRW',supply_price:cost,display_price:whole(x.price,1),reference_original_price:whole(x.origin_price,1),stock,shipping,shipping_type:clean(String(x.shipping_fee_type??''),20),tax_type:clean(String(x.tax_type??''),20),price_type:clean(String(x.price_type??''),20),state,options,option_titles:Array.isArray(x.option_titles)?x.option_titles.slice(0,11).map(v=>exact(v,80)):null,option_rows_truncated:Array.isArray(x.option_values)&&x.option_values.length>200,observed_at:now,flags,trade_terms:'unverified',funding:'unverified',publish_allowed:false});
 }return {rows,rejected};}
function identity(x){return ['brand','model','variant'].every(k=>typeof x?.[k]==='string'&&norm(x[k]))&&whole(x.pack,1,10000)!==null;}
function benchmark(target,observations,now=Date.now()){
 if(!identity(target)||target.currency!=='KRW')throw Error('identity_required');if(!Array.isArray(observations)||observations.length>100)throw Error('observation_limit');
 const accepted=[],excluded=[],seen=new Set();for(const [index,o] of observations.entries()){
 let code='';const ref=url(o?.url),amount=whole(o?.price,1),shipping=whole(o?.shipping),seller=norm(o?.seller),time=Date.parse(o?.observed_at),host=ref?new URL(ref).hostname.replace(/^www\./,''):'';
 if(!ref||!seller)code='source_missing';else if(!identity(o)||['brand','model','variant'].some(k=>norm(o[k])!==norm(target[k]))||Number(o.pack)!==Number(target.pack)||o.currency!==target.currency)code='identity_mismatch';else if(o.confirmed!==true||o.normal_price!==true||o.available!==true)code='retail_evidence_unconfirmed';else if(amount===null||shipping===null)code='price_or_shipping_missing';else if(!Number.isFinite(time)||time>now+300000||now-time>7*86400000)code='observation_stale';else if(seen.has(host)||seen.has('seller:'+seller))code='duplicate_source';
 if(code){excluded.push({index,code});continue;}seen.add(host);seen.add('seller:'+seller);accepted.push({seller:clean(o.seller),url:ref,total:amount+shipping,price:amount,shipping,observed_at:o.observed_at});}
 accepted.sort((a,b)=>a.total-b.total);const n=accepted.length;const median=n>=3?(accepted[Math.floor((n-1)/2)].total+accepted[Math.floor(n/2)].total)/2:null;return {status:n>=3?'comparison_ready':'insufficient_evidence',median,count:n,low:n?accepted[0].total:null,high:n?accepted[n-1].total:null,accepted,excluded,currency:'KRW',method:'median_of_independent_confirmed_retail_offers_including_shipping',publish_allowed:false};}
function reviewDraft(o){if(o?.provider!=='specialoffer'||!/^\d{1,20}$/.test(o.id)||!o.title||!url(o.url))throw Error('offer_invalid');return {title:o.title,brand:o.brand||'',supplier:'스페셜오퍼',source_ref:o.url,description:o.description||'',section:'',image_url:o.images?.[0]||'',cost:o.supply_price!==null&&!o.flags?.includes('variant_or_addon_review')&&!o.flags?.includes('addon_data_unknown')?o.supply_price:'',stock:'',shipping:'',tax:'',base:'',markup:'',details:{sku:o.sku||'',notice:'공급처 검토 자료 · 판매권·가격·최소수량·옵션·배송·재고 재검증 필요'}};}
function chooseBatch(ids,selected,excluded,limit){const out=new Set(selected);let n=0;for(const id of ids){if(n>=limit)break;if(out.has(id)||excluded.has(id))continue;out.add(id);n++;}return out;}
const api={registry,url,whole,select,classify,specialRows,benchmark,identity,reviewDraft,chooseBatch};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.DCenterWholesale70=api;
})(typeof window==='undefined'?globalThis:window);
