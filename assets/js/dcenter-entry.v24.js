'use strict';
(()=>{
 const link=document.getElementById('igdc-dcenter-entry-v24');if(!link)return;
 let epoch=0,request=null,verified=null,pending=null,lastAttempt=0;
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
 function clearFrame(){const f=main();if(!f)return;try{if(f.contentWindow.location.href==='about:blank'&&!f.__igdcPendingSrc)return;}catch{}f.__igdcPendingSrc='';f.src='about:blank';}
 function apply(replace,keep=false){const v=current();if(!v){if(onAdmin())clearFrame();return false;}const lang=document.documentElement.lang||'ko';
   const q=new URLSearchParams({lang});if(v.kind!=='hq')q.set('manage_country',v.country);
   status('');const target='/admin?'+q;const src=v.kind==='hq'?'/admin.html?'+q:'/distribution-center/index.html?'+q;
   if(target!==location.pathname+location.search)history[replace?'replaceState':'pushState']({igdcPage:7,lang},'',target);
   if(typeof currentPageIndex!=='undefined')currentPageIndex=7;
   if(keep&&v.kind==='hq'){try{const u=new URL(main().contentWindow.location.href);if(u.origin===location.origin&&u.pathname!=='/distribution-center/index.html')return true;}catch{}}
   if(keep&&v.kind!=='hq'){try{const u=new URL(main().contentWindow.location.href);if(u.pathname==='/distribution-center/index.html'&&u.searchParams.get('manage_country')===v.country&&u.searchParams.get('lang')===lang)return true;}catch{}}
   window.restoreFrameWithoutHistory?.(src);return true;
 }
 async function refresh(force=false){const t=token(),prior=current();if(!t){epoch++;request?.abort();request=null;verified=null;hide();if(onAdmin()){clearFrame();status('관리자 로그인이 필요합니다.');}return;}
   if(request&&pending===t)return;
   if(!force&&prior&&Date.now()-lastAttempt<15000)return;
   const n=++epoch;request?.abort();request=new AbortController();const ctl=request;pending=t;lastAttempt=Date.now();
   if(!prior){verified=null;hide();if(onAdmin()){clearFrame();status('관리 작업창 불러오는 중…');}}
   const timer=setTimeout(()=>ctl.abort(),16000);
   try{const r=await fetch('/.netlify/functions/distribution-center-grants?action=access',{headers:{Authorization:'Bearer '+t},cache:'no-store',signal:ctl.signal});
     if(n!==epoch||token()!==t)return;
     // A temporary service/network failure is not a role revocation. Keep only
     // the current still-valid verified session; all private APIs recheck it.
     if(!r.ok&&r.status!==401&&r.status!==403&&current()){status('관리 권한 재확인 지연 · 잠시 후 다시 확인합니다.');return;}
     const d=r.ok?route(await r.json()):null;if(n!==epoch||token()!==t)return;
     if(!d){verified=null;hide();if(onAdmin()){clearFrame();status(r.status===401||r.status===403?'승인된 관리자 권한이 없습니다.':'회원 인증 서비스 응답 오류 · 다시 로그인하거나 새로고침해 주세요.');}return;}
     verified={...d,token:t,until:Date.now()+90000};show(verified);if(onAdmin())apply(true,prior?.kind===d.kind&&prior?.country===d.country);
   }catch{if(n===epoch&&token()===t){if(current()){status('관리 권한 재확인 지연 · 잠시 후 다시 확인합니다.');return;}verified=null;hide();if(onAdmin()){clearFrame();status('회원 인증 서비스 연결 지연 · 새로고침해 주세요.');}}}
   finally{clearTimeout(timer);if(request===ctl){request=null;pending=null;}}
 }
 window.IGDCAdminEntry716={role:()=>current()?.kind||null,headquartersSession(frame,t){const v=current();if(!v||v.kind!=='hq'||!v.session||v.token!==t||main()?.contentWindow!==frame)return null;return {ok:true,session:{...v.session,roles:[...v.session.roles]}};},centerSession(frame,t,country){const v=current();return !!(v&&v.kind!=='hq'&&v.token===t&&v.country===country&&main()?.contentWindow===frame)?{country:v.country,role:v.role}:null;},open(replace=false){if(current())return apply(replace);if(!onAdmin())history[replace?'replaceState':'pushState']({igdcPage:7,lang:document.documentElement.lang||'ko'},'', '/admin?lang='+encodeURIComponent(document.documentElement.lang||'ko'));clearFrame();void refresh(true);return false;}};
 link.addEventListener('click',e=>{if(e.button===0&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey){e.preventDefault();window.IGDCAdminEntry716.open(false);}});
 // Never leave an already-rendered HQ workspace visible after an account change.
 for(const event of ['osauth:ready','osauth:done','igdc:member-auth-ready','igdc:auth-storage-ready','igdc:session-refresh-complete'])document.addEventListener(event,()=>refresh());
 for(const event of ['pageshow','storage','focus'])window.addEventListener(event,()=>refresh());
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
 setInterval(()=>{if(verified&&(verified.token!==token()||Date.now()>=verified.until)){verified=null;hide();if(onAdmin())clearFrame();void refresh(true);}},1000);
 // 875: a background tab is not logout; renew the read-only grant while the token remains present.
 setInterval(()=>{if(onAdmin()||!document.hidden)refresh(true);},45000);void refresh(true);
})();
