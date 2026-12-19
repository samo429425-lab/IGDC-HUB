'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const P=require('../distribution-center/procurement-review398-core'),now=Date.parse('2026-12-18T03:00:00Z'),at=new Date(now).toISOString(),row={id:'a',country:'KR',revision:1,record:{source_url:'https://x/item'}},c={supplier:'Test',title:'Model',model:'A100',source:'https://x/item',identity:'model_candidate',cost:5000,shipping:1000,stock:5,moq:1,currency:'KRW',stock_country:'KR',dispatch_country:'KR',domestic_state:'reported_domestic',payment_mode:'postpay',observed_at:at,verified:false,eligible_for_sale:false},p={id:'a',country:'KR',revision:1,read_only:true,publish_allowed:false,order_allowed:false,payment_allowed:false,state:'review_only'};
const read=(candidate=c,t=now)=>P.assess(row,[{...p,candidates:[candidate]}],[],{},t).candidates[0];
test('602.01 same observation clock accepts current data',()=>a.ok(P.supplierObservationActive(c,now)));
test('602.02 stale by a millisecond excluded',()=>a.equal(P.supplierObservationActive(c,now+86400001),false));
test('602.03 missing observed_at excluded',()=>a.equal(P.supplierObservationActive({...c,observed_at:null},now),false));
test('602.04 future observation excluded',()=>a.equal(P.supplierObservationActive(c,now-1),false));
test('602.05 exact TTL boundary preserved',()=>a.ok(P.supplierObservationActive(c,now+86400000)));
test('602.06 stale single unit has no current total',()=>{const x=read(c,now+86400001);a.equal(x.quote_active,false);a.equal(x.landed_cost,null);});
test('602.07 expiration with fresh observation excluded',()=>a.equal(read({...c,price_valid_until:at}).landed_cost,null));
test('602.08 stale prepay cannot show current payable amount',()=>{const x=read({...c,payment_mode:'prepay'},now+86400001);a.equal(x.funding_review.minimum_reported_upfront,null);a.equal(x.bulk_quote,null);});
test('602.09 current quote still reflects actual shipping',()=>a.equal(read().landed_cost,6000));
test('602.10 UI shares the core check',()=>a.match(fs.readFileSync('distribution-center/archive60-ui.js','utf8'),/return review398\?\.supplierObservationActive\(c,now\)===true/));
