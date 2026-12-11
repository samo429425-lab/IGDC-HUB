'use strict';
const registry=require('./lib/search-exposure/registry');
const core=require('./lib/igdc-product-page-core.v1');
const {db}=require('./lib/igdc-product-page-db.v1');
const auth=require('./lib/distribution-center-auth');
const reviewStore=require('./lib/igdc-product-review-store.v1');
const Purchase226=require('./lib/igdc-hq-purchase226');
const Public=require('./lib/igdc-center-public-access.v1');
const response=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
const eq=v=>'eq.'+v;
function resolve(id,market){if(!core.idValid(id)||!core.countryValid(market))throw core.error(400,'Product and market required.');const matches=registry.commerceDetailRegistry().targets.filter(x=>x.kind==='commerce'&&x.id===id);const r=matches.length===1?matches[0]:null;const identity=core.identity(r,market);return {r,identity};}
function makeHandler(deps={}){const store=deps.db||db,lookup=deps.resolve||resolve,member=deps.authenticateMember||auth.authenticateMember,owner=deps.requireOwner||auth.requireOwner,publicRead=deps.readPublicProduct||(id=>Public.readProduct(store,id,'KR'));return async e=>{try{
 const q=e.queryStringParameters||{},method=e.httpMethod;
 if(method==='GET'){
  const {r,identity}=lookup(q.id,q.market);const filters={product_id:eq(r.id),market:eq(q.market),identity:eq(identity)};
  const ctx={id:r.id,market:q.market,identity};
  if(q.manage==='1'){await owner(e);const [plan,reviewData]=await Promise.all([store('igdc_product_page_plans_v1',{...filters,limit:'1'}),reviewStore.list(store,ctx,0,true)]);return response(200,{plan:plan[0]||null,...reviewData});}
  const offset=q.offset===undefined?0:Number(q.offset);
  const [plans,reviewData]=await Promise.all([store('igdc_product_page_plans_v1',{...filters,select:'product_id,market,identity,status,valid_until,public_quote',limit:'1'}),reviewStore.list(store,ctx,offset)]);
  return response(200,{plan:core.publicPlan(r,q.market,plans[0]),purchase:await Purchase226.read(r,q.market,plans[0],store,publicRead),...reviewData});
 }
 if(method!=='POST')return response(405,{error:'Method not allowed.'});
 if(typeof e.body!=='string'||e.body.length>50000)throw core.error(400,'Invalid request.');let b;try{b=JSON.parse(e.body);}catch{throw core.error(400,'Invalid JSON.');}
 if(!b||typeof b!=='object')throw core.error(400,'Invalid request.');
 const {r,identity}=lookup(b.id,b.market),filters={product_id:eq(r.id),market:eq(b.market),identity:eq(identity)};
 if(b.action==='review')return response(200,await reviewStore.write(store,{id:r.id,market:b.market,identity},await member(e),b));
 if(b.action==='import_hq_review'){
  await owner(e);const review=await require('./lib/commerce-hq-price-review236').readForRegistry(store,require('./lib/global-slot-console-supabase'),r,b.market);
  return response(200,{review,mode:'private_review_only',payment_allowed:false});
 }
 if(b.action==='save_plan'){
  const m=await owner(e),price=core.quote(b.quote,b.market),comparison=core.benchmark(b.benchmark,price),options=core.optionQuotes(b.options,b.quote,b.market),expiry=Date.parse(b.valid_until),now=Date.now();if(!Number.isFinite(expiry)||expiry<=now||expiry>now+7*86400000)throw core.error(400,'Quote validity must be within seven days.');if(comparison&&expiry>Date.parse(comparison.date)+8*86400000-9*3600000)throw core.error(400,'Quote expiry exceeds market evidence validity.');
  let purchase226=null;if(b.sale_product_id){if(b.sale_rights_confirmed!==true)throw core.error(400,'동일 상품·판매 및 배송 책임 확인 필요');purchase226=(await Purchase226.resolve(r,b.market,b.sale_product_id,store,publicRead)).binding;}
  await store('igdc_product_page_plans_v1',{on_conflict:'product_id,market'},'POST',{product_id:r.id,market:b.market,identity,status:'preview',valid_until:new Date(expiry).toISOString(),public_quote:{price:price.price,shipping:price.shipping,currency:price.currency,binding:core.offerBinding(r,b.market),options:options.public,...(purchase226?{purchase226}:{})},private_quote:{...price,benchmark:comparison,options:options.private,input:Object.fromEntries(['cost','fulfillment','other','shipping','fee','margin','tax','evidence','taxEvidence'].filter(k=>Object.hasOwn(b.quote,k)).map(k=>[k,typeof b.quote[k]==='string'?b.quote[k].slice(0,500):b.quote[k]]))},updated_by:m.memberId,updated_at:new Date().toISOString()},'resolution=merge-duplicates,return=minimal');return response(200,{ok:true,quote:price,mode:'planned_not_for_sale'});
 }
 if(b.action==='withdraw_plan'){await owner(e);const rows=await store('igdc_product_page_plans_v1',filters,'PATCH',{status:'withdrawn',updated_at:new Date().toISOString()});return response(200,{ok:true,changed:rows.length===1});}
 if(b.action==='moderate_review'){await owner(e);return response(200,await reviewStore.moderate(store,{id:r.id,market:b.market,identity},b));}
 return response(400,{error:'Unknown action.'});
 }catch(err){return response(err.statusCode||503,{error:err.statusCode?err.message:'Product page service unavailable.'});}};}
exports.handler=makeHandler();exports.makeHandler=makeHandler;
