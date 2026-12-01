"use strict";
const {commerceDetailRegistry,ORIGIN,hasMarket,marketUrl,marketName}=require("./lib/search-exposure/registry");
const Standard=require("./lib/commerce-product-standard.v1");
const ProductPage=require("./lib/igdc-product-page-render.v1");
function esc(v){return String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
function jsonSafe(v){return JSON.stringify(v).replace(/</g,"\\u003c");}
function lang(event){const q=event.queryStringParameters||{};const v=String(q.lang||"ko").toLowerCase();return /^[a-z]{2,3}(?:-[a-z]{2,4})?$/.test(v)?v:"ko";}
function response(code,body,headers={}){return{statusCode:code,headers:{"content-type":"text/html; charset=utf-8","x-content-type-options":"nosniff","referrer-policy":"strict-origin-when-cross-origin",...headers},body};}
function normalizeCountry(v){const s=String(v||"").trim().toUpperCase();return /^[A-Z]{2}$/.test(s)?s:"";}
const RequestGeo = require("./lib/request-geo.v1");
function geoCountry(event){ return RequestGeo.fromEvent(event).country; }
function parsePath(event){
  const q=event&&event.queryStringParameters||{};
  let suffix="";
  // Netlify may expose either the original public path or the rewritten function path.
  // A dedicated _redirects rule supplies product_path, preserving IDs and optional country.
  for(const candidate of [event&&event.rawUrl,event&&event.path]){
    if(!candidate)continue;
    try{
      const pathname=new URL(String(candidate),ORIGIN).pathname;
      const match=pathname.match(/^\/product\/(.+?)\/?$/i);
      if(match){suffix=match[1];break;}
    }catch(_e){}
  }
  if(!suffix && typeof q.product_path==="string")suffix=q.product_path.replace(/^\/+|\/+$/g,"");
  try{
    const parts=suffix.split("/").filter(Boolean).map(decodeURIComponent);
    if(parts.length!==1&&parts.length!==2)return{id:"",market:""};
    const id=parts[0],market=parts.length===2?normalizeCountry(parts[1]):"";
    if(!/^[\p{L}\p{N}_.:@-]{1,220}$/u.test(id)||parts.length===2&&(!market||parts[1]!==market))return{id:"",market:""};
    return{id,market};
  }catch(_e){return{id:"",market:""};}
}

exports.handler=async(event)=>{
  const parsed=parsePath(event);
   if(!parsed.id)return response(404,"<!doctype html><meta name=robots content='noindex'><p>Product not found.</p>",{"cache-control":"public,max-age=60"});
   const registry=commerceDetailRegistry();
  const matches=registry.targets.filter(x=>x.kind==="commerce"&&x.id===parsed.id);const record=matches.length===1?matches[0]:null;
  const t=record?{...record,...Standard.researchView(record)}:null;
  if(!t)return response(404,"<!doctype html><meta name=robots content='noindex'><p>Product not found.</p>",{"cache-control":"public,max-age=60"});
  if(parsed.market&&!hasMarket(t,parsed.market)) return response(404,"<!doctype html><meta name=robots content='noindex'><p>Product is not verified for this market.</p>",{"cache-control":"public,max-age=60"});
  const market=parsed.market||"", visitor=geoCountry(event), visitorEligible=visitor&&hasMarket(t,visitor);
  const canonical=market?marketUrl(t.id,market):t.url;
  const marketLabel=market?marketName(market,lang(event)==="ko"?"ko":"en"):"";
  const title=market?`${t.title} | ${marketLabel} | IGDC Global Distribution`:`${t.title} | IGDC Global Distribution`;
  // A single-product page never renders unbound search snippets or related items.
  const baseDesc=t.description;
  const desc=market?`${baseDesc} · IGDC verified market availability: ${marketLabel} (${market}).`:baseDesc;
  const graph=[
    {"@type":"WebPage","@id":canonical,"url":canonical,"name":title,"description":desc,"isPartOf":{"@id":`${ORIGIN}/#website`},"mainEntity":{"@id":`${canonical}#product`}},
    {"@type":"Product","@id":`${canonical}#product`,"name":t.title,"description":desc,"url":canonical,"sku":t.id}
  ];
  const product=graph[1];
  if(t.image)product.image=[t.image];
  if(t.brand)product.brand={"@type":"Brand","name":t.brand};
  if(t.model)product.model=t.model;
  if(t.category)product.category=t.category;
  // External reference prices are not IGDC offers. Do not emit a purchasable Offer until a verified IGDC offer exists.
  graph.push({"@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"IGDC Global","item":`${ORIGIN}/home`},{"@type":"ListItem","position":2,"name":"Distribution Hub","item":`${ORIGIN}/distributionhub`},{"@type":"ListItem","position":3,"name":t.title,"item":canonical}]});
  const outboundMarket=market||(visitorEligible?visitor:"");
  const outboundUrl=t.outboundUrl+(outboundMarket?`&market=${encodeURIComponent(outboundMarket)}`:"");
  const markets=(t.markets||[]).map(m=>`<a href="${esc(marketUrl(t.id,m.country)+"?lang="+encodeURIComponent(lang(event)))}">${esc(m.nameKo||m.nameEn||m.country)} (${esc(m.country)})</a>`).join(" · ");
  const html=ProductPage.render({t,lang:lang(event),market,visitor,visitorEligible,canonical,title,desc,graph,outboundUrl,markets,marketLabel});
  return response(200,html,{"cache-control":"private,no-store,max-age=0","netlify-cdn-cache-control":"no-store","cdn-cache-control":"no-store","x-igdc-search-registry":registry.hash,"vary":"Accept-Language"});
};
