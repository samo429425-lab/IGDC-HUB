'use strict';
// Owner-only. Real GET evidence; no live financial writes. Explicit test-only PG confirmation.
const A=require('./lib/distribution-center-auth'),DB=require('./lib/distribution-center-db-config'),D=require('./lib/distribution-center-discovery'),R=require('./lib/distribution-center-execution93'),S=require('./lib/distribution-center-split91'),P=require('./lib/distribution-center-payout92'),PG=require('./distribution-center-split-review');
const out=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify({schema:'igdc.execution94/1',...body,...S.flags,live_execution:false})});
const fault=(statusCode,code)=>Object.assign(Error(code),{statusCode});
async function request(path,{method='GET',params={},body}={}){const {url,key}=DB.resolve();const r=await fetch(url+'/rest/v1/'+path+'?'+new URLSearchParams(params),{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)});if(!r.ok)throw fault(r.status===409?409:503,'database_request_failed');return D.boundedJson(r);}
const one=rows=>{if(!Array.isArray(rows)||rows.length!==1)throw fault(rows?.length===0?404:503,'record_missing_or_duplicate');return rows[0];};
async function lookup(table,params){return one(await request(table,{params:{...params,limit:'2'}}));}
async function boundOrder(id){const o=await lookup('dcenter_orders',{id:'eq.'+id,select:'id,product_id,seller_id,country,quantity,total'});if(o.id!==id||!R.uuid(o.product_id)||o.country!=='KR'||typeof o.seller_id!=='string'||o.seller_id.length>200)throw fault(409,'invalid_order_scope');const product=await lookup('dcenter_products',{id:'eq.'+o.product_id,select:'id,country,seller_id,section,brand,cost,shipping,stock,revision,details,base,tax,status,verification_status'});const grant=await lookup('dcenter_grants',{member_id:'eq.'+o.seller_id});const activation=await lookup('igdc_center_activation_v1',{country:'eq.KR',select:'country,enabled,revision'});const policy=await lookup('igdc_dcenter_trade_policy_v84',{member_id:'eq.'+o.seller_id,country:'eq.KR'});return R.orderSnapshot({order:o,product,grant,activation,policy});}
const ledger='igdc_dcenter_execution93_attempt';
async function readAttempt(order){const r=await request(ledger,{params:{order_id:'eq.'+order,limit:'2'}});if(!Array.isArray(r)||r.length>1)throw fault(503,'journal_response_invalid');return r[0]||null;}
async function claim({order,pgOrder,mid,fingerprint,gross,keyHash}){return one(await request(ledger,{method:'POST',body:{order_id:order,pg_order_id:pgOrder,mid,fingerprint,gross,key_hash:keyHash,state:'pending'}}));}
async function finish(order,state){return one(await request(ledger,{method:'PATCH',params:{order_id:'eq.'+order,state:'in.(pending,unknown)'},body:{state,updated_at:new Date().toISOString()}}));}
async function payoutBinding(order){return lookup('igdc_dcenter_execution94_supplier',{order_id:'eq.'+order,active:'eq.true',select:'order_id,fingerprint,seller_id,payout_id,reference,amount,mid,valid_until'});}
const Release=require('./lib/distribution-center-release95');
const testEnabled=()=>Release.testGate()==='test_isolation_configured';
const W=require('./lib/distribution-center-widget96');
const Refund=require('./lib/distribution-center-refund230');
async function confirm(c,{order,amount,key,idempotency},fetcher=fetch){if(c.mode!=='test'||!/^test_(?:g)?sk_/.test(c.key))throw fault(403,'test_only');const r=await fetcher('https://api.tosspayments.com/v1/payments/confirm',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(c.key+':').toString('base64'),'Content-Type':'application/json','Idempotency-Key':idempotency,Accept:'application/json'},body:JSON.stringify({paymentKey:key,orderId:order,amount}),redirect:'error',signal:AbortSignal.timeout(8000)});if(!r.ok)throw fault(502,'confirmation_response_unconfirmed');return D.boundedJson(r);}
async function readPayout(c,id){const r=await fetch('https://api.tosspayments.com/v2/payouts/'+encodeURIComponent(id),{headers:{Authorization:'Basic '+Buffer.from(c.key+':').toString('base64'),Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});return D.boundedJson(r);}
function parse(b){if(!b||typeof b!=='object'||Array.isArray(b)||b.country!=='KR'||!['review','test_confirm','test_reconcile','payout_review','test_prepare','test_widget_confirm','refund_review','test_refund'].includes(b.action)||!R.uuid(b.order))throw fault(400,'invalid_request');const keys=b.action==='test_refund'?['country','action','order','amount','expected_balance','confirm']:b.action==='test_widget_confirm'?['country','action','order','payment_key','intent']:b.action==='test_confirm'?['country','action','order','payment_key']:['country','action','order'];if(Object.keys(b).some(x=>!keys.includes(x)))throw fault(400,'unexpected_input');if(['test_confirm','test_widget_confirm'].includes(b.action)&&(typeof b.payment_key!=='string'||!/^[A-Za-z0-9_-]{10,200}$/.test(b.payment_key)))throw fault(400,'invalid_payment_key');if(b.action==='test_widget_confirm'&&(typeof b.intent!=='string'||!/^\d{1,16}\.[a-f0-9]{64}$/.test(b.intent)))throw fault(400,'invalid_intent');if(b.action==='test_refund'&&(!S.money(b.amount)||!b.amount||!S.money(b.expected_balance)||b.amount>b.expected_balance||b.confirm!=='TEST_REFUND'))throw fault(400,'invalid_refund');return b;}
function makeHandler({owner=A.requireOwner,throttle=D.throttle,bound=boundOrder,config=PG.config,lookupPayment=PG.lookup,enabled=testEnabled,insert=claim,attempt=readAttempt,finalize=finish,confirmPayment=confirm,readBinding=payoutBinding,getPayout=readPayout,widget=Release.widgetConfig,now=Date.now,managementOnly=false,refundStore=Refund.storeFor,refundSend=Refund.cancel}={}){return async e=>{let stage='request';try{
 if(e.httpMethod!=='POST')return out(405,{stage,status:'method_not_allowed'});
 if(typeof e.body!=='string'||e.body.length>1600)return out(400,{stage,status:'invalid_request'});let q;try{q=parse(JSON.parse(e.body));}catch{return out(400,{stage,status:'invalid_request'});}
 stage='authorization';const m=await owner(e);throttle(m.memberId,'site');
 if(managementOnly&&!['review','payout_review','refund_review'].includes(q.action))return out(403,{stage:'deployment_lock',status:'management_release_locked'});
 stage='bound_order';const b=await bound(q.order);if(b.status!=='order_bound_review')return out(409,{stage,...b});const s=b.snapshot;if(s.order!==q.order)return out(409,{stage,status:'order_binding_mismatch'});
 stage='configuration';const c=config();if(!c)return out(409,{stage,status:'pg_not_configured',snapshot:s});
 const pgOrder=c.mode==='test'?R.testOrderId(q.order):R.liveOrderId(q.order);const responseBase={snapshot:s,binding_fingerprint:b.fingerprint,pg_order_id:pgOrder,environment:c.mode};
 if(['refund_review','test_refund'].includes(q.action)){
  stage='refund_binding';let journal=null;if(c.mode==='test'){journal=await attempt(q.order);if(!journal||journal.state!=='confirmed'||journal.order_id!==q.order||journal.pg_order_id!==pgOrder||journal.mid!==c.mid||journal.fingerprint!==b.fingerprint||journal.gross!==s.gross||!/^[a-f0-9]{64}$/.test(journal.key_hash||''))return out(409,{stage,status:'confirmed_test_binding_required'});}
  const binding={pgOrder,mid:c.mid,gross:s.gross,keyHash:journal?.key_hash};
  if(q.action==='test_refund'){
   if(c.mode!=='test'||!enabled())return out(403,{stage,status:'test_refund_disabled'});
   const authorize=async()=>{const freshMember=await owner(e),fresh=await bound(q.order),a=await attempt(q.order),cfg=config();return freshMember.memberId===m.memberId&&fresh.status==='order_bound_review'&&fresh.fingerprint===b.fingerprint&&a?.state==='confirmed'&&a.key_hash===journal.key_hash&&a.fingerprint===journal.fingerprint&&cfg?.mode==='test'&&cfg.mid===c.mid&&cfg.key===c.key;};
   const refund=await Refund.runTest({config:c,binding,query:q,lookup:lookupPayment,enabled,authorize,store:refundStore(e),send:refundSend});return out(refund.state==='test_refund_observed'?200:409,{stage,status:refund.state,refund});
  }
  const evidence=Refund.evidence(await lookupPayment(c,pgOrder),binding);const fresh=await bound(q.order);if(fresh.status!=='order_bound_review'||fresh.fingerprint!==b.fingerprint)return out(409,{stage,status:'order_changed'});
  return out(200,{stage,status:'refund_observed_review_only',environment:c.mode,refund:evidence,settlement_verified:false});
 }
 if(['test_confirm','test_reconcile','test_prepare','test_widget_confirm'].includes(q.action)){
  if(c.mode!=='test'||!/^test_sk_/.test(c.key))return out(403,{stage,status:'test_only'});
  if(!enabled())return out(403,{stage,status:'test_confirmation_disabled'});
  stage='journal';const old=await attempt(q.order);
  const matches=x=>x?.order_id===q.order&&x.pg_order_id===pgOrder&&x.mid===c.mid&&x.fingerprint===b.fingerprint&&x.gross===s.gross&&['pending','unknown','confirmed'].includes(x.state);
  if(old&&!matches(old))return out(409,{stage,status:'journal_binding_changed'});
  if(q.action==='test_prepare'||q.action==='test_widget_confirm'){
   stage='widget_configuration';const w=widget();if(!w||w.mid!==c.mid||w.mode!=='test'||!/^test_gck_/.test(w.client)||!/^test_gsk_/.test(w.key))return out(403,{stage,status:'test_widget_not_configured'});
   if(old)return out(409,{stage,status:'attempt_exists_reconcile_only',...responseBase});
   const fields={member:m.memberId,order:q.order,pgOrder,mid:c.mid,fingerprint:b.fingerprint,gross:s.gross};
   if(q.action==='test_prepare')return out(200,{stage,status:'test_widget_prepared',pg_order_id:pgOrder,gross:s.gross,client_key:w.client,intent:W.issue(fields,w,now()),test_only:true});
   if(!W.verify(q.intent,fields,w,now()))return out(409,{stage,status:'test_widget_intent_expired_or_changed'});
  }
  if(q.action==='test_confirm'||q.action==='test_widget_confirm'){
   if(old)return out(409,{stage,status:'attempt_exists_reconcile_only',...responseBase});
   // Re-read prior to acquiring persistent single-attempt claim. No automatic retry after ambiguity.
   stage='preclaim_recheck';const current=await bound(q.order);if(current.status!=='order_bound_review'||current.fingerprint!==b.fingerprint)return out(409,{stage,status:'order_changed'});
   stage='journal_claim';const created=await insert({order:q.order,pgOrder,mid:c.mid,fingerprint:b.fingerprint,gross:s.gross,keyHash:R.digest(q.payment_key)});if(!matches(created)||created.state!=='pending')return out(409,{stage,status:'journal_claim_unconfirmed'});
   stage='postclaim_recheck';const last=await bound(q.order);if(last.status!=='order_bound_review'||last.fingerprint!==b.fingerprint){await finalize(q.order,'unknown');return out(409,{stage,status:'order_changed_reconcile_only'});}
   stage='test_confirmation';let p;try{const paymentConfig=q.action==='test_widget_confirm'?widget():c;if(!enabled()||!paymentConfig||paymentConfig.mid!==c.mid||paymentConfig.mode!=='test'||q.action==='test_widget_confirm'&&!W.verify(q.intent,{member:m.memberId,order:q.order,pgOrder,mid:c.mid,fingerprint:b.fingerprint,gross:s.gross},paymentConfig,now()))throw Error('widget_configuration_changed');p=await confirmPayment(paymentConfig,{order:pgOrder,amount:s.gross,key:q.payment_key,idempotency:R.digest(['igdc-test-confirm',pgOrder,c.mid])});}catch{try{await finalize(q.order,'unknown');}catch{}return out(502,{stage,status:'test_confirmation_unknown_reconcile_only',...responseBase});}
   const evidence=R.paymentEvidence(p,{snapshot:s,mid:c.mid,mode:'test',now:now()});const ok=evidence.status==='bound_payment_observed'&&p.paymentKey===q.payment_key;stage='journal_finalize';await finalize(q.order,ok?'confirmed':'unknown');return out(ok?200:409,{stage,status:ok?'test_confirmation_observed':'test_confirmation_unconfirmed',...responseBase,...(ok?{evidence}:{})});
  }
  if(!old)return out(404,{stage,status:'no_test_attempt'});
  stage='test_reconciliation';const p=await lookupPayment(c,pgOrder);const evidence=R.paymentEvidence(p,{snapshot:s,mid:c.mid,mode:'test',now:now()});const ok=evidence.status==='bound_payment_observed'&&typeof p.paymentKey==='string'&&R.digest(p.paymentKey)===old.key_hash;const fresh=await bound(q.order);if(fresh.status!=='order_bound_review'||fresh.fingerprint!==b.fingerprint)return out(409,{stage,status:'order_changed'});if(ok&&old.state!=='confirmed')await finalize(q.order,'confirmed');return out(ok?200:409,{stage,status:ok?'test_confirmation_observed':'test_not_confirmed',...responseBase,...(ok?{evidence}:{})});
 }
 stage='payment_lookup';const p=await lookupPayment(c,pgOrder);const evidence=R.paymentEvidence(p,{snapshot:s,mid:c.mid,mode:c.mode,now:now()});
 stage='binding_recheck';const current=await bound(q.order);if(current.status!=='order_bound_review'||current.fingerprint!==b.fingerprint)return out(409,{stage,status:'order_changed'});
 if(q.action==='payout_review'){
  if(c.mode!=='live'||evidence.status!=='bound_payment_observed')return out(409,{stage,status:'live_bound_payment_required',...responseBase,evidence});
  stage='supplier_binding';const f=await readBinding(q.order);if(f.order_id!==q.order||f.mid!==c.mid||f.fingerprint!==b.fingerprint||!P.ref(f.seller_id)||!P.ref(f.payout_id)||!P.ref(f.reference,50)||!S.money(f.amount)||!f.amount||f.amount!==s.catalogue_cost_estimate||!(Date.parse(f.valid_until)>now()))return out(409,{stage,status:'supplier_binding_invalid_or_expired'});
  stage='payout_lookup';const raw=await getPayout(c,f.payout_id);const payout=R.payoutEvidence(raw,{seller:f.seller_id,providerId:f.payout_id,reference:f.reference,cost:f.amount,confirmedPayment:evidence,mode:c.mode});
  const after=await bound(q.order);if(after.status!=='order_bound_review'||after.fingerprint!==b.fingerprint)return out(409,{stage,status:'order_changed'});const again=await readBinding(q.order);if(R.digest(again)!==R.digest(f))return out(409,{stage,status:'supplier_binding_changed'});
  return out(200,{stage,status:'held',...responseBase,evidence,payout,reasons:['live_supplier_quote_required','contractual_refund_and_funding_route_required','dispatch_adapter_not_approved']});
 }
 return out(200,{stage,status:'held',...responseBase,evidence,reasons:['catalogue_cost_is_estimate','order_specific_funding_and_refund_route_required']});
 }catch(err){return out(err.statusCode||503,{stage,status:'request_failed_or_unconfirmed',retry:'read_only_reconciliation'});}};}
exports.parse=parse;exports.confirm=confirm;exports.makeHandler=makeHandler;// Management deployment: immutable server-side lock, independent of environment settings.
exports.handler=makeHandler({managementOnly:true});
