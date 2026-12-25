'use strict';
// Publication selection belongs to the existing Center release, not a second ledger.
const Center=require('./distribution-center-core');
const Release=require('./igdc-front-source-release.v1');
const Evidence=require('./igdc-center-market-evidence.v1');
const Source=require('./igdc-front-source-policy.v1');
const KEY='front_board178';
const actions=new Set(['front_stage','front_match','front_unmatch']);
const eq=v=>'eq.'+v;
const err=Center.error;
function marker(row){return row?.details?.[KEY];}
function details(row,value){return {...(row.details||{}),[KEY]:value};}
function preserve(row,patch){if(!patch.details)return patch;const d={...patch.details};delete d[KEY];if(marker(row)!==undefined)d[KEY]=marker(row);return {...patch,details:d};}
function verifyRow(rows,field,value){if(!Array.isArray(rows)||rows.length>1||rows.some(x=>x?.[field]!==value))throw err(503,'공개 원장 응답 불일치');return rows[0];}
async function plan({db,g,row,b,routerEnabled}){
 if(!actions.has(b.action))throw err(400,'배치 작업 오류');
 if(!['manager','director'].includes(g.role))throw err(403,'상품 배치 관리 권한 필요');
 if(!row||!b||row.id!==b.id||!Center.allowed(g,{memberId:g.member_id},row)||!Number.isSafeInteger(b.revision)||b.revision<0||row.revision!==b.revision)throw err(409,'국가 또는 상품 버전 불일치');
 if(b.confirmCountry!==g.country)throw err(400,'관리 국가 확인 필요');
 if(b.action==='front_stage'){
  if(!Center.sections.some(x=>x.id===b.section))throw err(400,'섹션 선택 오류');
  if(!['draft','withdrawn'].includes(row.status))throw err(409,'판매 중지 후 배치 섹션을 변경하세요.');
  return {patch:{section:b.section,details:details(row,'hidden'),...(row.section!==b.section?{verification_status:'unverified',verification_note:''}:{})},result:'staged'};
 }
  if(b.section!==row.section||!Center.sections.some(x=>x.id===b.section))throw err(409,'상품의 배정 섹션을 다시 확인하세요.');
 const release=await Release.current(db,g.country),conf=await Release.configuration(db,g.country);
 const selected=release&&Source.plan(release.policy).some(x=>x.section===row.section&&x.requestedSource!=='hq');
 const active=!!(selected&&conf.activation?.enabled===true&&conf.activation.revision===release.activation_revision);
 if(!g.headquarters&&conf.activation?.enabled!==true)throw err(403,'본사에서 해당 국가의 국가센터 운영권을 먼저 승인하세요.');
 if(b.action==='front_unmatch')return {patch:{details:details(row,'hidden')},result:'unmatch_saved'};
 if(['latest','reserve'].includes(row.details?.direct_pool888))throw err(409,'직접 상품을 먼저 섹션 예비 배치하세요.');
 if(g.country!==Release.MARKET)throw err(409,'해당 국가의 판매 가격·공개 정책이 승인되지 않았습니다.');
 if(!routerEnabled)throw err(409,'국가센터 공개 라우터 연결 필요');
 const grant=verifyRow(await db('dcenter_grants',{member_id:eq(row.seller_id),limit:'2'}),'member_id',row.seller_id);
 const evidence=verifyRow(await db(Evidence.TABLE,{product_id:eq(row.id),country:eq(g.country),limit:'2'}),'product_id',row.id);
 const next={...row,details:details(row,'shown')};
 if(!Release.publicCard(next,grant,g.country,row.section,evidence))throw err(409,'공개 조건 미충족: 판매 승인·재고·순이익·국가별 공급 증빙을 확인하세요.');
 return {patch:{details:next.details},result:active?'match_saved':'ready_source_approval_required'};
}
 // Confirm the exact row and changed fields returned by a conditional PATCH.
 // An ambiguous response is not a definitive rejection; caller must re-read.
 function confirmUpdate(rows,row,patch){
  if(!Array.isArray(rows))throw err(503,'상품 변경 결과 미확인 · 원장 재조회 필요');
  if(rows.length===0)throw err(409,'동시 변경 충돌');
  const p=rows[0];if(rows.length!==1||!p||p.id!==row.id||p.country!==row.country||p.seller_id!==row.seller_id||p.revision!==row.revision+1||p.section!==(patch.section??row.section)||p.status!==(patch.status??row.status))throw err(503,'상품 변경 결과 불일치 · 원장 재조회 필요');
  for(const k of ['stock','verification_status','verification_note'])if(Object.hasOwn(patch,k)&&p[k]!==patch[k])throw err(503,'상품 변경 상태 미확인 · 원장 재조회 필요');
  if(patch.details&&marker(p)!==marker(patch))throw err(503,'배치 상태 미확인 · 원장 재조회 필요');
  return p;
 }
 module.exports={KEY,actions,marker,details,preserve,plan,confirmUpdate};
