'use strict';
const F=require('./lib/resale840-fulfillment'),C=require('./lib/resale833-core'),R=require('./lib/resale846-reconcile'),P=require('./lib/resale870-refund'),DB=require('./lib/distribution-center-db-config'),A=require('./lib/distribution-center-auth');
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
async function rpc(action,body){const {url,key}=DB.resolve();const r=await fetch(url+'/rest/v1/rpc/igdc_resale870_'+action,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({p:body}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4500)});if(!r.ok)throw Error('ledger_unavailable');return r.json();}
function makeHandler({env=process.env,now=Date.now,ledger=rpc,remote=F.bridge,auth=A.authenticateMember,hq=A.requireHeadquarters}={}){
 return async e=>{
  if(e.httpMethod==='GET'){try{const m=await auth(e),h=await hq(e,m);if(!m?.memberId||h?.memberId!==m.memberId||!['owner','admin'].includes(h.headquartersRole))return reply(403,{status:'forbidden'});const q=e.queryStringParameters||{};if(Object.keys(q).some(k=>k!=='offset')||q.offset!==undefined&&!/^\d{1,5}$/.test(q.offset)||Number(q.offset||0)>50000)return reply(400,{status:'invalid_offset'});const [totals,rows]=await Promise.all([ledger('summary',{}),ledger('list',{offset:Number(q.offset||0)})]);return reply(200,{status:'review_only',totals,rows,liveRefund:false,liveTransfer:false});}catch(err){return reply(err.statusCode===401?401:err.statusCode===403?403:503,{status:'review_unavailable'});}}
  if(e.httpMethod!=='POST')return reply(405,{status:'method_not_allowed'});
  if(env.IGDC_RESALE870_RECONCILE_ENABLED!=='true'||env.IGDC_RESALE870_RETURN_BRIDGE_APPROVED!=='true')return reply(409,{status:'disabled'});
  let b,cfg;
  try{const secret=env.IGDC_RESALE870_SECRET,others=[env.IGDC_RESALE840_TRIGGER_SECRET,env.IGDC_RESALE840_BRIDGE_SECRET,env.IGDC_RESALE840_PII_KEY,env.IGDC_RESALE846_RECONCILE_SECRET];
   if(typeof secret!=='string'||secret.length<32||others.includes(secret)||typeof e.body!=='string'||Buffer.byteLength(e.body)>1024||e.isBase64Encoded||!F.eq(Object.entries(e.headers||{}).find(([k])=>k.toLowerCase()==='x-igdc-signature')?.[1],F.mac(secret,'IGDC-RESALE870-RETURN-v1',e.body)))throw Error();
   b=JSON.parse(e.body);if(!b||Object.keys(b).some(k=>!['orderKey','caseRef','issuedAt'].includes(k))||!R.key(b.orderKey)||!C.id(b.caseRef)||!Number.isSafeInteger(b.issuedAt)||b.issuedAt>now()||now()-b.issuedAt>120000)throw Error();
   cfg=F.config({...env,IGDC_RESALE840_MODE:'live',IGDC_RESALE840_LIVE_APPROVED:'true'});
  }catch{return reply(403,{status:'trigger_or_configuration_unverified'});}
  try{const row=await ledger('claim_read',{orderKey:b.orderKey});if(row?.orderKey!==b.orderKey||row.state!=='accepted_review'||row.txState!=='accepted_review')return reply(409,{status:'original_order_unverified'});
   const evidence=await remote(cfg,'return_status',{protocol:P.protocol,orderKey:b.orderKey,caseRef:b.caseRef,prepareRef:row.prepareRef,readOnly:true});
   const record=P.assess(row,b.caseRef,evidence,now());const saved=await ledger('record',record);if(!['recorded','duplicate','stale'].includes(saved?.status))throw Error();
   return reply(200,{status:saved.status,review:saved.review||'pending_review',liveRefund:false});
  }catch{return reply(409,{status:'return_evidence_or_ledger_unverified',liveRefund:false});}
 };
}
exports.makeHandler=makeHandler;exports.handler=makeHandler();
