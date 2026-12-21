'use strict';
// Market research only. An atomic database claim is required before every paid call.
// Never fall back to an independent counter or an in-memory quota.
const crypto=require('node:crypto'), db=require('./distribution-center-db-config');
const table='igdc_market_web_budget657';
function failure(code){return Object.assign(Error(code),{code});}
function reason(e){return ['dcenter_partial_config','dcenter_missing_config','dcenter_invalid_url','budget_schema_missing','budget_db_denied','budget_db_unreachable','budget_db_response_invalid','budget_db_error','budget_unconditional_write'].includes(e?.code)?e.code:'budget_db_error';}
function storeFor(env=process.env,fetcher=fetch){
 const {url,key}=db.resolve(env);
 async function request(method,params,body,prefer){
  let res;try{res=await fetcher(url+'/rest/v1/'+table+'?'+new URLSearchParams(params),{method,redirect:'error',signal:AbortSignal.timeout(5000),headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',...(prefer?{Prefer:prefer}:{})},...(body?{body:JSON.stringify(body)}:{})});}catch{throw failure('budget_db_unreachable');}
  if(!res.ok){if(res.status===404)throw failure('budget_schema_missing');if([401,403].includes(res.status))throw failure('budget_db_denied');throw failure('budget_db_error');}
  let rows;try{rows=await res.json();}catch{throw failure('budget_db_response_invalid');}if(!Array.isArray(rows)||rows.length>1)throw failure('budget_db_response_invalid');return rows;
 }
 return {
  async getWithMetadata(k){const [r]=await request('GET',{key:'eq.'+k,select:'payload,etag'});if(!r)return null;if(typeof r.etag!=='string'||!r.payload||typeof r.payload!=='object')throw failure('budget_db_response_invalid');return {data:r.payload,etag:r.etag};},
  async setJSON(k,payload,opts={}){
   const etag=crypto.randomUUID(),body={key:k,payload,etag,updated_at:new Date().toISOString()};let rows;
   if(opts.onlyIfNew===true&&!opts.onlyIfMatch)rows=await request('POST',{on_conflict:'key',select:'etag'},body,'resolution=ignore-duplicates,return=representation');
   else if(typeof opts.onlyIfMatch==='string'&&!opts.onlyIfNew)rows=await request('PATCH',{key:'eq.'+k,etag:'eq.'+opts.onlyIfMatch,select:'etag'},{payload,etag,updated_at:body.updated_at},'return=representation');
   else throw failure('budget_unconditional_write');
   if(rows.length&&rows[0].etag!==etag)throw failure('budget_db_response_invalid');return rows.length?{modified:true,etag}:{modified:false};
  }
 };
}
async function health(store){try{await store.getWithMetadata('__health__');return {state:'ready',budget_backend:'supabase',storage_reason:null};}catch(e){return {state:'budget_store_unavailable',budget_backend:'supabase',storage_reason:reason(e)};}}
module.exports={storeFor,health,reason};
