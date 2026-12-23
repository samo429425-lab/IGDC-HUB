"use strict";
/* Read-only official search evidence; never submit, mutate, or log credentials.
   Fixed origins, bounded responses, explicit missing states, no inferred ranks. */
const crypto=require("node:crypto");
const VERSION="4.7.0";
const PLAY_REPORT=require("./igdc-play-acquisition.v1");
const VITALS=require("./igdc-play-vitals.v1");
const ORIGIN="https://igdcglobal.com";
const DAY=86400000, MAX_BYTES=2*1024*1024, TIMEOUT=6500;
const targets=[
 ["platform","IGDC Global Platform",ORIGIN+"/home.html","platform-home"],
 ["windows","MARU Windows",ORIGIN+"/maru-download.html","maru-windows"],
 ["android","MARU Android",ORIGIN+"/maru-android.html","maru-android"],
 ["distribution","IGDC Distribution",ORIGIN+"/distributionhub.html","distribution"]
];
const dateISO=n=>new Date(n).toISOString().slice(0,10);
const finite=v=>typeof v==="number"&&Number.isFinite(v)&&v>=0?v:null;
const integer=v=>Number.isSafeInteger(v)&&v>=0?v:null;
const ctr=(c,i)=>c!==null&&i!==null&&i>0?c/i:null;
const missing=(state,reason)=>({state,reason,metrics:null});
function fail(code,status){throw Object.assign(new Error(code),{code,httpStatus:status||null});}
function safeFailure(e){return{state:"unavailable",reason:/^[A-Z_]+$/.test(e?.code||"")?e.code:"REQUEST_FAILED",httpStatus:[400,401,403,404,429,500,502,503,504].includes(e?.httpStatus)?e.httpStatus:null,metrics:null};}
function ranges(now=Date.now()){
 const last=Date.parse(dateISO(now-4*DAY)+"T00:00:00Z");
 const range=(offset,days)=>({startDate:dateISO(last-(offset+days-1)*DAY),endDate:dateISO(last-offset*DAY),days});
 return{current28:range(0,28),previous28:range(28,28),current7:range(0,7),previous7:range(7,7)};
}
async function request(url,options={},fetcher=globalThis.fetch){
 const u=new URL(url);
 if(u.protocol!=="https:"||!["oauth2.googleapis.com","www.googleapis.com","searchconsole.googleapis.com","ssl.bing.com","playdeveloperreporting.googleapis.com","api.github.com"].includes(u.hostname)||u.username||u.password||u.port)fail("INVALID_PROVIDER_ENDPOINT");
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),TIMEOUT);
 try{
  const res=await fetcher(u.href,{...options,signal:controller.signal,redirect:"error",cache:"no-store"});
  if(!res.ok)fail("PROVIDER_HTTP_ERROR",res.status);
  const declared=Number(res.headers?.get("content-length")||0);
  if(declared>MAX_BYTES)fail("PROVIDER_RESPONSE_TOO_LARGE");
  let text;
  if(res.body?.getReader){
   const reader=res.body.getReader();let bytes=0;const chunks=[];
   try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>MAX_BYTES){await reader.cancel();fail("PROVIDER_RESPONSE_TOO_LARGE");}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
   text=Buffer.concat(chunks).toString("utf8");
  }else{text=await res.text();if(Buffer.byteLength(text)>MAX_BYTES)fail("PROVIDER_RESPONSE_TOO_LARGE");}
  try{return JSON.parse(text);}catch(_){fail("PROVIDER_RESPONSE_FORMAT");}
 }catch(e){if(e.code)throw e;if(controller.signal.aborted)fail("PROVIDER_TIMEOUT");fail("PROVIDER_NETWORK_ERROR");}
 finally{clearTimeout(timer);}
}
function property(env){
 const p=String(env.IGDC_GSC_SITE_URL||"sc-domain:igdcglobal.com").trim();
 if(!["sc-domain:igdcglobal.com",ORIGIN+"/"].includes(p))fail("INVALID_GOOGLE_PROPERTY");
 return p;
}
function serviceAccount(env){
 const raw=String(env.IGDC_GSC_SERVICE_ACCOUNT_JSON||"").trim();
 if(!raw)return null;
 let a;try{a=JSON.parse(raw);}catch(_){fail("INVALID_GOOGLE_CREDENTIAL");}
 if(a?.type!=="service_account"||typeof a.client_email!=="string"||!a.client_email.endsWith(".gserviceaccount.com")||typeof a.private_key!=="string"||!a.private_key.includes("PRIVATE KEY"))fail("INVALID_GOOGLE_CREDENTIAL");
 return a;
}
function signedAssertion(a,now){
 const b64=v=>Buffer.from(JSON.stringify(v)).toString("base64url"),iat=Math.floor(now/1000);
 const data=b64({alg:"RS256",typ:"JWT"})+"."+b64({iss:a.client_email,scope:"https://www.googleapis.com/auth/webmasters.readonly",aud:"https://oauth2.googleapis.com/token",iat,exp:iat+600});
 try{return data+"."+crypto.sign("RSA-SHA256",Buffer.from(data),a.private_key).toString("base64url");}catch(_){fail("INVALID_GOOGLE_CREDENTIAL");}
}
function googleMetric(doc){
 if(!doc||typeof doc!=="object"||Array.isArray(doc)||doc.error)fail("PROVIDER_RESPONSE_FORMAT");
 if(doc.rows===undefined||(Array.isArray(doc.rows)&&doc.rows.length===0))return missing("no-data","No row returned; not interpreted as zero.");
 if(!Array.isArray(doc.rows)||doc.rows.length!==1)fail("PROVIDER_RESPONSE_FORMAT");
 const row=doc.rows[0],clicks=finite(row?.clicks),impressions=finite(row?.impressions),position=finite(row?.position);
 if(clicks===null||impressions===null||clicks>impressions)fail("INVALID_PROVIDER_METRICS");
 return{state:"measured",metrics:{clicks,impressions,ctr:ctr(clicks,impressions),averagePosition:impressions>0&&position>0?position:null}};
}
function delta(current,previous){
 if(current?.state!=="measured"||previous?.state!=="measured")return null;
 const one=k=>{const a=current.metrics[k],b=previous.metrics[k];return a===null||b===null?null:{difference:a-b,changePercent:b===0?null:(a-b)/b*100};};
 return{impressions:one("impressions"),clicks:one("clicks")};
}
async function google(env,fetcher,now){
 let a,p;
 try{a=serviceAccount(env);p=property(env);}catch(e){return safeFailure(e);}
 if(!a)return missing("not-configured","Authorized Search Console service account is not configured.");
 try{
  const assertion=signedAssertion(a,now);
  const tokenDoc=await request("https://oauth2.googleapis.com/token",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion}).toString()},fetcher);
  if(typeof tokenDoc.access_token!=="string"||!tokenDoc.access_token||tokenDoc.access_token.length>8192)fail("PROVIDER_TOKEN_MISSING");
  const headers={authorization:"Bearer "+tokenDoc.access_token,"content-type":"application/json"};
  const period=ranges(now);
  // Bounded provider work: do not start more requests after the time budget.
  const started=Date.now(),queue=[];let active=0;
  function drain(){while(active<8&&queue.length){const j=queue.shift();if(Date.now()-started>16000){j.reject(Object.assign(new Error("AUDIT_BUDGET_EXCEEDED"),{code:"AUDIT_BUDGET_EXCEEDED"}));continue;}active++;Promise.resolve().then(j.run).then(j.resolve,j.reject).finally(()=>{active--;drain();});}}
  const limited=(url,opts)=>new Promise((resolve,reject)=>{queue.push({run:()=>request(url,opts,fetcher),resolve,reject});drain();});
  async function query(range,page,term,extraFilters=[]){
   try{
    const body={startDate:range.startDate,endDate:range.endDate,type:"web",dataState:"final",rowLimit:1,aggregationType:page||extraFilters.some(f=>f.dimension==="page")?"auto":"byProperty"};
    if(page||term||extraFilters.length)body.dimensionFilterGroups=[{filters:[...(page?[{dimension:"page",operator:"equals",expression:page}]:[]),...(term?[{dimension:"query",operator:"equals",expression:term}]:[]),...extraFilters]}];
    const res=await limited("https://www.googleapis.com/webmasters/v3/sites/"+encodeURIComponent(p)+"/searchAnalytics/query",{method:"POST",headers,body:JSON.stringify(body)});
    return{...googleMetric(res),period:range};
   }catch(e){return{...safeFailure(e),period:range};}
  }
  async function inspect(url){
   try{
    const result=await limited("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect",{method:"POST",headers,body:JSON.stringify({inspectionUrl:url,siteUrl:p,languageCode:"en-US"})});
    const x=result?.inspectionResult?.indexStatusResult;
    if(!x||typeof x!=="object")fail("PROVIDER_RESPONSE_FORMAT");
    const text=v=>typeof v==="string"?v.slice(0,220):null;
    const safeCanonical=v=>{try{const u=new URL(v);return u.protocol==="https:"&&u.hostname==="igdcglobal.com"&&!u.username&&!u.password?u.origin+u.pathname:null;}catch(_){return null;}};
    return{state:"observed",url,verdict:text(x.verdict),coverageState:text(x.coverageState),indexingState:text(x.indexingState),robotsTxtState:text(x.robotsTxtState),pageFetchState:text(x.pageFetchState),lastCrawlTime:text(x.lastCrawlTime),googleCanonical:safeCanonical(x.googleCanonical),userCanonical:safeCanonical(x.userCanonical),note:"Google indexed version only, not a live crawl or exhaustive index count."};
   }catch(e){return{...safeFailure(e),url};}
  }
  // Confirm the declared sitemap URLs in the actual verified Google property.
  // A registered sitemap is not an indexed URL or ranking receipt.
  async function propertyAccess(){
   try{const x=await limited("https://www.googleapis.com/webmasters/v3/sites/"+encodeURIComponent(p),{method:"GET",headers});
    if(x?.siteUrl!==p||!["siteOwner","siteFullUser","siteRestrictedUser","siteUnverifiedUser"].includes(x.permissionLevel))fail("GOOGLE_PROPERTY_RESPONSE_INVALID");
    return{state:x.permissionLevel==="siteUnverifiedUser"?"unverified":"observed",property:p,permissionLevel:x.permissionLevel};
   }catch(e){return safeFailure(e)}
  }
  async function sitemapStatus(){
   const expected=["/sitemap.xml","/sitemap-global.xml","/.netlify/functions/igdc-amplify-sitemap","/.netlify/functions/igdc-amplify-baidu-sitemap"].map(x=>ORIGIN+x);
   try{
    const doc=await limited("https://www.googleapis.com/webmasters/v3/sites/"+encodeURIComponent(p)+"/sitemaps",{method:"GET",headers});
    if(!doc||typeof doc!=="object"||Array.isArray(doc)||doc.error||doc.sitemap!==undefined&&!Array.isArray(doc.sitemap))fail("PROVIDER_RESPONSE_FORMAT");
    const rows=doc.sitemap||[];
    return{state:"observed",expected:expected.map(url=>{const x=rows.find(x=>x?.path===url);const count=v=>typeof v==="string"&&/^\d+$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):integer(v);return{url,registered:!!x,lastSubmitted:typeof x?.lastSubmitted==="string"?x.lastSubmitted.slice(0,40):null,lastDownloaded:typeof x?.lastDownloaded==="string"?x.lastDownloaded.slice(0,40):null,pending:typeof x?.isPending==="boolean"?x.isPending:null,errors:count(x?.errors),warnings:count(x?.warnings)};}),note:"Exact registered sitemap paths only; absent registration does not mean a robots-declared sitemap is undiscovered."};
   }catch(e){return safeFailure(e)}
  }
  async function breakdown(dimension,filters){
   try{
    const body={startDate:period.current28.startDate,endDate:period.current28.endDate,type:"web",dataState:"final",dimensions:[dimension],rowLimit:30,aggregationType:"auto",dimensionFilterGroups:[{filters}]};
    const doc=await limited("https://www.googleapis.com/webmasters/v3/sites/"+encodeURIComponent(p)+"/searchAnalytics/query",{method:"POST",headers,body:JSON.stringify(body)});
    if(!doc||typeof doc!=="object"||Array.isArray(doc)||doc.error||doc.rows!==undefined&&!Array.isArray(doc.rows))fail("PROVIDER_RESPONSE_FORMAT");
    const rows=doc.rows||[];if(rows.length>30)fail("PROVIDER_RESPONSE_FORMAT");
    const list=rows.map(x=>{
     if(!Array.isArray(x.keys)||x.keys.length!==1||typeof x.keys[0]!=="string"||!x.keys[0]||x.keys[0].length>500)fail("INVALID_PROVIDER_METRICS");
     const m=googleMetric({rows:[x]});return{label:x.keys[0].slice(0,180),...m.metrics};
    });
    return {state:list.length?"observed":"no-data",period:period.current28,dimension,rows:list,note:"Up to 30 reported rows ordered by provider; anonymized/suppressed queries and lower-ranked rows are not included."};
   }catch(e){return safeFailure(e)}
  }
  // One token exchange, one parallel bounded batch; no URL submission.
  const watchTerms=["MARU Media Player","video player","media player","마루 미디어 플레이어","동영상 플레이어","미디어 플레이어","비디오 플레이어"];
  // Include both known canonical variants; query filters exclude unrelated IGDC pages.
  const playerPage={dimension:"page",operator:"includingRegex",expression:"^https://igdcglobal[.]com/(maru-download|maru-android|igdc-amplify-maru(-[a-z]{2,3})?)([.]html)?$"};
  const brand={dimension:"query",operator:"includingRegex",expression:"(?i)(maru|마루)"};
  const nonBrand={...brand,operator:"excludingRegex"};
  const generic={dimension:"query",operator:"includingRegex",expression:"(?i)(video player|media player|audio player|subtitle|playback speed|frame capture|동영상 플레이어|미디어 플레이어|비디오 플레이어|영상 플레이어|자막|배속|프레임 캡처|mp4)"};
  const pageFamily=name=>({dimension:"page",operator:"includingRegex",expression:"^https://igdcglobal[.]com/"+name+"([.]html)?$"});
  const scopes=[{id:"allPlayerPages",filters:[playerPage]},{id:"brandMatched",filters:[playerPage,brand]},{id:"genericKoEnNonBrand",filters:[playerPage,nonBrand,generic]},
   {id:"nonBrandAllLanguages",filters:[playerPage,nonBrand]},
   {id:"windowsLanding",filters:[pageFamily("maru-download")]},
   {id:"androidLanding",filters:[pageFamily("maru-android")]},
   {id:"localizedGuides",filters:[pageFamily("igdc-amplify-maru(-[a-z]{2,3})?")]}];
  const coreTerms={dimension:"query",operator:"includingRegex",expression:"(?i)^(media player|video player|미디어 플레이어|비디오 플레이어|동영상 플레이어)$"};
  const productPage={dimension:"page",operator:"includingRegex",expression:"^https://igdcglobal[.]com/product/[^/?#]+(/([A-Z]{2}))?/?([?].*)?$"};
  const [jobs,playerJobs,sitemaps,actualNonBrandQueries,countries,guideIndexSamples,propertyEvidence,coreWindows,coreAndroid,coreGuides,productCurrent,productPrevious,productQueries,productCountries]=await Promise.all([
   Promise.all([...Object.values(period).map(r=>query(r)),...targets.map(t=>query(period.current28,t[2])),...targets.map(t=>inspect(t[2])),...watchTerms.map(term=>query(period.current28,null,term,[playerPage]))]),
   Promise.all(scopes.flatMap(({filters})=>[query(period.current28,null,null,filters),query(period.previous28,null,null,filters)])),sitemapStatus(),breakdown("query",[playerPage,nonBrand]),breakdown("country",[playerPage]),Promise.all(["/igdc-amplify-maru.html","/igdc-amplify-maru-en.html","/igdc-amplify-maru-ja.html"].map(path=>inspect(ORIGIN+path))),propertyAccess(),breakdown("query",[pageFamily("maru-download"),coreTerms]),breakdown("query",[pageFamily("maru-android"),coreTerms]),breakdown("query",[pageFamily("igdc-amplify-maru(-[a-z]{2,3})?"),coreTerms]),query(period.current28,null,null,[productPage]),query(period.previous28,null,null,[productPage]),breakdown("query",[productPage]),breakdown("country",[productPage])]);
  const maruDiscovery={state:playerJobs.every(x=>x.state==="measured")?"measured":playerJobs.some(x=>x.state==="measured")?"partial":playerJobs.some(x=>x.state==="unavailable")?"unavailable":"no-data",scope:"Player landing pages and localized guide URLs; Google page-filtered web search",segments:Object.fromEntries(scopes.map(({id},i)=>[id,{current28:playerJobs[i*2],previous28:playerJobs[i*2+1],change:delta(playerJobs[i*2],playerJobs[i*2+1])}])),note:"Generic segment covers selected Korean/English terms only. The all-language segment excludes only literal MARU/마루 matches, not every possible brand spelling or anonymized query. Windows/Android landing and localized guide metrics are distinct page scopes, not platform installation attribution. Segments may not sum to total. Suppressed/missing queries are not zero. Download or install attribution is not measured."};
  const windows=Object.fromEntries(Object.keys(period).map((k,i)=>[k,jobs[i]]));
  const pages=targets.map((t,i)=>({id:t[0],url:t[2],performance:jobs[4+i],indexInspection:jobs[4+targets.length+i]}));
  const queryWatch=watchTerms.map((term,i)=>({term,...jobs[4+targets.length*2+i]}));
  const primaryTerms={scope:"Exact short generic queries, page families separated; not live rank or Play search.",windows:coreWindows,android:coreAndroid,guides:coreGuides};
  const productDiscovery={current28:productCurrent,previous28:productPrevious,change:delta(productCurrent,productPrevious),queries:productQueries,countries:productCountries,note:"Public product detail URLs only; historical search records can include withdrawn pages. Not verified current publication, sale or download attribution."};
  const allJobs=[...jobs,...playerJobs,sitemaps,actualNonBrandQueries,countries,...guideIndexSamples,propertyEvidence,coreWindows,coreAndroid,coreGuides,productCurrent,productPrevious,productQueries,productCountries]; const good=allJobs.some(x=>x.state==="measured"||x.state==="observed"),bad=allJobs.some(x=>["unavailable","unverified"].includes(x.state));
  return{state:good?(bad?"partial":"connected"):bad?"unavailable":"no-data",source:"Google Search Console API",observedAt:new Date(now).toISOString(),property:p,metrics:windows.current28.metrics,windows,changes:{sevenDay:delta(windows.current7,windows.previous7),twentyEightDay:delta(windows.current28,windows.previous28)},pages,queryWatch,primaryTerms,productDiscovery,maruDiscovery,sitemaps,actualNonBrandQueries,countries,guideIndexSamples,propertyEvidence,queryWatchScope:"Seven exact editorial seed queries scoped to player pages; missing rows remain unknown.",note:"Final web-search data only. Page metrics are exact canonical URL samples, not totals for each whole product family. Missing rows are not zero; averages are supplied by Google."};
 }catch(e){return safeFailure(e);}
}
function bingDate(v){
 if(typeof v!=="string")return null;
 let m=/^\/Date\((-?\d+)([+-])(\d{2})(\d{2})\)\/$/.exec(v);
 if(m){if(Number(m[3])>23||Number(m[4])>59)return null;const n=Number(m[1])+(m[2]==="-"?-1:1)*(Number(m[3])*60+Number(m[4]))*60000;return Number.isFinite(n)&&Math.abs(n)<=8.64e15?dateISO(n):null;}
 m=/^(\d{4}-\d{2}-\d{2})(?:T.*)?$/.exec(v);
 if(!m)return null;const n=Date.parse(m[1]+"T00:00:00Z");return Number.isFinite(n)&&dateISO(n)===m[1]?m[1]:null;
}
function bingWindows(doc,now){
 if(!Array.isArray(doc?.d)||doc.d.length>5000)fail("PROVIDER_RESPONSE_FORMAT");
 const by=new Map();
 for(const x of doc.d){
  const date=bingDate(x?.Date),clicks=integer(x?.Clicks),impressions=integer(x?.Impressions);
  if(!date||clicks===null||impressions===null||clicks>impressions||by.has(date))fail("INVALID_PROVIDER_METRICS");
  by.set(date,{date,clicks,impressions});
 }
 const period=ranges(now),windows={};
 for(const [k,r] of Object.entries(period)){
  const rows=[...by.values()].filter(x=>x.date>=r.startDate&&x.date<=r.endDate),days=rows.length;
  if(!days){windows[k]={...missing("no-data","No daily rows in period."),period:r,daysObserved:0};continue;}
  const clicks=rows.reduce((n,x)=>n+x.clicks,0),impressions=rows.reduce((n,x)=>n+x.impressions,0);
  windows[k]={state:days===r.days?"measured":"partial-days",period:r,daysObserved:days,metrics:{clicks,impressions,ctr:ctr(clicks,impressions),averagePosition:null}};
 }
 return{state:Object.values(windows).some(x=>x.state==="measured")?"connected":Object.values(windows).some(x=>x.state==="partial-days")?"partial":"no-data",source:"Bing Webmaster GetRankAndTrafficStats",property:ORIGIN+"/",metrics:windows.current28.state==="measured"?windows.current28.metrics:null,windows,changes:{sevenDay:delta(windows.current7,windows.previous7),twentyEightDay:delta(windows.current28,windows.previous28)},note:"Bing site-level data includes multiple search verticals (web, chat, news, images and others). Partial days are not filled with zero; do not compare directly with Google's web-only figures."};
}
function bingQueries(doc){
 if(!Array.isArray(doc?.d)||doc.d.length>10000)fail("INVALID_BING_QUERY_RESPONSE");
 const cleanRows=doc.d.map(x=>{
  const date=bingDate(x?.Date),query=x?.Query,clicks=integer(x?.Clicks),impressions=integer(x?.Impressions);
  if(!date||typeof query!=="string"||!query.trim()||query.length>500||clicks===null||impressions===null||clicks>impressions)fail("INVALID_BING_QUERY_ROW");
  return{label:query.slice(0,180),date,clicks,impressions,averageImpressionPosition:finite(x.AvgImpressionPosition)>0?x.AvgImpressionPosition:null,averageClickPosition:finite(x.AvgClickPosition)>0?x.AvgClickPosition:null};
 });
 const sorted=[...cleanRows].sort((a,b)=>b.impressions-a.impressions);
 return{state:sorted.length?"observed":"no-data",rows:sorted.slice(0,30),maruBrandMatched:sorted.filter(x=>/maru|마루/i.test(x.label)).slice(0,20),scope:"Site-level provider top-query rows, updated weekly. No URL-level attribution, no 28-day totals or Play rankings."};
}
async function bing(env,fetcher,now){
 const key=String(env.IGDC_BING_WEBMASTER_API_KEY||"").trim();
 if(!key)return missing("not-configured","Authorized Bing Webmaster API key is not configured.");
 if(key.length>512||/[\s\u0000-\u001f]/.test(key))return missing("unavailable","INVALID_BING_CREDENTIAL");
 try{
  const u=new URL("https://ssl.bing.com/webmaster/api.svc/json/GetRankAndTrafficStats");
  u.search=new URLSearchParams({siteUrl:ORIGIN+"/",apikey:key}).toString();
  const q=new URL(u);q.pathname="/webmaster/api.svc/json/GetQueryStats";
  const [traffic,queries]=await Promise.all([
   request(u.href,{headers:{accept:"application/json"}},fetcher).then(x=>bingWindows(x,now)).catch(safeFailure),
   request(q.href,{headers:{accept:"application/json"}},fetcher).then(bingQueries).catch(safeFailure)
  ]);
  return{...traffic,state:["unavailable","no-data"].includes(traffic.state)&&queries.state==="observed"?"partial":traffic.state==="connected"&&queries.state==="unavailable"?"partial":traffic.state,queryEvidence:queries};
 }catch(e){return safeFailure(e);}
}
const PORTAL_GUIDES={
 "Google":{url:"https://search.google.com/search-console",mode:"official-read-api",action:"CONNECT_SEARCH_CONSOLE_READ_ONLY"},
 "Bing":{url:"https://www.bing.com/webmasters/",mode:"official-read-api",action:"CONNECT_BING_WEBMASTER_KEY"},
 "Google Play":{url:"https://play.google.com/console/",mode:"official-read-report-or-import",action:"CONNECT_PLAY_REPORTS_OR_IMPORT_CSV"},
 "Naver":{url:"https://searchadvisor.naver.com/",mode:"owner-console",action:"VERIFY_SITE_OWNERSHIP_AND_EXPORT_NAVER_REPORT"},
 "Daum":{url:"https://register.search.daum.net/",mode:"registration-review",action:"VERIFY_DAUM_REGISTRATION"},
 "Yahoo":{url:"https://search.yahoo.com/",mode:"manual-public-search",action:"VERIFY_PUBLIC_RESULTS_SEPARATELY"},
 "DuckDuckGo":{url:"https://duckduckgo.com/",mode:"manual-public-search",action:"VERIFY_PUBLIC_RESULTS_SEPARATELY"},
 "Yandex":{url:"https://webmaster.yandex.com/",mode:"owner-console",action:"VERIFY_YANDEX_OWNERSHIP_AND_QUERY_REPORT"},
 "Baidu":{url:"https://ziyuan.baidu.com/",mode:"owner-console",action:"VERIFY_BAIDU_OWNERSHIP_AND_AUTHORIZED_ADAPTER"},
 "Naver Blog / 생활정보 산책":{url:"https://blog.naver.com/smartlivingcafe",mode:"owner-blog-statistics",action:"CHECK_BLOG_STATISTICS_SEPARATELY"},
 "Bilibili":{url:null,mode:"content-platform-not-web-engine",action:"CHECK_OWN_CONTENT_ANALYTICS_IF_PUBLISHED"},
 "China Search":{url:null,mode:"explicit-authorized-adapter",action:"VERIFY_PROVIDER_AND_PERMISSION"},
 "Regional Search":{url:null,mode:"explicit-authorized-adapter",action:"VERIFY_PROVIDER_AND_PERMISSION"}
};
function portalGuide(name,performance){
 const guide=PORTAL_GUIDES[name];if(!guide)return null;
 const state=performance?.state||"unverified",httpStatus=performance?.httpStatus??null;
 const nextAction=state==="unavailable"&&[401,403].includes(httpStatus)?"VERIFY_PROVIDER_PERMISSION":state==="unavailable"&&httpStatus===429?"RETRY_AFTER_PROVIDER_LIMIT":state==="unavailable"?"CHECK_PROVIDER_RESPONSE_AND_CONFIGURATION":["connected","observed","measured"].includes(state)?"REVIEW_REPORTED_RESULTS":state==="no-data"?"CHECK_PERIOD_AND_REPORT_AVAILABILITY":guide.action;
 return{...guide,state,nextAction,propertyAccessVerified:name==="Google"&&performance?.propertyEvidence?performance.propertyEvidence.state==="observed":null,ownershipVerified:name==="Google"&&performance?.propertyEvidence?.state==="observed"?performance.propertyEvidence.permissionLevel==="siteOwner":null,note:"Connection, ownership, submission and actual search exposure are distinct."};
}
function receipt(report,name){
 const last=report?.runLedger?.latest,adapters=report?.transmissionEvidence?.checkpoint?.adapters||{};
 const pick=name==="Bing"||name==="Naver"?"indexnow":name==="Baidu"?"baidu":name==="China Search"?"china-search":name==="Regional Search"?"regional-search":null;
 const p=pick==="indexnow"?(last?.indexnow_providers||[]).find(x=>x.engine===(name==="Naver"?"naver-indexnow":"indexnow-network")):null;
 const r=pick?(last?.details||[]).find(x=>x.engine===pick):null;
 const historical=pick==="indexnow"?last?.provider_last_receipts?.[name==="Naver"?"naver-indexnow":"indexnow-network"]:null;
 return{lastRunAt:last?.run_at||null,adapter:pick,latestProviderStatus:p?.status||null,latestProviderHttpStatus:p?.http_status??null,latestAdapterStatus:r?.state||null,lastActualProviderReceipt:historical||null,adapterCheckpoint:pick?adapters[pick]||null:null,scope:pick==="indexnow"?"Shared IndexNow adapter; network receipt is not provider-specific indexing.":"Adapter receipt only; not index proof."};
}
// Optional independent release-asset counter. No automatic enable, no binary downloads.
const RELEASE_ROOT="https://api.github.com/repos/samo429425-lab/IGDC-HUB/releases/";
const RELEASE_ASSETS=[["windows","tags/v1.0.0","maru-media-player-setup.exe"],["capture","latest","MARU-Capture-Windows-x64.exe"]];
async function releaseMetrics(env,fetcher,now){
 if(String(env.IGDC_RELEASE_METRICS_ENABLED||"").toLowerCase()!=="true")return {state:"not-configured",assets:[],note:"Optional GitHub asset counters; disabled by default."};
 const assets=await Promise.all(RELEASE_ASSETS.map(async ([id,route,filename])=>{
  try{const d=await request(RELEASE_ROOT+route,{headers:{accept:"application/vnd.github+json","user-agent":"IGDC-Search-Audit"}},fetcher);
   if(!Array.isArray(d?.assets)||d.assets.length>1000||d.draft!==false||typeof d.tag_name!=="string")fail("INVALID_RELEASE_RESPONSE");
   const m=d.assets.filter(x=>x?.name===filename);
   if(m.length!==1)return {id,filename,state:"no-data",downloadCount:null};
   const n=integer(m[0].download_count),assetId=integer(m[0].id);
   if(n===null||assetId===null||assetId===0)fail("INVALID_RELEASE_COUNTER");
   return {id,filename,state:"observed",downloadCount:n,assetId,tag:d.tag_name.slice(0,120)};
  }catch(e){return{id,filename,...safeFailure(e),downloadCount:null}}
 }));
 return{state:assets.every(x=>x.state==="observed")?"observed":assets.some(x=>x.state==="observed")?"partial":"unavailable",observedAt:new Date(now).toISOString(),assets,note:"GitHub cumulative release asset requests; includes direct paths and repeated downloads. Not unique installations, not search attribution, never add to site click count."};
}
let releaseCache=null;
function cachedReleaseMetrics(env,fetcher,now){
 if(String(env.IGDC_RELEASE_METRICS_ENABLED||"").toLowerCase()!=="true")return releaseMetrics(env,fetcher,now);
 if(releaseCache?.until>Date.now())return releaseCache.promise;
 const promise=releaseMetrics(env,fetcher,now);releaseCache={until:Date.now()+10*60*1000,promise};return promise;
}
function combine(report,metrics,now=Date.now()){
 const channels=Array.isArray(report?.channels)?report.channels:[];
 const rows=channels.map(x=>{
  const m=x.name==="Google"?metrics.google:x.name==="Bing"?metrics.bing:x.name==="Google Play"?(metrics.play||missing("not-configured","Authorized Play reports are not configured.")):missing("external-console-required","Actual impressions or rank require a separately authorized report.");
  return{name:x.name,discoveryMethod:x.method,configurationState:x.configured===true?"configured":x.configured===false?"not-configured":"unverified-or-external",configurationIsNotOwnershipProof:true,keyVerified:x.keyVerified??null,submission:receipt(report,x.name),indexEvidence:x.name==="Google"?metrics.google.pages?.map(p=>p.indexInspection)||null:null,performance:m,rankVerified:false,note:x.note};
 });
 // Preserve configured regional submission adapters even if the older channel inventory omitted them.
 for(const [name,key] of [["China Search","china-search"],["Regional Search","regional-search"]]){
  if(!rows.some(r=>r.name===name)){const last=(report?.runLedger?.latest?.details||[]).find(x=>x.engine===key);rows.push({name,discoveryMethod:"explicit HTTPS adapter / sitemap",configurationState:last?.state==="disabled"||last?.state==="sitemap-managed"?"not-configured":last?"recorded-state":"unverified",submission:receipt(report,name),indexEvidence:null,performance:missing("external-console-required","Official console evidence required."),rankVerified:false});}
 }
 for(const x of rows)x.nextStep=portalGuide(x.name,x.performance);
 const t=targets.map(([id,label,url,probeId])=>({id,label,url,publicPage:(report?.targets||[]).find(x=>x.id===probeId)||null,google:metrics.google.pages?.find(x=>x.id===id)||null}));
 const registry=report?.registry||{},proj=registry.publicProjectionDiagnostics||{};
 const eligible=integer(proj.eligibleItemCount),projected=integer(proj.projectedItemCount);
 return{schema:"igdc-integrated-search-audit-v4.5.0",version:VERSION,generatedAt:new Date(now).toISOString(),readOnly:true,technicalState:report?.technicalError?"unavailable":"reported",currentRevisionCoverage:report?.transmissionEvidence?.currentRevisionCoverage||null,registryMatchesLatestRun:report?.transmissionEvidence?.registryMatchesLatestRun??null,portalCount:rows.length,portals:rows,targets:t,publicCoverage:{state:registry.publicProjectionState||"unverified",verifiedSnapshots:integer(proj.verifiedSnapshotCount),publishedCards:integer(proj.publishedCardCount),projectedProducts:projected,eligibleProducts:eligible,projectionRetentionRate:projected>0&&eligible!==null&&eligible<=projected?eligible/projected:null,verifiedProductScopeCount:integer(proj.verifiedProductScopeCount),multiRegionProductCountryPairs:integer(proj.multiRegionProductCountryPairs),verifiedProductScopesByCountry:proj.verifiedProductScopesByCountry||null,searchTargets:integer(registry.total),countryCounts:registry.countsByCountry||{},note:"Projection retention is not external search exposure rate; cards and unique products are different units."},googlePlay:{apps:report?.playASO?.apps||[],listingLinkPresent:report?.googlePlay?.listingLinkPresent??null,performanceState:metrics.play?.state||"authorized-Play-Console-export-required",metrics:null,acquisitionEvidence:metrics.play||null,vitals:metrics.vitals||null,ranking:null,note:"Store listing clicks and acquisitions are separate; no automatic store ranking claim."},releaseAssetEvidence:metrics.releases||null,funnel:{windowsDownloads:null,androidInstalls:null,igdcRegistrations:null,source:"Existing download/revenue report or authorized analytics export required; search clicks alone do not establish attribution."},technicalReport:report||null,notes:["Configured, reachable, submitted, indexed and displayed are distinct states.","No common denominator exists for an overall cross-portal exposure percentage.","No secrets, fabricated search requests, indexing writes or automatic clicks."]};
}
let googleCache=null;
function cachedGoogle(env,fetcher,now){
 const key=crypto.createHash("sha256").update(JSON.stringify([env.IGDC_GSC_SITE_URL||"", env.IGDC_GSC_SERVICE_ACCOUNT_JSON||"",ranges(now)])).digest("hex");
 if(googleCache?.key===key&&googleCache.until>Date.now())return googleCache.promise;
 const promise=google(env,fetcher,now);googleCache={key,until:Date.now()+5*60*1000,promise};
 return promise;
}
async function integrated(event,diagnostic,options={}){
 const now=options.now??Date.now(),env=options.env||process.env,fetcher=options.fetcher||globalThis.fetch;
 const [report,g,b,play,vitals,releases]=await Promise.all([Promise.resolve().then(()=>diagnostic(event)).catch(()=>({schema:"technical-diagnostic-unavailable",overview:{status:"unverified"},channels:[{name:"Google",method:"Search Console / sitemap",configured:null},{name:"Bing",method:"Bing Webmaster / IndexNow",configured:null},{name:"Naver",method:"Search Advisor",configured:null},{name:"Google Play",method:"Play Console",configured:null}],technicalError:"BASE_DIAGNOSTIC_FAILED"})),(options.fetcher?google(env,fetcher,now):cachedGoogle(env,fetcher,now)),bing(env,fetcher,now),PLAY_REPORT.read(env,fetcher,now),VITALS.read(env,request,fetcher,now),(options.fetcher?releaseMetrics(env,fetcher,now):cachedReleaseMetrics(env,fetcher,now))]);
 return combine(report,{google:g,bing:b,play,vitals,releases},now);
}
module.exports={VERSION,integrated,combine,google,bing,ranges,googleMetric,bingDate,bingWindows,bingQueries,portalGuide,delta,request,releaseMetrics};

