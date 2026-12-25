'use strict';
// Private scheduler, review ONLY. Uses private cursor with opaque IDs; never reads PII.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const endpoint='https://igdcglobal.com/.netlify/functions/distribution-center-resale846-channel';
const sign=(key,raw)=>crypto.createHmac('sha256',key).update('IGDC-RESALE846-TRIGGER-v1\n'+raw).digest('hex');
async function request(key,body){
 const raw=JSON.stringify({...body,issuedAt:Date.now()}),res=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-IGDC-Signature':sign(key,raw)},body:raw,redirect:'error',signal:AbortSignal.timeout(22000)});
 if(!res.ok)throw Error('worker_unavailable');return res.json();
}
async function main(env=process.env){
 if(env.IGDC_RESALE846_DISPATCH_MODE!=='review')return {status:'disabled'};
 const key=env.IGDC_RESALE846_TRIGGER_SECRET,channel=env.IGDC_RESALE846_DISPATCH_CHANNEL,seller=env.IGDC_RESALE846_DISPATCH_SELLER,loc=env.IGDC_RESALE846_DISPATCH_CURSOR;
 if(typeof key!=='string'||key.length<32||!['DAANGN','COUPANG','GMARKET','AUCTION','ELEVENST','IGDC'].includes(channel)||!/^[A-Za-z0-9_.:-]{1,120}$/.test(seller||'')||!loc||!path.isAbsolute(loc))throw Error('configuration_required');
 const lock=await fs.open(loc+'.lock','wx',0o600);
 try{
  let state;try{state=JSON.parse(await fs.readFile(loc,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  state??={channel,seller,cursor:'',pending:[],complete:false,heldJobs:[]};
  if(state.channel!==channel||state.seller!==seller||!Array.isArray(state.pending)||state.pending.length>100||typeof state.cursor!=='string'||state.cursor.length>500||typeof state.complete!=='boolean')throw Error('cursor_invalid');
  state.heldJobs??=[];
  if(!Array.isArray(state.heldJobs)||state.heldJobs.length>1000||state.heldJobs.some(h=>!h||typeof h.key!=='string'||h.key.length>600||!Number.isSafeInteger(h.at)||!['needs_operator_review'].includes(h.status)))throw Error('held_queue_invalid');
  const jobKey=j=>JSON.stringify([j.member||j.seller,j.vendor||j.channel,j.order,j.shipment||null,j.line]);
  const quarantine=j=>{const key=jobKey(j);if(!state.heldJobs.some(h=>h.key===key)){if(state.heldJobs.length>=1000)throw Error('held_queue_full_operator_review_required');state.heldJobs.push({key,at:Date.now(),status:'needs_operator_review'});}};
  if(state.heldJobs.length>=1000)throw Error('held_queue_full_operator_review_required');

  async function save(){const tmp=loc+'.'+crypto.randomUUID();await fs.writeFile(tmp,JSON.stringify(state),{flag:'wx',mode:0o600});await fs.rename(tmp,loc);}
  if(!state.pending.length){
   if(state.complete){state.cursor='';state.complete=false;}
   const d=await request(key,{action:'scan',channel,seller,cursor:state.cursor});
   if(d.status!=='scan_review'||!Array.isArray(d.jobs)||d.jobs.length>100||typeof d.next!=='string'||d.next.length>500||typeof d.complete!=='boolean'||d.complete!==(d.next==='')||d.next&&d.next===state.cursor)throw Error('scan_invalid');
   state.pending=d.jobs;state.cursor=d.next;state.complete=d.complete;await save();
  }
  let checked=0,held=0;
  while(state.pending.length&&checked<5){
   const j=state.pending[0];if(j.channel!==channel||j.seller!==seller||Object.keys(j).some(k=>!['channel','seller','listing','option','order','line'].includes(k))||!['listing','option','order','line'].every(k=>/^[A-Za-z0-9_.:-]{1,120}$/.test(j[k])))throw Error('job_scope_invalid');
   if(!state.heldJobs.some(h=>h.key===jobKey(j))){let failed=false;try{const d=await request(key,j);failed=d.status!=='delivery_verified_review_only';}catch{failed=true;}if(failed){quarantine(j);held++;}}else held++;
   state.pending.shift();checked++;await save();
  }
  return {status:'review_finished',checked,held,pending:state.pending.length,heldQueue:state.heldJobs.length};
 }finally{await lock.close();await fs.unlink(loc+'.lock');}
}
if(require.main===module)main().then(x=>console.log(JSON.stringify(x))).catch(()=>{console.error('review dispatcher held');process.exitCode=1;});
module.exports={main};
