'use strict';
const {commerceRouteTargets,MARKET_EVIDENCE_MAX_AGE_DAYS}=require('./lib/search-exposure/registry');
// Only commerce targets can be resolved here. Never construct the media, hub,
// country-search or SEO registry on each thumbnail click. Cache the immutable
// deploy data in this process, never a geo-dependent response.
let routeCache=null;
function routeTargets(){
 const now=Date.now();
 if(routeCache&&now<routeCache.until)return routeCache.targets;
 const targets=commerceRouteTargets();
 let until=now+30000;
 for(const t of targets)for(const m of (t.markets||[])){
  const stamp=Date.parse(m.verifiedAt);
  if(Number.isFinite(stamp))until=Math.min(until,stamp+MARKET_EVIDENCE_MAX_AGE_DAYS*86400000);
 }
 routeCache={targets,until};return targets;
}
const {fromEvent}=require('./lib/request-geo.v1');
const {resolve}=require('./lib/igdc-product-route.v1');
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private,no-store','Netlify-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
exports.handler=async e=>{try{
 if(e.httpMethod!=='GET')return reply(405,{path:null});
 const q=e.queryStringParameters||{};
 if(typeof q.source!=='string'||q.source.length>4000||typeof q.id!=='string'||q.id.length>220)return reply(400,{path:null});
 const geo=fromEvent(e);
 if(!geo.country)return reply(200,{path:null});
 return reply(200,{path:resolve(routeTargets(),{id:q.id,source:q.source,geo,lang:q.lang})});
}catch{return reply(503,{path:null});}};
