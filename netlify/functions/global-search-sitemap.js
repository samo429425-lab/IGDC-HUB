"use strict";
// Read-only search sitemap. Do not advertise private or unverified records.
const {buildRegistry}=require("./lib/search-exposure/registry");
const crypto=require("crypto");
const {completeFamilies,alternateXml}=require("./lib/search-route-links.v1");
const ORIGIN="https://igdcglobal.com",MAX_URLS=45000,DIRECTORY_PAGE_SIZE=80;
// Bounded warm-instance cache avoids rebuilding large approved snapshots for every crawler.
// A fresh Netlify instance always recomputes. This does not cache or publish private candidates.
const CACHE_MS=90*1000;
// Rendered XML is immutable within the same 90-second verified registry snapshot.
let cached=null,rendered=new Map();
function publicSitemapTargets(){
 const now=Date.now();
 if(cached&&cached.expires>now)return cached.value;
 const reg=buildRegistry(),seen=new Set(),targets=[];
 const push=(item)=>{const url=owned(item&&item.url);if(!url||seen.has(url))return;seen.add(url);targets.push({...item,url});};
 for(const item of reg.targets)push(item);
 // Expose only country directories backed by existing approved, verified market entries.
 const directory=ORIGIN+"/.netlify/functions/public-commerce-search-index";
 for(const code of Object.keys(reg.countryCounts||{}).sort()){
   if(/^[A-Z]{2}$/.test(code)&&reg.countryCounts[code]>0){
    const pages=Math.ceil(reg.countryCounts[code]/DIRECTORY_PAGE_SIZE);
    for(let page=1;page<=pages;page++){
     push({url:directory+"?country="+code+(page>1?"&page="+page:""),kind:"market-directory"});
    }
   }
 }
 const value={reg,targets};
 // Do not reuse an XML/ETag pair after the approved target snapshot expires.
 rendered.clear();cached={value,expires:now+CACHE_MS};return value;
}
function esc(v){return String(v||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
function owned(v){
 try{const u=new URL(String(v||""));return u.protocol==="https:"&&u.hostname==="igdcglobal.com"&&!u.username&&!u.password&&!u.hash?u.href:"";}catch(_e){return "";}
}
function lastmod(v){
 if(!v)return "";
 const d=Date.parse(String(v));
 if(!Number.isFinite(d)||d>Date.now()+300000)return "";
 return new Date(d).toISOString();
}
function urlset(targets,complete){
 const rows=['<?xml version="1.0" encoding="UTF-8"?>','<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'];
 for(const t of targets){
  rows.push("  <url>","    <loc>"+esc(t.url)+"</loc>");
  const stamp=lastmod(t.updatedAt||t.marketVerifiedAt);
  if(stamp)rows.push("    <lastmod>"+stamp+"</lastmod>");
  const alt=alternateXml(t.url,complete);
  if(alt)rows.push(alt);
  rows.push("  </url>");
 }
 return rows.concat("</urlset>").join("\n")+"\n";
}
function indexXml(parts){
 const rows=['<?xml version="1.0" encoding="UTF-8"?>','<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
 for(let i=1;i<=parts;i++)rows.push("  <sitemap>","    <loc>"+ORIGIN+"/.netlify/functions/global-search-sitemap?part="+i+"</loc>","  </sitemap>");
 return rows.concat("</sitemapindex>").join("\n")+"\n";
}
exports.handler=async event=>{
 try{
  const {reg,targets}=publicSitemapTargets();
  const parts=Math.max(1,Math.ceil(targets.length/MAX_URLS));
  const raw=event&&event.queryStringParameters&&event.queryStringParameters.part;
  if(raw!==undefined&&(!/^[1-9]\d{0,5}$/.test(String(raw))||Number(raw)>parts))return{statusCode:404,headers:{"content-type":"text/plain; charset=utf-8","cache-control":"no-store"},body:"Sitemap part not found"};
  const part=raw===undefined?0:Number(raw);
  const renderKey=parts>1&&!part?"index":String(part||1);
  let entry=rendered.get(renderKey);
  if(!entry){
   const body=parts>1&&!part?indexXml(parts):urlset(targets.slice(((part||1)-1)*MAX_URLS,(part||1)*MAX_URLS),completeFamilies(targets.map(x=>x.url)));
   const etag='"'+crypto.createHash("sha256").update(body).digest("hex")+'"';
   entry={body,etag};rendered.set(renderKey,entry);
  }
  const {body,etag}=entry;
   const headers={"content-type":"application/xml; charset=utf-8","cache-control":"public,max-age=90,s-maxage=180","x-content-type-options":"nosniff","etag":etag,"x-igdc-search-registry":reg.hash,"x-igdc-sitemap-parts":String(parts),"x-igdc-country-market-pages":String(reg.marketCommerceCount||0),"x-igdc-sitemap-directory-count":String(Object.keys(reg.countryCounts||{}).filter(k=>reg.countryCounts[k]>0).length)};
   if(String(event&&event.headers&&(event.headers["if-none-match"]||event.headers["If-None-Match"])||"").split(",").map(s=>s.trim()).includes(etag))return{statusCode:304,headers,body:""};
   return{statusCode:200,headers,body};
 }catch(e){return{statusCode:503,headers:{"content-type":"text/plain; charset=utf-8","cache-control":"no-store"},body:"Search sitemap unavailable"};}
};
