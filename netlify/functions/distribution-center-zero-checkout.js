'use strict';
// Public offer lookup; only read operations. No customer data or credentials leave the server.
const DB=require('./lib/distribution-center-db-config'),D=require('./lib/distribution-center-discovery'),Z=require('./lib/distribution-center-zero97'),A=require('./lib/distribution-center-auth'),F=require('./lib/distribution-center-zero-feed97'),X=require('./lib/distribution-center-zero99');
const Inventory107=require('./lib/distribution-center-inventory107');
const reply=(statusCode,data)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify({schema:'igdc.zero98/1',country:'KR',...data,...Z.flags})});
async function read(table,params){const {url,key}=DB.resolve();const r=await fetch(url+'/rest/v1/'+table+'?'+new URLSearchParams({...params,limit:'2'}),{headers:{apikey:key,Authorization:'Bearer '+key},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4000)});if(!r.ok)throw Error('db_read_failed');return D.boundedJson(r);}
function one(rows){if(!Array.isArray(rows)||rows.length!==1)throw Error('record_missing_or_duplicate');return rows[0];}
const eq=x=>'eq.'+x;
function makeHandler({db=read,env=process.env,owner=A.requireOwner,now=Date.now,throttle=D.throttle,readFeed=F.readOffer,ledgerReady=require('./distribution-center-zero-order').ready}={}){return async e=>{try{
 const admin=e.httpMethod==='POST';let id;
 if(admin){if(typeof e.body!=='string'||e.body.length>150)return reply(400,Z.held('invalid_request'));let b;try{b=JSON.parse(e.body);}catch{return reply(400,Z.held('invalid_request'));}if(!b||Object.keys(b).length!==1||!Z.uuid(b.product))return reply(400,Z.held('invalid_request'));const m=await owner(e);throttle(m.memberId,'site');id=b.product;}
 else{if(e.httpMethod!=='GET')return reply(405,Z.held('method_not_allowed'));const q=e.queryStringParameters||{};if(Object.keys(q).length!==2||q.country!=='KR'||!Z.uuid(q.product))return reply(400,Z.held('invalid_request'));id=q.product;}
 if(Inventory107.guard({id,country:'KR'},env))return reply(200,Z.held('cross_channel_inventory_unverified'));
 if(env.DCENTER_ZERO97_ENABLED!=='true')return reply(200,Z.held('disabled'));
 const fc=F.config(env);if(fc.status==='invalid_feed_configuration')return reply(200,Z.held(fc.status));
 const fe=fc.entries.find(x=>x.product===id);let offer,quoteSource='server_attestation';
 if(fe){const observed=await readFeed(fe,fc,{env,now:now()});if(observed.status!=='partner_quote_signature_valid'||!observed.offer)return reply(200,Z.held(observed.status||'partner_feed_unavailable'));offer=observed.offer;quoteSource='signed_partner_quote';}
 else{const cfg=Z.config(env);if(cfg.status!=='configured_attestation_only')return reply(200,Z.held(fc.status==='configured'&&!env.DCENTER_ZERO97_OFFERS?'partner_offer_not_configured':cfg.status));offer=cfg.entries.find(x=>x.product===id);if(!offer)return reply(200,Z.held('partner_offer_not_configured'));}
 const product=one(await db('dcenter_products',{id:eq(id),country:'eq.KR',select:'id,country,seller_id,section,brand,cost,shipping,stock,revision,details,base,tax,status,verification_status'}));
 if(product.seller_id!==offer.seller)return reply(200,Z.held('product_or_revision_changed'));
 const [grant,activation,policy]=await Promise.all([db('dcenter_grants',{member_id:eq(offer.seller),select:'member_id,country,additional_countries,active,hq_approved,role,scope_revision'}),db('igdc_center_activation_v1',{country:'eq.KR',select:'country,enabled,revision'}),db('igdc_dcenter_trade_policy_v84',{member_id:eq(offer.seller),country:'eq.KR',select:'member_id,country,active,valid_until,scopes,direct_enabled,no_advance_verified,payment_route_verified,refund_route_verified,grant_revision,activation_revision,config_revision,direct_ref'})]);
 const r=Z.assess({offer,product,grant:one(grant),activation:one(activation),policy:one(policy),now:now()});
 // Recheck every public request. The partner must enforce its own price, stock, cancellation and payment terms.
 let automatic=false,autoCode='automatic_partner_not_configured';
 if(r.external_checkout_available===true){
  const cfg=X.cfg(env);const account=cfg.partners.find(a=>a.products.some(q=>q.product===offer.product&&q.seller===offer.seller&&q.mode===offer.mode&&q.agreement_ref===offer.agreement_ref&&q.min_igdc<=offer.igdc&&Date.parse(q.expires_at)>=Date.parse(offer.contract_expires)&&Date.parse(q.expires_at)>now()));
  if(account){try{const rows=await db('igdc_zero100_order',{partner:eq(account.partner),select:'partner,order_ref'});automatic=Array.isArray(rows)&&await ledgerReady();autoCode=automatic?'automatic_partner_configured':'order_ledger_unavailable';}catch{autoCode='order_ledger_unavailable';}}
 }
 if(admin){const {checkout_url,...safe}=r;return reply(200,{...safe,external_checkout_available:false,configured_offer_review:r.external_checkout_available===true,quote_source:quoteSource,agreement_verified_by_api:false,partner_order_sync:false,automatic_flow_configured:automatic,automatic_flow_code:autoCode});}
 if(r.external_checkout_available===true&&!automatic)return reply(200,{...Z.held(autoCode),automatic_flow_configured:false});
 return reply(200,{...r,quote_source:quoteSource,automatic_flow_configured:automatic});
 }catch(err){return reply(err.statusCode||503,Z.held('authorization_or_data_unconfirmed'));}};}
exports.makeHandler=makeHandler;exports.handler=makeHandler();
