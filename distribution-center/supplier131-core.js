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
 function explicitBrand(v){return !/^(?:미확인|미지정|기타|기타브랜드|상세참조|상세페이지참조|상세설명참조|브랜드없음|없음|노브랜드|unknown|none|no brand|n\/a)$/i.test(String(v||'').replace(/\s+/g,''))?String(v||'').trim():'';}
 function classifyDetail(candidate,detail,group,brands,mode){if(!candidate||!detail||detail.variant_conflict||!detail.image_url||detail.capture_type!=='structured_product')return {ok:false,code:'detail_evidence_missing'};const a=explicitBrand(candidate.brand),b=explicitBrand(detail.brand);if(a&&b&&norm(B.canonical(a))!==norm(B.canonical(b)))return {ok:false,code:'explicit_brand_conflict'};if(candidate.model&&detail.model&&norm(candidate.model)!==norm(detail.model))return {ok:false,code:'model_conflict'};const cls=G.classify(detail.title),sameTitle=!!norm(candidate.title)&&norm(candidate.title)===norm(detail.title);if(cls!==group&&!(cls==='review'&&sameTitle&&G.classify(candidate.title)===group))return {ok:false,code:'detail_category_unverified'};
 const row={...detail,brand:b};if(mode==='brand'){const hits=brands.filter(x=>B.matches(x,row));if(hits.length!==1)return {ok:false,code:'detail_brand_unverified'};row.brand=B.canonical(hits[0]);if(a&&norm(B.canonical(a))!==norm(row.brand))return {ok:false,code:'candidate_brand_conflict'};}
 return {ok:true,row,code:'detail_identity_matched'};}
 const api={refs,registry,catalogPage,apiRoute,classifyDetail,explicitBrand};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenter131=api;
})(typeof window==='undefined'?globalThis:window);
