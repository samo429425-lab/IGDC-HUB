'use strict';
const A=require('./lib/distribution-center-auth'),DB=require('./lib/distribution-center-db-config');
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
async function rpc(){const {url,key}=DB.resolve();const r=await fetch(url+'/rest/v1/rpc/igdc_resale864_summary',{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:'{"p":{}}',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4500)});if(!r.ok)throw Error('unavailable');return r.json();}
function makeHandler({auth=A.authenticateMember,hq=A.requireHeadquarters,summary=rpc}={}){return async e=>{
 if(e.httpMethod!=='GET')return reply(405,{status:'method_not_allowed'});
 try{const m=await auth(e),h=await hq(e,m);if(h?.memberId!==m.memberId||!['owner','admin'].includes(h.headquartersRole))return reply(403,{status:'forbidden'});return reply(200,{status:'review_only',totals:await summary(),payment:false,refund:false});}
 catch(err){return reply(err.statusCode===401?401:err.statusCode===403?403:503,{status:'review_unavailable'});}
};}
exports.makeHandler=makeHandler;exports.handler=makeHandler();
