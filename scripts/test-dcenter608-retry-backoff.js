'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const P=require('../distribution-center/procurement-review398-core'),now=100000,ui=fs.readFileSync('distribution-center/archive60-ui.js','utf8'),cursor={feed_index:3,offset:0},batch=n=>Array.from({length:n},()=>({next:cursor}));
test('608.01 default pause has bounded spacing',()=>a.equal(P.supplierRetryDeadline(0,now),now+10000));
test('608.02 server Retry-After is honored',()=>a.equal(P.supplierRetryDeadline(120,now),now+120000));
test('608.03 malformed retry values stay at minimum',()=>{for(const n of [NaN,Infinity,-1,null,'2'])a.equal(P.supplierRetryDeadline(n,now),now+10000);});
test('608.04 HTTP rate limit and transient outages can retry',()=>{for(const http of [0,429,502,503,504])a.ok(P.retrySupplierPage({state:'request_failed',http}));});
test('608.05 auth and request errors do not become retry loops',()=>{for(const http of [400,401,403,404,409,422])a.equal(P.retrySupplierPage({state:'request_failed',http}),false);});
test('608.06 normal catalog cap preserved',()=>{a.ok(P.catalogContinuation(batch(99)));a.equal(P.catalogContinuation(batch(100)),false);});
test('608.07 failed page at cap can be replaced within cap',()=>{const p=batch(100);p[99].retry_at=now;a.ok(P.catalogContinuation(p));});
test('608.08 no cursor means completed, no next request',()=>{a.equal(P.catalogContinuation([]),false);a.equal(P.catalogContinuation([{next:null,retry_at:now}]),false);});
test('608.09 direct fresh query cannot bypass previous retry delay',()=>a.match(ui,/if\(last\?\.retry_at&&Date.now\(\)<last.retry_at\)[^\n]+if\(!next\)catalog398=\[\]/));
test('608.10 both browse and product query use common backoff',()=>{a.match(ui,/supplierRetryDeadline\(page.retry_after\)/);a.match(ui,/supplierRetryDeadline\(Number\(e.retryAfter\)\|\|0,Date.now\(\),3500\)/);a.match(ui,/catalogNext398.disabled=!valid\|\|!review398\?\.catalogContinuation\(catalog398\)/);});
