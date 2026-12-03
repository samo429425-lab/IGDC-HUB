'use strict';
// Deterministic synthetic order reconciliation. No adapter is called and no funds are reserved.
(function(root){
 const flags={publish_allowed:false,order_allowed:false,payment_allowed:false,dispatch_allowed:false,payout_allowed:false,simulation:true};
 const id=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,100}$/.test(v);
 const money=v=>Number.isSafeInteger(v)&&v>=0&&v<=1e9;
 const integer=v=>Number.isSafeInteger(v)&&v>=1&&v<=100;
 const modes=['prepay','supplier_direct','postpay','split'];
 const signature=e=>JSON.stringify([e.type,e.order,e.currency,e.amount,e.quantity,e.quote,e.mode,e.stock,e.accepted,e.verified,e.fee,e.payout,e.refund,e.route,e.reference]);
 function replay(plan,events){
  let state='awaiting_payment',trace=[],seen=new Map(),paymentRef=null,supplierRef=null,settlementRef=null;
  const result=code=>({schema:'igdc.wholesale85-rehearsal/1',state,code,trace,...flags});
  const hold=code=>{state='held';return result(code);};
  if(!plan||!id(plan.order)||!id(plan.quote)||!modes.includes(plan.mode)||plan.currency!=='KRW'||!integer(plan.quantity)||![plan.gross,plan.cost,plan.fee].every(money)||!plan.gross||!plan.cost||plan.gross<=plan.cost+plan.fee)return hold('invalid_or_loss_making_plan');
  if(!Array.isArray(events)||events.length>80)return hold('event_limit');
  for(const e of events){
   if(!e||!id(e.id)||!id(e.type)||e.order!==plan.order||e.currency!==plan.currency||e.mode!==plan.mode)return hold('event_scope_mismatch');
   const sig=signature(e);if(seen.has(e.id)){if(seen.get(e.id)!==sig)return hold('duplicate_event_payload_conflict');trace.push({type:e.type,state,code:'identical_event_ignored'});continue;}seen.set(e.id,sig);
   if(state==='held'||state==='cancelled'||state==='refunded')return hold('terminal_state_event_rejected');
   if(e.type==='payment'&&state==='awaiting_payment'){
    if(e.verified!==true||e.amount!==plan.gross||e.quantity!==plan.quantity||!id(e.reference))return hold('payment_mismatch');paymentRef=e.reference;state='awaiting_quote';
   }else if(e.type==='quote'&&state==='awaiting_quote'){
    if(e.verified!==true||e.quote!==plan.quote||e.amount!==plan.cost||!Number.isSafeInteger(e.stock)||e.stock<plan.quantity)return hold('quote_price_stock_changed');state='awaiting_funding';
   }else if(e.type==='funding'&&state==='awaiting_funding'){
    const route=plan.mode==='prepay'?'operator_reservation':plan.mode;if(e.verified!==true||e.route!==route||e.amount!==plan.cost||!id(e.reference))return hold('funding_route_or_amount_mismatch');state='awaiting_supplier';
   }else if(e.type==='supplier'&&state==='awaiting_supplier'){
    if(e.accepted!==true||!id(e.reference)||e.reference===paymentRef)return hold('supplier_acceptance_unverified');supplierRef=e.reference;state='awaiting_delivery';
   }else if(e.type==='unknown_payment'||e.type==='unknown_supplier'){
    return hold('ambiguous_external_result_no_automatic_retry');
   }else if(e.type==='delivery'&&state==='awaiting_delivery'){
    if(e.verified!==true||e.reference!==supplierRef)return hold('delivery_unverified');state='awaiting_settlement';
   }else if(e.type==='settlement'&&state==='awaiting_settlement'){
    if(e.verified!==true||e.amount!==plan.gross||e.fee!==plan.fee||e.payout!==plan.gross-plan.fee-plan.cost||!id(e.reference)||e.reference===supplierRef||e.reference===paymentRef)return hold('settlement_mismatch');settlementRef=e.reference;state='completed_simulation';
   }else if(e.type==='cancel'&&state==='awaiting_payment'){state='cancelled';}
   else if(e.type==='cancel'&&['awaiting_quote','awaiting_funding'].includes(state)){state='refund_review';}
   else if(e.type==='return'&&['awaiting_delivery','awaiting_settlement','completed_simulation'].includes(state)){state='refund_review';}
   else if(e.type==='refund'&&state==='refund_review'){
    if(e.verified!==true||e.refund!==plan.gross||e.reference!==paymentRef)return hold('refund_amount_or_reference_mismatch');state='refunded';
   }else return hold('unexpected_event_order');
   trace.push({type:e.type,state,code:'simulation_transition'});
  }
  return result(state==='completed_simulation'?'simulation_complete_no_transaction':state==='refunded'?'simulation_refund_complete':state==='cancelled'?'simulation_cancelled':'simulation_incomplete');
 }
 function example(mode='supplier_direct',scenario='normal'){
  const plan={order:'demo-order',quote:'demo-quote',mode,currency:'KRW',quantity:1,gross:50000,cost:30000,fee:5000};const common={order:plan.order,currency:plan.currency,mode};const ev=(n,type,extra)=>({...common,id:'e'+n,type,...extra});
  const events=[ev(1,'payment',{verified:true,amount:50000,quantity:1,reference:'p1'}),ev(2,'quote',{verified:true,amount:30000,quote:plan.quote,stock:1}),ev(3,'funding',{verified:true,amount:30000,route:mode==='prepay'?'operator_reservation':mode,reference:'f1'}),ev(4,'supplier',{accepted:true,reference:'s1'}),ev(5,'delivery',{verified:true,reference:'s1'}),ev(6,'settlement',{verified:true,amount:50000,fee:5000,payout:15000,reference:'t1'})];
  if(scenario==='price')events[1].amount++;else if(scenario==='stock')events[1].stock=0;else if(scenario==='duplicate')events.splice(1,0,{...events[0]});else if(scenario==='conflict')events.splice(1,0,{...events[0],amount:50001});else if(scenario==='unknown')events.splice(3,0,ev(7,'unknown_supplier',{}));else if(scenario==='route')events[2].route='wrong_route';else if(scenario==='refund')events.push(ev(7,'return',{}),ev(8,'refund',{verified:true,refund:50000,reference:'p1'}));return replay(plan,events);
 }
 const api={replay,example};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterWholesale85=api;
})(typeof window==='undefined'?globalThis:window);
