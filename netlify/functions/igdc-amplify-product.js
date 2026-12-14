"use strict";
// Legacy discovery links redirect only if the same canonical public product and market exist.
const {buildCatalog,productUrl,validId}=require("./lib/igdc-amplify/catalog");
function esc(v){return String(v==null?"":v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");}
function safeJson(v){return JSON.stringify(v).replace(/</g,"\\u003c").replace(/\u2028|\u2029/g,"");}
function missing(){return{statusCode:404,headers:{"content-type":"text/html; charset=utf-8","x-robots-tag":"noindex, nofollow","cache-control":"no-store"},body:"<!doctype html><html lang='en'><head><meta name='robots' content='noindex,nofollow'><title>Product unavailable | IGDC</title></head><body><h1>Product is no longer available</h1><p><a href='/igdc-amplify-search.html'>Search other IGDC products</a></p></body></html>"};}
exports.handler=async event=>{
 const q=event&&event.queryStringParameters||{},id=validId(q.id),market=String(q.market||"").trim().toUpperCase();
 if(!id||(market&&!/^[A-Z]{2}$/.test(market)))return missing();
 const c=buildCatalog(),item=c.getById(id);
 if(!c.ready||!item||(market&&!item.markets.includes(market)))return missing();
 return{statusCode:301,headers:{location:productUrl(id,market),"cache-control":"no-store","x-content-type-options":"nosniff"},body:""};
};
exports._test={esc,safeJson};
