'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const hq=fs.readFileSync('assets/js/admin-commerce-country-control.js','utf8'),flow=fs.readFileSync('distribution-center/workflow218.js','utf8'),candidate=fs.readFileSync('distribution-center/candidate205-ui.js','utf8');
test('778 HQ external dropdown directly follows established review action, including unassigned and latest; no duplicate selectors',()=>{
 a.match(hq,/선택 상품 판매 채널 검토 자료<\/button>'\+\(key==='latest_research'\?'':channelSelect773\(\)\)/);
 a.match(hq,/data-hq680="channel681">선택 상품 판매 채널 검토 자료<\/button>'\+channelSelect773\(\)/);
 a.equal((hq.match(/function channelSelect773\(/g)||[]).length,1);
 a.match(hq,/var priceToolbar=hqGroupToolbar243\(key,kind\)/);
});
test('779 all selected sources use existing official portal, never mutate ledger, invalid scope/selection blocked',()=>{
 const calls=[],selected=[{kind:'registered',candidate:{id:'p1'}}],panel={getAttribute:k=>k==='data-product-group'?'unassigned':'candidate',querySelector:()=>({value:ctx.channel})};
 const ctx={channel:'쿠팡',selectedCountry:'KR',hqMarketScope680:()=>({}),hqMarketActive680:()=>ctx.active,hqWriteReady243:()=>ctx.active,hqSelectedRows243:()=>selected.map(x=>x.candidate),hqEligible243:r=>r.length>0,latestResearchSelectedEntries:()=>selected,active:true,show(){},window:{open:(...args)=>calls.push(args),DCenterHandoff674:{hqProduct:x=>x.candidate},DCenterReview632:{},DCenter103Group:{}}};
 vm.createContext(ctx);vm.runInContext(hq.slice(hq.indexOf('  var sellerPortals774='),hq.indexOf('  function productGroupDetails(')),ctx);
 for(const [name,url] of Object.entries({'쿠팡':'https://wing.coupang.com/','당근':'https://business.daangn.com/','G마켓':'https://www.esmplus.com/','옥션':'https://www.esmplus.com/'})){ctx.channel=name;ctx.openChannel774(panel);a.deepEqual(calls.at(-1),[url,'_blank','noopener,noreferrer']);}
 a.equal(selected.length,1);a.equal(calls.length,4);ctx.active=false;ctx.openChannel774(panel);ctx.active=true;ctx.selectedCountry='US';ctx.openChannel774(panel);ctx.selectedCountry='KR';ctx.channel='기타';ctx.openChannel774(panel);a.equal(calls.length,4);
 const actual= hq.slice(hq.indexOf('  function openChannel774('),hq.indexOf('  function productGroupDetails('));a.doesNotMatch(actual,/fetch\(|board_move|delete|front_match|\.splice\(/);
});
test('780 country latest/reserve and staged mount original sales workflow; explicit seller draft gate remains',()=>{
 a.match(candidate,/s\.workflow=window\.DCenter218\?\.mount/);a.match(candidate,/openPool725\(pool\)/);a.match(flow,/root\.open\(portals\[channel\],'_blank','noopener,noreferrer'\)/);a.match(flow,/root\.DCenter108Mount\(x,ref/);
 const direct=flow.slice(flow.indexOf("const a=btn(channel+' 상품 등록 화면 열기'"),flow.indexOf("a.dataset.portal774"));a.doesNotMatch(direct,/call\(|board_move|delete|stage\(/);
 const backend=fs.readFileSync('netlify/functions/distribution-center-market-control.js','utf8');a.match(backend,/q.confirm!==true/);a.match(backend,/C\.sellerActive\(g0,'KR'\)/);a.match(backend,/seller_id:'eq.'\+m.memberId/);
});
