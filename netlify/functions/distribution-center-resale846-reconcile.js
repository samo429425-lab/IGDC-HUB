'use strict';
const F=require('./lib/resale840-fulfillment'),R=require('./lib/resale846-reconcile'),DB=require('./lib/distribution-center-db-config'),A=require('./lib/distribution-center-auth');
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
async function rpc(action,body){
 const {url,key}=DB.resolve();const r=await fetch(url+'/rest/v1/rpc/igdc_resale846_'+action,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({p:body}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4500)});
 if(!r.ok)throw Error('reconciliation_ledger_unavailable');return r.json();
}
function makeHandler({env=process.env,now=Date.now,ledger=rpc,remote=F.bridge,auth=A.authenticateMember,hq=A.requireHeadquarters}={}){
 return async e=>{
  if(e.httpMethod==='GET'){
   try{const m=await auth(e),h=await hq(e,m);if(h?.memberId!==m.memberId||!['owner','admin'].includes(h.headquartersRole))return reply(403,{status:'forbidden'});
    const q=e.queryStringParameters||{};if(Object.keys(q).some(k=>k!=='action')||q.action!=='summary')return reply(400,{status:'invalid_request'});
    const totals=await ledger('summary',{});return reply(200,{status:'review_only',totals,liveTransfer:false,liveRefund:false});
   }catch(err){return reply(err.statusCode===401?401:err.statusCode===403?403:503,{status:'review_unavailable'});}
  }
  if(e.httpMethod!=='POST')return reply(405,{status:'method_not_allowed'});
  if(env.IGDC_RESALE846_RECONCILE_ENABLED!=='true')return reply(409,{status:'disabled'});
  let cfg,b;try{
   // The reconciliation credential is separate from worker's trigger and can never initiate dispatch.
   const secret=env.IGDC_RESALE846_RECONCILE_SECRET;
   if(typeof secret!=='string'||secret.length<32||typeof e.body!=='string'||Buffer.byteLength(e.body)>1024||e.isBase64Encoded||!F.eq(Object.entries(e.headers||{}).find(([k])=>k.toLowerCase()==='x-igdc-signature')?.[1],F.mac(secret,'IGDC-RESALE846-RECONCILE-v1',e.body)))throw Error();
   b=JSON.parse(e.body);
   if(!b||Object.keys(b).some(k=>!['orderKey','issuedAt'].includes(k))||!R.key(b.orderKey)||!Number.isSafeInteger(b.issuedAt)||b.issuedAt>now()||now()-b.issuedAt>120000)throw Error();
   // Validate configured bridge without enabling the fulfillment worker.
   cfg=F.config({...env,IGDC_RESALE840_MODE:'live',IGDC_RESALE840_LIVE_APPROVED:'true'});
  }catch{return reply(403,{status:'trigger_or_configuration_unverified'});}
  try{
   const row=await ledger('claim_read',{orderKey:b.orderKey});if(!row?.state)return reply(404,{status:'claim_not_found'});
   const evidence=await remote(cfg,'status',{orderKey:b.orderKey,prepareRef:row.prepareRef});
   const result=R.assess(row,evidence,now());
   const saved=await ledger('record',result);return reply(200,{status:saved?.status||'review_recorded',orderKey:b.orderKey,review:saved?.review||result.status,live:false});
  }catch{return reply(409,{status:'evidence_or_ledger_unverified',live:false});}
 };
}
exports.makeHandler=makeHandler;exports.handler=makeHandler();
