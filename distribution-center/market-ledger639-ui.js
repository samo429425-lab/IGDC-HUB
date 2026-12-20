'use strict';
// Admin only. Reads public web observations; does not change original, registered or published price.
(function(root){
 const money=v=>Number.isFinite(v)?Math.round(v).toLocaleString('ko-KR')+'원':'미확인';
 function trend(days){const byUrl=new Map();for(const d of (Array.isArray(days)?days:[]).slice().sort((a,b)=>String(a.day).localeCompare(String(b.day))))for(const o of d.observations||[]){if(o.identity!=='web_exact_candidate_reference'||o.currency!=='KRW'||!Number.isFinite(o.price)||o.price<=0||!o.url)continue;const list=byUrl.get(o.url)||[];if(!list.some(x=>x.day===d.day))list.push({...o,day:d.day});byUrl.set(o.url,list);}
 return [...byUrl.values()].map(list=>({current:list.at(-1),previous:list.length>1?list.at(-2):null,change:list.length>1?list.at(-1).price-list.at(-2).price:null,series:list})).sort((a,b)=>a.current.price-b.current.price);}
 const api={trend};if(typeof module==='object'&&module.exports){module.exports=api;return;}
 const el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;},button=(text,fn)=>{const b=el('button',text);b.type='button';b.onclick=fn;return b;};
 let closeCurrent=null;
 api.close=()=>closeCurrent?.();
 api.open=({product,country,owner,active,lookup,stored={},consumer})=>{
  if(country!=='KR'||!owner||!active()||!product?.title)return false;api.close();
  const d=el('dialog');d.className='dc639-ledger-detail';d.setAttribute('aria-label','관리자 상품 상세 · 시장 가격 비교');document.body.append(d);let closed=false,working=false,controller=null,history=[],latest=null;
  function close(){if(closed)return;closed=true;controller?.abort();d.remove();closeCurrent=null;}closeCurrent=close;
  const valid=()=>!closed&&active();d.addEventListener('cancel',e=>{e.preventDefault();close();});
  const header=el('header');header.append(el('h2','관리자 상품 상세 · 시장 가격 비교'),button('목록으로 돌아가기',close));
  const info=el('div'),img=root.DCenterReview632?.url(product.image_url);if(img){const photo=el('img');photo.src=img;photo.alt=product.title;photo.referrerPolicy='no-referrer';info.append(photo);}info.append(el('h3',product.title),el('p','브랜드 '+(product.brand||'미확인')+' · 모델 '+(product.model||'미확인')),el('p','원장 매입가 '+money(stored.cost)+' · 현재 등록/검토 판매가 '+money(stored.sale)+' · 저장 시장 확인가 '+money(stored.market)+(stored.date?' ('+stored.date+')':'')));
  const status=el('p');status.setAttribute('role','status');const table=el('div'),controls=el('div');controls.className='toolbar';
  const show=button('최근 7일 시장자료 불러오기',()=>load(false)),refresh=button('현재 시장 조사 (당일 자료 재사용)',()=>load(true));controls.append(show,refresh);
  if(typeof consumer==='function')controls.append(button('기존 상품 상세 보기',()=>{if(!valid())return close();close();consumer();}));
  const payload={title:product.title,brand:product.brand||'',model:product.model||'',identity_conflict:product.identity_conflict===true};
  function render(){if(!valid())return close();show.disabled=refresh.disabled=working;table.replaceChildren();const entries=trend(history);if(!entries.length)table.append(el('p','같은 상품의 공개 시장 자료가 아직 없습니다. 시장 조사는 관리자 요청 시에만 외부 API를 사용합니다.'));
   else{const t=el('table'),h=el('tr');for(const x of ['시중 판매처·출처','이전 표시가','최근 표시가','변동'])h.append(el('th',x));t.append(h);
    for(const x of entries){const tr=el('tr'),c=el('td'),u=root.DCenterReview632?.url(x.current.url);if(u){const a=el('a',new URL(u).hostname+' · '+x.current.title);a.href=u;a.target='_blank';a.rel='noopener noreferrer';c.append(a);}else c.append(el('span',x.current.title));tr.append(c,el('td',x.previous?money(x.previous.price)+' ('+x.previous.day+')':'비교 이력 없음'),el('td',money(x.current.price)+' ('+x.current.day+')'),el('td',x.change===null?'미확인':(x.change>0?'+':'')+money(x.change)));t.append(tr);}table.append(t);}
   const similar=(latest?.observations||history[0]?.observations||[]).filter(o=>o.identity==='similar_family_reference');if(similar.length){table.append(el('h3','유사 상품 · 비교 제외'));for(const x of similar){const line=el('p',x.title+' · '+money(x.price));const u=root.DCenterReview632?.url(x.url);if(u){const a=el('a',' 원문');a.href=u;a.target='_blank';a.rel='noopener noreferrer';line.append(a);}table.append(line);}}
   table.append(el('p','변동은 동일 상품 후보의 같은 출처 공개 표시가 기록끼리 비교합니다. 결제가·배송·할인·수량·옵션은 원문 확인이 필요합니다. 원장 가격과 소비자 판매가는 자동 변경하지 않습니다.'));
  }
  async function load(paid){if(working||!valid())return;working=true;controller=new AbortController();const timer=setTimeout(()=>controller.abort(),30000);status.textContent=paid?'시장 조사 중':'기존 시장 자료 조회 중';render();try{if(paid){const out=await lookup({action:'research',product:payload},controller.signal);if(!valid())return close();if(out.country!=='KR'||out.read_only!==true)throw Error('응답 범위 불일치');latest=out;status.textContent='시장 조사 · '+out.state;}
    const out=await lookup({action:'history',product:payload},controller.signal);if(!valid())return close();if(out.country!=='KR'||out.read_only!==true)throw Error('이력 응답 범위 불일치');history=Array.isArray(out.days)?out.days:[];if(!paid)status.textContent='저장 시장 자료 '+history.length+'일 · '+out.state;
   }catch(e){if(valid())status.textContent='조회 확인 필요 · '+e.message;}finally{clearTimeout(timer);working=false;if(valid())render();}}
  d.append(header,info,controls,status,table);d.showModal();render();void load(false);return true;
 };
 root.DCenterLedgerMarket639=api;
 for(const e of ['dcenter:scope','dcenter:revoked'])document.addEventListener(e,()=>api.close());
})(typeof window==='undefined'?globalThis:window);
