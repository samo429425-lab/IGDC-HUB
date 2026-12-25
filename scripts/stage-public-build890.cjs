'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ROOT=path.resolve(__dirname,'..');
const STATIC_DIRS=['admin','assets','CoreLogic','distribution-center','js','organic-search','templates','ar','bn','de','en','es','fa','fr','hi','hu','id','it','ja','ms','nl','pl','pt','ru','sv','sw','ta','th','tl','tr','uk','ur','uz','vi','zh','zht'];
const DATA_FILES=['affiliate-program-registry.v1.json','commerce-candidate-policy.v1.json','country-region-registry.v1.json','country-subdivision-registry.v1.json','distribution.snapshot.json','donation.snapshot.json','front.snapshot.json','ip-slot-policy.v1.json','media.snapshot.json','networkhub-snapshot.json','planetary-seed.json','psom.json','search-bank.snapshot.json','social.snapshot.json','socialnetwork-automap-v4.js','tour-snapshot.json','tour.snapshot.json'];
const ALLOWED_EXT=new Set(['.html','.js','.mjs','.css','.json','.xml','.txt','.svg','.png','.jpg','.jpeg','.webp','.ico','.gif','.woff','.woff2','.ttf','.zip','.pdf']);
const SCOPED_FILES=new Set(['front.snapshot.json','distribution.snapshot.json','networkhub-snapshot.json','tour-snapshot.json','social.snapshot.json']);
function sha(b){return crypto.createHash('sha256').update(b).digest('hex');}
function stage(root=ROOT){
 root=path.resolve(root); const target=path.join(root,'public-build'),temp=fs.mkdtempSync(path.join(root,'.public-build-'));
 let count=0;
 function copy(relative){
  const source=path.join(root,relative),dest=path.join(temp,relative),stat=fs.lstatSync(source);
  if(!fs.realpathSync(source).startsWith(fs.realpathSync(root)+path.sep))throw Error('Public path escapes root: '+relative);
  if(!stat.isFile()||stat.isSymbolicLink())throw Error('Unsafe public file: '+relative);
  fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(source,dest);count++;
 }
 function walk(relative){
  const source=path.join(root,relative);if(!fs.existsSync(source))return;
  for(const item of fs.readdirSync(source,{withFileTypes:true})){
   if(item.name.startsWith('.')||item.isSymbolicLink())continue;
   const rel=path.join(relative,item.name);
   if(item.isDirectory())walk(rel);
   else if(item.isFile()&&ALLOWED_EXT.has(path.extname(item.name).toLowerCase())&&(path.extname(item.name).toLowerCase()!=='.zip'||relative.split(path.sep).join('/')==='distribution-center/downloads'||relative==='templates'&&item.name==='templates.zip'))copy(rel);
  }
 }
 try{
  for(const item of fs.readdirSync(root,{withFileTypes:true})){
   if(!item.isFile())continue;
   if(/^(_headers|_redirects|robots\.txt|sitemap\.xml|indexnow-key\.txt|maru-media-player-update\.json)$/.test(item.name)||/\.(html|js|css|ico|png|svg|webp)$/.test(item.name))copy(item.name);
  }
  for(const dir of STATIC_DIRS)walk(dir);
  for(const name of DATA_FILES)if(fs.existsSync(path.join(root,'data',name)))copy('data/'+name);
  const manifest='data/auto/ip-slot-manifest.json';
  if(fs.existsSync(path.join(root,manifest))){
   const doc=JSON.parse(fs.readFileSync(path.join(root,manifest),'utf8'));
   if(doc.schema!=='canonical-ip-slot-release-manifest-v1'||!doc.canonicalReleaseId||!Array.isArray(doc.snapshots))throw Error('Invalid public scope manifest');
   const seen=new Set();
   for(const row of doc.snapshots){
    const rel=String(row.path||'').replace(/^\//,'');
    if(!/^data\/auto\/[A-Z]{2}\/(?:[A-Za-z0-9_-]+\/)?[a-z0-9.-]+\.json$/.test(rel)||!SCOPED_FILES.has(row.file)||path.basename(rel)!==row.file||seen.has(rel))throw Error('Invalid public scope entry: '+rel);
    if(sha(fs.readFileSync(path.join(root,rel)))!==row.sha256)throw Error('Public scope hash mismatch: '+rel);
    seen.add(rel);copy(rel);
   }
   copy(manifest);
  }
  if(!fs.existsSync(path.join(temp,'index.html'))||!fs.existsSync(path.join(temp,'_redirects'))||!fs.existsSync(path.join(temp,'_headers')))throw Error('Public entry files missing');
  fs.rmSync(target,{recursive:true,force:true});fs.renameSync(temp,target);
  console.log('IGDC public-build stage: '+count+' public files; server sources excluded');
  return {count,dir:target};
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
if(require.main===module)stage();
module.exports={stage};
