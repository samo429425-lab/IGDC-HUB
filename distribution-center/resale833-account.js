'use strict';
// Explicit on-demand read. Account never stored in URL/localStorage/exports.
(function(root){
 function mount(container,context){
  if(!container||!context)return;
  const box=document.createElement('span');box.className='igdc-resale833-account';box.style.cssText='display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;color:inherit';
  const show=document.createElement('button');show.type='button';show.textContent='IGDC 정산계좌 보기';show.style.cssText='background:#284c77;color:#fff;border:1px solid #76a7cc;border-radius:5px;padding:6px 9px';
  const text=document.createElement('span');text.setAttribute('role','status');
  const copy=document.createElement('button');copy.type='button';copy.textContent='계좌번호 복사';copy.hidden=true;copy.style.cssText='background:#196851;color:#fff;border:1px solid #81bfa9;border-radius:5px;padding:6px 9px';
  let snapshot=null,number=null,ticket=0,timer;
  const clear=()=>{ticket++;snapshot=null;number=null;text.textContent='';copy.hidden=true;show.disabled=false;show.textContent='IGDC 정산계좌 보기';clearTimeout(timer);};
  const valid=c=>{const n=context();return box.isConnected&&c&&n&&c.token===n.token&&c.country===n.country&&c.scope===n.scope&&n.country==='KR'&&!!n.token;};
  show.onclick=async()=>{if(number){clear();return;}const c=context();if(!valid(c)){text.textContent='승인된 한국 관리자 세션 필요';return;}const id=++ticket;show.disabled=true;text.textContent='조회 중…';try{
   const r=await fetch('/.netlify/functions/distribution-center-resale833?action=account&country=KR',{headers:{Authorization:'Bearer '+c.token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
   const d=await r.json();if(id!==ticket)return;if(!valid(c)){clear();return;}
   if(!r.ok||d.status!=='approved_account'||d.country!=='KR'||typeof d.bank!=='string'||typeof d.holder!=='string'||typeof d.number!=='string')throw Error(d.status==='account_not_configured'?'정산계좌 승인 설정 필요':'계좌 조회 또는 권한 확인 실패');
   snapshot=c;number=d.number;text.textContent=d.bank+' · '+d.holder+' · '+number;copy.hidden=false;show.textContent='계좌 닫기';timer=setTimeout(clear,30000);
  }catch(e){if(id===ticket){text.textContent=e.message||'계좌 조회 실패';}}finally{if(id===ticket)show.disabled=false;}};
  copy.onclick=async()=>{if(!number||!valid(snapshot)){clear();return;}const id=ticket;try{await navigator.clipboard.writeText(number);if(id===ticket&&valid(snapshot))text.textContent='계좌번호 복사 완료 · 판매자 정산계좌에만 붙여넣으세요';}catch{if(id===ticket)text.textContent='복사 권한 없음 · 계좌를 닫고 다시 조회하세요';}};
  box.append(show,text,copy);container.append(box);
  // Clear on session revocation, scope change, hiding, or removal; no background requests.
  const watch=new MutationObserver(()=>{if(!box.isConnected){clear();watch.disconnect();for(const ev of events)document.removeEventListener(ev,clear);return;}if(snapshot&&!valid(snapshot))clear();});
  watch.observe(document.documentElement,{attributes:true,attributeFilter:['data-hq-access'],childList:true,subtree:true});
  const events=['dcenter:revoked','dcenter:scope','dcenter:parent-auth','dcenter:management-group','visibilitychange'];for(const ev of events)document.addEventListener(ev,clear);return {clear};
 }
 root.IGDCResale833Account={mount};
})(window);
