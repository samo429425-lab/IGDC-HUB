'use strict';
(function(root){
 const num=v=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=1e9?v:null;
 const text=v=>typeof v==='string'?v.trim():'';
 const money=v=>num(v)??(typeof v==='string'&&/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\s*원)?$/.test(v.trim())?num(Number(v.replace(/[,원\s]/g,''))):null);
 const first=(...v)=>v.find(x=>x!==undefined&&x!==null&&x!=='');
 function hqProduct(item,E,G){
  const r=item.kind==='registered'?item.candidate:item.research;if(!r)return null;
  const title=text(first(r.productName,r.title,r.name)),source=[r.verifiedDetailPageUrl,r.productUrl,r.productDetailUrl,r.originalOfficialProductUrl,r.url,r.source_url].map(E.url).find(Boolean),image=[r.imageUrl,r.image_url,r.image,r.thumbnailUrl,r.imageOriginalUrl].map(E.url).find(Boolean),brand=text(first(r.brand,r.brandName)),model=text(first(r.model,r.modelName,r.modelNumber)),classified=G.classify(title),scope=G.valid(classified)?classified:'other';
  if(!title||!source||r.productDetailProof===false||r.removed===true)return null;
  const currency=text(first(r.priceCurrency,r.currency)).toUpperCase()||(/원$/.test(text(first(r.price,r.priceText)))?'KRW':''),price=money(first(r.price,r.priceText)),stock=money(first(r.stock,r.stockQuantity,r.inventoryQuantity)),ship=money(first(r.shipping,r.shippingFee,r.deliveryFee)),moq=money(first(r.minimumOrder,r.minimum_order,r.moq));
  const p=E.raw({title,brand,model,source_url:source,image_url:image,capture_type:'structured_product',retail:{value:currency==='KRW'?price:null,currency:currency||null}},scope,'legacy');
  const intake=r.managementControl?.researchIntake691,obs=intake?.schema==='hq-research-intake691/1'&&intake.reviewOnly===true?intake:null;
  return {...p,group:obs&&G.valid(obs.group)?obs.group:p.group,source_label:obs?.sourceLabel||text(first(r.supplierName,r.sellerName,r.supplier,r.merchantName)),stock:stock??num(obs?.stock),shipping_observed:ship??num(obs?.shipping),minimum_order:moq??num(obs?.moq),observed_at:obs?.observedAt||p.observed_at,observed_supplier_cost:obs?{amount:num(obs.observedCost),currency:obs.currency,verified_purchase_cost:false}:p.observed_supplier_cost,research_intake691:obs,identity_review:r.identity_review===true||r.productDetailProof!==true,internal_save_eligible:true,selected:true,session_save_confirmed:false,review_only:true};
 }
 const key=(country,group,p)=>JSON.stringify([country,group,p.source_url,p.title,p.model,p.supplier_sku,p.identity_review]);
 const tuple=p=>JSON.stringify([p.title,p.brand,p.model]);
 function packet(E,country,products){const groups=[...new Set(products.map(p=>p.group))];return E.packet('research_results',country,products,{group:groups.length===1?groups[0]:'mixed',coverage:'selected_headquarters_research_read_only',complete:true});}
 // One owner preparation path per displayed scope; no forced retries on provider failure.
 async function prepare({products,country,group,prepared,lookup,active,notify=()=>{},max=40}){
  const unique=new Map();for(const p of products){if(p.identity_conflict||!p.title||prepared.has(key(country,group,p)))continue;const k=tuple(p);if(!unique.has(k))unique.set(k,[]);unique.get(k).push(p);}
  const batches=[...unique.values()].slice(0,Math.max(0,Math.min(40,max)));if(country!=='KR'||!active()||!batches.length)return 0;
  const put=(ps,value)=>{for(const p of ps)prepared.set(key(country,group,p),value);};let count=0;
  let st;try{st=await lookup('market-web636',{action:'status'},AbortSignal.timeout(10000));}catch(e){if(active())for(const ps of batches)put(ps,{state:'상태 확인 실패 · '+e.message});notify();return 0;}if(!active()||st.country!=='KR')return 0;if(st.state!=='ready'){for(const ps of batches)put(ps,{state:'웹 인기 조회 불가 · '+(st.storage_reason||st.state)});notify();return 0;}
  const limit=Math.min(batches.length,Number.isSafeInteger(st.popularity_day_limit)?Math.max(0,Math.min(10,st.popularity_day_limit))*4:40);for(const ps of batches.slice(limit))put(ps,{state:'인기 조회 일일 한도 · 미조회'});
  for(let i=0;i<limit&&active();i+=4){const part=batches.slice(i,Math.min(limit,i+4));for(const ps of part)put(ps,{state:'인기 자료 조회 중'});notify();
   try{const out=await lookup('market-web636',{action:'prepare',products:part.map(([p])=>({title:p.title,brand:p.brand,model:p.model}))},AbortSignal.timeout(30000));if(!active()||out.country!=='KR'||out.read_only!==true)return count;for(const [j,ps] of part.entries()){const r=out.results?.find(x=>x.product_index===j);put(ps,{state:r?.state||out.state,web:r||null});count+=ps.length;}notify();if(!out.results?.length||out.results.some(r=>!['observed_public_web','no_supported_evidence'].includes(r.state))){for(const ps of batches.slice(i+4))put(ps,{state:'선행 조회 제한 · 미실행'});break;}}catch(e){for(const ps of batches.slice(i))put(ps,{state:'인기 조회 실패 · '+e.message});notify();break;}
  }return count;
 }
 const api={hqProduct,key,packet,prepare};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterHandoff674=api;
})(typeof window!=='undefined'?window:globalThis);
