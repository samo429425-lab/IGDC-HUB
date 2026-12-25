'use strict';
const D=require('./lib/resale856-delivery'),DB=require('./lib/distribution-center-db-config'),A=require('./lib/distribution-center-auth');
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
async function rpc(action,body){
 const {url,key}=DB.resolve();const r=await fetch(url+'/rest/v1/rpc/igdc_resale856_'+action,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({p:body}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4500)});
 if(!r.ok)throw Error('delivery_ledger_unavailable');return r.json();
}
function makeHandler({env=process.env,now=Date.now,ledger=rpc,auth=A.authenticateMember,hq=A.requireHeadquarters,registered=D.registered,discover=D.discover,scan=D.scan,run=D.run}={}){
 return async e=>{
  if(e.httpMethod==='GET'){
   try{
    const m=await auth(e),h=await hq(e,m),q=e.queryStringParameters||{};
    if(h?.memberId!==m.memberId||!['owner','admin'].includes(h.headquartersRole))return reply(403,{status:'forbidden'});
    if(Object.keys(q).some(k=>k!=='action')||q.action!=='summary')return reply(400,{status:'invalid_request'});
    return reply(200,{status:'review_only',totals:await ledger('summary',{}),payment:false,dispatch:false});
   }catch(err){return reply(err.statusCode===401?401:err.statusCode===403?403:503,{status:'summary_unavailable'});}
  }
  if(e.httpMethod!=='POST')return reply(405,{status:'method_not_allowed'});
  let cfg;try{cfg=D.config(env);}catch{return reply(503,{status:'configuration_unverified'});}
  if(cfg.mode==='disabled')return reply(409,{status:'disabled'});
  if(e.isBase64Encoded)return reply(400,{status:'invalid_request'});
  let args;try{args=D.parse(e.body,Object.entries(e.headers||{}).find(([k])=>k.toLowerCase()==='x-igdc-signature')?.[1],cfg,now());}catch{return reply(403,{status:'trigger_unverified'});}
  try{const fn={register:registered,discover,scan,order:run}[args.j.action];return reply(200,await fn({...args,cfg,env,now,ledger}));}
  catch{return reply(409,{status:'held_binding_order_or_supplier_unverified',payment:false,dispatch:false});}
 };
}
exports.makeHandler=makeHandler;exports.handler=makeHandler();
