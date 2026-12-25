'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),path=require('path');
const s=fs.readFileSync('distribution-center/collection105-ui.js','utf8');
test('common result entry model preserves route, source category, observed state, selection and save eligibility',()=>{
 const start=s.indexOf(' let targetView750=null;'),end=s.indexOf('let targetState=null;',start);
 const scope={country:'KR',search:'KR',token:'same',epoch:1},savedKeys=new Set(),ctx={window:{DCenterScopeTokenMatches:()=>true},savedKeys,selection:new Set(),results:[],page626:0,busy:false,batch:null,combined681:false,mark:scope,scope:()=>({...scope}),same681:x=>x?.token===scope.token&&x.country===scope.country,valid:()=>true,archiveRow:()=>true,researchSelectable643:()=>true,render:()=>{},cap:{recordKey:r=>r.source_url}};
 vm.createContext(ctx);
 vm.runInContext(s.slice(start,end)+'\nthis.start750=()=>targetView750={scope:scope(),entries:new Map(),states:[]};this.receive=receive750;this.rows=targetRows750;this.entries=entries750;this.picked=targetSelected750;',ctx);
 ctx.start750();
 const packet=(group,route,id,condition='pass')=>({target:{title:'제품 '+id,group},route,state:'ok',context:{...scope,group},rows:[{row:{key:id,title:id,record:{source_url:'https://vendor.test/'+id}},product:{title:id,group,internal_save_eligible:true},condition:{state:condition}}]});
 ctx.receive(packet('beauty','api','one'));ctx.receive(packet('fashion','browser','two'));ctx.receive(packet('beauty','browser','one'));ctx.receive(packet('food','api','excluded','excluded'));
 a.equal(ctx.rows().length,4);
 for(const r of ctx.rows())ctx.picked.add(r.key);
 const out=ctx.entries().entries;
 a.equal(out.filter(x=>x.product.selected).length,3);a.equal(out.filter(x=>x.product.selected&&x.eligible).length,2);
 a.equal(out.find(x=>x.row.key==='two').origin.group,'fashion');
 a.equal(out.find(x=>x.row.key==='excluded').eligible,false);
 savedKeys.add('one');a.equal(ctx.entries().entries.filter(x=>x.product.selected).length,1);
 scope.country='US';a.equal(ctx.rows(),null);
});
test('general and file use common supplier engines, legacy result renderer bypassed, no duplicate foreground collection',()=>{
 const t=fs.readFileSync('distribution-center/target-research681-ui.js','utf8');
 a.match(s,/generalRun681[\s\S]*?await run\(false\)[\s\S]*?await beginBatch\(\)/);
 a.match(s,/async function targeted681[\s\S]*?await run\(false\)[\s\S]*?await beginBatch\(\)/);
 a.match(s,/batchSend\('start',\{automatic:true/);
 a.match(s,/receive750\(p\);emit\(p\)/);
 a.match(s,/commonResults:true,onComplete/);
 a.match(t,/if\(commonResults\)return/);
 a.match(s,/if\(targetRows750\(\)\)return entries750\(\)/);
 a.match(s,/if\(targetRows750\(\)\)\{const a=entries750\(\);if\(a\)return saveWork633/);
 a.match(s,/if\(targetRows750\(\)\).*?entries750/);
});
function extFixture(granted){
 const data={},tabs=new Map([[1,{id:1,windowId:1,active:true}]]),creates=[],focuses=[],closed=[];let next=2;
 const chrome={runtime:{getURL:p=>'chrome-extension://fixture/'+p},permissions:{contains:async()=>granted},storage:{session:{get:async k=>k===null?data:{[k]:data[k]},set:async p=>Object.assign(data,p),remove:async k=>delete data[k]}},tabs:{create:async o=>{creates.push(o);const t={...o,id:next++};if(t.active)for(const v of tabs.values())v.active=false;tabs.set(t.id,t);return t;},get:async id=>{if(!tabs.has(id))throw Error('gone');return tabs.get(id);},onRemoved:{addListener(){}}}};
 const ctx={chrome,URL,Date,JSON,queue:Promise.resolve(),admin:u=>u==='https://igdcglobal.com/distribution-center/index.html',target:u=>u?.startsWith('https://')?u:'',focus:async id=>{focuses.push(id);for(const v of tabs.values())v.active=v.id===id;},close:async id=>{closed.push(id);tabs.delete(id);}};
 vm.createContext(ctx);vm.runInContext(require('./read-browser-archive889.cjs').read('batch-worker.js')+'\nthis.task=batchTask',ctx);
 const id='12345678-1234-1234-1234-123456789012',sender={url:'https://igdcglobal.com/distribution-center/index.html',tab:{id:1,windowId:1},frameId:2};
 return {data,creates,focuses,closed,tabs,grant:()=>granted=true,request:(action,extra={},from=sender)=>ctx.task({action:'batch_'+action,id,...extra},from),sender,collector:()=>({url:'chrome-extension://fixture/batch.html?id='+id,tab:{id:2}})};
}
test('approved origins use inactive collector, same scope, normal acknowledgement and no forced focus',async()=>{
 const f=extFixture(true);await f.request('start',{automatic:true,group:'beauty',jobs:[{index:0,url:'https://vendor.com/search'}]});
 a.equal(f.creates[0].active,false);a.equal((await f.request('get',{},f.collector())).automatic,true);
 await f.request('approved',{},f.collector());a.equal(f.focuses.length,0);const extension=await f.request('extend',{index:0,links:['https://vendor.com/search?page=2']},f.collector());a.equal(extension.added.length,0);a.equal(extension.jobs_count,1);
 await a.rejects(f.request('open',{index:0,url:'https://other.com/p'},f.collector()),/외부/);
 await f.request('open',{index:0,url:'https://vendor.com/p'},f.collector());a.equal(f.creates[1].active,false);
 const packets=[{index:0,packet:{management_group:'beauty',page_url:'https://vendor.com/search',records:[{title:'제품'}]}}];
 await f.request('finish',{packets},f.collector());a.equal((await f.request('poll')).finished,true);
 await a.rejects(f.request('ack',{receipt:{submitted:0}}),/수량/);
 await f.request('ack',{receipt:{submitted:1}});a.equal(f.focuses.length,0);a.equal(Object.keys(f.data).length,0);
});
test('missing permission requests approval only, no unauthorized source open, returns to admin on approval',async()=>{
 const f=extFixture(false);await f.request('start',{automatic:true,group:'beauty',jobs:[{index:0,url:'https://vendor.com/search'}]});
 a.equal(f.creates[0].active,true);a.equal((await f.request('poll')).stage,'permission');
 await a.rejects(f.request('approved',{},f.collector()),/미승인/);
 await a.rejects(f.request('open',{index:0,url:'https://vendor.com/p'},f.collector()),/미승인/);
 f.grant();await f.request('approved',{},f.collector());a.deepEqual(f.focuses,[1]);a.equal((await f.request('poll')).stage,'scanning');
 await a.rejects(f.request('poll',{}, {...f.sender,frameId:3}),/다른 관리자/);
});
test('automatic approval executes real scan/detail/send callbacks in order and selects candidate set',async()=>{
 const src=require('./read-browser-archive889.cjs').read('batch.js');
 const calls=[],rows=[{key:'one'},{key:'two'}],permit={},detail={onclick:async()=>calls.push('details')},send={onclick:async()=>{calls.push('send');ctx.delivered=true;}};
 const ctx={rows,jobs:[{}],windowEnd:0,stopped:false,delivered:false,key:x=>x.key,selected:new Set(),document:{body:{classList:{add(){}}}},$:id=>({permit,detail,send})[id],msg:async action=>calls.push(action),runScan:async()=>calls.push('scan'),status:()=>{},record:()=>{},save:async()=>{}};
 vm.createContext(ctx);vm.runInContext(src.slice(src.indexOf('async function automaticRun()'),src.indexOf('(async()=>{try{const r=await msg(\'get\')'))+'\nthis.run=automaticRun;',ctx);
 await ctx.run();a.deepEqual(calls,['approved','scan','details','send']);a.equal(permit.checked,true);a.deepEqual([...ctx.selected],['one','two']);
});
