'use strict';
// Owner-only, explicit cancellation adapter. No payment/refund/return mutation.
// Default disabled; uncertain writes are permanently held for manual reconciliation.
const crypto=require('node:crypto'),A=require('./distribution-center-ownerclan-auth143'),F=require('./distribution-center-fulfillment144');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const reasons=Object.freeze({customer_request:'고객 주문 취소 요청',supplier_delay:'공급처 출고 지연',stock_unavailable:'공급처 재고 부족',order_error:'주문 정보 오류'});
const flags=Object.freeze({payment_allowed:false,refund_allowed:false,order_allowed:false,return_allowed:false,publish_allowed:false});
const parse=q=>{if(!q||!['review','submit','receipt'].includes(q.action)||Object.keys(q).some(k=>!['action','order','expected_total','reason','confirm'].includes(k))||typeof q.order!=='string'||! /^[A-Za-z0-9_-]{1,80}$/.test(q.order)||!Number.isSafeInteger(q.expected_total)||q.expected_total<=0||q.expected_total>1e10||!Object.hasOwn(reasons,q.reason)||q.action==='submit'&&q.confirm!=='CONFIRM_CANCEL')throw Error('invalid_request');return q;};
const config=env=>{const c=A.config(env);return {c,enabled:env.CONTEXT==='production'&&env.DCENTER_OWNERCLAN_CANCEL148_ENABLED==='true'&&!!c.username&&!!c.password};};
const storageKey=(c,q)=>'cancel/'+hash(JSON.stringify([c.sandbox,c.username,q.order]));
const cancelQuery='mutation CancelOrder($key: ID!) { cancelOrder(key:$key) { key status } }';
const requestQuery='mutation RequestOrderCancellation($key: ID!, $input: RequestOrderCancellationInput!) { requestOrderCancellation(key:$key,input:$input) { key status } }';
function assess(q,r){if(r?.status!=='order_observed_review_only'||r.total!==q.expected_total||r.tracking_count!==0||!Array.isArray(r.reasons)||r.reasons.some(x=>x!=='dispatch_delay_review'&&x!=='sandbox_only')||!['cancel_eligible_review','cancel_request_review'].includes(r.aftercare))return {state:'held',reason:'order_state_or_amount_unverified'};return {state:'review_ready',operation:r.aftercare==='cancel_eligible_review'?'cancel':'request_cancel',source_status:r.source_status,total:r.total};}
function storeFor(event){const b=require('@netlify/blobs');if(typeof event?.blobs==='string'&&event.blobs&&event.headers?.['x-nf-site-id']&&typeof b.connectLambda==='function')b.connectLambda(event);return b.getStore({name:'igdc-dcenter-aftercare148',consistency:'strong'});}
async function run(q,{env=process.env,store,fetcher=fetch,now=Date.now,authorize=async()=>true,tokenFor=A.tokenFor,read=F.orderReview,send=F.graphql}={}){
 const {c,enabled}=config(env),base={...flags,sandbox:c.sandbox,execution_enabled:enabled};
 if(!c.username||!c.password)return {...base,state:'credentials_not_configured',write_performed:false};
 if(!store)return {...base,state:'ledger_unavailable',write_performed:false};
 const key=storageKey(c,q),prev=await store.get(key,{type:'json',consistency:'strong'});
 if(prev)return {...base,state:'existing_receipt',receipt:prev,write_performed:false};
 if(q.action==='receipt')return {...base,state:'no_receipt',write_performed:false};
 if(q.action==='submit'&&!enabled)return {...base,state:'execution_disabled',write_performed:false};
 let token;try{token=await tokenFor(c,{fetcher,now});}catch{return {...base,state:'authentication_unverified',write_performed:false};}
 const input={action:'order_review',order:q.order,expected_total:q.expected_total,dispatch_hours:48};
 const initial=assess(q,await read(input,token,c.sandbox,fetcher,now()));
 if(q.action==='review'||initial.state!=='review_ready')return {...base,...initial,write_performed:false};
 const claim={state:'claimed',at:new Date(now()).toISOString(),operation:initial.operation,total:initial.total,reason:q.reason};
 const lock=await store.setJSON(key,claim,{onlyIfNew:true});if(lock?.modified!==true||!lock.etag)return {...base,state:'concurrent_claim',write_performed:false};
 let receipt={...claim,state:'not_sent'},performed=false;
 try{if(!await authorize())receipt.state='authorization_changed';else{const fresh=assess(q,await read(input,token,c.sandbox,fetcher,now()));if(fresh.state!=='review_ready'||fresh.operation!==initial.operation||fresh.source_status!==initial.source_status)receipt.state='order_changed_before_send';else{
   // No automatic retry even after an authentication error or timeout.
   performed=null;receipt.state='submission_unconfirmed';const direct=initial.operation==='cancel',field=direct?'cancelOrder':'requestOrderCancellation';const r=await send(direct?cancelQuery:requestQuery,direct?{key:q.order}:{key:q.order,input:{cancelReason:reasons[q.reason]}},token,c.sandbox,fetcher);
   if(r?.status==='observed'&&r.data?.[field]?.key===q.order&&/^[A-Za-z_]{1,60}$/.test(r.data[field].status||'')){performed=true;receipt.state='provider_response_observed';receipt.source_status=r.data[field].status;try{const follow=await read(input,token,c.sandbox,fetcher,now());if(follow?.status==='order_observed_review_only'){receipt.followup_status=follow.source_status;receipt.state='followup_observed';}}catch{}}
  }}}catch{/* No re-send. */}
 const saved=await store.setJSON(key,receipt,{onlyIfMatch:lock.etag}).catch(()=>null);return {...base,state:saved?.modified===true?receipt.state:'receipt_unconfirmed',receipt,write_performed:performed};
}
module.exports={parse,config,storageKey,assess,storeFor,run,cancelQuery,requestQuery};
