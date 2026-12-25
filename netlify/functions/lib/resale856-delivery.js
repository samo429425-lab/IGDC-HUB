'use strict';
// Listing binding and delivery-form preparation. Does not call any paid order API.
const crypto=require('node:crypto'),C=require('./resale833-core'),F=require('./resale840-fulfillment'),X=require('./resale846-channels'),M=require('./distribution-center-market-read'),W=require('./distribution-center-market108');
const fail=code=>{throw Error(code);};
const secret=x=>typeof x==='string'&&x.length>=32&&x.length<=512;
const id=C.id,sha=X.sha;
const exact=(o,fields)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>fields.includes(k));
const field=(x,max,optional=false)=>{if(optional&&x==null)return '';if(typeof x!=='string'||x.length>max||/[\x00-\x1f\x7f|]/.test(x)||!optional&&!x.trim())fail('field_invalid');return x.trim();};
const hash=x=>F.hash(x);
function url(x,path){let u;try{u=new URL(x);}catch{fail('adapter_url_invalid');}if(u.protocol!=='https:'||u.port||u.username||u.password||u.search||u.hash||u.pathname!==path||!u.hostname.includes('.')||/^[\d.]+$/.test(u.hostname)||/\.(local|internal|localhost)$/.test(u.hostname))fail('adapter_url_invalid');return u.href;}
function config(env=process.env){
 const mode=env.IGDC_RESALE856_MODE||'disabled';if(!['disabled','review','draft'].includes(mode))fail('mode_invalid');if(mode==='disabled')return {mode};
 if(!secret(env.IGDC_RESALE856_TRIGGER_SECRET)||!secret(env.IGDC_RESALE856_PII_KEY)||env.IGDC_RESALE856_TRIGGER_SECRET===env.IGDC_RESALE856_PII_KEY)fail('keys_unconfigured');
 function arr(k,max){let a;try{a=JSON.parse(env[k]||'[]');}catch{fail('configuration_invalid');}if(!Array.isArray(a)||a.length>max)fail('configuration_invalid');return a;}
 const channels=arr('IGDC_RESALE856_CHANNELS',50),sources=arr('IGDC_RESALE856_SOURCES',1000),partners=arr('IGDC_RESALE856_SUPPLIERS',100);
 const seen=new Set(),ss=new Set(),ps=new Set();
 for(const ch of channels){
  if(!ch||!X.CHANNELS.includes(ch.channel)||!id(ch.seller)||ch.approved!==true||!id(ch.permissionRef)||!['official_coupang','adapter'].includes(ch.type)||seen.has(JSON.stringify([ch.channel,ch.seller])))fail('seller_configuration_invalid');
  seen.add(JSON.stringify([ch.channel,ch.seller]));
  if(ch.type==='official_coupang'){if(ch.channel!=='COUPANG'||!id(ch.member)||!/^([A-Z][A-Z0-9]{5,19})$/.test(ch.vendor||''))fail('seller_configuration_invalid');}
  else {if(!secret(ch.secret))fail('seller_configuration_invalid');ch.url=url(ch.url,'/igdc/channel/v1');}
 }
 for(const p of partners){
  if(!p||!id(p.supplier)||ps.has(p.supplier)||!['DOME','SUPPLY','GENERIC'].includes(p.form)||p.approved!==true||!id(p.permissionRef)||!id(p.contractRef))fail('supplier_configuration_invalid');
  ps.add(p.supplier);
  if(p.form!=='GENERIC'){if(typeof p.receiptEmail!=='string'||p.receiptEmail.length>120||!/^[-+.\w]+@[-.\w]+\.[A-Za-z]{2,}$/.test(p.receiptEmail))fail('supplier_email_invalid');if(p.form==='DOME'&&p.allowUnpaidDraft===true||p.form==='SUPPLY'&&p.allowUnpaidDraft===true)fail('paid_order_api_not_a_draft');}
  if(p.allowUnpaidDraft===true){if(!secret(p.secret)||p.noChargeContract!==true||p.privacyApproved!==true)fail('draft_not_approved');p.url=url(p.url,'/igdc/supplier/draft/v1');}
 }
 for(const s of sources){
  if(!s||!id(s.sourceRef)||ss.has(s.sourceRef)||!['HQ','CENTER','AI'].includes(s.origin)||!['product','revision','supplier','supplierSku','supplierOption','externalSku'].every(k=>id(s[k]))||!X.CHANNELS.includes(s.channel)||!id(s.seller)||s.approved!==true||!seen.has(JSON.stringify([s.channel,s.seller]))||!ps.has(s.supplier)||!Number.isSafeInteger(s.validUntil))fail('source_configuration_invalid');
  ss.add(s.sourceRef);field(s.productName,400);field(s.optionName,400);if(s.channel==='COUPANG')field(s.vendorItemName,400);
 }
 if(mode==='draft'&&env.IGDC_RESALE856_DRAFT_APPROVED!=='true')fail('draft_approval_missing');
 return {mode,channels,sources,partners,trigger:env.IGDC_RESALE856_TRIGGER_SECRET,piiKey:env.IGDC_RESALE856_PII_KEY};
}
function parse(raw,sig,cfg,now){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>4096||!F.eq(sig,F.mac(cfg.trigger,'IGDC-RESALE856-TRIGGER-v1',raw)))fail('trigger_unverified');
 let j;try{j=JSON.parse(raw);}catch{fail('trigger_unverified');}
 const fields={register:['action','channel','seller','sourceRef','listing','option','issuedAt'],discover:['action','channel','seller','sourceRef','issuedAt'],scan:['action','channel','seller','from','to','cursor','issuedAt'],order:['action','channel','seller','listing','option','order','line','shipment','requestedMode','issuedAt']};
 if(!exact(j,fields[j?.action]||[])||!Object.hasOwn(fields,j.action)||!Number.isSafeInteger(j.issuedAt)||j.issuedAt>now||now-j.issuedAt>120000||!id(j.seller)||!X.CHANNELS.includes(j.channel))fail('trigger_unverified');
 const ch=cfg.channels.find(x=>x.channel===j.channel&&x.seller===j.seller);if(!ch)fail('seller_unverified');
 if(['register','discover'].includes(j.action)&&!id(j.sourceRef)||['register','order'].includes(j.action)&&(!id(j.listing)||!id(j.option))||j.action==='order'&&(!id(j.order)||!id(j.line)||j.shipment!==undefined&&!id(j.shipment)||j.requestedMode!==undefined&&!['review','draft'].includes(j.requestedMode)))fail('trigger_unverified');
 if(j.action==='scan'&&(typeof j.cursor!=='string'||j.cursor.length>500))fail('trigger_unverified');
 return {j,ch};
}
function source(cfg,sourceRef,ch,now){
 const s=cfg.sources.find(x=>x.sourceRef===sourceRef&&x.channel===ch.channel&&x.seller===ch.seller&&x.validUntil>now);
 if(!s)fail('source_revoked_or_missing');return s;
}
function sourceHash(s){return hash(['856',s.sourceRef,s.channel,s.seller,s.origin,s.product,s.revision,s.supplier,s.supplierSku,s.supplierOption,s.externalSku,s.productName,s.optionName,s.vendorItemName||null]);}
function binding(s,listing,option){return {channel:s.channel,seller:s.seller,listing,option,sourceRef:s.sourceRef,sourceHash:sourceHash(s)};}
function verifyListing(s,j,d,now){
 if(!d||d.channel!==s.channel||d.seller!==s.seller||d.listing!==j.listing||d.option!==j.option||d.externalSku!==s.externalSku||d.productName!==s.productName||d.optionName!==s.optionName||d.status!=='ACTIVE'||!id(d.receipt)||!Number.isSafeInteger(d.checkedAt)||d.checkedAt>now||now-d.checkedAt>30000)fail('registration_unverified');
 return binding(s,j.listing,j.option);
}
function keysFor(ch,env){const k=M.account(ch.member,env.DCENTER_COUPANG_ACCOUNTS);if(!k||k.vendor!==ch.vendor)fail('seller_unverified');return k;}
async function officialListing(ch,j,s,env,now=Date.now){
 const k=keysFor(ch,env),p=await M.getProduct(k,M.id(j.listing)),i=p.items.filter(x=>x.vendor_item_id===M.id(j.option)&&x.sku===s.externalSku&&x.name===s.optionName);
 // Approval status must be explicit, not a merely saved draft.
 if(!['APPROVED','승인완료'].includes(p.status)||i.length!==1||p.title!==s.productName)fail('registration_unverified');
 return {channel:ch.channel,seller:ch.seller,listing:j.listing,option:j.option,externalSku:i[0].sku,productName:p.title,optionName:i[0].name,status:'ACTIVE',receipt:'coupang_'+j.listing+'_'+j.option,checkedAt:now()};
}
async function registered({cfg,ch,j,ledger,lookup=officialListing,exchange=X.signedRead,env=process.env,now=Date.now}){
 const s=source(cfg,j.sourceRef,ch,now());let d;
 if(ch.type==='official_coupang')d=await lookup(ch,j,s,env,now);
 else d=(await exchange(ch,{action:'read_listing',listing:j.listing,option:j.option})).listing;
 const b=verifyListing(s,j,d,now());
 return ledger('bind',b);
}
async function discover({cfg,ch,j,ledger,env=process.env,now=Date.now,find=W.lookupSku,get=M.getProduct,account=keysFor}){
 if(ch.type!=='official_coupang')fail('discovery_adapter_required');
 const s=source(cfg,j.sourceRef,ch,now()),keys=account(ch,env),ids=await find(keys,s.externalSku);
 if(!Array.isArray(ids)||ids.length!==1)return {status:'held_listing_not_unique'};
 const p=await get(keys,ids[0]);const items=p.items.filter(x=>x.sku===s.externalSku&&x.name===s.optionName&&x.vendor_item_id);
 if(p.title!==s.productName||!['APPROVED','승인완료'].includes(p.status)||items.length!==1)return {status:'held_listing_not_approved'};
 const req={...j,listing:M.id(ids[0]),option:M.id(items[0].vendor_item_id)};
 const b=verifyListing(s,req,{channel:ch.channel,seller:ch.seller,listing:req.listing,option:req.option,externalSku:s.externalSku,productName:p.title,optionName:items[0].name,status:'ACTIVE',receipt:'coupang_'+req.listing+'_'+req.option,checkedAt:now()},now());
 return ledger('bind',b);
}
// Never let the marketplace or donor of the trigger decide which original supplier receives PII.
async function resolve(cfg,ch,j,ledger,now){
 const row=await ledger('lookup',{channel:j.channel,seller:j.seller,listing:j.listing,option:j.option});
 if(!row?.sourceRef)fail('listing_not_bound');const s=source(cfg,row.sourceRef,ch,now);
 if(JSON.stringify(binding(s,j.listing,j.option))!==JSON.stringify({channel:row.channel,seller:row.seller,listing:row.listing,option:row.option,sourceRef:row.sourceRef,sourceHash:row.sourceHash}))fail('binding_changed');
 return s;
}
async function officialOrder(ch,j,s,env,now=Date.now,request=M.request,account=keysFor){
 if(!j.shipment)fail('shipment_missing');
 const keys=account(ch,env),d=await request(keys,'/v2/providers/openapi/apis/api/v5/vendors/'+keys.vendor+'/ordersheets/'+M.id(j.shipment),'');
 // Reuse 840 single-shipment checks. 856 uses original line identity, not option as line.
 const parsed=F.parsePO(d,j,{...s,listing:j.listing,option:j.option,vendor:keys.vendor,seller:ch.seller,member:ch.member});
 if(d.data.orderItems[0].externalVendorSkuCode!==s.externalSku)fail('order_sku_changed');
 return {...parsed,deliveryNote:field(d.data.parcelPrintMessage,250,true)};
}
async function orderRead(ch,j,s,env,now,remote=X.read,official=officialOrder){
 if(ch.type==='official_coupang')return official(ch,j,s,env,now);
 const d=await remote(ch,j),parsed=X.normalize(d,j,s,now());
 if(d.externalSku!==s.externalSku)fail('order_sku_changed');
 return {...parsed,deliveryNote:field(d.deliveryNote,250,true)};
}
// Documented setOrder recipient field only; setOrder itself is a prepaid PURCHASE and is never posted.
function makeSupplierForm(p,s,order){
 const d=order.destination,recipient={name:field(d.name,100),phone:field(d.phone,30),postalCode:field(d.postalCode,5),address1:field(d.address1,250),address2:field(d.address2,250,true),deliveryNote:field(order.deliveryNote,250,true)};
 if(!/^\d{5}$/.test(recipient.postalCode)||!/^\+?\d{9,15}$/.test(recipient.phone)||!C.qty(order.binding.quantity))fail('recipient_invalid');
 const base={supplier:s.supplier,supplierSku:s.supplierSku,supplierOption:s.supplierOption,quantity:order.binding.quantity,recipient};
 if(p.form==='GENERIC')return {format:'igdc.supplier.destination/1',...base,paidOrder:false};
 const deliinfo=[recipient.name,p.receiptEmail,recipient.postalCode,recipient.address1,recipient.address2,recipient.phone,'',''].join('|');
 return {format:'domeggook.setOrder.v4.3.recipient',...base,deliinfo,paidOrder:false,submissionProhibited:true};
}
function destinationHash(cfg,form){return F.mac(cfg.piiKey,'IGDC-RESALE856-FORM-v1',JSON.stringify(form));}
// A separately approved partner may create ONLY a non-chargeable address draft. It must not submit any order.
async function supplierExchange(p,action,body,fetcher=fetch){
 if(!['stage_draft','stock_status'].includes(action))fail('action_invalid');
 const raw=JSON.stringify({schema:'igdc.supplier.draft/1',requestId:crypto.randomUUID(),action,body});
 const req=JSON.parse(raw),r=await fetcher(p.url,{method:'POST',headers:{'Content-Type':'application/json','X-IGDC-Signature':F.mac(p.secret,'IGDC-SUPPLIER-DRAFT-REQUEST-v1',raw)},body:raw,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6500)});
 if(!r.ok||!r.body)fail('draft_response_unverified');
 let size=0;const chunks=[],reader=r.body.getReader();try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>16384)fail('draft_response_unverified');chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}
 const result=Buffer.concat(chunks).toString('utf8');if(!F.eq(r.headers.get('x-igdc-signature'),F.mac(p.secret,'IGDC-SUPPLIER-DRAFT-RESPONSE-v1',result)))fail('draft_response_unverified');
 const d=JSON.parse(result);if(d.schema!==req.schema||d.requestId!==req.requestId||d.action!==req.action)fail('draft_response_unverified');return d.body;
}
async function stageDraft(p,body,fetcher=fetch){return supplierExchange(p,'stage_draft',body,fetcher);}
async function stockStatus(p,s,quantity,fetcher=fetch){return supplierExchange(p,'stock_status',{supplier:s.supplier,supplierSku:s.supplierSku,supplierOption:s.supplierOption,quantity},fetcher);}
function stockValid(x,s,quantity,now){return !!x&&x.supplier===s.supplier&&x.supplierSku===s.supplierSku&&x.supplierOption===s.supplierOption&&Number.isSafeInteger(x.available)&&x.available>=quantity&&x.available<=100000000&&Number.isSafeInteger(x.checkedAt)&&x.checkedAt<=now&&now-x.checkedAt<=30000&&id(x.receipt);}
async function run({cfg,ch,j,ledger,env=process.env,now=Date.now,read=orderRead,stage=stageDraft,stock=stockStatus}){
 const s=await resolve(cfg,ch,j,ledger,now()),p=cfg.partners.find(x=>x.supplier===s.supplier);if(!p)fail('supplier_unverified');
 const a=await read(ch,j,s,env,now),f=makeSupplierForm(p,s,a),orderKey=C.key(a.binding),formHash=destinationHash(cfg,f);
 const b=await read(ch,j,s,env,now);
 if(JSON.stringify(a.binding)!==JSON.stringify(b.binding)||destinationHash(cfg,makeSupplierForm(p,s,b))!==formHash)return {status:'held_changed_destination',orderKey};
 if(cfg.mode!=='draft'||j.requestedMode!=='draft')return {status:'form_prepared_review_only',orderKey,format:f.format,fieldsVerified:true,externalWrite:false,payment:false};
 // Current legacy 840 workers remain independent; 856 never commits/charges. The approved draft must never commit.
 if(ch.type==='official_coupang')return {status:'held_use_unified_transaction',orderKey,externalWrite:false,payment:false};
 if(p.allowUnpaidDraft!==true||p.form!=='GENERIC')return {status:'held_no_unpaid_draft_api',orderKey,externalWrite:false,payment:false};
 const observed=await stock(p,s,a.binding.quantity);if(!stockValid(observed,s,a.binding.quantity,now()))return {status:'held_stock_unverified',orderKey,externalWrite:false,payment:false};
 const claim=await ledger('claim',{orderKey,sourceHash:sourceHash(s),formHash});
 if(claim?.status!=='claimed')return {status:claim?.status||'held_claim',orderKey,externalWrite:false,payment:false};
 try{
  const latest=await read(ch,j,s,env,now);
  if(JSON.stringify(a.binding)!==JSON.stringify(latest.binding)||destinationHash(cfg,makeSupplierForm(p,s,latest))!==formHash){await ledger('mark',{orderKey,state:'held_changed_after_claim'});return {status:'held_changed_after_claim',orderKey,externalWrite:false,payment:false};}
  if(!stockValid(observed,s,a.binding.quantity,now())){await ledger('mark',{orderKey,state:'held_changed_after_claim'});return {status:'held_stock_stale',orderKey,externalWrite:false,payment:false};}
  const out=await stage(p,{orderKey,sourceHash:sourceHash(s),formHash,form:makeSupplierForm(p,s,latest),noPayment:true,noOrderSubmission:true});
  if(out?.orderKey!==orderKey||out.formHash!==formHash||out.status!=='draft_saved'||out.charged!==false||out.orderSubmitted!==false||!id(out.draftRef))fail('draft_receipt_unverified');
  const mark=await ledger('mark',{orderKey,state:'draft_saved_review',draftRef:out.draftRef});if(mark?.status!=='marked')fail('draft_receipt_unverified');
  return {status:'draft_saved_review',orderKey,externalWrite:true,payment:false};
 }catch{try{await ledger('mark',{orderKey,state:'uncertain_no_retry'});}catch{}return {status:'uncertain_no_retry',orderKey,externalWrite:null,payment:false};}
}
async function scan({cfg,ch,j,ledger,env=process.env,exchange=X.signedRead,list=M.getOrders,now=Date.now}){
 let rows,next,complete;
 if(ch.type==='official_coupang'){
  const d=await list(keysFor(ch,env),{status:'INSTRUCT',from:j.from,to:j.to,next:j.cursor});
  rows=d.rows.filter(x=>x.status==='INSTRUCT'&&x.cancelled===0&&x.hold===0&&C.qty(x.quantity)).map(x=>({channel:ch.channel,seller:ch.seller,listing:x.seller_product_id,option:x.vendor_item_id,order:x.order_id,line:x.sequence,shipment:x.shipment_id}));next=d.next;complete=d.complete;
 }else{const d=await exchange(ch,{action:'list_ready_orders',cursor:j.cursor});rows=d.orders;next=d.next;complete=d.complete;}
 if(!Array.isArray(rows)||rows.length>1000||typeof next!=='string'||next.length>500||next&&next===j.cursor||typeof complete!=='boolean'||complete!==(next===''))fail('scan_unverified');
 const jobs=[],seen=new Set();
 for(const r of rows){
  if(!r||r.channel!==ch.channel||r.seller!==ch.seller||!['listing','option','order','line'].every(k=>id(r[k])))continue;
  const k=JSON.stringify([r.order,r.line]);if(seen.has(k))continue;seen.add(k);
  // Only known, currently authorized mappings enter dispatch queue; never returns any contact data.
  const q={channel:ch.channel,seller:ch.seller,listing:r.listing,option:r.option,order:r.order,line:r.line,...(ch.type==='official_coupang'?{shipment:M.id(r.shipment)}:{})};
  // Lookup bounded batches, not hundreds of serial DB reads. Actual worker checks authoritative binding.
  if(jobs.length>=100)fail('scan_page_too_large');
  jobs.push(q);
 }
 return {status:'scan_review',jobs,next,complete,addressesReturned:false};
}
module.exports={config,parse,source,sourceHash,binding,verifyListing,registered,discover,resolve,orderRead,makeSupplierForm,destinationHash,stageDraft,run,scan,officialListing,officialOrder,stockValid,stockStatus};
