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
 function channelState(row,registered){if(!registered)return {internal:'등록 여부 미확인 · 저장 원본',stock:'공급처 재고 미확인',rest:'외부 등록 상태 미확인'};return {internal:row.status==='approved'&&row.verification_status==='verified'?(row.stock===0?'IGDC 승인 · 품절':'IGDC 승인 · 실제 진열 별도 확인'):'IGDC '+String(row.status||'상태 미확인'),stock:Number.isSafeInteger(row.stock)?'등록 수량 '+row.stock+'개'+(row.stock===0?' · 품절':' · 실제 공급/재고 재확인 필요'):'등록 수량 미확인',rest:'외부 등록·판매 여부 별도 조회 필요'};}
 function fingerprint(rows,targets){return JSON.stringify([rows.map(r=>[r.id,r.revision]).sort((a,b)=>a[0].localeCompare(b[0])),[...targets].sort()]);}
 function mergePackets(responses,targets,rows){const wanted=new Set(rows.map(r=>r.id)),expected=new Set(rows.flatMap(r=>targets.map(t=>JSON.stringify([r.id,t])))),seen=new Set(),packetSeen=new Set(),allowed=new Map(),items=[],data=[];for(const r of responses){if(!r||!Array.isArray(r.items)||!Array.isArray(r.packet?.items)||r.packet.transmitted!==false||r.packet.mode!=='server_verified_preparation')throw Error('서버 검증 자료 확인');for(const i of r.items){const key=JSON.stringify([i.id,i.channel]);if(!wanted.has(i.id)||!expected.has(key)||seen.has(key)||!['prepared_only','blocked'].includes(i.status))throw Error('판매 채널 검증 결과 불일치');seen.add(key);if(i.status==='prepared_only')allowed.set(key,i.revision);items.push(i);}for(const i of r.packet.items){const key=JSON.stringify([i.product_id,i.channel]);if(!allowed.has(key)||allowed.get(key)!==i.revision||packetSeen.has(key))throw Error('등록 자료 검증 불일치');packetSeen.add(key);data.push(i);}}if(seen.size!==expected.size||packetSeen.size!==allowed.size)throw Error('판매 채널 응답 누락');return {items,packet:{format:'igdc-market-review-v2',mode:'server_verified_preparation',transmitted:false,items:data}};}
 const api={LIMIT,GROUP_PAGE,UNASSIGNED,norm,safeHost,groups,sectionQuery,brandQuery,validRows,Selection,chunks,channelState,fingerprint,mergePackets};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.DCenterArchive63=api;
})(typeof window==='undefined'?globalThis:window);
