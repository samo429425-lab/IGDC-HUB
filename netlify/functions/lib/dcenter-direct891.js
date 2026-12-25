'use strict';
const C=require('./distribution-center-core');
const D=require('./dcenter-direct888');
const KEY='direct_hold891';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const actions=new Set(['direct_hold891','direct_restore891','direct_delete891']);
const held=row=>D.direct(row)&&row.details?.[KEY]?.active===true;
function requireDirect(g,row,b){
 if(!['manager','director'].includes(g.role)||!D.direct(row)||row.country!==g.country)throw C.error(403,'직접 등록 원장 관리자 권한 필요');
 if(b.confirmCountry!==g.country||b.confirmLifecycle!==true||b.id!==row.id||b.revision!==row.revision||b.section!==row.section)throw C.error(409,'상품·국가·섹션·버전을 다시 확인하세요.');
}
function plan(g,row,b){
 requireDirect(g,row,b);
 if(b.action==='direct_delete891'){
  if(!['draft','withdrawn'].includes(row.status)||row.details?.front_board178==='shown')throw C.error(409,'판매 중지·프론트 연결 해제 후 삭제하세요. 보류 기능으로 처리할 수 있습니다.');
  return {delete:true};
 }
 if(b.action==='direct_hold891'){
  const reason=typeof b.reason==='string'?b.reason.trim():'';
  if(held(row)||!reason||reason.length>500||!['draft','pending','approved','withdrawn'].includes(row.status))throw C.error(409,'보류 사유(1~500자) 및 현재 상태를 확인하세요.');
  return {patch:{status:'withdrawn',details:{...row.details,front_board178:'hidden',[KEY]:{active:true,reason,at:new Date().toISOString()}}}};
 }
 if(b.action==='direct_restore891'){
  if(!held(row)||row.status!=='withdrawn')throw C.error(409,'보류 상품 상태를 다시 확인하세요.');
  const details={...row.details,front_board178:'hidden'};delete details[KEY];
  return {patch:{status:'draft',details}};
 }
 throw C.error(400,'직접 등록 작업 오류');
}
function guard(row,b){if(held(row)&&!actions.has(b.action)&&!['registered_delete','front_unmatch'].includes(b.action))throw C.error(409,'보류 상품은 보류 해제 후 관리하세요.');}
function clean(details){const out={...details};delete out[KEY];return out;}
function preserve(row,patch){if(!patch.details)return patch;const details=clean(patch.details);if(held(row))details[KEY]=row.details[KEY];return {...patch,details};}
function cursor(q,g,filters){
 if(q.direct_cursor891===undefined)return false;
 if(q.direct_cursor891!=='1'||!['manager','director'].includes(g.role)||!['all','latest','reserve','section'].includes(q.direct_pool)||q.after891&&!UUID.test(q.after891))throw C.error(400,'직접 등록 조회 범위 오류');
 filters.order='id.asc';filters.offset='0';if(q.after891)filters.id='gt.'+q.after891;return true;
}
function page(rows,g,q){
 if(!Array.isArray(rows)||rows.length>50)throw C.error(503,'직접 등록 원장 응답 오류');
 let last=(q.after891||'').toLowerCase();
 for(const r of rows){if(!D.direct(r)||r.country!==g.country||!UUID.test(r.id||'')||r.id.toLowerCase()<=last||!Number.isSafeInteger(r.revision)||r.revision<0||(q.direct_pool!=='all'&&D.pool(r)!==q.direct_pool))throw C.error(503,'직접 등록 원장 범위·버전 불일치');last=r.id.toLowerCase();}
 return rows.length===50?last:null;
}
module.exports={KEY,actions,held,plan,guard,clean,preserve,cursor,page};
