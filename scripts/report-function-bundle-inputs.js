'use strict';
// Report actual post-build sizes of files matched by the legacy broad include.
// This is NOT the size of the Netlify ZIP: dependency bundling may add files.
// Read-only; do not remove files or modify release/approval decisions.
const fs=require('node:fs');
const path=require('node:path');
const excluded=new Set([
  'netlify/functions/data/commerce-candidate-review-queue.v1.json',
  'netlify/functions/data/commerce-candidate-staging.audit.v1.json',
  'netlify/functions/data/search-bank.upstream.snapshot.json',
  'netlify/functions/search-bank.upstream.snapshot.json'
]);
function inspect(root){
  const files=[];
  function walk(dir){
    for(const ent of fs.readdirSync(dir,{withFileTypes:true})){
      const p=path.join(dir,ent.name);
      if(ent.isDirectory())walk(p);
      else if(ent.isFile())files.push({path:path.relative(root,p).split(path.sep).join('/'),bytes:fs.statSync(p).size});
    }
  }
  walk(path.join(root,'netlify','functions'));
  const mirror=path.join(root,'data','search-bank.snapshot.json');
  if(fs.existsSync(mirror))files.push({path:'data/search-bank.snapshot.json',bytes:fs.statSync(mirror).size});
  const kept=files.filter(f=>!excluded.has(f.path));
  const omitted=files.filter(f=>excluded.has(f.path));
  const total=xs=>xs.reduce((n,f)=>n+f.bytes,0);
  const rank=xs=>xs.slice().sort((a,b)=>b.bytes-a.bytes||a.path.localeCompare(b.path));
  return {schema:'igdc-function-bundle-input-size-v1',estimateOnly:true,originalExplicitBytes:total(files),remainingExplicitBytes:total(kept),excludedBytes:total(omitted),excludedFiles:rank(omitted),largestRemaining:rank(kept).slice(0,12),warning:total(kept)>=200000000?'explicit_files_alone_approach_function_limit':null};
}
if(require.main===module){
  try{console.log('IGDC_FUNCTION_BUNDLE_INPUT_SIZE '+JSON.stringify(inspect(path.resolve(__dirname,'..'))));}
  catch(e){console.warn('IGDC_FUNCTION_BUNDLE_INPUT_SIZE_UNAVAILABLE '+String(e.code||e.name||'unknown'));}
}
module.exports={inspect};
