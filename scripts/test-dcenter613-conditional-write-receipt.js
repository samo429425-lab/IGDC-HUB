'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const F=require('../netlify/functions/lib/distribution-center-front178'),row={id:'x',country:'KR',seller_id:'a',revision:2,section:'a',status:'draft',details:{front_board178:'hidden'}},patch={section:'b',details:{front_board178:'hidden'}},p={...row,...patch,revision:3},check=(rows=[p],change=patch)=>F.confirmUpdate(rows,row,change);
test('613.01 exact updated row acknowledged',()=>a.equal(check(),p));
test('613.02 empty optimistic update fails as conflict',()=>a.throws(()=>check([]),{statusCode:409}));
test('613.03 malformed response is ambiguous',()=>a.throws(()=>check(null),{statusCode:503}));
test('613.04 duplicated response is ambiguous',()=>a.throws(()=>check([p,p]),{statusCode:503}));
test('613.05 identity scope not crossed',()=>{for(const v of [{id:'y'},{country:'JP'},{seller_id:'b'}])a.throws(()=>check([{...p,...v}]),{statusCode:503});});
test('613.06 version does not skip',()=>a.throws(()=>check([{...p,revision:4}]),{statusCode:503}));
test('613.07 destination and sale state verified',()=>{for(const v of [{section:'a'},{status:'approved'}])a.throws(()=>check([{...p,...v}]),{statusCode:503});});
test('613.08 expected stock and verification fields checked',()=>a.throws(()=>check([{...p,stock:2}],{...patch,stock:1}),{statusCode:503}));
test('613.09 front marker checked independently',()=>a.throws(()=>check([{...p,details:{front_board178:'shown'}}]),{statusCode:503}));
test('613.10 API guards PATCH returned representation while retaining conditional filters',()=>{const s=fs.readFileSync('netlify/functions/distribution-center-api.js','utf8');a.match(s,/Front178.confirmUpdate\(await db\('dcenter_products',filters,'PATCH'/);a.match(s,/revision:eq\(row.revision\),status:eq\(row.status\)/);});
