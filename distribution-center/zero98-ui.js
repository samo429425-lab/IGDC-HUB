'use strict';(()=>{
 const root=document.getElementById('dc98-checkout');if(!root)return;
 const status=document.getElementById('dc98-state'),button=document.getElementById('dc98-check'),link=document.getElementById('dc98-link');
 const q=new URLSearchParams(location.search),id=q.get('id')||'';let timer,epoch=0;
 const reset=()=>{clearTimeout(timer);link.hidden=true;link.removeAttribute('href');};
 async function check(){const n=++epoch;reset();button.disabled=true;status.textContent='공급처 구매 조건 확인 중';try{
  const r=await fetch('/.netlify/functions/distribution-center-zero-checkout?'+new URLSearchParams({country:'KR',product:id}),{cache:'no-store',signal:AbortSignal.timeout(12000)}),d=await r.json();if(n!==epoch)return;
  if(!r.ok||d?.schema!=='igdc.zero98/1'||d.country!=='KR'||d.status!=='partner_checkout_configured'||d.external_checkout_available!==true||d.automatic_flow_configured!==true||d.live_execution!==false||d.platform_funding_allowed!==false||d.payment_allowed!==false||d.payout_allowed!==false||d.order_allowed!==false||d.dispatch_allowed!==false){status.textContent='무자금 구매 가능 조건 미확인 · 실제 결제 불가';return;}
  const u=new URL(d.checkout_url),expiry=Date.parse(d.expires_at),remaining=expiry-Date.now();if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||u.search||!Number.isFinite(remaining)||remaining<=0||remaining>900000||!Number.isSafeInteger(d.gross)||d.gross<=0||d.currency!=='KRW'||typeof d.merchant_name!=='string'||typeof d.merchant_notice!=='string')throw Error();
  status.textContent=`1개 기준 ${d.gross.toLocaleString('ko-KR')}원 (배송비 포함) · 결제 및 판매 담당: ${d.merchant_name} · ${d.merchant_notice}. 외부 결제 페이지에서 최종 가격·수량·배송·환불 조건을 반드시 확인하세요. 공급 파트너가 결제·공급대금·직접 배송을 처리합니다. 실제 지급과 발주 완료는 별도 확인이 필요합니다. IGDC 장바구니와는 연결되지 않습니다.`;
  link.href=u.href;link.hidden=false;timer=setTimeout(()=>{reset();status.textContent='구매 조건 확인 시간이 만료되었습니다. 다시 확인하세요.';},remaining);
 }catch{if(n===epoch)status.textContent='구매 조건을 확인하지 못했습니다. 실제 결제 불가';}finally{if(n===epoch)button.disabled=false;}}
 button.onclick=check;
 link.addEventListener('click',e=>{if(link.hidden||!link.hasAttribute('href'))e.preventDefault();});
 if(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)&&(q.get('country')===null||q.get('country')==='KR')){button.disabled=false;}else{status.textContent='한국 상품에서만 이용할 수 있습니다.';button.disabled=true;}
})();
