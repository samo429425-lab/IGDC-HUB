'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const P=require('../distribution-center/price253-core'),ui=fs.readFileSync('distribution-center/front178-ui.js','utf8'),start=ui.indexOf('  function supplierRecord610('),end=ui.indexOf('  async function observe(',start),ctx={window:{DCenterPrice253:P}};vm.createContext(ctx);vm.runInContext(ui.slice(start,end),ctx);
const now=Date.parse('2026-12-18T03:00:00Z'),at=new Date(now).toISOString(),p={id:'a',country:'KR',section:'x',revision:1,source_ref:'https://domeme.domeggook.com/s/12345',brand:'Test',model:'A100'},q=ctx.provider(p),o={id:'12345',provider:'domeme',brand:'Test',model:'A100',url:p.source_ref,observed_at:at,active:true,stock:5,currency:'KRW'},d={country:'KR',status:'observed',offer:o},review=(row=p,data=d,time=now)=>ctx.frontSupplierStatus(row,q,data,time);
test('610.01 uses existing exact provider and ID route',()=>{a.equal(q.provider,'domeme');a.equal(q.id,'12345');a.equal(q.name,'distribution-center-wholesale-detail');});
test('610.02 valid live response is recognized',()=>a.equal(review().kind,'live'));
test('610.03 wrong provider or supplier product ID rejected',()=>{for(const v of [{provider:'domeggook'},{id:'99999'}])a.equal(review(p,{...d,offer:{...o,...v}}).kind,'unknown');});
test('610.04 wrong brand/model or supplier page rejected',()=>{for(const v of [{brand:'Other'},{model:'B200'},{url:'https://domeme.domeggook.com/s/999'}])a.equal(review(p,{...d,offer:{...o,...v}}).kind,'unknown');});
test('610.05 old or future timestamp never reported as live',()=>{a.equal(review(p,d,now+600001).kind,'unknown');a.equal(review(p,d,now-1).kind,'unknown');});
test('610.06 ambiguous option totals do not count as variant stock',()=>{a.equal(review({...p,details:{variants:[{sku:'1'}]}}).kind,'unknown');a.equal(review(p,{...d,offer:{...o,options:[{},{}]}}).kind,'unknown');});
test('610.07 actual unavailable and out-of-stock states retained',()=>{a.equal(review(p,{...d,offer:{...o,active:false}}).kind,'stopped');a.equal(review(p,{...d,offer:{...o,stock:0}}).kind,'out');});
test('610.08 sandbox, wrong country and unknown provider blocked',()=>{a.equal(review(p,{...d,sandbox:true}).kind,'unknown');a.equal(review(p,{...d,country:'JP'}).kind,'unknown');a.equal(ctx.provider({...p,source_ref:'https://evil.example/s/12345'}),null);});
test('610.09 ownerclan shared source validation rejects repeated identifiers',()=>{const raw='https://www.ownerclan.com/V2/product/view.php?selfcode=WABCD';a.equal(ctx.provider({...p,source_ref:raw}).provider,'ownerclan');a.equal(ctx.provider({...p,source_ref:raw+'&selfcode=WZZZZ'}),null);});
test('610.10 owner, country, section guard and cache revision preserved',()=>{a.match(ui,/!window\.DCenterResearchManager773\|\|!q\|\|m.country!=='KR'\|\|p.country!==m.country\|\|p.section!==m.key/);a.match(fs.readFileSync('distribution-center/index.html','utf8'),/front178-ui.js\?v=(?:610|619|630|631|632)/);});
