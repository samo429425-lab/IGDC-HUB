'use strict';
// Normalized contract for approved external seller integrations. No scraping or invented marketplace endpoints.
const F=require('./resale840-fulfillment'),C=require('./resale833-core'),crypto=require('node:crypto');
const fail=()=>{throw Error('external_channel_unverified');};
const CHANNELS=['DAANGN','COUPANG','GMARKET','AUCTION','ELEVENST','IGDC'];
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const secret=x=>typeof x==='string'&&x.length>=32&&x.length<=512;
function config(env=process.env){
 const mode=env.IGDC_RESALE846_MODE||'disabled';
 if(!['disabled','review'].includes(mode))fail(); // 846 external integration is intentionally review-only
 if(mode==='disabled')return {mode};
 if(!secret(env.IGDC_RESALE846_TRIGGER_SECRET))fail();
 let entries;try{entries=JSON.parse(env.IGDC_RESALE846_CHANNELS||'[]');}catch{fail();}
 if(!Array.isArray(entries)||entries.length>50)fail();
 const seen=new Set();
 const channels=entries.map(x=>{
  if(!x||!CHANNELS.includes(x.channel)||!C.id(x.seller)||!secret(x.secret)||x.approved!==true||!C.id(x.permissionRef)||!Array.isArray(x.listings)||x.listings.length>500)fail();
  const key=x.channel+':'+x.seller;if(seen.has(key))fail();seen.add(key);
  let u;try{u=new URL(x.url);}catch{fail();}
  if(u.protocol!=='https:'||u.port||u.username||u.password||u.search||u.hash||u.pathname!=='/igdc/channel/v1'||!u.hostname.includes('.')||/^[\d.]+$/.test(u.hostname)||/\.(local|internal|localhost)$/.test(u.hostname))fail();
  const listings=new Set();
  for(const m of x.listings){
   if(!m||!['HQ','CENTER','AI'].includes(m.origin)||!['listing','option','product','supplier','supplierSku','revision'].every(k=>C.id(m[k]))||typeof m.productName!=='string'||!m.productName.trim()||m.productName.length>400||typeof m.optionName!=='string'||m.optionName.length>400)fail();
   const k=m.listing+':'+m.option;if(listings.has(k))fail();listings.add(k);
  }
  return {...x,url:u.href};
 });
 return {mode,channels,triggerSecret:env.IGDC_RESALE846_TRIGGER_SECRET};
}
function job(raw,sig,cfg,now){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>2048||!F.eq(sig,F.mac(cfg.triggerSecret,'IGDC-RESALE846-TRIGGER-v1',raw)))fail();
 let j;try{j=JSON.parse(raw);}catch{fail();}
 if(!j||Object.keys(j).some(k=>!['channel','seller','listing','option','order','line','issuedAt'].includes(k))||!['seller','listing','option','order','line'].every(k=>C.id(j[k]))||!Number.isSafeInteger(j.issuedAt)||j.issuedAt>now||now-j.issuedAt>120000)fail();
 const channel=cfg.channels.find(x=>x.channel===j.channel&&x.seller===j.seller),map=channel?.listings.find(x=>x.listing===j.listing&&x.option===j.option);
 if(!map)fail();return {j,channel,map};
}
async function signedRead(channel,payload,fetcher=fetch){
 const requestId=crypto.randomUUID(),raw=JSON.stringify({schema:'igdc.channel.order/1',requestId,channel:channel.channel,seller:channel.seller,...payload});
 const r=await fetcher(channel.url,{method:'POST',headers:{'Content-Type':'application/json','X-IGDC-Signature':F.mac(channel.secret,'IGDC-CHANNEL-REQUEST-v1',raw)},body:raw,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6000)});
 if(!r.ok||!r.body)fail();
 const reader=r.body.getReader(),chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>32768)fail();chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}
 const body=Buffer.concat(chunks).toString('utf8');
 if(!F.eq(r.headers.get('x-igdc-signature'),F.mac(channel.secret,'IGDC-CHANNEL-RESPONSE-v1',body)))fail();
 let d;try{d=JSON.parse(body);}catch{fail();}
 if(d?.schema!=='igdc.channel.order/1'||d.requestId!==requestId)fail();return d;
}
async function read(channel,j,fetcher=fetch){const d=await signedRead(channel,{action:'read_order',order:j.order,line:j.line},fetcher);if(!d.order)fail();return d.order;}
async function scan(channel,query,fetcher=fetch){
 const d=await signedRead(channel,{action:'list_ready_orders',cursor:query.cursor||''},fetcher);
 return validateScan(channel,d,query.cursor||'');
}
function validateScan(channel,d,prior=''){
 if(!Array.isArray(d?.orders)||d.orders.length>100||typeof d.next!=='string'||d.next.length>500||d.next&&d.next===prior||typeof d.complete!=='boolean'||d.complete!==(d.next===''))fail();
 const jobs=[],seen=new Set();
 for(const x of d.orders){if(!x||x.channel!==channel.channel||x.seller!==channel.seller||!['listing','option','order','line'].every(k=>C.id(x[k])))fail();
 if(!channel.listings.some(m=>m.listing===x.listing&&m.option===x.option))continue;
 const k=JSON.stringify([x.order,x.line]);if(seen.has(k))continue;seen.add(k);
 jobs.push({channel:x.channel,seller:x.seller,listing:x.listing,option:x.option,order:x.order,line:x.line});}
 return {status:'scan_review',jobs,next:d.next,complete:d.complete,addressesReturned:false};
}
function scanJob(raw,sig,cfg,now){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>2048||!F.eq(sig,F.mac(cfg.triggerSecret,'IGDC-RESALE846-TRIGGER-v1',raw)))fail();
 let j;try{j=JSON.parse(raw);}catch{fail();}
 if(j?.action!=='scan'||Object.keys(j).some(k=>!['action','channel','seller','cursor','issuedAt'].includes(k))||!C.id(j.seller)||typeof j.cursor!=='string'||j.cursor.length>500||!Number.isSafeInteger(j.issuedAt)||j.issuedAt>now||now-j.issuedAt>120000)fail();
 const channel=cfg.channels.find(x=>x.channel===j.channel&&x.seller===j.seller);if(!channel)fail();return {channel,j};
}
function normalize(d,j,map,now){
 if(!d||d.country!=='KR'||d.currency!=='KRW'||d.channel!==j.channel||d.seller!==j.seller||d.order!==j.order||d.line!==j.line||d.listing!==j.listing||d.option!==j.option||d.productName!==map.productName||d.optionName!==map.optionName||d.status!=='READY_TO_SHIP'||d.cancelled!==false||d.addressFinal!==true||d.deliveryPermitted!==true||d.deliveryMethod!=='SHIP'||!C.qty(d.quantity)||!Number.isSafeInteger(d.checkedAt)||d.checkedAt>now||now-d.checkedAt>30000||!C.id(d.sourceReceipt))fail();
 const destination=F.receiver(d.receiver);
 const binding=C.binding({channel:j.channel,country:'KR',origin:map.origin,seller:j.seller,listing:j.listing,option:j.option,product:map.product,supplier:map.supplier,supplierSku:map.supplierSku,order:j.order,line:j.line,revision:map.revision,quantity:d.quantity,...(map.supplierOption?{supplierOption:map.supplierOption}:{})});
 return {binding,destination};
}
// Two fresh reads; no destination returned to browser or stored; no provider writes.
async function review({channel,j,map,now=Date.now,readOrder=read}){
 const a=normalize(await readOrder(channel,j),j,map,now()),b=normalize(await readOrder(channel,j),j,map,now());
 if(JSON.stringify(a)!==JSON.stringify(b))return {status:'held_changed_order',live:false};
 return {status:'delivery_verified_review_only',orderKey:C.key(b.binding),stockKey:C.reservationKey(b.binding),channel:j.channel,live:false,automaticDispatch:false};
}
module.exports={CHANNELS,config,job,read,normalize,review,sha,scan,scanJob,validateScan,signedRead};
