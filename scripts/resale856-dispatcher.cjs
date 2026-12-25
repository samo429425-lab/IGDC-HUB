'use strict';
// Private scheduler only. No customer data on this host. Review is default when enabled.
// One seller/source per invocation; schedule each approved source separately, use private cursor paths.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const endpoint='https://igdcglobal.com/.netlify/functions/distribution-center-resale856-delivery';
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(x);
const day=ms=>new Date(ms+9*3600000).toISOString().slice(0,10);
async function call(secret,body,fetcher=fetch){
 const raw=JSON.stringify({...body,issuedAt:Date.now()}),signature=crypto.createHmac('sha256',secret).update('IGDC-RESALE856-TRIGGER-v1\n'+raw).digest('hex');
 const r=await fetcher(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-IGDC-Signature':signature},body:raw,redirect:'error',signal:AbortSignal.timeout(28000)});
 if(!r.ok)throw Error('worker_held');return r.json();
}
async function main(env=process.env,request=call){
 const mode=env.IGDC_RESALE856_DISPATCH_MODE||'disabled';if(mode==='disabled')return {status:'disabled'};
 if(!['review','draft'].includes(mode)||mode==='draft'&&env.IGDC_RESALE856_DISPATCH_DRAFT_APPROVED!=='true')throw Error('mode_unapproved');
 const secret=env.IGDC_RESALE856_TRIGGER_SECRET,channel=env.IGDC_RESALE856_DISPATCH_CHANNEL,seller=env.IGDC_RESALE856_DISPATCH_SELLER,loc=env.IGDC_RESALE856_DISPATCH_CURSOR,sourceRef=env.IGDC_RESALE856_DISCOVER_SOURCE;
 if(typeof secret!=='string'||secret.length<32||!['DAANGN','COUPANG','GMARKET','AUCTION','ELEVENST','IGDC'].includes(channel)||!id(seller)||!loc||!path.isAbsolute(loc)||sourceRef!==undefined&&!id(sourceRef))throw Error('configuration_required');
 const lock=await fs.open(loc+'.lock','wx',0o600);
 try{
  const send=b=>request(secret,{channel,seller,...b});
  // Registration discovery never approves, uploads or modifies a product.
  let discovered=null;if(channel==='COUPANG'&&sourceRef){try{discovered=(await send({action:'discover',sourceRef})).status;}catch{discovered='held';}}
  let state;try{state=JSON.parse(await fs.readFile(loc,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  const today=day(Date.now()),from=day(Date.now()-86400000);
  state??={channel,seller,from,to:today,cursor:'',pending:[],complete:false,heldJobs:[]};
  if(state.channel!==channel||state.seller!==seller||!Array.isArray(state.pending)||state.pending.length>100||typeof state.cursor!=='string'||state.cursor.length>500||typeof state.complete!=='boolean'||!/^\d{4}-\d{2}-\d{2}$/.test(state.from)||!/^\d{4}-\d{2}-\d{2}$/.test(state.to))throw Error('cursor_invalid');
  state.heldJobs??=[];
  if(!Array.isArray(state.heldJobs)||state.heldJobs.length>1000||state.heldJobs.some(h=>!h||typeof h.key!=='string'||h.key.length>600||!Number.isSafeInteger(h.at)||!['needs_operator_review'].includes(h.status)))throw Error('held_queue_invalid');
  const jobKey=j=>JSON.stringify([j.member||j.seller,j.vendor||j.channel,j.order,j.shipment||null,j.line]);
  const quarantine=j=>{const key=jobKey(j);if(!state.heldJobs.some(h=>h.key===key)){if(state.heldJobs.length>=1000)throw Error('held_queue_full_operator_review_required');state.heldJobs.push({key,at:Date.now(),status:'needs_operator_review'});}};
  if(state.heldJobs.length>=1000)throw Error('held_queue_full_operator_review_required');

  async function save(){const t=loc+'.'+crypto.randomUUID();await fs.writeFile(t,JSON.stringify(state),{flag:'wx',mode:0o600});await fs.rename(t,loc);}
  if(!state.pending.length){
   if(state.complete)state={channel,seller,from,to:today,cursor:'',pending:[],complete:false,heldJobs:state.heldJobs};
   const r=await send({action:'scan',from:state.from,to:state.to,cursor:state.cursor});
   if(r.status!=='scan_review'||!Array.isArray(r.jobs)||r.jobs.length>100||typeof r.next!=='string'||r.next.length>500||typeof r.complete!=='boolean'||r.complete!==(r.next==='')||r.next&&r.next===state.cursor)throw Error('scan_invalid');
   // Store only permitted opaque identifiers, reject accidental PII in replies.
   state.pending=r.jobs.map(j=>{
    if(j.channel!==channel||j.seller!==seller||Object.keys(j).some(k=>!['channel','seller','listing','option','order','line','shipment'].includes(k))||!['listing','option','order','line'].every(k=>id(j[k]))||j.shipment!==undefined&&!id(j.shipment))throw Error('job_scope_invalid');
    return j;
   });
   state.cursor=r.next;state.complete=r.complete;await save();
  }
  let checked=0,held=0;
  while(state.pending.length&&checked<5){
   const j=state.pending[0];
   if(j.channel!==channel||j.seller!==seller||Object.keys(j).some(k=>!['channel','seller','listing','option','order','line','shipment'].includes(k))||!['listing','option','order','line'].every(k=>id(j[k]))||j.shipment!==undefined&&!id(j.shipment))throw Error('job_scope_invalid');
   if(!state.heldJobs.some(h=>h.key===jobKey(j))){let failed=false;try{const r=await send({...j,action:'order',requestedMode:mode});failed=!['form_prepared_review_only','draft_saved_review'].includes(r.status);}catch{failed=true;}if(failed){quarantine(j);held++;}}else held++;
   state.pending.shift();checked++;await save();
  }
  return {status:'review_cycle_finished',discovered,checked,held,pending:state.pending.length,heldQueue:state.heldJobs.length};
 }finally{await lock.close();await fs.unlink(loc+'.lock');}
}
if(require.main===module)main().then(x=>console.log(JSON.stringify(x))).catch(()=>{console.error('delivery scheduler held');process.exitCode=1;});
module.exports={main};
