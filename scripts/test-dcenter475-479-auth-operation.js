'use strict';
const {test,after}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const file=require.resolve('../netlify/functions/lib/distribution-center-auth'),Auth=require(file),E=require('../netlify/functions/lib/distribution-center-error477'),O=require('../distribution-center/operation480-core'),A=require('../distribution-center/archive63-core'),DB=require('../netlify/functions/lib/distribution-center-db-config');
const {publicKey,privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
const issuer='https://fixture-auth.example.net/',client='fixture-public-client',user='auth0|fixture',now=Date.now(),base={AUTH0_DOMAIN:'fixture-auth.example.net',AUTH0_PUBLIC_ISSUER:issuer,AUTH0_PUBLIC_CLIENT_ID:client,AUTH0_M2M_CLIENT_ID:'fixture-m2m',AUTH0_M2M_CLIENT_SECRET:'fixture-secret'};
const relevant=[...new Set([...Object.keys(process.env).filter(k=>/^AUTH0_|^IGDC_AUTH0_/.test(k)),...Object.keys(base),'AUTH0_CLIENT_ID','AUTH0_SPA_CLIENT_ID','AUTH0_AUDIENCE','AUTH0_TRUSTED_ISSUERS'])];
const old=Object.fromEntries(relevant.map(k=>[k,process.env[k]])),oldFetch=global.fetch;
function reset(extra={}){for(const k of relevant)delete process.env[k];Object.assign(process.env,base,extra);delete require.cache[file];return require(file);}
after(()=>{for(const k of relevant){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}global.fetch=oldFetch;delete require.cache[file];});
const key={...publicKey.export({format:'jwk'}),kid:'fixture-key',use:'sig',alg:'RS256'};
function token(payload={},head={},tamper=false){const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');const input=enc({alg:'RS256',kid:'fixture-key',...head})+'.'+enc({sub:user,iss:issuer,aud:client,exp:Math.floor(Date.now()/1000)+3600,roles:['owner'],...payload});const sig=crypto.sign('RSA-SHA256',Buffer.from(input),privateKey);if(tamper)sig[0]^=1;return {headers:{authorization:'Bearer '+input+'.'+sig.toString('base64url')}};}
const reply=(data,status=200)=>({ok:status===200,status,json:async()=>data});
function service({keys=[key],roles=[{name:'owner'}],blocked=false,managementId=user,failAt='',badJSON=false}={}){const calls=[];global.fetch=async(raw,opts)=>{const u=new URL(raw);assert.equal(u.origin,issuer.slice(0,-1));assert.equal(opts.redirect,'error');assert.ok(opts.signal);calls.push(u.pathname);if(failAt&&u.pathname.includes(failAt)){if(badJSON)return {ok:true,json:async()=>{throw Error('sensitive-upstream');}};throw Error('sensitive-upstream');}if(u.pathname.endsWith('jwks.json'))return reply({keys});if(u.pathname==='/oauth/token')return reply({access_token:'fixture-service-token',expires_in:3600});if(u.pathname.endsWith('/roles'))return reply(roles);if(u.pathname.startsWith('/api/v2/users/'))return reply({user_id:managementId,blocked,app_metadata:{}});throw Error('unexpected endpoint');};return calls;}
const reject=(f,status,code)=>assert.rejects(f,e=>e.statusCode===status&&(!code||e.code===code)&&!e.message.includes('sensitive-upstream'));
// 475: actual signature/issuer/audience/role enforcement, using generated keys and fake network only.
test('475.01 signed owner accepted and current role independently verified',async()=>{const a=reset(),calls=service();const r=await a.requireCommerceHeadquarters(token());assert.equal(r.role,'owner');assert.equal(r.sub,user);assert.ok(calls.some(x=>x.endsWith('/roles')));});
test('475.02 admin accepted, owner-only remains denied',async()=>{const a=reset();service({roles:[{name:'admin'}]});const t=token({roles:['admin']});assert.equal((await a.requireCommerceHeadquarters(t)).role,'admin');await reject(()=>a.requireOwner(t),403);});
test('475.03 national manager cannot enter HQ',async()=>{const a=reset(),calls=service();await reject(()=>a.requireCommerceHeadquarters(token({roles:['site_manager']})),403);assert.equal(calls.length,1);});
test('475.04 revoked owner cannot enter HQ',async()=>{const a=reset();service({roles:[{name:'member'}]});await reject(()=>a.requireCommerceHeadquarters(token()),403);});
test('475.05 blocked member cannot enter HQ',async()=>{const a=reset();service({blocked:true});await reject(()=>a.requireCommerceHeadquarters(token()),403);});
test('475.06 different audience rejected before network',async()=>{const a=reset(),calls=service();await reject(()=>a.authenticateMember(token({aud:'other-client'})),401);assert.equal(calls.length,0);});
test('475.07 foreign issuer rejected before network',async()=>{const a=reset(),calls=service();await reject(()=>a.authenticateMember(token({iss:'https://foreign.example.net/'})),401);assert.equal(calls.length,0);});
test('475.08 expired or missing exp rejected',async()=>{const a=reset(),calls=service();for(const exp of [undefined,Math.floor(Date.now()/1000)-1,'2099999999'])await reject(()=>a.authenticateMember(token({exp})),401);assert.equal(calls.length,0);});
test('475.09 bad signature rejected',async()=>{const a=reset();service();await reject(()=>a.authenticateMember(token({}, {}, true)),401);});
test('475.10 unknown kid triggers single bounded refresh',async()=>{const a=reset(),calls=service();await reject(()=>a.authenticateMember(token({},{kid:'new-key'})),401);assert.equal(calls.length,2);});
// 476: redacted runtime configuration, never assume a deployed function has correct ENV scope.
test('476.01 missing public client is not inferred from M2M',()=>{assert.equal(Auth.configurationStatus({AUTH0_M2M_CLIENT_ID:'x',AUTH0_M2M_CLIENT_SECRET:'y'}).code,'auth_public_client_missing');});
test('476.02 public client precedence matches existing production verifier',()=>{assert.equal(Auth.configurationStatus({AUTH0_PUBLIC_CLIENT_ID:'a',AUTH0_CLIENT_ID:'b',AUTH0_SPA_CLIENT_ID:'c'}).public_client_key,'AUTH0_PUBLIC_CLIENT_ID');});
test('476.03 alternate public client values reported, not auto-authorized',async()=>{const a=reset({AUTH0_CLIENT_ID:'alternate'});service();assert.equal(a.configurationStatus().alternate_client_values,true);await reject(()=>a.authenticateMember(token({aud:'alternate'})),401);});
test('476.04 whitespace fallback does not hide configured alias',()=>{assert.equal(Auth.configurationStatus({AUTH0_PUBLIC_CLIENT_ID:' ',AUTH0_CLIENT_ID:'b'}).public_client_key,'AUTH0_CLIENT_ID');});
test('476.05 unsafe issuer path invalid',()=>{for(const v of ['https://foo.example.net/path','http://foo.example.net','https://user@foo.example.net','https://foo.example.net:444','https://foo.example.net?secret=x'])assert.equal(Auth.configurationStatus({AUTH0_PUBLIC_CLIENT_ID:'x',AUTH0_PUBLIC_ISSUER:v}).code,'auth_issuer_config');});
test('476.06 absent management secret remains incomplete',()=>{assert.equal(Auth.configurationStatus({AUTH0_PUBLIC_CLIENT_ID:'x',AUTH0_M2M_CLIENT_ID:'y'}).management_state,'configuration_incomplete');});
test('476.07 diagnostic excludes values and actual token/secret',()=>{const s=JSON.stringify(Auth.configurationStatus(base));for(const v of Object.values(base))assert.ok(!s.includes(v));assert.equal(Auth.configurationStatus(base).live_test,false);});
test('476.08 partial dedicated DB never mixed with shared credentials',()=>{assert.equal(DB.status({DCENTER_SUPABASE_URL:'https://db.example.net',GSLOT_SUPABASE_SERVICE_KEY:'x'}).code,'dcenter_partial_config');});
test('476.09 DB diagnostic redacted',()=>{const x=DB.status({DCENTER_SUPABASE_URL:'https://private.example.net',DCENTER_SUPABASE_SERVICE_KEY:'private-key'});assert.deepEqual(x,{configured:true,source:'dedicated'});});
test('476.10 secret rotation invalidates management token cache',async()=>{const a=reset(),calls=service();await a.requireCommerceHeadquarters(token());process.env.AUTH0_M2M_CLIENT_SECRET='new-secret';await a.requireCommerceHeadquarters(token());assert.equal(calls.filter(x=>x==='/oauth/token').length,2);});
// 477: outage vs invalid login, redaction and no automatic write retries.
test('477.01 JWKS outage is 503 not login rejection',async()=>{const a=reset();service({failAt:'jwks.json'});await reject(()=>a.authenticateMember(token()),503,'auth_service_unavailable');});
test('477.02 malformed JWKS response is explicit 503',async()=>{const a=reset();service({failAt:'jwks.json',badJSON:true});await reject(()=>a.authenticateMember(token()),503,'auth_service_invalid_response');});
test('477.03 malformed management roles blocked',async()=>{const a=reset();service({roles:{roles:['owner']}});await reject(()=>a.requireCommerceHeadquarters(token()),503,'auth_service_invalid_response');});
test('477.04 missing M2M config explicit 503',async()=>{const a=reset({AUTH0_M2M_CLIENT_SECRET:''});service();await reject(()=>a.requireCommerceHeadquarters(token()),503,'auth_management_config');});
test('477.05 classify 401 and 403 separately',()=>{assert.equal(E.failure({statusCode:401}).code,'login_required');assert.equal(E.failure({statusCode:403}).code,'permission_denied');});
test('477.06 conflict requires reread',()=>assert.equal(E.failure({statusCode:409}).code,'state_conflict'));
test('477.07 local and upstream rate errors distinct',()=>{assert.equal(E.failure({statusCode:429,discoveryCode:'local_rate_limit'}).code,'local_rate_limit');assert.equal(E.failure({statusCode:429}).code,'rate_limited');});
test('477.08 arbitrary error code not reflected',()=>assert.deepEqual(E.failure({statusCode:503,code:'secret-upstream'}),{status:503,code:'service_unavailable'}));
test('477.09 unknown write result never treated as failed transaction or auto retry',()=>assert.equal(E.dbFailure('PATCH').code,'archive_db_write_unknown'));
test('477.10 invalid status sanitized and read failures distinct',()=>{assert.equal(E.failure({statusCode:200}).status,500);assert.equal(E.dbFailure('GET',true).code,'archive_db_invalid_response');assert.equal(E.dbFailure('GET').code,'archive_db_unavailable');});
// 478: actual daily archive readback and status gating, no new publishing authority.
const id='a'.repeat(64),id2='b'.repeat(64),r={id,country:'KR',revision:1,record:{title:'fixture'}};
const packet=(rows=[r],extra={})=>({country:'KR',more:false,rows,...extra});
test('478.01 correct scoped archive result accepted',()=>assert.deepEqual(O.readback(packet(),'KR',[id],A.validRows),[r]));
test('478.02 empty result accepted as absence not implicit success',()=>assert.deepEqual(O.readback(packet([]),'KR',[id],A.validRows),[]));
test('478.03 foreign response scope blocked',()=>assert.throws(()=>O.readback(packet([r],{country:'US'}),'KR',[id],A.validRows)));
test('478.04 foreign row scope blocked',()=>assert.throws(()=>O.readback(packet([{...r,country:'JP'}]),'KR',[id],A.validRows)));
test('478.05 extra product rejected',()=>assert.throws(()=>O.readback(packet([{...r,id:id2}]),'KR',[id],A.validRows)));
test('478.06 duplicate returned IDs rejected',()=>assert.throws(()=>O.readback(packet([r,r]),'KR',[id],A.validRows)));
test('478.07 partial or absent more flag rejected',()=>{for(const more of [true,undefined,null])assert.throws(()=>O.readback(packet([r],{more}),'KR',[id],A.validRows));});
test('478.08 invalid revision blocked',()=>assert.throws(()=>O.readback(packet([{...r,revision:-1}]),'KR',[id],A.validRows)));
test('478.09 request cap and duplicate requested IDs',()=>{for(const ids of [[],[id,id],Array(51).fill(id)])assert.throws(()=>O.readback(packet(),'KR',ids,A.validRows));});
test('478.10 unavailable or checking cannot open actionable detail',()=>{for(const state of ['archive_unavailable','checking','unknown',undefined])assert.equal(O.actionable(state),false);for(const state of ['session_only','archive_rechecked'])assert.equal(O.actionable(state),true);});
// 479: existing UI and actual handler integration under simulated dependencies.
const ui=fs.readFileSync('distribution-center/archive60-ui.js','utf8'),html=fs.readFileSync('distribution-center/index.html','utf8');
test('479.01 retry-after seconds and HTTP date supported',()=>{assert.equal(O.retryAfter('12',now),12);assert.ok([11,12].includes(O.retryAfter(new Date(now+12000).toUTCString(),now)));});
test('479.02 invalid and unbounded retry values controlled',()=>{for(const v of [null,'','garbage','0','-10'])assert.equal(O.retryAfter(v,now),0);assert.equal(O.retryAfter('99999999',now),86400);});
test('479.03 actionable error labels show HTTP status',()=>{assert.match(O.describe(503,{error_code:'auth_management_config'}),/Auth0.*503/);assert.match(O.describe(429,{error_code:'local_rate_limit'},4),/4초/);});
test('479.04 unknown code cannot render arbitrary key',()=>assert.equal(O.describe(503,{error_code:'constructor'}),'서버 요청 오류 (HTTP 503)'));
test('479.05 diagnostics loaded before archive and not storefront',()=>{assert.ok(html.indexOf('operation480-core.js')<html.indexOf('archive60-ui.js'));assert.ok(!fs.readFileSync('distribution-center/product.html','utf8').includes('operation480-core'));});
test('479.06 owner setup diagnostic rendered without secret values',()=>{assert.match(ui,/h\.auth_configuration\?\.schema/);assert.match(ui,/h\.archive_db\.configured/);assert.doesNotMatch(ui,/h\.auth_configuration\.secret/);});
test('479.07 archive readback used for refresh and import',()=>{assert.equal((ui.match(/O480\.readback\(res,country,chunk,A\.validRows\)/g)||[]).length,2);});
test('479.08 failed readback disables detail and ready export, input backup retained',()=>{assert.match(ui,/if\(!dailyGuard457\(\)\|\|!O480\?\.actionable\(dailyServerState457\)\)return null/);assert.match(ui,/if\(!O480\?\.actionable\(dailyServerState457\)\).*입력자료 보관은 가능합니다/);});
test('479.09 new candidate cannot mask failed refresh',()=>assert.match(ui,/if\(dailyServerState457!=='archive_unavailable'\)dailyServerState457='session_only'/));
test('479.10 apply still checks server row revision and only opens existing editor',()=>{const core=fs.readFileSync('distribution-center/recommendation621-core.js','utf8');assert.match(ui,/async function dailyPrepare457[\s\S]*?R621.prepare\(list,country[\s\S]*?selected.clear\(\);for\(const r of rows\)selected.set\(r,true\)/);assert.match(core,/r.revision!==v.revision/);assert.match(ui,/가격은 아직 변경하지 않았습니다/);});
