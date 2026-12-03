'use strict';
const auth=require('./lib/distribution-center-auth'),access=require('./lib/distribution-center-access'),D=require('./lib/distribution-center-discovery'),C=require('../../distribution-center/wholesale83-core');
const response=(statusCode,data)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify({schema:'igdc.domesin-read/1',read_only:true,...data})});
function parse(q){if(!q||!['status','detail'].includes(q.action)||q.action==='detail'&&(typeof q.key!=='string'||!/^[A-Za-z0-9_-]{1,20}$/.test(q.key)))throw Error('request_invalid');return {action:q.action,key:q.action==='detail'?q.key:null};}
async function read(q,{fetcher=fetch,key='',member='',tlsConfirmed=false,now=Date.now()}={}){
 if(!key||!member)return {status:'not_configured'};
 // Provider docs currently advertise HTTP for this endpoint. Never send secrets over HTTP.
 if(!tlsConfirmed)return {status:'https_endpoint_confirmation_required'};
 if(q.action==='status')return {status:'configured_not_tested'};
 let r;try{r=await fetcher('https://data.domesin.com/API/v13/item_info.php',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:new URLSearchParams({api_key:key,m_id:member,icode:q.key}),redirect:'error',signal:AbortSignal.timeout(6500)});}catch(e){return {status:e?.name==='TimeoutError'?'provider_timeout':'provider_network_or_tls_error'};}
 if(!r.ok)return {status:'provider_http_error',http:r.status};
 try{const p=await D.boundedJson(r);if(p?.code!=='0000')return {status:'provider_rejected'};if(!Array.isArray(p.items)||p.items.length!==1||p.items[0]?.icode!==q.key)return {status:'provider_identity_or_schema_invalid'};return {status:'observed',offer:C.domesinOffer(p.items[0],q.key,now)};}catch(e){return {status:e.message==='adult_status_not_eligible'?e.message:'provider_schema_invalid'};}
}
exports.handler=async e=>{let stage='request';try{if(e.httpMethod!=='POST')return response(405,{stage,status:'method_not_allowed'});if(typeof e.body!=='string'||e.body.length>1000)return response(400,{stage,status:'request_invalid'});let q;try{q=parse(JSON.parse(e.body));}catch{return response(400,{stage,status:'request_invalid'});}stage='authorization';const m=await auth.requireOwner(e),g=await access.scope(e,m,null,e.headers?.['x-dcenter-country']||e.headers?.['X-DCenter-Country']);if(!g.owner||g.country!=='KR')return response(403,{stage,status:'kr_owner_required'});stage='rate_limit';D.throttle(m.memberId,'site');stage='provider_read';return response(200,{country:'KR',stage,...await read(q,{key:String(process.env.DCENTER_DOMESIN_KEY||'').trim(),member:String(process.env.DCENTER_DOMESIN_MEMBER||'').trim(),tlsConfirmed:process.env.DCENTER_DOMESIN_HTTPS_CONFIRMED==='true'})});}catch(err){return response(err.statusCode||503,{stage,status:'request_failed'});}};
exports.parse=parse;exports.read=read;
