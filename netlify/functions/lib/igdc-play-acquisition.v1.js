"use strict";
// Optional official Play Console *read only* acquisition reports. Fixed app,
// paths, scopes and bounded responses; no publishing or user-level identifiers.
const crypto=require("node:crypto");
const {csvParse}=require("./igdc-play-aso.v1");
const APP="com.maru.mediaplayer", DAY=86400000, LIMIT=2*1024*1024, TIMEOUT=6500;
const CHANNELS=["play-search","play-explore","igdc-referral","other-referral","other"];
const norm=v=>String(v??"").trim().toLowerCase();
const iso=n=>new Date(n).toISOString().slice(0,10);
const bad=(code,status=null)=>Object.assign(new Error(code),{code,status});
function failure(e){return{state:"unavailable",reason:/^[A-Z_]+$/.test(e?.code||"")?e.code:"REPORT_REQUEST_FAILED",httpStatus:[400,401,403,404,429,500,502,503,504].includes(e?.status)?e.status:null};}
function windows(now){
 // Monthly Store Performance CSV is commonly delayed several days. Use fixed
 // conservative cutoff; missing days remain missing, not fabricated zeros.
 const end=Date.parse(iso(now-7*DAY)+"T00:00:00Z");
 const range=(offset,days)=>({startDate:iso(end-(offset+days-1)*DAY),endDate:iso(end-offset*DAY),days});
 return {current7:range(0,7),previous7:range(7,7),current28:range(0,28),previous28:range(28,28)};
}
function months(period){
 const out=new Set();for(let n=Date.parse(period.previous28.startDate);n<=Date.parse(period.current28.endDate);n+=DAY)out.add(iso(n).slice(0,7).replace("-",""));return [...out];
}
function config(env){
 const bucket=String(env.IGDC_PLAY_REPORT_BUCKET||"").trim(),raw=String(env.IGDC_PLAY_REPORT_SERVICE_ACCOUNT_JSON||"").trim();
 if(!bucket||!raw)return null;
 if(!/^pubsite_prod_(?:rev_)?[0-9]{5,30}$/.test(bucket))throw bad("INVALID_PLAY_REPORT_BUCKET");
 let a;try{a=JSON.parse(raw)}catch(_){throw bad("INVALID_PLAY_CREDENTIAL")}
 if(a?.type!=="service_account"||typeof a.client_email!=="string"||!a.client_email.endsWith(".gserviceaccount.com")||typeof a.private_key!=="string"||!a.private_key.includes("PRIVATE KEY"))throw bad("INVALID_PLAY_CREDENTIAL");
 return {bucket,account:a};
}
function assertion(a,now){
 const enc=v=>Buffer.from(JSON.stringify(v)).toString("base64url"),iat=Math.floor(now/1000);
 const data=enc({alg:"RS256",typ:"JWT"})+"."+enc({iss:a.client_email,scope:"https://www.googleapis.com/auth/devstorage.read_only",aud:"https://oauth2.googleapis.com/token",iat,exp:iat+600});
 try{return data+"."+crypto.sign("RSA-SHA256",Buffer.from(data),a.private_key).toString("base64url")}catch(_){throw bad("INVALID_PLAY_CREDENTIAL")}
}
async function bytes(url,options,fetcher){
 const u=new URL(url);if(u.protocol!=="https:"||!["oauth2.googleapis.com","storage.googleapis.com"].includes(u.hostname)||u.username||u.password||u.port)throw bad("INVALID_PLAY_ENDPOINT");
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),TIMEOUT);
 try{
  const r=await fetcher(u.href,{...options,signal:ctrl.signal,redirect:"error",cache:"no-store"});
  if(!r.ok)throw bad("PLAY_REPORT_HTTP_ERROR",r.status);
  if(Number(r.headers?.get("content-length")||0)>LIMIT)throw bad("PLAY_REPORT_TOO_LARGE");
  if(!r.body?.getReader)throw bad("PLAY_REPORT_STREAM_REQUIRED");
  const reader=r.body.getReader();let size=0;const chunks=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>LIMIT){await reader.cancel();throw bad("PLAY_REPORT_TOO_LARGE")}chunks.push(Buffer.from(value))}}finally{reader.releaseLock()}
  return Buffer.concat(chunks);
 }catch(e){if(/^[A-Z_]+$/.test(e?.code||""))throw e;throw bad(ctrl.signal.aborted?"PLAY_REPORT_TIMEOUT":"PLAY_REPORT_NETWORK_ERROR")}
 finally{clearTimeout(timer)}
}
function decode(buf){
 const b=new Uint8Array(buf),enc=b[0]===255&&b[1]===254?"utf-16le":b[0]===254&&b[1]===255?"utf-16be":"utf-8";
 try{return new TextDecoder(enc,{fatal:true}).decode(b)}catch(_){throw bad("PLAY_REPORT_ENCODING")}
}
function count(v){if(v==null||v===""||/^(?:-|—|n\/a|<\s*\d+)$/i.test(v))return null;if(!/^\d+$/.test(v)||!Number.isSafeInteger(Number(v)))throw bad("INVALID_PLAY_COUNT");return Number(v)}
function source(row){
 const s=norm(row["traffic source"]),utm=norm(row["utm source"]);
 if(s==="google play search")return"play-search";
 if(s==="google play explore")return"play-explore";
 if(["third-party referrals","ads and referrals","paid and direct","third party referrals"].includes(s))return utm==="igdcglobal"?"igdc-referral":"other-referral";
 return"other";
}
function parseMonth(csv,month,kind){
 const {headers,rows}=csvParse(csv);
 const required=["date","package name","store listing acquisitions","store listing visitors",...(kind==="traffic_source"?["traffic source","search term","utm source","utm campaign"]:["country"])];
 if(!required.every(x=>headers.includes(x)))throw bad("PLAY_REPORT_HEADER_MISMATCH");
 const allowed=new Set([...required,"store listing conversion rate"]);if(headers.some(h=>!allowed.has(h)))throw bad("PLAY_REPORT_UNEXPECTED_DIMENSIONS");
 const seen=new Set();return rows.map(row=>{
  const date=row.date;
  if(row["package name"]!==APP||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||iso(Date.parse(date))!==date||date.slice(0,7).replace("-","")!==month)throw bad("PLAY_REPORT_IDENTITY_OR_DATE");
  const dims=kind==="traffic_source"?["traffic source","search term","utm source","utm campaign"]:["country"];
  if(dims.some(k=>/^(?:all|total|전체|합계)$/i.test(row[k])))throw bad("PLAY_REPORT_OVERLAPPING_TOTAL");
  if(!row[dims[0]])throw bad("PLAY_REPORT_MISSING_DIMENSION");
  const id=JSON.stringify([date,...dims.map(k=>row[k])]);if(seen.has(id))throw bad("PLAY_REPORT_DUPLICATE_ROW");seen.add(id);
  const visitors=count(row["store listing visitors"]),acquisitions=count(row["store listing acquisitions"]);
  if(visitors!==null&&acquisitions!==null&&acquisitions>visitors)throw bad("PLAY_REPORT_ACQUISITION_EXCEEDS_VISITORS");
  // Preserve only a bounded list of aggregate search terms and country labels.
  const term=kind==="traffic_source"&&source(row)==="play-search"&&row["search term"]&&!/^(other|기타)$/i.test(row["search term"])?row["search term"].slice(0,120):null;
  return {date,source:kind==="traffic_source"?source(row):null,term,campaign:kind==="traffic_source"&&source(row)==="igdc-referral"&&/^maru_[a-z0-9_]{1,64}$/.test(row["utm campaign"])?row["utm campaign"]:null,country:kind==="country"?row.country.slice(0,80):null,visitors,acquisitions};
 });
}
function aggregate(rows){let v=0,a=0,vr=0,ar=0;const days=new Set();for(const r of rows){days.add(r.date);if(r.visitors!==null){v+=r.visitors;vr++}if(r.acquisitions!==null){a+=r.acquisitions;ar++}}
 if(!Number.isSafeInteger(v)||!Number.isSafeInteger(a))throw bad("PLAY_REPORT_COUNT_OVERFLOW");
 return {rows:rows.length,daysObserved:days.size,visitorRowSum:vr?v:null,acquisitionRowSum:ar?a:null,visitorRows:vr,acquisitionRows:ar,rowRatio:rows.length&&vr===rows.length&&ar===rows.length&&v>0?a/v:null};
}
function summarize(rows,period,kind){
 const selected=rows.filter(x=>x.date>=period.startDate&&x.date<=period.endDate),overall=aggregate(selected);
 const by=(key,labels)=>Object.fromEntries(labels.map(label=>[label,aggregate(selected.filter(r=>r[key]===label))]));
 const takeTop=key=>{const groups=new Map();for(const r of selected){const v=r[key];if(!v)continue;if(!groups.has(v))groups.set(v,[]);groups.get(v).push(r)}return [...groups].map(([label,items])=>({label,...aggregate(items)})).sort((a,b)=>(b.visitorRowSum??-1)-(a.visitorRowSum??-1)).slice(0,20)};
 return {period,state:!selected.length?"no-data":overall.daysObserved===period.days&&overall.visitorRows===overall.rows&&overall.acquisitionRows===overall.rows?"observed-all-dates":"partial",overall,channels:kind==="traffic_source"?by("source",CHANNELS):null,topSearchTerms:kind==="traffic_source"?takeTop("term"):null,topCountries:kind==="country"?takeTop("country"):null,igdcCampaigns:kind==="traffic_source"?takeTop("campaign"):null};
}
function compare(a,b,sourceName){
 const x=a?.channels?.[sourceName],y=b?.channels?.[sourceName];
 if(a?.state!=="observed-all-dates"||b?.state!=="observed-all-dates"||!x?.rows||!y?.rows||x.daysObserved!==a.period.days||y.daysObserved!==b.period.days||x.visitorRows!==x.rows||y.visitorRows!==y.rows||x.acquisitionRows!==x.rows||y.acquisitionRows!==y.rows)return null;
 return {visitorRowSumDelta:x.visitorRowSum-y.visitorRowSum,acquisitionRowSumDelta:x.acquisitionRowSum-y.acquisitionRowSum,rowRatioDelta:x.rowRatio!=null&&y.rowRatio!=null?x.rowRatio-y.rowRatio:null};
}
async function read(env,fetcher=globalThis.fetch,now=Date.now()){
 const base={packageName:APP,source:"Google Play Console monthly Store Performance reports",rank:null,impressions:null,clicks:null,uniqueInstalls:null,note:"Daily segmented visitor/acquisition row sums are not deduplicated period users or installs. Missing dates, rows and suppressed values are not zero. Search and Explore are distinct; Explore includes more than generic searches. Legacy reports do not provide impressions or ranking."};
 let c;try{c=config(env)}catch(e){return{...base,...failure(e)}}
 if(!c)return{...base,state:"not-configured",reason:"PLAY_REPORT_READ_ONLY_CONNECTION_REQUIRED"};
 try{
  const doc=JSON.parse(decode(await bytes("https://oauth2.googleapis.com/token",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion:assertion(c.account,now)})},fetcher)));
  if(typeof doc.access_token!=="string"||!doc.access_token||doc.access_token.length>8192)throw bad("PLAY_TOKEN_MISSING");
  const period=windows(now),kinds=["traffic_source","country"],ms=months(period);
  const reports=await Promise.all(ms.flatMap(month=>kinds.map(async kind=>{
   try{const object="stats/store_performance/store_performance_"+APP+"_"+month+"_"+kind+".csv",url="https://storage.googleapis.com/storage/v1/b/"+encodeURIComponent(c.bucket)+"/o/"+encodeURIComponent(object)+"?alt=media";
    const rows=parseMonth(decode(await bytes(url,{method:"GET",headers:{authorization:"Bearer "+doc.access_token}},fetcher)),month,kind);
    return {month,kind,state:"read",rows};
   }catch(e){return {month,kind,...failure(e),rows:[]}}
  })));
  const breakdowns=Object.fromEntries(kinds.map(kind=>[kind,Object.fromEntries(Object.entries(period).map(([k,p])=>[k,summarize(reports.filter(r=>r.kind===kind).flatMap(r=>r.rows),p,kind)]))]));
  const t=breakdowns.traffic_source;
  const changes=Object.fromEntries(CHANNELS.map(k=>[k,{sevenDay:compare(t.current7,t.previous7,k),twentyEightDay:compare(t.current28,t.previous28,k)}]));
  return {...base,state:reports.every(x=>x.state==="read")&&t.current28.state==="observed-all-dates"&&t.previous28.state==="observed-all-dates"&&breakdowns.country.current28.state==="observed-all-dates"&&breakdowns.country.previous28.state==="observed-all-dates"?"observed":reports.some(x=>x.state==="read")?"partial":"unavailable",months:reports.map(({rows,...x})=>({...x,rowCount:rows.length})),breakdowns,changes};
 }catch(e){return {...base,...failure(e)}}
}
module.exports={read,windows,months,parseMonth,summarize,compare,source,decode,APP};
