'use strict';
// Keeps only administrative review observations in the existing private JSON store.
// No SQL change, provider request, verified pricing write or front publication.
const crypto=require('node:crypto'), C=require('../../distribution-center/market-continuity896'), B=require('./lib/distribution-center-market-budget657');
const response=(statusCode,data)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify({schema:'igdc.market-review896/1',country:'KR',read_only:true,review_only:true,...data})});
const storageKey=(member,country,p)=>'review896/'+crypto.createHash('sha256').update(JSON.stringify([member,country,C.identity(p)])).digest('hex');
function makeHandler({guard,storeFor=B.storeFor,clock=Date.now}={}){
 return async e=>{try{
  if(e.httpMethod!=='POST')return response(405,{state:'method_not_allowed'});
  if(typeof e.body!=='string'||Buffer.byteLength(e.body)>100000)return response(400,{state:'request_invalid'});
  let q;try{q=JSON.parse(e.body);}catch{return response(400,{state:'request_invalid'});}
  if(!['read','retain'].includes(q?.action)||!Array.isArray(q.items)||q.items.length<1||q.items.length>4||q.items.some(x=>!C.identity(x?.product)))return response(400,{state:'request_invalid'});
  if(new Set(q.items.map(x=>C.key(x.product))).size!==q.items.length)return response(400,{state:'duplicate_identity'});
  const m=await (guard||require('./lib/distribution-center-research-access773').requireResearch)(e),g=m.researchScope;
  if(!m.memberId||g?.member_id!==m.memberId||g.country!=='KR'||!['manager','director'].includes(g.role))return response(403,{state:'scope_denied'});
  const store=storeFor(),now=clock();
  const results=await Promise.all(q.items.map(async ({product,evidence},product_index)=>{
   const k=storageKey(m.memberId,g.country,product);
   for(let attempt=0;attempt<3;attempt++){
    const old=await store.getWithMetadata(k);
    const current=C.sanitize(product,old?.data?.evidence,now);
    if(q.action==='read')return {product_index,evidence:current,state:current?'reused':'missing'};
    const next=C.combine(product,current,evidence,now);
    if(!next||JSON.stringify(next)===JSON.stringify(current))return {product_index,evidence:current,state:current?'unchanged':'missing'};
    const receipt=await store.setJSON(k,{schema:'igdc.market-review896/1',evidence:next},old?{onlyIfMatch:old.etag}:{onlyIfNew:true});
    if(receipt?.modified===true)return {product_index,evidence:next,state:'retained'};
   }return {product_index,state:'conflict_retry',evidence:null};
  }));
  return response(200,{state:'review_ready',results});
 }catch(e){return response([400,401,403].includes(e.statusCode)?e.statusCode:503,{state:'review_store_unavailable',results:[]});}};
}
exports.makeHandler=makeHandler;exports.storageKey=storageKey;exports.handler=makeHandler();
