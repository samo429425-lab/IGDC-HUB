'use strict';
// One guarded transaction for destructive actions. No fall-back to partial REST deletes.
const C=require('./distribution-center-core');
const archiveId=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
const productId=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const registeredActions=new Set(['registered_delete','registered_reserve']);
async function execute({db,g,member,row,b,archive=false}){
 const action=archive?'archive_delete':b.action;
 if(!['manager','director'].includes(g.role)||!member?.memberId)throw C.error(403,'상품 삭제·미배치 복원 관리자 권한 필요');
 if(b.confirmCountry!==g.country||b.confirmLifecycle!==true||row.country!==g.country||row.id!==b.id||row.revision!==b.revision||!Number.isSafeInteger(b.revision)||b.revision<0)throw C.error(409,'선택 상품·국가·버전 재확인 필요');
 if(archive){if(!archiveId(b.id)||row.member_id!==member.memberId||row.pinned!==false)throw C.error(409,'본인 저장 상품 및 고정 해제 확인 필요');}
 else {if(!registeredActions.has(action)||!productId(b.id)||row.seller_id!==member.memberId||!['draft','withdrawn'].includes(row.status)||b.section!==row.section)throw C.error(409,'본인 등록 상품만 가능 · 판매 중지 및 섹션 확인 필요');if(action==='registered_reserve'&&!archiveId(row.details?.archive_id))throw C.error(409,'저장 원본 없는 직접 등록 상품은 미배치 복원 불가');}
 const ar=b.archive_revision??null;if(ar!==null&&(!Number.isSafeInteger(ar)||ar<0))throw C.error(400,'저장 상품 버전 오류');
 let data;try{data=await db('rpc/dcenter_product_lifecycle_v574',{},'POST',{p_action:action,p_id:b.id,p_revision:b.revision,p_country:g.country,p_actor:member.memberId,p_archive_revision:ar});}catch(e){if(e.statusCode===409)throw C.error(409,'연결 상품·주문/문의 기록·고정·버전 보호 또는 상태 변경 · 재조회 필요');throw C.error(503,'삭제/복원 결과 미확인 · DB 574 설치 및 원장 재조회 필요');}
 const v=data?.[0]?.result;if(!Array.isArray(data)||data.length!==1||v?.id!==b.id||v.country!==g.country||v.action!==action||v.deleted!==true||v.publicSnapshotConfirmed!==false||(!archive&&(v.archive_id!==(row.details?.archive_id||null)||(action==='registered_reserve'&&(v.pool!=='reserve'||!Number.isSafeInteger(v.archive_revision)||(ar!==null&&v.archive_revision!==ar+1))))))throw C.error(503,'삭제/복원 응답 불일치 · 원장 재조회 필요');
 return v;
}
module.exports={registeredActions,execute};
