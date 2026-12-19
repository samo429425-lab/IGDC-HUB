'use strict';
window.DCenterAuthReady=window.DCenterLocal?Promise.resolve():new Promise((resolve,reject)=>{
 try{if(window.parent!==window&&window.parent.location.origin===location.origin&&(window.parent.document.getElementById('mainFrame')?.contentWindow===window||(/^\/commerce-country-control(?:\.html)?\/?$/.test(window.parent.location.pathname)&&window.parent.document.getElementById('hq-center-ledger-frame236')?.contentWindow===window))){
   const parentAuth=()=>window.parent.IGDCMemberAuth;
   const hqFrame=window.parent.document.getElementById('hq-center-ledger-frame236')?.contentWindow===window;
   // HQ child frames must use the parent's frame+country+session-bound token bridge.
   // The general member token is not a safe substitute after a country switch or stale parent load.
   window.IGDCMemberAuth={getIdToken:()=>{try{if(!hqFrame)return parentAuth()?.getIdToken?.()||null;const bridge=window.parent.IGDCHqLedgerToken245;return typeof bridge==='function'?bridge(window)||null:null;}catch{return null;}}};
   const events=['osauth:ready','osauth:done','igdc:member-auth-ready','igdc:auth-storage-ready','igdc:session-refresh-complete'];
   const relay=()=>document.dispatchEvent(new Event('dcenter:parent-auth'));
   for(const event of events)window.parent.document.addEventListener(event,relay);
   window.addEventListener('pagehide',()=>{for(const event of events)window.parent.document.removeEventListener(event,relay);},{once:true});
   resolve();return;
 }}catch{}
 const s=document.createElement('script');s.src='/assets/js/igdc-member-auth.js';s.onload=resolve;s.onerror=()=>reject(Error('IGDC 회원 인증 파일 연결 실패'));document.head.append(s);
});
