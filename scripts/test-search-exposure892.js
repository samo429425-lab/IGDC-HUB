'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const B=require('./build-search-exposure-registry'),M=require('../netlify/functions/lib/market-sale-scope.v1');
const root=path.resolve(__dirname,'..'),release='fixture-892',policy='fixture-policy';
function card(id='good',opts={}){
 const time=new Date(Date.now()-(opts.stale?100:0)*86400000).toISOString();
 const evidence={verified:true,evidenceUrl:'https://merchant.example-shop.com/policy'};
 const record={country:'KR',regions:[],nationwide:true,active:true,verifiedAt:time,shipping:evidence,returns:evidence,support:evidence,sellerResponsibility:{verified:true,legalEntity:'Fixture Merchant',supportUrl:'https://merchant.example-shop.com/support'}};
 const out=M.materialize({id,title:'Fixture verified running shoe',externalProductUrl:'https://merchant.example-shop.com/products/'+id,canonicalPublication:{status:'published',releaseId:release,candidateId:id,mappingDigest:'fixture'},commerceCandidatePublication:true,frontMatched:true,price:10000,currency:'KRW'},record,'NATIONWIDE');
 out.placement={page:'distribution',country:'KR',region:'NATIONWIDE',section:'shoes'};
 out.ipSlot={required:true,marketCountry:'KR',marketRegion:'NATIONWIDE',marketEvidenceDigest:out.marketScope.marketEvidenceDigest};
 return out;
}
function fixture(t,cards){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'igdc-892-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const put=(rel,doc)=>{const file=path.join(dir,rel);fs.mkdirSync(path.dirname(file),{recursive:true});const bytes=Buffer.from(JSON.stringify(doc));fs.writeFileSync(file,bytes);return crypto.createHash('sha256').update(bytes).digest('hex');};
 const rel='data/auto/KR/distribution.snapshot.json';
 const digest=put(rel,{meta:{regionalBrokerageSnapshot:true,targetMarket:'KR',targetRegion:null,canonicalReleaseId:release},pages:{distribution:{sections:{shoes:{slots:cards}}}}});
 const manifest={schema:'canonical-ip-slot-release-manifest-v1',canonicalReleaseId:release,ipSlotPolicyDigest:policy,snapshots:[{page:'distribution',country:'KR',region:null,file:'distribution.snapshot.json',path:'/'+rel,sha256:digest}]};
 put('data/auto/ip-slot-manifest.json',manifest);
 return {dir,put,manifest,rel};
}
test('892 real projection accepts only fresh released, scoped products and feeds the actual runtime status endpoint',async t=>{
 const good=card(),sample={...card('sample'),sample:true},held={...card('held'),status:'held'},stale=card('stale',{stale:true}),invalid={...card('invalid'),externalProductUrl:'https://example.com/demo'};
 const f=fixture(t,[good,sample,held,stale,invalid]);
 const doc=B.projectManifest(f.manifest,f.dir);
 a.equal(doc.itemCount,1);a.equal(doc.items[0].id,'good');a.equal(doc.scannedCardCount,5);
 a.deepEqual(doc.projectionDiagnosis,{state:'VERIFIED_PRODUCTS_READY',rejectionCounts:{NOT_PUBLIC_OR_SAMPLE:2,MARKET_EVIDENCE_STALE:1,SELLER_URL_MISSING_OR_INVALID:1}});
 f.put('netlify/functions/data/search-exposure.public.json',doc);
 const endpoint=path.join(root,'netlify/functions/search-exposure-status.js');
 const res=JSON.parse(execFileSync(process.execPath,['-e','require('+JSON.stringify(endpoint)+').handler().then(r=>console.log(r.body))'],{cwd:f.dir,encoding:'utf8'}));
 a.equal(res.commerce,1);a.equal(res.publicProjectionDiagnostics.state,'VERIFIED_PRODUCTS_READY');a.equal(res.publicProjectionDiagnostics.eligibleItemCount,1);a.equal(res.publicProjectionDiagnostics.rejectionCounts.MARKET_EVIDENCE_STALE,1);
});
test('892 explicit zero reasons, never promotes stale or sample cards',t=>{
 const f=fixture(t,[{...card('sample'),sample:true},card('stale',{stale:true})]);
 const doc=B.projectManifest(f.manifest,f.dir);a.equal(doc.itemCount,0);a.equal(doc.projectionDiagnosis.state,'ALL_CARDS_REJECTED');
 a.equal(doc.projectionDiagnosis.rejectionCounts.MARKET_EVIDENCE_STALE,1);
 a.equal(B.projectManifest({...f.manifest,snapshots:[]},f.dir).projectionDiagnosis.state,'NO_ELIGIBLE_SCOPED_SNAPSHOTS');
});
test('892 rejects corrupted artifact and colliding seller identity',t=>{
 const bad={...card('good'),externalProductUrl:'https://merchant.example-shop.com/other'};
 const f=fixture(t,[card(),bad]);
 const doc=B.projectManifest(f.manifest,f.dir);a.equal(doc.itemCount,0);a.equal(doc.conflictedProductCount,1);a.equal(doc.projectionDiagnosis.state,'ALL_PUBLISHED_IDS_CONFLICTED');
 f.put(f.rel,{changed:true});a.throws(()=>B.projectManifest(f.manifest,f.dir),/SCOPED_HASH_MISMATCH/);
});
test('892 diagnostics detect empty checkout without inventing data and can distinguish mismatched manifest',t=>{
 const f=fixture(t,[card()]);
 const doc=B.projectManifest(f.manifest,f.dir);f.put('netlify/functions/data/search-exposure.public.json',doc);
 f.put('data/auto/ip-slot-manifest.json',{...f.manifest,canonicalReleaseId:'wrong'});
 const endpoint=path.join(root,'netlify/functions/search-exposure-status.js');
 const run=()=>JSON.parse(execFileSync(process.execPath,['-e','require('+JSON.stringify(endpoint)+').handler().then(r=>console.log(r.body))'],{cwd:f.dir,encoding:'utf8'}));
 const mismatch=run();a.equal(mismatch.commerce,0);a.equal(mismatch.publicProjectionDiagnostics.state,'MANIFEST_MISMATCH');
 fs.rmSync(path.join(f.dir,'data/auto/ip-slot-manifest.json'));
 f.put('netlify/functions/data/search-exposure.public.json',{schema:doc.schema,source:'no-canonical-ip-manifest',items:[],itemCount:0});
 const empty=run();a.equal(empty.commerce,0);a.equal(empty.publicProjectionDiagnostics.state,'NO_CANONICAL_MANIFEST');
});
test('892 legacy scheduled workflow only performs read-only validation and never deploys',()=>{
 const workflow=fs.readFileSync(path.join(root,'.github/workflows/ai-refresh.yml'),'utf8');
 a.match(workflow,/contents: read/);a.match(workflow,/persist-credentials: false/);a.match(workflow,/run: node scripts\/check-snapshot-health889\.cjs/);
 a.doesNotMatch(workflow,/node (?:scripts\/)?ai_refresh\.js|git push|NETLIFY_BUILD_HOOK|contents: write/);
 a.deepEqual(require('./check-snapshot-health889.cjs').check().length,8);
});
