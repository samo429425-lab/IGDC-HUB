'use strict';
// Preserve actual supplier option tuples. Never invent size/colour combinations or stock.
(function(root){
 const W=typeof module==='object'&&module.exports?require('./wholesale70-core'):root.DCenterWholesale70;
 const text=(v,max=120)=>typeof v==='string'&&v.trim().length<=max&&!/[\u0000-\u001f\u007f]/.test(v)?v.trim():'';
 const norm=v=>text(v).normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
 const integer=(v,min=0,max=1e9)=>W.whole(v,min,max);
 const age=(v,now)=>{const t=Date.parse(v);return Number.isFinite(t)&&t<=now&&now-t<=86400000;};
 const kind=v=>/^(사이즈|크기|치수|신발\s*사이즈|의류\s*사이즈|size|shoe size|clothing size|サイズ|尺码)$/i.test(text(v))?'size':/^(색상|컬러|색깔|color|colour|カラー|颜色)$/i.test(text(v))?'color':'other';
 function inspect(offer,now=Date.now()){
  const issues=[],rows=[],seen=new Set(),duplicates=new Set();const labels=Array.isArray(offer?.option_titles)?offer.option_titles.map(x=>text(x,80)):[];
  const options=offer?.options; if(!offer||!W.url(offer.url)||!text(offer.sku,80))issues.push('supplier_identity_missing');
  if(!Array.isArray(options))issues.push('option_data_missing');
  if(Array.isArray(options)&&options.length>200)issues.push('option_limit_exceeded');
  if(offer?.option_rows_truncated)issues.push('option_rows_truncated');
  if(Array.isArray(options)&&options.length&&(!labels.length||labels.length>10||labels.some(x=>!x)||new Set(labels.map(norm)).size!==labels.length))issues.push('option_axis_missing_or_duplicate');
  if(!age(offer?.observed_at,now))issues.push('supplier_observation_stale');
  if(offer?.state!=='1')issues.push('supplier_sale_not_active');
  if(Array.isArray(options)&&options.length<=200&&!issues.includes('option_axis_missing_or_duplicate'))for(const [index,o] of options.entries()){
   const values=Array.isArray(o?.values)?o.values.map(v=>text(v,100)):[];
   if(values.length!==labels.length||!values.length||values.some(v=>!v)){issues.push('option_tuple_invalid:'+index);continue;}
   const key=JSON.stringify(values.map(norm));if(seen.has(key)){duplicates.add(key);issues.push('duplicate_option_tuple:'+index);continue;}seen.add(key);
   const stock=integer(o.stock,0,1e6),adjustment=integer(o.price,-1e8,1e8);const name=labels.map((a,i)=>a+': '+values[i]).join(' / ');
   const reasons=[];if(stock===null)reasons.push('option_stock_unknown');else if(!stock)reasons.push('option_out_of_stock');if(adjustment===null)reasons.push('option_price_unknown');if(name.length>160)reasons.push('option_identity_too_long');
   rows.push({key,index,name,values,attributes:labels.map((label,i)=>({label,value:values[i],kind:kind(label)})),stock,adjustment,reasons});
  }
  for(const r of rows)if(duplicates.has(r.key))r.reasons.push('duplicate_option_tuple');
  const blocking=issues.length>0;return {schema:'igdc.wholesale78-options/1',supplier:offer?.provider||null,sku:offer?.sku||null,observed_at:offer?.observed_at||null,axes:labels,rows,issues,status:blocking?'held':rows.length?'source_options_observed':'no_options_reported',has_size:labels.some(l=>kind(l)==='size'),read_only:true,publish_allowed:false,order_allowed:false};
 }
 function pick(offer,key,now=Date.now()){
  const r=inspect(offer,now),v=r.rows.find(x=>x.key===key);if(r.status!=='source_options_observed'||!v||v.reasons.length)throw Error(v?.reasons[0]||r.issues[0]||'option_selection_invalid');
  // Supplier list's option_price is retained as an adjustment, not assumed final cost.
  return {...offer,selected_option:{...v,observed_at:offer.observed_at},base_supply_price:offer.supply_price,supply_price:null,stock:v.stock,flags:[...new Set([...(offer.flags||[]),'option_total_cost_confirmation_required'])]};
 }
 // Measurements are optional source evidence; never infer from nominal sizes or convert across brands.
 function measurements(raw,option,now=Date.now()){
  if(!raw||raw.confirmed!==true||!W.url(raw.url)||!age(raw.observed_at,now)||!option||raw.option_key!==option.key||!['cm','mm','in'].includes(raw.unit)||!['garment','body','foot','product'].includes(raw.basis)||!Array.isArray(raw.values)||raw.values.length<1||raw.values.length>30)throw Error('measurement_evidence_invalid');
  const seen=new Set(),values=raw.values.map(v=>{const label=text(v?.label,60),n=v?.value;if(!label||seen.has(norm(label))||typeof n!=='number'||!Number.isFinite(n)||n<=0||n>3000)throw Error('measurement_value_invalid');seen.add(norm(label));return {label,value:n};});
  return {option_key:option.key,url:W.url(raw.url),observed_at:raw.observed_at,basis:raw.basis,unit:raw.unit,values,confirmed:true,publish_allowed:false};
 }
 function keyword(v){const s=text(v,80);if(!s||/[,<>]/.test(s))throw Error('keyword_invalid');return s;}
 function keywordResult(payload,query,now=Date.now()){
  const q=keyword(query);if(!Array.isArray(payload?.keywordList)||payload.keywordList.length>5000)throw Error('keyword_response_invalid');
  const hits=payload.keywordList.filter(r=>norm(r?.relKeyword).replace(/\s/g,'')===norm(q).replace(/\s/g,''));if(hits.length!==1)return {status:hits.length?'keyword_ambiguous':'keyword_not_returned',keyword:q,total:null};
  const r=hits[0],parse=v=>v==='< 10'||v==='<10'?{lower:0,upper:9,exact:null}:integer(v)===null?null:{lower:integer(v),upper:integer(v),exact:integer(v)};
  const pc=parse(r.monthlyPcQcCnt),mobile=parse(r.monthlyMobileQcCnt);if(!pc||!mobile)throw Error('keyword_count_invalid');
  return {status:'observed_monthly_searches',keyword:q,returned_keyword:r.relKeyword,provider:'naver_searchad',metric:'provider_monthly_searches',pc,mobile,total:pc.exact===null||mobile.exact===null?null:pc.exact+mobile.exact,lower:pc.lower+mobile.lower,upper:pc.upper+mobile.upper,observed_at:new Date(now).toISOString(),country:'KR',period_start:null,period_end:null,ranking_verified:false,read_only:true};
 }
 // Domeggook v4.6 details: accept only the exact requested item and explicit channel fields.
 function domeOffer(payload,id,channel,now=Date.now()){
  if(!/^\d{1,15}$/.test(id)||!['domeme','domeggook'].includes(channel))throw Error('supplier_request_invalid');
  const x=payload?.basis?payload:payload?.domeggook?.basis?payload.domeggook:null;
  if(!x||String(x.basis.no)!==id||!text(x.basis.title,150))throw Error('supplier_identity_mismatch');
  if(x.basis.adult!==false&&x.basis.adult!=='false')throw Error('supplier_adult_status_unconfirmed');
  const cost=integer(channel==='domeme'?x.price?.supply:x.price?.dome,1); // quantity-discount string not a single-item price
  const option_titles=[],options=[];let option_rows_truncated=false,optionsKnown=false;
  if(typeof x.selectOpt==='string'&&x.selectOpt.length<=300000){try{const opt=JSON.parse(x.selectOpt);if(opt?.type==='combination'&&opt.data&&typeof opt.data==='object'&&!Array.isArray(opt.data)){
   const set=Array.isArray(opt.set)?opt.set:[],axis=set.length===1?text(set[0]?.name,80):'';
   const exactAxis=axis&&Array.isArray(set[0]?.opts)&&set[0].opts.every(v=>text(v,100));option_titles.push(exactAxis?axis:'공급처 원본 조합');
   const entries=Object.values(opt.data);option_rows_truncated=entries.length>200;for(const o of entries.slice(0,200)){
    const available=String(channel==='domeme'?o?.sup:o?.dom)==='1'&&String(o?.hid)==='0';if(!available)continue;
    const name=text(o?.name,100);if(exactAxis&&!set[0].opts.includes(name)){options.push({values:[],price:null,stock:null});continue;}
    options.push({values:[name],price:integer(channel==='domeme'?o?.supPrice:o?.domPrice,-1e8,1e8),stock:integer(o?.qty,0,1e6)});
   }optionsKnown=true;
  }}catch{}}
  const url=channel==='domeme'?'https://domeme.domeggook.com/s/'+id:'https://domeggook.com/'+id;
  const flags=['trade_terms_unverified','variant_cost_review'];if(cost===null)flags.push('single_unit_cost_unconfirmed');if(!optionsKnown)flags.push('option_structure_unconfirmed');if(!x.desc?.license?.usable)flags.push('image_rights_unconfirmed');
  const images=x.desc?.license?.usable===true?[W.url(x.thumb?.large),W.url(x.thumb?.original)].filter(Boolean):[];
  return {provider:channel,id,sku:text(x.detail?.itemCustomCode,80)||id,title:text(x.basis.title,150),brand:'',model:text(x.detail?.model,150),url,images:[...new Set(images)],supply_price:cost,stock:integer(x.qty?.inventory,0,1e6),state:x.basis.status==='판매중'?'1':'0',option_titles,options:optionsKnown?options:null,option_rows_truncated,observed_at:new Date(now).toISOString(),size_description:text(x.detail?.size,120),manufacturer:text(x.detail?.manufacturer,120),flags,trade_terms:'unverified',funding:'unverified',publish_allowed:false};
 }
 const api=Object.freeze({inspect,pick,measurements,kind,keyword,keywordResult,domeOffer});if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterWholesale78=api;
})(typeof window==='undefined'?globalThis:window);
