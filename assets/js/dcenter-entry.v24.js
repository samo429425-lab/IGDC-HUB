'use strict';
(()=>{
 const link=document.getElementById('igdc-dcenter-entry-v24');if(!link)return;
 let epoch=0,request=null,verified=null,pending=null,lastAttempt=0,heldSince=0,lockedFrame=null,previousVisibility="";
 const token=()=>window.IGDCMemberAuth?.getIdToken?.()||null;
 const onAdmin=()=>['/admin','/distribution-center-console'].includes(location.pathname.replace(/\/$/,''));
 const current=()=>verified&&verified.token===token()&&Date.now()<verified.until?verified:null;
 const main=()=>document.getElementById('mainFrame');
 function route(d){if(d?.allowed!==true||!Array.isArray(d.countries)||!d.countries.includes(d.country)||!/^[A-Z]{2}$/.test(d.country))return null;
   if(d.headquarters===true){const session=d.session;const valid=session?.authenticated===true&&session.headquarters===true&&typeof session.memberId==='string'&&!!session.memberId&&Array.isArray(session.roles)&&session.roles.length===1&&session.roles[0]===(d.owner===true?'owner':'admin')&&session.write===true;return {kind:'hq',country:d.country,session:valid?{...session,roles:[...session.roles]}:null};}
   if(['manager','director'].includes(d.role)&&d.headquarters===false&&d.countries.length===1)return {kind:'center',country:d.country,role:d.role};
   // Existing individual sellers keep their scoped direct workspace; never an HQ view.
   if(d.role==='seller'&&d.headquarters===false)return {kind:'seller',country:d.country,role:d.role};
   return null;
 }
 function hide(){link.hidden=true;link.style.display='none';link.setAttribute('aria-hidden','true');}
 function show(v){link.hidden=false;link.style.removeProperty('display');link.setAttribute('aria-hidden','false');link.href='/admin?lang='+encodeURIComponent(document.documentElement.lang||'ko');}
 function status(message){const e=document.getElementById('igdc-admin-entry-status716');if(e){e.hidden=!message;e.textContent=message||'';}}
 // 914: suspend private content during renewal without navigating away.
 function signal(){document.dispatchEvent(new Event('igdc:admin-session914'));}
 function canHold(){return !!verified&&!!main()&&onAdmin()&&(!heldSince||Date.now()-heldSince<90000)&&(!!token()||window.__IGDC_AUTH_RESTORE_PENDING__===true);}
 function lock(){const first=!heldSince;if(first)heldSince=Date.now();const f=main();if(f&&lockedFrame!==f){lockedFrame=f;previousVisibility=f.style.visibility;f.style.visibility='hidden';f.inert=true;}if(first)signal();}
 function unlock(){if(lockedFrame){lockedFrame.style.visibility=previousVisibility;lockedFrame.inert=false;lockedFrame=null;}heldSince=0;signal();}
 function principal(d,t){if(d.kind==='hq')return d.session?.memberId||null;try{const p=JSON.parse(atob(t.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));return p.iss&&p.sub?JSON.stringify([p.iss,p.sub]):null;}catch{return null;}}
 function sameGrant(a,b){return !!a&&!!b&&!!a.principal&&a.principal===b.principal&&a.kind===b.kind&&(a.kind==='hq'?a.session?.roles?.join()===b.session?.roles?.join():a.country===b.country&&a.role===b.role);}
 function revoke(message){verified=null;hide();if(onAdmin()){clearFrame();status(message);}unlock();}
 function clearFrame(){const f=main();if(!f)return;try{if(f.contentWindow.location.href==='about:blank'&&!f.__igdcPendingSrc)return;}catch{}try{f.contentWindow.document.documentElement.style.visibility='hidden';}catch{}f.__igdcPendingSrc='';f.src='about:blank';}
 function apply(replace,keep=false,forceNew=false){const v=current();if(!v){if(onAdmin())clearFrame();return false;}const lang=document.documentElement.lang||'ko';
   const q=new URLSearchParams({lang});if(v.kind!=='hq')q.set('manage_country',v.country);
   status('');const target='/admin?'+q;const src=v.kind==='hq'?'/admin.html?'+q:'/distribution-center/index.html?'+q;
   if(target!==location.pathname+location.search)history[replace?'replaceState':'pushState']({igdcPage:7,lang},'',target);
   if(typeof currentPageIndex!=='undefined')currentPageIndex=7;
   if(keep&&v.kind==='hq'){try{const u=new URL(main().contentWindow.location.href);if(u.origin===location.origin&&u.pathname!=='/distribution-center/index.html'&&u.href!=='about:blank')return true;}catch{}}
   if(keep&&v.kind!=='hq'){try{const u=new URL(main().contentWindow.location.href);if(u.pathname==='/distribution-center/index.html'&&u.searchParams.get('manage_country')===v.country&&u.searchParams.get('lang')===lang)return true;}catch{}}
   if(forceNew&&main()){main().__igdcPendingSrc='';main().src=src;}else window.restoreFrameWithoutHistory?.(src);return true;
 }
 async function refresh(force=false){
   const t=token(),prior=current(),previous=verified;
   if(!t){epoch++;request?.abort();request=null;pending=null;if(canHold()){lock();status('로그인 자동 갱신 중 · 작업 내용 유지');}else revoke('관리자 로그인이 필요합니다.');return;}
   if(request&&pending===t)return;
   if(!force&&prior&&Date.now()-lastAttempt<15000)return;
   const n=++epoch;request?.abort();request=new AbortController();const ctl=request;pending=t;lastAttempt=Date.now();
   if(!prior){hide();if(canHold()){lock();status('관리 세션 자동 확인 중 · 작업 내용 유지');}else{verified=null;if(onAdmin()){clearFrame();status('관리 작업창 불러오는 중…');}}}
   const timer=setTimeout(()=>ctl.abort(),16000);
   try{
     const r=await fetch('/.netlify/functions/distribution-center-grants?action=access',{headers:{Authorization:'Bearer '+t},cache:'no-store',signal:ctl.signal});
     if(n!==epoch||token()!==t)return;
     if(r.status===401||r.status===403){revoke('승인된 관리자 권한이 없습니다.');return;}
     if(!r.ok)throw Error('temporary access response');
     const d=route(await r.json());if(n!==epoch||token()!==t)return;
     if(!d||d.kind==='hq'&&!d.session){revoke('승인된 관리자 권한이 없습니다.');return;}
     const next={...d,principal:principal(d,t),token:t,until:Date.now()+90000};
     const keep=sameGrant(previous,next)&&!!verified;
     if(!keep&&onAdmin())clearFrame();
     verified=next;show(verified);if(onAdmin())apply(true,keep,!!previous&&!keep);unlock();
   }catch{
     if(n!==epoch||token()!==t)return;
     if(current()){status('관리 권한 재확인 지연 · 잠시 후 다시 확인합니다.');return;}
     if(canHold()){lock();status('관리 세션 연결 지연 · 작업 내용 유지');}
     else revoke('회원 인증 서비스 연결 지연 · 새로고침해 주세요.');
   }finally{clearTimeout(timer);if(request===ctl){request=null;pending=null;}}
 }
 window.IGDCAdminEntry716={role:()=>current()?.kind||null,renewing914(frame){return !current()&&canHold()&&main()?.contentWindow===frame;},headquartersSession(frame,t){const v=current();if(!v||v.kind!=='hq'||!v.session||v.token!==t||main()?.contentWindow!==frame)return null;return {ok:true,session:{...v.session,roles:[...v.session.roles]}};},centerSession(frame,t,country){const v=current();return !!(v&&v.kind!=='hq'&&v.token===t&&v.country===country&&main()?.contentWindow===frame)?{country:v.country,role:v.role}:null;},open(replace=false){if(current())return apply(replace,onAdmin());if(!onAdmin())history[replace?'replaceState':'pushState']({igdcPage:7,lang:document.documentElement.lang||'ko'},'', '/admin?lang='+encodeURIComponent(document.documentElement.lang||'ko'));if(!canHold())clearFrame();void refresh(true);return false;}};
 link.addEventListener('click',e=>{if(e.button===0&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey){e.preventDefault();window.IGDCAdminEntry716.open(false);}});
 // Never leave an already-rendered HQ workspace visible after an account change.
 for(const event of ['osauth:ready','osauth:done','igdc:member-auth-ready','igdc:auth-storage-ready','igdc:session-refresh-complete'])document.addEventListener(event,()=>refresh());
 for(const event of ['pageshow','storage','focus'])window.addEventListener(event,()=>refresh());
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
 setInterval(()=>{if(verified&&!current()){if(!canHold()){epoch++;request?.abort();request=null;pending=null;revoke('관리자 세션 만료 또는 로그아웃');return;}lock();if(!request&&Date.now()-lastAttempt>=3000)void refresh(true);}},1000);
 // 875: a background tab is not logout; renew the read-only grant while the token remains present.
 setInterval(()=>{if(onAdmin()||!document.hidden)refresh(true);},45000);void refresh(true);
})();

