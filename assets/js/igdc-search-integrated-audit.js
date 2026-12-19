/* IGDC v4.6.3 admin-only: read-only administrator evidence export. Existing controls stay intact. */
(function(global,factory){
 "use strict";
 const api=factory();
 if(typeof module==="object"&&module.exports)module.exports=api;
 if(global?.document){if(global.document.readyState==="loading")global.document.addEventListener("DOMContentLoaded",()=>api.install(global,global.document),{once:true});else api.install(global,global.document);}
})(typeof window!=="undefined"?window:null,function(){
 "use strict";
 const VERSION="4.6.3",LIMIT=5*1024*1024,MAX_ROWS=50000;
 const clean=s=>String(s??"").trim();
 const norm=s=>clean(s).replace(/^\uFEFF/,"").normalize("NFKC").toLowerCase().replace(/[\s_./()%[\]-]/g,"");
 const num=v=>typeof v==="number"&&Number.isFinite(v)&&v>=0?v:null;
 const count=v=>{const s=clean(v);if(!s||/^(?:-|—|n\/a|<\s*\d+)$/i.test(s))return null;if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(s))throw Error("INVALID_COUNT");const n=Number(s.replace(/,/g,""));if(!Number.isSafeInteger(n))throw Error("INVALID_COUNT");return n;};
 function date(v){const s=clean(v),m=/^(\d{4})[-/.]?(\d{2})[-/.]?(\d{2})$/.exec(s);if(!m)return null;const d=`${m[1]}-${m[2]}-${m[3]}`,t=Date.parse(d+"T00:00:00Z");return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===d?d:null;}
 function csv(text){
  if(typeof text!=="string"||text.length>LIMIT)throw Error("CSV_SIZE");
  text=text.replace(/^\uFEFF/,"");
  const counts={",":0,"\t":0,";":0};let q=false;
  for(let i=0;i<Math.min(text.length,16000);i++){const c=text[i];if(c==='"'){if(q&&text[i+1]==='"'){i++;continue;}q=!q;}else if(!q&&(c==="\r"||c==="\n"))break;else if(!q&&Object.hasOwn(counts,c))counts[c]++;}
  const delimiter=Object.keys(counts).sort((a,b)=>counts[b]-counts[a])[0];if(!counts[delimiter])throw Error("CSV_HEADER");
  const rows=[];let row=[],cell="",quoted=false,closed=false;
  function push(){row.push(cell);cell="";closed=false;if(row.length>100)throw Error("CSV_COLUMNS");}
  function line(){push();if(row.some(v=>clean(v)))rows.push(row);row=[];if(rows.length>MAX_ROWS+1)throw Error("CSV_ROWS");}
  for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=c;}
   else if(c===delimiter)push();else if(c==="\r"||c==="\n"){if(c==="\r"&&text[i+1]==="\n")i++;line();}
   else if(c==='"'&&!cell&&!closed)quoted=true;else{if(closed||c==='"')throw Error("CSV_QUOTE");cell+=c;}if(cell.length>16000)throw Error("CSV_CELL");}
  if(quoted)throw Error("CSV_QUOTE");if(row.length||cell||closed)line();if(rows.length<2)throw Error("CSV_EMPTY");
  const headers=rows.shift().map(norm);if(headers.some(v=>!v)||new Set(headers).size!==headers.length||rows.some(r=>r.length!==headers.length))throw Error("CSV_HEADER_OR_COLUMNS");
  return{headers,rows};
 }
 const aliases={
  package:["package name","package_name","패키지 이름"],date:["date","날짜","일자"],source:["traffic source","acquisition channel","트래픽 소스","유입 경로"],utmSource:["utm source","utm 소스"],utmCampaign:["utm campaign","utm 캠페인"],
  impressions:["impressions","store listing impressions","user impressions","노출수","노출","스토어 등록정보 노출수","기기 노출수"],
  clicks:["clicks","store listing clicks","클릭수","클릭","스토어 등록정보 클릭"],
  position:["position","average position","avg position","게재순위","평균 게재순위","평균순위","순위"],
  visitors:["store listing visitors","스토어 등록정보 방문자","스토어 방문자"],
  acquisitions:["store listing acquisitions","스토어 등록정보 획득","스토어 등록정보를 통한 사용자 획득","installers"],
  installClicks:["unique user install clicks","install clicks","순 사용자 설치 클릭","설치 클릭"],
  openClicks:["unique user open clicks","open clicks","열기 클릭"],
  preregClicks:["unique user pre-registration clicks","pre-registration clicks"],
  query:["top queries","query","search term","keyword","검색어","검색키워드","상위 검색어"],
  page:["top pages","page","페이지","상위 페이지"],country:["country","country/region","국가","국가/지역"],language:["language","언어"]
 };
 const sourceKind=s=>{const n=norm(s);return ["googleplaysearch","playstoreorganicsearch","playstoresearchorganic","googleplay검색","플레이스토어자연검색","googleplay검색결과"].includes(n)?"play-search":["googleplayexplore","playstoreorganicbrowse","googleplay탐색","플레이스토어탐색"].includes(n)?"play-explore":n?"other-or-aggregate":"unspecified";};
 function localCsv(text,provider,confirmedPackage=false){
  if(!["google","bing","naver","google-play"].includes(provider))throw Error("INVALID_SOURCE");
  const {headers,rows}=csv(text),cols={};
  for(const [key,list] of Object.entries(aliases)){const a=headers.map((h,i)=>list.map(norm).includes(h)?i:-1).filter(i=>i>=0);if(a.length>1)throw Error("AMBIGUOUS_HEADER");cols[key]=a[0]??-1;}
  if(headers.some(k=>/광고비|광고그룹|adgroup|costperclick|^cpc$|광고캠페인/.test(k)))throw Error("PAID_AD_REPORT");
  const isPlay=provider==="google-play",keys=isPlay?["impressions","clicks","visitors","acquisitions","installClicks","openClicks","preregClicks"]:["impressions","clicks"];
  if(isPlay&&cols.package<0&&!confirmedPackage)throw Error("CONFIRM_PLAYER_PACKAGE");
  if(isPlay&&!keys.some(k=>cols[k]>=0)||!isPlay&&keys.some(k=>cols[k]<0))throw Error("REPORT_METRICS");
  if(!isPlay&&cols.source>=0)throw Error("MIXED_TRAFFIC_REPORT");
  const dimensionKeys=["date","source","query","page","country","language","package"].filter(k=>cols[k]>=0);
  if(!dimensionKeys.length)throw Error("REPORT_DIMENSIONS");
  const metricIndices=new Set([...keys,"position"].map(k=>cols[k]).filter(i=>i>=0));
  const rateHeaders=new Set(["ctr","clickthroughrate","conversionrate","storelistingconversionrate","visitor-to-installerconversionrate"].map(norm));
  const dimensionIndices=headers.map((h,i)=>!metricIndices.has(i)&&!rateHeaders.has(h)?i:-1).filter(i=>i>=0);
  let incomplete=false,dates=[],positionSum=0,positionWeight=0;
  const seen=new Set(),groups={},total={},playRows=[];
  function bucket(){return{rows:0,metrics:Object.fromEntries(keys.map(k=>[k,null])),observed:Object.fromEntries(keys.map(k=>[k,0]))};}
  Object.assign(total,bucket());
  for(const r of rows){
   if(isPlay&&cols.package>=0&&clean(r[cols.package])!=="com.maru.mediaplayer")throw Error("PACKAGE_MISMATCH");
   const dim=dimensionIndices.map(i=>clean(r[i]));
   if(dim.some(v=>/^(?:all|total|전체|합계|모두)$/i.test(v)))throw Error("TOTAL_OR_OVERLAP");
   const id=JSON.stringify(dim);if(seen.has(id))throw Error("DUPLICATE_DIMENSION");seen.add(id);
   if(cols.date>=0){const d=date(r[cols.date]);if(!d)throw Error("INVALID_DATE");dates.push(d);}
   const m=Object.fromEntries(keys.map(k=>[k,cols[k]>=0?count(r[cols[k]]):null]));
   if(!isPlay&&m.clicks!==null&&m.impressions!==null&&m.clicks>m.impressions)throw Error("CLICK_EXCEEDS_IMPRESSIONS");
   const src=cols.source>=0?r[cols.source]:"";const source=sourceKind(src);
   const g=isPlay?(source==="other-or-aggregate"&&["thirdpartyreferrals","adsandreferrals","paidanddirect","서드파티추천","광고및추천"].includes(norm(src))&&norm(cols.utmSource>=0?r[cols.utmSource]:"")==="igdcglobal"?"igdc-referral":source):"exported-rows";
   const b=groups[g]||(groups[g]=bucket());
   if(isPlay)playRows.push({date:cols.date>=0?date(r[cols.date]):null,source:g,term:g==="play-search"&&cols.query>=0&&norm(r[cols.query])!=="other"?clean(r[cols.query]).slice(0,120):null,country:cols.country>=0?clean(r[cols.country]).slice(0,80):null,campaign:g==="igdc-referral"&&cols.utmCampaign>=0&&/^maru_[a-z0-9_]{1,64}$/.test(r[cols.utmCampaign])?r[cols.utmCampaign]:null,metrics:m});
   for(const out of [total,b]){out.rows++;for(const k of keys){if(m[k]===null){if(cols[k]>=0)incomplete=true;continue;}out.metrics[k]=(out.metrics[k]??0)+m[k];out.observed[k]++;if(!Number.isSafeInteger(out.metrics[k]))throw Error("COUNT_OVERFLOW");}}
   if(!isPlay&&cols.position>=0&&m.impressions!==null&&m.impressions>0){const v=clean(r[cols.position]);if(v){const p=Number(v);if(!Number.isFinite(p)||p<=0)throw Error("INVALID_POSITION");positionSum+=p*m.impressions;positionWeight+=m.impressions;}}
  }
  dates=Array.from(new Set(dates)).sort();
  const dims=dimensionKeys.filter(k=>k!=="package");
  // Play unique users cannot be added across dates, countries, terms or overlapping exports.
  // Keep row aggregates only as non-deduplicated row sums, never total users/installs.
  // Web query/page exports may omit rows. Never report the sum as full-site totals.
  const coverage=Object.fromEntries(keys.map(k=>[k,{observedRows:total.observed[k],totalRows:total.rows}]));
  const allWeb=!isPlay&&total.observed.clicks===total.rows&&total.observed.impressions===total.rows&&total.metrics.impressions>0&&dims.length===1;
  return{schema:"igdc-local-console-evidence-v4.5",provider,state:incomplete?"partial-import":"imported",source:"administrator-local-export-not-independently-authenticated",identityEvidence:isPlay?(cols.package>=0?"package-column":"operator-confirmed-package"):"operator-selected-provider",packageName:isPlay?"com.maru.mediaplayer":null,rows:total.rows,dimensions:dims,dateRange:dates.length?{startDate:dates[0],endDate:dates[dates.length-1],daysObserved:dates.length}:null,observedRowSums:total.metrics,groups:Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,{rows:v.rows,observedRowSums:v.metrics,observedMetricRows:v.observed}])),coverage,ctr:allWeb?total.metrics.clicks/total.metrics.impressions:null,weightedPosition:allWeb&&positionWeight===total.metrics.impressions&&positionWeight>0?positionSum/positionWeight:null,notDeduplicated:true,actualSiteTotalVerified:false,rawQueriesIncluded:false,aggregatePlaySearchTermsIncluded:isPlay&&playRows.some(x=>!!x.term),playAcquisition:isPlay?localPlaySummary(playRows):null,note:isPlay?"Row sums only, not deduplicated users. Installation clicks, opens and acquisitions are separate. Actual Play rank unavailable.":"Export rows only; query/page/daily breakdowns and hidden rows may differ from total property statistics."};
 }
 // Analyze administrator-local Play CSV without sending it or inferring rank.
 function localPlaySummary(rows){
  const sum=selected=>{
   const m={};for(const k of ["impressions","clicks","visitors","acquisitions"]){const known=selected.filter(r=>r.metrics[k]!==null);m[k]={rowSum:known.length?known.reduce((a,r)=>a+r.metrics[k],0):null,observedRows:known.length,totalRows:selected.length};}
   const ratio=m.visitors.observedRows===selected.length&&m.acquisitions.observedRows===selected.length&&m.visitors.rowSum>0&&m.acquisitions.rowSum<=m.visitors.rowSum?m.acquisitions.rowSum/m.visitors.rowSum:null;
   return{rows:selected.length,daysObserved:new Set(selected.map(r=>r.date).filter(Boolean)).size,metrics:m,visitorAcquisitionRowRatio:ratio};
  };
  const by=(key,input=rows)=>{const map=new Map();for(const r of input){const label=r[key];if(!label)continue;if(!map.has(label))map.set(label,[]);map.get(label).push(r);}return [...map].map(([label,items])=>({label,...sum(items)})).sort((a,b)=>(b.metrics.visitors.rowSum??b.metrics.impressions.rowSum??-1)-(a.metrics.visitors.rowSum??a.metrics.impressions.rowSum??-1)).slice(0,20);};
  const dates=rows.map(r=>r.date).filter(Boolean).sort(),last=dates[dates.length-1];
  const dated=!!last&&dates.length===rows.length;
  const windows=dated?Object.fromEntries([[0,7,"current7"],[7,7,"previous7"],[0,28,"current28"],[28,28,"previous28"]].map(([offset,days,key])=>{const end=Date.parse(last)-offset*86400000,start=end-(days-1)*86400000,period={startDate:new Date(start).toISOString().slice(0,10),endDate:new Date(end).toISOString().slice(0,10),days},selected=rows.filter(r=>r.date>=period.startDate&&r.date<=period.endDate),observed=new Set(selected.map(r=>r.date)).size;return[key,{period,daysObserved:observed,state:observed===days?"observed-all-dates":observed?"partial":"no-data",channels:by("source",selected)}];})):null;
  return{state:"local-export",channels:by("source"),topSearchTerms:by("term"),topCountries:by("country"),igdcCampaigns:by("campaign"),windows,note:"Aggregate export row sums; not unique users or official rank; missing rows are not zero."};
 }
 async function readFile(file){if(file.size>LIMIT)throw Error("FILE_TOO_LARGE");const b=new Uint8Array(await file.arrayBuffer());const enc=b[0]===255&&b[1]===254?"utf-16le":b[0]===254&&b[1]===255?"utf-16be":"utf-8";return new TextDecoder(enc,{fatal:true}).decode(b);}
 function tokens(win){
  const out=[],seen=new Set(),keys=["osauth.tokens.v2","osauth.tokens.v1","igdc.auth.tokens","igdc.tokens","igdc_auth_tokens","auth0_tokens","auth0spa","igdc_id_token","id_token","auth0_id_token"];
  function add(v,depth){if(depth>3||v==null)return;if(typeof v==="string"){if(v.split(".").length===3&&v.length>35&&v.length<16000){if(!seen.has(v)){seen.add(v);out.push(v);}return;}try{add(JSON.parse(v),depth+1);}catch(_){}}
  else if(Array.isArray(v))v.slice(0,20).forEach(x=>add(x,depth+1));else if(typeof v==="object")["id_token","idToken","access_token","accessToken","token"].forEach(k=>add(v[k],depth+1));}
  try{add(win.IGDCMemberAuth?.getIdToken?.(),0);}catch(_){}try{add(win.osAuth?.getIdToken?.(),0);}catch(_){}
  for(const name of ["localStorage","sessionStorage"])try{for(const k of keys)add(win[name]?.getItem(k),0);}catch(_){}
  return out.slice(0,12);
 }
 async function authorized(win,path,timeout,attempts){
  if(!["/.netlify/functions/admin-organic-search-diagnostic?action=integrated-search-audit","/.netlify/functions/maru-windows-download-metrics"].includes(path)&&!/^\/\.netlify\/functions\/admin-organic-search-diagnostic\?action=search-deep-audit&(?:kind=languages&batch=\d{1,2}|kind=(?:static|global|direct|amplify|baidu)&part=\d{1,2})$/.test(path))throw Error("UNSAFE_ENDPOINT");
  if(!attempts.length)throw Error("ADMIN_LOGIN_REQUIRED");
  for(const token of attempts){const ctrl=new win.AbortController(),timer=win.setTimeout(()=>ctrl.abort(),timeout);
   try{const r=await win.fetch(path,{method:"GET",headers:{Accept:"application/json",Authorization:"Bearer "+token},credentials:"same-origin",cache:"no-store",redirect:"error",signal:ctrl.signal});if(r.status===401||r.status===403)continue;if(!r.ok)throw Error("HTTP_"+r.status);
    const text=await r.text();if(text.length>8000000)throw Error("RESPONSE_TOO_LARGE");const data=JSON.parse(text);if(!data?.ok)throw Error("INVALID_RESPONSE");return data;
   }finally{win.clearTimeout(timer);}
  }throw Error("ADMIN_ACCESS_DENIED");
 }
 function windowsSummary(doc){
  if(doc?.metric!=="download_requests_not_installs"||!doc.byProgram||typeof doc.byProgram!=="object")throw Error("INVALID_WINDOWS_REPORT");
  const programs=Array.isArray(doc.programs)?doc.programs:[];
  const rows=programs.slice(0,100).filter(x=>typeof x?.program==="string"&&/^[a-z][a-z0-9_]{2,63}$/.test(x.program)).map(x=>({program:x.program,name:typeof x.name==="string"?x.name.slice(0,100):null,counts:Object.fromEntries(["day","week","month","year","total"].map(k=>[k,num(doc.byProgram[x.program]?.[k])]))}));
  return{state:"recorded",source:"authorized existing MARU Windows download metrics endpoint",metric:"download_requests_not_installs",timezone:typeof doc.timezone==="string"?doc.timezone.slice(0,60):null,programs:rows,attributionToSearch:null,note:"Download requests, not verified installations or organic-search-attributed downloads."};
 }
 const stateLabel=s=>({connected:"공식 API 연결",measured:"실측",partial:"일부 확인",observed:"공식 자료 확인",recorded:"기록 확인",imported:"로컬 자료", "partial-import":"일부 자료","not-configured":"API 미설정","external-console-required":"콘솔 자료 필요","no-data":"보고된 자료 없음",unavailable:"확인 실패"})[s]||"미확인";
 function safeError(e){return /^[A-Z0-9_]+$/.test(String(e?.message||""))?String(e.message).slice(0,80):"REQUEST_OR_FORMAT_FAILED";}
 // v4.5.1 administrator-only evidence summary; do not change server API schema.
 const ADMIN_REVISION="4.6.3";
 const int=v=>Number.isSafeInteger(v)&&v>=0?v:null;
 const time=v=>typeof v==="string"&&v.length<=40&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
 const obj=v=>v&&typeof v==="object"&&!Array.isArray(v)?v:null;
 function snapshot(doc){
  const t=obj(doc?.technicalReport)||obj(doc), c=obj(t?.transmissionEvidence?.currentRevisionCoverage);
  if(!t||!/^igdc-maru-organic-search-admin-diagnostic-v[\w.-]+$/.test(t.schema||""))return null;
  const a=Array.isArray(c?.adapters)?c.adapters.find(x=>x?.adapter==="indexnow"):null;
  const hash=typeof t.registry?.hash==="string"&&/^[a-f0-9]{64}$/i.test(t.registry.hash)?t.registry.hash:null;
  const target=int(a?.targetCount),accepted=int(a?.accepted),pending=int(a?.pending),retry=int(a?.retry),unseen=int(a?.unseenOrChanged),ready=int(a?.readyToSend);
  const valid=!!(hash&&c?.registryHash===hash&&c.state==="measured"&&["available","empty"].includes(c.checkpointState)&&a?.configured===true&&target===int(c.targetCount)&&target===int(t.registry.total)&&[target,accepted,pending,retry,unseen].every(x=>x!==null)&&accepted+pending+retry+unseen===target);
  const e=t.engine||{},l=t.runLedger?.latest||{};
  return {at:time(t.generatedAt),registryHash:hash,coverage:valid?{target,accepted,pending,retry,unseenOrChanged:unseen,readyToSend:ready,remaining:target-accepted,rate:target?accepted/target:null}:null,lastRunAt:time(l.run_at||e.lastRecordedExecution),lastRunFailed:int(l.failed_count),lastRunCheckpoint:l.checkpoint?.write==="stored"?"stored":"unverified",scheduledTriggerVerified:t.transmissionEvidence?.scheduledTriggerVerified===true||t.operationalEvidence?.execution?.triggerIndependentlyVerified===true,scheduleTimeAligned:t.operationalEvidence?.execution?.scheduleTimeAligned===true,within24Hours:e.runWithin24Hours===true?true:e.runWithin24Hours===false?false:null};
 }
 function compareSnapshots(current,prior){
  if(!prior)return {state:"not-provided"};
  if(!current?.at||!prior.at||Date.parse(current.at)<=Date.parse(prior.at))return {state:"invalid-time-order",previousAt:prior.at};
  const runAdvanced=current.lastRunAt&&prior.lastRunAt?Date.parse(current.lastRunAt)>Date.parse(prior.lastRunAt):null;
  const base={previousAt:prior.at,currentAt:current.at,previousRunAt:prior.lastRunAt,currentRunAt:current.lastRunAt,runAdvanced,automaticTriggerProven:current.scheduledTriggerVerified===true};
  if(!current.coverage||!prior.coverage)return {...base,state:"coverage-unavailable"};
  if(current.registryHash!==prior.registryHash||current.coverage.target!==prior.coverage.target)return {...base,state:"registry-changed",previousCoverage:prior.coverage,currentCoverage:current.coverage};
  return {...base,state:"comparable",previousCoverage:prior.coverage,currentCoverage:current.coverage,acceptedDelta:current.coverage.accepted-prior.coverage.accepted,remainingDelta:current.coverage.remaining-prior.coverage.remaining,note:"Same registry hash and target count; accepted revisions are not indexed URLs. A later run does not prove an automatic trigger."};
 }
 function operationalSummary(report,prior,priorState="not-provided"){
  const t=report?.technicalReport||{},s=snapshot(t),d=report?.deepAudit||{},m=t.multilingualSearch||{},a=t.playASO||{};
  const langs=Array.isArray(m.languages)?[...new Set(m.languages.map(x=>x?.language).filter(x=>typeof x==="string"&&/^[a-z]{2,3}$/.test(x)))]:[];
  const locales=(Array.isArray(a.proposals)?a.proposals.find(x=>x?.appId==="maru-player")?.locales:null)||[];
  const mapped=Array.isArray(locales)?[...new Set(locales.map(x=>x?.siteLanguage).filter(x=>typeof x==="string"&&/^[a-z]{2,3}$/.test(x)))]:[];
  const missing=langs.filter(x=>!mapped.includes(x)), extra=mapped.filter(x=>!langs.includes(x));
  const roots=Array.isArray(d.sitemaps)?d.sitemaps.filter(x=>x?.part===0):[];
  const local=Array.isArray(report?.localEvidence)?report.localEvidence:[];
  const portals=(Array.isArray(report?.portals)?report.portals:[]).map(p=>({name:p.name,configuration:p.configurationState||"unverified",receipt:p.submission?.latestProviderStatus||p.submission?.lastActualProviderReceipt?.status||p.submission?.latestAdapterStatus||null,performance:p.performance?.state||"unverified",localEvidence:local.find(x=>x.provider===({Google:"google",Bing:"bing",Naver:"naver","Google Play":"google-play"}[p.name]))?.state||"not-provided"}));
  const countries=Object.entries(t.registry?.countsByCountry||{}).filter(([k,v])=>/^[A-Z]{2}$/.test(k)&&int(v)!==null&&v>0).map(([country,count])=>({country,count}));
  return{schema:"igdc-operational-summary-v4.5.1",generatedAt:time(t.generatedAt),currentSnapshot:s,comparison:priorState==="invalid"?{state:"invalid-previous-report"}:compareSnapshots(s,prior),technical:{reachable:int(t.overview?.reachable),sampleTotal:int(t.overview?.probesTotal),needsReview:int(t.overview?.needsReview),keyVerified:t.indexNowKey?.verification==="confirmed"?true:t.indexNowKey?.verification?false:null,deepState:d.state||"unavailable",languageSummary:d.languageSummary||null,sitemapRoots:roots.map(x=>({kind:x.kind,state:x.state,issues:x.issues||[],languageLinks:x.languageLinks||null})),routeLinkCoverage:d.routeLinkCoverage||null,registryChangedDuringAudit:d.registryChangedDuringAudit===true},countryCoverage:{countries,publicOnly:true},playLocaleCoverage:{configuredSiteLanguages:langs.length||null,storeLocales:Array.isArray(locales)&&locales.length?locales.length:null,distinctMappedSiteLanguages:mapped.length||null,missingSiteLanguages:langs.length&&mapped.length?missing:null,unexpectedSiteLanguages:langs.length&&mapped.length?extra:null},portals,windowsDownloadRequestsState:report?.windowsDownloadRequests?.state||"unavailable",note:"Read-only observations. Current revision receipts, indexing, impressions, clicks, downloads and installations are distinct. Historical comparison is optional administrator-local data, not independently authenticated."};
 }
 function stageEvidence(v,a,impressions=null,clicks=null){
  if(impressions!==null&&impressions>0&&clicks===0)return "reported-impressions-without-clicks";
  if(v===null||a===null)return "insufficient-visit-or-acquisition-evidence";
  if(v===0&&a===0)return "no-positive-observed-visits";
  if(v>0&&a===0)return "visits-without-reported-acquisitions";
  if(a>0)return "acquisitions-observed";
  return "review-report";
 }
 function growthEvidence(report){
  const g=report?.portals?.find(p=>p.name==="Google")?.performance,p=report?.googlePlay?.acquisitionEvidence;
  const local=report?.localEvidence?.find(x=>x.provider==="google-play");
  const tech=report?.currentRevisionCoverage?.adapters?.find(x=>x.adapter==="indexnow");
  const cur=p?.breakdowns?.traffic_source?.current28,prev=p?.breakdowns?.traffic_source?.previous28;
  return{state:p?.state==="observed"||p?.state==="partial"?"official-play-report":local?.playAcquisition?"local-play-report":"play-evidence-required",urlReceipt:tech?{accepted:tech.accepted,target:tech.targetCount}:null,googleState:g?.state||"unverified",googleSitemaps:g?.sitemaps||null,playState:p?.state||"unverified",currentPlayPeriod:cur?.period||null,previousPlayPeriod:prev?.period||null,channels:cur?.channels||null,previousChannels:prev?.channels||null,changes:p?.changes||null,stageEvidence:Object.fromEntries(["play-search","play-explore","igdc-referral"].map(id=>{const m=cur?.channels?.[id],l=local?.playAcquisition?.channels?.find(x=>x.label===id);return[id,m?.rows?stageEvidence(m.visitorRows===m.rows?m.visitorRowSum:null,m.acquisitionRows===m.rows?m.acquisitionRowSum:null):l?stageEvidence(...["visitors","acquisitions","impressions","clicks"].map(k=>l.metrics[k].observedRows===l.rows?l.metrics[k].rowSum:null)):"insufficient-visit-or-acquisition-evidence"];})),localPlay:local?.playAcquisition||null,actions:[...(!g||g.state==="not-configured"?["CONNECT_SEARCH_CONSOLE_READ_ONLY"]:[]),...(!p||!["observed","partial"].includes(p.state)?["CONNECT_PLAY_REPORTS_OR_IMPORT_CSV"]:[]),"VERIFY_PRODUCTION_STORE_LISTINGS_AND_ANDROID_VITALS"],note:"Do not infer actual growth from receipts or classify missing metrics as zero. Reported acquisition row sums are not deduplicated installations."};
 }
 function install(win,doc){
  const root=doc.getElementById("igdc-organic-search-diagnostic");if(!root||doc.getElementById("igdc-os-integrated-download"))return false;
  const oldActions=root.querySelector(".os-head > div:last-child");if(!oldActions)return false;
  const make=(tag,text)=>{const e=doc.createElement(tag);if(text)e.textContent=text;return e;};
  const downloadBlock=doc.getElementById("maru-win-download-stats"),host=downloadBlock||root;
  const actions=downloadBlock?make("div"):oldActions;
  if(downloadBlock){actions.id="igdc-os-integrated-actions";actions.style.cssText="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:16px;padding-top:14px;border-top:1px solid #c5d9ec";host.appendChild(actions);}
  const actionStyle="display:inline-block;border:1px solid #376b9e;border-radius:7px;padding:9px 13px;font-weight:700;font-size:13px;cursor:pointer";
  const button=make("button","종합 정밀 검증 · JSON 다운로드");button.id="igdc-os-integrated-download";button.type="button";button.className="os-action primary";if(downloadBlock)button.style.cssText=actionStyle+";background:#195b91;color:white";actions.appendChild(button);
  const aso=make("a","Google Play 검색 최적화");aso.href="/admin/play-aso.html";aso.target="_blank";aso.rel="noopener noreferrer";aso.className="os-action";if(downloadBlock)aso.style.cssText=actionStyle+";background:white;color:#174872;text-decoration:none";actions.appendChild(aso);
  const panel=make("details");panel.id="igdc-os-integrated-panel";
  if(downloadBlock){panel.style.cssText="margin-top:12px;padding:12px;border:1px solid #c5d9ec;border-radius:8px;background:#fff;color:#234c76;font-size:13px";const css=make("style","#igdc-os-integrated-panel table{width:100%;border-collapse:collapse;font-size:12px;min-width:490px}#igdc-os-integrated-panel th,#igdc-os-integrated-panel td{padding:8px;border-bottom:1px solid #dce8f5;text-align:left}#igdc-os-integrated-panel th{background:#e9f2fd}#igdc-os-integrated-panel .os-scroll{overflow-x:auto}#igdc-os-integrated-panel summary{cursor:pointer;font-weight:700}");panel.appendChild(css);}
  const summary=make("summary","종합 운영 정밀검증 · 검색 포털 및 MARU 실적");panel.appendChild(summary);
  const help=make("p","기존 점검은 유지됩니다. 종합 버튼 한 번으로 기술 점검, 최근 전송 기록, 공식 API 실적, 선택된 로컬 CSV 및 Windows 다운로드 요청을 JSON에 저장합니다. API 미설정·콘솔 미입력은 0으로 표시하지 않습니다.");help.className="os-muted";panel.appendChild(help);
  const evidenceLink=make("a","선택 사항: 기존 콘솔 CSV 입력 영역 열기");evidenceLink.href="#igdc-organic-search-diagnostic";evidenceLink.style.cssText="display:block;margin:8px 0;color:#174872";panel.appendChild(evidenceLink);
  // Own all input controls missing from the existing administrator HTML.
  const inputArea=make("div");inputArea.id="igdc-os-v450-local-files";inputArea.style.cssText="display:grid;gap:7px;margin:12px 0";
  const fileInput=(id,caption)=>{if(doc.getElementById(id))return;const l=make("label",caption+" ");const f=make("input");f.id=id;f.type="file";f.accept=".csv,text/csv";f.style.maxWidth="100%";l.appendChild(f);inputArea.appendChild(l);};
  fileInput("igdc-os-gsc-csv","Google Search Console CSV");
  fileInput("igdc-os-play-csv","Google Play Console CSV");
  fileInput("igdc-os-bing-csv","Bing Webmaster CSV");
  fileInput("igdc-os-naver-csv","Naver Search Advisor CSV");
  const previousLabel=make("label","이전 진단 JSON (선택 · 전송 진행 비교) ");const previous=make("input");previous.id="igdc-os-previous-audit-json";previous.type="file";previous.accept=".json,application/json";previous.style.maxWidth="100%";previousLabel.appendChild(previous);inputArea.appendChild(previousLabel);
  const privacy=make("p","선택 입력 · CSV 및 이전 JSON은 브라우저에서만 분석하고 서버로 보내지 않습니다.");privacy.className="os-muted";inputArea.appendChild(privacy);panel.appendChild(inputArea);
  const deepLabel=make("label"),deep=make("input");deep.type="checkbox";deep.checked=true;deep.id="igdc-os-v450-deep";deepLabel.appendChild(deep);deepLabel.appendChild(doc.createTextNode(" 다국어 120개 경로·사이트맵 전체 추가 점검 (여러 소규모 요청)"));panel.appendChild(deepLabel);
  const label=make("label"),confirm=make("input");confirm.type="checkbox";confirm.style.width="auto";label.appendChild(confirm);label.appendChild(doc.createTextNode(" Play CSV에 패키지 열이 없는 경우 MARU Media Player 자료임을 확인"));panel.appendChild(label);
  const status=make("p","종합 점검 대기");status.className="os-muted";status.setAttribute("role","status");status.setAttribute("aria-live","polite");panel.appendChild(status);
  const summaryBox=make("div");summaryBox.id="igdc-os-operational-summary";summaryBox.style.cssText="display:grid;gap:6px;margin:10px 0;overflow-wrap:anywhere";panel.appendChild(summaryBox);
  function showOperations(o){
   summaryBox.replaceChildren();const f=(name,value)=>{const line=make("div");line.appendChild(make("strong",name+" : "));line.appendChild(doc.createTextNode(String(value)));summaryBox.appendChild(line);};
   const n=v=>v==null?"미확인":v.toLocaleString("ko-KR"),s=o.currentSnapshot,c=s?.coverage,t=o.technical,p=o.playLocaleCoverage,cmp=o.comparison;
   f("현재 검색 원장 접수",c?`${n(c.accepted)} / ${n(c.target)}개 · ${c.rate===null?"비율 해당 없음":(c.rate*100).toFixed(2)+"%"} · 미접수 ${n(c.remaining)}개`:"미확인");
   f("대기 / 재시도 / 신규·변경",c?`${n(c.pending)} / ${n(c.retry)} / ${n(c.unseenOrChanged)}`:"미확인");
   f("최근 실행",s?.lastRunAt?new Date(s.lastRunAt).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"})+" KST · 실패 "+n(s.lastRunFailed):"미확인");
   f("자동 실행 증거",s?.scheduledTriggerVerified?"독립 확인":s?.scheduleTimeAligned?"예약 시각 일치 · 자동 실행 미확인":"미확인");
   f("이전 진단 비교",cmp.state==="comparable"?`접수 변화 ${cmp.acceptedDelta>=0?"+":""}${n(cmp.acceptedDelta)}개 · 미접수 변화 ${cmp.remainingDelta>=0?"+":""}${n(cmp.remainingDelta)}개 · 최근 실행 ${cmp.runAdvanced===true?"갱신":cmp.runAdvanced===false?"동일 또는 이전":"미확인"}`:({"registry-changed":"원장 변경 · 접수량 직접 비교 불가","not-provided":"이전 JSON 미입력","invalid-previous-report":"이전 JSON 형식 오류","invalid-time-order":"이전 JSON 시각 확인 필요","coverage-unavailable":"접수 자료 부족"}[cmp.state]||"미확인"));
   f("운영 경로",`${n(t.reachable)} / ${n(t.sampleTotal)} · 재검토 ${n(t.needsReview)}개`);
   f("정밀검증",`${({checked:"통과","needs-review":"검토 필요",incomplete:"미완료","incomplete-with-findings":"미완료·검토 필요","not-requested":"미실행",unavailable:"미확인"}[t.deepState]||"미확인")} · 다국어 ${n(t.languageSummary?.received)} / 120 · 검토 ${n(t.languageSummary?.needsReview)} · 사이트맵 루트 ${t.sitemapRoots.length} / 5`);
   const links=t.routeLinkCoverage;
   f("공통 다국어 검색 연결",links?.state==="checked"?`기존 프론트 ${n(links.frontChecked)} / 210 · 검색 안내 ${n(links.guideChecked)} / 60 · 오류 0`:links?.state==="needs-review"?`재검토 · 기존 프론트 ${n(links.frontChecked)} / 210 · 검색 안내 ${n(links.guideChecked)} / 60` : "미확인 · 사이트맵 정밀검증 필요");
   f("공개 상품 국가",o.countryCoverage.countries.length?o.countryCoverage.countries.map(x=>x.country+" "+n(x.count)).join(" / "):"미확인");
   f("Play 언어 대응",`${n(p.storeLocales)}개 스토어 로케일 / ${n(p.distinctMappedSiteLanguages)}개 사이트 언어 · 미대응 ${p.missingSiteLanguages===null?"미확인":p.missingSiteLanguages.join(", ")||"없음"}`);
   f("Windows 다운로드",stateLabel(o.windowsDownloadRequestsState)+" · 설치/검색 기여 별도");
  }
  const table=make("table");table.setAttribute("aria-label","검색 포털별 통합 상태");
  const head=make("thead"),hr=make("tr");["검색 포털","연결·최근 접수","실제 실적 상태","노출 / 클릭"].forEach(t=>hr.appendChild(make("th",t)));head.appendChild(hr);table.appendChild(head);const body=make("tbody");table.appendChild(body);const scroll=make("div");scroll.className="os-scroll";scroll.appendChild(table);panel.appendChild(scroll);
  host.appendChild(panel);
  function show(report){
   const g=(report.portals||[]).find(p=>p.name==="Google")?.performance;
   const d=g?.maruDiscovery; const line=make("div");line.appendChild(make("strong","MARU 일반 검색어 실적 (한국어·영어 표본, 28일) : "));
   const seg=d?.segments?.genericKoEnNonBrand,cur=seg?.current28?.metrics,prev=seg?.previous28?.metrics;
   line.appendChild(doc.createTextNode(cur?`노출 ${cur.impressions.toLocaleString()} / 클릭 ${cur.clicks.toLocaleString()} · 이전 28일 ${prev?`노출 ${prev.impressions.toLocaleString()} / 클릭 ${prev.clicks.toLocaleString()}`:"자료 없음"}`:stateLabel(g?.state==="not-configured"?g.state:seg?.current28?.state||d?.state)+" · 실제 노출 증가 미확인"));summaryBox.appendChild(line);
   for(const [id,label] of [["nonBrandAllLanguages","전체 언어 MARU/마루 미포함 검색어"],["windowsLanding","Windows 다운로드 페이지"],["androidLanding","Android 안내 페이지"],["localizedGuides","다국어 플레이어 안내"]]){
    const x=d?.segments?.[id],a=x?.current28?.metrics,b=x?.previous28?.metrics,l=make("div");l.appendChild(make("strong",label+" (28일) : "));
    l.appendChild(doc.createTextNode(a?`노출 ${a.impressions.toLocaleString()} / 클릭 ${a.clicks.toLocaleString()} · 이전 ${b?`노출 ${b.impressions.toLocaleString()} / 클릭 ${b.clicks.toLocaleString()}`:"미확인"}`:stateLabel(x?.current28?.state||g?.state)));summaryBox.appendChild(l);
   }
   const add=(label,value)=>{const el=make("div");el.appendChild(make("strong",label+" : "));el.appendChild(doc.createTextNode(value));summaryBox.appendChild(el);};
   const fmt=v=>v==null?"미확인":v.toLocaleString("ko-KR");
   const growth=report.growthEvidence||growthEvidence(report),play=report.googlePlay?.acquisitionEvidence;
   const sources=growth.channels,period=growth.currentPlayPeriod;
   const stages={"reported-impressions-without-clicks":"관측 노출 있음·클릭 없음","insufficient-visit-or-acquisition-evidence":"판단 자료 부족","no-positive-observed-visits":"관측 방문 없음","visits-without-reported-acquisitions":"방문 있음·관측 획득 없음","acquisitions-observed":"획득 관측","review-report":"자료 재검토"};
   add("Google Play 공식 성과",sources?stateLabel(play?.state)+" · "+period.startDate+" ~ "+period.endDate+" · 관측일 "+fmt(play?.breakdowns?.traffic_source?.current28?.overall?.daysObserved)+"/"+period.days:"공식 CSV 미연동 · Play Console CSV 입력 또는 읽기 전용 연결 필요");
   for(const [id,label] of [["play-search","Play 검색"],["play-explore","Play 탐색(일반 카테고리 검색 포함)"],["igdc-referral","IGDC 웹 추천 유입"]]){
    const m=sources?.[id],local=growth.localPlay?.channels?.find(x=>x.label===id),d=growth.changes?.[id]?.twentyEightDay;
    add(label,m?.rows?("방문 행합계 "+fmt(m.visitorRowSum)+" / 획득 행합계 "+fmt(m.acquisitionRowSum)+" · 이전 28일 획득 변화 "+fmt(d?.acquisitionRowSumDelta)+" / 이전 7일 획득 변화 "+fmt(growth.changes?.[id]?.sevenDay?.acquisitionRowSumDelta)):local?("로컬 CSV 방문 "+fmt(local.metrics.visitors.rowSum)+" / 획득 "+fmt(local.metrics.acquisitions.rowSum)):"미확인");
    add(label+" 진단",stages[growth.stageEvidence?.[id]]||"판단 자료 부족");
   }
   if(growth.googleSitemaps?.state==="observed")add("Google 등록 사이트맵",growth.googleSitemaps.expected.map(x=>x.url.replace("https://igdcglobal.com","")+(x.registered?" 등록":" 직접 등록 미확인")).join(" · "));
   const terms=g?.actualNonBrandQueries?.rows||[];
   if(terms.length)add("실제 MARU 비브랜드 웹 검색어 상위 표본",terms.slice(0,5).map(x=>x.label+" ("+fmt(x.impressions)+"/"+fmt(x.clicks)+")").join(" · "));
   const playTerms=play?.breakdowns?.traffic_source?.current28?.topSearchTerms||[],campaigns=play?.breakdowns?.traffic_source?.current28?.igdcCampaigns||[];
   if(playTerms.length)add("실제 Play 검색어 표본 방문/획득",playTerms.slice(0,5).map(x=>x.label+" "+fmt(x.visitorRowSum)+"/"+fmt(x.acquisitionRowSum)).join(" · "));
   else if(growth.localPlay?.topSearchTerms?.length)add("로컬 Play 검색어 표본 방문/획득",growth.localPlay.topSearchTerms.slice(0,5).map(x=>x.label+" "+fmt(x.metrics.visitors.rowSum)+"/"+fmt(x.metrics.acquisitions.rowSum)).join(" · "));
   if(campaigns.length)add("IGDC 안내 링크별 관측 유입",campaigns.slice(0,5).map(x=>x.label+" "+fmt(x.visitorRowSum)+"/"+fmt(x.acquisitionRowSum)).join(" · "));
   else if(growth.localPlay?.igdcCampaigns?.length)add("로컬 IGDC 링크별 관측 유입",growth.localPlay.igdcCampaigns.slice(0,5).map(x=>x.label+" "+fmt(x.metrics.visitors.rowSum)+"/"+fmt(x.metrics.acquisitions.rowSum)).join(" · "));
   const countries=play?.breakdowns?.country?.current28?.topCountries||[];
   if(countries.length)add("Play 국가별 방문/획득 행합계",countries.slice(0,5).map(x=>x.label+" "+fmt(x.visitorRowSum)+"/"+fmt(x.acquisitionRowSum)).join(" · "));
   else if(growth.localPlay?.topCountries?.length)add("로컬 Play 국가별 방문/획득",growth.localPlay.topCountries.slice(0,5).map(x=>x.label+" "+fmt(x.metrics.visitors.rowSum)+"/"+fmt(x.metrics.acquisitions.rowSum)).join(" · "));
   body.replaceChildren();for(const p of report.portals||[]){const tr=make("tr"),local=report.localEvidence?.find(x=>x.provider===({"Google":"google","Bing":"bing","Naver":"naver","Google Play":"google-play"}[p.name]));
    const m=p.performance?.metrics,receipt=p.submission?.latestProviderStatus||p.submission?.lastActualProviderReceipt?.status||p.submission?.latestAdapterStatus||"접수 미확인";
    const fields=[p.name,(p.configurationState||"미확인")+" · "+receipt,stateLabel(p.performance?.state)+(local?.state==="imported"||local?.state==="partial-import"?" / 로컬 CSV 있음":""),m?.impressions!=null&&m?.clicks!=null?`${m.impressions.toLocaleString()} / ${m.clicks.toLocaleString()}`:local?.observedRowSums?.impressions!=null||local?.observedRowSums?.clicks!=null?`${local.observedRowSums.impressions??"—"} / ${local.observedRowSums.clicks??"—"} (CSV 행 합계)`:"— / —"];
    fields.forEach(x=>tr.appendChild(make("td",x)));body.appendChild(tr);}
  }
  function save(report){report.adminAuditRevision=ADMIN_REVISION;const blob=new win.Blob([JSON.stringify(report,null,2)+"\n"],{type:"application/json;charset=utf-8"}),url=win.URL.createObjectURL(blob),a=make("a");a.href=url;a.download="IGDC_Search_Integrated_Audit_v4.6.3_"+new Date().toISOString().replace(/[:.]/g,"-")+".json";a.style.display="none";doc.body.appendChild(a);a.click();a.remove();win.setTimeout(()=>win.URL.revokeObjectURL(url),1000);}
  async function imported(){
   const list=[["igdc-os-gsc-csv","google"],["igdc-os-play-csv","google-play"],["igdc-os-bing-csv","bing"],["igdc-os-naver-csv","naver"]];
   return Promise.all(list.map(async([id,provider])=>{const f=doc.getElementById(id)?.files?.[0];if(!f)return{provider,state:"not-provided",metrics:null};try{return localCsv(await readFile(f),provider,confirm.checked);}catch(e){return{provider,state:"invalid-or-unconfirmed",reason:safeError(e),metrics:null};}}));
  }
  async function deepAudit(auth,report){
   const base="/.netlify/functions/admin-organic-search-diagnostic?action=search-deep-audit&",expectedHash=report.technicalReport?.registry?.hash||null;
   const checks={state:"incomplete",languagePages:[],sitemaps:[],errors:[],expectedLanguagePages:null,expectedSitemapRoots:5,registryChangedDuringAudit:false};
   const read=async(params)=>{try{return (await authorized(win,base+params,20000,auth)).report;}catch(e){checks.errors.push({request:params,reason:safeError(e)});return null;}};
   for(const kind of ["global","direct","static","amplify","baidu"]){
    status.textContent="전체 사이트맵 점검 · "+kind;
    const r=await read("kind="+kind+"&part=0");if(!r)continue;checks.sitemaps.push(r);
    if(expectedHash&&r.registryHash&&expectedHash!==r.registryHash)checks.registryChangedDuringAudit=true;
    if(r.state==="index-parts-required"&&Number.isInteger(r.parts)&&r.parts>0&&r.parts<=12){
     for(let part=kind==="baidu"?2:1;part<=r.parts;part++){const child=await read("kind="+kind+"&part="+part);if(child){checks.sitemaps.push(child);if(expectedHash&&child.registryHash&&expectedHash!==child.registryHash)checks.registryChangedDuringAudit=true;}}
    }
   }
   let batches=20;
   for(let batch=0;batch<batches;batch++){
    status.textContent="30개 언어 경로 정밀 점검 · "+(batch+1)+"/"+batches;
    const r=await read("kind=languages&batch="+batch);
    if(!r)continue;
    if(r.schema!=="igdc-search-language-batch-v4.5.0"||r.batch!==batch||!Array.isArray(r.rows)||!Number.isInteger(r.batchCount)||r.batchCount<1||r.batchCount>20){checks.errors.push({request:"languages/"+batch,reason:"BATCH_SCHEMA_MISMATCH"});continue;}
    if(batch===0){batches=r.batchCount;checks.expectedLanguagePages=r.totalExpected;}
    checks.languagePages.push(...r.rows);
   }
   const roots=checks.sitemaps.filter(x=>x.part===0);
   const rootComplete=roots.length===5&&roots.every(x=>{
    if(x.state==="unavailable")return false;
    if(x.state==="index-parts-required")return checks.sitemaps.filter(y=>y.kind===x.kind&&y.part>0&&y.state!=="unavailable").length===x.parts-(x.kind==="baidu"?1:0);
    if(x.state==="needs-review"&&(x.xmlRoot==="sitemapindex"||(x.kind==="baidu"&&x.parts>1)))return false;
    return x.state==="checked"||x.state==="needs-review";
   });
   const staticLinks=roots.find(x=>x.kind==="static")?.languageLinks;
   const guideLinks=checks.sitemaps.find(x=>x.kind==="amplify"&&x.part===1)?.languageLinks||roots.find(x=>x.kind==="amplify")?.languageLinks;
   const validLinks=(x,expected)=>x&&x.checked===expected&&x.invalid===0&&x.missingRoutes===0&&x.unexpected===0;
   checks.routeLinkCoverage={state:!staticLinks||!guideLinks?"unavailable":validLinks(staticLinks,210)&&validLinks(guideLinks,60)?"checked":"needs-review",frontChecked:staticLinks?.checked??null,guideChecked:guideLinks?.checked??null,static:staticLinks||null,amplify:guideLinks||null};
   const distinct=new Set(checks.languagePages.map(x=>x.path));
   const completed=checks.expectedLanguagePages===120&&distinct.size===120&&checks.languagePages.length===120&&rootComplete&&checks.routeLinkCoverage.state!=="unavailable"&&!checks.errors.length&&!checks.registryChangedDuringAudit&&!checks.languagePages.some(x=>x.state==="unavailable")&&!checks.sitemaps.some(x=>x.state==="unavailable");
   const findings=checks.languagePages.filter(x=>x.state==="needs-review").length+checks.sitemaps.filter(x=>x.state==="needs-review").length;
   checks.state=completed?(findings?"needs-review":"checked"):findings?"incomplete-with-findings":"incomplete";
   checks.languageSummary={received:checks.languagePages.length,unique:distinct.size,checked:checks.languagePages.filter(x=>x.state==="checked").length,needsReview:checks.languagePages.filter(x=>x.state==="needs-review").length,unavailable:checks.languagePages.filter(x=>x.state==="unavailable").length,hybridDirection:checks.languagePages.filter(x=>x.directionMode==="ltr-shell-rtl-text-css").length};
   checks.note="Technical checks only; no search indexing, rank or traffic guarantee.";
   return checks;
  }
  let busy=false;
  button.addEventListener("click",async()=>{
   if(busy)return;busy=true;button.disabled=true;panel.open=true;summaryBox.replaceChildren();status.textContent="공개 경로·전송 기록·공식 검색 실적을 읽기 전용으로 점검 중입니다.";
   try{
    const auth=tokens(win);
    const [technical,windows,local]=await Promise.allSettled([authorized(win,"/.netlify/functions/admin-organic-search-diagnostic?action=integrated-search-audit",45000,auth),authorized(win,"/.netlify/functions/maru-windows-download-metrics",20000,auth),imported()]);
    if(technical.status!=="fulfilled"||technical.value.report?.schema!=="igdc-integrated-search-audit-v4.5.0"){
     const error=technical.status==="rejected"?safeError(technical.reason):"SERVER_VERSION_MISMATCH";save({schema:"igdc-integrated-search-audit-error-v4.5.0",generatedAt:new Date().toISOString(),readOnly:true,error,localEvidence:local.status==="fulfilled"?local.value:null,windowsDownloadRequests:windows.status==="fulfilled"?(()=>{try{return windowsSummary(windows.value);}catch(_){return{state:"unavailable",reason:"INVALID_WINDOWS_REPORT"};}})():{state:"unavailable"},technicalReport:null});status.textContent="종합 점검 미완료 · "+error+" · 오류 JSON 저장 요청";return;
    }
    const report=technical.value.report;if(report.version!==ADMIN_REVISION)report.versionAdvisory="Server and administrator asset revisions differ; redeploy and refresh before treating new evidence as current.";report.localEvidence=local.status==="fulfilled"?local.value:null;
    for(const p of report.portals||[]){const provider=({"Google":"google","Bing":"bing","Naver":"naver","Google Play":"google-play"})[p.name];if(provider)p.localEvidence=report.localEvidence?.find(x=>x.provider===provider)||null;}
    try{report.windowsDownloadRequests=windows.status==="fulfilled"?windowsSummary(windows.value):{state:"unavailable",reason:safeError(windows.reason)};}catch(e){report.windowsDownloadRequests={state:"unavailable",reason:safeError(e)};}
    if(deep.checked){try{report.deepAudit=await deepAudit(auth,report);}catch(e){report.deepAudit={state:"incomplete",reason:safeError(e)};}}
    else report.deepAudit={state:"not-requested"};
    let prior=null,priorState="not-provided";
    const previousFile=previous.files?.[0];if(previousFile){try{prior=snapshot(JSON.parse(await readFile(previousFile)));priorState=prior&&prior.at?"provided":"invalid";}catch(_){priorState="invalid";}}
    report.growthEvidence=growthEvidence(report);report.adminAuditRevision=ADMIN_REVISION;report.operationalSummary=operationalSummary(report,prior,priorState);showOperations(report.operationalSummary);show(report);
    report.downloadedAt=new Date().toISOString();save(report);
    status.textContent=(report.versionAdvisory?"서버·관리자 버전 불일치 · ":"")+(report.technicalState==="unavailable"?"기술 점검 일부 미완료 · ":"")+"종합 JSON 저장 요청 완료 · 포털 "+report.portalCount+"개 · 정밀점검 "+(report.deepAudit?.state||"미확인")+" · 미확인 실적은 미확인으로 기록했습니다.";
   }catch(e){status.textContent="종합 점검 오류 · "+safeError(e);try{save({schema:"igdc-integrated-search-audit-error-v4.5.0",readOnly:true,generatedAt:new Date().toISOString(),error:safeError(e)});}catch(_){}}
   finally{busy=false;button.disabled=false;}
  });
  return true;
 }
 return{VERSION,ADMIN_REVISION,csv,localCsv,windowsSummary,tokens,install,sourceKind,authorized,snapshot,compareSnapshots,operationalSummary,growthEvidence,localPlaySummary,stageEvidence};
});
