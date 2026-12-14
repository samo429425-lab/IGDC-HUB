"use strict";
const crypto=require("crypto");
const engine=require("./global-search-exposure-engine");
exports.handler=async event=>{
 const secret=String(process.env.SEARCH_EXPOSURE_ADMIN_TOKEN||"");
 const raw=String(event&&event.headers&&(event.headers.authorization||event.headers.Authorization)||"");
 const a=Buffer.from(raw.startsWith("Bearer ")?raw.slice(7):""),b=Buffer.from(secret);
 if(!b.length||a.length!==b.length||!crypto.timingSafeEqual(a,b))return{statusCode:403,headers:{"content-type":"application/json","cache-control":"no-store","x-robots-tag":"noindex"},body:JSON.stringify({ok:false,error:"Administrator authorization required"})};
 return engine.handler(event);
};
