"use strict";
/* IGDC 4.5 search-only audits. No writes, URL submission or arbitrary network destinations.
   The browser calls bounded batches; a failed batch never becomes a successful full audit. */
const ORIGIN="https://igdcglobal.com", MAX_XML=12*1024*1024, MAX_HTML=720000, BATCH=6;
const ROOTS={static:"/sitemap.xml",global:"/sitemap-global.xml",direct:"/.netlify/functions/global-search-sitemap",amplify:"/.netlify/functions/igdc-amplify-sitemap",baidu:"/.netlify/functions/igdc-amplify-baidu-sitemap"};
const Routes=require("./search-route-links.v1");
const DIRECTORY=ORIGIN+"/.netlify/functions/public-commerce-search-index";
function err(code){throw Object.assign(new Error(code),{code});}
function owned(value){try{const u=new URL(value);return u.origin===ORIGIN&&!u.username&&!u.password&&!u.hash?u.href:null;}catch(_){return null;}}
function decode(s){return String(s).replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi,m=>{
 const name=m.slice(1,-1);if(name[0]==="#"){const n=name[1].toLowerCase()==="x"?parseInt(name.slice(2),16):Number(name.slice(1));if(!Number.isInteger(n)||n<=0||n>0x10ffff||(n>=0xd800&&n<=0xdfff))err("INVALID_ENTITY");return String.fromCodePoint(n);}
 return {amp:"&",lt:"<",gt:">",quot:'"',apos:"'"}[name]??m;
});}
function sitemapXml(xml){
 // Only sitemap protocol roots, one loc per direct entry. Reject DTD/entities and
 // mismatched XML nesting. This is not a general XML/XSD validator.
 if(typeof xml!=="string"||Buffer.byteLength(xml)>MAX_XML||/<!DOCTYPE|<!ENTITY|<!\[CDATA\[/i.test(xml))err("INVALID_XML");
 const text=xml.replace(/^\uFEFF/,"").replace(/<!--[\s\S]*?-->/g,"").replace(/^\s*<\?xml[^?]*\?>/i,"");
 const token=/<[^>]+>|[^<]+/g,stack=[],locs=[],alternateRows=new Map();let m,at=0,root=null,entry=null,locText="",closed=false;
 while((m=token.exec(text))){
  if(m.index!==at)err("XML_TOKEN");at=token.lastIndex;const s=m[0];
  if(s.startsWith("<")){
   const tag=/^<(\/?)([A-Za-z_][\w.:-]*)(?:\s+(?:[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"]*"|'[^']*')\s*)*)?\s*(\/?)>$/.exec(s);
   if(!tag)err("XML_TAG");
   const [,end,name,self]=tag,local=name.split(":").pop();
   if(end){
    if(self||stack.pop()!==name)err("XML_NESTING");
    if(stack.length===2&&local==="loc"){if(!entry||entry.loc!==null)err("DUPLICATE_LOC");if(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[\da-f]+;)/i.test(locText))err("INVALID_ENTITY");entry.loc=decode(locText.trim());locText="";}
    if(stack.length===1&&local===(root==="urlset"?"url":"sitemap")){if(!entry?.loc)err("MISSING_LOC");locs.push(entry.loc);if(entry.alternates.length)alternateRows.set(entry.loc,entry.alternates);entry=null;if(locs.length>50000)err("SITEMAP_LIMIT");}
    if(!stack.length)closed=true;
   }else{
    if(!stack.length){if(root||closed||!["urlset","sitemapindex"].includes(local)||self)err("XML_ROOT");root=local;}
    else if(stack.length===1){if(local!==(root==="urlset"?"url":"sitemap")||self)err("XML_ENTRY");entry={loc:null,alternates:[]};}
    else if(stack.length===2&&local==="loc"){if(self)err("MISSING_LOC");locText="";}
    else if(stack.length===2&&name==="xhtml:link"&&root==="urlset"){const a=attrs(s);if(entry.alternates.length>=64)err("ALTERNATE_LIMIT");entry.alternates.push({tag:a.hreflang,url:a.href,rel:a.rel});}
    else if(stack.length>=3&&stack[2]?.split(":").pop()==="loc")err("INVALID_LOC");
    if(!self)stack.push(name);
   }
  }else{
   if(stack.length===3&&stack[2].split(":").pop()==="loc")locText+=s;
   else if(stack.length<3&&s.trim())err("XML_TEXT");
  }
 }
 if(at!==text.length||stack.length||!root||!closed)err("XML_TRUNCATED");
 return{kind:root,locs,alternateRows};
}
async function readOwned(path,max,fetcher=globalThis.fetch){
 let url=owned(ORIGIN+path);if(!url)err("UNOWNED_URL");
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),7500);
 try{
  for(let n=0;n<3;n++){
   const r=await fetcher(url,{method:"GET",redirect:"manual",signal:ctrl.signal,cache:"no-store",headers:{accept:"text/html,application/xml,text/xml,text/plain;q=0.8","user-agent":"IGDC-ReadOnly-Diagnostic/4.5"}});
   if([301,302,303,307,308].includes(r.status)){const next=owned(new URL(r.headers.get("location")||"",url).href);await r.body?.cancel?.();if(!next||next===url)err("UNSAFE_REDIRECT");const a=new URL(url),b=new URL(next);const normalized=x=>x.pathname.replace(/\.html$/i,"").replace(/\/$/,"");if(normalized(a)!==normalized(b)||a.search!==b.search)err("UNEXPECTED_REDIRECT");url=next;continue;}
   const type=String(r.headers.get("content-type")||"").toLowerCase(),hash=r.headers.get("x-igdc-search-registry")||null;
   if(!r.ok){await r.body?.cancel?.();return{status:r.status,url,type,hash,body:null};}
   const declared=Number(r.headers.get("content-length")||0);if(declared>max){await r.body?.cancel?.();err("BODY_LIMIT");}
   let body;
   if(r.body?.getReader){const reader=r.body.getReader(),parts=[];let bytes=0;try{for(;;){const p=await reader.read();if(p.done)break;bytes+=p.value.byteLength;if(bytes>max){await reader.cancel();err("BODY_LIMIT");}parts.push(Buffer.from(p.value));}}finally{reader.releaseLock();}body=Buffer.concat(parts).toString("utf8");}
   else{body=await r.text();if(Buffer.byteLength(body)>max)err("BODY_LIMIT");}
   return{status:r.status,url,type,hash,robots:r.headers.get("x-robots-tag")||"",baiduParts:r.headers.get("x-igdc-amplify-baidu-parts"),body};
  }
  err("REDIRECT_LIMIT");
 }finally{clearTimeout(timer);}
}
function registryTargets(reg){
 const set=new Set();for(const t of reg?.targets||[]){const url=owned(t.url);if(url)set.add(url);}
 for(const [cc,n] of Object.entries(reg?.countryCounts||{})){if(!/^[A-Z]{2}$/.test(cc)||!Number.isSafeInteger(n)||n<=0)continue;for(let p=1;p<=Math.ceil(n/80);p++)set.add(DIRECTORY+"?country="+cc+(p>1?"&page="+p:""));}
 return [...set];
}
function privateOrLegacy(url){
 try{const u=new URL(url);return /^\/(?:admin(?:\/|[.-])|callback\.html|commerce-(?:admin|candidate|country-control)|media-candidate|social-candidate|donation-candidate|product-go-live-audit|sw-nuke|(?:[^/]+\/)?content(?:\.html)?(?:\/|$)|(?:[^/]+\/)?search(?:\.html)?(?:\/|$))/i.test(u.pathname)||(/^\/igdc-amplify-search(?:\.html)?$/i.test(u.pathname)&&!!u.search);}
 catch(_){return true;}
}
function productLike(url){try{return /^\/(?:product\/|media-content\/)/.test(new URL(url).pathname);}catch(_){return false;}}
function partUrl(kind,n){return ORIGIN+(kind==="global"||kind==="direct"?ROOTS.direct:ROOTS[kind])+"?part="+n;}
function auditSitemap(xml,kind,reg,part=0,headerHash=null){
 const d=sitemapXml(xml),expected=registryTargets(reg),expectedSet=new Set(expected),issues=[],seen=new Set();
 let duplicates=0,foreign=0,privateCount=0,unapproved=0;
 for(const raw of d.locs){const u=owned(raw);if(!u){foreign++;continue;}if(seen.has(u))duplicates++;seen.add(u);
  if(d.kind==="urlset"){if(privateOrLegacy(u))privateCount++;if(productLike(u)&&!expectedSet.has(u))unapproved++;}
 }
 const sameRevision=typeof headerHash==="string"&&typeof reg?.hash==="string"?headerHash===reg.hash:null;
 let missing=null,extra=null,expectedCount=null,parts=null;
 if(kind==="global"||kind==="direct"){
  if(d.kind==="sitemapindex"){
   const total=Math.max(1,Math.ceil(expected.length/45000));parts=d.locs.length;const expectedParts=new Set(Array.from({length:total},(_,i)=>partUrl(kind,i+1)));
   if(part||total===1||parts!==total||[...seen].some(v=>!expectedParts.has(v)))issues.push("INDEX_PART_MISMATCH");
  }else{
   const range=part?expected.slice((part-1)*45000,part*45000):expected;
   expectedCount=range.length;const needed=new Set(range);missing=range.filter(v=>!seen.has(v)).length;extra=[...seen].filter(v=>!needed.has(v)).length;
   if(missing||extra)issues.push("REGISTRY_URL_SET_MISMATCH");
   if(!part&&expected.length>45000)issues.push("EXPECTED_SITEMAP_INDEX");
  }
  if(sameRevision===false)issues.push("REGISTRY_REVISION_MISMATCH");
  if(sameRevision===null)issues.push("REGISTRY_REVISION_UNVERIFIED");
 }else if(d.kind==="sitemapindex"){
  parts=d.locs.length;
  // Only known local generated parts may be followed, never arbitrary XML URLs.
  if(!["amplify"].includes(kind)||parts>12||d.locs.some((u,i)=>u!==partUrl(kind,i+1)))issues.push("INDEX_PARTS_NOT_SUPPORTED");
 }
 // Verify reciprocal language groups without treating products as translations.
 let languageLinks=null;
 if(d.kind==="urlset"&&kind!=="baidu"){
  const required=kind==="static"?Routes.FRONT:kind==="amplify"&&(!part||part===1)?Routes.GUIDES:[];
  const complete=kind==="global"||kind==="direct"?Routes.completeFamilies(expected):new Set(required);
  const missingRoutes=required.flatMap(f=>Routes.familyRows(f)).filter(x=>!seen.has(x.url)).length;
  let checked=0,invalid=0,unexpected=0;
  for(const u of seen){const f=Routes.familyOf(u);if(f&&complete.has(f)){checked++;if(!Routes.verifyAlternates(d.alternateRows.get(u),f))invalid++;}
   else if(d.alternateRows.has(u))unexpected++;}
  if(missingRoutes)issues.push("LANGUAGE_ROUTE_MISSING");
  if(invalid)issues.push("LANGUAGE_ALTERNATE_MISMATCH");
  if(unexpected)issues.push("UNEXPECTED_LANGUAGE_ALTERNATES");
  languageLinks={checked,invalid,missingRoutes,unexpected,completeFamilies:[...complete]};
 }
 if(duplicates)issues.push("DUPLICATE_URLS");if(foreign)issues.push("NON_OWNED_URLS");if(privateCount)issues.push("PRIVATE_OR_LEGACY_URLS");if(unapproved)issues.push("UNAPPROVED_DETAIL_URLS");
 return{state:issues.length?"needs-review":d.kind==="sitemapindex"?"index-parts-required":"checked",kind,part,xmlRoot:d.kind,locCount:d.locs.length,uniqueOwned:seen.size,duplicates,foreign,privateOrLegacy:privateCount,unapprovedDetails:unapproved,missing,extra,expectedCount,parts,sameRevision,registryHash:reg?.hash||null,languageLinks,issues,fullDocumentRead:true,note:"Protocol structure and approved URL membership audit, not a search index report or XSD validation."};
}
async function sitemap(kind,part,reg,fetcher){
 if(!Object.hasOwn(ROOTS,kind)||!Number.isInteger(part)||part<0||part>12||(part&&!["global","direct","amplify","baidu"].includes(kind)))err("INVALID_SITEMAP_BATCH");
 const path=part?new URL(partUrl(kind,part)).pathname+"?part="+part:ROOTS[kind];
 try{const r=await readOwned(path,MAX_XML,fetcher);if(r.status!==200||!r.type.includes("xml"))return{state:"unavailable",kind,part,httpStatus:r.status,reason:"SITEMAP_RESPONSE",fullDocumentRead:false};
 const report=auditSitemap(r.body,kind,reg,part,r.hash);
 if(kind==="baidu"&&report.xmlRoot==="urlset"){
  const count=/^[1-9]\d{0,2}$/.test(String(r.baiduParts||""))?Number(r.baiduParts):null;
  report.parts=count;
  if(count===null)report.issues.push("BAIDU_PART_COUNT_UNVERIFIED");
  else if(count>12)report.issues.push("PART_LIMIT");
  if(report.issues.length)report.state="needs-review";
  else if(!part&&count>1)report.state="index-parts-required";
 }
 return{...report,httpStatus:r.status,finalUrl:r.url};
 }catch(e){return{state:"unavailable",kind,part,reason:e.code||"NETWORK_OR_TIMEOUT",fullDocumentRead:false};}
}
function languageTargets(config){
 const out=[];for(const [code,spec] of Object.entries(config?.locales||{})){
  if(!/^[a-z]{2,3}$/.test(code))continue;
  const lang=code==="zh"?"zh-Hans":code==="zht"?"zh-Hant":code,rtl=["ar","fa","ur"].includes(code);
  for(const family of ["platform","maru"])out.push({code,lang,rtl,family,path:`/igdc-amplify-${family}${code==="ko"?"":"-"+code}.html`});
  for(const family of ["home","distributionhub"])out.push({code,lang,rtl,family,path:code==="ko"?`/${family}.html`:`/${code}/${family}_${code}.html`});
 }
 return out;
}
function attrs(tag){const result={};for(const m of String(tag).matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))result[m[1].toLowerCase()]=decode(m[2]??m[3]??m[4]??"");return result;}
function inspectLanguage(html,headers,entry,all,finalUrl){
 const head=html.split(/<\/head\s*>/i)[0],root=attrs((html.match(/<html\b[^>]*>/i)||[])[0]||""),links=[...head.matchAll(/<link\b[^>]*>/gi)].map(m=>attrs(m[0])),metas=[...head.matchAll(/<meta\b[^>]*>/gi)].map(m=>attrs(m[0]));
 const canon=links.filter(x=>String(x.rel).toLowerCase().split(/\s+/).includes("canonical")),alt=links.filter(x=>x.rel==="alternate"&&x.hreflang),expected=ORIGIN+entry.path,issues=[];
 const guide=["platform","maru"].includes(entry.family);
 const actualLang=String(root.lang||"").toLowerCase(),wanted=entry.lang.toLowerCase();
 const frontAliases=entry.code==="zh"?["zh","zh-cn","zh-hans"]:entry.code==="zht"?["zht","zh-tw","zh-hant"]:entry.code==="tl"?["tl","fil"]:[entry.code];
 const languageMatches=guide?actualLang===wanted:frontAliases.some(x=>actualLang===x||(x.length===2&&actualLang.startsWith(x+"-")&&!["zh","zht"].includes(entry.code)));
 if(!languageMatches)issues.push("LANGUAGE_MISMATCH");
 // The six existing Arabic/Persian/Urdu three-column fronts explicitly use
 // an LTR physical shell and RTL text panels. Verify concrete CSS rules,
 // never flip the shell or silently assume every LTR declaration is valid.
 const rootDirection=String(root.dir||"").toLowerCase();
 const css=[...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(m=>m[1]).join("\n").replace(/\/\*[\s\S]*?\*\//g,"").replace(/\s+/g,"");
 const shell=/html\[dir="ltr"\]>body>\.container\{direction:ltr!important;?\}/.test(css);
 const textPanels=/html\[dir="ltr"\]>body>\.container>\.sidebar,html\[dir="ltr"\]>body>\.container>\.main-content,html\[dir="ltr"\]>body>\.container>\.right-panel,html\[dir="ltr"\]>body>\.container>aside\{direction:rtl;?\}/.test(css);
 const hybrid=entry.rtl&&!guide&&rootDirection==="ltr"&&shell&&textPanels;
 const directionMode=hybrid?"ltr-shell-rtl-text-css":rootDirection||"default";
 if((entry.rtl?rootDirection!=="rtl":rootDirection==="rtl")&&!hybrid)issues.push("DIRECTION_MISMATCH");
 if(!/<title\b[^>]*>[^<]+<\/title>/i.test(head))issues.push("TITLE_MISSING");
 if(!metas.some(x=>x.name?.toLowerCase()==="description"&&x.content?.trim()))issues.push("DESCRIPTION_MISSING");
 if(!/<h1\b/i.test(html))issues.push("H1_MISSING");
 if(canon.length!==1||!owned(canon[0]?.href)||!(guide?canon[0]?.href===expected:[expected,finalUrl].includes(canon[0]?.href)))issues.push("CANONICAL_MISMATCH");
 if(/noindex/i.test(headers||"")||metas.some(x=>["robots","googlebot","bingbot"].includes(x.name?.toLowerCase())&&/noindex/i.test(x.content||"")))issues.push("NOINDEX");
 if(guide){
  const siblings=all.filter(x=>x.family===entry.family),m=new Map();
  for(const x of alt){if(m.has(x.hreflang.toLowerCase()))issues.push("DUPLICATE_HREFLANG");m.set(x.hreflang.toLowerCase(),x.href);}
  if(siblings.some(x=>m.get(x.lang.toLowerCase())!==ORIGIN+x.path))issues.push("HREFLANG_SET_MISMATCH");
  if(m.get("x-default")!==ORIGIN+`/igdc-amplify-${entry.family}-en.html`)issues.push("XDEFAULT_MISMATCH");
  const scripts=[...head.matchAll(/<script\b(?=[^>]*type=["']application\/ld\+json["'])[^>]*>([\s\S]*?)<\/script>/gi)];
  if(!scripts.length)issues.push("STRUCTURED_DATA_MISSING");
  else if(scripts.some(x=>{try{JSON.parse(x[1]);return false;}catch(_){return true;}}))issues.push("STRUCTURED_DATA_INVALID");
 }
 if(entry.family==="maru"){
  const hrefs=[...html.matchAll(/<a\b[^>]*>/gi)].map(m=>attrs(m[0]).href);
  if(!hrefs.some(v=>{try{const u=new URL(v);return u.origin==="https://play.google.com"&&u.pathname==="/store/apps/details"&&u.searchParams.getAll("id").length===1&&u.searchParams.get("id")==="com.maru.mediaplayer"&&!u.username&&!u.password;}catch(_){return false;}}))issues.push("PLAY_LINK_MISSING");
  if(!hrefs.some(v=>v==="/maru-download.html"||v===ORIGIN+"/maru-download.html"||v==="/maru-download"))issues.push("WINDOWS_LINK_MISSING");
 }
 return{state:issues.length?"needs-review":"checked",...entry,finalUrl,canonical:canon[0]?.href||null,alternateCount:alt.length,directionMode,directionAdvisory:hybrid?"Intentional LTR layout with RTL text CSS; rendered browser direction not independently verified.":null,issues:[...new Set(issues)]};
}
async function languages(config,batch,fetcher){
 const all=languageTargets(config),count=Math.ceil(all.length/BATCH);
 if(!Number.isInteger(batch)||batch<0||batch>=count)err("INVALID_LANGUAGE_BATCH");
 const rows=await Promise.all(all.slice(batch*BATCH,(batch+1)*BATCH).map(async x=>{
  try{const r=await readOwned(x.path,MAX_HTML,fetcher);if(r.status!==200||!r.type.includes("html"))return{...x,state:"unavailable",httpStatus:r.status,reason:"PAGE_RESPONSE"};return{...inspectLanguage(r.body,r.robots,x,all,r.url),httpStatus:r.status};}
  catch(e){return{...x,state:"unavailable",reason:e.code||"NETWORK_OR_TIMEOUT"};}
 }));
 return{schema:"igdc-search-language-batch-v4.5.0",batch,batchCount:count,totalExpected:all.length,rows};
}
module.exports={sitemapXml,auditSitemap,sitemap,registryTargets,languageTargets,inspectLanguage,languages,readOwned,privateOrLegacy,owned,ROOTS,BATCH};
