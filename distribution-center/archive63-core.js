'use strict';
(function(root){
 const LIMIT=500, GROUP_PAGE=200, UNASSIGNED='__igdc_unassigned__';
 const norm=v=>String(v??'').normalize('NFKC').trim().toLowerCase();
 const safeHost=v=>typeof v==='string'&&/^(?=.{1,253}$)[a-z0-9]+(?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/.test(v)&&!v.includes('..')?v:'';
 const groupKey=(brand,host)=>JSON.stringify([brand||'',safeHost(host)]);
 function groups(meta){const counts=new Map();for(const r of meta||[]){const brand=typeof r.brand==='string'?r.brand:'',host=safeHost(r.host),key=groupKey(brand,'');let g=counts.get(key);if(!g){g={key,brand,host:'',label:brand||'일반 상품 · 브랜드 미지정',count:0,supplierMap:new Map()};counts.set(key,g);}g.count++;if(host){const subKey=groupKey(brand,host);let sub=g.supplierMap.get(subKey);if(!sub){sub={key:subKey,brand,host,label:host,count:0};g.supplierMap.set(subKey,sub);}sub.count++;}}return [...counts.values()].map(({supplierMap,...g})=>({...g,suppliers:[...supplierMap.values()].sort((a,b)=>a.label.localeCompare(b.label))})).sort((a,b)=>a.label.localeCompare(b.label,'ko'));}
 function sectionQuery(q,id){if(id===UNASSIGNED){q.delete('section');q.set('section_empty','1');}else{q.delete('section_empty');if(id)q.set('section',id);else q.delete('section');}return q;}
 function brandQuery(q,g){if(!g)return q;q.delete('brand');q.set('brand_exact',g.brand);if(g.host)q.set('host',g.host);return q;}
 function rowKey(r){return typeof r?.id==='string'&&r.id.length<=128?r.id:'';}
 function validRows(list,country,registered=false){if(!Array.isArray(list)||list.length>50)throw Error('상품 응답 범위 오류');const keys=new Set();for(const row of list){const id=rowKey(row);if(!id||keys.has(id)||row.country!==country||!Number.isSafeInteger(row.revision)||row.revision<0||(!registered&&(!row.record||typeof row.record.title!=='string')))throw Error('상품 응답 검증 실패');keys.add(id);}return list;}
 class Selection {
  constructor(limit=LIMIT){this.limit=limit;this.rows=new Map();}
  get size(){return this.rows.size;} has(id){return this.rows.has(id);} get(id){return this.rows.get(id);} values(){return [...this.rows.values()];} ids(){return [...this.rows.keys()];}
  set(row,checked=true){const id=rowKey(row);if(!id)throw Error('상품 식별자 확인');if(!checked){this.rows.delete(id);return;}if(!this.has(id)&&this.size>=this.limit)throw Error('선택 작업 목록 최대 '+this.limit+'개');this.rows.set(id,row);}
  addMany(list){let n=0,skipped=0;for(const row of list){if(this.has(row.id)){this.rows.set(row.id,row);continue;}if(this.size>=this.limit){skipped++;continue;}this.set(row);n++;}return {added:n,skipped};}
  refresh(list){for(const r of list)if(this.has(r.id))this.rows.set(r.id,r);}
  delete(id){this.rows.delete(id);} clear(){this.rows.clear();}
 }
 function chunks(rows,size=50){if(!Array.isArray(rows)||!Number.isInteger(size)||size<1||size>50)throw Error('분할 요청 확인');const result=[];for(let i=0;i<rows.length;i+=size)result.push(rows.slice(i,i+size));return result;}
 // Reuse the existing member/country archive and board_move API. Never copy into HQ or publish.
 async function latestHandoff(list,country,{read,move,active=()=>true,held=()=>false}={}){
  if(!Array.isArray(list)||!list.length||list.length>LIMIT||new Set(list.map(r=>r.id)).size!==list.length||list.some(r=>!r||r.country!==country||!(/^[a-f0-9]{64}$/).test(r.id)||!Number.isSafeInteger(r.revision)||r.revision<0))throw Error('선택 상품·관리 국가 확인 필요');
  const current=new Map(),done=[],failed=[];let restored=0,existing=0;
  for(const part of chunks(list)){if(!active())throw Error('관리 범위 변경 · 작업 중단');const ids=part.map(r=>r.id),v=await read(ids);if(!active())throw Error('관리 범위 변경 · 작업 중단');if(v?.country!==country||v.more!==false)throw Error('선택 상품 원장 응답 불일치');for(const r of validRows(v.rows,country)){if(!ids.includes(r.id))throw Error('선택 상품 원장 응답 불일치');current.set(r.id,r);}}
  for(const old of list){if(!active())throw Error('관리 범위 변경 · 작업 중단');const r=current.get(old.id);try{if(!r||r.revision!==old.revision)throw Error('상품 변경 또는 누락 · 재조회 필요');if(r.section)throw Error('배치 준비 상품 · 기존 미배치 복원 기능 사용');if(r.record.board205==='reserve'){if(r.pinned||r.registration?.state!=='unconfirmed'||held(r.record))throw Error('고정·등록 연결·공급 승인 상태 확인 필요');const v=await move({action:'board_move',id:r.id,revision:r.revision,confirmCountry:country,from:'reserve',to:'latest',section:'',auto:false});if(!active())throw Error('관리 범위 변경 · 작업 중단');if(v?.id!==r.id||v.country!==country||v.revision!==r.revision+1||v.pool!=='latest'||v.section!==''||v.publicPublication!==false)throw Error('저장 응답 미확인 · 재조회 필요');restored++;}else existing++;done.push(r.id);}catch(e){failed.push({id:old.id,title:old.record?.title||old.id,error:e.message});}}
  if(!active())throw Error('관리 범위 변경 · 작업 중단');return {done,failed,restored,existing};
 }
 const lifecycleLabels=Object.freeze({front_unmatch:'프론트 노출 해제',withdraw:'판매 중지',reserve:'미배치 목록 복원',delete:'완전 삭제'});
 const archiveID=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id),productID=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
 function lifecyclePlan(r,kind,country){
  if(!Object.hasOwn(lifecycleLabels,kind)||!r||r.country!==country||!Number.isSafeInteger(r.revision)||r.revision<0)throw Error('상품·국가·버전 확인 필요');
  const archived=archiveID(r.id);if(!archived&&!productID(r.id))throw Error('상품 식별자 확인 필요');
  if(archived&&r.pinned&&['reserve','delete'].includes(kind))throw Error('고정 해제 후 처리하세요.');
  if(archived&&r.registration?.state==='unconfirmed'){
   if(kind==='delete')return {endpoint:'archive',body:{action:'delete',id:r.id,revision:r.revision,confirmCountry:country,confirmLifecycle:true}};
   if(kind==='reserve'){const from=r.section?'staged':r.record?.board205==='reserve'?'reserve':'latest';if(from==='reserve')return {skip:true};return {endpoint:'archive',body:{action:'board_move',id:r.id,revision:r.revision,confirmCountry:country,from,to:'reserve',section:'',auto:false}};}
   throw Error('등록 상품만 프론트/판매 상태를 변경할 수 있습니다.');
  }
  if(archived&&r.registration?.state!=='linked')throw Error('등록 연결 확인 실패 · 원장 새로고침 필요');
  const p=archived?r.registration.product:r;
  if(!p||!productID(p.id)||!Number.isSafeInteger(p.revision)||p.revision<0||!p.section)throw Error('등록 상품 연결 미확인');
  const base={id:p.id,revision:p.revision,section:p.section,confirmCountry:country};
  if(kind==='front_unmatch')return {endpoint:'api',body:{...base,action:kind}};
  if(kind==='withdraw'){if(p.status==='withdrawn')return {skip:true};return {endpoint:'api',body:{...base,action:'status',status:'withdrawn'}};}
  if(!['draft','withdrawn'].includes(p.status))throw Error('먼저 판매 중지를 실행한 뒤 다시 선택하세요.');
  return {endpoint:'api',body:{...base,action:kind==='reserve'?'registered_reserve':'registered_delete',confirmLifecycle:true,...(archived?{archive_revision:r.revision}:{})}};
 }
 function verifyPlacement(v,b,country){
  const front=['front_stage','front_match','front_unmatch'].includes(b.action),p=front?v?.product:v;
  if(!p||p.id!==b.id||p.country!==country||p.revision!==b.revision+1||!Number.isSafeInteger(p.revision)||p.section!==b.section)throw Error('상품 변경 응답 불일치 · 원장 재조회 필요');
  if(front){const expected={front_stage:['staged'],front_match:['match_saved','ready_source_approval_required'],front_unmatch:['unmatch_saved']}[b.action];
   if(v.country!==country||v.publicSnapshotConfirmed!==false||!expected.includes(v.frontResult)||p.details?.front_board178!==(b.action==='front_match'?'shown':'hidden'))throw Error('배치 저장 결과 미확인 · 원장 재조회 필요');
  }else if(b.action==='status'&&p.status!==b.status||b.action==='stock'&&p.stock!==b.stock||b.action==='verify'&&p.verification_status!=='verified')throw Error('상품 상태 응답 불일치 · 원장 재조회 필요');
  return p;
 }
 function verifyLifecycle(v,job,country){const b=job.body;if(b.action==='delete'||b.action.startsWith('registered_')){if(v?.id!==b.id||v.country!==country||v.action!==(b.action==='delete'?'archive_delete':b.action)||v.deleted!==true||v.publicSnapshotConfirmed!==false||(b.action==='registered_reserve'&&(v.pool!=='reserve'||!archiveID(v.archive_id)||!Number.isSafeInteger(v.archive_revision))))throw Error('삭제/복원 저장 결과 미확인 · 재조회 필요');}
  else if(b.action==='board_move'){if(v?.id!==b.id||v.country!==country||v.revision!==b.revision+1||v.pool!=='reserve'||v.section!==''||v.publicPublication!==false)throw Error('미배치 저장 미확인 · 재조회 필요');}
  else if(b.action==='front_unmatch'){if(v?.country!==country||v.product?.id!==b.id||v.product.revision!==b.revision+1||v.frontResult!=='unmatch_saved'||v.publicSnapshotConfirmed!==false)throw Error('노출 해제 결과 미확인 · 재조회 필요');}
  else if(b.action==='status'){if(v?.id!==b.id||v.country!==country||v.revision!==b.revision+1||v.status!=='withdrawn')throw Error('판매 중지 결과 미확인 · 재조회 필요');}return v;
 }
 async function runLifecycle(rows,kind,country,call,active=()=>true){if(!Array.isArray(rows)||!rows.length||rows.length>LIMIT||new Set(rows.map(r=>r?.id)).size!==rows.length||rows.some(r=>!r||r.country!==country||(!archiveID(r.id)&&!productID(r.id))||!Number.isSafeInteger(r.revision)||r.revision<0))throw Error('동일 국가·정상 버전 상품 1~'+LIMIT+'개를 선택하세요.');const done=[],failed=[];let unknown=0;for(const r of rows){if(!active())break;let job;try{job=lifecyclePlan(r,kind,country);}catch(e){failed.push({id:r.id,title:r.record?.title||r.title||r.id,error:e.message});continue;}if(job.skip){done.push(r.id);continue;}try{const v=await call(job.endpoint,job.body);if(!active())throw Error('관리 범위 변경 · 재조회 필요');verifyLifecycle(v,job,country);done.push(r.id);}catch(e){failed.push({id:r.id,title:r.record?.title||r.title||r.id,error:e.message});if(![400,403,404,409].includes(e.statusCode??e.status)){unknown++;break;}}}return {done,failed,unknown,remaining:rows.length-done.length-failed.length};}
 function lifecycleMessage(r){return '처리 확인 '+r.done.length+'개 · 보류/실패 '+r.failed.length+'개 · 결과 미확인 '+r.unknown+'개 · 미실행 '+r.remaining+'개'+(r.failed.length?' · '+r.failed.slice(0,3).map(x=>x.title+': '+x.error).join(' / '):'')+' · 실제 공개 상태는 별도 재조회';}
 function lifecyclePrompt(kind,n,country){const label=lifecycleLabels[kind];return country+' · 선택 '+n+'개 · '+label+' 실행?\n'+(kind==='delete'?'상품 원장과 해당 등록 연결을 복구할 수 없게 삭제합니다. 주문·문의 기록이 있는 상품, 고정 상품 및 판매 중인 상품은 보호됩니다. 이후 새 리서치에서 다시 수집될 수 있습니다.':kind==='reserve'?'판매 등록된 상품은 먼저 판매 중지해야 합니다. 기존 원본·가격·마진은 미배치 목록에 유지하며 주문/문의 연결 상품은 보호합니다.':kind==='front_unmatch'?'공개 슬롯의 매칭만 해제합니다. 저장 상품·판매 원장은 유지됩니다.':'판매를 중지하되 원본·거래 기록은 유지합니다.');}
 function channelState(row,registered){if(!registered){const r=row.registration,p=r?.product;return {internal:r?.state==='linked'&&p?'IGDC 등록 원장 · '+(p.status==='approved'?'승인 (진열 별도 확인)':p.status==='withdrawn'?'판매 중지':p.status==='draft'?'등록 준비':String(p.status||'미확인')):r?.state==='unavailable'?'등록 조회 실패':r?.state==='review'?'중복 연결 검토 필요':'등록 연결 미확인 · 기존 상품 확인 필요',stock:r?.state==='linked'&&Number.isSafeInteger(p?.stock)?'등록 수량 '+p.stock+'개'+(p.stock===0?' · 품절':' · 실제 재고 확인 필요'):'공급처 재고 미확인',rest:'외부 등록 상태 미확인'};}return {internal:row.status==='approved'&&row.verification_status==='verified'?(row.stock===0?'IGDC 승인 · 품절':'IGDC 승인 · 실제 진열 별도 확인'):'IGDC '+String(row.status||'상태 미확인'),stock:Number.isSafeInteger(row.stock)?'등록 수량 '+row.stock+'개'+(row.stock===0?' · 품절':' · 실제 공급/재고 재확인 필요'):'등록 수량 미확인',rest:'외부 등록·판매 여부 별도 조회 필요'};}
 function fingerprint(rows,targets){return JSON.stringify([rows.map(r=>[r.id,r.revision]).sort((a,b)=>a[0].localeCompare(b[0])),[...targets].sort()]);}
 function mergePackets(responses,targets,rows){const wanted=new Set(rows.map(r=>r.id)),expected=new Set(rows.flatMap(r=>targets.map(t=>JSON.stringify([r.id,t])))),seen=new Set(),packetSeen=new Set(),allowed=new Map(),items=[],data=[];for(const r of responses){if(!r||!Array.isArray(r.items)||!Array.isArray(r.packet?.items)||r.packet.transmitted!==false||r.packet.mode!=='server_verified_preparation')throw Error('서버 검증 자료 확인');for(const i of r.items){const key=JSON.stringify([i.id,i.channel]);if(!wanted.has(i.id)||!expected.has(key)||seen.has(key)||!['prepared_only','blocked'].includes(i.status))throw Error('판매 채널 검증 결과 불일치');seen.add(key);if(i.status==='prepared_only')allowed.set(key,i.revision);items.push(i);}for(const i of r.packet.items){const key=JSON.stringify([i.product_id,i.channel]);if(!allowed.has(key)||allowed.get(key)!==i.revision||packetSeen.has(key))throw Error('등록 자료 검증 불일치');packetSeen.add(key);data.push(i);}}if(seen.size!==expected.size||packetSeen.size!==allowed.size)throw Error('판매 채널 응답 누락');return {items,packet:{format:'igdc-market-review-v2',mode:'server_verified_preparation',transmitted:false,items:data}};}
 const api={LIMIT,GROUP_PAGE,UNASSIGNED,norm,safeHost,groups,sectionQuery,brandQuery,validRows,Selection,chunks,latestHandoff,lifecycleLabels,lifecyclePlan,verifyLifecycle,verifyPlacement,runLifecycle,lifecycleMessage,lifecyclePrompt,channelState,fingerprint,mergePackets};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.DCenterArchive63=api;
})(typeof window==='undefined'?globalThis:window);
