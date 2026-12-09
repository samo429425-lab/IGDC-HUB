// Opt-in commercial placement preview on existing front HTML. Public requests pass through untouched.
export const config={path:['/home.html','/distributionhub.html','/networkhub.html','/socialnetwork.html','/tour.html']};
const paths=new Set(config.path), key='igdc_front180';
const safeHeaders={'Cache-Control':'private, no-store, max-age=0','Netlify-CDN-Cache-Control':'no-store','CDN-Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'};
const deny=()=>new Response('관리자 국가 미리보기 요청을 확인하세요.',{status:400,headers:{...safeHeaders,'Content-Type':'text/plain; charset=utf-8'}});
export function makeHandler(){return async function(request,context){
 const url=new URL(request.url);
 if(!paths.has(url.pathname)||!url.searchParams.has(key))return context.next();
 const markets=url.searchParams.getAll(key);
 if(request.method!=='GET'||markets.length!==1||!/^[A-Z]{2}$/.test(markets[0])||markets[0]==='KP')return deny();
 const res=await context.next();
 if(!res.ok||!String(res.headers.get('content-type')||'').toLowerCase().includes('text/html'))return deny();
 const html=await res.text();
 if(!/<head(?:\s[^>]*)?>/i.test(html)||html.includes('data-igdc-front180-bootstrap'))return deny();
 // Only static same-origin scripts. Never inject a token, market content or client input into HTML.
 const insert='<meta name="robots" content="noindex,nofollow"><link rel="stylesheet" href="/assets/css/igdc-front180-preview.css?v=180"><script src="/assets/js/igdc-member-auth.js?v=1.0.1-roleclaims"></script><script data-igdc-front180-bootstrap src="/assets/js/igdc-front180-preview.js?v=180"></script>';
 const result=html.replace(/<head(?:\s[^>]*)?>/i,m=>m+insert);
 const headers=new Headers(res.headers);for(const [k,v] of Object.entries(safeHeaders))headers.set(k,v);
 for(const k of ['Content-Length','Content-Encoding','ETag','Last-Modified','Content-MD5','Digest'])headers.delete(k);
 return new Response(result,{status:200,headers});
};}
export default makeHandler();
