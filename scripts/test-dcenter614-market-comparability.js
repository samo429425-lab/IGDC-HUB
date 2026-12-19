'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const B=require('../distribution-center/price300-batch'),P=require('../distribution-center/procurement-review398-core'),now=Date.parse('2026-12-19T00:00:00Z'),at=new Date(now).toISOString(),r={id:'x',revision:1,country:'KR',record:{source_url:'https://x/item',brand:'Test',model:'X1',title:'Test X1',capture_type:'structured_product'}},o={key:'coupang:123',price:1000,currency:'KRW',verified:false,checkout_total:null,identity:'brand_model_candidate_only',comparable:true},m={id:'x',revision:1,country:'KR',source:r.record.source_url,market:'coupang',read_only:true,benchmark:null,checked_at:at},query=(offers=[o],extra={})=>B.reviewRows(r,[{...m,offers,...extra}],now)[0];
test('614.01 exact explicitly comparable price retained',()=>a.equal(query().min,1000));
test('614.02 explicitly noncomparable index price stays similar only',()=>{const v=query([{...o,comparable:false}]);a.equal(v.min,null);a.equal(v.similar_min,1000);});
test('614.03 absent comparable flag not exact',()=>a.equal(query([{...o,comparable:undefined}]).min,null));
test('614.04 title-only cannot be promoted to exact',()=>a.equal(query([{...o,identity:'title_candidate_only'}]).min,null));
test('614.05 similar-only prices cannot set target baseline',()=>a.equal(B.typicalMarket([query([{...o,comparable:false}])]).display,null));
test('614.06 exact and noncomparable conflicting record withheld',()=>a.equal(query([o,{...o,comparable:false,price:1}]).min,null));
test('614.07 expired comparable price rejected',()=>a.equal(query([{...o,expires_at:at}]).min,null));
test('614.08 wrong revision rejected',()=>a.equal(query([o],{revision:2}).min,null));
test('614.09 no price from invalid currency',()=>a.equal(query([{...o,currency:'USD'}]).min,null));
test('614.10 price grid and procurement engine agree on false flag',()=>{const results=[{...m,offers:[{...o,comparable:false}]}];a.equal(P.market(r,results,now).display_min,null);a.equal(query(results[0].offers).min,null);});
