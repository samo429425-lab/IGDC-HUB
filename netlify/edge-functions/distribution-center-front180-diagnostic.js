export const config={path:'/distribution-center/front180-diagnostic'};
export const FILES=Object.freeze({'home':'front.snapshot.json','distribution':'distribution.snapshot.json','network':'networkhub-snapshot.json','social':'social.snapshot.json','tour':'tour-snapshot.json'});
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store, max-age=0','Netlify-CDN-Cache-Control':'no-store','CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Authorization, X-DCenter-Country'};
const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
const code=x=>typeof x==='string'&&/^[A-Z]{2}$/.test(x)&&x!=='KP';
const count=x=>Number.isSafeInteger(x)&&x>=0?x:null;
export function summarize(manifest,countries){
 if(!manifest||manifest.schema!=='canonical-ip-slot-release-manifest-v1'||typeof manifest.canonicalReleaseId!=='string'||!manifest.canonicalReleaseId||!Array.isArray(manifest.snapshots)||manifest.snapshots.length>200000)throw Error('invalid manifest');
 const map=new Map(countries.map(c=>[c,new Map()]));let invalid=0,duplicate=0,regional=0;
 for(const row of manifest.snapshots){
  if(!row||!map.has(row.country))continue;
  if(!Object.hasOwn(FILES,row.page)||row.file!==FILES[row.page]||typeof row.path!=='string'||!/^\/data\/auto\/[A-Za-z0-9._/-]+$/.test(row.path)||row.path.split('/').some(p=>p==='..'||p==='.')||!row.path.endsWith('/'+row.file)||! /^[a-f0-9]{64}$/i.test(row.sha256||'')){invalid++;continue;}
  if(row.region){regional++;continue;}
  const pages=map.get(row.country);if(pages.has(row.page)){duplicate++;pages.set(row.page,{state:'manifest_conflict',cards:null,samples:null});continue;}
  pages.set(row.page,{state:'manifest_listed_not_verified',cards:count(row.cardCount),samples:count(row.sampleCount)});
 }
 const markets=countries.map(country=>({country,market_policy:country==='KR'?'existing_krw_approval_required':'local_price_tax_publication_pending',pages:Object.fromEntries(Object.keys(FILES).map(page=>[page,map.get(country).get(page)||{state:'not_listed',cards:null,samples:null}]))}));
 const listed=markets.reduce((n,m)=>n+Object.values(m.pages).filter(p=>p.state==='manifest_listed_not_verified').length,0);
 return {schema:'igdc-front180-diagnostic-v1',release:manifest.canonicalReleaseId,market_count:markets.length,page_count:Object.keys(FILES).length,expected:markets.length*Object.keys(FILES).length,listed,missing:markets.reduce((n,m)=>n+Object.values(m.pages).filter(p=>p.state==='not_listed').length,0),invalid_manifest_rows:invalid,duplicate_nationwide_rows:duplicate,regional_rows:regional,verification:'manifest_inventory_only',markets};
}
export function makeHandler({fetcher=fetch}={}){return async request=>{try{
 const url=new URL(request.url),country=request.headers.get('X-DCenter-Country')||'',token=request.headers.get('Authorization')||'';
 if(request.method!=='GET')return reply(405,{error:'GET required'});if(url.search||!code(country))return reply(400,{error:'invalid scope'});if(token.length>20000||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))return reply(401,{error:'authentication required'});
 async function authorize(){const r=await fetcher(new URL('/.netlify/functions/distribution-center-grants?action=access',url.origin),{headers:{Authorization:token,'X-DCenter-Country':country},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});if(!r.ok)throw Object.assign(Error('authorization unavailable'),{status:[401,403].includes(r.status)?r.status:503});const d=await r.json();if(d.allowed!==true||d.headquarters!==true||d.role!=='director'||d.country!==country||!Array.isArray(d.countries)||d.countries.length!==249||new Set(d.countries).size!==249||d.countries.some(c=>!code(c))||!d.countries.includes(country))throw Object.assign(Error('HQ authorization required'),{status:403});return d.countries.slice().sort();}
 const countries=await authorize();const res=await fetcher(new URL('/data/auto/ip-slot-manifest.json',url.origin),{headers:{Accept:'application/json'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!res.ok||!String(res.headers.get('content-type')||'').includes('application/json')||Number(res.headers.get('content-length'))>32*1024*1024)throw Error('manifest unavailable');
 const raw=await res.text();if(raw.length>32*1024*1024)throw Error('manifest too large');const report=summarize(JSON.parse(raw),countries);if(JSON.stringify(await authorize())!==JSON.stringify(countries))throw Object.assign(Error('scope changed'),{status:403});
 return reply(200,{ok:true,checkedAt:new Date().toISOString(),management_country:country,...report});
 }catch(e){return reply(e.status||503,{ok:false,error:e.status===403?'본사 권한 필요':'국가별 공개 목록 또는 인증 서비스 확인 필요'});}};}
export default makeHandler();
