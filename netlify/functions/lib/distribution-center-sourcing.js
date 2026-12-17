'use strict';
// Search-index candidates only. No arbitrary outbound fetch, no claims of trading rights or cost.
const core=require('./distribution-center-core');
const d=require('./distribution-center-discovery');
const countries=require('../../../distribution-center/countries.json');
const clean=(v,n=180)=>typeof v==='string'?v.replace(/<[^>]*>/g,' ').replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim().slice(0,n):'';
const modes=['wholesale','factory','outlet','market'];
const keywords={KR:['도매 B2B 공급가','제조사 공장도가 출고가 직공급 OEM','공식 아울렛 할인 이월 재고','가격비교 최저가 판매처'],JP:['卸売 業務用 仕入れ','メーカー 直販 卸','アウトレット セール 在庫','価格 比較'],CN:['批发 采购','厂家 直供 批发','折扣 清仓 奥特莱斯','价格 比较'],TW:['批發 進貨','工廠 直供 批發','折扣 清倉','比價'],DE:['Großhandel B2B','Hersteller Direktvertrieb','Outlet Abverkauf','Preisvergleich'],FR:['grossiste B2B','fabricant vente directe','déstockage outlet','comparateur prix'],ES:['mayorista B2B','fabricante venta directa','outlet liquidación','comparar precios'],BR:['atacado fornecedor','fabricante venda direta','outlet liquidação','comparar preços'],PT:['grossista fornecedor','fabricante venda direta','outlet liquidação','comparar preços'],IT:['ingrosso fornitore','produttore vendita diretta','outlet liquidazione','confronto prezzi'],TR:['toptan tedarikçi','üretici doğrudan satış','outlet indirim','fiyat karşılaştırma'],SA:['جملة مورد','مصنع توريد مباشر','تصفية خصم','مقارنة الأسعار'],RU:['оптом поставщик','производитель оптом','распродажа скидка','сравнение цен']};
const defaults=['wholesale B2B supplier','manufacturer factory direct wholesale','official outlet clearance discount','price comparison retailer'];
function query(q,alternate=false){const n=countries.find(c=>c.code===q.country),index=modes.indexOf(q.sourcing_mode);if(!n||index<0)throw core.error(400,'검색 국가 또는 공급처 유형 확인');const name=clean(q.name,120);if(!name||/[\x00-\x1f]/.test(q.name))throw core.error(400,'상품명 또는 모델을 입력하세요.');const term=name.replace(/["\\:]/g,' ');const local=alternate?(q.country==='KR'?['도매 견적','제조사 공급 견적','이월 재고 특판','판매가격'][index]: (keywords[q.country]||defaults)[index].split(' ').slice(0,2).join(' ')):(keywords[q.country]||defaults)[index];return `${term} ${local} ${q.country==='KR'?n.nameKo:n.nameEn}`;}
function candidates(data,provider,q){const raw=provider==='brave'?data?.web?.results:data?.items;if(!Array.isArray(raw))return [];const found=new Map();for(const x of raw.slice(0,20)){const url=d.url(provider==='brave'?x?.url:x?.link),title=clean(x?.title),snippet=clean(x?.description||x?.snippet,360);if(!url||!title)continue;const u=new URL(url),host=u.hostname.replace(/^www\./,'');if(['igdcglobal.com','google.com','youtube.com','facebook.com','instagram.com','tiktok.com','wikipedia.org','reddit.com'].some(h=>host===h||host.endsWith('.'+h)))continue;const p=d.providerRows(provider==='brave'?{web:{results:[x]}}:{items:[x]},{...q,url,type:'shop',term:''},provider)[0];const text=(title+' '+snippet).toLowerCase();const evidence=[/도매|wholesale|grossiste|großhandel|mayorista|批发|批發|卸売|atacado|ingrosso|оптом|toptan|جملة/i.test(text)?'wholesale_hint':'',/직공급|공장|제조사|제조업체|공장도가|출고가|OEM|ODM|factory|manufacturer|厂家|工廠|メーカー|fabricant|hersteller/i.test(text)?'factory_hint':'',/아울렛|할인|이월|재고정리|outlet|clearance|discount|liquidación|déstockage|sale|清仓|清倉|セール/i.test(text)?'discount_hint':''].filter(Boolean);const row={url,host,title,snippet,evidence,reference_price:p?.origin==='search_structured_reference'?p.retail:null,model:p?.origin==='search_structured_reference'?p.model:'',brand:p?.origin==='search_structured_reference'?p.brand:'',price_kind:p?.origin==='search_structured_reference'&&p.retail?'indexed_display_price':null,manufacturer_verified:false,verified:false,observed_at:new Date().toISOString()};if(found.has(url))continue;found.set(url,row);}return [...found.values()].sort((a,b)=>Number(b.evidence.includes(({wholesale:'wholesale_hint',factory:'factory_hint',outlet:'discount_hint'})[q.sourcing_mode]))-Number(a.evidence.includes(({wholesale:'wholesale_hint',factory:'factory_hint',outlet:'discount_hint'})[q.sourcing_mode]))||Number(!!b.reference_price)-Number(!!a.reference_price));}
// Share the existing provider cooldown and deadline with the product search engine.
// Search snippets are discovery evidence only, never a manufacturer cost or a quote.
async function searchProvider(q,c,fetcher,timeoutMs){
 const phrase=query(q,q.sourcing_alternate===true);let u,headers={Accept:'application/json'};
 if(c.provider==='brave'){u=new URL('https://api.search.brave.com/res/v1/web/search');u.search=new URLSearchParams({q:phrase,count:'20',country:q.country==='KR'?'KR':(['US','GB','JP','CN','TW','DE','FR','ES','IT','BR','IN','AU','CA','NL','SE','MX','PL','KR','SG','HK'].includes(q.country)?q.country:'ALL'),safesearch:'strict',result_filter:'web'});headers['X-Subscription-Token']=c.key;}
 else{u=new URL('https://customsearch.googleapis.com/customsearch/v1');u.search=new URLSearchParams({q:phrase,key:c.key,cx:c.cx,gl:q.country.toLowerCase(),safe:'active',num:'10'});}
 const response=await fetcher(u.href,{headers,redirect:'error',signal:AbortSignal.timeout(timeoutMs)});const data=await d.boundedJson(response);const rows=candidates(data,c.provider,q);
 return {rows,status:rows.length?'ok':'empty',provider:c.provider,query:phrase,raw_count:(c.provider==='brave'?data?.web?.results:data?.items)?.length||0,more:false};
}
async function search(q,creds=d.credentialList(),fetcher=fetch,options={}){
 const phrase=query(q),expected=({wholesale:'wholesale_hint',factory:'factory_hint',outlet:'discount_hint'})[q.sourcing_mode],all=new Map(),deadline=Date.now()+9000,queries=[phrase];
 const relevant=r=>expected?r.evidence.includes(expected):!!r.reference_price;
 const acceptRows=rows=>{for(const r of rows){const old=all.get(r.url);if(!old||relevant(r)&&!relevant(old)||relevant(r)===relevant(old)&&!old.reference_price&&r.reference_price)all.set(r.url,r);}return rows.some(relevant);};
 const result=await d.searchWithFallback(q,creds,fetcher,{...options,deadline,searcher:searchProvider,acceptRows});const attempts=[...(result.attempts||[])];
 // A single less restrictive query, only on a provider that actually responded.
 // The same total deadline and cooldown apply; never retry a denied/quota-held provider here.
 if(![...all.values()].some(relevant)&&Date.now()+1000<deadline){
  const next=query(q,true),successful=creds.find(c=>attempts.some(a=>a.provider===c.provider&&a.http===200));
  if(successful&&next!==phrase){queries.push(next);const alt=await d.searchWithFallback({...q,sourcing_alternate:true},[successful],fetcher,{...options,deadline,searcher:searchProvider,acceptRows});attempts.push(...(alt.attempts||[]));}
 }
 const rows=[...all.values()].sort((a,b)=>Number(relevant(b))-Number(relevant(a))||Number(!!b.reference_price)-Number(!!a.reference_price)).slice(0,40);
 const matched=rows.filter(relevant).length;
 return {...result,attempts,query:phrase,queries,rows,matched_count:matched,status:rows.length?(matched?'ok':'no_matching_supply_hint'):result.status,reference_only:true,verified_manufacturing_cost:null,verified_purchase_cost:null};
}
module.exports={search,query,candidates,modes};
