'use strict';
const X=require('./lib/resale846-channels');
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
function makeHandler({env=process.env,now=Date.now,readOrder=X.read,scanOrders=X.scan}={}){
 return async e=>{
  if(e.httpMethod!=='POST')return reply(405,{status:'method_not_allowed'});
  let cfg;try{cfg=X.config(env);}catch{return reply(503,{status:'configuration_unverified'});}
  if(cfg.mode==='disabled')return reply(409,{status:'disabled'});
  if(e.isBase64Encoded)return reply(400,{status:'invalid_request'});
  let raw;try{raw=JSON.parse(e.body);}catch{}
  if(raw?.action==='scan'){
   let args;try{args=X.scanJob(e.body,Object.entries(e.headers||{}).find(([k])=>k.toLowerCase()==='x-igdc-signature')?.[1],cfg,now());}catch{return reply(403,{status:'trigger_unverified'});}
   try{return reply(200,await scanOrders(args.channel,args.j));}catch{return reply(409,{status:'held_channel_scan_unverified'});}
  }
  let args;try{args=X.job(e.body,Object.entries(e.headers||{}).find(([k])=>k.toLowerCase()==='x-igdc-signature')?.[1],cfg,now());}catch{return reply(403,{status:'trigger_unverified'});}
  try{return reply(200,await X.review({...args,now,readOrder}));}catch{return reply(409,{status:'held_channel_or_delivery_unverified',live:false});}
 };
}
exports.makeHandler=makeHandler;exports.handler=makeHandler();
