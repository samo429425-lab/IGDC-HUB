'use strict';
// Explicit owner-reviewed evidence; never infer a market from the visitor IP.
const IP=require('./ip-slot-policy.v1');
const Market=require('./market-sale-scope.v1');
const Center=require('./distribution-center-core');
const policy=require('../../../data/ip-slot-policy.v1.json');
const mirror=require('../data/ip-slot-policy.v1.json');
const TABLE='igdc_center_market_evidence_v1';
const fail=(message,statusCode=400)=>Object.assign(Error(message),{statusCode});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text=(v,min,max)=>{if(typeof v!=='string'||v.trim().length<min||v.length>max||/[\x00-\x1f\x7f]/.test(v))throw fail('증빙 항목을 확인하세요.');return v.trim();};
const safeUrl=v=>{const s=text(v,8,2048);let u;try{u=new URL(s);}catch{throw fail('공식 지원 URL 확인 필요');}if(u.protocol!=='https:'||u.username||u.password||!u.hostname||u.hostname==='localhost'||u.hostname.endsWith('.local'))throw fail('HTTPS 지원 URL 확인 필요');return u.href;};
const date=v=>{const s=text(v,10,35),n=Date.parse(s);if(!Number.isFinite(n)||n>Date.now()+300000)throw fail('검증일 확인 필요');return new Date(n).toISOString();};
function binding(row){const details=row.details&&typeof row.details==='object'&&!Array.isArray(row.details)?{...row.details}:row.details;if(details&&typeof details==='object'&&!Array.isArray(details))delete details.front_board178;return IP.sha256({id:row.id,country:row.country,section:row.section,seller_id:row.seller_id,title:row.title,description:row.description,base:row.base,tax:row.tax,tax_evidence:row.tax_evidence,cost:row.cost,shipping:row.shipping,image_url:row.image_url,source_ref:row.source_ref,details,verification_note:row.verification_note});}
function strategy(row){if(IP.sha256(policy)!==IP.sha256(mirror))throw fail('IP 정책 미러 불일치',503);if(!row||!uuid.test(row.id||'')||!Center.countries.has(row.country)||row.country==='KP'||!Center.sections.some(s=>s.id===row.section))throw fail('상품 범위 불일치');const [page,section]=row.section.split('|'),s=IP.strategyFor(policy,page,section);if(!s||!Array.isArray(s.requiredSlotProfiles)||!s.requiredSlotProfiles.length)throw fail('슬롯 정책 확인 필요',409);return {page,section,s};}
function normalize(row,raw){const {s}=strategy(row);if(!raw||typeof raw!=='object'||Array.isArray(raw)||raw.confirmed!==true||raw.nationwide!==true)throw fail('실제 전국 공급·배송·반품·지원 증빙 확인 필요');
 const productClass=text(raw.productClass,1,80);if(!s.allowedProductClasses.includes(productClass))throw fail('섹션 상품 종류 불일치');
 const out={confirmed:true,nationwide:true,productClass,verifiedAt:date(raw.verifiedAt),legalEntity:text(raw.legalEntity,2,200),supportUrl:safeUrl(raw.supportUrl),shipping:text(raw.shipping,5,500),returns:text(raw.returns,5,500),support:text(raw.support,5,500)};
 if(s.requires==='trendEvidence'){if(typeof raw.trendScore!=='number'||!Number.isFinite(raw.trendScore)||raw.trendScore<0)throw fail('검증된 수요 수치 필요');out.trendScore=raw.trendScore;out.trendProof=text(raw.trendProof,5,500);}
 if(s.requires==='newnessEvidence')out.firstVerifiedAt=date(raw.firstVerifiedAt);
 if(s.requires==='specialEvidence'){out.specialType=text(raw.specialType,1,80);if(!['certified','cooperative','producer','seasonal','regional-special','official-special'].includes(out.specialType))throw fail('특산/특별 상품 유형 확인 필요');out.specialProof=text(raw.specialProof,5,500);}
 if(s.requires==='travelOperatorEvidence'&&productClass==='travel_service'){out.operator=text(raw.operator,2,200);out.operatorUrl=safeUrl(raw.operatorUrl);out.operatorProof=text(raw.operatorProof,5,500);}
 if(raw.sponsored===true){out.sponsored=true;out.sponsorName=text(raw.sponsorName,2,150);out.sponsorProof=text(raw.sponsorProof,5,500);}
 return out;
}
function evaluate(row,raw){const {page,section,s}=strategy(row),e=normalize(row,raw);const item={productIdentity:'center:'+row.id,productClass:e.productClass,slotProfile:s.requiredSlotProfiles[0],marketAvailability:{country:row.country,nationwide:true,active:true,verifiedAt:e.verifiedAt,shipping:{verified:true,evidence:[e.shipping]},returns:{verified:true,evidence:[e.returns]},support:{verified:true,evidence:[e.support],evidenceUrl:e.supportUrl},sellerResponsibility:{verified:true,legalEntity:e.legalEntity,supportUrl:e.supportUrl},rawEvidence:[row.source_ref]},...(e.trendProof?{trendEvidence:{verified:true,score:e.trendScore,evidence:e.trendProof}}:{}),...(e.firstVerifiedAt?{firstVerifiedAt:e.firstVerifiedAt}:{}),...(e.specialProof?{specialEvidence:{verified:true,type:e.specialType,evidence:e.specialProof}}:{}),...(e.operatorProof?{travelOperator:{verified:true,name:e.operator,supportUrl:e.operatorUrl,evidence:e.operatorProof}}:{}),...(e.sponsored?{sponsorship:{active:true,verified:true,disclosed:true,sponsorName:e.sponsorName,evidence:e.sponsorProof}}:{})};
 const record=Market.resolveForCountry(item,row.country);if(!record)throw fail('국가별 공급 증빙 없음');const scoped=Market.materialize(item,record,'NATIONWIDE');const result=IP.validateCandidate(scoped,{page,section,country:row.country,region:'NATIONWIDE',policy});if(!result.ok||!result.scoped||!result.mapping?.marketServicesVerified)throw fail('IP 공급 정책 미충족: '+result.reasons.join(', '),409);return {evidence:e,marketEvidenceDigest:result.mapping.marketEvidenceDigest,policyDigest:IP.sha256(policy)};
}
function check(row,stored){if(!stored||stored.product_id!==row.id||stored.country!==row.country||stored.section!==row.section||stored.binding!==binding(row))return null;try{const result=evaluate(row,stored.evidence);return result.marketEvidenceDigest===stored.market_digest&&result.policyDigest===stored.policy_digest?result:null;}catch{return null;}}
module.exports={TABLE,binding,strategy,evaluate,check,uuid};
