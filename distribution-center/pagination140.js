 'use strict';
(function(root){
 const pageKeys=['page','pageno','page_no','pagenumber','pg','pageNo','pageNum','pageIndex'];
 function url(v){try{const u=new URL(v);if(u.protocol!=='https:'||u.username||u.password||u.port||u.href.length>2048)return null;u.hash='';return u;}catch{return null;}}
 function nextPage(base,from,to,allowGap=false){const b=url(base),a=url(from),z=url(to);if(!b||!a||!z||b.origin!==a.origin||a.origin!==z.origin||b.pathname!==a.pathname||a.pathname!==z.pathname||a.href===z.href)return false;
 if(/(?:^|\/)(?:login|account|cart|checkout|admin|api|auth|logout|order|payment|redirect)(?:[/.]|$)/i.test(a.pathname))return false;
 const keys=[...new Set([...a.searchParams.keys(),...z.searchParams.keys(),...b.searchParams.keys()])];const changed=keys.filter(k=>JSON.stringify(a.searchParams.getAll(k))!==JSON.stringify(z.searchParams.getAll(k)));if(changed.length!==1||!pageKeys.includes(changed[0]))return false;
 const k=changed[0],single=u=>u.searchParams.getAll(k).length<=1&&/^\d{1,8}$/.test(u.searchParams.get(k)||'1');if(![a,b,z].every(single))return false;
 if(keys.some(x=>x!==k&&(JSON.stringify(a.searchParams.getAll(x))!==JSON.stringify(b.searchParams.getAll(x))||JSON.stringify(z.searchParams.getAll(x))!==JSON.stringify(b.searchParams.getAll(x)))))return false;
 const n=Number(z.searchParams.get(k)),prior=Number(a.searchParams.get(k)||1);return allowGap?n>prior:n===prior+1;
 }
 function append(jobs,index,links,baseCount){const q=jobs[index];if(!q||!Array.isArray(links))return [];const parent=q.parent??index;if(parent>=baseCount)return [];const base=jobs[parent];const seen=new Set(jobs.map(x=>x.url));const out=[];for(const raw of links.slice(0,80)){const u=url(raw);if(!u||seen.has(u.href)||!nextPage(base.url,q.url,u.href))continue;seen.add(u.href);out.push({index:jobs.length+out.length,parent,url:u.href,name:base.name,brandQuery:base.brandQuery});}return out;}
 function prefix(completed,baseCount){const set=new Set(completed);let n=0;while(n<baseCount&&set.has(n))n++;return n;}
 const api={nextPage,append,prefix};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenter140=api;
})(typeof window==='undefined'?globalThis:window);
