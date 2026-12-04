'use strict';
(function(root){
 const G=typeof module==='object'&&module.exports?require('./management-group103'):root.DCenter103Group;
 const B=typeof module==='object'&&module.exports?require('./brand124-core'):root.DCenter124;
 const C=typeof module==='object'&&module.exports?require('./collection105-core'):root.DCenter105;
 const P=typeof module==='object'&&module.exports?require('./source-profile-core'):root.DCenterSourceProfile;
 const cap=typeof module==='object'&&module.exports?require('./capture-core'):root.DCenterCapture;
 const LIMIT=40;
 function plan(sources,group,country,mode,keyword=''){
  if(!['brand','all'].includes(mode)||!G.valid(group)||!/^[A-Z]{2}$/.test(country))throw Error('검색 조건 확인');
  const term=C.term(group,country,keyword),valid=s=>{try{return !s.temporary&&s.origin===country&&G.sourcingAllowed(s)&&G.sourceMatch(group,s)&&['supplier','shop','manufacturer'].includes(s.type);}catch{return false;}};
  const candidates=sources.filter(valid),b=B.plan(sources,group,country,keyword),brandNames=mode==='brand'?b.brands:[];
  const preferred=mode==='brand'?b.suppliers.filter(valid):candidates.sort((a,z)=>Number(!!z.id)-Number(!!a.id)||Number(z.type==='supplier')-Number(a.type==='supplier')||a.name.localeCompare(z.name,'ko'));
  const seen=new Set(),jobs=[];
  function add(s,query){const address=P.browserPage({...s,country},query,group);if(!address||!cap.same(address,s.url)||P.blockedPath(new URL(address)))return;const k=address;if(seen.has(k))return;seen.add(k);jobs.push({url:address,source:s,query});}
  // First visit each supply site once. Then visit brand-specific search pages when the existing adapter supports them.
  for(const s of preferred)add(s,term);
  if(mode==='brand')for(const brand of brandNames)for(const s of preferred)for(const q of B.searchTerms(brand,country))add(s,q);
  return {jobs,brands:brandNames,supplier_count:preferred.length};
 }
 function map(packet,job,group,brands,mode){
  if(!job||!packet||!Array.isArray(packet.records)||packet.management_group!==group||!cap.same(packet.page_url,job.url))throw Error('수집 출처 또는 상품군 불일치');
  const checked=cap.validate(packet,job.source.url);const rows=[];
  for(const row of checked.rows){if(G.classify(row.title)!==group)continue;const hits=mode==='brand'?brands.filter(b=>B.matches(b,row)):[];
   // Preserve unclassified brand candidates as review evidence, not falsely assign the search term.
   if(mode==='brand'&&hits.length!==1)continue;
   const source={...job.source,...(hits.length===1?{brandQuery:hits[0]}:{})};
   const v=C.result({...row,origin:'approved_site'},source,group,cap,P);if(v){v.feedCost=null;rows.push(v);}
  }return {rows,rejected:packet.records.length-rows.length};
 }
 const api={LIMIT,plan,map};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenter126Batch=api;
})(typeof window==='undefined'?globalThis:window);
