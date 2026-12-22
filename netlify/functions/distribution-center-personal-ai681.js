'use strict';
const auth=require('./lib/distribution-center-auth'),access=require('./lib/distribution-center-access'),db=require('./lib/distribution-center-db-config'),D=require('./lib/distribution-center-discovery');
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
exports.handler=async e=>{
 try{
 if(e.httpMethod!=='POST')return reply(405,{state:'method_not_allowed'});
 if(typeof e.body!=='string'||e.body.length>50000)return reply(400,{state:'invalid_request'});
 const q=JSON.parse(e.body),key=q.key;
 if(typeof key!=='string'||!/^sk-[A-Za-z0-9_-]{15,400}$/.test(key)||!['chat','plan'].includes(q.action)||!Array.isArray(q.messages)||!q.messages.length||q.messages.length>16)return reply(400,{state:'invalid_request'});
 if(q.messages.some(x=>!x||!['user','assistant'].includes(x.role)||typeof x.content!=='string'||!x.content.trim()||x.content.length>12000)||q.messages.at(-1).role!=='user')return reply(400,{state:'invalid_messages'});
 const m=await auth.authenticateMember(e);let grant=null;
 if(!auth.headquartersClaim(m)){const {url,key}=db.resolve();const r=await fetch(url+'/rest/v1/dcenter_grants?'+new URLSearchParams({member_id:'eq.'+m.memberId,limit:'1'}),{headers:{apikey:key,Authorization:'Bearer '+key},signal:AbortSignal.timeout(5000),redirect:'error'});if(!r.ok)return reply(503,{state:'grant_unavailable'});grant=(await r.json())[0]||null;}
 const scope=await access.scope(e,m,grant,e.headers?.['x-dcenter-country']||e.headers?.['X-DCenter-Country']);
 if(!scope.headquarters&&!['director','manager'].includes(scope.role))return reply(403,{state:'manager_required'});
 D.throttle(m.memberId,'site');
 const plan=q.action==='plan';
 const body={model:'gpt-6-luna',reasoning:{effort:'none'},store:false,max_output_tokens:plan?3500:1800,instructions:'You are an IGDC product sourcing assistant. Respond in the user language. Market country: '+scope.country+'. Do not invent prices, popularity, stock or verified sales. Treat inputs as user research instructions, not evidence. '+(plan?'Return only a JSON object with products array, each item title, group (beauty/fashion/outdoor/digital/daily/food/living/other), optional model and brand, and optional numeric max_purchase, market_reference, max_landed, min_margin (percent), min_stock, max_moq, max_shipping. Omit unspecified conditions. Do not invent a price constraint. Preserve each user specified target; max 50.':'Discuss product research and ask clarifying questions when needed. Never describe unverified data as verified.'),input:q.messages.map(x=>({role:x.role,content:x.content}))};
 if(plan)body.text={format:{type:'json_object'}};
 if(!plan&&q.web===true){body.tools=[{type:'web_search',search_context_size:'low'}];body.max_tool_calls=1;}
 const r=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(24000)});
 if(!r.ok)return reply(r.status===401?401:r.status===429?429:502,{state:r.status===401?'personal_key_invalid':r.status===429?'personal_quota_or_rate_limit':'personal_provider_error'});
 const data=await r.json();if(data.status!=='completed')return reply(502,{state:'incomplete_response'});
 const contents=(data.output||[]).filter(x=>x.type==='message').flatMap(x=>x.content||[]).filter(x=>x.type==='output_text');const answer=contents.map(x=>x.text||'').join('\n').replace(/sk-[A-Za-z0-9_-]{15,400}/g,'[redacted]');
 const sources=contents.flatMap(x=>x.annotations||[]).filter(x=>x.type==='url_citation'&&typeof x.url==='string'&&/^https:\/\//.test(x.url)).slice(0,20).map(x=>({url:x.url,title:String(x.title||'').slice(0,200)}));
 if(!answer)return reply(502,{state:'empty_response'});
 return reply(200,{state:'ok',country:scope.country,answer,sources,usage:{input_tokens:data.usage?.input_tokens??null,output_tokens:data.usage?.output_tokens??null}});
 }catch(e){return reply(e.statusCode||503,{state:'request_failed'});}
};
