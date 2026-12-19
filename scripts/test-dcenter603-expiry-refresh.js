'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

const P=require('../distribution-center/procurement-review398-core'),now=Date.parse('2026-12-18T03:00:00Z'),at=new Date(now).toISOString(),x={observed_at:at},t=n=>new Date(now+n).toISOString(),deadline=rows=>P.nextObservationDeadline(rows,now),ui=fs.readFileSync('distribution-center/archive60-ui.js','utf8');
test('603.01 empty list does not schedule',()=>a.equal(deadline([]),null));
test('603.02 missing data does not schedule',()=>a.equal(deadline([null,{}]),null));
test('603.03 no expiry uses exact observation TTL',()=>a.equal(deadline([x]),now+86400001));
test('603.04 earliest supplier expiry preferred',()=>a.equal(deadline([x,{...x,price_valid_until:t(1000)}]),now+1000));
test('603.05 expired rows do not trigger tight loop',()=>a.equal(deadline([{...x,price_valid_until:t(0)}]),null));
test('603.06 malformed quote excluded',()=>a.equal(deadline([{...x,price_valid_until:'bad'}]),null));
test('603.07 stale obs excluded',()=>a.equal(deadline([{observed_at:t(-86400001)}]),null));
test('603.08 future observation excluded',()=>a.equal(deadline([{observed_at:t(1)}]),null));
test('603.09 callback checks current scope and does not request network',()=>{const body=ui.slice(ui.indexOf(' function scheduleExpiry603('),ui.indexOf(' function drawCatalog398('));a.match(body,/scope!==mark\|\|!active371\(\)/);a.doesNotMatch(body,/fetch\(|request\(/);});
test('603.10 close and background cancel scheduled update',()=>{a.match(ui,/function clear371\(\)\{[^\n]*clearTimeout\(expiryTimer603\)/);a.match(ui,/visibilitychange.*document.hidden.*clearTimeout\(expiryTimer603\)/);});
