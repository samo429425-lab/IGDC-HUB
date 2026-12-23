'use strict';
// Official Naver SearchAd read-only keyword lookup. Not a shopping offer count.
const crypto=require('crypto');
const auth=require('./lib/distribution-center-auth');
const access=require('./lib/distribution-center-access');
const D=require('./lib/distribution-center-discovery');
const C=require('../../distribution-center/wholesale78-core');
const PATH='/keywordstool';
const response=(statusCode,data)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify({schema:'igdc.wholesale-demand/1',read_only:true,...data})});
function parse(q){if(!q||!['status','keyword'].includes(q.action))throw Error('request_invalid');return {action:q.action,keyword:q.action==='keyword'?C.keyword(q.keyword):null};}
async function read(q,{fetcher=fetch,keys={},now=Date.now()}={}){
 const {customer,apiKey,secret}=keys;if(!customer||!apiKey||!secret||!/^\d{1,20}$/.test(customer))return {status:'not_configured'};
 if(q.action==='status')return {status:'configured_not_tested'};
 const timestamp=String(now),signature=crypto.createHmac('sha256',secret).update(`${timestamp}.GET.${PATH}`).digest('base64');const u=new URL('https://api.searchad.naver.com'+PATH);u.searchParams.set('hintKeywords',q.keyword);u.searchParams.set('showDetail','1');let r;
 try{r=await fetcher(u.href,{method:'GET',headers:{Accept:'application/json','X-Timestamp':timestamp,'X-API-KEY':apiKey,'X-Customer':customer,'X-Signature':signature},redirect:'error',signal:AbortSignal.timeout(6500)});}catch(e){return {status:e?.name==='TimeoutError'?'provider_timeout':'provider_network_error'};}
 if(!r.ok)return {status:r.status===401||r.status===403?'provider_auth_denied':r.status===429?'provider_rate_limit':'provider_http_error',http:r.status};
 try{return C.keywordResult(await D.boundedJson(r),q.keyword,now);}catch{return {status:'provider_schema_invalid'};}
}
exports.handler=async e=>{let stage='request';try{if(e.httpMethod!=='POST')return response(405,{status:'method_not_allowed',stage});if(typeof e.body!=='string'||e.body.length>1000)return response(400,{status:'request_invalid',stage});let q;try{q=parse(JSON.parse(e.body));}catch{return response(400,{status:'request_invalid',stage});}stage='authorization';const m=await require('./lib/distribution-center-research-access773').requireResearch(e),g=m.researchScope;if(!['manager','director'].includes(g.role)||g.country!=='KR')return response(403,{status:'kr_research_manager_required',stage});stage='rate_limit';D.throttle(m.memberId,'site');stage='provider_read';const result=await read(q,{keys:{customer:String(process.env.DCENTER_NAVER_AD_CUSTOMER||'').trim(),apiKey:String(process.env.DCENTER_NAVER_AD_API_KEY||'').trim(),secret:String(process.env.DCENTER_NAVER_AD_SECRET||'').trim()}});return response(200,{country:'KR',stage,...result});}catch(e){return response(e.statusCode||503,{status:'request_failed',stage});}};
exports.parse=parse;exports.read=read;
