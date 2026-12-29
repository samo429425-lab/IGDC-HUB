'use strict';
(()=>{
 const $=id=>document.getElementById(id),form=$('form'),f=form.elements,flag=$('dc30-direct-status');
 const brand=f.brand,supplier=f.supplier,brandLabel=brand.closest('label'),supplierLabel=supplier.closest('label');
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const select=(id,label)=>{const l=el('label',label),s=el('select');s.id=id;l.append(s);return [l,s];};
 const [brandBox,brands]=select('dc910-brand','브랜드 / 제조사 선택');
 const [supplierBox,types]=select('dc910-supplier','공급 유형');
 brandLabel.before(brandBox);supplierLabel.before(supplierBox);
 brandLabel.firstChild.textContent='브랜드 / 제조사 직접 입력';supplierLabel.firstChild.textContent='공급업체명 (선택)';
 brand.placeholder='기타 제조사명 직접 입력';supplier.placeholder='업체명 또는 공급처명';
 for(const [v,t] of [['','미지정'],['personal','개인 · 본인 보유 상품'],['business','기업 · 사업자'],['other','기타 · 직접 입력']])types.add(new Option(t,v));
 const active=()=>!flag.hidden, country=()=>window.DCenterFrontAccess?.country||$('scope-country')?.value||'';
 const global=['삼성전자','LG전자','Apple','Sony','Panasonic','Nike','adidas','New Balance','PUMA','L’Oréal','Shiseido','Nestlé','IKEA'];
 function populate(){
  const old=brand.value,cc=country();let rows=[];try{rows=window.DCenter105Sources?.()||[];}catch{}const all=rows.filter(x=>['brand','manufacturer'].includes(x.type)&&typeof x.name==='string'&&x.name.length<=150);
  const G=window.DCenter103Group,group=G?.fromSection?.(f.section?.value);const relevant=x=>{try{return !!group&&G.sourceMatch(group,x);}catch{return false;}};const local=all.filter(x=>x.origin===cc).sort((a,b)=>Number(relevant(b))-Number(relevant(a))).map(x=>x.name);
  const common=global.map(x=>cc==='KR'?x:({'삼성전자':'Samsung','LG전자':'LG Electronics'}[x]||x));
  const rest=all.filter(x=>x.origin!==cc).sort((a,b)=>Number(relevant(b))-Number(relevant(a))).map(x=>x.name);
  const names=[...new Set([...local,...common,...rest])];
  brands.replaceChildren(new Option('선택 안 함',''),new Option('브랜드 없음','__none'),new Option('기타 · 직접 입력','__other'));
  for(const n of names)if(n&&!n.startsWith('__'))brands.add(new Option(n,n));
  const known=names.includes(old);brands.value=old==='브랜드 없음'?'__none':known?old:old?'__other':'';
  brandLabel.hidden=active()&&brands.value!=='__other';
 }
 function showType(){supplierLabel.hidden=active()&&types.value==='personal';supplier.placeholder=types.value==='business'?'기업 또는 사업자명': '공급처명 (선택)';}
 brands.onchange=()=>{if(!active())return;brandLabel.hidden=brands.value!=='__other';if(brands.value==='__other'){brand.value='';brand.focus();}else brand.value=brands.value==='__none'?'브랜드 없음':brands.value;brand.dispatchEvent(new Event('input',{bubbles:true}));};
 types.onchange=()=>{if(!active())return;if(types.value==='personal')supplier.value='본인 보유 상품';else if(supplier.value==='본인 보유 상품')supplier.value='';showType();if(types.value==='business'||types.value==='other')supplier.focus();};
 let previous=false;
 function sync(){const on=active();brandBox.hidden=supplierBox.hidden=!on;$('dc58-return').hidden=on;brandLabel.hidden=false;supplierLabel.hidden=false;
  if(on){populate();showType();}else{brandLabel.firstChild.textContent='브랜드 / 제조사';supplierLabel.firstChild.textContent='공급업체';}
  if(on){brandLabel.firstChild.textContent='브랜드 / 제조사 직접 입력';supplierLabel.firstChild.textContent='공급업체명 (선택)';}
  if(on!==previous){const advanced=$('dc910-photo-advanced');if(advanced)advanced.open=!on;const drop=$('dc910-legacy-drop');if(drop){drop.open=!on;drop.querySelector('summary').textContent=on?'선택 사항 · 비공개 PDF 첨부 (2MB 이하)':'사진·영상 파일 끌어다 놓기 / PDF 첨부';}previous=on;}
 }
 function load(p){types.value=p?.details?.supplier_type910||((p?.supplier==='본인 보유 상품')?'personal':'');sync();}
 form.addEventListener('reset',()=>{types.value='';queueMicrotask(()=>{if(active()&&!supplier.value){types.value='personal';supplier.value='본인 보유 상품';}sync();});});
 f.section?.addEventListener('change',()=>{if(active()&&brands.value!=='__other')populate();});window.addEventListener('dcenter-editor-loaded',e=>load(e.detail));document.addEventListener('dcenter:scope',sync);
 new MutationObserver(()=>{if(active()&&!previous&&!supplier.value&&!types.value){types.value='personal';supplier.value='본인 보유 상품';}sync();}).observe(flag,{attributes:true,attributeFilter:['hidden']});
 window.DCenterEntry910={supplierType:()=>active()?types.value:undefined,validate(){if(!active())return;if(!f.title.value.trim())throw Error('상품명을 입력하세요.');if(brands.value==='__other'&&!brand.value.trim())throw Error('기타 브랜드 / 제조사명을 입력하세요.');if(types.value==='business'&&!supplier.value.trim())throw Error('기업 또는 사업자명을 입력하세요.');}};
 sync();
})();
