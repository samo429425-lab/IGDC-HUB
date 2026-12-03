'use strict';
// Partner-hosted checkout: no IGDC debit, collection, payout or dispatch. A signed commercial
// agreement and actual partner tests are prerequisites. Config is owner-managed deployment data.
const S=require('./distribution-center-split91');
const T=require('../../../distribution-center/wholesale84-core');
const C=require('./distribution-center-core');
const Act=require('./igdc-center-activation.v1');
const Opt=require('./distribution-center-option-public.v1');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const text=(x,max=120)=>typeof x==='string'&&x.length>0&&x.length<=max&&x===x.trim()&&!/[\x00-\x1f\x7f]/.test(x);
const ref=x=>text(x)&&/^[A-Za-z0-9_.:/-]+$/.test(x)&&!x.includes('://');
const modes=new Set(['supplier_direct','split','postpay']);
const providers=new Set(['supplier_hosted','partner_hosted']);
const revision=x=>Number.isSafeInteger(x)&&x>=1&&x<2147483647;
const date=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(x)?Date.parse(x):NaN;
const flags=Object.freeze({...S.flags,live_execution:false,platform_funding_allowed:false});
function held(code){return {status:'held',code,external_checkout_available:false,...flags};}
function origin(x){try{const u=new URL(x);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.origin===x&&u.hostname.includes('.')&&!/^(?:\d|\[)/.test(u.hostname)&&!/(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(u.hostname)?u.origin:null;}catch{return null;}}
function checkoutUrl(x,allowed){try{if(!text(x,500)||/[\\\s]/.test(x))return null;const u=new URL(x);return allowed.has(u.origin)&&!u.username&&!u.password&&!u.port&&!u.hash&&!u.search&&u.pathname!=='/'&&u.href===x&&!/%(?:2f|5c|00|0a|0d)/i.test(x)?u.href:null;}catch{return null;}}
const keys=['product','seller','product_revision','grant_revision','activation_revision','policy_revision','mode','provider','agreement_ref','quote_ref','contract_expires','quote_expires','checkout_url','merchant_name','merchant_notice','gross','supplier','fee','other','igdc','stock','funding_source','refund_responsibility','supplier_shipping','partner_tested','fixed_single_item'];
function config(env=process.env){
 if(env.DCENTER_ZERO97_ENABLED!=='true')return {status:'disabled',entries:[]};
 let raw,origins;try{const a=env.DCENTER_ZERO97_OFFERS||'',b=env.DCENTER_ZERO97_ORIGINS||'';if(a.length>150000||b.length>5000)throw Error();raw=JSON.parse(a);origins=JSON.parse(b);}catch{return {status:'invalid_configuration',entries:[]};}
 if(!Array.isArray(raw)||raw.length<1||raw.length>200||!Array.isArray(origins)||origins.length<1||origins.length>30||origins.some(x=>!origin(x))||new Set(origins).size!==origins.length)return {status:'invalid_configuration',entries:[]};
 const allowed=new Set(origins),seen=new Set(),urls=new Set(),entries=[];
 for(const x of raw){
  if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==keys.length||keys.some(k=>!Object.hasOwn(x,k))||!uuid(x.product)||seen.has(x.product)||!text(x.seller,200)||![x.product_revision,x.grant_revision,x.activation_revision,x.policy_revision].every(revision)||!modes.has(x.mode)||!providers.has(x.provider)||!ref(x.agreement_ref)||!ref(x.quote_ref)||!Number.isFinite(date(x.contract_expires))||!Number.isFinite(date(x.quote_expires))||date(x.quote_expires)>date(x.contract_expires)||!text(x.merchant_name,100)||!text(x.merchant_notice,200)||!checkoutUrl(x.checkout_url,allowed)||urls.has(x.checkout_url)||x.funding_source!=='customer_payment_only'||x.refund_responsibility!=='partner_contract'||x.supplier_shipping!==true||x.partner_tested!==true||x.fixed_single_item!==true||!Number.isSafeInteger(x.stock)||x.stock<1||x.stock>1000000)return {status:'invalid_configuration',entries:[]};
  const a=S.allocation({currency:'KRW',mode:'split',gross:x.gross,supplier:x.supplier,fee:x.fee,other:x.other});if(a.status!=='allocation_review_only'||a.igdc!==x.igdc)return {status:'invalid_configuration',entries:[]};
  seen.add(x.product);urls.add(x.checkout_url);entries.push(Object.freeze({...x}));
 }
 return {status:'configured_attestation_only',entries};
}
function assess({offer:o,product:p,grant:g,activation:a,policy:t,now=Date.now()}={}){
 if(!o)return held('partner_offer_not_configured');
 if(!Number.isFinite(now)||date(o.contract_expires)<=now||date(o.quote_expires)<=now||date(o.quote_expires)>now+15*60*1000)return held('contract_or_quote_expired_or_too_long');
 if(!p||p.id!==o.product||p.seller_id!==o.seller||p.country!=='KR'||p.status!=='approved'||p.verification_status!=='verified'||p.revision!==o.product_revision)return held('product_or_revision_changed');
 if(!Act.rowValid(a)||a.country!=='KR'||a.enabled!==true||a.revision!==o.activation_revision)return held('country_approval_changed');
 if(!g||g.scope_revision!==o.grant_revision)return held('seller_approval_changed');
 if(!t||t.config_revision!==o.policy_revision||t.direct_ref!==o.agreement_ref)return held('contract_policy_binding_changed');
 const r=T.review({row:p,grant:g,policy:t,channel:'IGDC',mode:o.mode,quantity:1,enabled:true,activationRevision:a.revision,now});
 if(r.status!=='policy_review_only')return held('direct_policy_not_approved');
 if(Opt.publicOptions(p.details).state!=='standard'||p.stock<1||o.stock<1)return held('option_or_stock_unconfirmed');
 let total;try{total=C.price(p.base,p.tax).total+p.shipping;}catch{return held('price_invalid');}
 if(!S.money(total)||total!==o.gross||!S.money(r.estimated_cost)||r.estimated_cost!==o.supplier)return held('price_or_cost_changed');
 return {status:'partner_checkout_configured',external_checkout_available:true,provider:o.provider,mode:o.mode,currency:'KRW',gross:o.gross,merchant_name:o.merchant_name,merchant_notice:o.merchant_notice,expires_at:o.quote_expires,checkout_url:o.checkout_url,...flags};
}
module.exports={uuid,config,assess,held,flags};
