'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const P=require('../distribution-center/procurement-review398-core'),ui=fs.readFileSync('distribution-center/archive60-ui.js','utf8');
const row={id:'a',revision:1,country:'KR',record:{source_url:'https://a.example/item'}},page={id:'a',revision:1,country:'KR',research_mode:'zero',read_only:true,publish_allowed:false,order_allowed:false,payment_allowed:false},e={id:'a',revision:1,source:row.record.source_url,pages:[page]};
const check=(entries=[e],rows=[row],country='KR',mode='zero')=>P.scopedEntries(entries,rows,country,mode);
test('601.01 current row retained',()=>a.deepEqual(check(),[e]));
test('601.02 changed revision discarded',()=>a.deepEqual(check([e],[{...row,revision:2}]),[]));
test('601.03 source changed discarded',()=>a.deepEqual(check([e],[{...row,record:{source_url:'https://b.example/item'}}]),[]));
test('601.04 linked item discarded',()=>a.deepEqual(check([e],[{...row,registration:{state:'linked'}}]),[]));
test('601.05 pinned item discarded',()=>a.deepEqual(check([e],[{...row,pinned:true}]),[]));
test('601.06 country and research modes rejected',()=>{a.deepEqual(check([e],[row],'JP'),[]);a.deepEqual(check([e],[row],'KR','prepay'),[]);});
test('601.07 identity holds discarded',()=>{for(const k of ['identity_review','variant_conflict'])a.deepEqual(check([e],[{...row,record:{...row.record,[k]:true}}]),[]);});
test('601.08 invalid page permissions discarded',()=>a.deepEqual(check([{...e,pages:[{...page,publish_allowed:true}]}]),[]));
test('601.09 failure entry remains diagnostic only',()=>a.deepEqual(check([{...e,pages:[{...page,research_mode:undefined,state:'request_failed'}]}]).length,1));
test('601.10 draw, review, JSON share same scope and expanded state',()=>{a.match(ui,/for\(const r of scopedDomestic601\(\)\)/);a.match(ui,/for\(const entry of scopedDomestic601\(\)\)/);a.match(ui,/const products=scopedDomestic601\(\)/);a.match(ui,/part.open=expanded.has\(r.id\)/);});
