'use strict';
const Auth=require('./distribution-center-auth'),Access=require('./distribution-center-access'),DB=require('./distribution-center-db-config'),Core=require('./distribution-center-core');
async function ownGrant(id){
 const {url,key}=DB.resolve();const r=await fetch(url.replace(/\/$/,'')+'/rest/v1/dcenter_grants?'+new URLSearchParams({member_id:'eq.'+id,limit:'2'}),{headers:{apikey:key,Authorization:'Bearer '+key},signal:AbortSignal.timeout(8000),redirect:'error'});
 if(!r.ok)throw Core.error(503,'국가 관리 권한 조회 실패');const rows=await r.json();if(!Array.isArray(rows)||rows.length>1||rows.some(x=>x.member_id!==id))throw Core.error(503,'국가 관리 권한 응답 불일치');return rows[0]||null;
}
function makeGuard({authenticate=Auth.authenticateMember,grant=ownGrant,scope=Access.scope}={}){
 return async function guard(event){
  const m=await authenticate(event),g=await scope(event,m,Auth.headquartersClaim(m)?null:await grant(m.memberId),event.headers?.['x-dcenter-country']||event.headers?.['X-DCenter-Country']);
  if(!g||!['manager','director'].includes(g.role)||g.country!=='KR'||g.member_id!==m.memberId)throw Core.error(403,'한국 담당 국가 또는 본사 관리자 권한 필요');
  return {...m,researchScope:g};
 };
}
module.exports={makeGuard,requireResearch:makeGuard()};
