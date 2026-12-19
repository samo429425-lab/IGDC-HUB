'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {required, check} = require('./verify-dcenter-recovery581.cjs');
const root = path.resolve(__dirname, '..');
const migration = 'supabase/dcenter_product_lifecycle_v574.sql';
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'igdc581-'));
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}));
  for (const rel of required) {
    fs.mkdirSync(path.dirname(path.join(dir,rel)), {recursive:true});
    fs.copyFileSync(path.join(root,rel),path.join(dir,rel));
  }
  return dir;
}
const file=(dir,rel)=>path.join(dir,rel);
test('01 recovered repository passes without pretending the DB or supplier was verified', () => {
  const r=check(root);
  assert.equal(r.ok,true); assert.equal(r.checked_files,27);
  assert.equal(r.repository_only,true); assert.equal(r.database_installation_verified,false);
  assert.equal(r.live_supplier_verified,false);
});
test('02 missing migration fails preflight before deployment', t => {
  const d=fixture(t);fs.unlinkSync(file(d,migration));
  const r=check(d);assert.equal(r.ok,false);assert.ok(r.errors.some(e=>e.includes(migration)));
});
test('03 empty or NUL data cannot count as a recovered file', t => {
  const d=fixture(t);fs.writeFileSync(file(d,migration),'\0'.repeat(10));assert.equal(check(d).ok,false);
  fs.writeFileSync(file(d,migration),'  \n');assert.equal(check(d).ok,false);
});
test('04 broken migration transaction boundary or RPC access guard fails', t=>{
  const d=fixture(t),p=file(d,migration),s=fs.readFileSync(p,'utf8');
  for(const altered of [s.replace(/commit;/i,''),s.replace(/create trigger dcenter_archive_binding_guard_v574/i,'create trigger wrong_trigger'),s.replace(/revoke all on function public\.dcenter_product_lifecycle_v574/i,'grant all on function public.dcenter_product_lifecycle_v574')]){
    fs.writeFileSync(p,altered);assert.equal(check(d).ok,false);
  }
});
test('05 missing recovered engine or regression test cannot pass',t=>{
  const d=fixture(t);
  for(const rel of ['netlify/functions/lib/distribution-center-intelligence413.js','scripts/test-dcenter580-hq-safety-handoff.js']){
    fs.unlinkSync(file(d,rel));const r=check(d);assert.equal(r.ok,false);assert.ok(r.errors.some(e=>e.includes(rel)));
  }
});
test('06 front asset link mismatch detected',t=>{
  const d=fixture(t),p=file(d,'distribution-center/index.html');
  fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace(/src="\.\/procurement-review398-core\.js[^"]*"/,'src="./missing.js"'));
  assert.ok(check(d).errors.some(e=>e.includes('asset reference missing: distribution-center/procurement-review398-core.js')));
});
test('07 disconnected API and HQ risk gate flagged',t=>{
  const d=fixture(t),ap=file(d,'netlify/functions/distribution-center-api.js'),hp=file(d,'netlify/functions/lib/distribution-center-intelligence413.js');
  fs.writeFileSync(ap,fs.readFileSync(ap,'utf8').replaceAll("require('./lib/distribution-center-lifecycle574')","require('./lib/other')"));
  fs.writeFileSync(hp,fs.readFileSync(hp,'utf8').replace(/configuredRisk\s*\(/g,'ignoredRisk('));
  const r=check(d);assert.ok(r.errors.some(e=>e.includes('lifecycle API handoff missing')));assert.ok(r.errors.some(e=>e.includes('HQ adverse-risk gate missing')));
});
test('08 prestart guard preserves existing start chain and does not auto-run SQL',()=>{
  const p=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
  assert.equal(p.scripts.prestart,'node scripts/verify-dcenter-recovery581.cjs');
  assert.equal(p.scripts['verify:dcenter-recovery'],p.scripts.prestart);
  assert.match(p.scripts.start,/verify-search-route-links\.cjs.*repair-frontmap-chain\.js.*build-regional-brokerage-snapshots\.js.*build-search-exposure-registry\.js.*verify-admin-searchbank-handoff\.js/);
  assert.doesNotMatch(p.scripts.prestart,/psql|curl|supabase db|fetch/);
});
test('09 readiness SQL queries catalog only and checks privileges without executing lifecycle RPC',()=>{
  const s=fs.readFileSync(path.join(root,'supabase/dcenter_lifecycle_readiness_v581.sql'),'utf8').replace(/^--.*$/gm,'');
  assert.match(s,/pg_catalog\.pg_trigger/);assert.match(s,/to_regprocedure/);
  assert.match(s,/has_function_privilege\('anon'/);assert.match(s,/has_function_privilege\('service_role'/);
  assert.match(s,/bool_and\(ready\)/);
  assert.doesNotMatch(s,/\b(insert|update|delete|drop|alter|create|grant|revoke|truncate|call)\b/i);
  assert.doesNotMatch(s,/\bselect\s+public\.dcenter_product_lifecycle_v574\(/i);
});
test('10 CLI returns nonzero for failure and never claims live verification',t=>{
  const d=fixture(t),r='scripts/verify-dcenter-recovery581.cjs';
  fs.copyFileSync(file(root,r),file(d,r));
  const pass=spawnSync(process.execPath,[file(d,r)],{encoding:'utf8'});
  assert.equal(pass.status,0);assert.match(pass.stdout,/database\/live supplier verification still required/);
  fs.unlinkSync(file(d,migration));
  const fail=spawnSync(process.execPath,[file(d,r)],{encoding:'utf8'});
  assert.equal(fail.status,1);assert.match(fail.stderr,/incomplete recovery package/);
});
