'use strict';
// Selected product queue: sequential reads, bounded retry, never retries a write.
(function(root){
 const pause=ms=>new Promise(r=>setTimeout(r,ms));
 const MAX=500;
 const codes={supplier_id_unconfirmed:'공급처 상품코드 없음',not_configured:'공급처 API 인증 설정 없음',provider_auth_denied:'공급처 인증 또는 권한 거부',provider_rejected:'공급처 요청 거부',provider_rate_limit:'공급처 호출 제한',provider_timeout:'공급처 응답 지연',provider_network_error:'공급처 네트워크 오류',provider_schema_invalid:'공급처 응답 형식 불일치',identity_or_time_unconfirmed:'상품 식별 또는 조회 시각 미확인',model_mismatch:'모델 불일치',linked_identity_unconfirmed:'연결 상품 동일성 미확인',sandbox_only:'시험 API 응답 · 실제 원가 아님',supplier_identity_mismatch:'상품코드 불일치',provider_unavailable:'공급처 조회 실패',request_failed:'요청 실패',observed:'공급처 응답 확인',stock_or_sale_hold:'품절 또는 판매 중단'};
 function label(code){return codes[code]||String(code||'조회 결과 미확인').slice(0,250);}
 async function run(rows,{request,onRow=()=>{},onProgress=()=>{},shouldStop=()=>false,wait=pause,gap=2700,providers=[],needsSearch=()=>false,maySearch=()=>true}={}){
  if(!Array.isArray(rows)||!rows.length||rows.length>MAX||new Set(rows.map(r=>r.id)).size!==rows.length||typeof request!=='function')throw Error('선택 상품 1~500개 및 중복 여부 확인');
  let last=false,done=0,observed=0,drafts=0,searches=0,failed=0,protectedCount=0;const outcomes=[];
  async function call(body){if(last)await wait(gap);if(shouldStop())return null;last=true;for(let attempt=0;attempt<2;attempt++){try{return await request(body);}catch(e){if(e.status!==429||attempt||shouldStop())throw e;await wait(Math.max(gap,Math.min(30000,(Number(e.retryAfter)||3)*1000)));if(shouldStop())return null;}}}
  for(const row of rows){if(shouldStop())break;const out={id:row.id,report:null,candidates:[],states:{},error:'',protected:false};
   if(row.pinned||row.registration?.state==='linked'){out.protected=true;out.error='고정 또는 등록된 판매상품 보호';protectedCount++;}
   else {try{const d=await call({action:'price300_check',id:row.id,revision:row.revision});if(!d)break;out.report=d.result;if(d.result?.observation?.state==='observed'&&Number.isSafeInteger(d.result.observation.cost)&&d.result.observation.cost>0)observed++;if(d.result?.draft?.ok)drafts++;}catch(e){out.error=e.message||'조회 실패';}
    if(!shouldStop()&&!out.error&&maySearch(row)&&needsSearch(out.report,row))for(const provider of providers){if(shouldStop())break;try{const v=await call({action:'recovery265_search',id:row.id,revision:row.revision,provider});if(!v)break;searches++;const result=v.result||{};out.states[provider]=label(result.state)+' / '+(result.candidates?.length||0)+'개';out.candidates.push(...(result.candidates||[]));}catch(e){out.states[provider]=e.message||'검색 실패';}}
    if(out.error||!(Number.isSafeInteger(out.report?.observation?.cost)&&out.report.observation.cost>0))failed++;
   }
   outcomes.push(out);done++;await onRow(row,out);onProgress({done,total:rows.length,observed,drafts,searches,failed,protectedCount,stopped:shouldStop()});
  }
  return {done,total:rows.length,observed,drafts,searches,failed,protectedCount,stopped:shouldStop(),outcomes};
 }
 const api={run,label,MAX};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterPrice300Batch=api;
})(typeof window==='undefined'?globalThis:window);
