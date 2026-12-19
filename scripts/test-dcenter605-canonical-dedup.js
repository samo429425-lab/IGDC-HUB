'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const P=require('../distribution-center/procurement-review398-core'),now=Date.parse('2026-12-18T03:00:00Z'),at=new Date(now).toISOString(),hash='a'.repeat(64),sig='b'.repeat(64),row={id:'a',country:'KR',revision:1,record:{source_url:'https://x/item'}},c={supplier:'Test',title:'Model',model:'A100',source:'https://x/item',offer_hash:hash,identity:'model_candidate',cost:5000,shipping:1000,stock:5,moq:1,currency:'KRW',stock_country:'KR',dispatch_country:'KR',domestic_state:'reported_domestic',payment_mode:'postpay',observed_at:at,verified:false,eligible_for_sale:false},p=(candidates,offset=0,extra={})=>({id:'a',country:'KR',revision:1,offset,read_only:true,publish_allowed:false,order_allowed:false,payment_allowed:false,state:'review_only',candidates,offer_evidence:[{key:hash,signature:sig}],...extra}),read=pages=>P.assess(row,pages,[],{},now);
test('605.01 exact canonical duplicate counted once',()=>a.equal(read([p([c]),p([c],4)]).candidates.length,1));
test('605.02 title aliases sharing raw proof do not double count',()=>a.equal(read([p([c]),p([{...c,title:'Model alias'}],4)]).candidates.length,1));
test('605.03 same hash with changed price is held',()=>{const x=read([p([c]),p([{...c,cost:1}],4)]);a.equal(x.candidates[0].state,'conflicting_supplier_offer');a.equal(x.lowest_observed.all,null);});
test('605.04 conflicting currency held',()=>a.equal(read([p([c]),p([{...c,currency:'USD'}],4)]).lowest_observed.all,null));
test('605.05 conflicting supplier held',()=>a.equal(read([p([c]),p([{...c,supplier:'Other'}],4)]).lowest_observed.all,null));
test('605.06 conflicting source held',()=>a.equal(read([p([c]),p([{...c,source:'https://other/item'}],4)]).lowest_observed.all,null));
test('605.07 missing explicit raw proof holds candidate',()=>a.equal(read([p([c],0,{offer_evidence:[]})]).candidates[0].state,'conflicting_supplier_offer'));
test('605.08 null raw signature holds candidate',()=>a.equal(read([p([c],0,{offer_evidence:[{key:hash,signature:null}]})]).lowest_observed.all,null));
test('605.09 legacy page without proof preserved review-only',()=>a.equal(read([p([c],0,{offer_evidence:undefined})]).lowest_observed.all.landed_cost,6000));
test('605.10 distinct canonical offers remain separate',()=>{const h='c'.repeat(64);const x=read([p([c]),p([{...c,offer_hash:h}],4,{offer_evidence:[{key:h,signature:sig}]})]);a.equal(x.candidates.length,2);a.equal(x.lowest_observed.all.verified,false);});
