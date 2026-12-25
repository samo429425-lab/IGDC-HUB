'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const auth=fs.readFileSync(path.join(root,'distribution-center/auth-loader.js'),'utf8');
const hq=fs.readFileSync(path.join(root,'assets/js/admin-commerce-country-control.js'),'utf8');
const start=hq.indexOf('  function hqLedgerAccess245()');
const end=hq.indexOf('  function hqLedgerView236(',start);
assert.ok(start>=0&&end>start);
const bridgeCode=hq.slice(start,end);
async function harness({kind='hq',bridge,origin='https://igdc.example',parentOrigin=origin}={}){
  const child={DCenterLocal:false,addEventListener(){}};
  const parentDocument={
    documentElement:{getAttribute:()=> 'allowed'},
    getElementById:id=>(kind==='hq'&&id==='hq-center-ledger-frame236'||kind==='main'&&id==='mainFrame')?{contentWindow:child}:null,
    addEventListener(){},removeEventListener(){}
  };
  child.parent={document:parentDocument,location:{origin:parentOrigin,pathname:'/commerce-country-control.html'},IGDCMemberAuth:{getIdToken:()=> 'general-member-token'}};
  if(bridge!==undefined)child.parent.IGDCHqLedgerToken245=bridge;
  let standaloneLoads=0;
  const document={dispatchEvent(){},createElement:()=>({}),head:{append(el){standaloneLoads++;el.onload();}}};
  vm.runInNewContext(auth,{window:child,location:{origin},document,Event:class{}});
  await child.DCenterAuthReady;
  return {child,standaloneLoads};
}
function parentBridge(){
  const frameWindow={},state={country:'KR',token:'session-token',current:'session-token',allowed:true,verified:true,open:true,scope:'KR|NATIONWIDE',scopeToken:'session-token'};
  const window={};
  const document={documentElement:{getAttribute:()=>state.allowed?'allowed':'denied'}};
  const bridge=new Function('window','document','state','frameWindow',`
    const $=()=>({contentWindow:frameWindow});
    const country=c=>['KR','JP'].includes(c);
    const currentHqToken=()=>state.current;
    const verifiedHqSession=()=>state.verified;
    const acceptedSession={};
    let selectedCountry,acceptedToken,hqCenterView236,hqCenterScope236,hqCenterToken236;
    ${bridgeCode}
    return caller=>{({country:selectedCountry,token:acceptedToken,open:hqCenterView236,scope:hqCenterScope236,scopeToken:hqCenterToken236}=state);return window.IGDCHqLedgerToken245(caller);};
  `)(window,document,state,frameWindow);
  return {bridge,state,frameWindow};
}

test('HQ child receives token only via scoped parent bridge',async()=>{
  const h=await harness({bridge:child=>child===h.child?'scoped-token':null});
  assert.equal(h.child.IGDCMemberAuth.getIdToken(),'scoped-token');
  assert.equal(h.standaloneLoads,0);
});
test('missing HQ bridge must not fall back to unrestricted parent membership token',async()=>{
  const h=await harness();
  assert.equal(h.child.IGDCMemberAuth.getIdToken(),null);
  assert.equal(h.standaloneLoads,0);
});
test('revoked or throwing HQ bridge returns null',async()=>{
  for(const bridge of [()=>null,()=>{throw Error('stale frame');}]){
    const h=await harness({bridge});assert.equal(h.child.IGDCMemberAuth.getIdToken(),null);
  }
});
test('regular mainFrame membership bridge and independent login are preserved',async()=>{
  const h=await harness({kind:'main'});assert.equal(h.child.IGDCMemberAuth.getIdToken(),'general-member-token');
  const independent=await harness({kind:'standalone'});assert.equal(independent.standaloneLoads,1);
  const crossOrigin=await harness({parentOrigin:'https://other.example'});assert.equal(crossOrigin.standaloneLoads,1);
});
test('actual HQ parent scope gate rejects other frame, country switch and unverified session',()=>{
  const {bridge,state,frameWindow}=parentBridge();
  assert.equal(bridge(frameWindow),'session-token');assert.equal(bridge({}),null);
  for(const patch of [{country:'JP'},{country:'KP'},{allowed:false},{verified:false},{open:false},{scopeToken:'old'},{current:'new'}]){
    const backup={...state};Object.assign(state,patch);assert.equal(bridge(frameWindow),null,JSON.stringify(patch));Object.assign(state,backup);
  }
  assert.equal(bridge(frameWindow),'session-token');
});
test('HQ embed cache version is updated without altering original view/source switch',()=>{
  const html=fs.readFileSync(path.join(root,'distribution-center/index.html'),'utf8');
  const scope=fs.readFileSync(path.join(root,'distribution-center/scope-ui.js'),'utf8');
  assert.match(html,/auth-loader\.js\?v=581/);
  assert.match(hq,/new URLSearchParams\(\{manage_country:selectedCountry,lang:'ko',admin_embed:'728'\}\)/);assert.match(hq,/var src='\/distribution-center\/index\.html\?'\+q/);assert.match(hq,/frame\.src=src/);
  assert.match(scope,/embeddedHQ&&\(d\.country!==requested\|\|d\.headquarters!==true\)/);
  assert.match(scope,/window\.DCenterCountryHeader=.*X-DCenter-Country/);
});
