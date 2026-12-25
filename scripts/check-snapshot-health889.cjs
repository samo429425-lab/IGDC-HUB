'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const names=['search-bank.snapshot.json','front.snapshot.json','distribution.snapshot.json','networkhub-snapshot.json','tour-snapshot.json','social.snapshot.json','media.snapshot.json','donation.snapshot.json'];
function check(dir=root){
 const summary=[];
 for(const name of names){
  const file=path.join(dir,'data',name),bytes=fs.readFileSync(file),doc=JSON.parse(bytes);
  if(!doc||typeof doc!=='object'||Array.isArray(doc))throw Error('Invalid snapshot: '+name);
  if(name==='search-bank.snapshot.json'&&!Array.isArray(doc.items))throw Error('SearchBank items missing');
  summary.push({name,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
 }
 return summary;
}
if(require.main===module)console.log(JSON.stringify({mode:'read-only',snapshots:check()}));
module.exports={check};
