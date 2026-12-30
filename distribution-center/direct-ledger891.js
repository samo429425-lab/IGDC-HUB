'use strict';
(()=>{
 const B=window.DCenterDirect891Bridge;if(!B)return;
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const button=(text,fn)=>{const b=el('button',text);b.type='button';b.onclick=fn;return b;};
 const labels={all:'IGDC 전체 상품 원장',latest:'선택 상품 최신 원장',reserve:'선택 상품 미배치 원장',section:'선택 상품 섹션 원장',held:'보류 상품 목록'};
 const registration=el('div');registration.hidden=true;const panel=el('div');panel.id='dc-direct891';panel.hidden=true;panel.className='dc891-panel';
 const heading=el('h3','직접 등록 상품 목록'),tabs=el('div'),tools=el('div'),status=el('p'),grid=el('div'),nav=el('div');tabs.className=tools.className=nav.className='dc891-toolbar';status.setAttribute('role','status');grid.className='dc891-grid';
 let place='',pool='all',rows=[],selected=new Set(),page=0,after=null,complete=false,loading=false,changing=false,generation=0,scope=null,regId=null;
 const PAGE=25;
 const hold=p=>p.details?.direct_hold891?.active===true;
 const direct=p=>/^direct:/i.test(p?.source_ref||'')&&!p?.details?.archive_id;
 const scopeOk=()=>scope&&B.valid(scope);
 const picked=()=>rows.filter(r=>selected.has(r.id));
 const desc=el('span'),allBtn=button('전체 상품 선택',selectAll);
 const refresh=button('원장 새로고침',()=>show(place,pool,true));
 const more=button('다음 원장 상품 불러오기',()=>fetchRows(false));
 const prev=button('이전',()=>{page--;render();}),next=button('다음',()=>{page++;render();});
 const holdBtn=button('선택 상품 보류 이동',()=>mutate('direct_hold891'));
 const restoreBtn=button('선택 상품 보류 해제',()=>mutate('direct_restore891'));
 const delBtn=button('선택 상품 삭제',()=>mutate('direct_delete891'));
 for(const [k,v] of Object.entries(labels))tabs.append(button(v,()=>{if(k===pool||changing)return;if(place==='catalog'&&k!=='held')B.openPool(k);else show(place,k,true);}));
 const market=el('select');market.setAttribute('aria-label','선택 상품 판매처');for(const n of ['IGDC','쿠팡','당근','G마켓','옥션']){const o=el('option',n);o.value=n;market.append(o);}const register=button('선택 상품 등록 화면 열기',()=>{const chosen=picked();if(!scopeOk()||changing||loading||chosen.length!==1||hold(chosen[0]))return;const p=chosen[0],c=scope,which=market.value;if(which==='IGDC'){if(['draft','withdrawn'].includes(p.status)){if(confirm('선택 상품의 IGDC 등록·편집 화면을 열까요?'))B.edit(p);}else B.detail(p);return;}if(c.country!=='KR')return;regId=p.id;window.DCenterMarket915.open(which);window.DCenterMarket915.show(registration,which,p,()=>scopeOk()&&B.valid(c)&&picked().some(x=>x.id===p.id));});market.addEventListener('change',()=>{registration.replaceChildren();registration.hidden=true;registration.style.display='none';});tools.append(allBtn,delBtn,holdBtn,restoreBtn,refresh,desc,market,register);nav.append(prev,next,more);panel.append(heading,tabs,tools,status,registration,grid,nav);
 function reset(){regId=null;registration.replaceChildren();registration.hidden=true;registration.style.display='none';generation++;rows=[];selected.clear();page=0;after=null;complete=false;loading=false;scope=null;panel.hidden=true;grid.replaceChildren();}
 function render(){
  grid.replaceChildren();const valid=scopeOk(),locked=!valid||loading||changing;
  panel.hidden=!place||!valid;
  const chosen=picked();for(const o of market.options)o.disabled=o.value!=='IGDC'&&scope?.country!=='KR';if(scope?.country!=='KR')market.value='IGDC';register.disabled=locked||chosen.length!==1||chosen.some(hold);market.disabled=locked||pool==='held';if(chosen.length!==1||chosen[0]?.id!==regId){registration.replaceChildren();registration.hidden=true;registration.style.display='none';}const allSelected=complete&&rows.length>0&&selected.size===rows.length;allBtn.textContent=allSelected?'전체 선택 해제':'전체 상품 선택';allBtn.disabled=locked||(complete&&!rows.length);allBtn.setAttribute('aria-pressed',String(allSelected));
  tabs.hidden=B.hq895===true;refresh.disabled=locked;holdBtn.hidden=pool==='held';restoreBtn.hidden=pool!=='held';holdBtn.disabled=locked||!chosen.length||chosen.some(hold);restoreBtn.disabled=locked||!chosen.length||chosen.some(p=>!hold(p));delBtn.disabled=locked||!chosen.length||chosen.some(p=>!['draft','withdrawn'].includes(p.status)||p.details?.front_board178==='shown');
  desc.textContent='전체 '+rows.length+(complete?'개':'개 조회 중/추가 있음')+' · 선택 '+selected.size+'개';heading.textContent=labels[pool]+' · 상품 목록';
  for(const b of tabs.children)b.disabled=locked;prev.disabled=locked||page===0;next.disabled=locked||(page+1)*PAGE>=rows.length;more.hidden=complete;more.disabled=locked;
  if(!rows.length&&!loading)grid.append(el('p',complete?'등록 상품이 없습니다.':'원장 조회 후 상품을 표시합니다.'));
  for(const p of rows.slice(page*PAGE,(page+1)*PAGE)){
   const card=el('article');card.className='dc891-card';const check=el('input');check.type='checkbox';check.checked=selected.has(p.id);check.disabled=locked;check.setAttribute('aria-label',p.title+' 선택');check.onchange=()=>{if(locked||!scopeOk())return;if(check.checked){selected.add(p.id);}else selected.delete(p.id);render();};
   const lab=el('label','상품 선택 ');lab.append(check);card.append(lab);
   const image=el('img');image.alt='상품 썸네일';image.loading='lazy';image.referrerPolicy='no-referrer';try{const u=new URL(p.image_url);if(u.protocol==='https:'&&!u.username&&!u.password)image.src=u.href;}catch{}image.onerror=()=>{image.removeAttribute('src');image.hidden=true;};
   const view=button('상세 확인',()=>{if(!scopeOk()||changing)return;B.detail(p);});view.className='dc891-link';view.prepend(image);
   card.append(view,el('strong',p.title||'상품명 없음'),el('small',(p.section||'미지정')+' · '+(hold(p)?'보류':({draft:'임시 저장',pending:'승인 대기',approved:'판매 승인',withdrawn:'판매 중지'}[p.status]||p.status))),el('small','판매가 '+Number(p.base||0).toLocaleString('ko-KR')+' / 재고 '+Number(p.stock||0)));
   if(hold(p))card.append(el('small','보류 사유: '+p.details.direct_hold891.reason));
   if(!hold(p)&&['draft','withdrawn'].includes(p.status)){const edit=button('IGDC 상세 편집',()=>{if(scopeOk()&&!changing&&confirm('저장하지 않은 편집 내용은 닫힐 수 있습니다. 상품을 열까요?'))B.edit(p);});edit.disabled=locked;card.append(edit);}
   grid.append(card);
  }
 }
 async function fetchRows(auto=true,finish=false){
  if(loading||changing||!scopeOk()||complete)return;const ticket=generation,c=scope;loading=true;render();
  try{let pages=0;do{
    const queryPool=pool==='held'?'all':pool;
    const q=new URLSearchParams({direct_pool:queryPool,direct_cursor891:'1',...(after?{after891:after}:{})});
    const data=await B.api(null,'?'+q);
    if(ticket!==generation||!B.valid(c))return;
    const list=data.products;if(!Array.isArray(list)||data.country!==c.country||list.length>50||list.some(r=>!direct(r)||r.country!==c.country||!Number.isSafeInteger(r.revision)||rows.some(x=>x.id===r.id)||(queryPool!=='all'&&r.details?.direct_pool888!==queryPool))||!Object.hasOwn(data,'next891'))throw Error('직접 등록 원장 응답 불일치');
    if(data.next891!==null&&(typeof data.next891!=='string'||data.next891===after||list.at(-1)?.id.toLowerCase()!==data.next891))throw Error('원장 조회 위치 오류');
    rows.push(...list.filter(r=>hold(r)===(pool==='held')));after=data.next891;complete=after===null;pages++;
   }while(auto&&!complete&&(finish||pages<10));
   if(complete)rows.sort((a,b)=>String(b.updated_at||'').localeCompare(String(a.updated_at||''))||a.id.localeCompare(b.id));
   status.textContent=complete?'원장 조회 완료 · 선택 후 관리하세요.':'추가 상품이 있습니다. 전체 상품 선택 시 나머지 원장도 조회합니다.';
  }catch(e){if(ticket===generation&&B.valid(c))status.textContent='원장 조회 실패: '+e.message;}
  finally{if(ticket===generation){loading=false;render();}}
 }
 function show(where,which='all',force=false){
  if(changing||!labels[which])return;
  const c=B.context();if(!c){reset();return;}
  if(!force&&place===where&&pool===which&&scopeOk())return;
  reset();place=where;pool=which;scope=c;const host=document.getElementById(where==='editor'?'dc891-editor-anchor':where==='held'?'dc895-held-anchor':'dc891-catalog-anchor');if(!host)return;host.append(panel);render();void fetchRows();
 }
 async function selectAll(){if(!scopeOk()||loading||changing)return;const ticket=generation,c=scope;if(complete&&rows.length&&selected.size===rows.length){selected.clear();render();return;}if(!complete)await fetchRows(true,true);if(ticket!==generation||!B.valid(c)||!complete)return;selected=new Set(rows.map(p=>p.id));render();}
 async function mutate(action){
  if(changing||loading||!scopeOk()||!selected.size)return;const jobs=picked(),c=scope,ticket=generation;
  if(jobs.length!==selected.size)return;
  let reason;if(action==='direct_hold891'){if(jobs.some(hold))return;reason=prompt('보류 사유 (1~500자)');if(reason===null)return;reason=reason.trim();if(!reason||reason.length>500){status.textContent='보류 사유를 입력하세요.';return;}}
  if(action==='direct_restore891'&&jobs.some(p=>!hold(p)))return;
  if(action==='direct_delete891'&&jobs.some(p=>!['draft','withdrawn'].includes(p.status)||p.details?.front_board178==='shown'))return;
  const note=action==='direct_delete891'?'원장에서 완전히 삭제합니다. 주문·문의·PDF 등 연결 기록이 있는 상품은 보호됩니다.':action==='direct_hold891'?'보류 상품 목록으로 이동하고 판매 중지 및 프론트 연결 해제 상태를 저장합니다.':'기존 원장에 임시 저장 상태로 복원합니다. 판매·공개는 자동 승인되지 않습니다.';
  if(!confirm(c.country+' · '+jobs.length+'개 상품 '+note+' 계속할까요?'))return;
  changing=true;render();let done=0,failed=0,first='',changedIds=[];
  for(const p of jobs){
   if(ticket!==generation||!B.valid(c))break;
   try{const result=await B.api({action,id:p.id,revision:p.revision,section:p.section,confirmCountry:c.country,confirmLifecycle:true,...(reason?{reason}:{})});
    if(ticket!==generation||!B.valid(c))break;
    if(action==='direct_delete891'){if(result.id!==p.id||result.country!==c.country||result.deleted!==true)throw Error('삭제 확인 실패');rows=rows.filter(r=>r.id!==p.id);}
    else{if(result.id!==p.id||result.country!==c.country||result.revision!==p.revision+1||hold(result)!==(action==='direct_hold891')||result.status!==(action==='direct_hold891'?'withdrawn':'draft')||result.details?.front_board178!=='hidden')throw Error('변경 확인 실패');rows=rows.filter(r=>r.id!==p.id);}
    done++;changedIds.push(p.id);selected.delete(p.id);
   }catch(e){failed++;if(!first)first=e.message;if(e.http===401||e.http===403||e.http>=500)break;}
  }
  changing=false;if(ticket!==generation||!B.valid(c)){reset();return;}
  page=Math.min(page,Math.max(0,Math.ceil(rows.length/PAGE)-1));render();
  // A failed or ambiguous row remains selected until explicit re-read. Never report it as deleted.
  status.textContent='확인 완료 '+done+'개 · 실패/미확인 '+(jobs.length-done)+'개'+(first?' · '+first:'')+' · 공개 프론트 반영은 기존 배포 절차에서 확인하세요.';
  B.changed(changedIds,place);
 }
 document.addEventListener('dcenter:session-renewed914',()=>{if(!scope||changing)return;const next=B.context();if(!next||next.country!==scope.country||next.epoch!==scope.epoch)return;scope=next;regId=null;render();});
 document.addEventListener('dcenter:scope',()=>{if(scope&&!scopeOk()){reset();place='';}});
 document.addEventListener('dcenter:revoked',()=>{reset();place='';});
 window.DCenterDirect891={show,hide:()=>{if(!changing){reset();place='';}},busy:()=>changing};
})();

