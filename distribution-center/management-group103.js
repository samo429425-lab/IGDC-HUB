'use strict';
// Operational categories are independent of public placement sections.
(function(root){
 const groups=Object.freeze([
  {id:'beauty',label:'뷰티·화장품',sections:['home|home_1','distribution|distribution-sponsor']},
  {id:'fashion',label:'의류·패션',sections:['home|home_2','distribution|distribution-special']},
  {id:'outdoor',label:'신발·아웃도어',sections:['home|home_7','distribution|distribution-footwear']},
  {id:'digital',label:'디지털·소형가전',sections:['home|home_3','distribution|distribution-new']},
  {id:'daily',label:'생필품',sections:['home|home_5','distribution|distribution-others']},
  {id:'food',label:'푸드·식품',sections:['home|home_4']},
  {id:'living',label:'가구·리빙',sections:['home|home_right_bottom']},
  {id:'other',label:'기타 상품',sections:[]}
 ].map(x=>Object.freeze({...x,sections:Object.freeze(x.sections)})));
 const ids=Object.freeze(groups.map(x=>x.id));const allSections=Object.freeze(groups.flatMap(x=>x.sections));
 const valid=v=>typeof v==='string'&&ids.includes(v);
 function normalize(v){if(v==null||v==='')return '';if(!valid(v))throw Error('상품 대분류를 확인하세요.');return v;}
 function fromSection(section){return groups.find(g=>g.sections.includes(section))?.id||'';}
 function of(row){const v=row?.record?.management_group??row?.details?.management_group;return valid(v)?v:fromSection(row?.section)||'review';}
 const label=v=>groups.find(g=>g.id===v)?.label||'분류 확인 필요';
 function sourceMatch(group,source){if(!valid(group)||!source)return false;const c=source.category||'';if(['supplier','shop','manufacturer'].includes(source.type)||c==='직접 등록')return true;
  const mapping={'뷰티·화장품':['beauty'],'패션·의류':['fashion'],'신발·스포츠':['outdoor'],'전자·가전':['digital'],'식품·건강':['food','outdoor','digital'],'생활·주방·가구':['daily','living','other'],'자동차·아웃도어':['outdoor','other']};return mapping[c]?.includes(group)===true;
 }
 // Use whitelisted paths and IDs only. An explicit group takes precedence over legacy section.
 function expression(group,field){if(!['record','details'].includes(field))throw Error('분류 필드 오류');const path=field+'->>management_group';const missing=`or(${path}.is.null,${path}.eq.)`;
  if(group==='review')return `and(${missing},or(section.is.null,section.not.in.(${allSections.join(',')})))`;
  if(!valid(group))throw Error('상품 대분류 오류');const sec=groups.find(g=>g.id===group).sections;
  return sec.length?`or(${path}.eq.${group},and(${missing},section.in.(${sec.join(',')})))`:`${path}.eq.${group}`;
 }
 function filter(query,group,field){if(!group)return query;const e=expression(group,field);if(query.and)throw Error('분류 필터 충돌');if(query.or){query.and=`(or${query.or},${e})`;delete query.or;}else query.and=`(${e})`;return query;}
 const api={groups,ids,valid,normalize,fromSection,of,label,sourceMatch,expression,filter};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.DCenter103Group=api;
})(typeof window==='undefined'?globalThis:window);
