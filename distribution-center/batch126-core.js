'use strict';
(function(root){
 const G=typeof module==='object'&&module.exports?require('./management-group103'):root.DCenter103Group;
 const B=typeof module==='object'&&module.exports?require('./brand124-core'):root.DCenter124;
 const C=typeof module==='object'&&module.exports?require('./collection105-core'):root.DCenter105;
 const P=typeof module==='object'&&module.exports?require('./source-profile-core'):root.DCenterSourceProfile;
 const cap=typeof module==='object'&&module.exports?require('./capture-core'):root.DCenterCapture;
 const LIMIT=40, SESSION_LIMIT=200;
 const sourceKey=x=>JSON.stringify([x.type,x.name,x.origin,x.url]);
 function scoped(sources,group,country,brand='',supplier=''){
  const A=typeof module==='object'&&module.exports?require('./supplier172-core'):root.DCenter172;const list=(Array.isArray(sources)?sources:[]).filter(s=>!A||A.automatic(s));
  return list.filter(x=>{try{return G.sourceMatch(group,x)&&(!supplier||x.type==='brand'||sourceKey(x)===supplier)&&(!brand||x.type!=='brand'||B.canonical(x.name)===B.canonical(brand));}catch{return false;}});
 }
 function brands(sources,group,country){return B.plan(sources,group,country,'').brands;}
 function matches(brands,row){const K=typeof module==='object'&&module.exports?require('./catalog155-core'):root.DCenterCatalog155;return [...new Set(brands.filter(b=>K?K.brandOK(b,row):B.matches(b,row)).map(B.canonical))];}
 function chunk(jobs,offset,size=40){return jobs.slice(offset,offset+(Number(size)===20?20:40));}
 function plan(sources,group,country,mode,keyword='',brand='',supplier='',singlePass=false){
  if(!['brand','all'].includes(mode)||!G.valid(group)||!/^[A-Z]{2}$/.test(country))throw Error('검색 조건 확인');
  sources=scoped(sources,group,country,brand,supplier);const term=C.term(group,country,keyword),valid=s=>{try{return !s.temporary&&s.origin===country&&G.sourcingAllowed(s)&&G.sourceMatch(group,s)&&['supplier','shop','manufacturer'].includes(s.type);}catch{return false;}};
  const candidates=sources.filter(valid),b=B.plan(sources,group,country,brand),brandNames=mode==='brand'?b.brands:[];
  const preferred=mode==='brand'?b.suppliers.filter(valid):candidates.sort((a,z)=>Number(!!z.id)-Number(!!a.id)||Number(z.type==='supplier')-Number(a.type==='supplier')||a.name.localeCompare(z.name,'ko'));
  const seen=new Set(),jobs=[];
  function add(s,query,brandQuery=''){const address=P.browserPage({...s,country},query,group);if(!address||!cap.same(address,s.url)||P.blockedPath(new URL(address)))return;const k=address;if(seen.has(k))return;seen.add(k);jobs.push({url:address,source:s,query,brandQuery});}
  // First pass covers all eligible providers and all primary brand queries before aliases.
  // Never substitute a supplier home page for a brand query multiple times.
  if(String(keyword).trim()){
   for(const s of preferred){const queries=C.productQueries(term,mode==='brand'?brand:'',country);for(const q of (singlePass?queries.slice(0,1):queries))add(s,q,mode==='brand'&&brand?B.canonical(brand):'');}
  }else if(mode==='brand'){
   for(const s of preferred){const b=brandNames[0],q=b?B.searchTerms(b,country)[0]:term;const specific=P.browserPage({...s,country},q,group),generic=P.browserPage({...s,country},term,group);if(b&&specific!==generic)add(s,q,b);else add(s,term);}
   for(const b of brandNames)for(const s of preferred){const q=B.searchTerms(b,country)[0],generic=P.browserPage({...s,country},term,group),specific=P.browserPage({...s,country},q,group);if(specific!==generic)add(s,q,b);}
   for(const s of preferred)add(s,term);
   if(!singlePass)for(const b of brandNames)for(const s of preferred)for(const q of B.searchTerms(b,country).slice(1)){const address=P.browserPage({...s,country},q,group);if(address!==P.browserPage({...s,country},term,group))add(s,q,b);}
  }else for(const s of preferred)add(s,term);
  return {jobs,brands:keyword&&mode==='brand'&&!brand?[]:brandNames,supplier_count:preferred.length};
 }
 function map(packet,job,group,brands,mode,keyword=''){
  if(!job||!packet||!Array.isArray(packet.records)||packet.management_group!==group||!cap.same(packet.page_url,job.url))throw Error('수집 출처 또는 상품군 불일치');
  const checked=cap.validate(packet,job.source.url);const rows=[];
  for(const row of checked.rows){if(['OutOfStock','SoldOut'].includes(row.availability)||!P.detailPath(new URL(row.source_url))||(typeof module==='object'&&module.exports?require('./catalog155-core'):root.DCenterCatalog155)?.decide(row,group).ok!==true)continue;const K=typeof module==='object'&&module.exports?require('./catalog155-core'):root.DCenterCatalog155;if(keyword&&!K.accept(row,group,job.brandQuery||'',keyword).ok)continue;const hits=mode==='brand'?matches(brands,row):[];
   // Preserve unclassified brand candidates as review evidence, not falsely assign the search term.
   if(mode==='brand'&&hits.length!==1)continue;
   const source={...job.source,...(hits.length===1?{brandQuery:hits[0]}:{})};
   const v=C.result({...row,origin:'approved_site'},source,group,cap,P);if(row.capture_type==='listing_link'||row.capture_type==='listing_card'&&row.identity_review){rows.push({key:cap.recordKey(row),title:row.title,brand:source.brandQuery||row.brand,source:source.name,url:row.source_url,image:row.image_url||'',retail:row.retail||null,classification:group,record:null,feedCost:null,model:row.model,reviewCandidate:true});}else if(v){v.feedCost=null;rows.push(v);}
  }return {rows,rejected:packet.records.length-rows.length};
 }
 function diagnostic(x){if(!x||typeof x!=='object')return null;const number=v=>Number.isSafeInteger(v)&&v>=0?v:0;const text=(v,max=180)=>typeof v==='string'?v.replace(/https?:\/\/[^\s]+/gi,'[address omitted]').replace(/(?:Bearer|token|password|api[_-]?key|authorization|cookie|secret)\s*[:= ]\s*[^\s]+/gi,'[secret omitted]').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,max):'';const m=x.metrics||{};return {active:x.active===true,offset:number(x.offset),planned:number(x.planned),stage:text(x.stage,50),group:text(x.group,20),mode:text(x.mode,20),metrics:Object.fromEntries(['planned','completed','candidates','details','failures','scan_failed','detail_attempted','discarded_events','identified_brands','image_present','price_present','remaining','unavailable_excluded','image_missing','image_load_failed','next_requests','base_completed','discovered_pages'].map(k=>[k,number(m[k])])),return_focus:typeof x.return_focus==='boolean'?x.return_focus:null,submitted:number(x.submitted),rejected:number(x.rejected),received:number(x.received),events:(Array.isArray(x.events)?x.events:[]).slice(-500).map(v=>({index:number(v.index),host:/^[a-z0-9.-]{1,253}$/i.test(v.host||'')?v.host:'',stage:text(v.stage,40),code:text(v.code),query_brand:text(v.query_brand,100),count:number(v.count),at:text(v.at,35)}))};}
 function liveChecks(events,current,ui){
  const list=Array.isArray(events)?events:[], summaries=list.filter(x=>x.stage==='browser_batch_summary').map(x=>diagnostic(x.data)).filter(Boolean);const now=diagnostic(current);if(now&&now.stage!=='not_started'&&now.metrics.planned)summaries.push(now);
  const last=summaries.at(-1),m=last?.metrics||{},ev=last?.events||[],started=list.filter(x=>x.stage==='browser_batch_started'),returns=list.filter(x=>x.stage==='browser_batch_return'),ret=returns.at(-1)?.data,blocked=list.filter(x=>x.stage==='browser_batch_blocked'),ack=list.filter(x=>x.stage==='browser_batch_received');
  const out=[];const add=(id,state,evidence={})=>out.push({id,state,evidence});
  add('extension_connection',[140,141,142,143].includes(ui?.version)&&ui?.ready===true?'observed_pass':blocked.length?'observed_blocked':'not_observed',{version:ui?.version??null,ready:ui?.ready===true});
  const s=started.at(-1)?.data;add('scope_and_selection',s?'observed_request':'not_observed',s?{mode:s.mode,group:s.group,brand_count:s.brand_count,supplier_count:s.supplier_count,total_jobs:s.total_jobs,selected_brand:s.selected_brand,selected_supplier:s.selected_supplier}:{});
  add('supplier_scan',m.completed?(m.scan_failed?'observed_partial':m.completed===m.planned?'observed_pass':'observed_partial'):'not_observed',{planned:m.planned??0,completed:m.completed??0,failed:m.scan_failed??0});
  add('continuation',m.next_requests||started.some(x=>x.data?.continuation===true)?'observed_request':'not_observed',{offset:last?.offset??0,planned:m.planned??0,remaining:m.remaining??0,requests:(m.next_requests||0)+started.filter(x=>x.data?.continuation===true).length});
  const back=ev.filter(x=>x.stage==='navigation');add('native_back_return',back.some(x=>x.code==='admin_focus_confirmed')?'observed_pass':back.some(x=>x.code==='admin_focus_unconfirmed')?'observed_failed':back.some(x=>x.code==='native_back_requested')?'observed_request':'not_observed',{events:back});
  add('unavailable_filter',m.unavailable_excluded?'observed_exclusion':'not_observed',{excluded:m.unavailable_excluded??0});
  add('brand_identity',last?.mode==='brand'&&m.candidates?(m.identified_brands?'observed_candidates':'not_confirmed'):'not_observed',{candidates:m.candidates??0,identified_brands:m.identified_brands??0,excluded:ev.filter(x=>x.code==='brand_or_category_excluded').reduce((n,x)=>n+x.count,0)});
  add('detail_capture',m.details?'observed_pass':(m.detail_attempted||ev.some(x=>x.stage==='detail_failed'))?'observed_failed':'not_observed',{attempted:m.detail_attempted??0,details:m.details??0,failures:ev.filter(x=>x.stage==='detail_failed').length});
  add('image_and_display_price',m.candidates?'observed_counts':'not_observed',{candidates:m.candidates??0,image_present:m.image_present??0,display_price_present:m.price_present??0,missing_images:m.image_missing??0,image_load_failed:m.image_load_failed??0,actual_supply_price_verified:false});
  add('admin_receipt',ack.length?(last?.submitted>0&&last.received>0?'observed_pass':last?.submitted>0?'observed_failed':'observed_empty_receipt'):'not_observed',{submitted:last?.submitted??0,rejected:last?.rejected??0,received:last?.received??0});
  add('return_to_admin',ret?(ret.return_focus===true?'observed_pass':ret.return_focus===false?'observed_failed':'not_confirmed'):'not_observed',{active_tab:ret?.return_focus??null});
  add('controls_after_return',ret?(ret.auto_enabled&&ret.browser_enabled?'observed_pass':'observed_blocked'):'not_observed',{auto_enabled:ret?.auto_enabled??null,browser_enabled:ret?.browser_enabled??null,legacy_state:ret?.legacy_state??null,current_auto_enabled:ui?.auto_enabled??null,current_browser_enabled:ui?.browser_enabled??null});
  return out;
 }
 const api={LIMIT,SESSION_LIMIT,plan,map,scoped,brands,matches,chunk,sourceKey,diagnostic,liveChecks};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenter126Batch=api;
})(typeof window==='undefined'?globalThis:window);
