"use strict";
const A=require("node:assert/strict"),crypto=require("node:crypto"),fs=require("node:fs"),path=require("node:path"),M=require("node:module");
const S=require("../netlify/functions/lib/igdc-search-integrated-audit.v1");
const D=require("../netlify/functions/lib/igdc-search-deep-audit.v1");
const C=require("../netlify/functions/data/igdc-maru-organic-search.config.json");
const R=require("../netlify/functions/lib/search-route-links.v1");
const ASO=require("../netlify/functions/lib/igdc-play-aso.v1");
const O="https://igdcglobal.com",now=Date.parse("2026-12-23T00:00:00Z");
let tests=0;const pass=(label)=>{tests++;console.log("PASS "+label)};
const response=x=>new Response(JSON.stringify(x),{headers:{"content-type":"application/json"}});
async function main(){
 A.equal(S.VERSION,"4.7.0");pass("version");
 const proposed=ASO.proposal("maru-player",C);A.equal(proposed.length,30);for(const x of proposed){A.equal(x.status,"review-required");A.ok(x.title.length<=30);A.ok(x.shortDescription.length<=80);A.ok(x.fullDescription.length<=4000);pass("Play draft limits and review-only "+x.language);}
 A.equal(proposed.find(x=>x.language==="en-US").title,"MARU Video & Media Player");A.equal(proposed.find(x=>x.language==="ko-KR").title,"MARU 미디어 플레이어 · 비디오 플레이어");pass("Play Korean/English exact primary categories");
 const local=fs.readFileSync(path.resolve(__dirname,"../admin/play-aso.html"),"utf8");A.ok(local.includes("MARU Video & Media Player"));A.ok(local.includes('const VERSION="4.7.0"'));pass("offline ASO tool synchronized");
 const {default:guide}=await import("../netlify/functions/igdc-amplify-i18n.mjs");
 const all=D.languageTargets(C);
 for(const e of all.filter(x=>["platform","maru"].includes(x.family))){
   const u=O+e.path,res=await guide(new Request(u)),h=await res.text();
   A.equal(res.status,200);A.deepEqual(D.inspectLanguage(h,"",e,all,u).issues,[]);
   if(e.family==="maru"){A.match(h,/<h1[^>]*>[^<]+\| MARU<\/h1>/);A.match(h,/<title>[^<]+\| MARU · Android \/ Windows<\/title>/);A.ok(h.includes("id=com.maru.mediaplayer"));A.ok(h.includes("maru_guide_"+e.code));}
   pass("localized route/canonical/alternates/RTL "+e.family+"/"+e.code);
 }
 for(const file of ["maru-download.html","maru-android.html"]){
   const h=fs.readFileSync(path.resolve(__dirname,"..",file),"utf8");
   A.match(h,/<title>[^<]*미디어 플레이어[^<]*비디오 플레이어[^<]*<\/title>/);A.match(h,/id=com.maru.mediaplayer/);
   pass("existing landing "+file);
 }
 const creds={type:"service_account",client_email:"fixture@example.iam.gserviceaccount.com",private_key:crypto.generateKeyPairSync("rsa",{modulusLength:2048}).privateKey.export({type:"pkcs8",format:"pem"})};
 const env={IGDC_GSC_SERVICE_ACCOUNT_JSON:JSON.stringify(creds)};
 const calls=[];let active=0,max=0;
 async function mock(url,opts){
   const u=new URL(url);active++;max=Math.max(max,active);
   try{
     await new Promise(r=>setImmediate(r));
     if(u.hostname==="oauth2.googleapis.com")return response({access_token:"fixture-token"});
     A.equal(opts.headers.authorization,"Bearer fixture-token");
     if(u.pathname.endsWith("/sitemaps"))return response({sitemap:[]});
     if(opts.method==="GET")return response({siteUrl:"sc-domain:igdcglobal.com",permissionLevel:"siteRestrictedUser"});
     const b=JSON.parse(opts.body);
     if(u.pathname.endsWith("index:inspect"))return response({inspectionResult:{indexStatusResult:{verdict:"PASS",googleCanonical:b.inspectionUrl}}});
     calls.push(b);
     const f=b.dimensionFilterGroups?.[0]?.filters||[];
     if(f.some(x=>x.dimension==="page"&&x.expression.includes("/product/")))return response({rows:[{...(b.dimensions?{keys:[b.dimensions[0]==="country"?"kor":"running shoes"]}:{}),clicks:2,impressions:20,position:12}]});
     if(b.dimensions?.[0]==="query")return response({rows:[{keys:["video player"],clicks:3,impressions:30,position:9}]});
     if(b.dimensions?.[0]==="country")return response({rows:[{keys:["kor"],clicks:3,impressions:30,position:9}]});
     return response({rows:[{clicks:3,impressions:30,position:9}]});
   } finally{active--;}
 }
 const g=await S.google(env,mock,now);
 A.equal(g.state,"connected");A.ok(max<=8);pass("bounded provider concurrency, observed max "+max);
 A.equal(g.productDiscovery.current28.metrics.impressions,20);A.equal(g.productDiscovery.queries.rows[0].label,"running shoes");A.equal(g.productDiscovery.countries.rows[0].label,"kor");pass("product page scope actual provider evidence");
 for(const k of ["windows","android","guides"]){A.equal(g.primaryTerms[k].rows[0].label,"video player");pass("generic exact term page scope "+k)}
 const watch=calls.filter(x=>x.dimensionFilterGroups?.[0]?.filters.some(f=>f.dimension==="query"&&f.operator==="equals"));
 A.equal(watch.length,7);A.ok(watch.every(x=>x.dimensionFilterGroups[0].filters.some(f=>f.dimension==="page"&&f.expression.includes("maru-download"))));pass("7 watch queries restricted to MARU pages");
 A.ok(calls.filter(x=>x.dimensionFilterGroups?.[0]?.filters.some(f=>f.expression.includes("/product/"))).length===4);pass("4 product calls, no per-SKU fanout");
 A.equal((await S.google({},()=>{throw Error("unexpected network")},now)).state,"not-configured");pass("no configured credential no call");
 const denied=await S.google(env,async()=>new Response("",{status:403}),now);A.equal(denied.state,"unavailable");A.equal(denied.httpStatus,403);pass("denial not zero");
 A.equal(S.googleMetric({rows:[]}).state,"no-data");A.throws(()=>S.googleMetric({rows:[{clicks:5,impressions:2,position:1}]}));pass("empty and invalid metrics");
 const off=await S.releaseMetrics({},()=>{throw Error("unexpected call")},now);A.equal(off.state,"not-configured");pass("release requests opt-in only");
 let count=0;const releaseEnv={IGDC_RELEASE_METRICS_ENABLED:"true"};
 const rm=await S.releaseMetrics(releaseEnv,async(url)=>{count++;const u=new URL(url);A.equal(u.hostname,"api.github.com");const win=u.pathname.endsWith("/tags/v1.0.0");return response({draft:false,tag_name:win?"v1.0.0":"fixture",assets:[{id:win?1:2,name:win?"maru-media-player-setup.exe":"MARU-Capture-Windows-x64.exe",download_count:22}]});},now);
 A.equal(rm.state,"observed");A.equal(count,2);A.equal(rm.assets[0].downloadCount,22);A.equal(rm.assets[1].assetId,2);pass("two fixed release asset requests, no binary download");
 const noasset=await S.releaseMetrics(releaseEnv,async()=>response({draft:false,tag_name:"fixture",assets:[]}),now);A.equal(noasset.state,"unavailable");A.equal(noasset.assets[0].downloadCount,null);pass("missing release asset not zero");
 const rate=await S.releaseMetrics(releaseEnv,async()=>new Response("",{status:429}),now);A.equal(rate.assets[0].httpStatus,429);pass("release quota denial explicitly unavailable");
 const wrong=await S.releaseMetrics(releaseEnv,async()=>response({draft:true,tag_name:"fixture",assets:[]}),now);A.equal(wrong.assets[0].reason,"INVALID_RELEASE_RESPONSE");pass("draft release rejected");
 // Inject registry fixtures at module boundary; real HTML renderer, no storage or network.
 let reg={source:"no_verified_public_front_release",targets:[]};
 const standard={researchView:()=>({})};
 const registry={commerceDetailRegistry:()=>reg,ORIGIN:O,hasMarket:(t,c)=>t.markets.some(m=>m.country===c),marketUrl:(id,c)=>O+"/product/"+id+"/"+c,marketName:(c,l)=>l==="ko"?"한국":"United States"};
 const old=M._load;
 M._load=function(id,parent,...rest){if(parent?.filename.endsWith("/product-search-detail.js")){
  if(id.includes("search-exposure/registry"))return registry;
  if(id.includes("commerce-product-standard"))return standard;
  if(id.includes("request-geo"))return {fromEvent:()=>({country:"KR"})};
 }return old.call(this,id,parent,...rest)};
 let handler;try{handler=require("../netlify/functions/product-search-detail").handler;}finally{M._load=old;}
 const get=(suffix,q={})=>handler({rawUrl:O+"/product/"+suffix,queryStringParameters:q});
 let res=await get("abc");A.equal(res.statusCode,503);A.equal(res.headers["retry-after"],"300");A.equal(res.headers["cache-control"],"no-store");pass("invalid projection does not emit deletion 404");
 reg={source:"canonical_ip_detail_projection",targets:[]};res=await get("abc");A.equal(res.statusCode,404);pass("verified absent product remains 404");
 reg.targets=[{kind:"commerce",id:"abc",title:"Trail shoe",category:"Running shoes",description:"Local product fixture",url:O+"/product/abc",outboundUrl:O+"/out?x=1",markets:[{country:"KR",nameKo:"한국",nameEn:"Korea"},{country:"US",nameKo:"미국",nameEn:"United States"}],price:12,currency:"USD",brand:"Fixture"}];
 res=await get("abc/US");A.equal(res.statusCode,200);A.match(res.body,/<html lang="en"/);A.match(res.body,/<title>Trail shoe · Running shoes/);A.match(res.body,/rel="canonical" href="https:\/\/igdcglobal.com\/product\/abc\/US"/);A.doesNotMatch(res.body,/"@type":"Offer"/);pass("foreign market English fallback, category title, no fake offer");
 res=await get("abc/KR");A.match(res.body,/<html lang="ko"/);pass("KR Korean default");
 res=await get("abc/US",{lang:"ja"});A.match(res.body,/<html lang="en"/);pass("unsupported product locale truthfully English");
 A.equal((await get("abc/JP")).statusCode,404);pass("unapproved market not exposed");
 A.equal((await get("abc/us")).statusCode,404);pass("invalid lower-case market path");
 A.equal((await get("bad%2Fid")).statusCode,404);pass("invalid path rejected");
 console.log("TOTAL "+tests+" passed; offline fixtures only, no live rank/production claim.");
}
main().catch(e=>{console.error(e);process.exitCode=1});
