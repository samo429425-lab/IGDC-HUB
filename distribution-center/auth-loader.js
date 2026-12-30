'use strict';
window.DCenterAuthReady=window.DCenterLocal?Promise.resolve():new Promise((resolve,reject)=>{
 try{if(window.parent!==window&&window.parent.location.origin===location.origin&&(window.parent.document.getElementById('mainFrame')?.contentWindow===window||(/^\/commerce-country-control(?:\.html)?\/?$/.test(window.parent.location.pathname)&&['hq-center-ledger-frame236','hq-board-frame773','hq-direct-frame913'].some(id=>window.parent.document.getElementById(id)?.contentWindow===window)))){
   const parentAuth=()=>window.parent.IGDCMemberAuth;
   const hqFrame=['hq-center-ledger-frame236','hq-board-frame773','hq-direct-frame913'].some(id=>window.parent.document.getElementById(id)?.contentWindow===window);
   // HQ child frames must use the parent's frame+country+session-bound token bridge.
   // The general member token is not a safe substitute after a country switch or stale parent load.
   window.IGDCMemberAuth={getIdToken:()=>{try{if(!hqFrame)return parentAuth()?.getIdToken?.()||null;const bridge=window.parent.IGDCHqLedgerToken245;return typeof bridge==='function'?bridge(window)||null:null;}catch{return null;}}};
   window.DCenterParentSession728=()=>{try{const token=window.IGDCMemberAuth.getIdToken();if(!token)return false;if(hqFrame)return window.parent.IGDCHqLedgerToken245?.(window)===token;const country=new URLSearchParams(location.search).get('manage_country');return !!window.parent.IGDCAdminEntry716?.centerSession?.(window,token,country);}catch{return false;}};
   if(window.DCenterParentSession728()){for(const id of ['login','dc-reconnect','dc-default-reconnect']){const el=document.getElementById?.(id);if(el)el.hidden=true;}const notice=document.getElementById?.('notice'),identity=document.getElementById?.('identity');if(notice)notice.textContent='상품 원장 불러오는 중…';if(identity)identity.textContent='관리 세션 연결됨';}
   const events=['osauth:ready','osauth:done','igdc:member-auth-ready','igdc:auth-storage-ready','igdc:session-refresh-complete','igdc:admin-session914','igdc:hq-token-rebound914'];
   window.DCenterParentRenewing914=()=>{try{return hqFrame?window.parent.IGDCHqRenewing914?.(window)===true:window.parent.IGDCAdminEntry716?.renewing914?.(window)===true;}catch{return false;}};
   let lastToken=window.IGDCMemberAuth.getIdToken();const relay=()=>{const next=window.IGDCMemberAuth.getIdToken();if(next===lastToken)return;lastToken=next;document.dispatchEvent(new Event('dcenter:parent-auth'));};
   for(const event of events)window.parent.document.addEventListener(event,relay);
   window.addEventListener('pagehide',()=>{for(const event of events)window.parent.document.removeEventListener(event,relay);},{once:true});
   resolve();return;
 }}catch{}
 const s=document.createElement('script');s.src='/assets/js/igdc-member-auth.js';s.onload=resolve;s.onerror=()=>reject(Error('IGDC 회원 인증 파일 연결 실패'));document.head.append(s);
});
