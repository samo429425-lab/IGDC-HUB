"use strict";
// Canonical publisher creates <base candidate id>::<market scope key>.
// The suffix is not a new product identity. Strip only a suffix proven by
// the card's independently validated market scope, never an arbitrary suffix.
const Market=require("../market-sale-scope.v1");
const CONTRACT="canonical-market-identity-v1";
const text=v=>v==null?"":String(v).trim();
function publishedProductPage(page,section){
 return ["home","distribution","network","tour"].includes(page)||(page==="social"&&section==="rightPanel");
}
function candidateBase(card){
 const raw=text(card?.canonicalPublication?.candidateId);
 const scope=card?.marketScope||{};
 const country=Market.normalizeCountry(scope.marketCountry),region=Market.normalizeRegion(scope.marketRegion,country);
 const key=country&&region?Market.marketKey({country},region):"";
 if(!raw||!key||scope.key!==key)return "";
 const suffix="::"+key;
 // Existing unscoped/legacy candidate IDs retain their exact identity.
 const base=raw.endsWith(suffix)?raw.slice(0,-suffix.length):raw;
 // This is a comparison token, not a URL/path. The registry separately validates public IDs.
 return base||"";
}
function routeProof(row,route,releaseId){
 const a=candidateBase(row),b=candidateBase(route),p=route?.canonicalPublication||{};
 return !!a&&a===b&&p.status==="published"&&text(p.releaseId)===text(releaseId)&&
  (route.commerceCandidatePublication===true||!!(route.commerceCandidatePublication&&typeof route.commerceCandidatePublication==="object"&&!Array.isArray(route.commerceCandidatePublication)));
}
module.exports={CONTRACT,publishedProductPage,candidateBase,routeProof};
