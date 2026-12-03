'use strict';
// Owner-only read-only PG reconciliation. No customer data, keys, or external response bodies are returned.
const A=require('./lib/distribution-center-auth'),D=require('./lib/distribution-center-discovery'),S=require('./lib/distribution-center-split91');
const P=require('./lib/distribution-center-payout92');
const out=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify({schema:'igdc.split91-review/1',read_only:true,...body,...S.flags})});
function config(env=process.env){
 const key=env.DCENTER_TOSS_READ_SECRET||'',mid=env.DCENTER_TOSS_READ_MID||'',mode=env.DCENTER_TOSS_READ_MODE||'test';
 if(key!==key.trim()||mid!==mid.trim()||!['test','live'].includes(mode)||!new RegExp('^'+mode+'_sk_[A-Za-z0-9_-]{10,200}$').test(key)||! /^[A-Za-z0-9_-]{1,100}$/.test(mid))return null;
 return {key,mid,mode};
}
async function readPath(c,path,fetcher=fetch){
 const r=await fetcher('https://api.tosspayments.com'+path,{method:'GET',headers:{Authorization:'Basic '+Buffer.from(c.key+':').toString('base64'),Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
 if(!r.ok)throw Error('provider_read_failed');return D.boundedJson(r);
}
const lookup=(c,order,fetcher=fetch)=>readPath(c,'/v1/payments/orders/'+encodeURIComponent(order),fetcher);
const balanceRead=c=>readPath(c,'/v2/balances');
const sellerRead=(c,id)=>readPath(c,'/v2/sellers/'+encodeURIComponent(id));
const payoutRead=(c,id)=>readPath(c,'/v2/payouts/'+encodeURIComponent(id));
function makeHandler({owner=A.requireOwner,throttle=D.throttle,getConfig=config,getPayment=lookup,getBalance=balanceRead,getSeller=sellerRead,getPayout=payoutRead,now=Date.now}={}){return async e=>{let stage='request';try{
 if(e.httpMethod!=='POST')return out(405,{stage,status:'method_not_allowed'});
 if(typeof e.body!=='string'||e.body.length>2000)return out(400,{stage,status:'invalid_request'});
 let b;try{b=JSON.parse(e.body);}catch{return out(400,{stage,status:'invalid_request'});}
 if(!b||!['status','review','funding_review','payout_review'].includes(b.action)||b.country!=='KR')return out(400,{stage,status:'invalid_request'});
 stage='authorization';const member=await owner(e);throttle(member.memberId,'site');
 stage='config';const c=getConfig();if(b.action==='status')return out(200,{stage,country:'KR',status:c?'configured_not_tested':'not_configured',environment:c?.mode||null});
 if(b.action==='funding_review'||b.action==='payout_review'){
  stage='payout_request_validation';if(!S.money(b.cost)||!b.cost||!P.ref(b.seller)||(b.action==='payout_review'&&(!P.ref(b.payout)||!P.ref(b.reference,50))))return out(400,{stage,status:'invalid_review'});
  if(!c)return out(409,{stage,status:'not_configured'});
  stage='seller_read';const seller=P.seller(await getSeller(c,b.seller),b.seller);
  if(b.action==='funding_review'){
   stage='balance_read';const balance=P.balance(await getBalance(c),b.cost);
   return out(200,{stage,country:'KR',environment:c.mode,status:'held',seller,balance,reasons:['aggregate_balance_not_order_specific','trusted_order_and_supplier_binding_required','supplier_contract_and_refund_route_required']});
  }
  stage='payout_read';const payout=P.payout(await getPayout(c,b.payout),{id:b.payout,destination:b.seller,reference:b.reference,cost:b.cost});
  return out(200,{stage,country:'KR',environment:c.mode,status:'held',seller,payout,reasons:['trusted_order_and_supplier_binding_required','refund_route_required']});
 }
 stage='allocation';const plan=S.allocation(b.plan);if(plan.status==='held'||!S.id(b.order))return out(400,{stage,status:'invalid_review',reasons:plan.reasons||['invalid_order_id']});
 if(!c)return out(409,{stage,status:'not_configured',allocation:plan});
 stage='payment_read';const p=await getPayment(c,b.order);const observed=S.reviewPayment(p,{order:b.order,mid:c.mid,expected:plan.gross,now:now()});
 stage='reconciliation';return out(200,{stage,country:'KR',environment:c.mode,payment:observed,...S.reconcile({plan:b.plan,payment:observed,now:now()})});
 }catch(err){return out(stage==='authorization'?(err.statusCode||403):503,{stage,status:stage==='authorization'?'owner_required_or_unavailable':'review_unavailable'});}};}
exports.config=config;exports.lookup=lookup;exports.makeHandler=makeHandler;exports.handler=makeHandler();
