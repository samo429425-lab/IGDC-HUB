"use strict";
/** Read-only administrator report: global 23-section published-product health. */
const fs = require("fs");
const path = require("path");
const Auth = require("./lib/global-slot-console-auth");
const Store = require("./lib/global-slot-console-supabase");
const VERSION = "commerce-publication-issues-report-v1.3.0-source-coverage";
const STATE_ID = "igdc_global_product_maintenance_state_v2";
const QUEUE_HUB = "global-product-maintenance-replacement";
const SECTION_KEYS = [
 "home|home_1","home|home_2","home|home_7","home|home_3","home|home_4","home|home_5","home|home_6",
 "home|home_right_top","home|home_right_middle","home|home_right_bottom",
 "distribution|distribution-recommend","distribution|distribution-trending",
 "distribution|distribution-sponsor","distribution|distribution-special","distribution|distribution-footwear","distribution|distribution-new", "distribution|distribution-others","distribution|distribution-extra","distribution|distribution-misc","distribution|distribution-right",
 "network|network-right","social|rightPanel","tour|tour"
];
// Stable IDs, never positional labels from the old 20-section contract.
const SECTION_NAMES = Object.freeze({
 "home|home_1":"홈 1", "home|home_2":"홈 2", "home|home_7":"홈 3 · 신발·아웃도어",
 "home|home_3":"홈 4", "home|home_4":"홈 5", "home|home_5":"홈 6", "home|home_6":"홈 · Home 6 (잡화·생필품·생활용품)",
 "home|home_right_top":"홈 우측 상단", "home|home_right_middle":"홈 우측 중단", "home|home_right_bottom":"홈 우측 하단",
 "distribution|distribution-recommend":"유통 오늘의 추천", "distribution|distribution-trending":"유통 실시간 인기",
 "distribution|distribution-sponsor":"유통 뷰티", "distribution|distribution-special":"유통 의류·패션",
 "distribution|distribution-footwear":"유통 신발·아웃도어", "distribution|distribution-new":"유통 소형가전",
 "distribution|distribution-others":"유통 생필품·주방용품", "distribution|distribution-extra":"유통 푸드·식품", "distribution|distribution-misc":"유통 기타 상품", "distribution|distribution-right":"유통 브랜드 추천",
 "network|network-right":"네트워크 우측", "social|rightPanel":"소셜 우측", "tour|tour":"투어 우측"
});
const ROLES = new Set(["owner","admin","super_admin","site_manager","site_manager_director","director","commerce_manager"]);
const text = (v) => String(v == null ? "" : v).trim();
const obj = (v) => v && typeof v === "object" && !Array.isArray(v) ? v : {};
const arr = (v) => Array.isArray(v) ? v : [];
function reply(code,data) { return {statusCode:code,headers:{"content-type":"application/json; charset=utf-8","cache-control":"private, no-store, max-age=0","x-content-type-options":"nosniff","access-control-allow-headers":"Content-Type, Authorization","access-control-allow-methods":"GET,OPTIONS"},body:code===204?"":JSON.stringify(data)}; }
function section(page,sectionKey){
 const rawPage=text(page),slot=text(sectionKey),originalKey=rawPage+"|"+slot;
 let key=originalKey,inferred=false;
 if(!rawPage){const matches=SECTION_KEYS.filter(k=>k.split("|")[1]===slot);if(matches.length===1){key=matches[0];inferred=true;}}
 const index=SECTION_KEYS.indexOf(key);
 return {key,sectionNumber:index<0?null:index+1,sectionName:index<0?"확인 필요":SECTION_NAMES[key],knownSection:index>=0,sectionInferredFromLegacySlot:inferred,originalSectionKey:originalKey};
}
function item(input,issueType){
 const row=obj(input),place=section(row.page||row.hubKey||row.hub_key,row.sectionKey||row.slot_key);
 return Object.assign({issueType,issueStatus:issueType==="canonical_publication_hold"?"공개 미반영 · 원인 확인 필요":issueType==="publication_safety_hold"?"공개 보류 · 재검증 필요":issueType==="inconclusive"?"재검증 필요":issueType==="unresolved"?"대체 후보 없음":"대체 후보 검토 대기",
  candidateId:text(row.candidateId),assignmentId:text(row.assignmentId)||null,
  title:text(row.originalTitle||row.title)||null,replacementTitle:text(row.title)||null,productUrl:text(row.productUrl||row.previousProductUrl)||null,
  replacementProductUrl:text(row.replacementProductUrl)||null,country:text(row.country)||null,region:text(row.region)||null,
  reason:text(row.recoveryReason)||null,reasons:arr(row.reasons).map(text).slice(0,12),
  recordedAt:text(row.checkedAt||row.updatedAt||row.queuedAt)||null},place);
}
// Packaged private review queue reflects the last materialized registry build,
// not a live recheck. No raw URLs, credentials or candidate payload are exported.
// Bundlers may locate included files relative to the task root rather than the JS module.
// Read only exact private diagnostic paths, never a public snapshot or arbitrary request path.
function readDiagnostic(name,validate){
 const paths=[path.join(__dirname,"data",name),path.join(process.cwd(),"netlify","functions","data",name)];
 let reason="file_missing";
 for(const file of new Set(paths)){
  try{const doc=JSON.parse(fs.readFileSync(file,"utf8"));if(validate(doc))return {doc,reason:null};reason="missing_materialized_diagnostic";}
  catch(error){if(error&&error.code!=="ENOENT")reason=error instanceof SyntaxError?"invalid_json":"read_failed";}
 }
 return {doc:null,reason};
}
function publicationSafetyHolds(){
 const result=readDiagnostic("commerce-candidate-review-queue.v1.json",doc=>Array.isArray(obj(doc.bridge).safetyHeld)&&obj(doc.bridge).recordedSafetyGateBeforeHandoff===true&&!!text(doc.generatedAt));
 if(result.doc)return {available:true,generatedAt:text(result.doc.generatedAt),reason:null,rows:arr(obj(result.doc.bridge).safetyHeld),truncated:false};
 const restored=readDiagnostic("commerce-publication-canonical-issues.v1.json",doc=>doc.schema==="igdc-canonical-admin-publication-issues-v1"&&!!text(doc.releaseId)&&Array.isArray(obj(doc.safetyCheckpoint).rows)&&!!text(obj(doc.safetyCheckpoint).generatedAt));
 if(restored.doc){const safety=restored.doc.safetyCheckpoint;return {available:true,generatedAt:text(safety.generatedAt),reason:null,rows:safety.rows,truncated:safety.truncated===true};}
 return {available:false,generatedAt:null,reason:result.reason,rows:[],truncated:false};
}
function canonicalPublicationIssues(){
 const result=readDiagnostic("commerce-publication-canonical-issues.v1.json",doc=>doc.schema==="igdc-canonical-admin-publication-issues-v1"&&!!text(doc.releaseId)&&Array.isArray(doc.rows));
 const doc=obj(result.doc);
 return {available:!!result.doc,reason:result.reason,generatedAt:text(doc.generatedAt)||null,releaseId:text(doc.releaseId)||null,rejectedTruncated:doc.rejectedTruncated===true,rows:arr(doc.rows)};
}
async function report(){
 const stateRows=await Store.select("gslot_policies","select=id,rule,updated_at&id=eq."+encodeURIComponent(STATE_ID)+"&limit=1");
 if(!Array.isArray(stateRows)||stateRows.length>1)throw new Error("maintenance_state_read_incomplete");
 const stateRow=stateRows[0]||null,state=obj(stateRow&&stateRow.rule);
 const queueRows=await Store.select("gslot_policies","select=id,rule,updated_at&scope_hub=eq."+encodeURIComponent(QUEUE_HUB)+"&enabled=eq.true&order=updated_at.asc,id.asc&limit=1000");
 if(!Array.isArray(queueRows))throw new Error("maintenance_queue_read_incomplete");
 const byKey=new Map();
 for(const row of queueRows){const rule=obj(row.rule);if(!text(rule.candidateId))continue;const issue=item(Object.assign({},rule,{updatedAt:row.updated_at}),"replacement_pending");byKey.set("queue:"+issue.candidateId+":"+issue.key,issue);}
 for(const row of arr(state.lastUnresolvedSample)){
  const issue=item(row,"unresolved");if(issue.candidateId)byKey.set("unresolved:"+issue.candidateId+":"+issue.key,issue);
 }
 for(const row of arr(state.lastInconclusiveSample)){
  const issue=item(row,"inconclusive");if(issue.candidateId)byKey.set("inconclusive:"+issue.candidateId+":"+issue.key,issue);
 }
 const publicationHolds=publicationSafetyHolds();
 for(const row of publicationHolds.rows){
  const issue=item({candidateId:row.candidateId,originalTitle:row.title,assignmentId:row.assignmentId,page:row.page,sectionKey:row.section,country:row.country,region:row.region,recoveryReason:"recorded_safety_gate_requires_review",reasons:row.reasons,checkedAt:row.checkedAt},"publication_safety_hold");
  if(issue.candidateId)byKey.set("publication_safety_hold:"+issue.candidateId+":"+issue.country+":"+issue.region+":"+issue.key,issue);
 }
 const canonicalIssues=canonicalPublicationIssues();
 for(const row of canonicalIssues.rows){
  const issue=item({candidateId:row.candidateId,assignmentId:row.assignmentId,page:row.page,sectionKey:row.section,country:row.country,region:row.region,recoveryReason:"canonical_publication_not_confirmed",reasons:row.reasons,checkedAt:canonicalIssues.generatedAt},"canonical_publication_hold");
  if(issue.candidateId)byKey.set("canonical_publication_hold:"+issue.candidateId+":"+issue.country+":"+issue.region+":"+issue.key,issue);
 }
 const missingSources=[!stateRow?"maintenance_state":null,!publicationHolds.available?"publication_safety_holds":null,!canonicalIssues.available?"canonical_publication_holds":null,canonicalIssues.rejectedTruncated?"canonical_audit_truncated":null,publicationHolds.truncated?"publication_safety_holds_truncated":null,queueRows.length>=1000?"replacement_queue_truncated":null].filter(Boolean);
 const issues=Array.from(byKey.values()).sort((a,b)=>(a.sectionNumber||999)-(b.sectionNumber||999)||(a.country||"").localeCompare(b.country||"")||a.candidateId.localeCompare(b.candidateId));
 const sections=SECTION_KEYS.map((key,index)=>({sectionNumber:index+1,sectionKey:key,sectionName:SECTION_NAMES[key],issueCount:issues.filter(i=>i.key===key).length,complete:missingSources.length===0}));
 return {ok:true,reportType:"igdc-distribution-publication-issues",version:VERSION,generatedAt:new Date().toISOString(),
  scope:"249_country_configured_global_research;_22_administrator_sections",readOnly:true,automaticDeployment:false,administratorFrontMatchRequired:true,
  source:{policyTable:"gslot_policies",stateId:STATE_ID,queueHub:QUEUE_HUB,storageStateFound:!!stateRow,
   lastScanAt:text(state.lastLivenessPassAt)||null,lastFullCycleAt:text(state.lastScanCompletedAt)||null,scanCursor:text(state.scanCursor)||null,
   scanStale:!Number.isFinite(Date.parse(state.lastLivenessPassAt))||Date.now()-Date.parse(state.lastLivenessPassAt)>7*86400000,
   lastScanStats:obj(state.lastLivenessPass),lastRecoveryPass:obj(state.lastRecoveryPass),marketReviewDue:{basis:"raw_availability_evidence_timestamp_not_automatic_renewal",sample:arr(state.lastMarketReviewDueSample).slice(-100),sampleLimit:100,canonicalVerificationRequired:true},queueReadLimit:1000,queueReadTruncated:queueRows.length===1000,
   publicationSafetyHoldSource:{available:publicationHolds.available,generatedAt:publicationHolds.generatedAt,reason:publicationHolds.reason,truncated:publicationHolds.truncated,liveRecheck:false},canonicalPublicationIssueSource:{available:canonicalIssues.available,generatedAt:canonicalIssues.generatedAt,releaseId:canonicalIssues.releaseId,reason:canonicalIssues.reason,rejectedTruncated:canonicalIssues.rejectedTruncated,liveRecheck:false},sampleLimitPerCategory:100,inspectionCoverage:"순차 점검 · 최근 기록/대기열만 표시 · 전체 상품 실시간 전수검사 아님"},
  summary:{partial:missingSources.length>0,missingSources,issues:issues.length,unknownSectionIssues:issues.filter(i=>!i.knownSection).length,replacementsPending:issues.filter(i=>i.issueType==="replacement_pending").length,
   publicationSafetyHolds:publicationHolds.available?issues.filter(i=>i.issueType==="publication_safety_hold").length:null,canonicalPublicationHolds:canonicalIssues.available?issues.filter(i=>i.issueType==="canonical_publication_hold").length:null,unresolved:issues.filter(i=>i.issueType==="unresolved").length,inconclusive:issues.filter(i=>i.issueType==="inconclusive").length},
  sections,issues};
}
exports.handler=async(event)=>{
 if(event&&event.httpMethod==="OPTIONS")return reply(204,{});
 if(!event||event.httpMethod!=="GET")return reply(405,{ok:false,error:"method_not_allowed"});
 try{
  const actor=await require("./lib/distribution-center-auth").requireCommerceHeadquarters(event),roles=arr(actor&&actor.roles).map(v=>text(v).toLowerCase().replace(/[\s.]+/g,"_"));
  if(!roles.some(role=>ROLES.has(role)))return reply(403,{ok:false,error:"distribution_issues_forbidden"});
  return reply(200,await report());
 }catch(error){return reply(error&&error.statusCode||503,{ok:false,version:VERSION,error:text(error&&error.code)||"maintenance_issue_read_failed",message:text(error&&error.message)||"점검 원장 조회 실패",readOnly:true});}
};
exports._test={section,item,report,publicationSafetyHolds,canonicalPublicationIssues,readDiagnostic};
