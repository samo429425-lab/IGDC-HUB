'use strict';
// Budget ledger read: no balance movement, no reservation call from web routes.
const DB=require('./distribution-center-db-config'), D=require('./distribution-center-discovery');
const money=x=>Number.isSafeInteger(x)&&x>=0&&x<=1000000000;
function evaluate(snapshot,estimate){
 const blank={status:'budget_ledger_unconfirmed',remaining_budget_verified:false,estimate_only:true,reservation_allowed:false,payment_allowed:false};
 if(!snapshot||snapshot.status!=='observed'||!money(snapshot.available)||!money(snapshot.daily_remaining)||!money(snapshot.order_limit)||!money(estimate)||estimate===0)return blank;
 const usable=Math.min(snapshot.available,snapshot.daily_remaining,snapshot.order_limit);
 return {...blank,status:estimate<=usable?'budget_observed_estimate_within_limit':'budget_observed_estimate_exceeds_limit',remaining_budget_verified:true,available:snapshot.available,daily_remaining:snapshot.daily_remaining,order_limit:snapshot.order_limit,usable,estimate,estimate_within_limit:estimate<=usable,actual_funds_verified:false};
}
async function read({member,country,grantRevision,activationRevision},{fetcher=fetch,resolve=DB.resolve}={}){
 if(typeof member!=='string'||!member||member.length>200||country!=='KR'||!Number.isSafeInteger(grantRevision)||!Number.isSafeInteger(activationRevision))throw Error('budget_scope_invalid');
 const {url,key}=resolve();const r=await fetcher(url+'/rest/v1/rpc/igdc_budget88_snapshot',{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({p_member:member,p_country:country,p_grant_revision:grantRevision,p_activation_revision:activationRevision}),redirect:'error',signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error('budget_db_unavailable');return D.boundedJson(r);
}
module.exports={evaluate,read};
