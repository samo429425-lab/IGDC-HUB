'use strict';
const {commerceDetailRegistry}=require('./lib/search-exposure/registry');
const {fromEvent}=require('./lib/request-geo.v1');
const Route=require('./lib/igdc-product-route.v1');
const Detail205=require('./lib/commerce-detail-choice205');
const Store=require('./lib/global-slot-console-supabase');
const {safeHttps}=require('./lib/commerce-product-standard.v1');
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private,no-store','Netlify-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
function makeHandler({registry=()=>commerceDetailRegistry().targets,geo=fromEvent,mode=(id,country,source)=>Detail205.publicMode(Store,id,country,source),adminAuth=require('./lib/distribution-center-auth').requireCommerceHeadquarters}={}){return async e=>{try{
 if(e.httpMethod!=='GET')return reply(405,{path:null});
 const q=e.queryStringParameters||{};if(typeof q.source!=='string'||q.source.length>4000||!safeHttps(q.source)||typeof q.id!=='string'||q.id.length>220)return reply(400,{path:null});
 const admin=q.admin==='1';let g=geo(e);if(admin){await adminAuth(e);if(!Detail205.idValid(q.id)||!require('./lib/igdc-product-page-core.v1').countryValid(q.country))return reply(400,{path:null});g={country:q.country,region:'NATIONWIDE'};}
 if(!g.country)return reply(200,{path:null});
 const targets=registry();const direct=targets.filter(x=>x.kind==='commerce'&&x.id===q.id);const supplied=Detail205.idValid(q.candidate)?q.candidate:Detail205.idValid(q.id)?q.id:null;
 // A known registry ID may never be substituted by a different candidate.
 const candidates=direct.length?direct: supplied?targets.filter(x=>x.kind==='commerce'&&(x.candidateId===supplied||x.id===supplied)&&safeHttps(x.sourceUrl)===safeHttps(q.source)):[];
 const eligible=candidates.map(t=>({t,path:Route.resolve(targets,{id:t.id,source:q.source,geo:g,lang:q.lang})})).filter(x=>x.path&&(!supplied||!Detail205.idValid(x.t.candidateId)||x.t.candidateId===supplied));
 const selected=eligible.length===1?eligible[0]:null;
 const candidate=selected?(Detail205.idValid(selected.t.candidateId)?selected.t.candidateId:Detail205.idValid(selected.t.id)?selected.t.id:null):supplied;
 const choice=candidate?await mode(candidate,g.country,q.source):'default';
 // Original mode is explicit; an explicit internal selection must not silently
 // navigate to the external seller when the verified public registry is not ready.
 if(admin)return reply(200,{path:choice==='internal'?selected?.path||null:null,mode:choice,country:g.country,candidateId:candidate||q.id});
 return reply(200,{path:choice==='original'?null:selected?.path||null,mode:choice,blocked:choice==='internal'&&!selected});
}catch(err){return reply(err.statusCode||503,{path:null});}};}
exports.handler=makeHandler();exports.makeHandler=makeHandler;
