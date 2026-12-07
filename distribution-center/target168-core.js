'use strict';
// Targeted catalog review only. Never infer existence, rights, cost, or publication permission.
(function(root){
 const node=typeof module==='object'&&module.exports,K=node?require('./catalog155-core'):root.DCenterCatalog155,G=node?require('./management-group103'):root.DCenter103Group;
 const providers=Object.freeze(['domeggook','domeme','ownerclan','domesin','specialoffer']);
 const windows=Object.freeze([[0,7],[8,30],[31,90],[91,365],[366,730],[731,1460],[1461,2920],[2921,5840]].map(Object.freeze));
 const norm=v=>String(v??'').normalize('NFKC').toLowerCase().replace(/(\d)\s*(밀리리터|밀리리터\b|ml|㎖)/gu,'$1ml').replace(/(\d)\s*(리터|ℓ|l\b)/gu,'$1l').replace(/(\d)\s*(그램|g\b)/gu,'$1g').replace(/(\d)\s*(킬로그램|kg\b)/gu,'$1kg').replace(/[^\p{L}\p{N}.]+/gu,' ').trim();
 const compact=v=>norm(v).replace(/[^\p{L}\p{N}]/gu,'');
 const queryOK=v=>typeof v==='string'&&v.trim().length>0&&v.length<=80&&!/[\x00-\x1f\x7f]|https?:\/\//i.test(v)&&/[\p{L}\p{N}]/u.test(v);
 const tokens=v=>norm(v).split(/\s+/).filter(Boolean);
 const unique=a=>[...new Set(a.filter(Boolean))];
 const measures=v=>unique([...norm(v).matchAll(/(\d+(?:\.\d+)?)\s*(ml|kg|g|l|mm|cm|w|v|개|팩|입)(?![a-z])/gu)].map(x=>`${Number(x[1])}${x[2]}`));
 const codeFor=(p,v)=>p==='domeggook'||p==='domeme'?/^\d{5,15}$/.test(v):p==='ownerclan'?/^W[A-Z0-9]{4,15}$/i.test(v):p==='domesin'?/^TS\d{6,12}$/i.test(v):false;
 function queries(q,brand=''){if(!queryOK(q)||brand&&!queryOK(brand))throw Error('invalid_target');q=q.trim();const t=tokens(q),plain=norm(q),noMeasure=t.filter(x=>!measures(x).length),lead=t.slice(0,2).join(' '),tail=noMeasure.slice(-2).join(' '),model=t.filter(x=>/^[a-z0-9][a-z0-9-]{2,}$/i.test(x)&&/[a-z]/i.test(x)&&/\d/.test(x)&&!measures(x).length);const a=[brand&&!compact(q).includes(compact(brand))?brand+' '+q:q,q,plain,brand&&noMeasure.length?brand+' '+noMeasure.slice(-2).join(' '):'',lead,brand||t[0],...model,tail,noMeasure.slice(1).join(' '),noMeasure.length>3?[noMeasure[0],noMeasure.at(-3),noMeasure.at(-1)].join(' '):'',measures(q).length&&t[0]?t[0]+' '+measures(q).join(' '):'',plain.replace(/(\d)(ml|kg|g|l)(?![a-z])/g,'$1 $2'),t.length>2?t.slice(0,2).join('')+' '+t.slice(2).join(' '):''];const seen=new Set();return a.filter(x=>queryOK(x)&&!seen.has(x.trim())&&seen.add(x.trim())).slice(0,12);}
 function match(o,q,brand=''){if(!o||!queryOK(q)||!o.title)return {kind:'excluded',reason:'identity_unconfirmed'};if(codeFor(o.provider,q.trim()))return String(o.id).toUpperCase()===q.trim().toUpperCase()?(brand&&!K.brandOK(brand,o)?{kind:'alternative',reason:'brand_unconfirmed'}:{kind:'exact',reason:'supplier_code_match'}):{kind:'excluded',reason:'supplier_code_mismatch'};
  const title=compact(o.title),identity=compact([o.title,o.brand,o.model,o.production,o.manufacturer].filter(Boolean).join(' ')),qt=compact(q),ts=tokens(q),ms=measures(q),found=measures([o.title,o.model].join(' ')),brandMismatch=!!brand&&!K.brandOK(brand,o),specMismatch=ms.length>0&&found.length>0&&ms.some(x=>!found.includes(x));
  const same=identity.includes(qt)||ts.every(t=>identity.includes(compact(t)));const accessory=/(교체용|호환용|전용\s*(?:날|뚜껑|케이스|부품)|리필|replacement|accessory)/i.test(o.title)&&!/(교체용|호환용|전용|리필|replacement|accessory)/i.test(q);
  if(same&&!brandMismatch&&!specMismatch&&!accessory&&ms.every(x=>found.includes(x)))return {kind:'exact',reason:'name_spec_candidate'};
  const terms=ts.filter(t=>compact(t).length>=2&&!measures(t).length),hits=terms.filter(t=>identity.includes(compact(t))).length;
  if(hits>=Math.min(2,terms.length)&&terms.length>0||same)return {kind:'alternative',reason:brandMismatch?'brand_unconfirmed':specMismatch?'specification_mismatch':accessory?'accessory_candidate':'partial_name_match'};
  return {kind:'excluded',reason:'keyword_unmatched'};
 }
 function groups(o,selected){const all=G.ids.filter(g=>K.decide(o,g).ok);return {group:all.includes(selected)?selected:all.length===1?all[0]:null,selected:all.includes(selected),candidates:all};}
 function route(p){return providers.includes(p);}
 function providerOf(raw){try{const h=new URL(raw).hostname.toLowerCase();if(/^(www\.)?domeggook\.com$/.test(h))return 'domeggook';if(/^(www\.)?domeme\.com$|^domeme\.domeggook\.com$/.test(h))return 'domeme';for(const [p,d] of [['ownerclan','ownerclan.com'],['domesin','domesin.com'],['specialoffer','specialoffer.kr']])if(h===d||h.endsWith('.'+d))return p;}catch{}return null;}
 function plan(q,brand='',selected=providers){const qs=queries(q,brand);const jobs=[];for(const p of unique(selected).filter(route)){if(codeFor(p,q.trim()))jobs.push({provider:p,action:'detail',id:q.trim(),page:1});if(p==='domesin'){for(let w=0;w<windows.length;w++)jobs.push({provider:p,action:'list',keyword:q,page:1,window:w,catalog:'registered'});for(let w=0;w<2;w++)jobs.push({provider:p,action:'list',keyword:q,page:1,window:w,catalog:'changed'});}else if(p==='specialoffer')jobs.push({provider:p,action:'list',keyword:q,page:1});else for(const keyword of qs)jobs.push({provider:p,action:'list',keyword,page:1});} // first page across providers before deeper variants
 const order=unique(selected);return jobs.sort((a,b)=>rank(a)-rank(b)||order.indexOf(a.provider)-order.indexOf(b.provider));function rank(j){return j.action==='detail'?-1:j.provider==='domesin'?j.window*2+(j.catalog==='changed'?1:0):j.provider==='specialoffer'?0:qs.indexOf(j.keyword);}}
 const jobKey=j=>JSON.stringify([j.provider,j.action,j.id||'',j.keyword||'',j.window??0,j.catalog||'',j.page??1,j.cursor||'']);
 const OK=new Set(['observed','empty','empty_or_rejected','empty_recent_page','partial']);
 const retryable=s=>/^(provider_(timeout|network_error|network_or_tls_error|rate_limit|auth_cooldown|auth_network_error|http_error|schema_invalid)|request_failed|local_rate_limit|response_unverified)$/.test(s||'');
 function advance(job,d){if(job.action!=='list'||!OK.has(d?.status)||d.has_more!==true)return null;if(job.page>=1000)return null;if(job.provider==='ownerclan'&&(!d.next_cursor||d.next_cursor===job.cursor))return null;return {...job,page:job.page+1,...(job.provider==='ownerclan'?{cursor:d.next_cursor}:{})};}
 function outcome(stats,pending){if(!stats.length)return 'not_started';if(pending)return 'scope_remaining';if(stats.some(s=>!OK.has(s.status)||s.pagination_unverified||s.truncated||s.rejected_count>0||s.has_more===true&&!s.continued))return 'partial_or_blocked';return 'searched_ranges_only';}
 const api={providers,windows,norm,compact,queryOK,queries,measures,codeFor,match,groups,providerOf,plan,jobKey,OK,retryable,advance,outcome};if(node)module.exports=api;else root.DCenterTarget168=api;
})(typeof window==='undefined'?globalThis:window);
