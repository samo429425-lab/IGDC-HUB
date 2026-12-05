'use strict';
(function(root){
 const P=typeof module==='object'&&module.exports?require('./source-profile-core'):root.DCenterSourceProfile;
 const B=typeof module==='object'&&module.exports?require('./brand124-core'):root.DCenter124;
 const G=typeof module==='object'&&module.exports?require('./management-group103'):root.DCenter103Group;
 const norm=v=>String(v||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
 // Public wholesale references. Not verified supply contracts. RFQ sources never enter automatic browser scans.
 const registry=[
 {name:'셀루프 B2B',url:'https://selloop.co.kr/',groups:['beauty','fashion','outdoor','digital','daily','living','other'],route:'catalog',terms:'사업자 승인 후 도매가, 예치금·거래조건 확인'},
 {name:'도매포유',url:'https://www.dome4u.co.kr/',groups:['beauty','fashion','outdoor','digital','daily','living','other'],route:'catalog',terms:'사업자 전용, DB 다운로드·위탁 조건 확인'},
 {name:'필수플러스',url:'https://feelsooplus.com/',groups:['fashion','outdoor','digital','daily','living','other'],route:'catalog',terms:'사업자 회원, 가격은 로그인 후 확인, 선결제 조건 검토'},
 {name:'신상마켓',url:'https://sinsangmarket.kr/',groups:['fashion'],route:'contact',terms:'동대문 도소매 거래·회원 자격 및 사입 조건 확인'},
 {name:'소싱스타트',url:'https://www.sourcingstart.kr/',groups:['beauty','fashion','outdoor','digital','daily','food','living','other'],route:'contact',terms:'공급사 매칭·직접 공급 계약 문의'},
 {name:'시퀀스인터내셔널',url:'https://www.seqinter.com/ko/distribution/',groups:['beauty'],route:'rfq',terms:'수출 중심 B2B 견적·국내 판매권 별도 확인'},
 {name:'올데어코리아',url:'https://www.alltherekorea.com/ko/wholesale-how-to-order/',groups:['beauty'],route:'rfq',terms:'수출 중심 B2B·선금 조건, 무자금 미확인'},
 {name:'HMT KOREA',url:'https://www.hmtkorea.com/ko',groups:['beauty'],route:'rfq',terms:'수출 중심 화장품 도매·국내 공급 조건 확인'}
 ];
 function refs(group){return registry.filter(s=>s.groups.includes(group));}
 function catalogPage(u,group){if(u.hostname!=='selloop.co.kr'||u.pathname!=='/'||u.search)return '';const paths={beauty:'/category?g=beauty',fashion:'/category?g=fashion',outdoor:'/category/7',digital:'/category/3',daily:'/category?g=living',living:'/category/2'};return paths[group]?new URL(paths[group],u).href:'';}
 function apiRoute(row){try{const u=new URL(row.url||row.source_url),h=u.hostname;if(u.protocol!=='https:'||u.username||u.password||u.port)return null;
 if(P.ownerclanDetail(u))return {path:'ownerclan-read',body:{action:'detail',key:u.searchParams.get('selfcode')},provider:'ownerclan'};
 if(P.domesinDetail(u)&&/^TS\d{6,12}$/i.test(row.record?.model||row.model||''))return {path:'domesin-read',body:{action:'detail',key:(row.record?.model||row.model).toUpperCase()},provider:'domesin'};
 if(P.detailPath(u)&&/^(?:www\.)?domeggook\.com$/.test(h)&&/^\/[1-9]\d{0,14}\/?$/.test(u.pathname))return {path:'wholesale-detail',body:{action:'detail',provider:'domeggook',id:u.pathname.replace(/\//g,'')},provider:'domeggook'};
 if(P.detailPath(u)&&/^(?:domeme\.domeggook\.com|(?:www\.)?domeme\.com)$/.test(h)&&/^\/s\/[1-9]\d{0,14}\/?$/.test(u.pathname))return {path:'wholesale-detail',body:{action:'detail',provider:'domeme',id:u.pathname.split('/')[2]},provider:'domeme'};
 return null;}catch{return null;}}
 const connectionChecks=[{name:'도매꾹·도매매',url:'https://openapi.domeggook.com/ko/articles/API-%EC%8B%A0%EC%B2%AD-%EA%B0%80%EC%9D%B4%EB%93%9C-787a96cd',path:'wholesale-search',body:{action:'status',provider:'domeme'},settings:'DCENTER_DOMEGGOOK_API_KEY'},{name:'오너클랜',url:'https://ownerclan.com/V2/service/api-center-item.php',path:'ownerclan-read',body:{action:'status'},settings:'DCENTER_OWNERCLAN_TOKEN'},{name:'도매의신',url:'https://shop.domesin.com/index.html?p=my%2Fapi_manual.html',path:'domesin-read',body:{action:'status'},settings:'DCENTER_DOMESIN_KEY · DCENTER_DOMESIN_MEMBER · DCENTER_DOMESIN_HTTPS_CONFIRMED'},{name:'스페셜오퍼',url:'https://specialoffer.kr/',path:'wholesale',body:{action:'status',provider:'specialoffer'},settings:'DCENTER_SPECIALOFFER_API_KEY'}];
 function connectionState(d){if(d?.country!=='KR'||d.read_only!==true)return 'response_unverified';if(d.sandbox===true)return 'sandbox_only';return ['not_configured','configured_not_tested','https_endpoint_confirmation_required','provider_auth_denied','provider_rejected','provider_rate_limit','request_failed'].includes(d.status)?d.status:'status_unverified';}
 const apiGuides=[{name:'도매꾹·도매매',url:'https://openapi.domeggook.com/ko',terms:'사업자·API 승인, 상품·수량별 도매가·재고 조회'},{name:'오너클랜',url:'https://ownerclan.com/V2/service/api-center-item.php',terms:'판매사 인증 및 API 상품코드·단가·재고 조회'},{name:'도매의신',url:'https://shop.domesin.com/index.html?p=my%2Fapi_manual.html',terms:'판매회원 API, 상품·재고·주문 연동'},{name:'더망고',url:'https://manual.themango.co.kr/main',terms:'상품 수집·정책·마켓 전송 솔루션, 도매 계약 별도'},{name:'온채널 공급사',url:'https://onchannelnotice.oopy.io/guide/supplier',terms:'공급사 직접 입점·상품 자료·소비자 직배송, 판매 조건 확인'},{name:'Shopify Collective',url:'https://help.shopify.com/en/manual/online-sales-channels/shopify-collective/suppliers/price-lists',terms:'공급사가 판매사별 공급가를 제공하는 참고 모델, 국내 이용 가능 여부 별도'}];
 function explicitBrand(v){return !/^(?:미확인|미지정|기타|기타브랜드|상세정보참조|상품상세참조|상품상세설명참조|상품상세페이지참조|상세페이지참고|상세설명참고|상세참조|상세페이지참조|상세설명참조|브랜드없음|없음|노브랜드|unknown|none|no brand|n\/a)$/i.test(String(v||'').replace(/\s+/g,''))?String(v||'').trim():'';}
 function unavailable(r){return ['OutOfStock','SoldOut'].includes(r?.availability)||/(?:^|[\s\[（(])(?:품절|단종|판매종료|sold(?:\s*out)?)(?:$|[\s\]）)])/i.test(String(r?.title||''))||/(?:^|[\/_.-])(?:sold[-_]?out|sold|out[-_]?of[-_]?stock|품절|단종)(?:[\/_.-]|$)/i.test(String(r?.image_url||''));}
 function reviewIdentity(a,b){return !!a&&!!b&&!b.variant_conflict&&!unavailable(b)&&!!norm(a.title)&&norm(a.title)===norm(b.title)&&/^TS\d{6,12}$/i.test(b.model||'')&&a.source_url===b.source_url&&!!b.image_url;}
 function classifyDetail(candidate,detail,group,brands,mode){if(!candidate||!detail||unavailable(detail)||detail.variant_conflict||!detail.image_url||detail.capture_type!=='structured_product')return {ok:false,code:'detail_evidence_missing'};const a=explicitBrand(candidate.brand),b=explicitBrand(detail.brand);if(a&&b&&norm(B.canonical(a))!==norm(B.canonical(b)))return {ok:false,code:'explicit_brand_conflict'};if(candidate.model&&detail.model&&norm(candidate.model)!==norm(detail.model))return {ok:false,code:'model_conflict'};const cls=G.classify(detail.title),sameTitle=!!norm(candidate.title)&&norm(candidate.title)===norm(detail.title);if(cls!==group&&!(cls==='review'&&sameTitle&&G.classify(candidate.title)===group))return {ok:false,code:'detail_category_unverified'};
 const row={...detail,brand:b};if(mode==='brand'){const hits=brands.filter(x=>B.matches(x,row));if(hits.length!==1)return {ok:false,code:'detail_brand_unverified'};row.brand=B.canonical(hits[0]);if(a&&norm(B.canonical(a))!==norm(row.brand))return {ok:false,code:'candidate_brand_conflict'};}
 return {ok:true,row,code:'detail_identity_matched'};}
 const api={refs,registry,apiGuides,connectionChecks,connectionState,unavailable,reviewIdentity,catalogPage,apiRoute,classifyDetail,explicitBrand};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenter131=api;
})(typeof window==='undefined'?globalThis:window);
