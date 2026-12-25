'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {stage}=require('./stage-public-build890.cjs'),{check}=require('./check-snapshot-health889.cjs');
test('889 snapshot health is read-only and checks eight required snapshots',()=>{const root=path.resolve(__dirname,'..'),first=check(root),second=check(root);a.equal(first.length,8);a.deepEqual(first,second);});
test('890 public stage includes verified scopes and excludes private source; invalid scope fails without replacing previous output',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'igdc890-'));try{
 const put=(p,v)=>{const f=path.join(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,v);};
 for(const p of ['index.html','_headers','_redirects','assets/js/client.js','netlify/functions/private.js','supabase/private.sql','server/private.js','package.json','data/private.json'])put(p,'fixture');
 const scoped='data/auto/KR/KR-11/distribution.snapshot.json',manifest='data/auto/ip-slot-manifest.json',bytes='{"verified":true}';put(scoped,bytes);
 const row={path:'/'+scoped,file:'distribution.snapshot.json',sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
 const doc={schema:'canonical-ip-slot-release-manifest-v1',canonicalReleaseId:'fixture',snapshots:[row]};put(manifest,JSON.stringify(doc));
 const {dir}=stage(root);for(const p of ['index.html','_headers','_redirects','assets/js/client.js',scoped,manifest])a.ok(fs.existsSync(path.join(dir,p)),p);
 for(const p of ['netlify','supabase','server','package.json','data/private.json'])a.equal(fs.existsSync(path.join(dir,p)),false,p);
 put(scoped,'corrupt');a.throws(()=>stage(root),/hash mismatch/);a.equal(fs.readFileSync(path.join(dir,scoped),'utf8'),bytes);
 put(manifest,JSON.stringify({...doc,snapshots:[{...row,path:'/data/auto/KR/../../private.json'}]}));a.throws(()=>stage(root),/Invalid public scope entry/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
