'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const P=require('../distribution-center/procurement-review398-core'),hash='a'.repeat(64),feeds=Array.from({length:4},(_,i)=>({feed_key:String(i).repeat(64),state:'observed'})),p={state:'review_only',offset:0,total_feeds:5,feed_snapshot:hash,feeds,more:true,next:4},check=(v=p,offset=0,snapshot=hash)=>P.validSupplierBatch(v,offset,snapshot);
test('616.01 valid matching batch allowed',()=>a.ok(check()));
test('616.02 wrong response offset cannot advance',()=>a.equal(check({...p,offset:4}),false));
test('616.03 wrong cursor refused',()=>a.equal(check({...p,next:8}),false));
test('616.04 inconsistent more flag refused',()=>a.equal(check({...p,more:false}),false));
test('616.05 malformed feed snapshot refused',()=>a.equal(check({...p,feed_snapshot:'bad'}),false));
test('616.06 changed feed snapshot cannot silently merge',()=>a.equal(check({...p,feed_snapshot:'b'.repeat(64)}),false));
test('616.07 duplicate feed identity refused',()=>a.equal(check({...p,feeds:[feeds[0],feeds[0],feeds[2],feeds[3]]}),false));
test('616.08 missing feed row cannot count as coverage',()=>a.equal(check({...p,feeds:feeds.slice(0,3)}),false));
test('616.09 final partial batch and explicit config reset handled',()=>{a.ok(check({...p,offset:4,next:null,more:false,feeds:[feeds[0]]},4));a.ok(check({state:'feed_configuration_changed',offset:4,next:null,more:false,feed_snapshot:'b'.repeat(64)},4));});
test('616.10 UI validates response cursor before storing',()=>a.match(fs.readFileSync('distribution-center/archive60-ui.js','utf8'),/!review398\?\.validSupplierBatch\(r,offset,next\?current\?\.pages\?\.\[0\]\?\.feed_snapshot:null\)/));
