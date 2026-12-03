'use strict';
// Optional IGDC-defined partner protocol, NOT an existing vendor API.
// Only negotiated adapters may implement this protocol. No payment, order or payout writes.
const crypto=require('node:crypto'),Z=require('./distribution-center-zero97');
const ref=x=>typeof x==='string'&&/^[A-Za-z0-9_.:/-]{1,120}$/.test(x)&&!x.includes('://');
const text=(x,max)=>typeof x==='string'&&x.length>0&&x.length<=max&&x.trim()===x&&!/[\x00-\x1f\x7f]/.test(x);
const keys=['product','seller','mode','provider','agreement_ref','contract_expires','merchant_name','quote_endpoint','key_env'];
function safeOrigin(x){try{const u=new URL(x);return u.protocol==='https:'&&u.origin===x&&!u.port&&!u.username&&!u.password&&u.hostname.includes('.')&&!/^(?:\d|\[)/.test(u.hostname)&&!/(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(u.hostname);}catch{return false;}}
function safeEndpoint(x,origins){try{const u=new URL(x);return text(x,500)&&!/[\\\s]/.test(x)&&u.href===x&&origins.includes(u.origin)&&!u.port&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname!=='/'&&!/%(?:2f|5c|00|0a|0d)/i.test(x);}catch{return false;}}
function config(env=process.env){
 if(env.DCENTER_ZERO97_ENABLED!=='true'||!env.DCENTER_ZERO97_FEEDS)return {status:'not_configured',entries:[]};
 try{
  const raw=env.DCENTER_ZERO97_FEEDS, originsRaw=env.DCENTER_ZERO97_FEED_ORIGINS||'', checkoutRaw=env.DCENTER_ZERO97_ORIGINS||'';
  if(raw.length>100000||originsRaw.length>5000||checkoutRaw.length>5000)throw Error();
  const entries=JSON.parse(raw),origins=JSON.parse(originsRaw),checkoutOrigins=JSON.parse(checkoutRaw);
  if(!Array.isArray(entries)||!entries.length||entries.length>200||![origins,checkoutOrigins].every(x=>Array.isArray(x)&&x.length>=1&&x.length<=30&&x.every(safeOrigin)&&new Set(x).size===x.length))throw Error();
  const seen=new Set();
  for(const x of entries){
   if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==keys.length||keys.some(k=>!Object.hasOwn(x,k))||!Z.uuid(x.product)||seen.has(x.product)||!text(x.seller,200)||!['supplier_direct','split','postpay'].includes(x.mode)||!['partner_hosted','supplier_hosted'].includes(x.provider)||!ref(x.agreement_ref)||!text(x.merchant_name,100)||typeof x.contract_expires!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(x.contract_expires)||!Number.isFinite(Date.parse(x.contract_expires))||!safeEndpoint(x.quote_endpoint,origins)||typeof x.key_env!=='string'||!/^DCENTER_ZERO97_FEED_KEY_[A-Z0-9_]{1,40}$/.test(x.key_env)||typeof env[x.key_env]!=='string'||! /^[A-Za-z0-9_-]{43,128}$/.test(env[x.key_env]))throw Error();
   seen.add(x.product);
  }
  return {status:'configured',entries,checkoutOrigins};
 }catch{return {status:'invalid_feed_configuration',entries:[]};}
}
const hmac=(key,data)=>crypto.createHmac('sha256',key).update(data).digest('hex');
const signRequest=(key,product,nonce)=>hmac(key,'IGDC-QUOTE-REQUEST-v1\n'+product+'\n'+nonce);
const signResponse=(key,nonce,raw)=>hmac(key,'IGDC-QUOTE-RESPONSE-v1\n'+nonce+'\n'+raw);
function equal(a,b){return typeof a==='string'&&/^[a-f0-9]{64}$/.test(a)&&crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));}
async function boundedText(r){
 const type=r.headers.get('content-type')||'';if(!/^application\/json(?:\s*;|$)/i.test(type))throw Error('feed_content_type');
 const len=r.headers.get('content-length');if(len!==null&&(!/^\d+$/.test(len)||Number(len)>32768))throw Error('feed_too_large');
 if(!r.body?.getReader)throw Error('feed_body_missing');const rd=r.body.getReader(),parts=[];let count=0;
 try{for(;;){const {value,done}=await rd.read();if(done)break;count+=value.byteLength;if(count>32768){await rd.cancel();throw Error('feed_too_large');}parts.push(Buffer.from(value));}}finally{rd.releaseLock();}
 return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts));
}
async function readOffer(entry,cfg,{env=process.env,fetcher=fetch,nonce=crypto.randomBytes(24).toString('hex'),now=Date.now()}={}){
 if(Date.parse(entry.contract_expires)<=now)return {status:'feed_contract_expired'};
 try{
  const key=env[entry.key_env];if(typeof key!=='string'||! /^[A-Za-z0-9_-]{43,128}$/.test(key)||! /^[a-f0-9]{48}$/.test(nonce))throw Error('feed_key_or_nonce');
  const u=new URL(entry.quote_endpoint);u.searchParams.set('product',entry.product);
  const r=await fetcher(u.href,{method:'GET',headers:{Accept:'application/json','X-IGDC-Nonce':nonce,'X-IGDC-Signature':signRequest(key,entry.product,nonce)},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4000)});
  if(!r.ok)return {status:'partner_feed_unavailable'};
  const raw=await boundedText(r);
  if(!equal(r.headers.get('x-igdc-signature'),signResponse(key,nonce,raw)))return {status:'partner_feed_signature_invalid'};
  const row=JSON.parse(raw);
  if(!row||row.product!==entry.product||row.seller!==entry.seller||row.mode!==entry.mode||row.provider!==entry.provider||row.agreement_ref!==entry.agreement_ref||row.merchant_name!==entry.merchant_name||Date.parse(row.contract_expires)>Date.parse(entry.contract_expires))return {status:'partner_feed_binding_mismatch'};
  const checked=Z.config({DCENTER_ZERO97_ENABLED:'true',DCENTER_ZERO97_OFFERS:JSON.stringify([row]),DCENTER_ZERO97_ORIGINS:JSON.stringify(cfg.checkoutOrigins)});
  if(checked.status!=='configured_attestation_only')return {status:'partner_feed_offer_invalid'};
  return {status:'partner_quote_signature_valid',offer:checked.entries[0]};
 }catch{return {status:'partner_feed_unavailable'};}
}
module.exports={config,readOffer,signRequest,signResponse};
