'use strict';
// The recommendation list is review-only; explicit selection is bound to current evidence.
(function(root){
 const D=typeof module==='object'&&module.exports?require('./competition457-shortlist'):root.DCenterCompetition457;
 const C=typeof module==='object'&&module.exports?require('./competition451-core'):root.DCenterCompetition451;
 const A=typeof module==='object'&&module.exports?require('./archive63-core'):root.DCenterArchive63;
 const P=typeof module==='object'&&module.exports?require('./pricing60-core'):root.DCenterPricing60;
 const Q=typeof module==='object'&&module.exports?require('./procurement-review398-core'):root.DCenterProcurement398;
 const G=typeof module==='object'&&module.exports?require('./management-group103'):root.DCenter103Group;
 const LIMIT=200;
 const id=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
 const key=v=>JSON.stringify([v.id,v.revision,v.channel,v.payment]);
 function signature(v){const {alternatives,...rest}=v;return JSON.stringify(rest);}
 const current=(v,now)=>v?.eligible===true&&v.publish_allowed===false&&id(v.id)&&Number.isSafeInteger(v.revision)&&v.revision>=0&&Number.isFinite(Date.parse(v.expires_at))&&Date.parse(v.expires_at)>now;
 function available(values,now=Date.now()){
  const byId=new Map(),bad=new Set();
  for(const v of Array.isArray(values)?values:[]){if(!current(v,now))continue;
   if(byId.has(v.id)&&signature(byId.get(v.id))!==signature(v))bad.add(v.id);else byId.set(v.id,v);}
  for(const x of bad)byId.delete(x);return [...byId.values()];
 }
 class Selection{
  constructor(){this.picks=new Map();}
  sync(values,now=Date.now()){const visible=available(values,now);const map=new Map(visible.map(v=>[v.id,signature(v)]));for(const [i,s] of this.picks)if(map.get(i)!==s)this.picks.delete(i);return visible;}
  has(v){return this.picks.get(v.id)===signature(v);}
  set(v,on,values,now=Date.now()){const list=this.sync(values,now);if(!on){this.picks.delete(v.id);return;}if(!list.some(x=>signature(x)===signature(v)))throw Error('현재 추천 자료 재확인 필요');if(!this.has(v)&&this.picks.size>=LIMIT)throw Error('한 번에 최대 '+LIMIT+'개 선택');this.picks.set(v.id,signature(v));}
  all(values,group,now=Date.now()){const list=this.sync(values,now);const next=list.filter(v=>!group||v.category===group);const count=new Set([...this.picks.keys(),...next.map(v=>v.id)]).size;if(count>LIMIT)throw Error('한 번에 최대 '+LIMIT+'개 · 품목별로 나누어 선택하세요.');for(const v of next)this.picks.set(v.id,signature(v));}
  values(values,now=Date.now()){return this.sync(values,now).filter(v=>this.has(v));}
  clear(){this.picks.clear();}
 }
 function rowBinding(r){if(!r||!id(r.id)||r.pinned||r.record?.identity_review||r.record?.variant_conflict||typeof r.record?.source_url!=='string'||!r.record.source_url||!C?.identity(r.record))throw Error('추천 원장 식별 자료 확인 필요');return JSON.stringify([r.id,r.country,r.record.source_url,C.identity(r.record),r.record.title,r.record.model??'',r.record.brand??'']);}
 function sameScope(a,b){return !!a&&!!b&&!!a.token&&a.token===b.token&&a.epoch===b.epoch&&a.country===b.country;}
 function workBinding(rows){return new Map(rows.map(r=>[r.id,rowBinding(r)]));}
 async function readExact(ids,country,{read,active=()=>true}={}){
  if(!Array.isArray(ids)||!ids.length||ids.length>LIMIT||ids.some(x=>!id(x))||new Set(ids).size!==ids.length)throw Error('추천 선택 상품 1~'+LIMIT+'개 확인');
  const found=new Map();
  for(const part of A.chunks(ids)){if(!active())throw Error('관리 범위 변경 · 작업 중단');const v=await read(part);if(!active())throw Error('관리 범위 변경 · 작업 중단');if(v?.country!==country||v.more!==false)throw Error('원장 응답 범위 오류');const rows=A.validRows(v.rows,country);if(rows.length!==part.length||rows.some(r=>!part.includes(r.id)||found.has(r.id)))throw Error('선택 상품 누락 또는 원장 응답 불일치 · 재조회 필요');for(const row of rows)found.set(row.id,row);}
  return ids.map(i=>found.get(i));
 }
 // An automatic price-only lane uses existing exact, current, independent market quote
 // evidence and a saved confirmed purchase plan. Do not invent demand or payment terms.
 function priceCandidate(row,results,now=Date.now()){
  if(!C.scope(row)||!G.valid(G.of(row))||!row.plan?.cost_evidence)return null;
  try{const d=Q.decision(row,row.plan,results,now),end=Q.nextMarketDeadline(results,now);
   if(!['candidate_price_review','manual_price_meets_review'].includes(d.state)||!Number.isFinite(end)||end<=now||!Number.isSafeInteger(d.recommended_total)||d.recommended_total<=0||!Number.isSafeInteger(d.benchmark)||d.recommended_total>=d.benchmark||!Number.isSafeInteger(d.maximum_cost)||d.maximum_cost<row.plan.cost||!Number.isSafeInteger(d.estimated_profit)||d.estimated_profit<=0)return null;
   return {state:'candidate_price_review_only',evidence_kind:'automatic_price',eligible:true,publish_allowed:false,independently_verified:false,id:row.id,revision:row.revision,category:G.of(row),title:row.record.title,brand:row.record.brand||'',model:row.record.model||'',channel:'igdc',payment:'unconfirmed',sale_total:d.recommended_total,market_total:d.benchmark,market_saving:d.benchmark-d.recommended_total,maximum_cost:d.maximum_cost,purchase_cost:row.plan.cost,estimated_profit:d.estimated_profit,comparison_channels:d.market.quote_channels,expires_at:new Date(end).toISOString(),demand_unconfirmed:true,funding_unconfirmed:true};
  }catch{return null;}
 }
 function priceList(entries,{limit=50,category='',now=Date.now()}={}){
  const accepted=available(entries.map(e=>priceCandidate(e.row,e.results,now)),now);
  const groups=G.groups.filter(g=>!category||g.id===category).map(g=>({id:g.id,label:g.label,state:'review_only',cohorts:[],candidates:accepted.filter(v=>v.category===g.id).sort((a,b)=>b.market_saving/b.market_total-a.market_saving/a.market_total||b.estimated_profit-a.estimated_profit||(b.maximum_cost-b.purchase_cost)-(a.maximum_cost-a.purchase_cost)||a.id.localeCompare(b.id)).slice(0,[20,30,40,50].includes(limit)?limit:50)}));
  const candidates=groups.flatMap(g=>g.candidates);return {schema:'igdc.automatic-price-recommendations/1',state:'review_only',read_only:true,publish_allowed:false,demand_unconfirmed:true,funding_unconfirmed:true,reviewed:entries.length,selected:candidates.length,limit:[20,30,40,50].includes(limit)?limit:50,groups,candidates};
 }
 async function prepare(values,country,{read,entry,active=()=>true,held=()=>false,clock=Date.now}={}){
  if(country!=='KR'||!Array.isArray(values)||!values.length||values.length>LIMIT||available(values,clock()).length!==values.length)throw Error('현재 유효한 추천 상품을 선택하세요.');
  const rows=await readExact(values.map(v=>v.id),country,{read,active});const hints=new Map();
  for(let i=0;i<rows.length;i++){if(!active())throw Error('관리 범위 변경');const r=rows[i],v=values[i],e=entry(v);if(!e||!C.scope(r)||held(r.record)||r.revision!==v.revision||rowBinding(r)!==rowBinding(e.row))throw Error('추천 상품 변경·공급조건 보류 · 다시 검토하세요.');const checked=v.evidence_kind==='automatic_price'?priceCandidate(r,e.results,clock()):D.evaluate(r,e.input,clock());if(!current(checked,clock())||signature(checked)!==signature(v))throw Error('추천 가격·수요·유효기간 변경 · 다시 검토하세요.');hints.set(r.id,checked);}
  return {rows,hints,binding:workBinding(rows)};
 }
 // Do not promote scenario quotes to purchase/market evidence. Use current independent saved pricing conditions.
 function priceDraft(row,plan,v,country,now=Date.now()){
  if(!current(v,now)||v.channel!=='igdc'||row?.id!==v.id||row.revision!==v.revision||row.country!==country||country!=='KR'||!C.scope(row))return null;
  try{const p=P.normalize(plan);if(p.cost_review_suppressed||!p.cost_evidence||!p.market_evidence||!p.market_date||p.base!==null||row.sourcing?.fee_bps==null||p.fee==null||row.sourcing.fee_bps!==Math.round(p.fee*100)||!Number.isSafeInteger(v.sale_total)||v.sale_total<1||!Number.isSafeInteger(v.market_total)||v.sale_total>=v.market_total)return null;
   if(!P.quote(p,country,new Date(now)).ready)return null;
   const total=b=>b+(p.tax==='standard'?Math.round(b/10):0)+p.shipping;
   let lo=0,hi=Math.min(1e9,v.sale_total-p.shipping);if(hi<1)return null;
   while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(total(mid)<=v.sale_total)lo=mid;else hi=mid-1;}
   const next=P.normalize({...p,base:lo});const q=P.quote(next,country,new Date(now));
   return q.ready&&q.total===v.sale_total&&q.total<v.market_total?{plan:next,quote:q}:null;
  }catch{return null;}
 }
 const api={LIMIT,key,signature,current,available,Selection,rowBinding,sameScope,workBinding,readExact,prepare,priceDraft,priceCandidate,priceList};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterRecommendation621=api;
})(typeof window==='undefined'?globalThis:window);
