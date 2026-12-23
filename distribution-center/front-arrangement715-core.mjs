// Presentation only. Canonical candidate/assignment identity remains immutable.
export const CAP=200;
const HQ=/^country_product_[a-z0-9_-]{1,100}$/i;
const CENTER=/^center:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validId(id){return typeof id==='string'&&((id.startsWith('country_product_')&&HQ.test(id))||(id.startsWith('center:')&&CENTER.test(id)));}
export function origin(id){return validId(id)?id.startsWith('center:')?'center':'hq':'';}
export function policyMode(p,k){return p?.mixedSections?.includes(k)?'mixed':p?.mode==='center'||p?.centerSections?.includes(k)?'center':'hq';}
export function candidateKey(row){return row?.centerSource===true&&CENTER.test(row.id)?row.id:HQ.test(row?.canonicalPublication?.candidateId||'')?row.canonicalPublication.candidateId:validId(row?.id)?row.id:'';}
export function arrange(hq,center,mode,manual){
 const rows=[],seen=new Set(),add=(r)=>{const id=candidateKey(r);if(!id||seen.has(id.toLowerCase())||mode!=='mixed'&&origin(id)!==mode)return;seen.add(id.toLowerCase());rows.push({...r,arrangementId715:id});};
 // Keep the native eligibility/ranking of each source. No invented cross-source profit score.
 if(mode==='mixed'){for(let i=0;i<Math.max(hq.length,center.length);i++){if(hq[i])add(hq[i]);if(center[i])add(center[i]);}}
 else for(const r of mode==='hq'?hq:center)add(r);
 const by=new Map(rows.map(r=>[r.arrangementId715.toLowerCase(),r]));
 if(Array.isArray(manual))return manual.map(x=>by.get(x.toLowerCase())).filter(Boolean).slice(0,CAP);
 return rows.slice(0,CAP);
}
export function move(ids,id,to){if(!ids.includes(id)||!Number.isInteger(to)||to<0||to>=ids.length)return ids.slice();const next=ids.filter(x=>x!==id);next.splice(to,0,id);return next;}
