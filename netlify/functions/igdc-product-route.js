'use strict';
const {commerceDetailRegistry}=require('./lib/search-exposure/registry');
const {fromEvent}=require('./lib/request-geo.v1');
const {resolve}=require('./lib/igdc-product-route.v1');
const Detail205=require('./lib/commerce-detail-choice205');
const Store=require('./lib/global-slot-console-supabase');
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private,no-store','Netlify-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
exports.handler=async e=>{try{
 if(e.httpMethod!=='GET')return reply(405,{path:null});
 const q=e.queryStringParameters||{};
 if(typeof q.source!=='string'||q.source.length>4000||typeof q.id!=='string'||q.id.length>220)return reply(400,{path:null});
 const geo=fromEvent(e);
 if(!geo.country)return reply(200,{path:null});
 const targets=commerceDetailRegistry().targets,path=resolve(targets,{id:q.id,source:q.source,geo,lang:q.lang});
 if(!path)return reply(200,{path:null});
 const target=targets.find(x=>x.id===q.id);
 const id=Detail205.idValid(target?.candidateId)?target.candidateId:Detail205.idValid(target?.id)?target.id:null;
 if(id){const mode=await Detail205.publicMode(Store,id,geo.country,q.source);if(mode==='original')return reply(200,{path:null});}
 return reply(200,{path});
}catch{return reply(503,{path:null});}};
