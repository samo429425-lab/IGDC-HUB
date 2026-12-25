'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs');
const P=require('../netlify/functions/dcenter-product-pdf888')._test,D=require('../netlify/functions/lib/dcenter-direct888'),R=require('../distribution-center/research885-core');
const id='12345678-1234-4234-8234-123456789abc',id2='22345678-1234-4234-8234-123456789abc';
const sample=Buffer.from('%PDF-1.7\n1 0 obj\nendobj\n%%EOF\n'),encoded=sample.toString('base64');
const row={id,country:'KR',seller_id:'member',source_ref:'direct: personal item',status:'draft',revision:3,details:{direct_pool888:'latest',front_board178:'hidden'}};
const manager={role:'manager',country:'KR'},member={memberId:'member'};
const post=(b={})=>({httpMethod:'POST',body:JSON.stringify({id,revision:3,attachment_revision:null,name:'상품.pdf',data:encoded,...b})});
const get=(q={})=>({httpMethod:'GET',queryStringParameters:{id,...q}});
function sim(options={}){
 let p={...row,...options.row},meta=options.meta||null;const calls=[],files=new Map();if(meta)files.set(meta.object_path,sample);
 const request=async(path,method='GET',data)=>{calls.push([path,method]);const out=x=>({json:async()=>x,arrayBuffer:async()=>x});if(path.startsWith('/rest/v1/dcenter_products?'))return out(options.noProduct?[]:[p]);if(path.startsWith('/rest/v1/dcenter_product_pdf888?')){
  if(method==='GET')return out(meta?[meta]:[]);
  if(options.failWrite)throw Object.assign(Error('DB fail'),{statusCode:503});
  if(options.conflict)return out([]);
  if(method==='DELETE'){const old=meta;meta=null;return out(old?[old]:[]);}if(method==='POST'||method==='PATCH'){meta=data;if(options.ambiguous)throw Error('lost response');return out([meta]);}
 }
 if(path.startsWith('/storage/v1/object/')){const key=path.split('dcenter-product-pdfs/')[1];if(method==='POST'){if(options.failUpload)throw Error('storage fail');files.set(key,data);if(options.productChange)p={...p,revision:4};return out({});}if(method==='DELETE'){files.delete(key);return out({});}return out(files.get(key)||Buffer.from('bad'));}
 throw Error('unexpected '+path);};
 return {calls,files,meta:()=>meta,handle:e=>P.handle(e,{request,member:options.member||member,g:options.g||manager})};
}
test('886 valid PDF bytes',()=>a.deepEqual(P.pdf(encoded),sample));
for(const [i,v] of [null,undefined,1,'','%%%%','AA','YWJj','A===','!!!!',Buffer.from('hello world text').toString('base64'),Buffer.from('%PDF-1.7\nwithout end').toString('base64'),Buffer.from('%PDF-3.0\n12345%%EOF').toString('base64'),Buffer.from('%PDF-1.7\n'+'x'.repeat(2000000)+'%%EOF').toString('base64'),encoded+'=',encoded+'\n'].entries())test('886 invalid PDF '+i,()=>a.throws(()=>P.pdf(v)));
for(const v of ['상품.pdf','document.PDF','my file.pdf','카탈로그 1.pdf'])test('886 safe filename '+v,()=>a.equal(P.filename(v),v));
for(const [i,v] of [null,'','foo.jpg','../x.pdf','x\\z.pdf','x\n.pdf','x\x00.pdf','x'.repeat(151)+'.pdf'].entries())test('886 reject filename '+i,()=>a.throws(()=>P.filename(v)));
for(const v of ['../x.pdf',id2+'/'+id+'.pdf',id+'/'+id+'.jpg',id+'/x.pdf',id+'/'+id+'.pdf/'])test('886 reject object path '+v,()=>a.throws(()=>P.objectPath(id,v)));
test('886 object path valid',()=>a.equal(P.objectPath(id,id+'/'+id2+'.pdf'),id+'/'+id2+'.pdf'));
test('886 no attachment',async()=>a.deepEqual(JSON.parse((await sim().handle(get())).body),{pdf:null}));
test('886 upload private and download exact bytes',async()=>{const s=sim(),r=await s.handle(post());a.equal(r.statusCode,201);a.equal(s.meta().filename,'상품.pdf');const d=await s.handle(get({download:'1'}));a.equal(d.isBase64Encoded,true);a.equal(d.body,encoded);a.match(d.headers['Content-Disposition'],/^attachment/);a.equal(d.headers['Cache-Control'],'private,no-store');a.ok(!r.body.includes('object_path'));});
test('886 download absent',async()=>a.rejects(sim().handle(get({download:'1'})),{statusCode:404}));
for(const [name,opt,code] of [['foreign country',{g:{...manager,country:'US'}},404],['foreign seller',{g:{role:'seller',country:'KR'},member:{memberId:'other'}},404],['not direct',{row:{source_ref:'https://example.com/p'}},404],['archive linked',{row:{details:{archive_id:'x'}}},404],['not found',{noProduct:true},404],['approved',{row:{status:'approved'}},409],['pending',{row:{status:'pending'}},409]])test('886 access '+name,async()=>{const s=sim(opt);await a.rejects(s.handle(post()),{statusCode:code});a.ok(!s.calls.some(x=>x[0].startsWith('/storage/')));});
for(const [key,value] of [['id','wrong'],['revision',2],['attachment_revision',0],['data','invalid'],['name','foo.jpg']])test('886 invalid '+key,async()=>a.rejects(sim().handle(post({[key]:value}))));
for(const name of ['failWrite','conflict','productChange'])test('886 no orphan on known '+name,async()=>{const s=sim({[name]:true});await a.rejects(s.handle(post()));a.equal(s.files.size,0);});
test('886 DB response lost but commit confirmed',async()=>{const s=sim({ambiguous:true});a.equal((await s.handle(post())).statusCode,201);a.equal(s.files.size,1);});
test('886 storage failure never writes metadata',async()=>{const s=sim({failUpload:true});await a.rejects(s.handle(post()));a.equal(s.meta(),null);});
test('886 replacement removes prior object',async()=>{const old={product_id:id,object_path:id+'/'+id2+'.pdf',revision:0,byte_size:sample.length,filename:'old.pdf'};const s=sim({meta:old});await s.handle(post({attachment_revision:0}));a.equal(s.meta().revision,1);a.equal(s.files.size,1);a.ok(!s.files.has(old.object_path));});
test('887 direct creation starts latest without changing row ID',()=>a.deepEqual(D.create(row),row.details));
for(const p of ['latest','reserve','section'])test('887 pool '+p,()=>a.equal(D.pool({...row,details:{direct_pool888:p}}),p));
for(const v of [undefined,null,'bad','shown',''])test('887 legacy pool '+v,()=>a.equal(D.pool({...row,details:{direct_pool888:v}}),'legacy'));
for(const [name,r] of [['archive linked',{...row,details:{archive_id:'x'}}],['external',{...row,source_ref:'https://example.com'}],['none',null]])test('887 not direct '+name,()=>{a.equal(D.direct(r),false);a.equal(D.pool(r),null);});
for(const p of ['latest','reserve'])for(const status of ['draft','withdrawn'])test('887 move '+p+' '+status,()=>{const x=D.move(manager,{...row,status},{pool:p,confirmCountry:'KR'});a.equal(x.details.direct_pool888,p);a.equal(x.details.front_board178,'hidden');a.equal(x.id,undefined);});
for(const [name,g,r,b] of [['seller',{...manager,role:'seller'},row,{pool:'reserve',confirmCountry:'KR'}],['country',{...manager,country:'US'},row,{pool:'reserve',confirmCountry:'US'}],['approved',manager,{...row,status:'approved'},{pool:'reserve',confirmCountry:'KR'}],['pending',manager,{...row,status:'pending'},{pool:'reserve',confirmCountry:'KR'}],['invalid pool',manager,row,{pool:'section',confirmCountry:'KR'}],['scope mismatch',manager,row,{pool:'reserve',confirmCountry:'US'}]])test('887 reject move '+name,()=>a.throws(()=>D.move(g,r,b)));
for(const p of ['latest','reserve','section'])test('887 preserve '+p,()=>a.equal(D.preserve({...row,details:{direct_pool888:p}},{details:{direct_pool888:'forged',foo:1}}).details.direct_pool888,p));
test('887 prevent spoof on existing normal products',()=>a.equal(D.preserve({...row,source_ref:'https://example.com'},{details:{direct_pool888:'section'}}).details.direct_pool888,undefined));
test('887 stage uses same identifier and hidden',()=>{const out=D.stage(row,{section:'x',details:{front_board178:'hidden'}});a.equal(out.details.direct_pool888,'section');a.equal(out.details.front_board178,'hidden');a.equal(out.id,undefined);});
for(const p of ['latest','reserve','section','all'])test('887 filter '+p,()=>{const f={country:'eq.KR'};D.filter({direct_pool:p},f);a.equal(f.country,'eq.KR');a.equal(f.source_ref,'ilike.direct:*');a.equal(f['details->>'+D.KEY],p==='all'?undefined:'eq.'+p);});
for(const p of ['','bogus','eq.latest','latest,reserve'])test('887 invalid filter '+p,()=>a.throws(()=>D.filter({direct_pool:p},{})));
const identity='a'.repeat(64),other='b'.repeat(64);
test('887 checkpoint stable across refresh',()=>a.equal(R.checkpointKey(identity,'KR',false),R.checkpointKey(identity,'KR',false)));
for(const v of ['',null,'raw-token','A'.repeat(64),'x'.repeat(64)])test('887 reject unverified identity '+v,()=>a.equal(R.checkpointKey(v,'KR',false),null));
for(const country of ['US','JP','GB','DE'])test('887 country isolation '+country,()=>a.notEqual(R.checkpointKey(identity,country,false),R.checkpointKey(identity,'KR',false)));
test('887 account isolation',()=>a.notEqual(R.checkpointKey(identity,'KR',false),R.checkpointKey(other,'KR',false)));
test('887 HQ and center isolation',()=>a.notEqual(R.checkpointKey(identity,'KR',true),R.checkpointKey(identity,'KR',false)));
test('888 no raw auth token in checkpoint key',()=>a.ok(!R.checkpointKey(identity,'KR',false).includes('Bearer')));
test('888 auth refresh only preserves on refresh reason',()=>{const s=fs.readFileSync('distribution-center/collection105-ui.js','utf8');a.match(s,/e.detail\?\.reason!=='refresh'/);a.match(s,/DCenterResearchScope888/);a.match(s,/새 검색은 자동 실행하지 않습니다/);});
test('888 direct front matching guarded',()=>a.match(fs.readFileSync('netlify/functions/lib/distribution-center-front178.js','utf8'),/\['latest','reserve'\].includes\(row.details\?\.direct_pool888\)/));
test('888 direct PDF UI attaches after product commit and no duplicate',()=>{const s=fs.readFileSync('distribution-center/app.js','utf8');a.ok(s.indexOf('const saved=await api')<s.indexOf('DCenterPdf888.attach(saved'));a.match(s,/상품 원장 저장 완료 · PDF 첨부 실패/);});

test('886 explicit PDF detach permits protected product deletion later',async()=>{const s=sim();await s.handle(post());const r=await s.handle(post({action:'detach',attachment_revision:0,confirm:true}));a.equal(JSON.parse(r.body).storageRemoved,true);a.equal(s.meta(),null);a.equal(s.files.size,0);});
test('886 detach requires confirmation',async()=>{const s=sim();await s.handle(post());await a.rejects(s.handle(post({action:'detach',attachment_revision:0})),{statusCode:409});a.ok(s.meta());});
