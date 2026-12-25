'use strict';
const C=require('./distribution-center-core');
const KEY='direct_pool888';
const pools=new Set(['latest','reserve','section']);
const direct=row=>/^direct:/i.test(row?.source_ref||'')&&!row?.details?.archive_id;
function pool(row){return direct(row)?(pools.has(row.details?.[KEY])?row.details[KEY]:'legacy'):null;}
function create(row){return direct(row)?{...row.details,[KEY]:'latest'}:row.details;}
function preserve(row,patch){if(!patch.details)return patch;const details={...patch.details};delete details[KEY];if(direct(row)&&pools.has(row.details?.[KEY]))details[KEY]=row.details[KEY];return {...patch,details};}
function move(g,row,b){
 if(!['manager','director'].includes(g.role)||row.country!==g.country||!direct(row))throw C.error(403,'직접 등록 원장 관리 권한 필요');
 if(b.confirmCountry!==g.country||!['draft','withdrawn'].includes(row.status)||!['latest','reserve'].includes(b.pool))throw C.error(409,'판매 중지 및 관리 국가·이동 대상 확인 필요');
 return {details:{...row.details,[KEY]:b.pool,front_board178:'hidden'}};
}
function stage(row,patch){if(direct(row))patch.details={...patch.details,[KEY]:'section'};return patch;}
function filter(q,filters){if(q.direct_pool===undefined)return;if(!['all','latest','reserve','section'].includes(q.direct_pool))throw C.error(400,'직접 상품 원장 구분 오류');filters.source_ref='ilike.direct:*';filters['details->>archive_id']='is.null';if(q.direct_pool!=='all')filters['details->>'+KEY]='eq.'+q.direct_pool;}
module.exports={KEY,direct,pool,create,preserve,move,stage,filter};
