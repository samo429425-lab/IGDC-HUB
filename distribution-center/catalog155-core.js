'use strict';
// Private collection presentation and classification. Never grants publishing or purchase rights.
(function(root){
 const node=typeof module==='object'&&module.exports;
 const G=node?require('./management-group103'):root.DCenter103Group;
 const B=()=>node?require('./brand124-core'):root.DCenter124;
 const C=()=>node?require('./capture-core'):root.DCenterCapture;
 const text=(v,n=300)=>typeof v==='string'?v.replace(/<[^>]*>/g,' ').replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim().slice(0,n):'';
 const number=(v,min=0,max=1e9)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max?v:null;
 const norm=v=>text(v,300).normalize('NFKC').toLowerCase();
 // Specific leaf names take priority over broad umbrella category labels. Ambiguous leaves are not guessed.
 function category(v){const t=norm(v);if(!t)return 'review';
  const rules=[['other',/반려동물|애견|애묘|강아지|고양이|피규어|인형|키링|열쇠고리|완구|장난감|문구|자동차용품|공구|\bpet supplies\b|\btoys?\b|keychain|figurine/],['outdoor',/신발|운동화|구두|샌들|슬리퍼|스니커즈|등산화|아웃도어|캠핑|스포츠용품|\bfootwear\b|\bshoes?\b/],['beauty',/뷰티|화장품|스킨케어|메이크업|향수|미용|\bbeauty\b|cosmetics|skincare/],['fashion',/의류|패션잡화|패션의류|여성복|남성복|아동복|속옷|\bclothing\b|apparel|fashion/],['digital',/디지털|전자기기|가전|컴퓨터|휴대폰|모바일|electronics|appliances/],['daily',/생필품|생활용품|생활잡화|주방용품|청소용품|세탁용품|욕실용품|위생용품|household/],['food',/식품|건강식품|건강기능식품|농수산|음료|\bfood\b|groceries/],['living',/가구|리빙|침구|인테리어|홈데코|furniture|bedding/]];
  const found=rules.filter(([,r])=>r.test(t));return found.length===1?found[0][0]:'review';
 }
 function titleGroup(v){const t=norm(v);if(!t)return 'review';
  // Merchandise named after clothing, miniature accessories and pet clothing are not human apparel.
  if(/키링|열쇠고리|피규어|인형(?:옷|의류|용)?|미니어처|장난감|key\s*ring|keychain|figurine|doll|반려동물|애견|애묘|강아지|고양이/.test(t))return 'other';
  if(/옷걸이|의류\s*(?:정리|보관|압축|먼지|세탁|수선)|신발\s*(?:세척|세탁|정리|보관|탈취)|화장품\s*(?:정리함|수납함)/.test(t))return /정리|보관|수납/.test(t)?'living':'daily';
  if(/라면|과자|김치|즉석밥|컵밥|식품|생수|음료|\bfood\b|\bsnack\b/.test(t)&&!/라면\s*(?:용기|그릇|냄비)|과자\s*(?:봉지|보관|통)|식품\s*(?:용기|보관|밀폐)/.test(t))return 'food';
  if(/\b(?:hoodie|sweater|jeans|pants|blouse|tshirt|t-shirt|shirt|jacket|trousers)\b|후드티|후드\s*집업|맨투맨|팬츠|청바지|블라우스|블레이저|점퍼|가디건|카디건/.test(t))return 'fashion';
  if(/하이라이터|아이섀도|아이쉐도|립틴트|틴트|마스카라|쿠션\s*하이라이터|비비\s*로션|bb\s*cream|\bampoule\b|\bhighlighter\b/.test(t))return 'beauty';
  return G.classify(t);
 }
 function categoryPath(row){return text(row?.category_path,500).split(/\s*(?:>|\/|\||→)\s*/).filter(Boolean).slice(0,12);}
 function decide(row,group){if(!G.valid(group)||!text(row?.title))return {ok:false,reason:'invalid_scope'};const title=titleGroup(row.title),path=categoryPath(row);let leaf='review';for(let i=path.length-1;i>=0;i--){const c=category(path[i]);if(c!=='review'){leaf=c;break;}}
  if(leaf!=='review'&&title!=='review'&&leaf!==title)return {ok:false,reason:'category_title_conflict',title,category:leaf};
  if(leaf!=='review'&&leaf!==group||title!=='review'&&title!==group)return {ok:false,reason:'different_category',title,category:leaf};
  // A known category alone is insufficient for ambiguous accessory products; require an identifiable title.
  if(title==='review')return {ok:false,reason:'title_unconfirmed',title,category:leaf};
  return {ok:title===group,reason:leaf===group?'category_and_title':'title_only_review',title,category:leaf};
 }
 function brandOK(query,row){if(!query)return true;const b=B();if(!b)return false;const given=text(row?.brand,150);const unknown=!given||/^(?:미확인|미지정|기타|기타브랜드|상세참조|상세페이지참조|상세설명참조|브랜드없음|없음|노브랜드|unknown|none|n\/a)$/i.test(given.replace(/\s+/g,''));if(!unknown)return b.matches(query,row);if(/^[a-z0-9]{1,3}$/i.test(String(query).trim()))return false;return b.matches(query,{title:row?.title});}
 function accept(row,group,brand='',keyword=''){const d=decide(row,group);if(!d.ok)return d;if(!brandOK(brand,row))return {...d,ok:false,reason:'brand_unconfirmed'};const q=norm(keyword).replace(/\s/g,'');if(q&&!norm([row.title,row.brand,row.model].filter(Boolean).join(' ')).replace(/\s/g,'').includes(q)&&!brandOK(keyword,row))return {...d,ok:false,reason:'keyword_unmatched'};return d;}
 function safeImage(v,page){return C().image(v,page);}
 function pictures(record){const c=C(),page=c.url(record?.source_url);return [...new Set([record?.image_url,...(Array.isArray(record?.image_urls)?record.image_urls.slice(0,5):[])].map(v=>c.image(v,page||undefined)).filter(Boolean))].slice(0,5);}
 function detailImages(html,page){if(typeof html!=='string')return [];const out=[];for(const m of html.slice(0,150000).matchAll(/<img\b[^>]{0,2000}\bsrc\s*=\s*(?:"([^"<>]+)"|'([^'<>]+)')/gi)){const u=safeImage(m[1]||m[2],page);if(u&&!out.includes(u))out.push(u);if(out.length===8)break;}return out;}
 function observation(o={}){const raw=Array.isArray(o.options)?o.options:[];const options=raw.slice(0,100).map(x=>({key:text(x?.key,80),label:Array.isArray(x?.attributes)?x.attributes.slice(0,10).map(a=>[text(a?.name,80),text(a?.value,80)].filter(Boolean).join(': ')).filter(Boolean).join(' / ').slice(0,300):Array.isArray(x?.values)?x.values.slice(0,10).map(v=>text(v,100)).filter(Boolean).join(' / ').slice(0,300):text(x?.label,300),price:number(x?.reported_price??x?.member_price??x?.price),stock:number(x?.stock,0,1e6),sold_out:x?.sold_out===true||x?.stock===0}));return {provider:text(o.provider,40),sku:text(o.sku??o.id,80),category_path:text(o.category_path,500),category_code:text(String(o.category_code??''),80),manufacturer:text(o.production??o.manufacturer,150),origin:text(o.origin,120),observed_at:Number.isFinite(Date.parse(o.observed_at))?new Date(o.observed_at).toISOString():'',reported_cost:number(o.supply_price??o.reported_price??o.member_supply_price??o.reported_cost,1),shipping:number(o.shipping),stock:number(o.stock,0,1e6),moq:number(o.moq,1,1e6),minimum_resale:number(o.minimum_resale??o.minimum_price,1),options,options_truncated:raw.length>100||o.options_truncated===true||o.option_rows_truncated===true,source_status:text(o.source_status??o.state,80),returnable:typeof o.returnable==='boolean'?o.returnable:null,rights_confirmed:false,detail_images:[...new Set((Array.isArray(o.detail_images)?o.detail_images:[]).slice(0,8).map(v=>safeImage(v)).filter(Boolean))],description:text(o.description,8000)};}
 function officialResult(o,group,brand='',keyword=''){if(!o||!['domeme','domeggook','ownerclan','domesin','specialoffer'].includes(o.provider)||!accept(o,group,brand,keyword).ok||o.active===false||/^(?:SOLD_OUT|soldout|sold_out|품절|단종|판매종료)$/i.test(o.source_status||''))return null;const c=C(),url=c.url(o.url);if(!url||!Array.isArray(o.images))return null;const u=new URL(url),id=String(o.id??'');let valid=false;switch(o.provider){case 'domeme':valid=u.hostname==='domeme.domeggook.com'&&u.pathname==='/s/'+id;break;case 'domeggook':valid=u.hostname==='www.domeggook.com'&&u.pathname==='/'+id;break;case 'ownerclan':valid=u.hostname==='www.ownerclan.com'&&u.pathname==='/V2/product/view.php'&&u.searchParams.get('selfcode')===id;break;case 'specialoffer':valid=u.hostname==='specialoffer.kr'&&u.pathname==='/shop/view.php'&&u.searchParams.get('index_no')===id;break;case 'domesin':valid=u.hostname==='domesin.com'&&u.pathname==='/shop.html'&&u.searchParams.get('p')==='view.html'&&/^[1-9]\d{0,11}$/.test(u.searchParams.get('iid')||'');break;}if(!valid)return null;
  const images=o.images.map(v=>safeImage(v,url)).filter(Boolean);if(!images.length)return null;
  const raw={title:o.title,brand:o.brand,model:o.model,description:o.description,source_url:url,image_url:images[0],image_urls:images,capture_type:'structured_product',identity_review:true,availability:o.stock===0?'OutOfStock':o.stock>0?'InStock':''};const r=c.validate({schema:c.schema,permission_confirmed:true,page_url:url,records:[raw]},url).rows[0];if(!r?.image_url)return null;
  const meta=observation(o);return {key:c.recordKey(r),title:r.title,brand:r.brand,source:o.provider,url,image:r.image_url,classification:group,record:{...r,management_group:group,catalog155:meta},feedCost:null,reportedCost:meta.reported_cost,retail:null,officialObservation:meta,supplierObservation:true};
 }
 function draft(row,country,group,plan){const r=row?.record||row||{},p=row?.plan||plan||{},meta=r.catalog155||row?.officialObservation||{};const id=String(row?.id||row?.key||C().recordKey(r));return {id,source_key:C().recordKey(r),title:text(r.title,150),brand:text(r.brand,150),model:text(r.model,80),country,group:group||r.management_group,images:pictures(r),description:text(meta.description||r.description,8000),source_url:C().url(r.source_url),observation:observation(meta),plan:p,section:row?.section||'',saved:!!row?.id,publish_allowed:false,order_allowed:false,payment_allowed:false};}
 const api={category,titleGroup,categoryPath,decide,brandOK,accept,pictures,detailImages,observation,officialResult,draft};if(node)module.exports=api;else root.DCenterCatalog155=api;
})(typeof window==='undefined'?globalThis:window);
