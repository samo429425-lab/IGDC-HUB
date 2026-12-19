'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const A=require('../distribution-center/archive63-core'),p={id:'x',country:'KR',section:'a',revision:3,details:{front_board178:'hidden'}},b={id:'x',revision:2,section:'a',action:'front_stage'},v={product:p,country:'KR',frontResult:'staged',publicSnapshotConfirmed:false},check=(r=v,body=b)=>A.verifyPlacement(r,body,'KR');
test('612.01 valid staged response verifies',()=>a.equal(check(),p));
test('612.02 wrong ID rejected',()=>a.throws(()=>check({...v,product:{...p,id:'y'}})));
test('612.03 wrong country rejected',()=>a.throws(()=>check({...v,product:{...p,country:'JP'}})));
test('612.04 stale or skipped version rejected',()=>{for(const revision of [2,4])a.throws(()=>check({...v,product:{...p,revision}}));});
test('612.05 wrong destination rejected',()=>a.throws(()=>check({...v,product:{...p,section:'b'}})));
test('612.06 publication claim not accepted as storage receipt',()=>a.throws(()=>check({...v,publicSnapshotConfirmed:true})));
test('612.07 matching request alone is not a public release',()=>{const q={...p,details:{front_board178:'shown'}};a.equal(check({...v,product:q,frontResult:'ready_source_approval_required'},{...b,action:'front_match'}),q);});
test('612.08 incorrect hidden/shown marker rejected',()=>a.throws(()=>check({...v,product:{...p,details:{front_board178:'shown'}}})));
test('612.09 status and stock result verified',()=>{a.ok(check({...p,status:'draft'},{...b,action:'status',status:'draft'}));a.throws(()=>check({...p,stock:1},{...b,action:'stock',stock:2}));});
test('612.10 bulk and single mutation verify before marking saved',()=>{const u=fs.readFileSync('distribution-center/front178-ui.js','utf8');a.match(u,/verifyPlacement\(response,payload,m.country\);sectionTotals.delete/);a.match(u,/verifyPlacement\(d,payload,m.country\);selectedProducts.delete/);});
