'use strict';
// Server-to-server only. Never accepts receiver, bank, stock or payment evidence supplied by the browser.
const T=require('./lib/resale864-transaction'),F=require('./lib/resale840-fulfillment'),M=require('./lib/distribution-center-market-read'),DB=require('./lib/distribution-center-db-config');
const response=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
async function rpc(prefix,action,body){
 const {url,key}=DB.resolve();const r=await fetch(url+'/rest/v1/rpc/igdc_resale'+prefix+'_'+action,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({p:body}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4500)});
 if(!r.ok)throw Error('fulfillment_ledger_unavailable');return r.json();
}
const db=(a,b)=>rpc('840',a,b),sourceDb=(a,b)=>rpc('856',a,b),txDb=(a,b)=>rpc('864',a,b);
function makeHandler({env=process.env,clock=Date.now,account=M.account,read=F.readPO,list=M.getOrders,remote=F.bridge,ledger=db,sourceLedger=sourceDb,tx=txDb,authorize=T.authorize}={}){
 return async e=>{
  if(e.httpMethod!=='POST')return response(405,{status:'method_not_allowed'});
  let cfg;
  try{cfg=F.config(env);}catch{return response(503,{status:'configuration_unverified'});}
  if(cfg.mode==='disabled')return response(409,{status:'disabled'});
  if(e.isBase64Encoded)return response(400,{status:'invalid_request'});
  const sig=Object.entries(e.headers||{}).find(([k])=>k.toLowerCase()==='x-igdc-signature')?.[1];
  // A trusted scheduler may submit a signed scan; the channel API supplies the order IDs automatically.
  let scan;try{scan=JSON.parse(e.body);}catch{}
  if(scan?.action==='scan'){
   try{
    if(typeof e.body!=='string'||Buffer.byteLength(e.body)>2048||!F.eq(sig,F.mac(cfg.triggerSecret,'IGDC-RESALE840-TRIGGER-v1',e.body))||Object.keys(scan).some(k=>!['action','member','vendor','issuedAt','from','to','next'].includes(k))||!Number.isSafeInteger(scan.issuedAt)||scan.issuedAt>clock()||clock()-scan.issuedAt>120000)return response(403,{status:'scan_trigger_unverified'});
    const mappings=cfg.maps.filter(x=>x.member===scan.member&&x.vendor===scan.vendor);
    const keys=account(scan.member,env.DCENTER_COUPANG_ACCOUNTS);
    if(!mappings.length||!keys||keys.vendor!==scan.vendor)return response(409,{status:'channel_account_unverified'});
    const doc=await list(keys,{from:scan.from,to:scan.to,status:'INSTRUCT',...(scan.next?{next:scan.next}:{})});
    if(!Array.isArray(doc.rows)||doc.rows.length>1000||typeof doc.next!=='string')return response(409,{status:'order_list_unverified'});
    // Scan is READ-ONLY. Return opaque order/line references for signed worker queue.
    // This avoids long Netlify execution, duplicate writes and exposing buyer addresses.
    const jobs=[];
    for(const row of doc.rows){
     if(row.status!=='INSTRUCT'||row.cancelled!==0||row.hold!==0||!Number.isSafeInteger(row.quantity)||row.quantity<=0)continue;
     const map=mappings.find(x=>x.listing===row.seller_product_id&&x.option===row.vendor_item_id);
     if(!map||!/^\d{1,20}$/.test(row.sequence||''))continue;
     jobs.push({member:map.member,vendor:map.vendor,listing:map.listing,option:map.option,order:row.order_id,shipment:row.shipment_id,line:row.sequence});
    }
    return response(200,{status:'scan_review',jobs,next:doc.next,complete:doc.complete===true,addressesReturned:false});
   }catch{return response(409,{status:'scan_unavailable'});}
  }
  let job,map;try{({job,map}=F.jobFrom(e.body,sig,cfg,clock()));}catch{return response(403,{status:'trigger_or_binding_unverified'});}
  try{
   const keys=account(map.member,env.DCENTER_COUPANG_ACCOUNTS);
   if(!keys||keys.vendor!==map.vendor)return response(409,{status:'channel_account_unverified'});
   if(cfg.mode==='live'&&job.requestedMode==='live'&&env.IGDC_RESALE846_LIVE_RELEASE_APPROVED!=='true')return response(409,{status:'held_release_gate',live:false});
   const effective={...cfg,mode:cfg.mode==='live'&&job.requestedMode==='live'?'live':'review'};
   const result=effective.mode==='live'
    ? await T.run({cfg:{...effective,bridgeV2Approved:T.enabled(env)},job,map,keys,read,remote,ledger,tx,authorize:()=>authorize({env,job,map,sourceLedger,now:clock}),now:clock})
    : await F.run({cfg:effective,job,map,keys,read,remote,ledger,now:clock});
   return response(200,result);
  }catch{return response(409,{status:'held_order_or_integration_unverified'});}
 };
}
exports.makeHandler=makeHandler;exports.handler=makeHandler();
