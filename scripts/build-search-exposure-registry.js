"use strict";

/**
 * Build-time bridge: canonical country/IP front snapshots -> compact public
 * search registry bundled with Netlify Functions.
 *
 * Runs AFTER build-regional-brokerage-snapshots.js. It never publishes or
 * re-ranks products. It only copies already-published public cards from the
 * exact-hash canonical release artifacts into a compact read-only registry.
 */
const fs=require("fs");
const path=require("path");
const crypto=require("crypto");
const {execFileSync}=require("child_process");
const MarketSaleScope=require("../netlify/functions/lib/market-sale-scope.v1");
const Identity=require("../netlify/functions/lib/search-exposure/identity893");

const root=path.resolve(__dirname,"..");
const manifestPath=path.join(root,"data","auto","ip-slot-manifest.json");
const outputPath=path.join(root,"netlify","functions","data","search-exposure.public.json");
const ALLOWED_PAGES=new Set(["home","distribution","network","tour","social"]);
const PAGE_FILES={home:"front.snapshot.json",distribution:"distribution.snapshot.json",network:"networkhub-snapshot.json",tour:"tour-snapshot.json",social:"social.snapshot.json"};
const VERSION="search-exposure-public-registry-build-v1.5.0-market-identity";
const MARKET_EVIDENCE_MAX_AGE_DAYS=Math.max(1,Math.min(90,Number(process.env.SEARCH_MARKET_EVIDENCE_MAX_AGE_DAYS||30)));

function text(v){return v==null?"":String(v).trim();}
function plain(v){return v&&typeof v==="object"&&!Array.isArray(v)?v:{};}
function clone(v){return JSON.parse(JSON.stringify(v==null?null:v));}
function readJson(file){try{return JSON.parse(fs.readFileSync(file,"utf8"));}catch(_e){return null;}}
function sha256Bytes(buf){return crypto.createHash("sha256").update(buf).digest("hex");}
function safeLocalPath(publicPath,base=root){
  const rel=text(publicPath).replace(/^\/+/,"");
  if(!rel.startsWith("data/auto/")||rel.includes(".."))return "";
  const file=path.resolve(base,rel);
  const auto=path.resolve(base,"data","auto")+path.sep;
  return file.startsWith(auto)?file:"";
}
function cardRows(doc,page){
  const out=[];
  const add=v=>{if(v&&typeof v==="object")out.push(v);};
  const addSections=sections=>{for(const value of Object.values(sections||{})){if(Array.isArray(value))value.forEach(add);else if(value&&value.public!==false&&value.isVisible!==false&&value.enabled!==false&&value.frontSupplyAllowed!==false&&Array.isArray(value.slots))value.slots.forEach(add);}};
  if(page==="home")addSections(doc&&doc.pages&&doc.pages.home&&doc.pages.home.sections);
  else if(page==="distribution")addSections(doc&&doc.pages&&doc.pages.distribution&&doc.pages.distribution.sections);
  else if(page==="social"){const sections=doc?.pages?.social?.sections;addSections({rightPanel:sections?.rightPanel});}
  else {for(const v of Array.isArray(doc&&doc.items)?doc.items:[])add(v);for(const v of Array.isArray(doc&&doc.slots)?doc.slots:[])add(v);}
  return out;
}
function safeId(card){
  const publication=plain(card&&card.canonicalPublication);
  const raw=text(card&&card.id||card&&card.contentId||card&&card.productId||publication.candidateId);
  return raw!=="."&&raw!==".."&&/^[\p{L}\p{N}_.:@-]{1,220}$/u.test(raw)?raw:"";
}
function externalSellerUrl(v){
  if(!/^https:\/\//i.test(text(v)))return "";
  try{const u=new URL(text(v)),h=u.hostname.toLowerCase();
    if(u.username||u.password||h==="igdcglobal.com"||h.endsWith(".igdcglobal.com")||
      /^(?:example\.(?:com|org|net)|localhost)$/.test(h)||/\.(?:local|internal|test|invalid)$/.test(h)||
      !h.includes(".")||/^[\d.]+$/.test(h)||h.includes(":"))return "";
    u.hash="";return u.href;
  }catch(_e){return "";}
}
function sellerUrlOf(card){
  return [card.externalProductUrl,card.officialProductUrl,card.productPageUrl,card.productDetailUrl,card.detailUrl,card.productUrl,card.product_url,card.productLink,card.originalProductUrl,card.sourceUrl,card.source_url,card.targetUrl,card.target_url,card.displayUrl,card.link,card.href,card.url,plain(card.canonicalSource).url,plain(card.canonicalSource).productUrl].map(externalSellerUrl).find(Boolean)||"";
}
function rejectionReason(card,country,releaseId,page,region){
  if(!card||typeof card!=="object"||card.sample===true||card.isSample===true||card.placeholder===true||
     card.replaceableSlot===true||card.seedContent===true||card.deleted===true||card.public===false||card.isPrivate===true||card.blocked===true||card.blockedReason||
     card.frontMatched===false||card.isVisible===false||card.frontSupplyAllowed===false||card.snapshotEligible===false||card.searchBankEligible===false||
     [card.status,card.publicationStatus,card.reviewStatus].some(x=>["blocked","hold","held","excluded","draft","pending","unplaced","rejected","deleted","private"].includes(text(x).toLowerCase())))return "NOT_PUBLIC_OR_SAMPLE";
  const publication=plain(card.canonicalPublication);
  if(text(publication.status).toLowerCase()!=="published"||!publication.candidateId||text(publication.releaseId)!==text(releaseId))return "CANONICAL_RELEASE_MISMATCH";
  if(!(card.commerceCandidatePublication===true||(card.commerceCandidatePublication&&typeof card.commerceCandidatePublication==="object")))return "COMMERCE_APPROVAL_MISSING";
  if(!sellerUrlOf(card))return "SELLER_URL_MISSING_OR_INVALID";
  const title=text(card.title||card.productName||card.name);
  if(!title||/^(?:[a-z0-9_ -]+\s+)?(?:product|item)\s+\d+$/i.test(title))return "TITLE_MISSING_OR_SAMPLE";
  const scope=plain(card.marketScope), record=plain(scope.marketEvidence);
  const cc=MarketSaleScope.normalizeCountry(country);
  if(!cc||MarketSaleScope.normalizeCountry(scope.marketCountry)!==cc||MarketSaleScope.normalizeCountry(record.country)!==cc)return "MARKET_COUNTRY_MISMATCH";
  const verdict=MarketSaleScope.validateMarketRecord(record,{maxVerificationAgeDays:MARKET_EVIDENCE_MAX_AGE_DAYS,requireFresh:true});
  if(!verdict.ok)return verdict.reasons.includes("MARKET_VERIFICATION_TIMESTAMP_STALE_OR_INVALID")?"MARKET_EVIDENCE_STALE":"MARKET_EVIDENCE_INVALID";
  const placement=plain(card.placement),slot=plain(card.ipSlot);
  const placedRegion=MarketSaleScope.normalizeRegion(placement.region,cc);
  const requestedRegion=MarketSaleScope.normalizeRegion(region,cc)||"NATIONWIDE";
  if(placement.page!==page||!Identity.publishedProductPage(page,placement.section)||MarketSaleScope.normalizeCountry(placement.country)!==cc||!placedRegion||
     (placedRegion!==requestedRegion&&placedRegion!=="NATIONWIDE")||
     slot.required!==true||MarketSaleScope.normalizeCountry(slot.marketCountry)!==cc||
     MarketSaleScope.normalizeRegion(slot.marketRegion,cc)!==placedRegion||slot.marketEvidenceDigest!==verdict.evidenceDigest)return "PLACEMENT_OR_IP_SCOPE_MISMATCH";
  if(placedRegion==="NATIONWIDE"?record.nationwide!==true:record.nationwide!==true&&!Array.isArray(record.regions))return "MARKET_REGION_NOT_VERIFIED";
  if(placedRegion!=="NATIONWIDE"&&record.nationwide!==true&&!record.regions.map(v=>MarketSaleScope.normalizeRegion(v,cc)).includes(placedRegion))return "MARKET_REGION_NOT_VERIFIED";
  const scopeVerdict=MarketSaleScope.validateMarketScope(scope,cc,placedRegion,{maxVerificationAgeDays:MARKET_EVIDENCE_MAX_AGE_DAYS,requireFresh:true});
  if(!scopeVerdict.ok)return "MARKET_SCOPE_INVALID";
  if(!scope.marketEvidenceDigest||text(scope.marketEvidenceDigest)!==text(verdict.evidenceDigest))return "MARKET_EVIDENCE_DIGEST_MISMATCH";
  return safeId(card)&&Identity.candidateBase(card)?null:"PRODUCT_ID_INVALID";
}
function published(...args){return rejectionReason(...args)===null;}
function pick(card){
  const keys=[
    "id","contentId","productId","uid","sku","title","name","productName","itemName","displayName","manufacturerName","manufacturer","summary","description","subtitle",
    "brand","model","modelName","category","productCategory","section","psom_key","image","imageUrl","imageOriginalUrl","thumb","thumbnail","thumbnailUrl",
    "updatedAt","updated_at","publishedAt","price","currency","priority","score","qualityScore","rankingScore","commercialPriority","commercialPriorityClass","managedPriority","manualPinned",
    "externalProductUrl","officialProductUrl","productUrl","product_url","productPageUrl","productDetailUrl","originalProductUrl","detailUrl","checkoutUrl","purchaseUrl","orderUrl","productLink","displayUrl",
    "sourceUrl","source_url","targetUrl","target_url","url","href","link","affiliateOutboundUrl","externalOutboundUrl","outboundUrl",
    "canonicalPublication","commerceCandidatePublication","candidateSelection","ranking","valueAssessment","profitabilityAssessment","sectionRevenueOverride",
    "placement","ipSlot","marketScope","countrySupply","marketAvailability","availabilityCountries","availabilityRegions","nationalAvailability","targetCountry","targetRegion","distributionMarketCountry","distributionMarketRegion","sellerMarketCountry",
    "affiliate","extension","linkRevenue","outboundReferral","commerceCandidate","outboundRoute","sellerResponsibility","seller","supplier","supplierName","sellerName","canonicalSource","searchBankContract","sanmaruSearchBankContract","searchBankUnifiedContract"
  ];
  const out={};
  for(const k of keys)if(card&&card[k]!==undefined)out[k]=clone(card[k]);
  const id=safeId(card);out.id=id;
  return out;
}
function routeProjection(card){
  const keys=["canonicalPublication","country","region","placement","ipSlot","marketScope","countrySupply","affiliate","extension","linkRevenue","outboundReferral","commerceCandidate","outboundRoute","externalProductUrl","officialProductUrl","productUrl","product_url","productPageUrl","productDetailUrl","originalProductUrl","detailUrl","productLink","sourceUrl","source_url","targetUrl","target_url","displayUrl","canonicalSource","url","href","link","affiliateOutboundUrl","externalOutboundUrl","sellerResponsibility","searchBankContract","sanmaruSearchBankContract","searchBankUnifiedContract","commerceCandidatePublication"];
  const out={};for(const k of keys)if(card&&card[k]!==undefined)out[k]=clone(card[k]);return out;
}
function marketRecord(card,country){
  const scope=plain(card&&card.marketScope), record=plain(scope.marketEvidence);
  if(text(record.country).toUpperCase()===country)return clone(record);
  return null;
}
function mergeRecord(entry,card,country){
  const route=routeProjection(card);
  const record=marketRecord(card,country);
  if(record){
    const region=MarketSaleScope.normalizeRegion(plain(card.placement).region,country);
    if(region){
      if(!entry.searchMarketScopes)entry.searchMarketScopes={};
      const key=country+"|"+region,oldScope=entry.searchMarketScopes[key];
      const oldRecord=plain(plain(oldScope&&oldScope.marketScope).marketEvidence);
      if(!oldScope||Date.parse(text(record.verifiedAt))>Date.parse(text(oldRecord.verifiedAt)))entry.searchMarketScopes[key]=route;
    }
    // Keep the legacy country projection for consumers outside the search registry.
    const existing=entry.marketAvailability.markets.find(x=>text(x&&x.country).toUpperCase()===country);
    if(!existing){entry.marketAvailability.markets.push(record);entry.searchMarkets[country]=route;}
    else if(Date.parse(text(record.verifiedAt))>Date.parse(text(existing.verifiedAt))){Object.assign(existing,record);entry.searchMarkets[country]=route;}
  }
  const p=Number(card&&card.priority), old=Number(entry.priority);
  if(Number.isFinite(p)&&(!Number.isFinite(old)||p>old))entry.priority=p;
  const s=Number(card&&card.score), oldS=Number(entry.score);
  if(Number.isFinite(s)&&(!Number.isFinite(oldS)||s>oldS))entry.score=s;
}
function writeOutput(doc){fs.mkdirSync(path.dirname(outputPath),{recursive:true});const temp=outputPath+".tmp-"+process.pid;fs.writeFileSync(temp,JSON.stringify(doc));fs.renameSync(temp,outputPath);}

// Record genuine source commit times, never build time, as page lastmod.
function writeMaruPageManifest(){
  const pages={},fingerprints={},sourceCache=new Map();
  const config=readJson(path.join(root,"netlify/functions/data/igdc-maru-organic-search.config.json"))||{};
  const entries=[["maru-windows",["maru-download.html","maru-media-player-update.json"]],["maru-android",["maru-android.html"]],
    ["player-selection-guide",["igdc-amplify-maru.html","netlify/functions/igdc-amplify-i18n.mjs","netlify/functions/lib/igdc-amplify/i18n-pages.mjs","netlify/functions/lib/igdc-play-aso.v1.js","netlify/functions/data/igdc-maru-organic-search.config.json"]],
    ["organic-directory",["organic-search/index.html"]]];
  for(const [id,filename] of [["home","home.html"],["distribution","distributionhub.html"],["network","networkhub.html"],["media","mediahub.html"],["tour","tour.html"],["donation","donation.html"],["support","support.html"]])entries.push([id,[filename]]);
  for(const kind of ["platform","maru"])for(const lang of Object.keys(config.locales||{})){
    if(kind==="maru"&&lang==="ko")continue;
    entries.push([`guide-${kind}-${lang}`,["netlify/functions/igdc-amplify-i18n.mjs","netlify/functions/lib/igdc-amplify/i18n-pages.mjs",...(kind==="maru"?["netlify/functions/lib/igdc-play-aso.v1.js","netlify/functions/data/igdc-maru-organic-search.config.json"]:[])]]);
  }
  for(const [id,files] of entries){
    const digests=[],dates=[];
    for(const filename of files){
      if(sourceCache.has(filename)){
        const cached=sourceCache.get(filename);
        if(cached){digests.push([filename,cached.digest]);if(cached.stamp!==null)dates.push(cached.stamp);}
        continue;
      }
      const file=path.join(root,filename);
      if(!fs.existsSync(file)){sourceCache.set(filename,null);continue;}
      const cached={digest:sha256Bytes(fs.readFileSync(file)),stamp:null};sourceCache.set(filename,cached);
      digests.push([filename,cached.digest]);
      try{
        const working=execFileSync("git",["hash-object","--",filename],{cwd:root,encoding:"utf8",timeout:2000,stdio:["ignore","pipe","ignore"]}).trim();
        const committed=execFileSync("git",["rev-parse",`HEAD:${filename}`],{cwd:root,encoding:"utf8",timeout:2000,stdio:["ignore","pipe","ignore"]}).trim();
        if(!working||working!==committed)continue;
        const raw=execFileSync("git",["log","-1","--format=%cI","--",filename],{cwd:root,encoding:"utf8",timeout:2000,stdio:["ignore","pipe","ignore"]}).trim();
        const stamp=Date.parse(raw);if(Number.isFinite(stamp)&&stamp<=Date.now()+300000){dates.push(stamp);cached.stamp=stamp;}
      }catch(_e){}
    }
    if(digests.length)fingerprints[id]=sha256Bytes(Buffer.from(JSON.stringify(digests)));
    if(dates.length)pages[id]=new Date(Math.max(...dates)).toISOString();
  }
  const filename=path.join(root,"netlify","functions","data","search-exposure-maru-pages.json");
  fs.mkdirSync(path.dirname(filename),{recursive:true});
  fs.writeFileSync(filename,JSON.stringify({schema:"igdc-maru-search-page-changes-v1",pages,fingerprints})+"\n");
}

// Add the one-click audit to the existing administrator block at build time.
// Avoid replacing the 190 KB administrator document or its other controls.
function installIntegratedAdminAudit(buildRoot=root){
  const file=path.join(buildRoot,"admin.html"),asset=path.join(buildRoot,"assets","js","igdc-search-integrated-audit.js");
  const anchor='<script defer src="/assets/js/igdc-organic-search-mobile-audit.js"></script>';
  const tag='<script defer src="/assets/js/igdc-search-integrated-audit.js"></script>';
  if(!fs.existsSync(file)||!fs.existsSync(asset))throw new Error("SEARCH_INTEGRATED_ADMIN_INPUT_MISSING");
  const html=fs.readFileSync(file,"utf8");
  if(!html.includes('id="igdc-organic-search-diagnostic"')||!html.includes('id="igdc-os-download"')||html.split(anchor).length!==2)throw new Error("SEARCH_INTEGRATED_ADMIN_ANCHOR_MISMATCH");
  if(html.includes(tag)){if(html.split(tag).length!==2)throw new Error("SEARCH_INTEGRATED_ADMIN_DUPLICATE");return false;}
  const temp=file+".search-audit-"+process.pid;
  fs.writeFileSync(temp,html.replace(anchor,anchor+"\n"+tag));fs.renameSync(temp,file);return true;
}
function main(){
  installIntegratedAdminAudit();
  writeMaruPageManifest();
  const manifest=readJson(manifestPath);
  // A clean local checkout has no live artifacts. Production must never
  // replace a valid release with an empty registry because carry/rebuild failed.
  const manifestPresent=fs.existsSync(manifestPath);
  if(manifestPresent&&(!manifest||manifest.schema!=="canonical-ip-slot-release-manifest-v1"||!manifest.canonicalReleaseId||!Array.isArray(manifest.snapshots)))throw new Error("SEARCH_EXPOSURE_INVALID_CANONICAL_MANIFEST");
  if(!manifest){
    if(String(process.env.CONTEXT||"").trim().toLowerCase()==="production")throw new Error("SEARCH_EXPOSURE_PRODUCTION_MANIFEST_MISSING");
    writeOutput({schema:"igdc-search-exposure-public-v1",version:VERSION,generatedAt:new Date().toISOString(),source:"no-canonical-ip-manifest",canonicalReleaseId:null,ipSlotPolicyDigest:null,verifiedSnapshotCount:0,scannedCardCount:0,publishedCardCount:0,itemCount:0,items:[],projectionDiagnosis:{state:"NO_CANONICAL_MANIFEST",rejectionCounts:{}}});
    process.stdout.write("IGDC Search Exposure Registry · no canonical IP manifest · items=0\n");
    return;
  }
  const payload=projectManifest(manifest,root);
  writeOutput(payload);
  process.stdout.write(`IGDC Search Exposure Registry · release=${payload.canonicalReleaseId} · snapshots=${payload.verifiedSnapshotCount} · publishedCards=${payload.publishedCardCount} · products=${payload.itemCount} · diagnosis=${JSON.stringify(payload.projectionDiagnosis)}\n`);
}
// The same projection runs on real builds and isolated regression fixtures; no admin sources.
function projectManifest(manifest,base=root){
  if(!manifest||manifest.schema!=="canonical-ip-slot-release-manifest-v1"||!manifest.canonicalReleaseId||!Array.isArray(manifest.snapshots))throw new Error("SEARCH_EXPOSURE_INVALID_CANONICAL_MANIFEST");
  const rejectionCounts={};
  const products=new Map(),conflicts=new Set(),seenPaths=new Set(),scopeAudit=new Map();let verifiedSnapshots=0,scannedCards=0,publishedCards=0;
  for(const row of Array.isArray(manifest.snapshots)?manifest.snapshots:[]){
    const page=text(row&&row.page), fileName=text(row&&row.file), country=text(row&&row.country).toUpperCase();
    if(!ALLOWED_PAGES.has(page)||PAGE_FILES[page]!==fileName||!/^[A-Z]{2}$/.test(country))continue;
    const file=safeLocalPath(row.path,base);if(!file||path.basename(file)!==fileName||!fs.existsSync(file))throw new Error("SEARCH_EXPOSURE_PUBLIC_ARTIFACT_MISSING:"+text(row.path));
    const bytes=fs.readFileSync(file), expected=text(row.sha256).toLowerCase();
    if(!/^[a-f0-9]{64}$/.test(expected)||sha256Bytes(bytes)!==expected)throw new Error("SEARCH_EXPOSURE_SCOPED_HASH_MISMATCH:"+text(row.path));
    if(seenPaths.has(file))throw new Error("SEARCH_EXPOSURE_DUPLICATE_ARTIFACT:"+text(row.path));
    seenPaths.add(file);
    const doc=JSON.parse(bytes.toString("utf8")),meta=plain(doc.meta);
    if(meta.canonicalReleaseId&&meta.canonicalReleaseId!==manifest.canonicalReleaseId)throw new Error("SEARCH_EXPOSURE_ARTIFACT_RELEASE_MISMATCH:"+text(row.path));
    if(page!=="distribution"&&(meta.ipSlotSnapshot!==true||meta.geoMatched!==true||meta.targetCountry!==country||meta.ipSlotPolicyDigest!==manifest.ipSlotPolicyDigest||text(meta.targetRegion)!==text(row.region)))throw new Error("SEARCH_EXPOSURE_ARTIFACT_SCOPE_MISMATCH:"+text(row.path));
    verifiedSnapshots++;
    for(const card of cardRows(doc,page)){
      scannedCards++;const reason=rejectionReason(card,country,manifest.canonicalReleaseId,page,row.region);if(reason){rejectionCounts[reason]=(rejectionCounts[reason]||0)+1;continue;}publishedCards++;
      const id=safeId(card);let entry=products.get(id);
      const scopeKey=country+"|"+MarketSaleScope.normalizeRegion(plain(card.placement).region,country);
      if(!scopeAudit.has(id))scopeAudit.set(id,new Set());scopeAudit.get(id).add(scopeKey);
      if(conflicts.has(id))continue;
      if(entry&&(sellerUrlOf(entry)!==sellerUrlOf(card)||text(entry.title||entry.productName||entry.name)!==text(card.title||card.productName||card.name)||Identity.candidateBase(entry)!==Identity.candidateBase(card))){products.delete(id);conflicts.add(id);continue;}
      if(!entry){entry=pick(card);entry.searchMarkets={};entry.searchMarketScopes={};entry.marketAvailability={markets:[]};products.set(id,entry);}
      mergeRecord(entry,card,country);
    }
  }
  const items=[...products.values()].filter(x=>!conflicts.has(x.id)).sort((a,b)=>text(a.id).localeCompare(text(b.id)));
  let multiRegionProductCountryPairs=0,verifiedProductScopeCount=0;const byCountryScope={};
  for(const item of items){const scopes=scopeAudit.get(item.id)||new Set(),byCountry=new Map();
    for(const scope of scopes){const [cc,region]=scope.split("|");if(!byCountry.has(cc))byCountry.set(cc,new Set());byCountry.get(cc).add(region);verifiedProductScopeCount++;byCountryScope[cc]=(byCountryScope[cc]||0)+1;}
    for(const regions of byCountry.values())if(regions.size>1)multiRegionProductCountryPairs++;
  }
  const payload={schema:"igdc-search-exposure-public-v1",version:VERSION,generatedAt:new Date().toISOString(),source:"canonical-ip-slot-release",identityContract:Identity.CONTRACT,verifiedProductScopeCount,multiRegionProductCountryPairs,verifiedProductScopesByCountry:byCountryScope,canonicalReleaseId:manifest.canonicalReleaseId,ipSlotPolicyDigest:manifest.ipSlotPolicyDigest||null,verifiedSnapshotCount:verifiedSnapshots,scannedCardCount:scannedCards,publishedCardCount:publishedCards,conflictedProductCount:conflicts.size,itemCount:items.length,items,projectionDiagnosis:{state:items.length?"VERIFIED_PRODUCTS_READY":!verifiedSnapshots?"NO_ELIGIBLE_SCOPED_SNAPSHOTS":!scannedCards?"NO_VISIBLE_CARDS":publishedCards?"ALL_PUBLISHED_IDS_CONFLICTED":"ALL_CARDS_REJECTED",rejectionCounts}};
  return payload;
}
if(require.main===module)main();
module.exports={main,projectManifest,rejectionReason,published,safeId,sellerUrlOf,cardRows,mergeRecord,installIntegratedAdminAudit};
