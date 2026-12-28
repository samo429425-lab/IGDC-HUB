'use strict';
// Candidate stages are metadata in the existing private acquisition archive.
// They are not public slots, products, seller grants, or a second database.
const C=require('./distribution-center-core');
const G=require('../../../distribution-center/management-group103');
const K=require('../../../distribution-center/catalog155-core');
const err=C.error;
const pools=new Set(['latest','reserve','staged']);
function pool(row){return row.section?'staged':row.record?.board205==='reserve'?'reserve':'latest';}
function filter(q,f,section){
 if(!pools.has(q.board_pool)||q.groups==='1'||q.management_group||q.mode||q.host||q.brand||Object.hasOwn(q,'brand_exact')||q.search||q.section_empty||q.board_id!==undefined)throw err(400,'후보 원장 조회 조건 오류');
 // Cursor is scoped by the original archive member and country, not a global queue.
 f.order='id.asc';
 if(q.after!==undefined){if(!/^[a-f0-9]{64}$/.test(q.after)||Number(q.offset||0)!==0)throw err(400,'후보 원장 조회 위치 오류');f.id='gt.'+q.after;}
 if(q.board_pool==='staged'){if(!q.section)throw err(400,'배치 섹션 확인');f.section='eq.'+section(q.section);}
 else{if(q.section)throw err(400,'후보 원장 섹션 필터 충돌');
  // Older archive rows may represent an unassigned section with NULL rather than ''.
  // Match both without dropping the original member/country scope.
  const unassigned='or(section.is.null,section.eq."")';
  if(q.board_pool==='reserve'){f.or='(section.is.null,section.eq."")';f['record->>board205']='eq.reserve';}
  else f.and='('+unassigned+',or(record->>board205.is.null,record->>board205.neq.reserve))';
 }
 if(q.board_group!==undefined){if(!G.valid(q.board_group)&&q.board_group!=='review')throw err(400,'상품군 필터 확인');const e=G.expression(q.board_group,'record');if(f.and)f.and='('+f.and.slice(1,-1)+','+e+')';else if(f.or){f.and='(or'+f.or+','+e+')';delete f.or;}else f.and='('+e+')';}
 if(q.board_lane!==undefined){if(!['brand','wholesale','direct','legacy'].includes(q.board_lane))throw err(400,'리서치 출처 필터 확인');f['record->>research_lane626']=q.board_lane==='legacy'?'is.null':'eq.'+q.board_lane;}
}
function move(row,b,{country,linked,held}){
 if(row.country!==country||b.confirmCountry!==country||!pools.has(b.from)||!pools.has(b.to)||pool(row)!==b.from)throw err(409,'후보 상태 또는 국가 변경 · 재조회 필요');
 if(row.pinned)throw err(409,'고정 상품 보호 · 고정 해제 후 변경');
 if(!Array.isArray(linked))throw err(503,'판매 등록 연결 검증 실패');
 if(linked.length)throw err(409,'이미 등록된 상품은 등록 원장에서 관리하세요.');
 if(held)throw err(409,'공급처 승인 대기 상품은 원본 검토만 가능합니다.');
 if(!row.record||!row.record.title)throw err(409,'원본 상품 자료 확인 필요');
 const allowed={latest:['reserve','staged'],reserve:['latest','staged'],staged:['reserve','staged']};
 if(!allowed[b.from].includes(b.to))throw err(400,'최신 리서치 또는 미배치 → 섹션 예비 배치 순서 확인');
 let destination='';
 if(b.to==='staged'){
  if(b.auto===true){if(b.section)throw err(400,'자동 분류와 수동 섹션 충돌');const r=row.record;const result=require('./commerce-product-ranking.v1').strictPlacementSectionKeys({...r,productName:r.title,category:r.category_path||r.category});const keys=result.keys.filter(k=>C.sections.some(x=>x.id===k)&&G.fromSection(k)===G.of(row));b={...b,section:keys.find(k=>k.startsWith('distribution|'))||keys[0]||''};}if(!C.sections.some(x=>x.id===b.section))throw err(400,'배치 섹션 오류');
  const r=row.record,group=G.of(row),target=G.fromSection(b.section);
  if(!G.valid(group)||target&&target!==group)throw err(409,'상품 분류와 배치 섹션을 확인하세요.');
  if(r.identity_review||r.variant_conflict||r.capture_type==='catalog_group'||r.catalog155?.image_reuse==='denied'||r.catalog155?.detail_state==='unavailable'||!K.pictures(r).length)throw err(409,'상품 식별·이미지·자료 이용 조건 확인 필요');
  destination=b.section;
 }else if(b.section!==undefined&&b.section!=='')throw err(400,'미배치 목록에는 섹션을 지정하지 않습니다.');
 // Do not modify plan, sourcing, rights, image, price, seller, or original URL.
 return {section:destination,record:{...row.record,board205:b.to==='latest'?'latest':'reserve'}};
}
module.exports={pool,filter,move};
