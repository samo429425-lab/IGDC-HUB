"use strict";
const text=v=>String(v==null?"":v).trim();
const list=v=>Array.isArray(v)?v:[];
const base=v=>text(v).split("::")[0];
const key=(id,page,section,country,region)=>[base(id),text(page),text(section),text(country).toUpperCase(),text(region||"NATIONWIDE").toUpperCase()].join("|");
const rowKey=r=>key(r.candidateId,r.page,r.section,r.country,r.region);
function collect(items,audit,releaseId){
 if(!audit||audit.schema!=="canonical-snapshot-audit-v1"||audit.releaseId!==releaseId||!Array.isArray(audit.accepted)||!Array.isArray(audit.rejected))throw new Error("canonical_admin_audit_release_mismatch");
 const accepted=new Set(audit.accepted.map(rowKey)), rejected=new Map();
 for(const r of audit.rejected){const k=rowKey(r), prev=rejected.get(k)||[];rejected.set(k,[...new Set(prev.concat(list(r.reasons).map(text).filter(v=>/^[A-Z0-9_:-]{1,160}$/.test(v))))]);}
 const missing=new Map();
 for(const item of list(items)){
  const a=item&&item.administratorFrontMatchAuthority||{};
  if(a.verified!==true||text(a.publicationStatus).toLowerCase()!=="publish_requested"||!a.assignmentId)continue;
  const id=text(item.id||item.contentId||item.productId),candidateId=text(item.commerceCandidate&&item.commerceCandidate.candidateId||id);
  const country=text(a.country).toUpperCase(),region=text(a.region||"NATIONWIDE").toUpperCase(),page=text(a.page),section=text(a.section);
  if(!id||!candidateId||!country||!page||!section)continue;
  const k=key(id,page,section,country,region);if(accepted.has(k))continue;
  const reasons=rejected.get(k)||[];
  missing.set(k,{candidateId,assignmentId:text(a.assignmentId),page,section,country,region,reasons:reasons.length?reasons:["CANONICAL_PUBLICATION_NOT_CONFIRMED"],exactAuditMatch:reasons.length>0});
 }
 return {schema:"igdc-canonical-admin-publication-issues-v1",releaseId,generatedAt:text(audit.generatedAt),rejectedTruncated:audit.rejectedTruncated===true,rows:[...missing.values()]};
}
module.exports={collect};
