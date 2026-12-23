'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('assets/js/admin-commerce-country-control.js','utf8');
const html=fs.readFileSync('distribution-center/index.html','utf8');
const phase=fs.readFileSync('distribution-center/phase66-ui.js','utf8');
function harness(){
 const elements={},storage=new Map(),frames=[];let allowed=true,member='owner-1',token='t1';
 function node(id){const n={id,attrs:{},childNodes:[],style:{},parentNode:null,hidden:false,open:false,isConnected:true,setAttribute(k,v){this.attrs[k]=v;},getAttribute(k){return k==='src'?this.src:this.attrs[k];},addEventListener(){},replaceChildren(){for(const c of this.childNodes){c.parentNode=null;c.isConnected=false;if(c.id)delete elements[c.id];}this.childNodes=[];},append(c){if(c.parentNode)c.parentNode.childNodes=c.parentNode.childNodes.filter(x=>x!==c);c.parentNode=this;c.isConnected=true;this.childNodes.push(c);if(c.id)elements[c.id]=c;if(c.id==='hq-center-ledger-frame236')frames.push(c.src);},prepend(c){this.append(c);},querySelector(){return board;}};if(id)elements[id]=n;return n;}
 const top=node('hq-ledger-switch236'),board=node(),mount=node('hq-ledger-frame236');top.append(mount);
 for(const id of ['hq-ledger-hq236','hq-ledger-center236','hq-target681','hq-ledger-status236','productCandidatePanel','excludedLedgerPanel','hq-research-native728'])node(id);
 const main=node(),ctx={window:{},document:{querySelector:()=>main,createElement:()=>node()},$:k=>elements[k],URLSearchParams,sessionStorage:{setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k)},hqLedgerAccess245:()=>allowed,hqLedgerCountry245:()=>['KR','JP'].includes(ctx.selectedCountry),hqLedgerScope245:()=>ctx.selectedCountry+'|NATIONWIDE',scopeKey:()=>ctx.selectedCountry+'|'+ctx.selectedSubdivision,fitCenterFrame716(){},confirm:()=>true,PRODUCT_SECTION_MAP:{home_1:true},selectedCountry:'KR',selectedSubdivision:'NATIONWIDE',acceptedToken:token,acceptedSession:{session:{memberId:member}},hqCenterView236:false,hqCenterScope236:'',hqCenterToken236:'',hqResearch691:false,shared725:null};
 vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('  var hqViewChoice726='),source.indexOf('  // HQ worksheet')),ctx);
 ctx.wireHqLedger236();
 return {ctx,elements,frames,storage,allow(v){allowed=v;},account(m,t){member=m;token=t;ctx.acceptedToken=t;ctx.acceptedSession={session:{memberId:m}};},mount,top,board};
}
test('726 actual country button remains selected across repeated background renders; no duplicate frame loads',()=>{
 const h=harness();h.elements['hq-ledger-center236'].onclick();a.equal(h.frames.length,1);
 for(let i=0;i<20;i++)h.ctx.syncHqLedger236();
 a.equal(h.frames.length,1);a.equal(h.elements['hq-ledger-center236'].attrs['aria-pressed'],'true');a.equal(h.mount.hidden,false);a.equal(h.elements['hq-research-native728'].hidden,true);a.equal(h.elements['productCandidatePanel'].hidden,false);
 h.ctx.selectedCountry='JP';h.ctx.syncHqLedger236();a.equal(h.frames.length,2);a.match(h.frames[1],/manage_country=JP/);a.equal(h.elements['hq-ledger-center236'].attrs['aria-pressed'],'true');
});
test('726 token rotation reconnects once; denial removes private frame; same verified member restores; other account cannot restore previous preference',()=>{
 const h=harness();h.elements['hq-ledger-center236'].onclick();h.allow(false);h.ctx.hqLedgerView236(false);a.equal(h.mount.childNodes.length,0);a.equal(h.mount.hidden,true);
 h.account('owner-1','t2');h.allow(true);h.ctx.syncHqLedger236();a.equal(h.frames.length,2);a.equal(h.ctx.hqCenterToken236,'t2');
 h.allow(false);h.ctx.hqLedgerView236(false);h.account('owner-2','t3');h.allow(true);h.ctx.syncHqLedger236();a.equal(h.mount.childNodes.length,0);a.equal(h.elements['hq-ledger-hq236'].attrs['aria-pressed'],'true');
});
test('726 section handoff opens exact URL once, normal center reuses one mount and removes handoff only on intentional tab change',()=>{
 const h=harness();h.elements['hq-ledger-center236'].onclick();h.ctx.shared725={scope:'KR|NATIONWIDE',key:'home_1',chosen:['hq','center']};h.ctx.hqLedgerView236(true,false);a.equal(h.frames.length,2);a.match(h.frames[1],/section725=home_1/);a.equal(h.mount.parentNode,h.board);
 h.ctx.syncHqLedger236();a.equal(h.frames.length,2);h.elements['hq-ledger-center236'].onclick();a.equal(h.frames.length,3);a.doesNotMatch(h.frames[2],/section725/);a.equal(h.mount.parentNode,h.top);
 h.elements['hq-target681'].onclick();a.match(h.frames[3],/hq_research=1/);h.ctx.syncHqLedger236();a.equal(h.frames.length,4);h.elements['hq-target681'].onclick();a.equal(h.mount.hidden,false);a.equal(h.frames.length,4);h.elements['hq-ledger-hq236'].onclick();a.equal(h.mount.hidden,true);
});
test('726 initial embedded route respects mode; AI opens research, normal center no forced placement, focused handoff not overridden',()=>{
 const start=phase.indexOf("if(window.DCenterEmbeddedHQ236===true&&!active)queueMicrotask"),end=phase.indexOf("});document.addEventListener('dcenter:revoked'",start);
 const part=phase.slice(start,end);
 for(const [search,expected] of [['?admin_embed=727&hq_research=1',['country-tools']],['?admin_embed=727',[]],['?admin_embed=728',['country-tools']],['?admin_embed=728&section725=home_1',[]],['?admin_embed=727&section725=home_1',[]],['?admin_embed=727&pool725=latest',[]],['',['dc178-placement-panel']]]){
  const out=[];vm.runInNewContext(part,{window:{DCenterEmbeddedHQ236:true,DCenterFrontAccess:{headquarters:true}},active:null,w:{hidden:false},queueMicrotask:f=>f(),URLSearchParams,location:{search},show:x=>out.push(x)});a.deepEqual(out,expected);
 }
});
test('726 embedded body and controls use contrasting dark text; embedded height is based on intrinsic content, never child viewport',()=>{
 a.match(html,/body\{background:#192e32;color:#e7f0ef\}/);a.match(html,/#notice,html\[data-integrated-admin716=true\] #ops-status\{background:#314b50;color:#f2f6f6/);a.match(html,/#scope-country option\{color:#243242;background:#dce6e3/);a.match(html,/body\{background:#292b40;color:#ebedf7\}/);const f=source.slice(source.indexOf('function fitCenterFrame716'),source.indexOf('// Scope-bound read-only'));a.match(f,/observer.observe\(content\)/);a.match(f,/content.getBoundingClientRect\(\).height/);a.doesNotMatch(f,/scrollHeight|documentElement.clientHeight|contentWindow.innerHeight/);a.match(f,/observer\?\.disconnect\(\)/);
});
test('727 HQ AI title remains exact and its view excludes unrelated national archive/front tools',()=>{
 a.match(source,/target681.textContent='본사 일반·지정 상품 AI 리서치'/);
 a.match(phase,/heading.textContent=hqResearch\?'본사 일반·지정 상품 AI 리서치':'국가별 유통센터 상품 원장'/);
 a.match(phase,/if\(hqResearch&&g.id!=='collection'\)box.hidden=true/);
 a.match(phase,/if\(hqResearch&&g.id==='collection'\)tools.hidden=true/);
 a.match(phase,/if\(hqResearch\)entry.hidden=true/);
});
