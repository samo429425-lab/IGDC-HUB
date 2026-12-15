'use strict';
// Public documentation reviewed 2026-12-15. Not an authenticated competitor account or supplier quotation.
(function(root){
 const sources=[
 {id:'daangn-store',platform:'daangn',url:'https://business.daangn.com/store-request-landing',fact:'비즈프로필 상품 판매 신청 및 사업자 확인·결제 수수료 조건',kind:'retail_channel'},
 {id:'gmarket-bulk',platform:'gmarket',url:'https://pics.esmplus.com/front/Manual/SellerGuide2/bulkItem.html',fact:'상품 일괄 등록과 개별 인증정보 관리',kind:'workflow'},
 {id:'gmarket-fee',platform:'gmarket',url:'https://item.esmplus.com/gmarket-service-fee.html',fact:'품목별 판매서비스 이용료 확인',kind:'pricing'},
 {id:'coupang-wing',platform:'coupang',url:'https://marketplace.coupang.com/wing',fact:'상품·가격·재고·주문·정산 관리',kind:'workflow'},
 {id:'coupang-fee',platform:'coupang',url:'https://marketplace.coupang.com/faq',fact:'판매자 실제 수수료 및 정산 조건 확인',kind:'pricing'},

 {id:'mango-collection',platform:'themango',url:'https://www.themango.co.kr/tmg/index.html?id=1&sid=1',fact:'상세 URL 20개 동시 수집, 공개 지원 사이트 762개, 검색·카테고리 대량 수집은 Pro 및 사이트별 설정 조건',kind:'collection'},
 {id:'mango-plans',platform:'themango',url:'https://www.themango.co.kr/tmg/provsair.php',fact:'Air 최소 월 139,000원·가입비 99,000원, Pro 최소 월 248,000원·가입비 299,000원 (VAT 별도, 추가 옵션 별도)',kind:'pricing'},
 {id:'windly-collection',platform:'windly',url:'https://domestic-guide.windly.cc/how-to-import-products-with-url',fact:'도매매·도매꾹·오너클랜 상품 상세 URL 최대 20개 수집 및 실패 재시도',kind:'collection'},
 {id:'windly-batch',platform:'windly',url:'https://guide.windly.cc/how-to-import-from-domeggook-domeme',fact:'검색·카테고리 일괄, 썸네일, 개별 상품 수집 지원',kind:'collection'},
 {id:'windly-order',platform:'windly',url:'https://domestic-guide.windly.cc/how-to-process-orders-automatically',fact:'연동된 3개 도매몰의 발주·송장 처리, 공급몰 예치금 사전 충전 필요',kind:'funding'},
 {id:'windly-plans',platform:'windly',url:'https://domestic-guide.windly.cc/pricing',fact:'국내 위탁 플랜별 관리상품 100개·300개·무제한; 월간·연간 결제',kind:'pricing'},
 {id:'windly-stock',platform:'windly',url:'https://guide.windly.cc/faq-product-pricing',fact:'지원 공급몰 실제 재고 적용 설정, 미지원 공급몰은 설정된 재고량 사용',kind:'inventory'},
 {id:'owner-products',platform:'ownerclan',url:'https://ownerclan.com/V2/service/faqList.php?service=products',fact:'판매회원 주문 및 결제 후 공급사 직배송; 상품 DB 다운로드',kind:'funding'},
 {id:'owner-api',platform:'ownerclan',url:'https://dev.ownerclan.com/V2/service/api-center-guide.php',fact:'GraphQL 운영·샌드박스 환경 및 JWT 인증',kind:'api'},
 {id:'owner-floor',platform:'ownerclan',url:'https://web3.ownerclan.com/V2/service/faqList.php?service=products',fact:'가격준수 상품은 DB의 지정 소비자가격 확인 필요',kind:'price_policy'}
 ];
 const profiles=[{id:'daangn',name:'당근',role:'retail_market_and_channel',funding:'account_specific',minimum_plan_fees_ex_vat:null},{id:'gmarket',name:'G마켓',role:'retail_market_and_channel',funding:'account_specific',minimum_plan_fees_ex_vat:null},{id:'coupang',name:'쿠팡',role:'retail_market_and_channel',funding:'account_specific',minimum_plan_fees_ex_vat:null},{id:'themango',name:'더망고',role:'collection_management_software',funding:'not_established',minimum_plan_fees_ex_vat:[{plan:'Air',monthly:139000,setup:99000},{plan:'Pro',monthly:248000,setup:299000}]},{id:'windly',name:'윈들리',role:'collection_management_software',funding:'pre_funded_auto_order',minimum_plan_fees_ex_vat:null},{id:'ownerclan',name:'오너클랜',role:'wholesale_marketplace',funding:'pay_before_dispatch',minimum_plan_fees_ex_vat:null}];
 // Search-visible product leads only. Never inserted as checkout, verified wholesale or active quote.
 const leads=[
 {brand:'Nike',model:'HV8150-017',seller:'G마켓 검색 목록',price:149000,kind:'search_display',shipping:3000,url:'https://www.gmarket.co.kr/n/search?keyword=%EB%82%98%EC%9D%B4%ED%82%A4%20%EB%B3%B4%EB%A9%94%EB%A1%9C',note:'공개 모델 표시가와 목록 배송비 3,000원; 동일 옵션·재고·결제액 미확인'},
 {brand:'Nike',model:'IM8336-100',seller:'G마켓 GO스포츠 목록',price:212500,kind:'search_display',shipping:0,url:'https://minishop.gmarket.co.kr/gointer/List?CategoryType=General&DisplayType=List&HasDiscount=False&HasMileage=False&HasStamp=False&IsFreeShipping=False&IsInternationalShipping=False&MaxPrice=0&MinPrice=0&NeedToGetSDBrandName=True&OnlyBoughtItem=False&Page=1&PageSize=120&Roles=System.String%5B%5D&SortType=HighestPrice&isStarDeliveryItem=False',note:'목록 무료배송 표시; 옵션·재고·결제액 미확인'},
 {brand:'Nike',model:'IM8336-100',seller:'나이키 코리아',price:219000,kind:'official_display',shipping:null,url:'https://www.nike.com/kr/t/%EB%B3%B4%EB%A9%94%EB%A1%9C-%ED%94%8C%EB%9F%AC%EC%8A%A4-%EB%82%A8%EC%84%B1-%EB%A1%9C%EB%93%9C-%EB%9F%AC%EB%8B%9D%ED%99%94-SUmL0LYm/IM8336-100',note:'공식 표시가, 옵션·결제액 미확인'},
 {brand:'Nike',model:'IM8336-100',seller:'이마트몰 검색',price:140160,kind:'search_discount_display',shipping:null,url:'https://emart.ssg.com/search.ssg?query=%EB%82%98%EC%9D%B4%ED%82%A4%EB%82%A8%EC%84%B1%EB%9F%B0%EB%8B%9D%ED%99%94',note:'검색 표시 할인가, 동일 옵션·배송·행사조건 미확인'},
 {brand:'Nike',model:'HV8150-017',seller:'이마트몰',price:149000,kind:'retail_display',shipping:null,url:'https://emart.ssg.com/item/itemView.ssg?itemId=1000870607036&salestrNo=6005&siteNo=6001',note:'판매가 149,000원; 행사 표시가 137,080원은 회원조건 가능, 옵션·배송 미확인'},
 {brand:'Nike',model:'HV8150-017',seller:'굿러너컴퍼니',price:175200,kind:'discount_display',shipping:null,url:'https://goodrunner.co.kr/product/detail.html?cate_no=1527&display_group=1&product_no=7897',note:'표시 할인가, 특정 옵션 재고 및 실제 결제액 미확인'},
 {brand:'Nike',model:'HM6803-019',seller:'LFmall 검색',price:137180,kind:'search_discount_display',shipping:null,url:'https://www.lfmall.co.kr/app/search/result/HM%206803',note:'검색 표시 할인액, 옵션·배송·재고 미확인'},
 {brand:'Nike',model:'IB1873-003',seller:'GS SHOP',price:139000,kind:'retail_display',shipping:3000,url:'https://m.gsshop.com/prd/prd.gs?prdid=1135960258',note:'기본가 139,000원, 상품쿠폰가 132,050원 별도; 옵션·실결제 미확인'},
 {brand:'Nike',model:'IB1873-008',seller:'GS SHOP 묶음배송 목록',price:115000,kind:'search_display',shipping:null,url:'https://m.gsshop.com/section/delivery/packageDelivery.gs?_=20260730125532&dtct_cd=DC01&mseq=409288&prdid=1130251780&ship_type=3200&shipprdid=33712897&suppCode=1037912',note:'목록 기본가, 할인 표시가 102,350원 별도; 유료배송·옵션·재고·결제액 미확인'}
 ];
 const date='2026-12-15';
 const norm=v=>typeof v==='string'?v.normalize('NFKC').trim().toLowerCase():'';
 const copy=v=>JSON.parse(JSON.stringify(v));
 function evidence(row){const r=row?.record||{},matched=row?.country==='KR'&&norm(r.brand)&&norm(r.model)?leads.filter(x=>norm(x.brand)===norm(r.brand)&&norm(x.model)===norm(r.model)):[];const original=r.retail?.currency==='KRW'&&Number.isSafeInteger(r.retail.value)&&r.retail.value>0&&r.retail.value<=1e9?r.retail.value:null;return {schema:'igdc.competitor-public-evidence/1',reviewed_date:date,profiles:copy(profiles),sources:copy(sources),leads:copy(matched).map(x=>({...x,original_display:original,display_difference:original===null?null:original-x.price,checkout_verified:false,wholesale_verified:false})),read_only:true,live_quote:false,authenticated:false,verified_price_advantage:false};}
 const api={evidence};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterCompetition454Evidence=api;
})(typeof window==='undefined'?globalThis:window);
