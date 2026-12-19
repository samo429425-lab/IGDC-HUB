'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const P=require('../distribution-center/procurement-review398-core'),now=Date.parse('2026-12-18T03:00:00Z'),plan={fulfillment:1000,other:1000,shipping:0,fee:5,margin:10,discount:0,tax:'standard'},c={cost:50000,shipping:1000};
const est=(p=plan,r={sourcing:{fee_bps:500}},m=100000)=>P.estimate(p,c,m,now,r);
test('604.01 zero discount still requires strict advantage',()=>a.equal(P.comparisonCeiling(100000,0),99999));
test('604.02 percent discount respected without repeat',()=>a.equal(est({...plan,discount:5}).market_ceiling,95000));
test('604.03 equal stored fee allowed',()=>a.ok(est()));
test('604.04 higher saved fee prevents falsely competitive quote',()=>a.equal(est(plan,{sourcing:{fee_bps:1000}}),null));
test('604.05 lower saved fee also rejected until reconciled',()=>a.equal(est(plan,{sourcing:{fee_bps:300}}),null));
test('604.06 fee absent maintains older review-only scope',()=>a.ok(est(plan,{})));
test('604.07 invalid ceiling rejected',()=>a.equal(est(plan,{},1),null));
test('604.08 100 percent discount cannot produce sale',()=>a.equal(est({...plan,discount:100}),null));
test('604.09 no hidden change to plan',()=>{const before=JSON.stringify(plan);est();a.equal(JSON.stringify(plan),before);});
test('604.10 direct decision and both candidate paths share cost guard',()=>{const s=fs.readFileSync('distribution-center/procurement-review398-core.js','utf8');a.match(s,/if\(!feeMatches\(p,row\)\)return hold\('fee_mismatch'\)/);a.equal((s.match(/estimate\(plan,a,out.market.comparison_total,now,row\)/g)||[]).length,2);});
