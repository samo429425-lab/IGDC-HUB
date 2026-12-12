'use strict';
// Review intake, not a sales approval. Only exact, fresh one-unit official wholesale detail evidence.
(function(root){
 const node=typeof module==='object'&&module.exports,P=node?require('./price253-core'):root.DCenterPrice253;
 const norm=x=>String(x||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
 const amount=(v,min=0)=>Number.isSafeInteger(v)&&v>=min&&v<=1e9;
 const fresh=(v,now)=>Number.isFinite(Date.parse(v))&&Date.parse(v)<=now&&now-Date.parse(v)<600000;
 function source(record){const s=P?.source(record);return s&&['domeme','domeggook'].includes(s.provider)&&record?.capture_type==='structured_product'&&!record.identity_review&&!record.variant_conflict?s:null;}
 function candidate(row,now=Date.now()){const r=row?.record||row,s=source(r),c=r?.catalog155;return !!(s&&c&&c.provider===s.provider&&String(c.sku)===s.id&&c.image_reuse==='allowed'&&c.detail_state==='complete'&&amount(c.reported_cost,1)&&amount(c.shipping)&&amount(c.stock,1)&&c.moq===1&&Array.isArray(c.options)&&!c.options.length&&!c.options_truncated&&fresh(c.observed_at,now));}
 function check(record,result,now=Date.now()){const s=source(record);if(!s)return {ok:false,reason:'공식 낱개 공급처 상품코드 또는 옵션 식별 미확인'};if(result?.status!=='observed'||result.sandbox===true)return {ok:false,reason:'공급처 실조회 실패: '+String(result?.status||'unknown').slice(0,80)};const o=result.offer;if(!o||o.provider!==s.provider||String(o.id)!==s.id||o.url!==record.source_url||!norm(record.title)||norm(record.title)!==norm(o.title)||record.model&&norm(record.model)!==norm(o.model)||record.brand&&norm(record.brand)!==norm(o.brand))return {ok:false,reason:'공급처 상품명·모델·상품번호 불일치'};if(!fresh(o.observed_at,now)||o.price253SingleUnit!==true||o.unit!==1||o.option_free!==true||!Array.isArray(o.options)||o.options.length!==0||o.option_rows_truncated===true||o.active!==true||o.image_reuse!=='allowed'||o.detail_state!=='complete'||!amount(o.supply_price,1)||!amount(o.shipping)||!amount(o.stock,1)||o.moq!==1)return {ok:false,reason:'낱개 매입가·배송·재고·자료 이용 조건 미확인'};return {ok:true,cost:o.supply_price,shipping:o.shipping,stock:o.stock,at:o.observed_at,source:record.source_url};}
 function seed(plan,verified){if(!verified?.ok||!amount(verified.cost,1)||!amount(verified.shipping)||plan?.cost!=null||plan?.cost_evidence||plan?.fulfillment!=null)return null;return {...plan,cost:verified.cost,fulfillment:verified.shipping,cost_evidence:''};}
 function query(record){return [record?.brand,record?.model,record?.title].filter(Boolean).join(' ').normalize('NFKC').replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim().slice(0,80);}
 const api={source,candidate,check,seed,query};if(node)module.exports=api;else root.DCenter260=api;
})(typeof window==='undefined'?globalThis:window);
