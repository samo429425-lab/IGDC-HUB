'use strict';
const Admin=require('./lib/global-slot-console-auth');
// Share the existing, tested national-center target NET margin calculator.
// This adapter is intentionally KR-only: no guessed tax or currency policy.
const pricing=require('../../distribution-center/product-policy-core');
const reply=(statusCode,body)=>({statusCode,headers:{'content-type':'application/json; charset=utf-8','cache-control':'private,no-store','x-content-type-options':'nosniff'},body:JSON.stringify(body)});
function preview(b){if(!b||b.country!=='KR')throw Object.assign(Error('현재 검증된 원화 가격 계산만 지원합니다. 해외 세금·통화 규칙은 별도 연결해야 합니다.'),{statusCode:400});const marginUnspecified=b.margin==null;return {...pricing.targetPrice({cost:b.cost,fulfillment:b.fulfillment,other:b.other,shipping:b.shipping,fee:b.fee,margin:marginUnspecified?0:b.margin,tax:b.tax}),currency:'KRW',estimate_only:true,marginUnspecified};}
exports.preview=preview;
exports.handler=async e=>{try{if(e.httpMethod!=='POST')return reply(405,{ok:false,error:'POST 요청만 지원'});const actor=await require("./lib/distribution-center-auth").requireCommerceHeadquarters(e);Admin.requireCapability(actor,'approve');if(typeof e.body!=='string'||e.body.length>4096)return reply(400,{ok:false,error:'요청 크기 오류'});let b;try{b=JSON.parse(e.body);return reply(200,{ok:true,quote:preview(b)});}catch(err){return reply(400,{ok:false,error:err.message});}}catch(err){return reply(err.statusCode||503,{ok:false,error:err.statusCode?err.message:'관리자 인증 또는 가격 계산 연결 실패'});}};
