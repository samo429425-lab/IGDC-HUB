'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const I=require('../netlify/functions/lib/distribution-center-intelligence413'),R=require('../netlify/functions/lib/distribution-center-readiness436'),h={providers:{domeme:'configured_not_tested'},approved_feed_pages:3,retail_quote_pages:1,retail_site_count:0,rank_evidence_count:0},s=x=>R.assess(x,null,null).checks.find(c=>c.id==='supply'),env={DCENTER_PUBLIC_SUPPLIER_DIRECTORY:'{',SECRET:'never-display'};
test('618.01 bad safety configuration explicitly reported by health',()=>a.equal(I.health({env}).supplier_safety_config_state,'configuration_error'));
test('618.02 empty config is only valid unverified',()=>a.equal(I.health({env:{}}).supplier_safety_config_state,'valid_unverified'));
test('618.03 safety error takes precedence over configured supply API',()=>a.equal(s({...h,supplier_safety_config_state:'configuration_error'}).reason,'supplier_safety_configuration_error'));
test('618.04 safety error action required not operational readiness',()=>a.equal(s({...h,supplier_safety_config_state:'configuration_error'}).state,'action_required'));
test('618.05 valid safety shape not verified trade',()=>a.equal(s({...h,supplier_safety_config_state:'valid_unverified'}).state,'configured_unverified'));
test('618.06 ordinary feed configuration failure retained',()=>a.equal(s({...h,approved_feed_state:'configuration_error'}).reason,'feed_configuration_error'));
test('618.07 unknown health remains unknown',()=>a.equal(s(null).state,'unknown'));
test('618.08 aggregate summary keeps safety state',()=>a.equal(R.summarize({...h,supplier_safety_config_state:'configuration_error'},null,null).states.supplier_safety,'configuration_error'));
test('618.09 no credentials or claim of live verification',()=>{const x=I.health({env});a.equal(x.live_test,false);a.ok(!JSON.stringify(x).includes('never-display'));});
test('618.10 existing readiness panel explains correction',()=>a.match(fs.readFileSync('distribution-center/archive60-ui.js','utf8'),/supplier_safety_configuration_error:'공급처 안전성 설정 오류를 바로잡으세요/));
