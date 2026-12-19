'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const ui=fs.readFileSync('distribution-center/front178-ui.js','utf8'),i=ui.indexOf('  function validFrontRows('),j=ui.indexOf('  async function loadRows(',i),ctx={UUID:/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i};vm.createContext(ctx);vm.runInContext(ui.slice(i,j),ctx);
const m={country:'KR',key:'section'},p={id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',country:'KR',section:'section',revision:1},check=(products=[p],ids=null,country='KR')=>ctx.validFrontRows({country,products},m,ids);
test('619.01 valid registered row accepted',()=>a.ok(check()));
test('619.02 duplicate ID rejected',()=>a.equal(check([p,p]),false));
test('619.03 casing cannot evade duplicate check',()=>a.equal(check([p,{...p,id:p.id.toUpperCase()}]),false));
test('619.04 wrong country or row scope rejected',()=>{a.equal(check([p],null,'JP'),false);a.equal(check([{...p,country:'JP'}]),false);});
test('619.05 section mismatch rejected',()=>a.equal(check([{...p,section:'other'}]),false));
test('619.06 invalid UUID or revision rejected',()=>{for(const v of [{id:'x'},{revision:-1},{revision:null}])a.equal(check([{...p,...v}]),false);});
test('619.07 unsolicited selected or published row rejected',()=>a.equal(check([p],['bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb']),false));
test('619.08 response cannot exceed requested count',()=>a.equal(check([p,{...p,id:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'}],[p.id]),false));
test('619.09 all three views share same scope receipt guard',()=>{a.match(ui,/validFrontRows\(d,m\)/);a.match(ui,/validFrontRows\(d,m,batch\)/);a.match(ui,/validFrontRows\(d,mark,batch\)/);});
test('619.10 final asset versions are aligned, no new public scripts',()=>{const h=fs.readFileSync('distribution-center/index.html','utf8'),f=fs.readFileSync('distribution-center/product.html','utf8');for(const name of ['archive63-core','price300-batch','procurement-review398-core','archive60-ui','front178-ui']){a.ok(h.includes(name+'.js?v='+(name==='front178-ui'?'632':name==='archive60-ui'?'632':'619')));a.ok(!f.includes(name+'.js'));}});
