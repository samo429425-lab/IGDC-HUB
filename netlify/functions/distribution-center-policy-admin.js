'use strict';
// HQ-only configuration. Evidence is an operator attestation, not a live payment authorization.
const DB=require('./lib/distribution-center-db-config'), A=require('./lib/distribution-center-auth'), C=require('./lib/distribution-center-core'), Act=require('./lib/igdc-center-activation.v1'), D=require('./lib/distribution-center-discovery'), W=require('../../distribution-center/wholesale84-core');
const modes=['supplier_direct','postpay','split','prepay'], types=['product','brand','section'];
const fail=(code,msg)=>{throw C.error(code,msg)};
const text=(s,max=200)=>typeof s==='string'&&s.length>0&&s.length<=max&&s.trim()===s&&!/[\x00-\x1f\x7f]/.test(s);
const rev=n=>Number.isSafeInteger(n)&&n>=0&&n<2147483647;
const money=n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000000;
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
function validate(b,now=Date.now()){
 if(!b||!['lookup','save'].includes(b.action)||b.country!=='KR'||!text(b.email,254)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)||!text(b.member))fail(400,'invalid_target');
 if(b.action==='lookup')return {action:b.action,country:b.country,email:b.email,member:b.member};
 if(!rev(b.revision)||!rev(b.grant_revision)||!rev(b.activation_revision)||b.activation_revision===0||typeof b.active!=='boolean'||!Array.isArray(b.scopes)||b.scopes.length>200||!money(b.budget_limit)||!money(b.daily_limit)||!money(b.order_limit)||b.order_limit>b.daily_limit||b.daily_limit>b.budget_limit||!Number.isSafeInteger(b.days)||b.days<1||b.days>365)fail(400,'invalid_policy');
 const scopes=b.scopes.map(s=>{if(!s||!types.includes(s.type)||!W.channels.has(s.channel)||!modes.includes(s.mode)||!text(s.value)||(s.type==='product'&&!uuid(s.value)))fail(400,'invalid_scope');return {type:s.type,value:s.type==='product'?s.value.toLowerCase():s.value,channel:s.channel,mode:s.mode}});
 if(new Set(scopes.map(s=>JSON.stringify(s))).size!==scopes.length)fail(400,'duplicate_scope');
 const direct=b.active&&scopes.some(s=>s.mode!=='prepay'),prepay=b.active&&scopes.some(s=>s.mode==='prepay');
 if(b.active&&!scopes.length||prepay&&(!b.order_limit||!b.budget_limit)||!prepay&&(b.budget_limit||b.daily_limit||b.order_limit))fail(400,'invalid_limits_or_scope');
 // References are non-secret evidence identifiers. Approval must be explicit and independently reviewed.
 const ref=x=>typeof x==='string'&&/^[A-Za-z0-9_.:/-]{1,120}$/.test(x)&&!x.includes('://');
 if(direct&&(!ref(b.direct_ref)||b.direct_attested!==true)||prepay&&(!ref(b.funding_ref)||b.funding_attested!==true))fail(400,'evidence_attestation_required');
 return {action:b.action,country:'KR',member:b.member,email:b.email,revision:b.revision,grant_revision:b.grant_revision,activation_revision:b.activation_revision,active:b.active,scopes,valid_until:new Date(now+b.days*86400000).toISOString(),direct_enabled:direct,prepay_enabled:prepay,direct_ref:direct?b.direct_ref:'',funding_ref:prepay?b.funding_ref:'',budget_limit:b.budget_limit,daily_limit:b.daily_limit,order_limit:b.order_limit};
}
async function db(path,params,body){const {url,key}=DB.resolve();const r=await fetch(url.replace(/\/$/,'')+'/rest/v1/'+path+(params?'?'+new URLSearchParams(params):''),{method:body?'POST':'GET',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(8000)});if(!r.ok)fail(r.status===409?409:503,'policy_db_unavailable');return D.boundedJson(r);}
const one=rows=>{if(!Array.isArray(rows)||rows.length>1)fail(503,'invalid_db_response');return rows[0]||null;};
const reply=(statusCode,data)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify({schema:'igdc.wholesale89-policy/1',payment_allowed:false,order_allowed:false,...data})});
function makeHandler({owner=A.requireOwner,lookup=A.lookupEmail,store=db,throttle=D.throttle,now=Date.now}={}){return async e=>{let stage='request';try{
 if(e.httpMethod!=='POST'||typeof e.body!=='string'||e.body.length>60000)return reply(400,{stage,status:'invalid_request'});let b;try{b=validate(JSON.parse(e.body),now());}catch(err){return reply(400,{stage,status:err.statusCode?err.message:'invalid_request'});}
 stage='authorization';const m=await owner(e);throttle(m.memberId,'site');const target=await lookup(b.email);if(target.member_id!==b.member||m.memberId===b.member)return reply(403,{stage,status:'target_mismatch_or_self'});
 stage='grant';const g=one(await store('dcenter_grants',{member_id:'eq.'+b.member,select:'member_id,country,additional_countries,active,hq_approved,role,scope_revision',limit:'2'}));const a=one(await store(Act.TABLE,{country:'eq.KR',select:'country,enabled,revision',limit:'2'}));
 const permitted=!!g&&g.member_id===b.member&&C.sellerActive(g,'KR')&&['seller','manager','director'].includes(g.role)&&rev(g.scope_revision)&&Act.rowValid(a)&&a.country==='KR'&&a.enabled===true&&target.verified===true&&target.blocked!==true;
 stage='policy';if(b.action==='lookup'){const p=one(await store('igdc_dcenter_trade_policy_v84',{member_id:'eq.'+b.member,country:'eq.KR',select:'config_revision,active,scopes,valid_until,direct_enabled,prepay_enabled,budget_limit,daily_limit,order_limit,direct_ref,funding_ref,grant_revision,activation_revision',limit:'2'}));if(p&&!rev(p.config_revision))return reply(503,{stage,status:'policy_schema_migration_required'});return reply(200,{stage,status:'loaded',permitted,grant_revision:g?.scope_revision??null,activation_revision:a?.revision??null,policy:p});}
 if(!permitted||g.scope_revision!==b.grant_revision||a.revision!==b.activation_revision)return reply(409,{stage,status:'grant_or_activation_changed'});
 // Only fixed RPC accepts a policy edit. DB rechecks revisions atomically; never accepts caller-supplied actor or funding owner.
 const {action,email,...p}=b;const result=await store('rpc/igdc_policy89_save',null,{p_actor:m.memberId,p_config:p});if(!result||typeof result.status!=='string')return reply(503,{stage,status:'invalid_db_response'});
 return reply(result.status==='saved'?200:409,{stage,status:result.status,revision:result.revision??null});
 }catch(err){return reply(err.statusCode||503,{stage,status:stage==='authorization'?'owner_required_or_unavailable':'policy_request_failed'});}};}
exports.validate=validate;exports.makeHandler=makeHandler;exports.handler=makeHandler();
