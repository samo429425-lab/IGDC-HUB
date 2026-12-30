'use strict';
(()=>{
 const portals=Object.freeze({
  '쿠팡':{url:'https://wing.coupang.com/',label:'쿠팡 WING 상품 등록 열기',guide:'판매자 로그인 → 상품관리 → 상품 등록'},
  '당근':{url:'https://www.daangn.com/',label:'당근 공식 사이트 열기',guide:'개인 중고거래는 당근 앱 → + 글쓰기 → 내 물건 팔기 · 동네 인증 필요',help:'https://www.daangn.com/wv/faqs/4'},
  'G마켓':{url:'https://www.esmplus.com/',label:'G마켓 상품 등록 열기',guide:'ESM PLUS 로그인 → 상품등록/관리 → 상품등록 → G마켓 선택'},
  '옥션':{url:'https://www.esmplus.com/',label:'옥션 상품 등록 열기',guide:'ESM PLUS 로그인 → 상품등록/관리 → 상품등록 → 옥션 선택'}
 });
 const el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
 function link(channel){const a=el('a');a.target='_blank';a.rel='noopener noreferrer';a.referrerPolicy='no-referrer';a.style.cssText='display:inline-block;padding:9px 12px;border-radius:6px;background:#1e5277;color:#fff;font-weight:700;text-decoration:none';setLink(a,channel);return a;}
 function setLink(a,channel){const p=portals[channel];a.hidden=!p;a.style.display=p?'inline-block':'none';if(p){a.href=p.url;a.textContent=p.label;}else{a.removeAttribute('href');a.textContent='';}}
 function open(channel){const p=portals[channel];if(p)window.open(p.url,'_blank','noopener,noreferrer');}
 function button(t,fn){const b=el('button',t);b.type='button';b.onclick=fn;return b;}
 function copyField(container,label,value,valid){const group=el('div'),i=el('textarea');i.readOnly=true;i.value=String(value??'');i.rows=label==='상품 설명'?4:1;i.style.cssText='width:100%;box-sizing:border-box';const b=button(label+' 복사',async()=>{if(!valid())return;try{await navigator.clipboard.writeText(i.value);b.textContent='복사 완료';}catch{i.focus();i.select();b.textContent='선택됨 · Ctrl+C로 복사';}});group.append(el('strong',label),i,b);container.append(group);}
 function show(host,channel,product,valid,packet=null,business=false){
  if(!valid())return;host.replaceChildren();host.hidden=false;const p=business&&channel==='당근'?{url:'https://business.daangn.com/',label:'당근 비즈프로필 열기',guide:'사업자 판매·홍보는 당근 비즈프로필의 승인된 기능을 이용하세요. 개인 중고거래 등록과 다릅니다.'}:portals[channel],data=packet?.product||product;
  host.style.cssText='padding:14px;margin:10px 0;border:1px solid #7590a5;border-radius:8px;display:block';
  const header=el('div');header.style.cssText='display:flex;gap:8px;align-items:center;flex-wrap:wrap';header.append(el('strong',channel+' · 상품 등록 자료'),button('닫기',()=>{host.replaceChildren();host.hidden=true;host.style.display='none';}));host.append(header);
  if(p){const a=link(channel);a.href=p.url;a.textContent=p.label;a.addEventListener('click',e=>{if(!valid())e.preventDefault()});host.append(a,el('p',p.guide));if(p.help){const help=el('a','당근 공식 판매글 작성 안내');help.href=p.help;help.target='_blank';help.rel='noopener noreferrer';host.append(help);}}
  else host.append(el('p','기타 판매처는 공식 등록 주소를 별도로 확인하세요.'));
  host.append(el('p','저장된 상품 자료를 복사하거나 사진을 열어 공식 등록 화면에 입력하세요. 실제 게시·등록은 아직 확인되지 않았습니다.'));
  const override=product?.details?.channels?.[channel]||{};
  copyField(host,'상품명',(!packet&&override.title)||data.title||'',valid);copyField(host,'상품 설명',(!packet&&override.description)||data.description||'',valid);
  if(packet&&Number.isFinite(data.price))copyField(host,'판매가격 (원)',data.price,valid);
  else {const base=override.base??data.base;copyField(host,'원장 판매가 (세전, 원)',base??'',valid);host.append(el('small','실제 등록 가격 및 세금·수수료는 판매처에서 확인하세요.'));}
  copyField(host,'재고',data.stock??'',valid);
  const imgs=[data.image_url,...(Array.isArray(data.images)?data.images:Array.isArray(data.details?.images)?data.details.images:[])];const urls=[...new Set(imgs.filter(x=>typeof x==='string'))];
  const media=el('div');media.style.cssText='display:flex;gap:8px;flex-wrap:wrap';for(const raw of urls){try{const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password)continue;const a=el('a');a.href=u.href;a.rel='noopener noreferrer';a.target='_blank';a.referrerPolicy='no-referrer';a.title='사진 원본 열기';a.addEventListener('click',e=>{if(!valid())e.preventDefault()});const im=el('img');im.src=u.href;im.alt='상품 사진 원본 열기';im.referrerPolicy='no-referrer';im.style.cssText='width:90px;height:90px;object-fit:contain';a.append(im);media.append(a);}catch{}}
  if(media.children.length)host.append(el('strong','상품 사진 · 클릭하여 원본 열기'),media);
  if(packet)host.append(button('등록 자료 JSON 저장',()=>{if(!valid())return;const u=URL.createObjectURL(new Blob([JSON.stringify(packet,null,2)],{type:'application/json'}));const a=el('a');a.href=u;a.download='IGDC_외부판매_등록자료_'+packet.ledger_id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}));
  host.scrollIntoView({block:'nearest',behavior:'instant'});
 }
 window.DCenterMarket915=Object.freeze({link,setLink,open,show,channels:Object.freeze(Object.keys(portals))});
})();
