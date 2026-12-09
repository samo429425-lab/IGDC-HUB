'use strict';
// Operational categories are independent of public placement sections.
(function(root){
 const groups=Object.freeze([
  {id:'beauty',label:'뷰티·화장품',sections:['home|home_1','distribution|distribution-sponsor']},
  {id:'fashion',label:'의류·패션',sections:['home|home_2','distribution|distribution-special']},
  {id:'outdoor',label:'신발·아웃도어',sections:['home|home_7','distribution|distribution-footwear']},
  {id:'digital',label:'디지털·소형가전',sections:['home|home_3','distribution|distribution-new']},
  {id:'daily',label:'생필품·주방용품',sections:['home|home_5','distribution|distribution-others']},
  {id:'food',label:'푸드·식품',sections:['home|home_4','distribution|distribution-extra']},
  {id:'living',label:'가구·리빙',sections:['home|home_right_bottom']},
  {id:'other',label:'기타 상품',sections:['distribution|distribution-misc']}
 ].map(x=>Object.freeze({...x,sections:Object.freeze(x.sections)})));
 const ids=Object.freeze(groups.map(x=>x.id));const allSections=Object.freeze(groups.flatMap(x=>x.sections));
 const valid=v=>typeof v==='string'&&ids.includes(v);
 function normalize(v){if(v==null||v==='')return '';if(!valid(v))throw Error('상품 대분류를 확인하세요.');return v;}
 function fromSection(section){return groups.find(g=>g.sections.includes(section))?.id||'';}
 function of(row){const v=row?.record?.management_group??row?.details?.management_group;return valid(v)?v:fromSection(row?.section)||'review';}
 const label=v=>groups.find(g=>g.id===v)?.label||'분류 확인 필요';
 function cleanTitle(value){let t=String(value??'').normalize('NFKC').replace(/\s+/g,' ').trim();const a=t.split(/\s*>\s*/);if(a.length>1&&a.every(x=>x===a[0]))return a[0];const m=t.match(/^(.{4,}?)\s+\1$/u);return m?m[1]:t;}
 function classify(value){const t=cleanTitle(value);if(!t)return 'review';
  const overrides=[['beauty',/쿠션\s*팩트|메이크업\s*쿠션|쿠션\s*파운데이션/i],['other',/반려동물|강아지|고양이|애견|애묘|반려견|반려묘|펫용품|\bpet\s+(?:clothes|clothing|apparel|shirt|coat|dress)\b|\b(?:dog|cat)\s+(?:clothes|clothing|apparel|shirt|coat|dress)\b|문구|펜슬\s*케이스|테프론\s*테이프|완구|장난감|cat litter|pet supplies|stationery/i],['digital',/커피머신|커피메이커|전기포트|전기밥솥|에어프라이어|블렌더|믹서기|전동\s*다지기|coffee\s*(?:machine|maker)|electric\s*kettle|air\s*fryer|휴대폰\s*케이스|갤럭시.*케이스|아이폰.*케이스|마우스패드|데스크\s*(?:장\s*)?패드|커피.*(?:워머|전기)|전기.*손난로|배터리.*손난로|가습기|드라이기|고데기|보풀제거기/i],['living',/서랍장|수납장|정리함|수납함|정리대|수납케이스|정리\s*수납|화장대|발매트|규조토매트|쿠션|담요|침구|소파|침대|책상|가구|커튼|furniture|storage box/i],['fashion',/파우치|화장품\s*(?:가방|캐리어)|에코백|숄더\s*백|크로스\s*백|핸드백|토트\s*백|백팩|가방|목도리|머플러|넥워머|레그워머|handbag|pouch/i],['daily',/주방용품|조리도구|프라이팬|후라이팬|냄비|도마|식기|그릇|접시|커피잔|찻잔|머그잔|텀블러|밀폐용기|키친툴|kitchenware|cookware|tableware|frying\s*pan|cutting\s*board|coffee\s*cup|food\s*container|공병|스프레이\s*용기|펌핑기|핫팩|샤워타월|샤워\s*타월|수건|수세미|빨래|세탁|청소용품|보풀제거\s*.*브러쉬/i],['outdoor',/등산화|운동화|러닝화|슬리퍼|털장화|장화|신발|스니커즈|구두|샌들|캠핑용|텐트|운동용품|sneaker|\bshoes?\b/i]];
  for(const [k,r] of overrides)if(r.test(t))return k;
  const rules={beauty:/화장품|스킨케어|세럼|앰플|토너|선크림|수분크림|보습크림|립스틱|파운데이션|쿠션팩트|샴푸|트리트먼트|향수|클렌징|바디워시|바디로션|cosmetic|skincare|serum|lipstick|perfume|shampoo/i,fashion:/의류|티셔츠|바지|재킷|자켓|원피스|코트|스커트|셔츠|양말|모자|니트|장갑|패딩|clothing|\bshirt\b|jacket|trousers|dress|hoodie/i,outdoor:/스포츠|등산|캠핑|헬스용품|덤벨|running shoe|camping|\btent\b/i,digital:/가전|전자기기|청소기|노트북|스마트폰|이어폰|충전기|선풍기|라디오|전기포트|humidifier|vacuum|laptop|smartphone|earbud|charger|appliance/i,daily:/세제|화장지|휴지|물티슈|위생용품|치약|칫솔|detergent|toilet paper|tissue|wipes/i,food:/식품|라면|과자|음료|커피|쌀|건강식품|김치|noodle|snack|beverage|coffee|\brice\b|food/i,living:/의자|조명|\bbed\b|bedding|\bdesk\b|\bchair\b|lighting/i,other:/육아용품|배변패드|공구|자동차용품|\btoys?\b/i};
  const found=Object.keys(rules).filter(k=>rules[k].test(t));return found.length===1?found[0]:'review';}
 function retailMarket(source){try{const h=new URL(source.url).hostname.toLowerCase();return ['gmarket.co.kr','gmarket.com','auction.co.kr','coupang.com','daangn.com','karrotmarket.com','11st.co.kr','amazon.com','amazon.co.jp','amazon.co.uk','ebay.com','aliexpress.com','daisomall.co.kr','smartstore.naver.com','shopping.naver.com','lotteon.com','ssg.com','temu.com'].some(d=>h===d||h.endsWith('.'+d));}catch{return true;}}
 function sourcingAllowed(source){if(!source||retailMarket(source))return false;return ['supplier','brand','manufacturer'].includes(source.type)||source.type==='shop'&&source.discountWholesale===true&&/^(?:www\.)?domaejangteo\.com$/i.test(new URL(source.url).hostname);}
 function sourceTypeMatch(type,source){return sourcingAllowed(source)&&(type==='all'?['supplier','shop'].includes(source.type):type==='registered'?!!source.id:source.type===type);}
 const manufacturerGroups={'samsung.com':['digital'],'lg.com':['digital'],'apgroup.com':['beauty'],'lghnh.com':['beauty','daily','food'],'cj.co.kr':['food'],'sony.com':['digital'],'panasonic.com':['digital'],'bosch.com':['digital'],'nestle.com':['food']};
 const brandGroups={'locknlock.com':['daily','living'],'hanssem.com':['living'],'monami.com':['other'],'yuhan-kimberly.co.kr':['daily'],'ikea.com':['living'],'tefal.com':['digital','living'],'corelle.com':['living'],'3m.com':['daily','other'],'muji.com':['fashion','daily','living','other'],'hyundai.com':['other'],'kia.com':['other'],'hankooktire.com':['other'],'continental.com':['other'],'bridgestone.com':['other'],'snowpeak.com':['outdoor','fashion'],'decathlon.com':['outdoor','fashion'],'thenorthface.com':['outdoor','fashion']};
 function declaredGroups(source){try{const h=new URL(source.url).hostname.replace(/^www\./,'');const find=table=>Object.entries(table).find(([k])=>h===k||h.endsWith('.'+k))?.[1];return (source.type==='manufacturer'?find(manufacturerGroups):find(brandGroups))||null;}catch{return null;}}

 function sourceMatch(group,source){if(!valid(group)||!sourcingAllowed(source))return false;const c=source.category||'';const known=declaredGroups(source);if(known)return known.includes(group);if(Array.isArray(source.managementGroups))return source.managementGroups.includes(group);if(source.type==='manufacturer')return false;if(c==='직접 등록')return false;if(['supplier','shop'].includes(source.type))return true;
  const mapping={'뷰티·화장품':['beauty'],'패션·의류':['fashion'],'신발·스포츠':['outdoor'],'전자·가전':['digital'],'식품·건강':['food'],'생활·주방·가구':['daily','living','other'],'자동차·아웃도어':['outdoor','other'],'방송·촬영':['digital']};return mapping[c]?.includes(group)===true;
 }
 // Use whitelisted paths and IDs only. An explicit group takes precedence over legacy section.
 function expression(group,field){if(!['record','details'].includes(field))throw Error('분류 필드 오류');const path=field+'->>management_group';const missing=`or(${path}.is.null,${path}.eq.)`;
  if(group==='review')return `and(${missing},or(section.is.null,section.not.in.(${allSections.join(',')})))`;
  if(!valid(group))throw Error('상품 대분류 오류');const sec=groups.find(g=>g.id===group).sections;
  return sec.length?`or(${path}.eq.${group},and(${missing},section.in.(${sec.join(',')})))`:`${path}.eq.${group}`;
 }
 function filter(query,group,field){if(!group)return query;const e=expression(group,field);if(query.and)throw Error('분류 필터 충돌');if(query.or){query.and=`(or${query.or},${e})`;delete query.or;}else query.and=`(${e})`;return query;}
 const api={groups,ids,valid,normalize,fromSection,of,label,cleanTitle,classify,retailMarket,sourcingAllowed,sourceTypeMatch,sourceMatch,expression,filter};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.DCenter103Group=api;
})(typeof window==='undefined'?globalThis:window);
