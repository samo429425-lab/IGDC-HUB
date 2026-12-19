'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const P=require('../distribution-center/procurement-review398-core'),now=Date.parse('2026-12-19T00:00:00Z'),at=new Date(now).toISOString(),t=n=>new Date(now+n).toISOString(),m={read_only:true,benchmark:null,checked_at:at},deadline=rows=>P.nextMarketDeadline(rows,now),ui=fs.readFileSync('distribution-center/archive60-ui.js','utf8');
test('615.01 no market values no timer',()=>a.equal(deadline([]),null));
test('615.02 checked timestamp exact expiration boundary',()=>a.equal(deadline([m]),now+86400001));
test('615.03 lower displayed quote expiration earliest',()=>a.equal(deadline([{...m,offers:[{expires_at:t(500)}]}]),now+500));
test('615.04 approved quote ttl strict boundary',()=>a.equal(deadline([{...m,checkout_quotes:[{at}]}]),now+86400000));
test('615.05 approved explicit expiry selected',()=>a.equal(deadline([{...m,checkout_quotes:[{at,expires_at:t(10)}]}]),now+10));
test('615.06 direct page checked age expires independently',()=>a.equal(deadline([{...m,page_observations:[{checked_at:t(-86400000)}]}]),now+1));
test('615.07 old response no tight timer',()=>a.equal(deadline([{...m,checked_at:t(-86400001)}]),null));
test('615.08 unsafe report excluded',()=>a.equal(deadline([{...m,read_only:false}]),null));
test('615.09 single existing timer chooses earliest of supplier and market',()=>a.match(ui,/nextObservationDeadline\(candidates,now\),review398\?\.nextMarketDeadline\(marketResults,now\)/));
test('615.10 actual visible price grid refreshed, no extra search call',()=>{a.match(ui,/drawCatalog398\(\);refreshMarketGrid615\(\);refresh371\(\)/);a.match(ui,/refreshQuote\(row,tr\)/);});
