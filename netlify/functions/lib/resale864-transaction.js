'use strict';
// Unified authoritative source -> official order -> reserved funds / inventory -> single claim.
// An approved V2 bridge MUST enforce atomic stock/funds and idempotent commit/release.
// Never present an unverified bridge result as a completed sale.
const C=require('./resale833-core'),F=require('./resale840-fulfillment'),D=require('./resale856-delivery');
const protocol='igdc.resale.atomic/2';
const held=(status,orderKey,extra={})=>({status,...(orderKey?{orderKey}:{}),live:false,...extra});
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const assert=x=>{if(!x)throw Error('transaction_evidence_unverified');};
function enabled(env){const keys=[env.IGDC_RESALE840_TRIGGER_SECRET,env.IGDC_RESALE840_BRIDGE_SECRET,env.IGDC_RESALE840_PII_KEY,env.IGDC_RESALE846_RECONCILE_SECRET];return env.IGDC_RESALE864_BRIDGE_V2_APPROVED==='true'&&env.IGDC_RESALE864_LIVE_APPROVED==='true'&&keys.every(k=>typeof k==='string'&&k.length>=32)&&new Set(keys).size===keys.length;}
async function authorize({env,job,map,sourceLedger,now=Date.now,listing=D.officialListing}){
 const cfg=D.config(env);assert(cfg.mode!=='disabled');
 const ch=cfg.channels.find(x=>x.channel==='COUPANG'&&x.type==='official_coupang'&&x.seller===map.seller&&x.vendor===map.vendor&&x.member===map.member);assert(ch);
 const j={channel:ch.channel,seller:ch.seller,listing:job.listing,option:job.option,order:job.order,shipment:job.shipment,line:job.line};
 const s=await D.resolve(cfg,ch,j,sourceLedger,now());
 for(const k of ['origin','product','revision','supplier','supplierSku','productName','optionName','vendorItemName'])assert(s[k]===map[k]);
 const proof=D.verifyListing(s,j,await listing(ch,j,s,env,now),now());
 assert(proof.sourceHash===D.sourceHash(s));
 return {sourceHash:proof.sourceHash,validUntil:s.validUntil,map:{...map,externalSku:s.externalSku,supplierOption:s.supplierOption},supplierOption:s.supplierOption};
}
function checkRead(r,a,job){
 assert(r&&C.money(r.gross)&&r.gross>0&&r.externalSku===a.map.externalSku);
 const b=C.binding(r.binding);
 assert(b.channel==='COUPANG'&&b.providerAccount===a.map.vendor&&b.shipment===job.shipment&&b.line===job.line&&b.order===job.order&&b.seller===a.map.seller&&b.supplier===a.map.supplier&&b.supplierSku===a.map.supplierSku&&b.supplierOption===a.map.supplierOption);
 return b;
}
function proof(p,k,sourceHash,prepareRef){
 return p?.protocol===protocol&&p.orderKey===k&&p.sourceHash===sourceHash&&C.id(p.prepareRef)&&(!prepareRef||p.prepareRef===prepareRef);
}
function decision(e,b,gross,orderKey,deliveryHash,now){
 if(!e||e.order?.price?.gross!==gross||e.order?.cancelled!==false||!same(C.binding(e.order.binding),b)||e.delivery?.orderKey!==orderKey||e.delivery?.permitted!==true)return null;
 const g=C.gate({...e,order:{binding:b,price:e.order.price,cancelled:false},delivery:{orderKey,receipt:deliveryHash,final:true,cancelled:false,permitted:true,checkedAt:now},now});
 return g.status==='review_ready'?g:null;
}
function earliest(e,checkedAt,sourceUntil){return Math.min(e.contract.until,e.inventory.expiresAt,e.inventory.checkedAt+30000,e.deposit.checkedAt+300000,e.refund.checkedAt+300000,checkedAt+30000,sourceUntil);}
async function run({cfg,job,map,keys,read=F.readPO,remote=F.bridge,ledger,tx,authorize:auth,now=Date.now}){
 if(typeof auth!=='function'||typeof tx!=='function'||cfg.mode!=='live'||cfg.bridgeV2Approved!==true)return held('held_unified_release_gate');
 let a,first,b,k,sourceHash;
 try{a=await auth();first=await read(keys,job,a.map);b=checkRead(first,a,job);k=C.key(b);sourceHash=a.sourceHash;assert(a.validUntil>now()&&/^[a-f0-9]{64}$/.test(sourceHash)&&cfg.suppliers.includes(b.supplier));}
 catch{return held('held_source_order_or_amount_unverified');}
 let begin;
 try{begin=await tx('begin',{orderKey:k,sourceHash,bindingHash:F.hash(b),stockKey:C.reservationKey(b),gross:first.gross});}
 catch{return held('held_transaction_ledger_unavailable',k);}
 if(begin?.status!=='started')return held(begin?.status||'held_transaction_claim',k);
 let p,claimed=false,claimAttempted=false,phase='started';
 const update=async(state,extra={})=>{const r=await tx('transition',{orderKey:k,from:phase,state,...extra});assert(r?.status==='transitioned');phase=state;};
 const uncertain=async()=>{try{await update('uncertain_review');}catch{}return held('uncertain_no_retry',k);};
 const release=async(reason)=>{
  // No release after commit may have executed. A valid signed prepare reference is mandatory.
  if(!proof(p,k,sourceHash)||phase==='committing'||phase==='accepted_review')return uncertain();
  try{
   const r=await remote(cfg,'release',{protocol,orderKey:k,sourceHash,prepareRef:p.prepareRef,reason,noPayment:true});
   assert(proof(r,k,sourceHash,p.prepareRef)&&r.status==='released'&&r.stockReleased===true&&r.fundsHoldReleased===true&&r.charged===false&&C.id(r.releaseRef));
   if(claimed){const mark=await ledger('mark',{orderKey:k,state:'held_changed_after_claim',reference:null});assert(mark?.state==='held_changed_after_claim');}
   await update('released_review',{receipt:r.releaseRef,reason});
   return held('released_refund_review',k,{refundReviewRequired:true,reason});
  }catch{return uncertain();}
 };
 try{
  // Durable 'started' row precedes ANY provider reservation attempt.
  p=await remote(cfg,'prepare',{protocol,orderKey:k,sourceHash,binding:b,stockKey:C.reservationKey(b),gross:first.gross,revision:a.map.revision,noPayment:true});
  if(proof(p,k,sourceHash)&&p.status==='rejected'&&p.reserved===false&&p.charged===false){await update('rejected_review',{reason:'prepare_rejected'});return held('held_prepare',k,{refundReviewRequired:true});}
  assert(proof(p,k,sourceHash)&&p.status==='prepared'&&p.reserved===true&&p.charged===false);
  await update('prepared',{prepareRef:p.prepareRef});
  const deliveryHash=F.deliveryMAC(first.destination,cfg.piiKey);
  let g=decision(p.evidence,b,first.gross,k,deliveryHash,now());if(!g)return release('prepare_evidence_invalid');
  // Fresh provider recheck. V2 must return the SAME reservation/deposit references and quote.
  const v=await remote(cfg,'verify',{protocol,orderKey:k,sourceHash,prepareRef:p.prepareRef,noPayment:true});
  if(!proof(v,k,sourceHash,p.prepareRef)||v.status!=='verified'||v.reserved!==true||v.charged!==false)return release('fresh_provider_evidence_invalid');
  const ev=v.evidence;
  if(!ev||!same(ev.order?.price,p.evidence.order.price)||ev.deposit?.receipt!==p.evidence.deposit.receipt||ev.inventory?.receipt!==p.evidence.inventory.receipt)return release('provider_receipt_changed');
  a=await auth();if(a.sourceHash!==sourceHash||a.validUntil<=now())return release('source_changed');
  const second=await read(keys,job,a.map);
  if(!same(checkRead(second,a,job),b)||second.gross!==first.gross||F.deliveryMAC(second.destination,cfg.piiKey)!==deliveryHash)return release('order_or_destination_changed');
  g=decision(ev,b,first.gross,k,deliveryHash,now());if(!g)return release('fresh_funding_or_stock_invalid');
  claimAttempted=true;
  const result=await ledger('claim',{orderKey:k,stockKey:C.reservationKey(b),bindingHash:F.hash(b),deliveryHash,prepareRef:p.prepareRef,depositRef:ev.deposit.receipt,reservationRef:ev.inventory.receipt,gross:g.calculation.gross,cost:g.calculation.cost});
  if(result?.state!=='claimed')return release('receipt_or_claim_conflict');
  claimed=true;
  await update('claimed');
  const lastAuth=await auth();if(lastAuth.sourceHash!==sourceHash||lastAuth.validUntil<=now())return release('final_source_changed');a=lastAuth;
  const final=await read(keys,job,a.map),t=now();
  if(!same(checkRead(final,a,job),b)||final.gross!==first.gross||F.deliveryMAC(final.destination,cfg.piiKey)!==deliveryHash||!decision(ev,b,first.gross,k,deliveryHash,t))return release('final_order_or_evidence_changed');
  const notAfter=earliest(ev,t,a.validUntil);
  if(!Number.isSafeInteger(notAfter)||notAfter<=t)return release('final_evidence_expired');
  // A durable committing transition is the LAST local gate. Never reissue commit after ambiguous response.
  await update('committing');
  if(now()>=notAfter){ // no provider write yet; freeze for operator, do not pretend released
   return uncertain();
  }
  const out=await remote(cfg,'commit',{protocol,orderKey:k,sourceHash,prepareRef:p.prepareRef,deliveryHash,recipient:final.destination,amount:g.calculation.cost,gross:first.gross,reservationRef:ev.inventory.receipt,depositRef:ev.deposit.receipt,notAfter,atomicCommitRequired:true});
  assert(proof(out,k,sourceHash,p.prepareRef)&&out.status==='accepted'&&out.atomicCommit===true&&out.amount===g.calculation.cost&&C.id(out.supplierOrderRef)&&C.id(out.paymentRef));
  const marked=await ledger('mark',{orderKey:k,state:'accepted_review',reference:out.supplierOrderRef,paymentRef:out.paymentRef});
  assert(marked?.state==='accepted_review');
  await update('accepted_review',{receipt:out.supplierOrderRef});
  return {status:'accepted_review',orderKey:k,live:true,completed:false,profitSettlementReviewRequired:true};
 }catch{
  if(phase==='committing'||phase==='accepted_review'||!proof(p,k,sourceHash)){
   if(claimed)try{await ledger('mark',{orderKey:k,state:'uncertain_no_retry',reference:null});}catch{}
   return uncertain();
  }
  // A lost/invalid claim response may already have persisted a claim. Never assume it did not.
  if(phase==='prepared'&&claimAttempted&&!claimed)return uncertain();
  return release('pre_commit_failure');
 }
}
module.exports={protocol,enabled,authorize,checkRead,decision,earliest,run};
