'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const F=require('../netlify/functions/lib/distribution-center-front178'),C=require('../netlify/functions/lib/distribution-center-core'),section=C.sections[0].id,other=C.sections[1].id,row={id:'abc',country:'KR',revision:2,status:'draft',section,details:{front_board178:'shown'},seller_id:'a'},g={country:'KR',role:'manager'},body={id:'abc',action:'front_stage',revision:2,section:other,confirmCountry:'KR'},db=()=>{throw Error('unexpected DB write')},run=(b=body,r=row,grant=g)=>F.plan({db,g:grant,row:r,b,routerEnabled:false});
test('611.01 valid stage remains hidden until approval',async()=>{const v=await run();a.equal(v.patch.section,other);a.equal(v.patch.details.front_board178,'hidden');});
test('611.02 foreign country refused even for stage',async()=>a.rejects(run({...body,confirmCountry:'JP'}),{statusCode:400}));
test('611.03 missing confirmation refused',async()=>a.rejects(run({...body,confirmCountry:undefined}),{statusCode:400}));
test('611.04 wrong product id refused',async()=>a.rejects(run({...body,id:'other'}),{statusCode:409}));
test('611.05 stale version refused',async()=>a.rejects(run({...body,revision:1}),{statusCode:409}));
test('611.06 invalid revision refused',async()=>a.rejects(run({...body,revision:'2'}),{statusCode:409}));
test('611.07 country grant mismatch refused',async()=>a.rejects(run(body,{...row,country:'JP'}),{statusCode:409}));
test('611.08 seller cannot place via manager flow',async()=>a.rejects(run(body,row,{...g,role:'seller'}),{statusCode:403}));
test('611.09 approved product cannot be moved while selling',async()=>a.rejects(run(body,{...row,status:'approved'}),{statusCode:409}));
test('611.10 moving section invalidates old verification',async()=>{const v=await run();a.equal(v.patch.verification_status,'unverified');a.equal(v.patch.verification_note,'');});
