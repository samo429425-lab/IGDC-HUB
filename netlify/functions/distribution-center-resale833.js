'use strict';
// No public account configuration, no payout/transfer/checkout endpoint.
const A=require('./lib/distribution-center-auth'),DB=require('./lib/distribution-center-db-config'),Access=require('./lib/distribution-center-access'),C=require('./lib/resale833-core');
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'},body:JSON.stringify(body)});
async function grant(member){const {url,key}=DB.resolve();const r=await fetch(url+'/rest/v1/dcenter_grants?'+new URLSearchParams({member_id:'eq.'+member.memberId,select:'member_id,country,role,active,additional_countries,hq_approved,scope_revision',limit:'2'}),{headers:{apikey:key,Authorization:'Bearer '+key},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4500)});if(!r.ok)throw Error('grant_unavailable');const rows=await r.json();if(!Array.isArray(rows)||rows.length!==1)throw Error('grant_unavailable');return rows[0];}
function makeHandler({auth=A.authenticateMember,headquarters=A.requireHeadquarters,readGrant=grant,scope=Access.scope,env=process.env}={}){
 return async e=>{try{
 if(e.httpMethod!=='GET')return reply(405,{status:'read_only'});
 const q=e.queryStringParameters||{};if(Object.keys(q).some(k=>!['action','country'].includes(k))||!['status','account'].includes(q.action)||q.country!=='KR')return reply(400,{status:'invalid_request'});
 const m=await auth(e);let allowed=false;
 if(A.headquartersClaim(m)){const h=await headquarters(e,m);allowed=h?.memberId===m.memberId&&['owner','admin'].includes(h.headquartersRole);}
 else {const g=await readGrant(m),s=await scope(e,m,g,'KR');let approved=[];try{approved=JSON.parse(env.IGDC_RESALE_KR_ACCOUNT_MEMBER_ALLOWLIST||'[]');}catch{}allowed=s?.country==='KR'&&['manager','director'].includes(s.role)&&Array.isArray(approved)&&approved.includes(m.memberId)&&g.active===true&&g.hq_approved===true;}
 if(!allowed)return reply(403,{status:'forbidden'});
 const a=C.account(env);
 if(q.action==='status')return reply(200,{status:'review_only',accountConfigured:!!a,livePayment:false,liveReservation:false,liveDispatch:false,liveRefund:false});
 if(!a)return reply(409,{status:'account_not_configured'});
 return reply(200,{status:'approved_account',country:'KR',...a,livePayment:false});
 }catch(err){return reply(err.statusCode===401?401:err.statusCode===403?403:503,{status:'authorization_or_configuration_unavailable'});}};
}
exports.makeHandler=makeHandler;exports.handler=makeHandler();
