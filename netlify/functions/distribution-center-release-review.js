'use strict';
// Owner-only, read-only deployment diagnostic. No customer/supplier identities or keys returned.
const A=require('./lib/distribution-center-auth'),DB=require('./lib/distribution-center-db-config'),D=require('./lib/distribution-center-discovery'),Act=require('./lib/igdc-center-activation.v1'),R=require('./lib/distribution-center-release95');
const schemas=Object.freeze([
 ['product_schema','dcenter_products','id,country,seller_id,section,brand,cost,shipping,stock,revision,details,base,tax,status,verification_status'],
 ['grant_schema','dcenter_grants','member_id,country,additional_countries,active,hq_approved,role,scope_revision'],
 ['order_schema','dcenter_orders','id,product_id,seller_id,buyer_id,country,quantity,total,created_at'],
 ['checkout_draft_schema','dcenter_checkout_drafts_v226','id,buyer_id,country,quote,delivery,remember_delivery,request_hash,created_at,expires_at'],
 ['finance_schema','dcenter_finance_events','country,seller_id,event_id,sale_event_id,date,channel,type,currency,evidence,net_sales,tax,cogs,fee,shipping_cost,other_cost,settlement'],
 ['question_schema','dcenter_questions','id,buyer_id,seller_id,country,product_id,question,answer'],
 ['policy_schema','igdc_dcenter_trade_policy_v84','member_id,country,config_revision,grant_revision,activation_revision,active,scopes,valid_until,direct_ref,funding_ref'],
 ['attempt_schema','igdc_dcenter_execution93_attempt','order_id,pg_order_id,mid,fingerprint,gross,key_hash,state'],
 ['supplier_binding_schema','igdc_dcenter_execution94_supplier','order_id,fingerprint,seller_id,payout_id,reference,amount,mid,valid_until,active']
]);
const reply=(statusCode,data)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify({schema:'igdc.release95/1',country:'KR',...data,...R.flags})});
async function read(table,params){const {url,key}=DB.resolve();const r=await fetch(url+'/rest/v1/'+table+'?'+new URLSearchParams(params),{method:'GET',headers:{apikey:key,Authorization:'Bearer '+key,Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4000)});if(!r.ok)throw Error('schema_or_read_permission_unconfirmed');return D.boundedJson(r);}
async function probe({readDb=read}={}){
 const rows=await Promise.all(schemas.map(async([id,table,select])=>{try{const r=await readDb(table,{select,limit:'0'});return {id,status:Array.isArray(r)&&r.length===0?'columns_readable':'unexpected_db_response'};}catch{return {id,status:'schema_or_read_permission_unconfirmed'};}}));
 try{const a=await readDb(Act.TABLE,{country:'eq.KR',select:'country,enabled,revision',limit:'2'});rows.push({id:'kr_activation',status:!Array.isArray(a)||a.length>1?'invalid_activation_response':a.length===0?'explicit_kr_activation_required':!Act.rowValid(a[0])||a[0].country!=='KR'?'invalid_activation_response':a[0].enabled?'active_observed':'disabled_observed'});}catch{rows.push({id:'kr_activation',status:'activation_read_failed'});}
 // Budget ledger intentionally denies direct service-role reads; inspect its catalog using separate SQL.
 rows.push({id:'budget_schema',status:'protected_rpc_requires_sql_check'},{id:'order_transaction_and_stock_guard',status:'protected_rpc_requires_sql_check'},{id:'shipping_and_refund_order_binding',status:'not_verified'},{id:'finance_auto_posting',status:'not_verified'});
 return rows;
}
function makeHandler({owner=A.requireOwner,throttle=D.throttle,readDb=read,env=process.env,managementOnly=false}={}){return async e=>{try{if(e.httpMethod!=='POST')return reply(405,{status:'method_not_allowed'});if(typeof e.body!=='string'||e.body.length>150)return reply(400,{status:'invalid_request'});let b;try{b=JSON.parse(e.body);}catch{return reply(400,{status:'invalid_request'});}if(!b||Object.keys(b).length!==2||b.country!=='KR'||!['config','check'].includes(b.action))return reply(400,{status:'invalid_request'});const m=await owner(e);throttle(m.memberId,'site');const config=R.readiness(env);if(managementOnly){config.rows=config.rows.map(r=>['test_confirmation','test_widget'].includes(r.id)?{...r,status:'management_release_locked'}:r);config.context='management-release';}const dbRows=b.action==='check'?await probe({readDb}):[];return reply(200,{...config,status:'review_only',rows:[...config.rows,...dbRows],database_constraints_verified:false,live_provider_verified:false,production_ready:false});}catch(err){return reply(err.statusCode||503,{status:'owner_or_review_unavailable'});}};}
exports.schemas=schemas;exports.probe=probe;exports.makeHandler=makeHandler;exports.handler=makeHandler({managementOnly:true});
