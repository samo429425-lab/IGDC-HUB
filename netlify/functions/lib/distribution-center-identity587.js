'use strict';
// GS1 identifiers identify variants, not a family. Never silently choose
// the first of conflicting assertions; malformed explicit GTINs need review.
const R=require('../../../distribution-center/research-core');
function inspect(record){
 const r=record||{},d=r.details||{},c=r.catalog155||{};
 const seen=new Set();let malformed=false;
 for(const raw of [r.gtin,d.gtin,d.barcode,c.gtin]){
  if(raw===undefined||raw===null||raw==='')continue;
  if(typeof raw!=='string'){malformed=true;continue;}
  const g=R.gtin(raw.trim());if(!g){malformed=true;continue;}seen.add(g);
 }
 return {gtin:seen.size===1&&!malformed?[...seen][0]:'',state:malformed?'malformed_gtin':seen.size>1?'conflicting_gtin':seen.size===1?'consistent_gtin':'not_reported'};
}
function conflict(a,b){const x=inspect(a),y=inspect(b);return ['malformed_gtin','conflicting_gtin'].includes(x.state)||['malformed_gtin','conflicting_gtin'].includes(y.state)||!!(x.gtin&&y.gtin&&x.gtin!==y.gtin);}
module.exports={inspect,conflict};
