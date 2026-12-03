'use strict';
// Bound order reconciliation. Existing orders are request records, not proof of a sale.
const crypto=require('node:crypto');
const S=require('./distribution-center-split91');
const P=require('./distribution-center-payout92');
const T=require('../../../distribution-center/wholesale84-core');
const C=require('./distribution-center-core');
const Act=require('./igdc-center-activation.v1');
const Options=require('./distribution-center-option-public.v1');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const digest=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const safeText=x=>typeof x==='string'&&x.length>0&&x.length<=200&&!/[\x00-\x1f\x7f]/.test(x);
function orderSnapshot({order,product,grant,activation,policy,now=Date.now()}={}){
 const fail=code=>({status:'held',code,...S.flags});
 if(!order||!uuid(order.id)||!uuid(order.product_id)||!safeText(order.seller_id)||order.country!=='KR'||!Number.isSafeInteger(order.quantity)||order.quantity<1||order.quantity>99||!S.money(order.total)||!order.total)return fail('order_record_unconfirmed');
 if(!product||product.id!==order.product_id||product.seller_id!==order.seller_id||product.country!=='KR'||product.status!=='approved'||product.verification_status!=='verified'||!Number.isSafeInteger(product.revision)||product.revision<0)return fail('product_scope_or_approval_changed');
 if(!Act.rowValid(activation)||activation.country!=='KR'||activation.enabled!==true)return fail('country_not_active');
 if(Options.publicOptions(product.details).state!=='standard')return fail('option_order_binding_required');
 if(!S.money(product.base)||!S.money(product.shipping)||!S.money(product.cost)||!product.cost)return fail('invalid_catalogue_amount');
 let unit;try{unit=C.price(product.base,product.tax).total;}catch{return fail('tax_policy_invalid');}
 const total=unit*order.quantity+product.shipping;
 if(!S.money(total)||total!==order.total)return fail('order_price_changed_or_shipping_mismatch');
 const review=T.review({row:product,grant,policy,enabled:true,activationRevision:activation.revision,channel:'IGDC',mode:'split',quantity:order.quantity,now});
 if(review.status!=='policy_review_only')return {...fail('trade_policy_held'),reasons:review.reasons};
 // Catalogue cost/shipping are estimates only, not a binding supplier quote.
 const cost=review.estimated_cost;
 if(!S.money(cost)||cost<=0||cost>=total)return fail('estimated_margin_nonpositive');
 if(!Number.isSafeInteger(policy.config_revision)||policy.config_revision<1)return fail('policy_revision_unconfirmed');
 const snapshot={order:order.id,product:product.id,country:'KR',quantity:order.quantity,gross:total,catalogue_cost_estimate:cost,product_revision:product.revision,grant_revision:grant.scope_revision,activation_revision:activation.revision,policy_revision:policy.config_revision};
 // Include supplier owner in internal digest; never emit member/customer identity.
 return {status:'order_bound_review',snapshot,fingerprint:digest([snapshot,order.seller_id]),...S.flags};
}
const testOrderId=id=>uuid(id)?'igdc-test-'+id:null;
const liveOrderId=id=>uuid(id)?'igdc-'+id:null;
function paymentEvidence(raw,{snapshot,mid,mode,now=Date.now()}={}){
 if(!snapshot||!['test','live'].includes(mode))return {status:'held',code:'invalid_binding',...S.flags};
 const order=mode==='test'?testOrderId(snapshot.order):liveOrderId(snapshot.order);
 const review=S.reviewPayment(raw,{order,mid,expected:snapshot.gross,now});
 if(review.status!=='payment_observed_review_only')return {...review,order_binding_verified:false};
 return {...review,status:'bound_payment_observed',order_binding_verified:true,test_only:mode==='test',...S.flags};
}
function payoutEvidence(raw,{seller,providerId,reference,cost,confirmedPayment,mode}={}){
 // Explicitly never use a test payment to prove live supplier funding.
 if(confirmedPayment?.status!=='bound_payment_observed'||confirmedPayment.test_only!==false||mode!=='live')return {status:'held',code:'live_bound_payment_required',...S.flags};
 const p=P.payout(raw,{id:providerId,destination:seller,reference,cost});
 return {...p,order_binding_verified:false,payout_reference_matched:p.status==='payout_observed_review_only',supplier_quote_verified:false,refund_route_verified:false,dispatch_ready:false,...S.flags};
}
module.exports={uuid,digest,orderSnapshot,testOrderId,liveOrderId,paymentEvidence,payoutEvidence};
