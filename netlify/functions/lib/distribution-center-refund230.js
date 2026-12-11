'use strict';
// Existing execution93 order/attempt binding and Toss read adapter are reused.
// Writes are TEST ONLY and remain unreachable in the management deployment.
const R=require('./distribution-center-execution93'),S=require('./distribution-center-split91'),D=require('./distribution-center-discovery');
const fault=(statusCode,code)=>Object.assign(Error(code),{statusCode});
function evidence(p,{pgOrder,mid,gross,keyHash}){
 if(!p||p.orderId!==pgOrder||p.mId!==mid||p.currency!=='KRW'||!S.money(gross)||gross===0||p.totalAmount!==gross||!S.money(p.balanceAmount)||p.balanceAmount>gross||typeof p.paymentKey!=='string'||!p.paymentKey||p.paymentKey.length>200||(keyHash&&R.digest(p.paymentKey)!==keyHash))throw fault(409,'refund_payment_binding_unconfirmed');
 const rows=p.cancels===null?[]:p.cancels;
 if(!Array.isArray(rows)||rows.length>1000)throw fault(409,'refund_history_unconfirmed');
 let sum=0;const seen=new Set();for(const c of rows){if(!c||!S.money(c.cancelAmount)||!c.cancelAmount||c.cancelStatus!=='DONE'||typeof c.transactionKey!=='string'||!c.transactionKey||seen.has(c.transactionKey))throw fault(409,'refund_history_unconfirmed');seen.add(c.transactionKey);sum+=c.cancelAmount;}
 if(sum!==gross-p.balanceAmount||p.status!==(sum===0?'DONE':p.balanceAmount===0?'CANCELED':'PARTIAL_CANCELED'))throw fault(409,'refund_balance_unconfirmed');
 return {state:p.status,gross,balance:p.balanceAmount,refunded:sum,cancel_count:rows.length,settlement_verified:false,...S.flags};
}
function plan(p,b,q){const v=evidence(p,b);if(!S.money(q.amount)||q.amount<1||q.expected_balance!==v.balance||q.amount>v.balance)throw fault(409,'refund_amount_or_balance_changed');if(q.amount<v.balance&&p.isPartialCancelable!==true)throw fault(409,'partial_refund_not_available');if(p.method!=='카드'||p.type!=='NORMAL')throw fault(409,'test_card_only');return {amount:q.amount,balance:v.balance,expected_after:v.balance-q.amount,idempotency:R.digest(['igdc-test-refund230',b.pgOrder,b.mid,v.balance,q.amount])};}
function storeFor(event){const b=require('@netlify/blobs');if(typeof event?.blobs==='string'&&event.blobs&&event.headers?.['x-nf-site-id']&&typeof b.connectLambda==='function')b.connectLambda(event);return b.getStore({name:'igdc-dcenter-test-refund230',consistency:'strong'});}
async function cancel(c,p,key,fetcher=fetch){if(c.mode!=='test'||!/^test_sk_[A-Za-z0-9_-]{10,200}$/.test(c.key||''))throw fault(403,'test_only');const r=await fetcher('https://api.tosspayments.com/v1/payments/'+encodeURIComponent(p.paymentKey)+'/cancel',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(c.key+':').toString('base64'),'Content-Type':'application/json','Idempotency-Key':key.idempotency,Accept:'application/json'},body:JSON.stringify({cancelReason:'IGDC isolated test refund',cancelAmount:key.amount}),redirect:'error',signal:AbortSignal.timeout(8000)});if(!r.ok)throw fault(502,'refund_response_unconfirmed');return D.boundedJson(r);}
async function runTest({config:c,binding:b,query:q,lookup,enabled,authorize,store,send=cancel}){
 if(!enabled()||c.mode!=='test'||!/^test_sk_[A-Za-z0-9_-]{10,200}$/.test(c.key||'')||!b.keyHash||q.confirm!=='TEST_REFUND')throw fault(403,'test_refund_disabled');
 const before=await lookup(c,b.pgOrder),k=plan(before,b,q),path='cancel/'+R.digest([b.pgOrder,b.mid,k.balance]);
 const claim=await store.setJSON(path,{state:'pending',amount:k.amount,balance:k.balance,idempotency:k.idempotency},{onlyIfNew:true});
 if(claim?.modified!==true||!claim.etag)throw fault(409,'refund_claim_exists_reconcile_only');
 let result={state:'unknown',amount:k.amount,balance:k.balance};
 try{if(!enabled()||!await authorize())throw Error('scope_changed');const fresh=await lookup(c,b.pgOrder);plan(fresh,b,q);if(!enabled())throw Error('test_disabled');const raw=await send(c,fresh,k);const observed=evidence(raw,b);if(observed.balance!==k.expected_after)throw Error('balance_changed');const checked=evidence(await lookup(c,b.pgOrder),b);if(checked.balance!==k.expected_after)throw Error('refund_not_reconciled');result={state:'test_refund_observed',amount:k.amount,balance:checked.balance};}catch{/* Never automatically resend a possibly completed refund. */}
 const saved=await store.setJSON(path,result,{onlyIfMatch:claim.etag}).catch(()=>null);return {...result,state:saved?.modified===true?result.state:'receipt_unconfirmed',test_only:true,...S.flags};
}
module.exports={evidence,plan,runTest,cancel,storeFor};
