// Authorized, read-only nationwide view of the SAME public snapshot router.
// Never changes visitor IP, cookies, public routes, publication or checkout.
import routePublicSnapshot, {readManagementHqSnapshot} from './regional-brokerage-snapshot-router.js';
export const config = {path:'/distribution-center/front179-snapshot/*'};
const FILES=new Set(['front.snapshot.json','distribution.snapshot.json','networkhub-snapshot.json','tour-snapshot.json','social.snapshot.json']);
const VIEWS={'front.snapshot.json':['front'],'distribution.snapshot.json':['initial','cards'],'networkhub-snapshot.json':['front'],'tour-snapshot.json':['front'],'social.snapshot.json':['right-panel']};
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store, max-age=0','Netlify-CDN-Cache-Control':'no-store','CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const deny=(status,error)=>new Response(JSON.stringify({error}),{status,headers});
export function makeHandler({router=routePublicSnapshot,hqRouter=readManagementHqSnapshot,fetcher=fetch}={}){
 return async function(request){
  try{
   if(request.method!=='GET')return deny(405,'GET required');
   const url=new URL(request.url),file=url.pathname.slice('/distribution-center/front179-snapshot/'.length);
   if(!url.pathname.startsWith('/distribution-center/front179-snapshot/')||!FILES.has(file))return deny(400,'invalid snapshot path');
   const params=[...url.searchParams];
   const views=url.searchParams.getAll('view'),sources=url.searchParams.getAll('source');
   if(params.some(([k])=>!['view','source'].includes(k))||views.length>1||sources.length>1||views.length&&!VIEWS[file].includes(views[0])||sources.length&&sources[0]!=='hq')return deny(400,'invalid snapshot view');
   const hqOnly=sources[0]==='hq';
   const country=request.headers.get('X-DCenter-Country')||'',token=request.headers.get('Authorization')||'';
   if(!/^[A-Z]{2}$/.test(country)||country==='KP')return deny(400,'invalid market');
   if(token.length>20000||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))return deny(401,'authentication required');
   const accessURL=new URL('/.netlify/functions/distribution-center-grants?action=access',url.origin);
   const authorize=async()=>{
    const response=await fetcher(accessURL,{headers:{Authorization:token,'X-DCenter-Country':country},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!response.ok)return [401,403].includes(response.status)?response.status:503;
    const d=await response.json();
    if(d?.allowed!==true||d.country!==country||!Array.isArray(d.countries)||!d.countries.includes(country)||!['manager','director'].includes(d.role))return 403;
    if(d.headquarters!==true&&(d.countries.length!==1||d.countries[0]!==country))return 403;
    return 200;
   };
   const allowed=await authorize();if(allowed!==200)return deny(allowed,'market authorization unavailable');
   const target=new URL('/data/'+file,url.origin);if(views.length)target.searchParams.set('view',views[0]);
   // Scope is constructed only AFTER server authorization. Never pass the caller token to the public router or its static fetches.
   const result=await (hqOnly?hqRouter:router)(new Request(target,{headers:{Accept:'application/json'}}),{geo:{country:{code:country}},next:()=>deny(503,'verified nationwide snapshot unavailable')});
   if(!result?.ok)return deny(503,'verified nationwide snapshot unavailable');
   const scope=result.headers.get('X-IGDC-IP-Slot-Scope')||'',release=result.headers.get('X-IGDC-Canonical-Release')||result.headers.get('X-IGDC-Canonical-Base-Release')||'';
   const centerRev=result.headers.get('X-IGDC-Center-Source-Revision')||'';
   // Center-only delivery has no HQ release; verify the body before allowing it.
   let body=result.body;
   if(hqOnly&&(!(scope===country&&release)||centerRev))return deny(503,'verified HQ base unavailable');
   if(!(scope===country&&release)){
    if(country!=='KR'||scope||!/^[1-9]\d*$/.test(centerRev))return deny(503,'snapshot country/release mismatch');
    const doc=await result.json();if(doc?.meta?.targetMarket!=='KR'||doc.meta.centerSourceDelivery!==true)return deny(503,'snapshot country/release mismatch');body=JSON.stringify(doc);
   }
   const rechecked=await authorize();if(rechecked!==200)return deny(rechecked,'market authorization changed');
   const out=new Headers(result.headers);for(const [name,value] of Object.entries(headers))out.set(name,value);
   for(const name of ['Content-Length','Content-Encoding','ETag','Content-MD5','Digest','Set-Cookie'])out.delete(name);
   out.set('Vary','Authorization, X-DCenter-Country');out.set('X-IGDC-Management-Country',country);out.set('X-IGDC-Management-View',hqOnly?'hq':'effective');
   return new Response(body,{status:200,headers:out});
  }catch{return deny(503,'snapshot or authorization unavailable');}
 };
}
export default makeHandler();
