'use strict';
// Private HQ price worksheets reuse the existing product-page plan store and
// calculator. A reserved key and withdrawn state keep them out of public offers.
const crypto=require('node:crypto');
const Core=require('./igdc-product-page-core.v1');
const Detail=require('./commerce-detail-choice205');
const Pipeline=require('./commerce-product-pipeline-state.v1');
const TABLE='igdc_product_page_plans_v1';
const MARK='igdc-hq-price-review.v1';
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const fail=(code,msg)=>{throw Core.error(code,msg);};
const plain=x=>x&&typeof x==='object'&&!Array.isArray(x)?x:{};
const text=(x,n=500)=>typeof x==='string'?x.trim().slice(0,n):'';
function context(row,country){
 if(!Detail.idValid(row?.id)||country!=='KR')fail(400,'한국 본사 상품 가격 정책만 지원합니다.');
 const card=Pipeline.administratorProductRecord(row),source=Detail.original(row);
 if(!source||!card.adminDisplayReady||!card.title)fail(409,'상품 원본 주소·사진·상품명 검증 필요');
 const identity=hash([MARK,row.id,country,source,card.title,card.productCard?.brand||'',card.productCard?.model||'']);
 return {candidateId:row.id,country,source,title:card.title,identity,key:'hq-review:'+row.id};
}
function quote(input,benchmark,country,now=Date.now()){
 const b=plain(input),q=Object.fromEntries(['cost','fulfillment','other','shipping','fee','margin','tax','evidence','taxEvidence'].map(k=>[k,b[k]]));
 if(!['cost','fulfillment','other','shipping','fee','margin'].every(k=>typeof q[k]==='number'&&Number.isFinite(q[k]))||q.cost<0)fail(400,'매입가·비용·수수료·마진을 모두 확인하세요.');
 q.evidence=text(q.evidence);q.taxEvidence=text(q.taxEvidence);
 const calculated=Core.quote(q,country),comparison=Core.benchmark(benchmark??null,calculated,now);
 return {input:q,quote:calculated,benchmark:comparison};
}
function validateRow(r,c){
 if(!r||r.product_id!==c.key||r.market!==c.country||r.status!=='withdrawn'||r.private_quote?.hq_review236?.schema!==MARK||r.private_quote.hq_review236.candidateId!==c.candidateId||!Number.isFinite(Date.parse(r.updated_at)))fail(409,'기존 가격 원장의 식별 또는 상태 확인 필요');
 return r;
}
async function read(db,c){
 const rows=await db(TABLE,{product_id:'eq.'+c.key,market:'eq.'+c.country,limit:'2'});
 if(!Array.isArray(rows)||rows.length>1)fail(409,'가격 원장 조회 불일치');
 if(!rows.length)return {revision:null,stale:false,plan:null};
 const r=validateRow(rows[0],c),stale=r.identity!==c.identity;
 return {revision:r.updated_at,stale,plan:stale?null:{input:r.private_quote.input,quote:r.private_quote.quote,benchmark:r.private_quote.benchmark,valid_until:r.valid_until},oldIdentity:r.identity};
}
async function save(db,c,body,actor,now=Date.now()){
 const prior=await read(db,c);
 if(body.revision!==prior.revision)fail(409,'다른 관리자 변경 확인 · 다시 조회하세요.');
 if(prior.stale&&body.replaceStale!==true)fail(409,'상품 정보 변경 · 새 원가 자료 확인 필요');
 const values=quote(body.quote,body.benchmark,c.country,now);
 const stamp=new Date(Math.max(now,prior.revision?Date.parse(prior.revision)+1:0)).toISOString();
 const data={product_id:c.key,market:c.country,identity:c.identity,status:'withdrawn',valid_until:new Date(now+6*86400000).toISOString(),public_quote:{price:values.quote.price,shipping:values.quote.shipping,currency:'KRW',binding:hash([MARK,c.identity]),options:[]},private_quote:{hq_review236:{schema:MARK,candidateId:c.candidateId},...values},updated_by:actor,updated_at:stamp};
 let out;if(prior.revision)out=await db(TABLE,{product_id:'eq.'+c.key,market:'eq.'+c.country,identity:'eq.'+prior.oldIdentity,updated_at:'eq.'+prior.revision,status:'eq.withdrawn'},'PATCH',data);else out=await db(TABLE,{},'POST',data,'return=representation');
 if(!Array.isArray(out)||out.length!==1||out[0].updated_at!==stamp&&Date.parse(out[0].updated_at)!==Date.parse(stamp))fail(409,'가격 저장 확인 실패 · 재조회 필요');
 const confirmed=await read(db,c);if(confirmed.stale||Date.parse(confirmed.revision)!==Date.parse(stamp)||JSON.stringify(confirmed.plan?.quote)!==JSON.stringify(values.quote)&&hash(Object.entries(confirmed.plan?.quote||{}).sort())!==hash(Object.entries(values.quote).sort()))fail(409,'가격 재조회 불일치');
 return confirmed;
}
// Only the existing owner studio may import this review. Public quote and
// approved purchase binding still use their existing save_plan validation.
async function readForRegistry(db,store,record,country,now=Date.now()){
 const id=Detail.idValid(record?.candidateId)?record.candidateId:Detail.idValid(record?.id)?record.id:null;
 if(!id||country!=='KR')fail(404,'연결된 본사 검토가 없습니다.');
 const rows=await store.select('gslot_candidates','select=id,title,official_url,status,source_ref,thumbnail_url,source_payload,updated_at&id=eq.'+encodeURIComponent(id)+'&limit=2');
 if(!Array.isArray(rows)||rows.length!==1||rows[0].id!==id||!['country-product-ranking-review','commerce-candidate-review-api'].includes(rows[0].source_ref))fail(404,'본사 후보 원장 확인 필요');
 const row=rows[0],c=context(row,country),norm=x=>String(x||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
 if(Detail.mode(row,country,record.sourceUrl)!=='internal'||c.source!==record.sourceUrl||norm(c.title)!==norm(record.title)||!record.eligibleMarkets?.includes(country))fail(409,'본사 원본·상품명·자체 상세 연결 확인 필요');
 const data=await read(db,c);
 if(data.stale||!data.plan||!Number.isFinite(Date.parse(data.plan.valid_until))||Date.parse(data.plan.valid_until)<=now)fail(409,'유효한 저장 검토가 없음 · 본사 원장에서 다시 확인하세요.');
 return {...quote(data.plan.input,data.plan.benchmark,country,now),valid_until:data.plan.valid_until};
}
module.exports={TABLE,MARK,context,quote,read,save,readForRegistry};
