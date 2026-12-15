'use strict';
// Only deployment-configured supplier endpoints; never fetch a URL supplied by a member.
const {isIP}=require('node:net');
const onboarding=require('../../../distribution-center/supplier172-core');
const key=v=>String(v??'').normalize('NFKC').trim().toLowerCase();
function fail(statusCode,message){throw Object.assign(new Error(message),{statusCode});}
function config(raw){if(!raw)return [];let a;try{a=JSON.parse(raw);}catch{fail(503,'공급처 연결 설정 오류');}if(!Array.isArray(a)||a.length>500)fail(503,'공급처 연결 설정 오류');const seen=new Set();return a.map(x=>{if(!x||typeof x.name!=='string'||!key(x.name)||!['brand','manufacturer','supplier','shop'].includes(x.type)||!Array.isArray(x.countries)||!x.countries.length||x.countries.some(c=>!/^[A-Z]{2}$/.test(c)))fail(503,'공급처 연결 설정 오류');let u;try{u=new URL(x.url);}catch{fail(503,'공급처 주소 오류');}if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||isIP(u.hostname.replace(/^\[|\]$/g,''))||!u.hostname.includes('.')||/\.(local|internal|localhost|test|invalid|lan|home)$/i.test(u.hostname))fail(503,'공급처 주소 오류');const id=x.type+'|'+key(x.name);if(seen.has(id))fail(503,'공급처 중복 설정');seen.add(id);return {name:x.name,type:x.type,countries:x.countries,url:u.href};});}
function select(a,q,country){if(!q||typeof q.name!=='string'||q.name.length>150||!['brand','manufacturer','supplier','shop'].includes(q.type))fail(400,'공급처 선택 오류');if(onboarding.bySource(q))return undefined;return a.find(x=>!onboarding.bySource(x)&&x.type===q.type&&key(x.name)===key(q.name)&&x.countries.includes(country));}
async function read(endpoint,fetcher=fetch){if(onboarding.bySource(endpoint))fail(409,'신규 공급처 승인 및 직접 연동 조건 확인 필요');const r=await fetcher(endpoint.url,{method:'GET',redirect:'error',credentials:'omit',headers:{Accept:'application/json'},signal:AbortSignal.timeout(9000)});if(!r.ok)fail(502,'공급처 응답 오류');if(!/^application\/(?:[\w.+-]*\+)?json(?:\s*;|$)/i.test(r.headers.get('content-type')||''))fail(502,'공급처 JSON 형식 오류');if(Number(r.headers.get('content-length'))>2000000)fail(413,'공급 자료 2MB 초과');const reader=r.body?.getReader();if(!reader)fail(502,'공급 자료 없음');let size=0,parts=[];try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>2000000)fail(413,'공급 자료 2MB 초과');parts.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}let data;try{data=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{fail(502,'공급 자료 JSON 오류');}if(!Array.isArray(data)||data.length>500)fail(502,'상품 목록 최대 500개');return data.filter(x=>x&&typeof x==='object'&&!Array.isArray(x)&&(endpoint.type==='brand'?key(x.brand)===key(endpoint.name):['supplier','shop'].includes(endpoint.type)?key(x.supplier)===key(endpoint.name):[x.brand,x.supplier].some(v=>key(v)===key(endpoint.name))));}

// Deployment-approved, same-origin shards only. Never follow a feed-provided next URL.
// Existing config/select/read API remains unchanged for non-procurement callers.
function procurementEntries(raw,country='KR'){
 const entries=config(raw),specs=raw?JSON.parse(raw):[],out=[],seen=new Set();
 for(let i=0;i<entries.length;i++){
  const e=entries[i];if(!e.countries.includes(country)||!['supplier','manufacturer'].includes(e.type)||onboarding.bySource(e))continue;
  const extra=specs[i].page_urls??[];if(!Array.isArray(extra)||extra.length>49)fail(503,'공급 DB 페이지 설정 오류');
  const urls=[e.url];for(const v of extra){let u;try{u=new URL(v);}catch{fail(503,'공급 DB 페이지 주소 오류');}if(u.origin!==new URL(e.url).origin||u.username||u.password||u.hash||u.href.length>2048)fail(503,'공급 DB 페이지 주소 오류');urls.push(u.href);}
  for(let n=0;n<urls.length;n++){const k=e.type+'|'+key(e.name)+'|'+urls[n];if(seen.has(k)||out.length>=500)fail(503,'공급 DB 페이지 중복 또는 한도 초과');seen.add(k);out.push({...e,url:urls[n],shard:n+1,shard_count:urls.length});}
 }
 return out;
}
module.exports={config,select,read,procurementEntries};
