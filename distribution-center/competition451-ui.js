'use strict';
// Lazy, read-only operator comparison attached to existing price review. No network or persistent storage.
(function(root){
 const C=root.DCenterCompetition451,E=root.DCenterCompetition454Evidence,X=root.DCenterCompetition455;if(!C||!E||!X)return;
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const money=v=>v==null?'미확인':v.toLocaleString('ko-KR')+'원';
 const names={igdc:'IGDC',themango:'더망고',windly:'윈들리',ownerclan:'오너클랜',other:'기타 판매·공급처',daangn:'당근',gmarket:'G마켓',coupang:'쿠팡',postpay:'후불',split:'분리정산',supplier_direct:'공급사 직접결제',prepay:'선결제'};
 function mount(parent,row,{active,canOperate=active,download,shortlist}={}){
  if(!C.scope(row)||typeof active!=='function'||!active())return;
  const detail=el('details');detail.className='dc451-comparison';detail.append(el('summary','경쟁 플랫폼 · 실구매가격 비교'));parent.append(detail);
  detail.addEventListener('toggle',()=>{if(!detail.open||detail.children.length>1||!active())return;build(detail,row,canOperate,download,shortlist);});
 }
 function build(detail,row,active,download,shortlist){
  const quotes=[];let report=null;
  const note=el('p','동일 모델·옵션의 국내 단품 실제 견적을 기록합니다. 도매 조달과 소비자 결제가격을 분리하며, 확인 전에는 기존 단가·판매 승인에 반영되지 않습니다. 화면을 벗어나기 전에 JSON으로 보관할 수 있습니다.');
  note.className='dc451-note';detail.append(note);
  const evidence=E.evidence(row),research=el('details');research.append(el('summary','공개 경쟁사 조사 · '+evidence.reviewed_date));
  research.append(el('p','더망고·윈들리는 수집·판매관리 서비스, 오너클랜은 공급 플랫폼입니다. 재고 없는 위탁판매는 무선결제 거래와 다릅니다. 공개 설명은 실거래 견적이 아닙니다.'));
  for(const p of evidence.profiles){research.append(el('strong',p.name));for(const s of evidence.sources.filter(x=>x.platform===p.id)){const a=el('a',s.fact);a.href=s.url;a.target='_blank';a.rel='noopener noreferrer';const d=el('p');d.append(a);research.append(d);}}
  if(evidence.leads.length){research.append(el('strong','이 상품 모델의 공개 가격 참고자료 (실결제 미검증)'));for(const x of evidence.leads){const a=el('a',x.seller+' · '+money(x.price));a.href=x.url;a.target='_blank';a.rel='noopener noreferrer';const d=el('p');d.append(a,el('small',' · '+x.note+(x.display_difference>0?' · 저장 원본 표시가보다 '+money(x.display_difference)+' 낮음 (조건 미검증)':'')));research.append(d);}}
  detail.append(research);
  const fields=el('div');fields.className='dc451-fields';
  const field=(label,tag,props={})=>{const l=el('label',label),n=el(tag);Object.assign(n,props);l.append(n);fields.append(l);return n;};
  const select=(label,options)=>{const n=field(label,'select');for(const [value,title] of options){const o=el('option',title);o.value=value;n.append(o);}return n;};
  const gtin=C.identity(row.record)?.kind==='gtin'?field('견적에서 직접 확인한 동일 상품 바코드','input',{type:'text',inputMode:'numeric',maxLength:14}):null;
  const option=field('비교할 정확한 옵션','input',{type:'text',maxLength:100,placeholder:'예: 270mm / 블랙'});
  const kind=select('견적 유형',[['supply','조달가'],['retail','소비자 실결제액']]);
  const channel=select('비교 플랫폼',Object.entries(names).slice(0,8));
  const payment=select('공급 결제조건',Object.entries(names).slice(8));
  const supplyType=select('조달 가격 구분',[['','구분 선택'],['factory','공장 출고가 (직접 공급)'],['wholesale','도매 공급가']]);
  const seller=field('실제 공급사·판매처','input',{type:'text',maxLength:100});
  const source=field('공개 상세 출처 (HTTPS)','input',{type:'url',maxLength:2048,placeholder:'상품 또는 공개 견적 상세주소'});
  const at=field('실제 확인 일시','input',{type:'datetime-local'});
  const expiry=field('가격 만료 일시 (있는 경우)','input',{type:'datetime-local'});
  const num=(label)=>field(label,'input',{type:'number',min:0,max:1000000000,step:1});
  const price=num('상품가 (세금 포함)');price.min=1;const shipping=num('배송비');const extra=num('기타 필수비용');
  const confirmField=(label)=>{const l=el('label');l.className='dc451-check';const n=el('input');n.type='checkbox';l.append(n,el('span',label));detail.append(l);return {n,l};};
  detail.append(fields);const confirmed=confirmField('동일 모델·옵션, 국내 단품, 신품·재고, 세금·배송·필수비용, 제한 없는 가격을 직접 확인했습니다.');
  const supply=confirmField('국내 재고·직배송·공급사 신뢰도·재판매 허용 여부를 직접 확인했습니다.');
  const zero=confirmField('선결제·보증금 없이 정산할 수 있는 공급조건을 직접 확인했습니다.');
  const sync=()=>{for(const o of channel.options)o.disabled=kind.value==='supply'&&['daangn','gmarket','coupang'].includes(o.value);if(channel.selectedOptions[0]?.disabled)channel.value='igdc';payment.disabled=supplyType.disabled=kind.value!=='supply';supply.l.hidden=kind.value!=='supply';zero.l.hidden=kind.value!=='supply'||payment.value==='prepay';};kind.onchange=payment.onchange=sync;sync();
  const bar=el('div');bar.className='dc451-actions';const button=(label,fn)=>{const b=el('button',label);b.type='button';b.onclick=fn;bar.append(b);return b;};
  const info=el('p');info.setAttribute('role','status');const rows=el('div');rows.className='dc451-results';
  function guard(){return detail.isConnected&&detail.open&&active();}
  function draw(){detail.querySelector('[data-competition-scenario]')?.replaceChildren();report=X.report(row,option.value,quotes);rows.replaceChildren();for(const q of quotes){const line=el('div');line.className='dc451-line';line.append(el('span',names[q.channel]+' · '+q.seller+' · '+(q.kind==='supply'?names[q.payment]+' · '+(q.supply_type==='factory'?'공장 출고가':q.supply_type==='wholesale'?'도매가':'원가 구분 미확인'):'소비자가')+' · '+money(q.price+q.shipping+q.extra)));const del=el('button','삭제');del.type='button';del.onclick=()=>{if(!guard())return;quotes.splice(quotes.indexOf(q),1);draw();};line.append(del);rows.append(line);}
   const summary=el('div');summary.className='dc451-summary';const describe=(title,c)=>{if(!c)return;summary.append(el('strong',title),el('p','IGDC '+money(c.igdc_total)+' / 비교 '+money(c.other_total)+' · '+(c.difference>0?'IGDC '+money(c.difference)+' 저렴':c.difference<0?'IGDC '+money(-c.difference)+' 높음':'동일')+' ('+c.advantage_pct+'%)'));};for(const lane of report.supply)describe(names[lane.payment]+' 조달가',lane.comparison);describe('소비자 결제액',report.retail?.comparison);rows.append(summary);
   info.textContent='입력 '+quotes.length+'건 · 비교 가능 기록 '+report.accepted+'건 · 제외 '+report.rejected+'건 · 충돌 '+report.conflicts+'건 · '+(report.state==='operator_comparison_available'?'입력 견적 범위 비교 완료':report.state==='conflicting_evidence_partial'?'충돌 자료 제외 · 부분 비교만 가능':'동일 조건의 IGDC·외부 견적 필요')+' · 독립 검증 아님';
   json.disabled=!report.accepted&&!report.conflicts;json.classList.toggle('dc451-ready',!json.disabled);option.readOnly=quotes.length>0;
  }
  button('확인 견적 추가',()=>{if(!guard())return;if(quotes.length>=50){info.textContent='최대 50건까지 입력할 수 있습니다.';return;}if(!at.value||!Number.isFinite(Date.parse(at.value))){info.textContent='유효한 확인 일시를 입력하세요.';return;}const raw={kind:kind.value,channel:channel.value,payment:kind.value==='supply'?payment.value:null,seller:seller.value,source:source.value,at:at.value?new Date(at.value).toISOString():'',...(expiry.value?{expires_at:Number.isFinite(Date.parse(expiry.value))?new Date(expiry.value).toISOString():'invalid'}:{}),brand:row.record.brand||'',model:row.record.model||'',...(gtin?{gtin:gtin.value}:{}),supply_type:kind.value==='supply'?supplyType.value:null,option:option.value,quantity:1,currency:'KRW',region:'KR-mainland',condition:'new',in_stock:confirmed.n.checked,tax_included:confirmed.n.checked,unconditional:confirmed.n.checked,identity_confirmed:confirmed.n.checked,shipping_confirmed:confirmed.n.checked,operator_confirmed:confirmed.n.checked,domestic_stock:supply.n.checked,supplier_review_confirmed:supply.n.checked,resale_permission:supply.n.checked,direct_shipping:supply.n.checked,no_advance_confirmed:zero.n.checked,price:price.value===''?null:Number(price.value),shipping:shipping.value===''?null:Number(shipping.value),extra:extra.value===''?null:Number(extra.value)};if(!C.scope(row)||!option.value.trim()||!C.quote(raw,Date.now())||!C.matches(row.record,raw)){info.textContent='확인 조건, 24시간 이내 확인일시, 공개 HTTPS 상세주소(승인된 상품번호 외 검색어·인증값 금지), 세 가격 항목을 모두 확인하세요.';return;}quotes.push(raw);confirmed.n.checked=supply.n.checked=zero.n.checked=false;draw();});
  button('입력 초기화',()=>{if(!guard())return;quotes.length=0;draw();});
  const json=button('가격 경쟁력 JSON',()=>{if(!guard()||typeof download!=='function')return;draw();if(!json.disabled)download(report,'competitive_price_review');});json.disabled=true;
  const importBox=el('details');importBox.append(el('summary','견적 자료 가져오기 · 보관'));const file=el('input');file.type='file';file.accept='.json,application/json';file.setAttribute('aria-label','견적 JSON 가져오기');const imported=el('p');imported.setAttribute('role','status');
  file.onchange=async()=>{if(!guard())return;const f=file.files?.[0];if(!f||f.size>131072){imported.textContent='128KB 이하 견적 JSON 필요';return;}try{const result=X.unpack(row,JSON.parse(await f.text()));if(!guard())return;if(!result.ok){imported.textContent='가져오기 거절: '+result.state;return;}if(quotes.length&&!confirm('현재 입력 견적을 가져온 파일로 교체하시겠습니까?'))return;quotes.splice(0,quotes.length,...result.quotes);option.value=result.option;draw();imported.textContent='동일 상품·수정 버전 견적 '+quotes.length+'건 복원 · 운영자 확인 기록';}catch{if(guard())imported.textContent='JSON 형식 확인';}finally{file.value='';}};
  const save=el('button','입력 견적 JSON 보관');save.type='button';save.onclick=()=>{if(!guard()||typeof download!=='function')return;const p=X.pack(row,option.value,quotes);if(p)download(p,'competitive_quote_input');else imported.textContent='동일 옵션 및 유효한 확인 일시가 필요합니다.';};importBox.append(el('p','현재 상품 ID·수정 버전이 동일하며 24시간 이내인 운영자 확인 견적만 복원합니다. 조사 보고서나 공개 표시가격은 견적 자료가 아닙니다.'),file,save,imported);
  const econ=el('details');econ.append(el('summary','운영비 포함 수익성·가격준수 시나리오'),el('p','선택한 IGDC 조달견적에 실제 입력 운영비를 반영한 현금 기여액 예상치입니다. 회계 순이익이나 판매 승인 여부가 아닙니다.'));
  const eg=el('div');eg.className='dc451-fields';const ef=(label)=>{const l=el('label',label),n=el('input');n.type='number';n.min=0;n.step=1;l.append(n);eg.append(l);return n;};const mode=el('select');for(const k of ['postpay','split','supplier_direct','prepay']){const o=el('option',names[k]);o.value=k;mode.append(o);}const mlabel=el('label','IGDC 조달 결제조건');mlabel.append(mode);eg.append(mlabel);
  const vals={sale_total:ef('판매 결제액'),monthly:ef('실제 월 운영비'),setup:ef('초기 비용'),months:ef('비용 배분 개월'),units_per_month:ef('월 예상 주문 수'),transaction_cost:ef('건당 고정 수수료'),transaction_fee_bps:ef('판매액 비례 수수료 (100=1%, 없으면 0)'),other_cost:ef('건당 기타 비용'),tax_reserve:ef('건당 세금충당금'),minimum_allowed_sale:ef('확인된 최저 판매 허용가 (없으면 0)'),target_margin_bps:ef('목표 마진 (100=1%)')};const fl=el('label','판매가격 제한 확인');const fc=el('input');fc.type='checkbox';fl.append(fc);const calc=el('button','수익성 계산');calc.type='button';const result=el('p');result.setAttribute('role','status');result.setAttribute('data-competition-scenario','');econ.addEventListener('input',()=>result.replaceChildren());econ.addEventListener('change',()=>result.replaceChildren());calc.onclick=()=>{if(!guard())return;draw();const q=report.conflicts?null:report.supply.find(s=>s.payment===mode.value)?.igdc;const x=Object.fromEntries(Object.entries(vals).map(([k,n])=>[k,n.value===''?null:Number(n.value)]));const v=X.economics(q,{...x,floor_checked:fc.checked});result.textContent=v.state==='missing_conditions'?'유효한 조달 견적·비용·가격 제한 확인 필요':(v.state==='supplier_price_policy_hold'?'공급사 가격조건 보류 · ':v.state==='negative_contribution'?'역마진 · ':v.state==='target_margin_not_met'?'목표 마진 미달 · ':'입력 조건상 목표 충족 · ')+'현금 기여액 '+money(v.contribution)+' / 목표 판매액 '+money(v.minimum_sale_for_target)+' · 예상 마진율 '+v.contribution_margin_pct+'% · 운영비 배분 '+money(v.allocated_per_order)+' · 회계 순이익 아님';};const suggest=el('button','경쟁력 검토 판매가 자동 계산');suggest.type='button';suggest.onclick=()=>{if(!guard())return;draw();const costs={...Object.fromEntries(Object.entries(vals).map(([k,n])=>[k,n.value===''?null:Number(n.value)])),floor_checked:fc.checked};const v=root.DCenterCompetition457?.suggestPrice(row,{option:option.value,quotes,payment:mode.value,costs});if(v?.state!=='competitive_range_review'){result.textContent='자동 가격 계산 보류 · 동일 상품 조달·시장 견적, 비용 및 가격 제한 확인 필요 ('+(v?.state||'미확인')+')';return;}if(vals.sale_total.value!==''&&Number(vals.sale_total.value)!==v.recommended_sale&&!confirm('기존 시나리오 판매가를 자동 계산 검토값으로 바꾸시겠습니까?'))return;vals.sale_total.value=String(v.recommended_sale);result.textContent='검토 판매가 '+money(v.recommended_sale)+' / 경쟁 가능 범위 '+money(v.minimum_sale)+' ~ '+money(v.maximum_sale)+' / 예상 기여액 '+money(v.contribution)+' · 입력한 수수료 조건 기준, 실제 수수료 재확인 필요 · 원장 변경 없음';};econ.append(eg,fl,calc,suggest,result);
  if(typeof shortlist==='function'&&root.DCenterCompetition457){
   const pick=el('details');pick.append(el('summary','오늘의 경쟁력 상품 · 품목별 선별'),el('p','브랜드·비브랜드 모두 포함. 같은 검색·등록 자료 범위에서 수요 대비 판매 등록이 적고 예상 이익이 남는 상품만 선별합니다. 상대 트렌드 지수와 실제 검색 건수는 다릅니다.'));
   const ref=el('a','네이버 데이터랩 공식 지표 정의');ref.href='https://developers.naver.com/products/service-api/datalab/datalab.md';ref.target='_blank';ref.rel='noopener noreferrer';pick.append(ref);
   const grid=el('div');grid.className='dc451-fields';const field=(label,type)=>{const l=el('label',label),n=el(type==='select'?'select':'input');if(type!=='select')n.type=type;l.append(n);grid.append(l);return n;};
   const ch=field('판매 채널','select');for(const [v,t] of [['daangn','당근 비즈프로필'],['coupang','쿠팡'],['gmarket','G마켓'],['igdc','IGDC']]){const o=el('option',t);o.value=v;ch.append(o);}
   const keyword=field('수요·판매 등록 공통 검색어','text');keyword.maxLength=100;
   const demand=field('최근 30일 실제 검색 횟수 (사람 수 아님)','number');demand.min=1;
   const listings=field('동일 검색어 유효 판매 등록 건수','number');listings.min=0;
   const ds=field('검색 횟수 증빙 출처','url'),ls=field('판매 등록 건수 증빙 출처','url');
   const dt=field('검색 자료 확인 일시','datetime-local'),lt=field('판매 등록 자료 확인 일시','datetime-local');
   const start=field('검색 기간 시작일','date'),end=field('검색 기간 종료 기준일 (미포함)','date');
   const minDemand=field('최소 월 검색 횟수','number');minDemand.min=1;minDemand.value=100;
   const minRatio=field('판매 등록 1건당 최소 검색 횟수','number');minRatio.min=.01;minRatio.step=.01;minRatio.value=1;
   const min=field('최소 건당 예상 기여액 (원)','number');min.min=1;
   const flags={};for(const [k,t] of [['demand_scope_confirmed','같은 검색어·국가·30일 자료 기준 및 동일한 집계 방식으로 확인 (중복·무관 상품 제외, 상대지수 아님)'],['channel_rules_confirmed','판매채널 등록 및 실제 수수료 조건 확인'],['content_rights_confirmed','상품 판매·이미지·상세정보 사용권 및 필요 인증 확인'],['returns_confirmed','배송·반품 및 관련 비용 확인'],['payout_funding_confirmed','공급사 결제와 판매채널 정산 사이 자금 조달 확인']]){const l=el('label',t),n=el('input');n.type='checkbox';l.append(n);grid.append(l);flags[k]=n;}
   const st=el('p');st.setAttribute('role','status');const add=el('button','오늘의 경쟁력 상품 검토함 추가');add.type='button';
   add.onclick=()=>{if(!guard())return;const costs={...Object.fromEntries(Object.entries(vals).map(([k,n])=>[k,n.value===''?null:Number(n.value)])),floor_checked:fc.checked};const localDate=v=>v?v+'T00:00:00+09:00':'';const input={channel:ch.value,payment:mode.value,funding_mode:mode.value==='prepay'?'prepay':'zero',option:option.value,quotes:structuredClone(quotes),costs,keyword:keyword.value,demand_metric:'search_events',listing_metric:'active_listing_count',demand_count:Number(demand.value),listing_count:Number(listings.value),demand_source:ds.value,listing_source:ls.value,demand_at:dt.value,listing_at:lt.value,period_start:localDate(start.value),period_end:localDate(end.value),minimum_demand:Number(minDemand.value),minimum_ratio_bps:Math.round(Number(minRatio.value)*10000),minimum_contribution:Number(min.value),...Object.fromEntries(Object.entries(flags).map(([k,n])=>[k,n.checked]))};const v=shortlist(row,input);st.textContent=v?.eligible?'검토함에 추가 · 예상 마진율 '+v.contribution_margin_pct+'% · 예상 기여액 '+money(v.contribution):'보류: '+({scope_or_channel:'관리 범위 확인',funding_mode:'공급 결제조건 확인',channel_conditions:'판매·자료·반품·정산 조건 확인',demand_evidence:'동일 범위의 최근 실제 검색·등록 건수와 최소 수요 기준 확인',conflicting_or_invalid_quotes:'견적 충돌·유효기간 확인',missing_independent_market_or_supply:'독립된 시중가격 및 조달견적 필요',supply_type_unconfirmed:'공장 출고가·도매 공급가 구분 필요',profit_or_price_policy:'목표 기여액·마진율·가격 조건 미충족',not_below_recorded_market:'시중 실결제액보다 저렴하지 않음',capacity:'검토함 한도 도달',category_unconfirmed:'상품 관리 분류 확인 필요'}[v?.reason]||'관리 범위 또는 자료 재확인');};pick.append(grid,add,st);econ.append(pick);
  }

  detail.append(bar,info,rows,importBox,econ);
 }
 root.DCenterCompetition451UI={mount};
})(window);
