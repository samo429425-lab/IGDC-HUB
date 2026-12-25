'use strict';
// Evidence reconciliation, never a command to send funds, order, refund, or edit a marketplace.
const C=require('./resale833-core'),F=require('./resale840-fulfillment');
const key=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function assess(row,e,now=Date.now()){
 if(!row||!key(row.orderKey)||!C.money(row.gross)||!row.gross||!C.money(row.cost)||!row.cost||row.cost>row.gross||!['claimed','accepted_review','uncertain_no_retry','held_changed_after_claim'].includes(row.state))throw Error('claim_unverified');
 if(!e||e.orderKey!==row.orderKey||e.prepareRef!==row.prepareRef||!C.id(e.eventRef)||!Number.isSafeInteger(e.checkedAt)||e.checkedAt>now||now-e.checkedAt>300000||!['UNKNOWN','NONE','PAID','REVERSED'].includes(e.paymentState)||!['UNKNOWN','NONE','ACCEPTED','SHIPPED','DELIVERED','CANCELLED'].includes(e.supplierState)||!['UNKNOWN','OPEN','CANCELLED','REFUNDED','DELIVERED'].includes(e.channelState)||!C.money(e.paidAmount)||!C.money(e.refundAmount))throw Error('receipt_unverified');
 let status='pending_evidence';
 const paid=e.paymentState==='PAID'&&e.paidAmount===row.cost&&C.id(e.paymentRef)&&(!row.paymentRef||row.paymentRef===e.paymentRef);
 const accepted=['ACCEPTED','SHIPPED','DELIVERED'].includes(e.supplierState)&&C.id(e.supplierOrderRef)&&(!row.supplierOrderRef||row.supplierOrderRef===e.supplierOrderRef);
 const shipped=['SHIPPED','DELIVERED'].includes(e.supplierState)&&C.id(e.trackingRef)&&C.id(e.carrier);
 const refunded=e.channelState==='REFUNDED'&&e.refundAmount===row.gross&&C.id(e.refundRef);
 if((e.refundAmount>0&&e.channelState!=='REFUNDED')||(['NONE','UNKNOWN','REVERSED'].includes(e.paymentState)&&e.paidAmount>0)||e.refundAmount>row.gross||e.paymentState==='PAID'&&!paid||['ACCEPTED','SHIPPED','DELIVERED'].includes(e.supplierState)&&!accepted||['SHIPPED','DELIVERED'].includes(e.supplierState)&&!shipped||e.channelState==='REFUNDED'&&!refunded)status='evidence_conflict';
 else if(refunded)status=(paid||accepted)?'supplier_recovery_review':'refund_evidence_review';
 else if(e.channelState==='CANCELLED'||e.supplierState==='CANCELLED')status='refund_required_review';
 else if(e.channelState==='DELIVERED'&&e.supplierState==='DELIVERED'&&paid&&accepted&&shipped)status='delivered_evidence_review';
 else if(shipped&&paid&&accepted)status='tracking_evidence_review';
 else if(paid&&accepted)status='accepted_evidence_review';
 else if(row.state==='uncertain_no_retry'||row.state==='claimed')status='uncertain_no_retry';
 // Hash opaque provider references, do not persist raw data or customer contact/address.
 return {orderKey:row.orderKey,eventKey:F.hash([row.orderKey,e.eventRef]),evidenceHash:F.hash([e.orderKey,e.prepareRef,e.checkedAt,e.paymentState,e.supplierState,e.channelState,e.paidAmount,e.refundAmount,e.paymentRef||null,e.supplierOrderRef||null,e.trackingRef||null,e.carrier||null,e.refundRef||null]),checkedAt:e.checkedAt,status,...(paid?{paymentReceiptHash:F.hash(['payment',e.paymentRef])}:{}),...(accepted?{supplierReceiptHash:F.hash(['supplier',e.supplierOrderRef])}:{}),...(refunded?{refundReceiptHash:F.hash(['refund',e.refundRef])}:{})};
}
module.exports={assess,key};
