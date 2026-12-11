'use strict';
// Detail view choice only: the existing public registry and sale gates remain authoritative.
const {safeHttps}=require('./commerce-product-standard.v1');
const Pipeline=require('./commerce-product-pipeline-state.v1');
const countries=new Set(require('../../../distribution-center/countries.json').map(x=>x.code));
const KEY='detailMode205';
const idValid=v=>typeof v==='string'&&/^country_product_[a-z0-9_-]{1,100}$/i.test(v);
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode});
const obj=v=>v&&typeof v==='object'&&!Array.isArray(v)?v:{};
function original(row){return safeHttps(Pipeline.liveQueueRow(row,{assignments:[],markets:[],revenues:[],evidence:[]}).productCard?.checkoutUrl||row.official_url);}
function mode(row,country,source){if(!countries.has(country))return 'default';const item=obj(obj(row?.source_payload)[KEY])[country];if(!item||!['original','internal'].includes(item.mode))return 'default';const url=original(row);return url&&item.source===url&&(!source||safeHttps(source)===url)?item.mode:'default';}
async function save(store,row,country,choice){
 if(!idValid(row.id)||!countries.has(country)||!['original','internal'].includes(choice)||!row.updated_at||!Number.isFinite(Date.parse(row.updated_at)))throw fail(400,'상품 상세 연결 설정 오류');
 const source=original(row);if(!source)throw fail(409,'확인된 원본 상세 주소 필요');
 const payload=obj(row.source_payload),choices=obj(payload[KEY]);
 const patch={source_payload:{...payload,[KEY]:{...choices,[country]:{mode:choice,source}}},updated_at:new Date(Math.max(Date.now(),Date.parse(row.updated_at)+1)).toISOString()};
 const out=await store.update('gslot_candidates','id=eq.'+encodeURIComponent(row.id)+'&updated_at=eq.'+encodeURIComponent(row.updated_at),patch);
 if(!Array.isArray(out)||out.length!==1||out[0].id!==row.id||mode(out[0],country)!==choice)throw fail(409,'동시 변경 또는 상품 상세 설정 확인 실패 · 재조회 필요');
 return {candidateId:row.id,mode:choice,source};
}
async function publicMode(store,id,country,source){
 if(!idValid(id)||!countries.has(country)||!safeHttps(source))return 'default';
 const rows=await store.select('gslot_candidates','select=id,title,official_url,source_ref,source_payload,thumbnail_url,status&id=eq.'+encodeURIComponent(id)+'&limit=2');
 if(!Array.isArray(rows)||rows.length>1)throw fail(503,'상품 상세 원장 확인 실패');
 if(!rows.length||rows[0].id!==id||!['country-product-ranking-review','commerce-candidate-review-api'].includes(rows[0].source_ref))return 'default';
 return mode(rows[0],country,source);
}
module.exports={idValid,original,mode,save,publicMode};
