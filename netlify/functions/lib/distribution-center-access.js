'use strict';
const auth=require('./distribution-center-auth');
const c=require('./distribution-center-core');
const activation=require('./igdc-center-activation.v1');
function headquartersScope(member,requested,headquartersRole){
 const country=requested===undefined||requested===null||requested===''?'KR':requested;
 if(typeof country!=='string'||!c.countries.has(country))throw c.error(403,'지원하지 않는 관리 국가입니다.');
 return {member_id:member.memberId,role:'director',owner:headquartersRole==='owner',headquarters:true,country,countries:[...c.countries]};
}
async function ownerScope(event,member,requested){await auth.requireOwner(event);return headquartersScope(member,requested,'owner');}
function makeScope({headquarters=auth.requireHeadquarters,db=activation.store}={}){return async function scope(event,member,grant,requested){
 if(auth.headquartersClaim(member)){const m=await headquarters(event,member);if(!m||m.memberId!==member.memberId||!['owner','admin'].includes(m.headquartersRole))throw c.error(403,'본사 권한 확인 필요');return headquartersScope(member,requested,m.headquartersRole);}
 const g=c.scope(member,grant,requested);
 // Phase 179: a national manager/director operates only their primary assigned market.
 // Preserve the existing explicitly approved multi-country seller policy.
 if(['manager','director'].includes(g.role)){
  if(g.country!==grant.country)throw c.error(403,'국가센터 관리자는 자신의 담당 국가만 관리할 수 있습니다.');
  g.countries=[grant.country];
 }
 return {...await activation.filterScope(g,requested,db),owner:false,headquarters:false};
};}
const scope=makeScope();
function requireSellerRecord(scope,grant){if((scope.owner||scope.headquarters)&&!c.sellerActive(grant,scope.country))throw c.error(409,'본사 관리 권한과 판매자 등록은 별개입니다. 승인된 판매자 계정이 필요합니다.');}
module.exports={scope,makeScope,ownerScope,requireSellerRecord};
