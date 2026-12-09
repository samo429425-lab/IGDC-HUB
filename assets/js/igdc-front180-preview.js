/* Authenticated nationwide placement view; no change to public IP routing or actual checkout. */
(function(){'use strict';
 const pages={'/home.html':['홈','front.snapshot.json'],'/distributionhub.html':['유통','distribution.snapshot.json'],'/networkhub.html':['네트워크','networkhub-snapshot.json'],'/socialnetwork.html':['소셜 상품','social.snapshot.json'],'/tour.html':['투어','tour-snapshot.json']};
 const here=pages[location.pathname],params=new URLSearchParams(location.search),country=params.get('igdc_front180');
 if(!here||params.getAll('igdc_front180').length!==1||! /^[A-Z]{2}$/.test(country||'')||country==='KP')return;
 const root=document.documentElement;root.setAttribute('data-igdc-front180',country);
 const originalFetch=window.fetch.bind(window),token=()=>window.IGDCMemberAuth?.getIdToken?.()||'',initialToken=token();
 let failed=false,ready=false,bar,statusNode,verifying=false,lastMessage='';
 const api='/distribution-center/front179-snapshot/';
 const returnURL='/distribution-center/?manage_country='+encodeURIComponent(country);
 const make=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
 function show(text,ok=false){if(failed&&ok)return;ready=ok;lastMessage=text;root.toggleAttribute('data-igdc-front180-ready',ok);if(statusNode)statusNode.textContent=text;}
 function stop(text){failed=true;show(text);}
 function mount(){if(bar)return;bar=make('aside');bar.id='igdc-front180-bar';bar.setAttribute('role','region');bar.setAttribute('aria-label','관리자 국가 미리보기');statusNode=make('strong',lastMessage||(failed?'관리자 인증 또는 국가 데이터 확인 필요':ready?'관리 국가 '+country+' · 전국 상품 배치 열람 전용':'관리 국가 '+country+' · 공개 상품 검증 중'));statusNode.setAttribute('role','status');bar.append(statusNode);for(const [path,[name]] of Object.entries(pages)){const a=make('a',name);a.href=path+'?igdc_front180='+country;bar.append(a);}const back=make('a','유통센터 돌아가기');back.href=returnURL;bar.append(back);document.body.append(bar);}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
 const valid=()=>!failed&&!!initialToken&&token()===initialToken;
 const headers=()=>({Authorization:'Bearer '+initialToken,'X-DCenter-Country':country});
 // Do not reuse or write the public Distribution instant-render cache in this tab's preview.
 try{const proto=Storage.prototype;for(const method of ['getItem','setItem','removeItem']){const original=proto[method];proto[method]=function(k,...args){if(typeof k==='string'&&k.startsWith('igdc:distribution:instant-render:v6:'))return method==='getItem'?null:undefined;return original.call(this,k,...args);};}}catch{stop('공개 캐시 분리 실패 · 미리보기 중단');}
 // Existing commercial front loaders request these exact files; the selected market is authorized on the server for EVERY read.
 const files=new Set(Object.values(pages).map(x=>x[1]));
 const allowedViews={'front.snapshot.json':['front'],'distribution.snapshot.json':['initial','cards'],'networkhub-snapshot.json':['front'],'tour-snapshot.json':['front'],'social.snapshot.json':['right-panel']};
 const denied=(code=403)=>new Response(JSON.stringify({error:'관리자 미리보기 범위 밖 요청'}),{status:code,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
 window.fetch=async function(input,init){
  let u;try{u=new URL(input instanceof Request?input.url:input,location.href);}catch{return originalFetch(input,init);}
  const method=String(init?.method||(input instanceof Request?input.method:'GET')).toUpperCase();
  // Placement preview is read-only; no POST/PUT/PATCH/DELETE calls are passed through.
  if(!['GET','HEAD'].includes(method))return denied();
  if(u.origin!==location.origin)return originalFetch(input,init);
  const file=u.pathname.startsWith('/data/')?u.pathname.slice(6):'';
  if(files.has(file)){
   if(!valid()){stop('관리자 인증 필요 · 유통센터에서 다시 연결하세요.');return denied(401);}
   if(file!==here[1]||method!=='GET')return denied();
   const view=u.searchParams.get('view'),target=new URL(api+file,location.origin);
   if(view&&allowedViews[file].includes(view))target.searchParams.set('view',view);
   try{
    const response=await originalFetch(target,{headers:headers(),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!valid()){stop('회원 세션 변경 · 미리보기 중단');return denied(401);}
    if(!response.ok||response.headers.get('X-IGDC-Management-Country')!==country){stop(response.status===401||response.status===403?'해당 국가의 관리자 권한 없음':'해당 국가의 검증된 공개 상품 데이터 미확인');return denied(response.ok?503:response.status);}
    show('관리 국가 '+country+' · 전국 상품 배치 열람 전용 · 일반 IP 및 실제 판매와 별도',true);return response;
   }catch{stop('공개 상품 데이터 조회 실패 · 다시 연결하세요.');return denied(503);}
  }
  // The original IP-based product-detail route must not override a preview card's market.
  if(u.pathname==='/.netlify/functions/igdc-product-route'||u.pathname==='/.netlify/functions/feed'&&u.searchParams.get('page')==='homeproducts')return denied();
  return originalFetch(input,init);
 };
 // No clicks or submissions on the original commerce controls in preview; the toolbar is the only navigation.
 document.addEventListener('click',e=>{if(!bar||!bar.contains(e.target)){e.preventDefault();e.stopImmediatePropagation();}},true);
 document.addEventListener('auxclick',e=>{if(!bar||!bar.contains(e.target)){e.preventDefault();e.stopImmediatePropagation();}},true);
 document.addEventListener('submit',e=>{e.preventDefault();e.stopImmediatePropagation();},true);
 document.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target?.closest?.('a,button,input,select,textarea,[role=button]')&&(!bar||!bar.contains(e.target))){e.preventDefault();e.stopImmediatePropagation();}},true);
 async function verify(){if(failed||verifying)return;if(!valid()){stop('회원 인증 변경 · 유통센터에서 다시 연결하세요.');return;}verifying=true;try{const response=await originalFetch('/.netlify/functions/distribution-center-grants?action=access',{headers:headers(),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});const d=response.ok?await response.json():null;if(!valid()||d?.allowed!==true||d.country!==country||!['manager','director'].includes(d.role)||!Array.isArray(d.countries)||!d.countries.includes(country)||d.headquarters!==true&&(d.countries.length!==1||d.countries[0]!==country))stop('관리자 권한이 변경되었습니다.');}catch{stop('관리자 권한 재검증 실패');}finally{verifying=false;}}
 if(!initialToken)stop('관리자 로그인 필요 · 유통센터에서 다시 연결하세요.');
 for(const name of ['storage','focus','pageshow'])window.addEventListener(name,verify);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)verify();});
 for(const name of ['igdc:member-auth-ready','osauth:done','igdc:session-refresh-complete'])document.addEventListener(name,verify);
 setInterval(()=>{if(!document.hidden)verify();},60000);
 // Never leave a page visible if its original renderer did not request the verified source.
 setTimeout(()=>{if(!ready&&!failed)stop('프론트 상품 연결 확인 실패 · 유통센터에서 다시 조회하세요.');},35000);
})();
