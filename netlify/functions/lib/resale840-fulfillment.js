'use strict';
// Server-only order -> buyer direct-shipping adapter. Never expose receiver data to a UI.
// The IGDC partner protocol implemented here requires an actual signed supplier/bank bridge contract.
const crypto=require('node:crypto'),C=require('./resale833-core'),M=require('./distribution-center-market-read');
const fail=code=>{throw Object.assign(Error(code),{code});};
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const mac=(key,domain,raw)=>crypto.createHmac('sha256',key).update(domain+'\n'+raw).digest('hex');
const eq=(a,b)=>typeof a==='string'&&/^[a-f0-9]{64}$/.test(a)&&typeof b==='string'&&/^[a-f0-9]{64}$/.test(b)&&crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const secret=s=>typeof s==='string'&&s.length>=32&&s.length<=512;
const digits=x=>M.id(x);
const text=(s,n,optional=false)=>{if(optional&&s==null)return '';if(typeof s!=='string'||s.length>n||/[\x00-\x1f\x7f|]/.test(s)||!optional&&!s.trim())fail('invalid_receiver');return s.trim();};
const phone=x=>typeof x==='string'&&/^\+?[0-9][0-9 -]{7,19}$/.test(x)&&x.replace(/[^\d]/g,'').length>=9&&x.replace(/[^\d]/g,'').length<=15;
function receiver(r){
 if(!r||!/^\d{5}$/.test(r.postCode||''))fail('invalid_receiver');
 // Prefer the channel-provided masked phone. Never use an unrelated purchaser contact.
 const safe=phone(r.safeNumber),actual=phone(r.receiverNumber);if(!safe&&!actual)fail('invalid_receiver_phone');
 return {name:text(r.name,100),phone:(safe?r.safeNumber:r.receiverNumber).replace(/[ -]/g,''),phoneType:safe?'relay':'direct',postalCode:r.postCode,address1:text(r.addr1,250),address2:text(r.addr2,250,true)};
}
function parsePO(doc,job,map){
 if(![200,'200'].includes(doc?.code)||!doc.data||Array.isArray(doc.data))fail('order_response_invalid');
 const d=doc.data;if(digits(d.orderId)!==job.order||digits(d.shipmentBoxId)!==job.shipment)fail('order_identity_mismatch');
 if(d.status!=='INSTRUCT')fail('order_not_in_preparation');
 // Partial/multi-item fulfillment has separate splitting rules. Fail closed rather than duplicate shipping.
 if(!Array.isArray(d.orderItems)||d.orderItems.length!==1)fail('multi_line_requires_split_adapter');
 const x=d.orderItems[0];
 if(String(x.sequenceNo)!==job.line||digits(x.vendorItemId)!==map.option||digits(x.sellerProductId)!==map.listing)fail('listing_or_option_mismatch');
 if(!C.qty(x.shippingCount)||x.cancelCount!==0||x.holdCountForCancel!==0||x.canceled===true)fail('order_cancelled_or_quantity_unverified');
 const names=[x.sellerProductName,x.sellerProductItemName,x.vendorItemName];
 if(names.some(v=>typeof v!=='string'||v.length>400)||names[0]!==map.productName||names[1]!==map.optionName||names[2]!==map.vendorItemName)fail('listing_title_changed');
 if(map.externalSku!==undefined&&x.externalVendorSkuCode!==map.externalSku)fail('order_sku_changed');
 const dest={...receiver(d.receiver),deliveryNote:text(d.parcelPrintMessage,250,true)};
 const b=C.binding({channel:'COUPANG',country:'KR',origin:map.origin,seller:map.seller,listing:map.listing,option:map.option,product:map.product,supplier:map.supplier,supplierSku:map.supplierSku,order:job.order,line:job.line,revision:map.revision,quantity:x.shippingCount,providerAccount:map.vendor,shipment:job.shipment,...(map.supplierOption?{supplierOption:map.supplierOption}:{})});
 const orderPrice=M.money(x.orderPrice),discount=M.money(x.discountPrice),shipping=M.money(d.shippingPrice),unit=M.money(x.salesPrice);
 // Strict, simple order lane. Discounts, additional shipping charges, missing amounts, and overflow require separate settlement evidence.
 const gross=orderPrice!==null&&unit!==null&&Number.isSafeInteger(unit*x.shippingCount)&&orderPrice===unit*x.shippingCount&&orderPrice>0&&C.money(orderPrice)&&discount===0&&shipping===0?orderPrice:null;
 return {binding:b,destination:dest,gross,externalSku:typeof x.externalVendorSkuCode==='string'?x.externalVendorSkuCode:null};
}
async function readPO(keys,job,map,fetcher=fetch){
 if(!keys||keys.vendor!==map.vendor)fail('vendor_mismatch');
 const path='/v2/providers/openapi/apis/api/v5/vendors/'+keys.vendor+'/ordersheets/'+digits(job.shipment);
 return parsePO(await M.request(keys,path,'',fetcher),job,map);
}
function config(env=process.env){
 const mode=env.IGDC_RESALE840_MODE||'disabled';if(!['disabled','review','live'].includes(mode))fail('invalid_mode');
 if(mode==='disabled')return {mode};
 if(!secret(env.IGDC_RESALE840_TRIGGER_SECRET))fail('trigger_unconfigured');
 let raw;try{raw=JSON.parse(env.IGDC_RESALE840_LISTINGS||'[]');}catch{fail('listing_config_invalid');}
 if(!Array.isArray(raw)||!raw.length||raw.length>500)fail('listing_config_invalid');
 const seen=new Set(),maps=raw.map(x=>{
  if(!x||typeof x.member!=='string'||x.member.length<1||x.member.length>200||!['HQ','CENTER','AI'].includes(x.origin)||!['product','supplier','supplierSku','revision','seller'].every(k=>C.id(x[k]))||!/^([A-Z][A-Z0-9]{5,19})$/.test(x.vendor||'')||!['productName','optionName','vendorItemName'].every(k=>typeof x[k]==='string'&&x[k].length<=400)||!x.productName||!x.vendorItemName)fail('listing_config_invalid');
  const listing=digits(x.listing),option=digits(x.option),k=[x.vendor,listing,option].join(':');if(seen.has(k))fail('duplicate_listing');seen.add(k);
  return {...x,listing,option};
 });
 const cfg={mode,maps,triggerSecret:env.IGDC_RESALE840_TRIGGER_SECRET};
 if(mode==='review')return cfg;
 if(env.IGDC_RESALE840_LIVE_APPROVED!=='true'||!secret(env.IGDC_RESALE840_BRIDGE_SECRET)||!secret(env.IGDC_RESALE840_PII_KEY))fail('live_approval_missing');
 let url;try{url=new URL(env.IGDC_RESALE840_BRIDGE_URL);}catch{fail('bridge_unconfigured');}
 // Fixed administrator-configured origin; no request-supplied host, redirects, IP addresses, or URL credentials.
 if(url.protocol!=='https:'||url.port||url.username||url.password||url.search||url.hash||url.pathname!=='/igdc/resale/v1'||!url.hostname.includes('.')||/^[\d.]+$/.test(url.hostname)||url.hostname.endsWith('.local')||url.hostname.endsWith('.internal'))fail('bridge_url_invalid');
 let suppliers;try{suppliers=JSON.parse(env.IGDC_RESALE840_APPROVED_SUPPLIERS||'[]');}catch{fail('supplier_config_invalid');}
 if(!Array.isArray(suppliers)||!suppliers.length||suppliers.some(x=>!C.id(x))||new Set(suppliers).size!==suppliers.length)fail('supplier_config_invalid');
 return {...cfg,bridgeURL:url.href,bridgeSecret:env.IGDC_RESALE840_BRIDGE_SECRET,piiKey:env.IGDC_RESALE840_PII_KEY,suppliers};
}
function jobFrom(raw,sig,cfg,now=Date.now()){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>2048||!eq(sig,mac(cfg.triggerSecret,'IGDC-RESALE840-TRIGGER-v1',raw)))fail('unauthorized_trigger');
 let j;try{j=JSON.parse(raw);}catch{fail('invalid_trigger');}
 if(!j||Object.keys(j).some(k=>!['member','vendor','listing','option','order','shipment','line','issuedAt','requestedMode'].includes(k))||(j.requestedMode!==undefined&&!['review','live'].includes(j.requestedMode))||typeof j.member!=='string'||!/^\d{1,20}$/.test(j.line||'')||!Number.isSafeInteger(j.issuedAt)||j.issuedAt>now||now-j.issuedAt>120000)fail('stale_or_invalid_trigger');
 const map=cfg.maps.find(x=>x.member===j.member&&x.vendor===j.vendor&&x.listing===digits(j.listing)&&x.option===digits(j.option));
 if(!map)fail('listing_not_approved');return {job:{...j,order:digits(j.order),shipment:digits(j.shipment)},map};
}
function deliveryMAC(dest,piiKey){return mac(piiKey,'IGDC-RESALE840-DESTINATION-v1',JSON.stringify(dest));}
async function bridge(cfg,action,body,fetcher=fetch){
 const requestId=crypto.randomUUID(),raw=JSON.stringify({schema:'igdc.resale840.bridge/1',action,requestId,body});
 const r=await fetcher(cfg.bridgeURL,{method:'POST',headers:{'Content-Type':'application/json','X-IGDC-Signature':mac(cfg.bridgeSecret,'IGDC-RESALE840-BRIDGE-v1',raw)},body:raw,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
 if(!r.ok)fail('bridge_unavailable');const len=r.headers.get('content-length');if(len&&Number(len)>65536)fail('bridge_response_invalid');
 const reader=r.body?.getReader();if(!reader)fail('bridge_response_invalid');
 let size=0;const chunks=[];try{while(true){const v=await reader.read();if(v.done)break;size+=v.value.length;if(size>65536)fail('bridge_response_invalid');chunks.push(Buffer.from(v.value));}}finally{await reader.cancel().catch(()=>{});}
 const data=Buffer.concat(chunks).toString('utf8');if(!eq(r.headers.get('x-igdc-signature'),mac(cfg.bridgeSecret,'IGDC-RESALE840-BRIDGE-RESPONSE-v1',data)))fail('bridge_signature_invalid');
 let d;try{d=JSON.parse(data);}catch{fail('bridge_response_invalid');}
 if(d?.schema!=='igdc.resale840.bridge/1'||d.requestId!==requestId||d.action!==action||!d.body)fail('bridge_response_invalid');
 return d.body;
}
// Legacy review path retained; no live write is reachable through the 840 implementation.
async function run({cfg,job,map,keys,read=readPO}){
 if(cfg.mode==='live')return {status:'held_legacy_live_disabled',live:false};
 const first=await read(keys,job,map),orderKey=C.key(first.binding);
 return {status:'delivery_verified_review_only',orderKey,live:false,automaticDispatch:false};
}
module.exports={hash,mac,eq,config,jobFrom,receiver,parsePO,readPO,deliveryMAC,bridge,run};
