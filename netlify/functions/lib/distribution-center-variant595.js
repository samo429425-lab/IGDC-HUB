'use strict';
// Explicit package/option claims only. Unreported variants are never verified.
const norm=v=>typeof v==='string'?v.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '):'';
function modelClaims(r){return new Set([r?.model,r?.details?.model,r?.details?.mpn].map(norm).filter(Boolean));}
function pack(title){
 const s=norm(title),matches=new Set();
 for(const m of s.matchAll(/(?:^|[^\p{L}\p{N}])\d+(?:\.\d+)?\s*(?:ml|l|mg|g|kg|개입|개|입|팩|병|매)\s*(?:[x×*])\s*(\d{1,5})(?![\d.\p{L}])/giu)){
  const n=Number(m[1]);if(Number.isSafeInteger(n)&&n>0)matches.add(n);
 }
 return matches.size===1?[...matches][0]:null;
}
function optionSet(r,k){return new Set([r?.[k],r?.details?.[k]].map(norm).filter(Boolean));}
function conflict(a,b){
 const x=modelClaims(a),y=modelClaims(b);
 if(x.size>1||y.size>1)return true;
 // Compare explicit structured options in the same representation only.
 for(const k of ['size','color','colour','variant']){
  const l=optionSet(a,k),r=optionSet(b,k);if(l.size>1||r.size>1)return true;
  if(l.size===1&&r.size===1&&[...l][0]!==[...r][0])return true;
 }
 const l=pack(a?.title),r=pack(b?.title);return l!==null&&r!==null&&l!==r;
}
function facts(r){return [[...modelClaims(r)].sort(),...['size','color','colour','variant'].map(k=>[...optionSet(r,k)].sort()),pack(r?.title)];}
module.exports={modelClaims,pack,conflict,facts};
