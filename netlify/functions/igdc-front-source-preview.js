'use strict';
const Auth=require('./lib/distribution-center-auth');
const Config=require('./lib/distribution-center-db-config');
const Policy=require('./lib/igdc-front-source-policy.v1');
const Activation=require('./lib/igdc-center-activation.v1');
const Selection=require('./lib/igdc-front-source-selection.v1');
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private,no-store','Netlify-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
const err=(message,statusCode=503)=>Object.assign(Error(message),{statusCode});
async function read(table,query){if(!['igdc_front_source_drafts_v1','igdc_center_activation_v1','dcenter_products','dcenter_grants'].includes(table))throw err('Invalid table');const {url,key}=Config.resolve();const r=await fetch(`${url}/rest/v1/${table}?${new URLSearchParams(query)}`,{headers:{apikey:key,Authorization:'Bearer '+key},signal:AbortSignal.timeout(4000),redirect:'error'});if(!r.ok)throw err('공급원 조회 실패');return r.json();}
function checkedRows(rows,n){if(!Array.isArray(rows)||rows.length>n||rows.some(r=>!r||typeof r!=='object'||Array.isArray(r)))throw err('응답 범위 오류');return rows;}
function makeHandler({db=read,owner=Auth.requireHeadquarters}={}){return async event=>{try{
 if(event.httpMethod!=='GET')return reply(405,{ok:false});if(!(await owner(event))?.memberId)throw err('본사 관리자 전용',403);
 const q=event.queryStringParameters||{},country=Policy.country(q.country),section=q.section;if(q.action!=='preview'||!Policy.keys.includes(section))throw err('섹션 선택 필요',400);
 async function configuration(){const [draft,activation]=await Promise.all([db('igdc_front_source_drafts_v1',{country:'eq.'+country,select:'country,revision,policy',limit:'2'}),db('igdc_center_activation_v1',{country:'eq.'+country,select:'country,revision,enabled',limit:'2'})]);const d=checkedRows(draft,1)[0],a=checkedRows(activation,1)[0];if(d&&(d.country!==country||!Number.isSafeInteger(d.revision)||d.revision<1||d.policy?.publicationAllowed!==false))throw err('검토 정책 불일치');if(a&&(!Activation.rowValid(a)||a.country!==country))throw err('가동 설정 불일치');return {policy:Policy.policy(d?.policy||{mode:'hq',centerSections:[]}),revision:d?.revision||0,enabled:a?.enabled??true,activationRevision:a?.revision||0};}
 const conf=await configuration();let rows=[],grants=new Map();
 if(Selection.sourceFor(conf.policy,section)!=='hq'&&conf.enabled){rows=checkedRows(await db('dcenter_products',{country:'eq.'+country,section:'eq.'+section,status:'eq.approved',verification_status:'eq.verified',select:'id,seller_id,country,section,title,description,base,tax,tax_evidence,cost,source_ref,stock,image_url,shipping,details,status,verification_status',order:'id.asc',limit:'51'}),51);const members=[...new Set(rows.map(r=>r.seller_id).filter(x=>typeof x==='string'&&x.length>0&&x.length<=200&&!/[\x00-\x1f]/.test(x)))];const literal=s=>'"'+s.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"';for(let i=0;i<members.length;i+=20){const batch=members.slice(i,i+20);const gs=checkedRows(await db('dcenter_grants',{member_id:'in.('+batch.map(literal).join(',')+')',select:'member_id,role,active,hq_approved,country,additional_countries',limit:String(batch.length+1)}),batch.length);for(const g of gs){if(!batch.includes(g.member_id)||grants.has(g.member_id))throw err('판매자 응답 불일치');grants.set(g.member_id,g);}}}
 const result=Selection.select({country,section,...conf,rows,grants});if(JSON.stringify(await configuration())!==JSON.stringify(conf))throw err('설정 변경됨. 다시 확인하세요.',409);
 return reply(200,{ok:true,...result,revision:conf.revision,activationRevision:conf.activationRevision,partial:rows.length>50,publicationAllowed:false});
 }catch(e){const s=[400,401,403,409].includes(e.statusCode)?e.statusCode:503;return reply(s,{ok:false,error:s===503?'공급원 미리보기 연결 실패':e.message});}};}
exports.makeHandler=makeHandler;exports.handler=makeHandler();
