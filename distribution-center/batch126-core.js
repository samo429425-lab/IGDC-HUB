'use strict';
(function(root){
 const G=typeof module==='object'&&module.exports?require('./management-group103'):root.DCenter103Group;
 const B=typeof module==='object'&&module.exports?require('./brand124-core'):root.DCenter124;
 const C=typeof module==='object'&&module.exports?require('./collection105-core'):root.DCenter105;
 const P=typeof module==='object'&&module.exports?require('./source-profile-core'):root.DCenterSourceProfile;
 const cap=typeof module==='object'&&module.exports?require('./capture-core'):root.DCenterCapture;
 const LIMIT=40;
 const sourceKey=x=>JSON.stringify([x.type,x.name,x.origin,x.url]);
 function scoped(sources,group,country,brand='',supplier=''){
  const list=Array.isArray(sources)?sources:[];
  return list.filter(x=>{try{return G.sourceMatch(group,x)&&(!supplier||x.type==='brand'||sourceKey(x)===supplier)&&(!brand||x.type!=='brand'||B.canonical(x.name)===B.canonical(brand));}catch{return false;}});
 }
 function brands(sources,group,country){return B.plan(sources,group,country,'').brands;}
 function matches(brands,row){return [...new Set(brands.filter(b=>B.matches(b,row)).map(B.canonical))];}
 function chunk(jobs,offset,size=40){return jobs.slice(offset,offset+(Number(size)===20?20:40));}
 function plan(sources,group,country,mode,keyword='',brand='',supplier=''){
  if(!['brand','all'].includes(mode)||!G.valid(group)||!/^[A-Z]{2}$/.test(country))throw Error('검색 조건 확인');
  sources=scoped(sources,group,country,brand,supplier);const term=C.term(group,country,keyword),valid=s=>{try{return !s.temporary&&s.origin===country&&G.sourcingAllowed(s)&&G.sourceMatch(group,s)&&['supplier','shop','manufacturer'].includes(s.type);}catch{return false;}};
  const candidates=sources.filter(valid),b=B.plan(sources,group,country,brand),brandNames=mode==='brand'?b.brands:[];
  const preferred=mode==='brand'?b.suppliers.filter(valid):candidates.sort((a,z)=>Number(!!z.id)-Number(!!a.id)||Number(z.type==='supplier')-Number(a.type==='supplier')||a.name.localeCompare(z.name,'ko'));
  const seen=new Set(),jobs=[];
  function add(s,query,brandQuery=''){const address=P.browserPage({...s,country},query,group);if(!address||!cap.same(address,s.url)||P.blockedPath(new URL(address)))return;const k=address;if(seen.has(k))return;seen.add(k);jobs.push({url:address,source:s,query,brandQuery});}
  // First visit each supply site once. Then visit brand-specific search pages when the existing adapter supports them.
  for(const s of preferred){const b=brandNames[0],q=b?B.searchTerms(b,country)[0]:term;const generic=P.browserPage({...s,country},term,group),specific=P.browserPage({...s,country},q,group);if(b&&specific!==generic)add(s,q,b);else add(s,term);}
  if(mode==='brand'){for(const b of brandNames)for(const s of preferred)for(const q of B.searchTerms(b,country)){const address=P.browserPage({...s,country},q,group);const generic=P.browserPage({...s,country},term,group);if(address!==generic)add(s,q,b);} }
  for(const s of preferred)add(s,term);
  return {jobs,brands:brandNames,supplier_count:preferred.length};
 }
 function map(packet,job,group,brands,mode){
  if(!job||!packet||!Array.isArray(packet.records)||packet.management_group!==group||!cap.same(packet.page_url,job.url))throw Error('수집 출처 또는 상품군 불일치');
  const checked=cap.validate(packet,job.source.url);const rows=[];
  for(const row of checked.rows){if(G.classify(row.title)!==group)continue;const hits=mode==='brand'?matches(brands,row):[];
   // Preserve unclassified brand candidates as review evidence, not falsely assign the search term.
   if(mode==='brand'&&hits.length!==1)continue;
   const source={...job.source,...(hits.length===1?{brandQuery:hits[0]}:{})};
   const v=C.result({...row,origin:'approved_site'},source,group,cap,P);if(v){v.feedCost=null;rows.push(v);}
  }return {rows,rejected:packet.records.length-rows.length};
 }
 function diagnostic(x){if(!x||typeof x!=='object')return null;const number=v=>Number.isSafeInteger(v)&&v>=0?v:0;const text=(v,max=180)=>typeof v==='string'?v.replace(/https?:\/\/[^\s]+/gi,'[address omitted]').replace(/(?:Bearer|token|password|api[_-]?key|authorization|cookie|secret)\s*[:= ]\s*[^\s]+/gi,'[secret omitted]').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,max):'';const m=x.metrics||{};return {active:x.active===true,offset:number(x.offset),planned:number(x.planned),stage:text(x.stage,50),group:text(x.group,20),mode:text(x.mode,20),metrics:Object.fromEntries(['planned','completed','candidates','details','failures','scan_failed'].map(k=>[k,number(m[k])])),submitted:number(x.submitted),rejected:number(x.rejected),received:number(x.received),events:(Array.isArray(x.events)?x.events:[]).slice(-250).map(v=>({index:number(v.index),host:/^[a-z0-9.-]{1,253}$/i.test(v.host||'')?v.host:'',stage:text(v.stage,40),code:text(v.code),query_brand:text(v.query_brand,100),count:number(v.count),at:text(v.at,35)}))};}
 const api={LIMIT,plan,map,scoped,brands,matches,chunk,sourceKey,diagnostic};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenter126Batch=api;
})(typeof window==='undefined'?globalThis:window);
