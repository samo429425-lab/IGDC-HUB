'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const P=require('../distribution-center/procurement-review398-core'),ui=fs.readFileSync('distribution-center/archive60-ui.js','utf8'),f=state=>({state});
test('606.01 total unavailable is retryable',()=>a.equal(P.retrySupplierPage(f('unavailable')),true));
test('606.02 transport error is retryable',()=>a.equal(P.retrySupplierPage(f('request_failed')),true));
test('606.03 partial HTTP success with failed feed is retryable',()=>a.equal(P.retrySupplierPage({state:'review_only',feeds:[f('observed'),f('unavailable')]}),true));
test('606.04 completely observed valid batch advances',()=>a.equal(P.retrySupplierPage({state:'review_only',feeds:[f('observed')]}),false));
test('606.05 configuration hold is never automatically retried',()=>{for(const state of ['configuration_error','supplier_safety_configuration_error','feed_configuration_changed','supplier_risk_hold','not_configured'])a.equal(P.retrySupplierPage(f(state)),false);});
test('606.06 partial page kept and exact same offset resumed',()=>{a.match(ui,/next:partial\?offset:r.next\?\?null/);a.match(ui,/current.pages.filter\(p=>p.offset!==offset\)/);});
test('606.07 scan pauses instead of skipping failed supplier',()=>a.match(ui,/if\(partial\)\{draw371\(\);say\('[^']+'\);return \{attempted:count,blocked:true\}/));
test('606.08 catalog same cursor and previous snapshot retained',()=>{a.match(ui,/page=\{\.\.\.page,next:cursor,retry_at:review398.supplierRetryDeadline\(page.retry_after\)\}/);a.match(ui,/failedPrior\?catalog398.at\(-2\):catalog398.at\(-1\)/);});
test('606.09 retry replaces failed catalog page rather than duplicating',()=>a.match(ui,/else if\(failedPrior\)catalog398.pop\(\)/));
test('606.10 bounded pause prevents automatic repeat',async()=>{let calls=0;const r=await P.scan({load:async()=>{calls++;return {attempted:1,blocked:true};},pending:()=>2,active:()=>true,stopped:()=>false,wait:async()=>{throw Error('unexpected retry')}});a.equal(calls,1);a.equal(r.state,'paused_after_error');});
