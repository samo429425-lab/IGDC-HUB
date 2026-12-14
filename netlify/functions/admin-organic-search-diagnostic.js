"use strict";
/* IGDC / MARU administrator-only, read-only organic search diagnostics.
   Never submits indexing requests, changes rankings, or reads secrets into output. */
const AdminSession=require("./lib/global-slot-console-auth");
const {buildRegistry}=require("./lib/search-exposure/registry");
const ENGINE=require("./global-search-exposure-engine");
const PLAY_ASO=require("./lib/igdc-play-aso.v1");
const INTEGRATED=require("./lib/igdc-search-integrated-audit.v1");
const DEEP=require("./lib/igdc-search-deep-audit.v1");
const PLAY_ASO_CONFIG=require("./data/igdc-maru-organic-search.config.json");
let RUN_LEDGER;
try{RUN_LEDGER=require("./lib/igdc-search-exposure-run-ledger");}
catch(e){if(e&&e.code!=="MODULE_NOT_FOUND")throw e;RUN_LEDGER={readLatest:async()=>({state:"not-installed",record:null})};}
const ORIGIN="https://igdcglobal.com";
const PLAY="https://play.google.com/store/apps/details?id=com.maru.mediaplayer";
const VERSION="igdc-maru-organic-search-admin-diagnostic-v1.12.0-integrated-audit";
const CHECKS=[
 ["platform-home","IGDC Global Platform","/home.html","platform"],
 ["platform-en","IGDC Global Platform (English)","/igdc-amplify-platform-en.html","platform"],
 ["platform-zh","IGDC Global Platform (Chinese)","/igdc-amplify-platform-zh.html","platform"],
 ["maru-windows","MARU Media Player Windows","/maru-download.html","maru"],
 ["maru-android","MARU Media Player Android","/maru-android.html","maru"],
 ["maru-en","MARU Media Player (English)","/igdc-amplify-maru-en.html","maru"],
 ["maru-ar","MARU Media Player (Arabic)","/igdc-amplify-maru-ar.html","maru"],
 ["maru-guide","Windows Android selection guidance","/igdc-amplify-maru.html","maru"],
 ["distribution","IGDC Distribution hub","/distributionhub.html","commerce"],
 ["network","IGDC Network hub","/networkhub.html","platform"],
 ["market-directory","Verified country directory","/.netlify/functions/public-commerce-search-index","commerce"],
 ["robots","Search crawler access","/robots.txt","technical"],
 ["sitemap","Search sitemap","/sitemap.xml","technical"],
 ["dynamic-sitemap","Verified search sitemap","/sitemap-global.xml","technical"],
 ["direct-sitemap","Direct Netlify sitemap function","/.netlify/functions/global-search-sitemap","technical"]
];
const json=(statusCode,body)=>({statusCode,headers:{"content-type":"application/json; charset=utf-8","cache-control":"private, no-store, max-age=0","x-content-type-options":"nosniff","x-robots-tag":"noindex, nofollow"},body:JSON.stringify(body)});
function simpleError(e){return String(e&&e.message||e||"Unknown failure").slice(0,130);}
function urlFor(path){return ORIGIN+path;}
function cleanText(html){
 return String(html||"").replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim();
}
// Audit the returned first HTML bytes, not just HTTP 200. No synthetic traffic or rank tests.
function contentSignals(html,canonical,robotsHeader,requestedUrl){
 const head=String(html||"").split(/<\/head\s*>/i)[0];
 const match=(rx)=>((head.match(rx)||[])[1]||"").trim();
 const description=match(/<meta\b(?=[^>]*name=["']description["'])[^>]*content=["']([^"']*)/i)
   ||match(/<meta\b(?=[^>]*content=["'][^"']*["'])(?=[^>]*name=["']description["'])[^>]*content=["']([^"']*)/i);
 const h1=(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)||[])[1]||"";
 const blocks=[...head.matchAll(/<script\b(?=[^>]*type=["']application\/ld\+json["'])[^>]*>([\s\S]*?)<\/script>/gi)];
 let jsonLdValid=0,jsonLdInvalid=0,productStructuredDataPresent=false;
 for(const block of blocks){try{
   const data=JSON.parse(block[1]);jsonLdValid++;
   const entries=Array.isArray(data)?data:[data];
   const flat=entries.flatMap(e=>e&&Array.isArray(e["@graph"])?e["@graph"]:[e]);
   productStructuredDataPresent=productStructuredDataPresent||flat.some(e=>e&&([].concat(e["@type"]||[])).includes("Product"));
  }catch(_e){jsonLdInvalid++;}}
 const indexable=!/noindex/i.test(robotsHeader||"")&&!/<meta\b[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(head);
 let canonicalOwned=false;
 try{const u=new URL(canonical);canonicalOwned=u.protocol==="https:"&&u.hostname==="igdcglobal.com"&&!u.hash;}catch(_e){}
 let canonicalMatchesRequest=false;
 try{const a=new URL(canonical),b=new URL(requestedUrl);canonicalMatchesRequest=a.origin===b.origin&&a.pathname===b.pathname&&a.search===b.search;}catch(_e){}
 return {titlePresent:/<title\b/i.test(head),descriptionPresent:description.length>20,
  headingPresent:cleanText(h1).length>3,canonicalOwned,canonicalMatchesRequest,productStructuredDataPresent,robotsAllowsIndex:indexable,
  structuredDataValid:jsonLdValid,structuredDataInvalid:jsonLdInvalid,
  contentTextCharacters:Math.min(100000,cleanText(html).length),
  downloadUrlPresent:/releases\/(?:download|latest\/download)\//.test(html),
  googlePlayLinkPresent:html.includes("play.google.com/store/apps/details?id=com.maru.mediaplayer")};
}
async function probe(id,label,path,group){
 const url=urlFor(path),started=Date.now();
 try{
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),8000);
  let response,body="",truncated=false;
  const byteLimit=/(?:^|\/)home(?:_[a-z]+)?\.html$/i.test(path)?660000:160000;
  try{
   response=await fetch(url,{method:"GET",headers:{"accept":"text/html,application/xml,text/plain;q=0.8","user-agent":"IGDC-ReadOnly-Diagnostic/1.0"},redirect:"follow",signal:controller.signal,cache:"no-store"});
   if(response.body&&typeof response.body.getReader==="function"){
    const reader=response.body.getReader(),decoder=new TextDecoder();let chunks=0;
    while(chunks<byteLimit){
     const part=await reader.read();if(part.done)break;
     body+=decoder.decode(part.value,{stream:true});
     chunks+=part.value.length;
    }
    if(chunks>=byteLimit){truncated=true;await reader.cancel().catch(()=>{});}else body+=decoder.decode();
   }else{const raw=await response.text();truncated=raw.length>byteLimit;body=raw.slice(0,byteLimit);}
  }finally{clearTimeout(timeout);}
  const statusCode=response.status,ctype=String(response.headers.get("content-type")||"").toLowerCase();
  const xml=/\.xml$/i.test(path)||path==="/.netlify/functions/global-search-sitemap",robots=path==="/robots.txt";
  const html=!xml&&!robots;
  const title=(body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)||[])[1]||"";
  const canonical=(body.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)/i)||[])[1]||"";
  const hasNoindex=html&&(/<meta[^>]+(?:name=["']robots["'][^>]+content=["'][^"']*noindex|content=["'][^"']*noindex[^"']*["'][^>]+name=["']robots)/i.test(body)||/noindex/i.test(String(response.headers.get("x-robots-tag")||"")));
  const correctType=html?ctype.includes("html"):(xml?ctype.includes("xml"):(robots?ctype.includes("text"):true));
  const hasMarker=html?/<html\b/i.test(body):(xml?/<(?:urlset|sitemapindex)\b/i.test(body):(robots?/user-agent:/i.test(body):true));
  const pageHasPlay=body.includes("play.google.com/store/apps/details?id=com.maru.mediaplayer");
  const signals=html?contentSignals(body,canonical,String(response.headers.get("x-robots-tag")||""),url):null;
  const isProduct=id==="sample-approved-product"||id==="sample-country-product";
  const productValid=!isProduct||!!(signals&&signals.canonicalMatchesRequest&&signals.productStructuredDataPresent&&!/^(IGDC Global Hub|IGDC Global Platform)$/i.test(cleanText(title)));
  const status=response.ok&&correctType&&hasMarker&&!hasNoindex&&productValid?"reachable":"needs-review";
  return{id,label,group,url,status,httpStatus:statusCode,elapsedMs:Date.now()-started,
   contentType:ctype.split(";")[0],title:cleanText(title).slice(0,120)||null,canonical:canonical||null,htmlTruncated:truncated,
   seoSignals:signals,
   hasNoindex,hasPlayLink:html?pageHasPlay:null,htmlOrSitemapRecognized:hasMarker,
   checks:{httpOk:response.ok,contentTypeOk:correctType,markerPresent:hasMarker,indexableHint:!hasNoindex,fullDocumentRead:!truncated},
   note:xml&&truncated?"Partial XML sample only; use deep sitemap audit for entire document":!response.ok?"The origin returned a non-success status":xml&&ctype.includes("html")?"Sitemap returned HTML instead of XML; inspect Netlify rewrites":!correctType||!hasMarker?"Unexpected response content":hasNoindex?"Noindex signal detected":!productValid?"Product route returned an unrelated shell or missing canonical/product schema":"Reachability is not proof of search ranking"};
 }catch(e){
  return{id,label,group,url,status:"unverified",httpStatus:null,elapsedMs:Date.now()-started,error:simpleError(e),
   note:"Live probe inconclusive; hosting, network policy, or timeout may be responsible"};
 }
}
async function indexNowKeyCheck(){
 const key=String(process.env.INDEXNOW_KEY||"").trim();
 if(!key)return{configured:false,verification:"not-configured",reason:"INDEXNOW_KEY is not configured"};
 if(!/^[a-zA-Z0-9-]{8,128}$/.test(key))return{configured:true,verification:"invalid-format"};
 try{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
  let resp,body="";
  try{resp=await fetch(ORIGIN+"/indexnow-key.txt",{method:"GET",signal:controller.signal,cache:"no-store"});body=(await resp.text()).slice(0,300);}
  finally{clearTimeout(timer);}
  return{configured:true,verification:resp.ok&&body.trim()===key?"confirmed":"not-confirmed",httpStatus:resp.status};
 }catch(e){return{configured:true,verification:"unverified",error:simpleError(e)};}
}
function externalBlogRegistration(){
 const config=require("./data/igdc-maru-organic-search.config.json");
 const blog=(config.externalChannels||[]).find(x=>x.id==="smartlivingcafe"&&x.url==="https://blog.naver.com/smartlivingcafe");
 return {configured:!!blog,name:blog?blog.name:null,url:blog?blog.url:null,language:"ko",country:"KR",
  keywordCount:blog?(blog.keywords||[]).length:0,mode:"external-platform-managed",indexingVerified:false,rankObserved:false,
  reachability:"not-measured",trafficMeasured:false,submissionManagedBy:"Naver",note:"External channel registration only. Naver Blog manages crawling; actual blog search exposure and traffic require separate evidence."};
}
function channels(indexnow){
 const enabled=Boolean(indexnow.configured),verified=indexnow.verification==="confirmed";
 const configuredBaidu=Boolean(process.env.BAIDU_SITE_TOKEN);
 return[
  {name:"Google",method:"sitemap + Search Console",configured:true,submissionVerified:false,rankObserved:false,note:"Google indexation, impressions and rank require Search Console"},
  {name:"Bing",method:"IndexNow + sitemap",configured:enabled,keyVerified:verified,submissionVerified:false,rankObserved:false,note:"IndexNow receipt is not search ranking"},
  {name:"Naver",method:"Naver IndexNow + sitemap",configured:enabled,keyVerified:verified,submissionVerified:false,rankObserved:false,note:"Search Advisor registration and indexing are separately verified"},
  {name:"Daum",method:"crawler / site registration",configured:null,submissionVerified:false,rankObserved:false,note:"External site-owner registration cannot be inferred"},
  {name:"Yahoo",method:"crawler / Bing ecosystem",configured:null,submissionVerified:false,rankObserved:false,note:"No independent direct submission assumed"},
  {name:"Baidu",method:"verified site token + Baidu API",configured:configuredBaidu,submissionVerified:false,rankObserved:false,note:"Requires Baidu webmaster account and submitted-URL evidence"},
  {name:"Yandex",method:"sitemap / webmaster",configured:null,submissionVerified:false,rankObserved:false,note:"Webmaster ownership and indexing unverified"},
  {name:"DuckDuckGo",method:"crawler discovery",configured:null,submissionVerified:false,rankObserved:false,note:"No universal search-ranking submission API"},
  {name:"Google Play",method:"Play Console store performance",configured:true,submissionVerified:null,rankObserved:false,note:"Store search visits, clicks and terms require Play Console export"},
  {name:"Naver Blog / 생활정보 산책",method:"external channel discovery",configured:externalBlogRegistration().configured,submissionVerified:null,rankObserved:false,note:"Naver-managed indexing; registration is not evidence of ranking or traffic"},
  {name:"Bilibili",method:"content platform, not generic web engine",configured:null,submissionVerified:null,rankObserved:false,note:"Platform search requires an authorized published content presence"}
 ];
}
/* Read-only 30-locale coverage audit. This does not add keywords to public pages,
   submit URLs, or assert indexation. Use only the existing organic-search config. */
function multilingualDiscoveryAudit(configOverride){
 try{
  const config=configOverride||require("./data/igdc-maru-organic-search.config.json");
  const locales=config&&config.locales||{},terms=config&&config.localizedTerms||{},routes=config&&config.routes||{};
  const keys=Object.keys(locales);
  const safeTerms=x=>Array.isArray(x)?x.filter(t=>typeof t==="string"&&t.trim()).map(t=>t.trim()):[];
  const languages=keys.map(code=>{
   const words=safeTerms(terms[code]),unique=[...new Set(words.map(t=>t.normalize("NFKC").toLocaleLowerCase()))];
   const spec=locales[code]||{},dir=String(spec.dir||"").replace(/[^a-z]/gi,""),suffix=String(spec.suffix||"").replace(/[^a-z_]/gi,"");
   const route=routes.distributionhub&&routes.distributionhub.file;
   const relativePath=route?(code==="ko"?"/"+route:"/"+dir+"/"+route.replace(/\.html$/i,"")+suffix+".html"):null;
   return{language:code,termCount:words.length,uniqueTermCount:unique.length,
    mediaTermSeeds:words.slice(0,3).length,distributionAndPlatformTermSeeds:words.slice(3).length,
    exampleDistributionPage:relativePath,
    status:words.length>=6&&unique.length===words.length&&relativePath?"configured":"needs-review"};
  });
  const missingLanguageTerms=keys.filter(k=>!safeTerms(terms[k]).length);
  const statuses=languages.filter(x=>x.status!=="configured").map(x=>x.language);
  return{status:!keys.length?"not-configured":(keys.length!==30||statuses.length)?"needs-review":"configured",
   configuredLanguageCount:keys.length,expectedLanguageCount:30,
   totalLocalizedTermSeeds:languages.reduce((n,x)=>n+x.termCount,0),
   missingLanguageTerms,needsReviewLanguages:statuses,languages,
   scope:"local-config-only",searchRankingVerified:false,pageExistenceVerified:false,
   note:"30-language keyword configuration is not proof of translated page content, crawler accessibility, indexing, Google Play store localization, or search ranking."};
 }catch(e){return{status:"unavailable",reason:"localized-config-unavailable",configuredLanguageCount:null,
   searchRankingVerified:false,pageExistenceVerified:false};}
}
function createSeoFindings(probes){
 const findings=[];
 for(const p of probes){
  if(!p.seoSignals)continue;
  if((p.id==="sample-approved-product"||p.id==="sample-country-product")&&!p.seoSignals.productStructuredDataPresent)
    findings.push({id:p.id,code:"missing-product-schema",severity:"critical"});
  const x=p.seoSignals;
  for(const [ok,code] of [[x.titlePresent,"missing-title"],[x.descriptionPresent,"missing-description"],
    [x.headingPresent||p.htmlTruncated,"missing-h1"],[x.canonicalOwned,"invalid-canonical"],
    [x.canonicalMatchesRequest,"canonical-mismatch"],
    [x.robotsAllowsIndex,"noindex"],[x.structuredDataInvalid===0,"invalid-json-ld"]]){
   if(!ok)findings.push({id:p.id,code,severity:code==="noindex"?"critical":"review"});
  }
 }
 return findings;
}
// Five-stage, evidence-tiered diagnostics. These checks do not call external
// performance accounts, enqueue URLs, or inspect private candidate records.
function assessSearchOperations({probes,registry,latest,checkpoint,seoFindings,now}){
 const asTime=value=>{const n=Date.parse(String(value||""));return Number.isFinite(n)?n:null;};
 const at=asTime(now),runAt=asTime(latest&&latest.run_at);
 const runAgeMinutes=at!==null&&runAt!==null?Math.max(0,Math.floor((at-runAt)/60000)):null;
 const runDate=runAt===null?null:new Date(runAt);
 const scheduleTimeAligned=runDate!==null&&[3,11,21].includes(runDate.getUTCHours())&&Math.abs(runDate.getUTCMinutes()-17)<=3;
 const latencySamples=(probes||[]).filter(p=>p&&p.status==="reachable"&&Number.isFinite(p.elapsedMs));
 const slow=latencySamples.filter(p=>p.elapsedMs>=4000).map(p=>({id:p.id,elapsedMs:p.elapsedMs,httpStatus:p.httpStatus}));
 const delays=latencySamples.map(p=>p.elapsedMs).sort((a,b)=>a-b);
 const countries=registry&&registry.countsByCountry||{};
 const countryCount=Object.keys(countries).length;
 const receipts=checkpoint&&checkpoint.adapters||{};
 const indexReceipt=receipts.indexnow||{};
 const registryTotal=Number.isFinite(registry&&registry.total)?registry.total:null;
 const admitted=Number.isFinite(indexReceipt.acknowledgedUrlCount)?indexReceipt.acknowledgedUrlCount:null;
 const issueList=[];
 if((seoFindings||[]).length)issueList.push({priority:"critical",code:"seo-page-findings",evidence:"liveSeoInspection.findings",count:seoFindings.length,action:"Review each affected page and its canonical, description, and structured data"});
 if(runAgeMinutes===null)issueList.push({priority:"review",code:"run-receipt-unavailable",evidence:"runLedger.latest",action:"Verify the Netlify function execution log"});
 else if(runAgeMinutes>1440)issueList.push({priority:"review",code:"run-receipt-older-than-24h",evidence:"runLedger.latest.run_at",minutes:runAgeMinutes,action:"Verify Netlify scheduled function deployment and logs"});
 if(registry?.hash&&latest?.registry_hash&&registry.hash!==latest.registry_hash)issueList.push({priority:"review",code:"registry-revision-not-last-run",evidence:"registry.hash/runLedger.latest.registry_hash",action:"Compare current-revision checkpoint coverage; a deployment or data update may explain the difference. Do not force resubmission."});
 if(slow.length)issueList.push({priority:"advisory",code:"slow-search-endpoints",evidence:"robotsAndSitemaps/targets.elapsedMs",count:slow.length,action:"Measure dynamic sitemap and product endpoint latency over multiple runs; review caching and data fetches"});
 if(registry?.publicProjectionDiagnostics?.conflictedProductCount>0)issueList.push({priority:"review",code:"public-product-identity-conflicts",evidence:"registry.publicProjectionDiagnostics.conflictedProductCount",count:registry.publicProjectionDiagnostics.conflictedProductCount,action:"Resolve conflicting product IDs, seller links and candidate identities in the approved front release; never bypass the guard."});
 if(registry&&registry.available&&registry.publicProjectionState!=="canonical_ip_detail_projection")issueList.push({priority:"review",code:"no-verified-front-search-projection",evidence:"registry.publicProjectionState",action:"Verify the canonical public IP front manifest and search projection; do not publish administrator candidates."});
 if(registry&&registry.available&&countryCount<2)issueList.push({priority:"advisory",code:"single-country-public-registry",evidence:"registry.countsByCountry",count:countryCount,action:"Check the separate country research/publishing pipeline; do not infer absent private inventory"});
 issueList.push({priority:"measurement",code:"web-rank-and-clicks-not-connected",evidence:"searchPerformance",action:"Import Google Search Console and optionally Bing or Naver organic-search reports with matching date ranges"});
 issueList.push({priority:"measurement",code:"play-store-performance-not-connected",evidence:"googlePlay",action:"Import an authorized Play Console store performance report; compare search visits, clicks, and acquisitions separately"});
 return{
  schema:"igdc-search-operational-evidence-v1",inspectionAt:now,readOnly:true,
  execution:{lastRecordedAt:latest&&latest.run_at||null,ageMinutes:runAgeMinutes,within24Hours:runAgeMinutes===null?null:runAgeMinutes<=1440,
   scheduleTimeAligned:scheduleTimeAligned===true,scheduleTimeAlignmentMeaning:"Time matches configured UTC cron, not proof that Netlify triggered it",
   triggerIndependentlyVerified:false,failedAdaptersLastRun:latest&&Number.isFinite(latest.failed_count)?latest.failed_count:null,
   checkpointWriteLastRun:latest&&latest.checkpoint&&latest.checkpoint.write||null,
   duplicateUrlsSkippedLastRun:latest&&latest.checkpoint&&Number.isFinite(latest.checkpoint.duplicates_skipped)?latest.checkpoint.duplicates_skipped:null,
   pendingLastRun:latest&&Number.isFinite(latest.pending_count)?latest.pending_count:null,
   unacknowledgedLastRun:latest&&latest.discovery&&Number.isFinite(latest.discovery.unacknowledged_count)?latest.discovery.unacknowledged_count:null},
  indexNow:{receiptState:checkpoint&&checkpoint.state||"unverified",acknowledgedUrlCount:admitted,
   lastAcknowledgementAt:indexReceipt.lastAcknowledgementAt||null,registryTargetCount:registryTotal,
   matchInterpretation:"Counts are not directly comparable across filtered URL classes or revisions; acknowledgement is not indexing"},
  countryMarket:{publicRegistryCountries:countryCount,countsByCountry:countries,
   globalAvailabilityVerified:false,note:"Only approved public search targets; private country research and market eligibility are outside this audit"},
  responseSpeed:{sampledCount:delays.length,medianMs:delays.length?delays[Math.floor(delays.length/2)]:null,
   slowThresholdMs:4000,slowPages:slow,oneRunOnly:true,note:"Advisory latency samples are not Core Web Vitals or search rankings"},
  externalEvidence:{googleSearchConsole:"not-connected-to-this-endpoint",bingWebmaster:"not-connected-to-this-endpoint",
   naverSearchAdvisor:"not-connected-to-this-endpoint",googlePlayConsole:"not-connected-to-this-endpoint",
   actualWebSearchRankingMeasured:false,actualPlaySearchRankingMeasured:false,actualInstallsMeasured:false,
   csvImportInAdministratorBrowser:"optional-local-file; report only, not a server integration"},
  investigations:issueList,
  nextCheck:"Compare two different timestamps of diagnostic JSON and use matching authorized console exports; never interpret URL submissions as traffic"
 };
}
async function diagnostic(event){
 const now=new Date().toISOString();
 const multilingualSearch=multilingualDiscoveryAudit();
 const [probes,key,ledger,checkpointDocument]=await Promise.all([
  Promise.all(CHECKS.map(row=>probe(...row))),indexNowKeyCheck(),RUN_LEDGER.readLatest(event),
  typeof RUN_LEDGER.readCheckpoints==="function"?RUN_LEDGER.readCheckpoints(event):Promise.resolve({state:"not-installed"})
 ]);
 const checkpoint=typeof RUN_LEDGER.checkpointHealth==="function"?await RUN_LEDGER.checkpointHealth(event,checkpointDocument):{state:"not-installed"};
 let registry,currentRevisionCoverage=null,productSample=null,countrySample=null;
 try{
  const r=buildRegistry();
  if(typeof ENGINE.currentCoverage==="function")currentRevisionCoverage=ENGINE.currentCoverage(r,checkpointDocument);
  const selected=(r.targets||[]).filter(x=>["maru-android","maru-windows","home"].includes(x.id)).map(x=>({id:x.id,url:x.url,updatedAt:x.updatedAt||null}));
  const products=(r.targets||[]).filter(x=>x.kind==="commerce"&&typeof x.url==="string");
  const markets=(r.targets||[]).filter(x=>x.kind==="commerce-market"&&typeof x.url==="string");
  // Two bounded approved-only live examples; no private candidates or newly disclosed data.
  const [sampleProduct,sampleCountry]=await Promise.all([
   products.length?probe("sample-approved-product","Approved product detail sample",new URL(products[0].url).pathname,"commerce"):Promise.resolve(null),
   markets.length?probe("sample-country-product","Verified country product sample",new URL(markets[0].url).pathname,"commerce"):Promise.resolve(null)
  ]);
  productSample=sampleProduct;countrySample=sampleCountry;
  registry={available:true,version:r.version,hash:r.hash,counts:r.counts||{},total:r.targets.length,selected,
   publicProjectionState:r.publicProjectionState||"unverified",publicProjectionDiagnostics:r.publicProjectionDiagnostics||null,countsByCountry:r.countryCounts||{},sampledPublishedProducts:products.length?1:0,
   sampleNote:"Approved-only read-only samples; not an exhaustive crawl or indexation guarantee"};
 }catch(e){registry={available:false,error:simpleError(e)};}
 const allProbes=[...probes,...[productSample,countrySample].filter(Boolean)];
 const seoFindings=createSeoFindings(allProbes);
 const operations=assessSearchOperations({probes:allProbes,registry,latest:ledger&&ledger.record||null,checkpoint,seoFindings,now});
 const failed=allProbes.filter(x=>x.status==="needs-review");
 const unknown=allProbes.filter(x=>x.status==="unverified");
 const pageStatus=failed.length||seoFindings.length?"needs-review":unknown.length?"incomplete":"reachable-checks-passed";
 const dynamic=probes.find(x=>x.id==="dynamic-sitemap"),direct=probes.find(x=>x.id==="direct-sitemap");
 const routingCrosscheck={publicSitemap:dynamic&&dynamic.status||"unverified",directFunction:direct&&direct.status||"unverified",
  status:dynamic&&dynamic.status==="reachable"&&direct&&direct.status==="reachable"?"route-ok":dynamic&&dynamic.status==="reachable"?"public-route-ok-direct-unverified":direct&&direct.status==="reachable"?"public-rewrite-mismatch":"unverified-or-generator-error",
  explanation:"Both public and direct sitemap endpoints should return XML; a timeout alone is inconclusive. This check never submits URLs."};
  // SQL-free download evidence: current checks are NOT a historical execution receipt.
  // A missing optional SQL table is never treated as a search-engine failure.
  const latest=ledger&&ledger.record||null;
  const lastRunAgeMinutes=latest&&Number.isFinite(Date.parse(latest.run_at))?Math.max(0,Math.round((Date.now()-Date.parse(latest.run_at))/60000)):null;
  const ledgerState=ledger&&ledger.state||"unavailable";
  const ledgerReason=ledger&&ledger.reason||null;
  const ledgerDiagnostic=ledger&&ledger.diagnostic||null;
  const ledgerRecommendation=ledgerState==="storage-unavailable"
   ? (ledgerReason==="sdk-unavailable"?"Check Netlify Blobs package installation":
      ledgerReason==="runtime-context-missing"?"Check Netlify Blobs runtime environment":
      ledgerReason==="storage-timeout"?"Storage request timed out; retry or inspect Netlify function logs":
      ledgerReason==="storage-access-denied"?"Check Netlify Blobs runtime permissions":
      ledgerReason==="storage-network-error"?"Check temporary Netlify Blobs network errors":
      "Inspect Netlify function logs for storage error category")
   : ledgerState==="empty"?"Storage reachable; no search execution receipt saved yet":
     ledgerState==="available"?"Latest search execution receipt found":"Receipt not verified";
  const submissionEvidence={
   state:latest?"stored-run-metadata":"not-independently-verified",
   source:latest?"netlify-search-run-receipt":"none",
   runAt:latest?latest.run_at:null,
   historicalRunsAvailable:!!latest,
   automaticScheduleVerified:false,
   submissionReceiptVerified:false,
   explanation:latest?"Last recorded function execution; scheduled trigger and search indexing still require independent evidence.":"SQL 없이 현재 상태 점검 가능. 과거 실제 실행/제출 여부는 Netlify Functions 로그에서 별도 확인해야 합니다."
  };
  const downloadAudit={
   deploymentChecks:{expectedSitemapContentType:"application/xml",indexNowKeyEndpoint:"/indexnow-key.txt",indexNowConfigured:key.configured===true,liveSubmissionVerified:false},
   schema:"igdc-maru-search-json-audit-v1",
   externalBlog:externalBlogRegistration(),
   createdAt:now,
   mode:"read-only-no-search-submission",
   sqlRequired:false,
   multilingualSearch:{status:multilingualSearch.status,configuredLanguageCount:multilingualSearch.configuredLanguageCount,needsReviewLanguages:multilingualSearch.needsReviewLanguages||[]},
   evidenceSources:{
    pageAndSitemapChecks:"live-origin-http-probes-at-diagnostic-time",
    registry:"server-generated-target-registry",
    indexingAndRank:"not-measured",
    scheduledExecution:latest?"latest-recorded-execution":"not-verified",
    netlifyFunctionLogs:"not-accessed",
    playSearchPerformance:"external-play-console-csv-only"
   },
   playASO:PLAY_ASO.overview(PLAY_ASO_CONFIG),
   execution:submissionEvidence,
   summary:{reachable:allProbes.filter(x=>x.status==="reachable").length,
    needsReview:failed.length,unverified:unknown.length,
    routing:routingCrosscheck.status,
    indexNowKeyVerification:key.verification||"unverified",
    optionalHistoryStorage:ledgerState,
    optionalHistoryStorageReason:ledgerReason,
    optionalHistoryStorageDiagnostic:ledgerDiagnostic,
    optionalHistoryStorageRecommendation:ledgerRecommendation,
    engineLoaded:typeof ENGINE.run==="function",seoFindings:seoFindings.length,
    checkpointState:checkpoint.state||"unverified",latestBacklog:latest&&latest.discovery||null},
   checksNeedingAttention:[...allProbes.filter(x=>x.status!=="reachable").map(x=>({id:x.id,status:x.status,httpStatus:x.httpStatus==null?null:x.httpStatus,reason:x.note||x.error||null})),...seoFindings],
   followUp:"Netlify > Functions > global-search-exposure-engine > Logs에서 [IGDC_SEARCH_EXPOSURE_RUN] 실행시각·제출·대기·실패 수치를 확인하세요. Netlify 로그는 보관 기간이 제한됩니다."
  };
 return{schema:VERSION,generatedAt:now,readOnly:true,
  purpose:"IGDC Global Platform and MARU Media Player organic search health and evidence",
  scope:["IGDC Global Platform","MARU Windows","MARU Android / Google Play","생활정보 산책 (Naver Blog)"],
  externalBlog:externalBlogRegistration(),
  overview:{status:pageStatus,probesTotal:allProbes.length,reachable:allProbes.filter(x=>x.status==="reachable").length,needsReview:failed.length,unverified:unknown.length},
  engine:{moduleLoaded:typeof ENGINE.run==="function",configuredDailySchedule:"17 3,11,21 * * * (UTC; repository config, not live Netlify confirmation)",lastScheduledExecution:null,lastSubmissionReceipt:null,lastRecordedExecution:ledger&&ledger.record?ledger.record.run_at:null,lastRunAgeMinutes,runWithin24Hours:lastRunAgeMinutes===null?null:lastRunAgeMinutes<=1440,
   recordedSubmissionSummary:ledger&&ledger.record?{status:ledger.record.result_status,changed:ledger.record.changed_count,submitted:ledger.record.submitted_count,pending:ledger.record.pending_count,failed:ledger.record.failed_count,partial:ledger.record.partial_count,providers:ledger.record.details}:null,
   runLedgerState:ledgerState,runLedgerReason:ledgerReason,
   notes:"Read-only persisted run metadata are not evidence of Google indexing or store ranking. A recorded run can be scheduled or manually triggered."},
  registry,multilingualSearch,routingCrosscheck,downloadAudit,operationalEvidence:operations,
  playASO:PLAY_ASO.overview(PLAY_ASO_CONFIG),
  liveSeoInspection:{status:unknown.length?"incomplete":failed.length||seoFindings.length?"needs-review":"observed",
   findings:seoFindings,inspectedPages:allProbes.filter(x=>x.seoSignals).length,
   note:"Only selected URLs were inspected. Search ranking and indexed status require external search console evidence."},
  transmissionEvidence:{latestReceipt:latest?"recorded":"missing",checkpoint,currentRevisionCoverage,registryMatchesLatestRun:registry?.hash&&latest?.registry_hash?registry.hash===latest.registry_hash:null,lastRecordedBacklog:latest&&latest.discovery||null,
   currentIndexNowKeyVerified:key.verification==="confirmed",
   scheduledTriggerVerified:false,searchEngineIndexedVerified:false,
   note:"Checkpoint counts are receipt evidence, never indexing or ranking guarantees."},
  runLedger:{state:ledgerState,reason:ledgerReason,recommendation:ledgerRecommendation,diagnostic:ledgerDiagnostic,latest},robotsAndSitemaps:probes.filter(x=>x.group==="technical"),
  targets:allProbes.filter(x=>x.group!=="technical"),
  indexNowKey:indexnowSafe(key),
  channels:channels(key),
  googlePlay:{packageName:"com.maru.mediaplayer",listingUrl:PLAY,listingLinkPresent:probes.some(x=>x.id==="maru-android"&&x.hasPlayLink===true),searchVisits:null,storeClicks:null,ctr:null,searchTerms:null,rank:null,source:"Play Console CSV required; never infer rank from links or visits",csvAnalyzerAvailable:true,trackingScope:"Android MARU / regional search acquisition (version measured only by Play Console)"},
  searchPerformance:{webSearchImpressions:null,webSearchClicks:null,averagePosition:null,
   actualRankingMeasured:false,actualDownloadsMeasured:false,
   source:"Search Console, Bing Webmaster, Naver Search Advisor, Google Play Console and download stats are separate authorized sources; none were accessed by this read-only endpoint"},
  guidance:["Confirmed crawlability is not proof of indexing or ranking","Google Play ranking cannot be inferred from website URLs","Use authorized Console CSV reports for real traffic and search-term results","No automatic clicks, fabricated searches, forced submissions or writes occur"]
 };
}
function indexnowSafe(key){return{configured:key.configured,verification:key.verification,httpStatus:key.httpStatus||null,reason:key.reason||null,error:key.error||null};}
exports.handler=async(event)=>{
 const method=String(event&&event.httpMethod||"GET").toUpperCase();
 const aso=event?.queryStringParameters?.action==="play-aso";
 const integrated=event?.queryStringParameters?.action==="integrated-search-audit";
 const deep=event?.queryStringParameters?.action==="search-deep-audit";
 if(method!=="GET"&&!(aso&&method==="POST"))return json(405,{ok:false,error:"GET or authorized ASO analysis POST only"});
 try{
  const actor=await AdminSession.resolveUser(event),cap=AdminSession.capability(actor);
  if(!(cap&& (cap.read||cap.mediaRead||cap.owner)))return json(403,{ok:false,error:"Administrator read capability required"});
  if(integrated)return json(200,{ok:true,report:await INTEGRATED.integrated(event,diagnostic)});
  if(deep){
   const q=event.queryStringParameters||{};
   if(q.kind==="languages"&&/^\d{1,2}$/.test(String(q.batch??""))){
    const batch=Number(q.batch);if(batch>=Math.ceil(DEEP.languageTargets(PLAY_ASO_CONFIG).length/DEEP.BATCH))return json(400,{ok:false,error:"INVALID_LANGUAGE_BATCH"});
    return json(200,{ok:true,report:await DEEP.languages(PLAY_ASO_CONFIG,batch)});
   }
   if(Object.hasOwn(DEEP.ROOTS,q.kind)&&/^\d{1,2}$/.test(String(q.part??""))&&Number(q.part)<=12){
    const part=Number(q.part);if(part&&!["global","direct","amplify","baidu"].includes(q.kind))return json(400,{ok:false,error:"INVALID_SITEMAP_BATCH"});
    return json(200,{ok:true,report:await DEEP.sitemap(q.kind,part,buildRegistry())});
   }
   return json(400,{ok:false,error:"INVALID_DEEP_AUDIT_REQUEST"});
  }
  if(aso){
   if(method==="GET")return json(200,{ok:true,report:PLAY_ASO.overview(PLAY_ASO_CONFIG)});
   // A POST only analyzes provided exports in memory; no external writes, logging or persistence.
   if(typeof event.body!=="string"||event.isBase64Encoded||Buffer.byteLength(event.body,"utf8")>2000000)return json(400,{ok:false,error:"INVALID_OR_OVERSIZE_REPORT"});
   try{return json(200,{ok:true,report:PLAY_ASO.analyze(JSON.parse(event.body),PLAY_ASO_CONFIG)});}
   catch(err){return json(400,{ok:false,error:typeof err.code==="string"&&/^[A-Z_]+$/.test(err.code)?err.code:"INVALID_REPORT"});}
  }
  return json(200,{ok:true,report:await diagnostic(event)});
 }catch(e){const status=[401,403,503].includes(Number(e&&e.statusCode))?e.statusCode:500;return json(status,{ok:false,error:status===500?"Diagnostic unavailable":simpleError(e),code:e&&e.code||null});}
};
exports._test={diagnostic,probe,indexNowKeyCheck,channels,multilingualDiscoveryAudit,contentSignals,createSeoFindings,assessSearchOperations};
