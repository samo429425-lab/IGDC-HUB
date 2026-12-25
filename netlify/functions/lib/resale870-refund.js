'use strict';
const C=require('./resale833-core'),F=require('./resale840-fulfillment'),R=require('./resale846-reconcile');
const protocol='igdc.resale.return/1',ok=x=>{if(!x)throw Error('return_evidence_unverified');},money=C.money;
const buyerStates=['REQUESTED','APPROVED','REJECTED','REFUNDED'],returnStates=['NOT_REQUIRED','REQUESTED','IN_TRANSIT','RECEIVED','DISPUTED','UNKNOWN'],recoveryStates=['PENDING','WAIVED','RECOVERED','DISPUTED','UNKNOWN'];
function assess(row,caseRef,e,now=Date.now()){
 ok(row?.state==='accepted_review'&&row.txState==='accepted_review'&&R.key(row.orderKey)&&['prepareRef','depositRef','supplierOrderRef','paymentRef','sourceRef','listing','seller'].every(k=>C.id(row[k]))&&money(row.gross)&&row.gross>0&&money(row.cost)&&row.cost>0&&row.cost<=row.gross&&C.id(caseRef));
 ok(e?.protocol===protocol&&e.currency==='KRW'&&e.orderKey===row.orderKey&&e.prepareRef===row.prepareRef&&e.depositRef===row.depositRef&&e.supplierOrderRef===row.supplierOrderRef&&e.supplierPaymentRef===row.paymentRef&&e.caseRef===caseRef&&C.id(e.buyerPaymentRef)&&C.id(e.eventRef)&&e.orderDelivered===true&&e.originalPaymentMatched===true&&e.officialReturnVerified===true&&e.originalGross===row.gross&&e.originalCost===row.cost&&Number.isSafeInteger(e.checkedAt)&&e.checkedAt<=now&&now-e.checkedAt<=120000);
 ok(['DAANGN','COUPANG','GMARKET','AUCTION','ELEVENST','IGDC'].includes(row.channel)&&e.channel===row.channel&&e.seller===row.seller&&e.sourceRef===row.sourceRef&&e.listing===row.listing&&typeof e.productTitle==='string'&&e.productTitle.trim()&&e.productTitle.length<=250&&!/[\x00-\x1f\x7f]/.test(e.productTitle));
 ok(buyerStates.includes(e.buyerState)&&returnStates.includes(e.returnState)&&recoveryStates.includes(e.recoveryState)&&['MARKETPLACE_ORIGINAL','IGDC_ORIGINAL'].includes(e.refundRoute));
 ok((row.channel==='IGDC')===(e.refundRoute==='IGDC_ORIGINAL'));
 for(const k of ['requestedAmount','buyerRefund','supplierRecovery','orderRefundTotal','orderRecoveryTotal'])ok(money(e[k]));
 ok(e.requestedAmount>0&&e.requestedAmount<=row.gross&&e.buyerRefund<=e.requestedAmount&&e.orderRefundTotal>=e.buyerRefund&&e.orderRefundTotal<=row.gross&&e.orderRecoveryTotal>=e.supplierRecovery&&e.orderRecoveryTotal<=row.cost);
 ok(e.buyerState==='REFUNDED'?e.buyerRefund===e.requestedAmount&&C.id(e.refundRef)&&e.refundConfirmed===true:e.buyerRefund===0&&!e.refundRef);
 ok(e.recoveryState==='RECOVERED'?e.supplierRecovery>0&&C.id(e.recoveryRef)&&e.recoveryConfirmed===true:e.supplierRecovery===0&&!e.recoveryRef);
 const caseKey=F.hash(['return',row.channel,row.seller,caseRef]);
 const o={orderKey:row.orderKey,caseKey,eventKey:F.hash([caseKey,e.eventRef]),checkedAt:e.checkedAt,productTitle:e.productTitle.trim(),channel:row.channel,sourceRef:row.sourceRef,listing:row.listing,seller:row.seller,buyerPaymentHash:F.hash(['buyer-payment',e.buyerPaymentRef]),buyerState:e.buyerState,returnState:e.returnState,recoveryState:e.recoveryState,refundRoute:e.refundRoute,requestedAmount:e.requestedAmount,buyerRefund:e.buyerRefund,supplierRecovery:e.supplierRecovery,orderRefundTotal:e.orderRefundTotal,orderRecoveryTotal:e.orderRecoveryTotal,refundReceiptHash:e.refundRef?F.hash(['refund',e.refundRef]):null,recoveryReceiptHash:e.recoveryRef?F.hash(['supplier-recovery',e.recoveryRef]):null,settlement:null};
 if(e.settlement!=null){const s=e.settlement;ok(e.buyerState==='REFUNDED'&&['RECOVERED','WAIVED'].includes(e.recoveryState)&&['RECEIVED','NOT_REQUIRED'].includes(e.returnState)&&s.confirmed===true&&C.id(s.ref)&&['feeReturned','returnExpense','otherExpense'].every(k=>money(s[k]))&&s.feeReturned<=row.gross);o.settlement={receiptHash:F.hash(['return-settlement',s.ref]),feeReturned:s.feeReturned,returnExpense:s.returnExpense,otherExpense:s.otherExpense,netAdjustment:e.supplierRecovery+s.feeReturned-e.buyerRefund-s.returnExpense-s.otherExpense};}
 // Signed evidence must refer to globally unique provider receipts. No addresses or bank details.
 o.evidenceHash=F.hash(o);return o;
}
module.exports={protocol,assess};
