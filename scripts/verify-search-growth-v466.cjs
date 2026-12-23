"use strict";
// Offline contract regression: all provider data is synthetic; no network, writes, or live ranks.
const A=require("node:assert/strict"),crypto=require("node:crypto"),fs=require("node:fs"),path=require("node:path");
const {pathToFileURL}=require("node:url");
const P=require("../netlify/functions/lib/igdc-play-acquisition.v1");
const S=require("../netlify/functions/lib/igdc-search-integrated-audit.v1");
const D=require("../netlify/functions/lib/igdc-search-deep-audit.v1");
const ASO=require("../netlify/functions/lib/igdc-play-aso.v1");
const ADMIN=require("../assets/js/igdc-search-integrated-audit.js");
const R=require("../netlify/functions/lib/search-route-links.v1");
const C=require("../netlify/functions/data/igdc-maru-organic-search.config.json");
const root=path.resolve(__dirname,".."),origin="https://igdcglobal.com",now=Date.parse("2026-12-19T00:00:00Z"),day=86400000;
const key=crypto.generateKeyPairSync("rsa",{modulusLength:2048}).privateKey.export({format:"pem",type:"pkcs8"});
const credential=JSON.stringify({type:"service_account",client_email:"test@example.iam.gserviceaccount.com",private_key:key});
const env={IGDC_PLAY_REPORT_BUCKET:"pubsite_prod_123456789",IGDC_PLAY_REPORT_SERVICE_ACCOUNT_JSON:credential,IGDC_GSC_SERVICE_ACCOUNT_JSON:credential};
const tHead="Date,Package name,Traffic source,Search term,UTM source,UTM campaign,Store listing acquisitions,Store listing visitors,Store listing conversion rate";
const cHead="Date,Package name,Country,Store listing acquisitions,Store listing visitors,Store listing conversion rate";
const tRow=(d,source="Google Play search",term="video player",utm="",campaign="",a=1,v=10)=>[d,P.APP,source,term,utm,campaign,a,v,"0.1"].join(",");
const report=(m,kind)=>{
 const date=P.windows(now),rows=[];
 for(let n=Date.parse(date.previous28.startDate);n<=Date.parse(date.current28.endDate);n+=day){
  const d=new Date(n).toISOString().slice(0,10);if(d.slice(0,7).replace("-","")!==m)continue;
  const cur=d>=date.current28.startDate,a=cur?2:1,v=cur?20:10;
  if(kind==="traffic_source")rows.push(tRow(d,"Google Play search","video player","","",a,v),tRow(d,"Google Play explore","","","",0,5),tRow(d,"Third-party referrals","","igdcglobal","maru_guide_ko",1,4));
  else rows.push([d,P.APP,"KR",a,v,"0.1"].join(","));
 }
 return [kind==="traffic_source"?tHead:cHead,...rows].join("\r\n");
};
const json=x=>new Response(JSON.stringify(x),{headers:{"content-type":"application/json"}});
function token(opts,scope){A.equal(opts.method,"POST");const raw=new URLSearchParams(opts.body).get("assertion");A.equal(JSON.parse(Buffer.from(raw.split(".")[1],"base64url")).scope,scope);return json({access_token:"test-token"});}
async function playMock(url,opts){
 const u=new URL(url);
 if(u.hostname==="oauth2.googleapis.com")return token(opts,"https://www.googleapis.com/auth/devstorage.read_only");
 A.equal(opts.method,"GET");A.equal(opts.headers.authorization,"Bearer test-token");A.equal(u.hostname,"storage.googleapis.com");A.equal(u.searchParams.get("alt"),"media");
 const m=decodeURIComponent(u.pathname.split("/o/")[1]).match(/^stats\/store_performance\/store_performance_com\.maru\.mediaplayer_(\d{6})_(traffic_source|country)\.csv$/);A.ok(m);
 return new Response(Buffer.concat([Buffer.from([255,254]),Buffer.from(report(m[1],m[2]),"utf16le")]));
}
async function googleMock(url,opts){
 const u=new URL(url);
 if(u.hostname==="oauth2.googleapis.com")return token(opts,"https://www.googleapis.com/auth/webmasters.readonly");
 A.equal(opts.headers.authorization,"Bearer test-token");
 if(u.pathname.endsWith("/sitemaps")){A.equal(opts.method,"GET");return json({sitemap:[{path:origin+"/sitemap.xml",errors:"0",warnings:"1",isPending:false}]});}
 if(u.pathname.startsWith("/webmasters/v3/sites/")&&opts.method==="GET")return json({siteUrl:"sc-domain:igdcglobal.com",permissionLevel:"siteRestrictedUser"});
 A.equal(opts.method,"POST");const b=JSON.parse(opts.body);
 if(u.pathname.endsWith("index:inspect"))return json({inspectionResult:{indexStatusResult:{verdict:"PASS",googleCanonical:b.inspectionUrl}}});
 A.ok(u.pathname.endsWith("/searchAnalytics/query"));A.equal(b.dataState,"final");
 const row={clicks:4,impressions:100,position:12};
 return json({rows:[b.dimensions?{keys:[b.dimensions[0]==="query"?"video player":"kor"],...row}:row]});
}
async function main(){
 A.equal(S.VERSION,process.env.TEST_SEARCH_VERSION||"4.7.0");A.equal(ASO.VERSION,"4.7.0");A.equal(ADMIN.ADMIN_REVISION,S.VERSION);A.equal(ADMIN.VERSION,S.VERSION);
 A.equal((await P.read({},()=>{throw Error("must not request")},now)).state,"not-configured");
 A.equal((await P.read({...env,IGDC_PLAY_REPORT_BUCKET:"bad"},()=>{throw Error("must not request")},now)).reason,"INVALID_PLAY_REPORT_BUCKET");
 const p=await P.read(env,playMock,now);A.equal(p.state,"observed");A.equal(p.uniqueInstalls,null);A.equal(p.rank,null);A.equal(p.breakdowns.traffic_source.current28.channels["play-search"].visitorRowSum,560);A.equal(p.changes["play-search"].twentyEightDay.visitorRowSumDelta,280);A.equal(p.breakdowns.traffic_source.current28.topSearchTerms[0].label,"video player");A.equal(p.breakdowns.country.current28.topCountries[0].label,"KR");A.equal(p.breakdowns.traffic_source.current28.igdcCampaigns[0].label,"maru_guide_ko");A.equal(p.breakdowns.traffic_source.current7.channels["igdc-referral"].acquisitionRowSum,7);A.ok(!JSON.stringify(p).includes("PRIVATE KEY"));
 const absent=await P.read(env,(u,o)=>new URL(u).hostname==="oauth2.googleapis.com"?playMock(u,o):new Response("",{status:404}),now);A.equal(absent.state,"unavailable");A.equal(absent.breakdowns.traffic_source.current28.overall.visitorRowSum,null);A.equal(absent.changes["play-search"].sevenDay,null);
 const partial=await P.read(env,(u,o)=>decodeURIComponent(u).includes("_country.csv")?new Response("",{status:403}):playMock(u,o),now);A.equal(partial.state,"partial");
 const missing=P.parseMonth(tHead+"\n"+tRow("2026-12-01","Google Play search","video player","","","<5",10),"202612","traffic_source");
 A.equal(missing[0].acquisitions,null);A.equal(P.summarize(missing,{startDate:"2026-12-01",endDate:"2026-12-07",days:7},"traffic_source").state,"partial");
 for(const body of [tRow("2026-11-01"),tRow("2026-12-01").replace(P.APP,"com.other.app"),tRow("2026-12-01","Total"),tRow("2026-12-01")+"\n"+tRow("2026-12-01"),tRow("2026-12-01","Google Play search","video player","","",20,10)])A.throws(()=>P.parseMonth(tHead+"\n"+body,"202612","traffic_source"));
 console.log("PASS Play report: read-only OAuth, official UTF-16 CSV, 7/28-day periods, 5 classes, suppressed/missing, bad package/date/row reject.");
 const g=await S.google(env,googleMock,now);A.equal(g.state,"connected");A.equal(g.actualNonBrandQueries.rows[0].label,"video player");A.equal(g.countries.rows[0].label,"kor");A.equal(g.guideIndexSamples.length,3);A.equal(g.sitemaps.expected[0].registered,true);A.equal(g.sitemaps.expected[1].registered,false);A.equal((await S.google({},null,now)).state,"not-configured");
 const combined=await S.integrated({},async()=>({channels:[{name:"Google",configured:true},{name:"Bing",configured:true},{name:"Naver",configured:true},{name:"Google Play",configured:true}],runLedger:{latest:{details:[{engine:"china-search",state:"disabled"},{engine:"regional-search",state:"disabled"}]}}}),{env,now,fetcher:(u,o)=>new URL(u).hostname==="storage.googleapis.com"||(new URL(u).hostname==="oauth2.googleapis.com"&&new URLSearchParams(o.body).get("assertion")&&JSON.parse(Buffer.from(new URLSearchParams(o.body).get("assertion").split(".")[1],"base64url")).scope.endsWith("devstorage.read_only"))?playMock(u,o):googleMock(u,o)});
 A.equal(combined.googlePlay.performanceState,"observed");A.equal(combined.portals.find(x=>x.name==="Google Play").performance.state,"observed");A.equal(combined.portals.find(x=>x.name==="China Search").configurationState,"not-configured");A.equal(combined.portals.find(x=>x.name==="Bing").performance.state,"not-configured");A.equal(combined.funnel.androidInstalls,null);
 console.log("PASS Google read-only query, country, sitemap and guide inspection; portal integration and disabled status.");
 const l=ADMIN.localCsv(report("202612","traffic_source"),"google-play");A.equal(l.playAcquisition.topSearchTerms[0].label,"video player");A.ok(l.playAcquisition.channels.some(x=>x.label==="igdc-referral"));A.equal(l.notDeduplicated,true);A.equal(l.playAcquisition.igdcCampaigns[0].label,"maru_guide_ko");
 A.throws(()=>ADMIN.localCsv(tHead+"\n"+tRow("2026-12-01").replace(P.APP,"com.other.app"),"google-play"));
 const growth=ADMIN.growthEvidence({googlePlay:{acquisitionEvidence:p},portals:[{name:"Google",performance:g}]});A.equal(growth.stageEvidence["play-explore"],"visits-without-reported-acquisitions");A.equal(growth.stageEvidence["play-search"],"acquisitions-observed");A.equal(ADMIN.growthEvidence({}).stageEvidence["play-search"],"insufficient-visit-or-acquisition-evidence");
 A.equal(ADMIN.growthEvidence({localEvidence:[l]}).stageEvidence["igdc-referral"],"acquisitions-observed");
 console.log("PASS administrator CSV/official evidence fallback and non-fabrication.");
 const modernHead="Date,Package name,Traffic source,Search term,Language,User impressions,Unique clicks,Install clicks,Open clicks";
 const modern=ADMIN.localCsv(modernHead+"\n2026-12-10,"+P.APP+",Google Play explore,video player,en-US,100,12,8,4","google-play-clicks");
 A.equal(modern.playAcquisition.channels[0].clickRowRatio,0.12);A.equal(modern.playAcquisition.channels[0].metrics.installClicks.rowSum,8);A.equal(modern.playAcquisition.channels[0].metrics.acquisitions.rowSum,null);A.equal(modern.playAcquisition.topLanguages[0].label,"en-US");
 A.equal(modern.playAcquisition.topSearchTerms[0].label,"video player");
 A.throws(()=>ADMIN.localCsv(modernHead+"\n2026-12-10,"+P.APP+",Google Play explore,video player,en-US,10,12,8,4","google-play-clicks"));
 A.throws(()=>ADMIN.localCsv(report("202612","traffic_source"),"google-play-clicks"));
 A.equal(ADMIN.growthEvidence({localEvidence:[l,modern]}).modernClicks.channels[0].metrics.clicks.rowSum,12);
 const V=require("../netlify/functions/lib/igdc-play-vitals.v1");A.equal((await V.read({},S.request,null,now)).state,"not-configured");
 const venv={IGDC_PLAY_VITALS_SERVICE_ACCOUNT_JSON:credential};
 const vMock=async(u,o)=>{const a=new URL(u);if(a.hostname==="oauth2.googleapis.com")return token(o,V.SCOPE);A.equal(a.hostname,"playdeveloperreporting.googleapis.com");A.ok(a.pathname.includes(P.APP));const b=JSON.parse(o.body);A.equal(b.timelineSpec.aggregationPeriod,"DAILY");A.equal(b.timelineSpec.startTime.timeZone.id,"America/Los_Angeles");A.equal(b.metrics.length,1);return json({rows:[{startTime:{year:2026,month:12,day:10},aggregationPeriod:"DAILY",metrics:[{metric:b.metrics[0],decimalValue:{value:a.pathname.includes("crashRate")?"0.012":"0.002"}}]}]});};
 const vit=await V.read(venv,S.request,vMock,now);A.equal(vit.state,"observed");A.equal(vit.metricSets.crash.thresholdReview,true);A.equal(vit.metricSets.anr.thresholdReview,false);A.equal(vit.productionReleaseVerified,false);A.ok(!JSON.stringify(vit).includes("PRIVATE KEY"));
 const denied=await V.read(venv,S.request,async(u,o)=>new URL(u).hostname==="oauth2.googleapis.com"?vMock(u,o):new Response("",{status:403}),now);A.equal(denied.state,"unavailable");A.equal(denied.metricSets.crash.httpStatus,403);
 A.throws(()=>V.parse({nextPageToken:"more"},"x",0.1,"2026-12-01","2026-12-15"));
 console.log("PASS v4.6.4 separate modern clicks CSV, legacy acquisitions, Vitals OAuth and threshold/denied/absence safeguards.");
 A.equal(g.propertyEvidence.permissionLevel,"siteRestrictedUser");A.equal(S.portalGuide("Google",g).propertyAccessVerified,true);A.equal(S.portalGuide("Google",g).ownershipVerified,false);
 A.equal(S.portalGuide("Bing",{state:"unavailable",httpStatus:403}).nextAction,"VERIFY_PROVIDER_PERMISSION");
 A.equal(S.portalGuide("Bing",{state:"unavailable",httpStatus:429}).nextAction,"RETRY_AFTER_PROVIDER_LIMIT");
 const bMock=async(u,o)=>{const x=new URL(u);A.equal(x.hostname,"ssl.bing.com");A.equal(o.redirect,"error");A.equal(x.searchParams.get("apikey"),"secret-test");return json({d:x.pathname.endsWith("GetQueryStats")?[{Date:"2026-12-10",Query:"MARU video player",Clicks:2,Impressions:5,AvgClickPosition:3,AvgImpressionPosition:4}]:[{Date:"2026-12-10",Clicks:2,Impressions:5}]});};
 const b=await S.bing({IGDC_BING_WEBMASTER_API_KEY:"secret-test"},bMock,now);A.equal(b.queryEvidence.state,"observed");A.equal(b.queryEvidence.maruBrandMatched[0].label,"MARU video player");A.ok(!JSON.stringify(b).includes("secret-test"));
 A.throws(()=>S.bingQueries({d:[{Date:"bad",Query:"test",Clicks:4,Impressions:1}]}));
 A.equal((await S.bing({IGDC_BING_WEBMASTER_API_KEY:"x"},async()=>new Response("",{status:403}),now)).state,"unavailable");
 A.equal(ADMIN.localCsv("搜索词,展现量,点击量\nMARU,9,2","baidu").observedRowSums.clicks,2);
 A.equal(ADMIN.localCsv("Запрос,Показы,Клики\nMARU,8,1","yandex").observedRowSums.impressions,8);
 A.ok(combined.portals.every(x=>x.nextStep?.action));console.log("PASS v4.6.5 Google access, Bing query sample, portal permission/rate-limit states and local exports.");
 const measuredRows=[];for(let i=0;i<56;i++){const dt=new Date(Date.UTC(2026,9,20+i)).toISOString().slice(0,10);measuredRows.push([dt,P.APP,"Google Play explore","video player","en-US",i<28?100:80,i<28?10:0,i<28?8:0,i<28?2:0].join(","));}
 const measured=ADMIN.localCsv([modernHead,...measuredRows].join("\n"),"google-play-clicks");
 const compare=ADMIN.compareLocalPlay(measured.playAcquisition,"play-explore",28);A.equal(compare.metrics.impressions.difference,-560);A.equal(compare.metrics.clicks.current,0);A.equal(compare.metrics.clicks.previous,280);A.equal(compare.clickRowRatio.current,0);
 const short=ADMIN.localCsv([modernHead,...measuredRows.slice(1)].join("\n"),"google-play-clicks");A.equal(ADMIN.compareLocalPlay(short.playAcquisition,"play-explore",28),null);
 const plan=ADMIN.improvementPlan({localEvidence:[measured],googlePlay:{vitals:vit},publicCoverage:{verifiedProductScopesByCountry:{KR:648}}});
 A.ok(plan.tasks.some(x=>x.code==="REVIEW_LISTING_CLICKS_play-explore"));A.ok(plan.tasks.some(x=>x.code==="REVIEW_VITALS_CRASH"));A.ok(plan.tasks.some(x=>x.code==="VERIFY_COUNTRY_PUBLICATION"));A.equal(plan.automaticPublication,false);
 const unknownPlan=ADMIN.improvementPlan({});A.ok(unknownPlan.tasks.some(x=>x.code==="IMPORT_PLAY_MODERN_CLICKS"));A.ok(!unknownPlan.tasks.some(x=>x.code.startsWith("REVIEW_LISTING_CLICKS")));
 A.equal(ADMIN.growthEvidence({localEvidence:[measured]}).state,"modern-click-report-only");
 console.log("PASS v4.6.6 complete period comparisons, missing-date guard, evidence-driven improvement plan, no automatic publication.");
 const locales=ASO.proposal("maru-player",C);A.equal(locales.length,30);A.equal(new Set(locales.map(x=>x.siteLanguage)).size,29);A.ok(!locales.some(x=>x.siteLanguage==="uz"));for(const x of locales){A.ok(x.title.startsWith("MARU "));A.ok([...x.title].length<=30);A.ok([...x.shortDescription].length<=80);A.equal(x.status,"review-required");}A.equal(locales.find(x=>x.language==="en-US").title,"MARU Video & Media Player");
 console.log("PASS 30 Play listing locale suggestions (29 site languages; Uzbek not mapped, Spanish two variants); review only.");
 const i18n=(await import(pathToFileURL(path.join(root,"netlify/functions/igdc-amplify-i18n.mjs")))).default,edge=(await import(pathToFileURL(path.join(root,"netlify/edge-functions/search-meta-injector.js")))).default;
 const all=D.languageTargets(C);A.equal(all.length,120);let guides=0,front=0,hybrid=0;
 const checkLink=(h,campaign)=>{const urls=[...h.matchAll(/<a\b[^>]*href="([^"]+)"/gi)].map(x=>x[1].replace(/&amp;/g,"&"));const u=urls.map(x=>{try{return new URL(x)}catch{return null}}).find(x=>x?.origin==="https://play.google.com"&&x.searchParams.get("id")===P.APP&&x.searchParams.has("referrer"));A.ok(u,campaign);const ref=new URLSearchParams(u.searchParams.get("referrer"));A.equal(ref.get("utm_source"),"igdcglobal");A.equal(ref.get("utm_campaign"),campaign);};
 for(const [file,campaign] of [["maru-android.html","maru_android_landing"],["maru-download.html","maru_download_page"],["igdc-amplify-maru.html","maru_guide_ko"]])checkLink(fs.readFileSync(path.join(root,file),"utf8"),campaign);
 for(const e of all){const u=origin+e.path;
  if(["platform","maru"].includes(e.family)){const r=await i18n(new Request(u)),h=await r.text();A.equal(r.status,200);const x=D.inspectLanguage(h,"",e,all,u);A.deepEqual(x.issues,[],e.path);if(e.family==="maru")checkLink(h,"maru_guide_"+e.code);guides++;}
  else {const html=fs.readFileSync(path.join(root,e.path.slice(1)),"utf8"),r=await edge(new Request(u,{headers:{"User-Agent":"Googlebot"}}),{next:async()=>new Response(html,{headers:{"Content-Type":"text/html"}})}),h=await r.text();const x=D.inspectLanguage(h,r.headers.get("x-robots-tag"),e,all,u);A.deepEqual(x.issues,[],e.path);if(x.directionMode==="ltr-shell-rtl-text-css")hybrid++;front++;}
 }
 A.equal(guides,60);A.equal(front,60);A.equal(hybrid,6);
 let allFront=0;for(const f of R.FRONT)for(const row of R.familyRows(f)){const u=row.url,h=fs.readFileSync(path.join(root,new URL(u).pathname.slice(1)),"utf8");const context={next:async()=>new Response(h,{headers:{"Content-Type":"text/html","Vary":"Accept-Encoding"}})};
 const res=await edge(new Request(u,{headers:{"User-Agent":"Mozilla/5.0 Chrome/159.0","Sec-Fetch-Mode":"navigate","Sec-Fetch-Dest":"document"}}),context);A.equal(await res.text(),h,u);A.match(res.headers.get("vary"),/User-Agent/i);A.match(res.headers.get("vary"),/Accept-Encoding/i);
 const bot=await edge(new Request(u,{headers:{"User-Agent":"Googlebot"}}),context),body=await bot.text();A.match(bot.headers.get("vary"),/User-Agent/i);A.ok(body.includes('rel="canonical"'),u);allFront++;}
 A.equal(allFront,210);
 console.log("PASS 60 guides (30 tagged MARU links), 60 home/distribution SEO audit including six explicitly styled RTL shells, 210 browser bodies unchanged and bot metadata.");
 console.log("All offline regression groups passed. Live provider data, deployed cache and rendered browser layout are not certified.");
}
main().catch(e=>{console.error(e);process.exitCode=1;});

