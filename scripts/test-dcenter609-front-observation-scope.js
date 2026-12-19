'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const ui=fs.readFileSync('distribution-center/front178-ui.js','utf8'),start=ui.indexOf('  function stockObservation('),end=ui.indexOf('  function observationText(',start),ctx={};vm.createContext(ctx);vm.runInContext(ui.slice(start,end),ctx);
const p={id:'a',country:'KR',section:'home|0',revision:1,source_ref:'https://supplier.example/item'},now=1000000,obs=ctx.stockObservation(p,'확인됨',now),label=(row=p,v=obs,t=now)=>ctx.stockObservationText(row,v,t);
test('609.01 current same-scope status retained',()=>a.match(label(),/확인됨/));
test('609.02 new ledger revision invalidates prior observation',()=>a.equal(label({...p,revision:2}),null));
test('609.03 changed source invalidates previous stock',()=>a.equal(label({...p,source_ref:'https://other/item'}),null));
test('609.04 country and section change invalidate status',()=>{a.equal(label({...p,country:'JP'}),null);a.equal(label({...p,section:'other|0'}),null);});
test('609.05 different product id cannot inherit status',()=>a.equal(label({...p,id:'b'}),null));
test('609.06 expired 10-min status not presented as live',()=>a.match(label(p,obs,now+600001),/만료/));
test('609.07 future observation not current',()=>a.match(label(p,obs,now-1),/만료/));
test('609.08 malformed source or revision cannot be stored',()=>{a.equal(ctx.stockObservation({...p,source_ref:''},'ok',now),null);a.equal(ctx.stockObservation({...p,revision:null},'ok',now),null);});
test('609.09 both public and registered cards use one scope filter',()=>a.equal((ui.match(/const observed=observationText\(p\)/g)||[]).length,2));
test('609.10 published-ledger duplicate IDs and revision validation',()=>{a.match(ui,/new Set\(products.map\(p=>String\(p\?\.id\|\|\'\'\).toLowerCase\(\)\)\).size===products.length/);a.match(ui,/Number.isSafeInteger\(p.revision\)&&p.revision>=0/);});
