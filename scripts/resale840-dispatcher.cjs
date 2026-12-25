'use strict';
// Optional private scheduler host. No browser/session scraping, no customer address on this host.
// Run via existing trusted scheduler (e.g. cron); keep mode disabled until review approval.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const endpoint='https://igdcglobal.com/.netlify/functions/distribution-center-resale840-worker';
const mode=process.env.IGDC_RESALE840_DISPATCHER_MODE||'disabled';
const sign=(key,raw)=>crypto.createHmac('sha256',key).update('IGDC-RESALE840-TRIGGER-v1\n'+raw).digest('hex');
async function request(key,body){
 const raw=JSON.stringify({...body,issuedAt:Date.now()});
 const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-IGDC-Signature':sign(key,raw)},body:raw,redirect:'error',signal:AbortSignal.timeout(25000)});
 if(!r.ok)throw Error('worker_unavailable');const d=await r.json();if(!d||typeof d.status!=='string')throw Error('worker_response_invalid');return d;
}
const day=ms=>new Date(ms+9*3600000).toISOString().slice(0,10);
async function main(){
 if(mode==='disabled')return {status:'disabled'};
 if(!['review','live'].includes(mode)||mode==='live'&&process.env.IGDC_RESALE840_DISPATCHER_LIVE_APPROVED!=='true')throw Error('mode_not_approved');
 const key=process.env.IGDC_RESALE840_TRIGGER_SECRET,member=process.env.IGDC_RESALE840_DISPATCH_MEMBER,vendor=process.env.IGDC_RESALE840_DISPATCH_VENDOR;
 const loc=process.env.IGDC_RESALE840_CURSOR_FILE;
 if(typeof key!=='string'||key.length<32||typeof member!=='string'||!member||!/^([A-Z][A-Z0-9]{5,19})$/.test(vendor||'')||!loc||!path.isAbsolute(loc))throw Error('configuration_required');
 // Dedicated private directory; lock prevents overlapping runs. A crash leaves lock for operator review.
 const lock=await fs.open(loc+'.lock','wx',0o600);
 try{
  let state;try{state=JSON.parse(await fs.readFile(loc,'utf8'));}catch(e){if(e.code!=='ENOENT')throw Error('cursor_unavailable');}
  const today=day(Date.now()),from=day(Date.now()-86400000);
  if(!state)state={member,vendor,from,to:today,next:'',pending:[],complete:false,heldJobs:[]};
  if(state.member!==member||state.vendor!==vendor||!Array.isArray(state.pending)||state.pending.length>1000||typeof state.next!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(state.from)||!/^\d{4}-\d{2}-\d{2}$/.test(state.to))throw Error('cursor_invalid');
  state.heldJobs??=[];
  if(!Array.isArray(state.heldJobs)||state.heldJobs.length>1000||state.heldJobs.some(h=>!h||typeof h.key!=='string'||h.key.length>600||!Number.isSafeInteger(h.at)||!['needs_operator_review'].includes(h.status)))throw Error('held_queue_invalid');
  const jobKey=j=>JSON.stringify([j.member||j.seller,j.vendor||j.channel,j.order,j.shipment||null,j.line]);
  const quarantine=j=>{const key=jobKey(j);if(!state.heldJobs.some(h=>h.key===key)){if(state.heldJobs.length>=1000)throw Error('held_queue_full_operator_review_required');state.heldJobs.push({key,at:Date.now(),status:'needs_operator_review'});}};
  if(state.heldJobs.length>=1000)throw Error('held_queue_full_operator_review_required');

  const save=async()=>{const tmp=loc+'.'+crypto.randomUUID();await fs.writeFile(tmp,JSON.stringify(state),{flag:'wx',mode:0o600});await fs.rename(tmp,loc);};
  if(!state.pending.length&&state.complete)state={member,vendor,from,to:today,next:'',pending:[],complete:false,heldJobs:state.heldJobs};
  if(!state.pending.length){
   const result=await request(key,{action:'scan',member,vendor,from:state.from,to:state.to,next:state.next});
   if(result.status!=='scan_review'||!Array.isArray(result.jobs)||result.jobs.length>1000||typeof result.next!=='string'||(result.next&&result.next===state.next))throw Error('scan_invalid');
   state.pending=result.jobs.map(j=>{if(!j||j.member!==member||j.vendor!==vendor||Object.keys(j).some(k=>!['member','vendor','listing','option','order','shipment','line'].includes(k))||!['listing','option','order','shipment','line'].every(k=>typeof j[k]==='string'&&/^\d{1,20}$/.test(j[k])))throw Error('job_scope_invalid');return j;});state.next=result.next;state.complete=result.complete===true;await save();
  }
  let checked=0,held=0;
  // Bound each invocation; no AI, no endless polling in a single job.
  while(state.pending.length&&checked<5){
   const j=state.pending[0];if(j.member!==member||j.vendor!==vendor||Object.keys(j).some(k=>!['member','vendor','listing','option','order','shipment','line'].includes(k))||!['listing','option','order','shipment','line'].every(k=>typeof j[k]==='string'&&/^\d{1,20}$/.test(j[k])))throw Error('job_scope_invalid');
   if(!state.heldJobs.some(h=>h.key===jobKey(j))){let failed=false;try{const r=await request(key,{...j,requestedMode:mode});failed=!['accepted_review','delivery_verified_review_only'].includes(r.status);}catch{failed=true;}if(failed){quarantine(j);held++;}}else held++; // Don't immediately retry uncertain orders. Durable claim prevents retry on later scan.
   state.pending.shift();checked++;await save();
  }
  return {status:'scan_finished',checked,held,pending:state.pending.length,heldQueue:state.heldJobs.length};
 }finally{await lock.close();await fs.unlink(loc+'.lock');}
}
if(require.main===module)main().then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('resale840 dispatcher held; check private configuration or cursor');process.exitCode=1;});
module.exports={main,sign,day};
