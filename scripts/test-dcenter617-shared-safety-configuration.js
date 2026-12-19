'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const D=require('../netlify/functions/lib/distribution-center-supplier406'),H=require('../netlify/functions/lib/distribution-center-domestic371'),I=require('../netlify/functions/lib/distribution-center-intelligence413'),X=require('../netlify/functions/lib/distribution-center-public-index586'),record={country:'KR',name:'Test',website:'https://supplier.example.net/',due_diligence:{adverse_findings:true}},env=(rows)=>({DCENTER_PUBLIC_SUPPLIER_DIRECTORY:JSON.stringify(rows)}),valid=rows=>D.safetyConfigValid(env(rows));
test('617.01 well-scoped adverse record is valid hold input',()=>a.ok(valid([record])));
test('617.02 missing company identity cannot look clean',()=>a.equal(valid([{...record,name:''}]),false));
test('617.03 missing website cannot evade hold',()=>a.equal(valid([{...record,website:null}]),false));
test('617.04 malformed country cannot evade hold',()=>a.equal(valid([{...record,country:null}]),false));
test('617.05 valid foreign separate record does not poison KR',()=>a.ok(valid([{...record,country:'JP'}])));
test('617.06 incomplete ordinary contact remains pending',()=>a.ok(valid([{name:'Test'}])));
test('617.07 HQ and country use exact shared check',()=>a.equal(H.safetyConfigValid(env([{...record,website:'bad'}])),false));
test('617.08 directory marks malformed adverse scope configuration error',()=>a.equal(D.directory('',{env:env([{...record,website:'bad'}])}).state,'configuration_error'));
test('617.09 HQ ledger holds without accessing DB',async()=>{let calls=0;const r=await I.ledger({}, {env:env([{...record,name:''}]),store:{request:()=>{calls++;throw Error('unexpected');}}});a.equal(r.state,'supplier_safety_configuration_error');a.equal(calls,0);a.equal(r.rows.length,0);});
test('617.10 independently invoked public search holds before search call',async()=>{let calls=0;const r=await X.read({}, {}, {env:{...env([{...record,website:'bad'}]),DCENTER_PUBLIC_INDEX_DISCOVERY_ENABLED:'true'},search:()=>{calls++;throw Error('unexpected');}});a.equal(r.state,'supplier_safety_configuration_error');a.equal(calls,0);});
