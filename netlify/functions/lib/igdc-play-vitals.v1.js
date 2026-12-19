"use strict";
// Fixed-package, read-only Android vitals. No release edits, no publication, no inferred ranks.
const crypto=require("node:crypto");
const PACKAGE="com.maru.mediaplayer",SCOPE="https://www.googleapis.com/auth/playdeveloperreporting";
const specs=[["crash","crashRateMetricSet","userPerceivedCrashRate28dUserWeighted",0.0109],["anr","anrRateMetricSet","userPerceivedAnrRate28dUserWeighted",0.0047]];
const failure=e=>({state:"unavailable",reason:/^[A-Z_]+$/.test(e?.code||"")?e.code:"VITALS_REQUEST_FAILED",httpStatus:[400,401,403,404,429,500,502,503,504].includes(e?.httpStatus)?e.httpStatus:null});
const err=code=>Object.assign(new Error(code),{code});
const date=n=>new Date(n).toISOString().slice(0,10);
function time(s){const [year,month,day]=s.split("-").map(Number);return{year,month,day,timeZone:{id:"America/Los_Angeles"}};}
function rowDate(t){if(!t||![t.year,t.month,t.day].every(Number.isInteger))return null;const s=[t.year,String(t.month).padStart(2,"0"),String(t.day).padStart(2,"0")].join("-");const n=Date.parse(s);return Number.isFinite(n)&&date(n)===s?s:null;}
function parse(doc,metric,threshold,start,end){
 if(!doc||typeof doc!=="object"||doc.error||doc.rows!==undefined&&!Array.isArray(doc.rows))throw err("VITALS_RESPONSE_FORMAT");
 if(doc.nextPageToken||doc.rows?.length>35)throw err("VITALS_INCOMPLETE_PAGE");
 const seen=new Set(),rows=[];
 for(const r of doc.rows||[]){
  const d=rowDate(r.startTime);
  if(!d||d<start||d>=end||seen.has(d)||r.aggregationPeriod!=="DAILY"||r.dimensions?.length)throw err("VITALS_INVALID_ROW");
  seen.add(d);
  const m=r.metrics?.filter(x=>x.metric===metric);if(!Array.isArray(m)||m.length!==1)throw err("VITALS_INVALID_METRIC");
  const value=m[0].decimalValue?.value;
  if(value===undefined||value===null||value==="")continue;
  if(typeof value!=="string"||value.length>80||!/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value)||!Number.isFinite(Number(value))||Number(value)<0||Number(value)>1)throw err("VITALS_INVALID_DECIMAL");
  rows.push({date:d,rate:Number(value)});
 }
 rows.sort((a,b)=>a.date.localeCompare(b.date));const latest=rows.at(-1)||null;
 return{state:latest?"observed":"no-data",metric,latest,threshold,thresholdReview:latest?latest.rate>=threshold:null,requestedPeriod:{startDate:start,endExclusive:end},daysObserved:rows.length,rows,note:"Provider 28-day user-weighted rate, not an average of daily rates. Threshold comparison is an advisory, not a Play enforcement decision."};
}
async function read(env,request,fetcher,now=Date.now()){
 const raw=String(env.IGDC_PLAY_VITALS_SERVICE_ACCOUNT_JSON||"").trim(),base={packageName:PACKAGE,source:"Google Play Developer Reporting API",productionReleaseVerified:false,deviceEligibilityVerified:false};
 if(!raw)return{...base,state:"not-configured",reason:"PLAY_VITALS_READ_ONLY_CONNECTION_REQUIRED"};
 try{
  let a;try{a=JSON.parse(raw)}catch{throw err("INVALID_VITALS_CREDENTIAL")}
  if(a?.type!=="service_account"||typeof a.client_email!=="string"||!a.client_email.endsWith(".gserviceaccount.com")||typeof a.private_key!=="string"||!a.private_key.includes("PRIVATE KEY"))throw err("INVALID_VITALS_CREDENTIAL");
  const enc=v=>Buffer.from(JSON.stringify(v)).toString("base64url"),iat=Math.floor(now/1000),jwt=enc({alg:"RS256",typ:"JWT"})+"."+enc({iss:a.client_email,scope:SCOPE,aud:"https://oauth2.googleapis.com/token",iat,exp:iat+600});
  let assertion;try{assertion=jwt+"."+crypto.sign("RSA-SHA256",Buffer.from(jwt),a.private_key).toString("base64url")}catch{throw err("INVALID_VITALS_CREDENTIAL")}
  const token=await request("https://oauth2.googleapis.com/token",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion}).toString()},fetcher);
  if(typeof token.access_token!=="string"||!token.access_token||token.access_token.length>8192)throw err("VITALS_TOKEN_INVALID");
  // Conservative endpoint time bounds; use most recent actual returned row, never fill missing dates.
  const end=date(now-3*86400000),start=date(Date.parse(end)-28*86400000);
  const metricSets=Object.fromEntries(await Promise.all(specs.map(async([id,set,metric,threshold])=>{
   try{const doc=await request("https://playdeveloperreporting.googleapis.com/v1beta1/apps/"+PACKAGE+"/"+set+":query",{method:"POST",headers:{authorization:"Bearer "+token.access_token,"content-type":"application/json"},body:JSON.stringify({timelineSpec:{aggregationPeriod:"DAILY",startTime:time(start),endTime:time(end)},metrics:[metric],pageSize:31})},fetcher);return[id,parse(doc,metric,threshold,start,end)];}
   catch(e){return[id,failure(e)]}
  })));
  const ss=Object.values(metricSets).map(x=>x.state);return{...base,state:ss.every(x=>x==="observed")?"observed":ss.includes("observed")?"partial":ss.every(x=>x==="no-data")?"no-data":"unavailable",metricSets};
 }catch(e){return{...base,...failure(e)}}
}
module.exports={read,parse,PACKAGE,SCOPE};
