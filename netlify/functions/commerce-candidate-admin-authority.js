"use strict";

const crypto = require("crypto");
const AdminSession = require("./lib/global-slot-console-auth");
const SlotStore = require("./lib/global-slot-console-supabase");
const MarketSaleScope = require("./lib/market-sale-scope.v1");
const Detail205=require('./lib/commerce-detail-choice205');

const VERSION = "commerce-candidate-admin-authority-v1.6.0-canonical-candidate-assignment-consistency";
const WRITE_ROLES = new Set(["owner","admin","super_admin","site_manager","site_manager_director","director"]);
const ALLOWED_SOURCE_REFS = new Set(["country-product-ranking-review","commerce-candidate-review-api"]);
const SECTION_KEYS = new Set([
  "home|home_1","home|home_2","home|home_7","home|home_3","home|home_4","home|home_5","home|home_6","home|home_right_top","home|home_right_middle","home|home_right_bottom",
  "distribution|distribution-recommend","distribution|distribution-trending","distribution|distribution-sponsor","distribution|distribution-special","distribution|distribution-footwear","distribution|distribution-new","distribution|distribution-others","distribution|distribution-extra","distribution|distribution-misc","distribution|distribution-right",
  "network|network-right","social|rightPanel","tour|tour"
]);

function text(v){return v==null?"":String(v).trim();}
function lower(v){return text(v).toLowerCase().replace(/[\s.]+/g,"_");}
function plain(v){return v&&typeof v==="object"&&!Array.isArray(v)?v:{};}
function array(v){return Array.isArray(v)?v:[];}
function json(statusCode,body){return{statusCode,headers:{"content-type":"application/json; charset=utf-8","cache-control":"private, no-store, max-age=0","x-content-type-options":"nosniff","access-control-allow-headers":"Content-Type, Authorization","access-control-allow-methods":"POST,OPTIONS"},body:statusCode===204?"":JSON.stringify(body)};}
function parse(event){try{return event&&event.body?JSON.parse(event.isBase64Encoded?Buffer.from(event.body,"base64").toString("utf8"):event.body):{};}catch(_e){const error=new Error("요청 JSON 형식이 올바르지 않습니다.");error.statusCode=400;throw error;}}
function sha(value){return crypto.createHash("sha256").update(String(value)).digest("hex");}
function requireWrite(actor){const roles=array(actor&&actor.roles).map(lower);if(!roles.some(role=>WRITE_ROLES.has(role))){const error=new Error("상품 배치 관리자 권한이 없습니다.");error.statusCode=403;throw error;}return roles;}
function scopeFrom(input){
  const country=MarketSaleScope.normalizeCountry(text(input&&input.countryCode||input&&input.country).toUpperCase());
  if(!country){const error=new Error("국가 범위를 확인하세요.");error.statusCode=400;throw error;}
  const requestedRegion=text(input&&input.subdivisionCode||input&&input.regionCode||input&&input.region||"NATIONWIDE");
  const region=MarketSaleScope.normalizeRegion(requestedRegion,country);
  if(!region){const error=new Error("선택한 국가의 지역 코드가 올바르지 않습니다.");error.statusCode=400;throw error;}
  return{country,region};
}
function placementKey(value){const key=text(value);return SECTION_KEYS.has(key)?key:"";}
function splitKey(key){const i=key.indexOf("|");return i>0?{page:key.slice(0,i),section:key.slice(i+1)}:null;}
function assignmentId(candidateId,scope,key){return "admin-place-"+sha(candidateId+"|"+scope.country+"|"+scope.region+"|"+key).slice(0,32);}
function sameScope(row,scope){
  if(text(row&&row.country_code).toUpperCase()!==scope.country)return false;
  const region=MarketSaleScope.normalizeRegion(text(row&&row.region_code||"NATIONWIDE"),scope.country)||"NATIONWIDE";
  return region===scope.region;
}
async function candidateRow(candidateId){
  const rows=await SlotStore.select("gslot_candidates","select=id,title,official_url,status,source_ref,thumbnail_url,source_payload,created_at,updated_at&id=eq."+encodeURIComponent(candidateId)+"&limit=1");
  return plain(array(rows)[0]);
}
async function assignments(candidateId){
  return array(await SlotStore.select("gslot_slot_assignments","select=id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,created_at,updated_at,updated_by&candidate_id=eq."+encodeURIComponent(candidateId)+"&limit=100"));
}
async function removeScopeAssignments(rows,scope){
  let removed=0;
  for(const row of array(rows)){
    if(!sameScope(row,scope)||!text(row&&row.id))continue;
    await SlotStore.remove("gslot_slot_assignments","id=eq."+encodeURIComponent(text(row.id)));
    removed+=1;
  }
  return removed;
}
async function upsertAssignment(candidateId,scope,key,actor,source,oldRows){
  const split=splitKey(key),now=new Date().toISOString();
  if(!split)throw Object.assign(new Error("23개 섹션 배치 키가 올바르지 않습니다."),{statusCode:400});
  const old=array(oldRows).find(row=>sameScope(row,scope)&&text(row.hub_key)===split.page&&text(row.slot_key)===split.section);
  const row={
    id:assignmentId(candidateId,scope,key),candidate_id:candidateId,hub_key:split.page,country_code:scope.country,region_code:scope.region,
    slot_key:split.section,priority:Number(old&&old.priority||0)||0,state:"approved",publication_status:"audit_ready",
    manual_pinned:source==="administrator",created_at:text(old&&old.created_at)||now,updated_at:now,updated_by:actor
  };
  await SlotStore.insert("gslot_slot_assignments",row,"resolution=merge-duplicates,return=representation");
  return row;
}
function currentPlacement(payload,scope,oldRows){
  const p=plain(payload.approvedPlacement||payload.selectedPlacement||payload.placement||payload.primaryPlacement);
  if(text(p.page)&&text(p.sectionKey||p.section))return Object.assign({},p,{country:scope.country,region:scope.region});
  const old=array(oldRows).find(row=>sameScope(row,scope)&&text(row.hub_key)&&text(row.slot_key));
  if(!old)return null;
  return{key:text(old.hub_key)+"|"+text(old.slot_key),page:text(old.hub_key),section:text(old.slot_key),sectionKey:text(old.slot_key),country:scope.country,region:scope.region};
}
function candidateScopeMatches(row, scope){
  // Candidate metadata can contain legacy placement snapshots. A conflicting
  // country/subdivision MUST stop the write rather than using the first field.
  const payload=plain(row&&row.source_payload),market=plain(payload.marketScope),
    supply=plain(payload.countrySupply),placement=plain(payload.approvedPlacement),
    primary=plain(payload.primaryPlacement);
  const countries=[market.marketCountry,supply.country,supply.countryCode,placement.country,primary.country,payload.countryCode]
    .map(v=>text(v).toUpperCase()).filter(Boolean);
  const regions=[market.marketRegion,supply.region,supply.regionCode,placement.region,primary.region,payload.regionCode]
    .map(v=>text(v).toUpperCase()).filter(Boolean);
  if(!countries.length||countries.some(c=>MarketSaleScope.normalizeCountry(c)!==scope.country))return false;
  if(!regions.length)return scope.region==='NATIONWIDE';
  return regions.every(region=>MarketSaleScope.normalizeRegion(region,scope.country)===scope.region);
}

function publiclyProtected(payload,relations){
  const status=lower(plain(payload.frontPublication).status);
  if(["queued","publish_requested","published","matched","active","unpublish_requested","unpublish_failed"].includes(status))return true;
  if(payload.publicPublication===true)return true;
  return array(relations).some(row=>["publish_requested","published","matched","active","unpublish_requested","unpublish_failed"].includes(lower(row&&row.publication_status)));
}
async function verifyAuthorityWrite(candidateId,scope,expected,expectedSectionKey){
  const row=await candidateRow(candidateId),payload=plain(row.source_payload),decision=lower(payload.slotDecision);
  if(!text(row.id)||!candidateScopeMatches(row,scope)||decision!==expected){
    throw Object.assign(new Error("candidate_ledger_write_not_confirmed:"+candidateId+":"+decision),{statusCode:409});
  }
  const relations=(await assignments(candidateId)).filter(item=>sameScope(item,scope)),keys=relations.map(item=>text(item.hub_key)+"|"+text(item.slot_key));
  if(expectedSectionKey){
    const chosen=plain(payload.approvedPlacement),key=text(chosen.key||((chosen.page||"")+"|"+(chosen.sectionKey||chosen.section||"")));
    if(key!==expectedSectionKey||keys.length!==1||keys[0]!==expectedSectionKey){
      throw Object.assign(new Error("candidate_assignment_mismatch:"+candidateId+":"+keys.join(",")),{statusCode:409});
    }
  }else if(expected!=="front_unmatch"&&relations.length){
    throw Object.assign(new Error("candidate_assignment_not_removed:"+candidateId),{statusCode:409});
  }
  return {candidateId,decision,sectionKey:expectedSectionKey||null,assignmentCount:relations.length,verified:true};
}
async function applyOne(actor,candidateId,scope,decision,key,source,verifiedMetadata){
  const row=await candidateRow(candidateId);
  if(!Object.keys(row).length)throw Object.assign(new Error("선택 상품 후보 원장을 찾을 수 없습니다."),{statusCode:404});
  if(!ALLOWED_SOURCE_REFS.has(text(row.source_ref)))throw Object.assign(new Error("이 상품 후보는 관리자 배치 원장 대상이 아닙니다."),{statusCode:409});
  if(!candidateScopeMatches(row,scope))throw Object.assign(new Error("candidate_outside_selected_country_region"),{statusCode:403});
  const oldRows=await assignments(candidateId),oldPayload=Object.assign({},plain(row.source_payload)),payload=Object.assign({},oldPayload),now=new Date().toISOString();
  if(oldRows.length>=100)throw Object.assign(new Error('candidate_assignment_scan_limit'),{statusCode:409});
  // This authority writes the candidate master as well as relations. Refuse
  // shared candidate IDs with assignments from another country/subdivision.
  if(oldRows.some(assignment=>!sameScope(assignment,scope))){
    throw Object.assign(new Error('candidate_has_other_market_assignment_no_cross_scope_mutation'),{statusCode:409});
  }
  const actorId=text(actor&&actor.sub)||"administrator",prior=currentPlacement(payload,scope,oldRows);
  let status=text(row.status)||"approval_pending",effective=decision,assignment=null;
  const oldQueue=plain(oldPayload.queueControl),oldDecision=lower(oldPayload.slotDecision);
  // A manual section-to-section relocation is a distinct administrative act.
  // Other mutations (including automatic reclassification) remain protected.
  // The old public snapshot must be reconciled by Front Match; it must not be
  // represented as already changed merely because the private ledger moved.
  const approvedKey=placementKey(plain(oldPayload.approvedPlacement).key||((text(plain(oldPayload.approvedPlacement).page)&&text(plain(oldPayload.approvedPlacement).sectionKey||plain(oldPayload.approvedPlacement).section))?text(plain(oldPayload.approvedPlacement).page)+"|"+text(plain(oldPayload.approvedPlacement).sectionKey||plain(oldPayload.approvedPlacement).section):""));
  const targetKey=placementKey(key);
  // An explicit administrator reconciliation may interpret the single durable
  // relationship as the old section while preserving the signed private placement.
  // Never let AI or an ordinary Front Match call use this permission.
  const owned=oldRows.filter(item=>sameScope(item,scope)&&["approved","pinned"].includes(lower(item.state)));
  const reconcileSource=source==="administrator_reconcile"&&decision==="slot_candidate"&&
    targetKey&&approvedKey===targetKey&&owned.length===1&&
    plain(oldPayload.managementControl).source==="administrator"&&
    plain(oldPayload.managementControl).administratorLocked===true&&
    text(owned[0].hub_key)+"|"+text(owned[0].slot_key)!==targetKey;
  if(source==="administrator_reconcile"&&!reconcileSource)throw Object.assign(new Error('unverified_administrator_assignment_reconciliation'),{statusCode:409});
  const sourceKey=reconcileSource?text(owned[0].hub_key)+"|"+text(owned[0].slot_key):
    (text(prior&&prior.key)||((prior&&prior.page&&prior.sectionKey)?text(prior.page)+"|"+text(prior.sectionKey):""));
  const sourceRecord=reconcileSource?{key:sourceKey,page:text(owned[0].hub_key),section:text(owned[0].slot_key),sectionKey:text(owned[0].slot_key),country:scope.country,region:scope.region}:prior;
  const frontStatus=lower(plain(oldPayload.frontPublication).status);
  const isManualSectionMove=decision==="slot_candidate"&&(source==="administrator"||reconcileSource)&&
    !!sourceKey&&!!targetKey&&sourceKey!==targetKey&&
    oldRows.some(item=>sameScope(item,scope)&&text(item.hub_key)+"|"+text(item.slot_key)===sourceKey);
  const pendingUnpublish=["unpublish_requested","unpublish_failed"].includes(frontStatus);
  const liveProtected=publiclyProtected(oldPayload,oldRows);
  // A published card must never block an EXPLICIT administrator's private
  // management decision. The public card itself is NOT removed by this write:
  // retain a durable unpublish request for the subsequent Front Match build.
  // AI reclassification and automatic jobs do not inherit this permission.
  const administratorPrivateRelease=(source==="administrator"||source==="latest_research_group")&&
    ["undecided","hold","reject","purge","dismiss","remove_from_list"].includes(decision);
  const releaseNeedsFrontSync=administratorPrivateRelease&&liveProtected;
  const sameConfirmedAssignment=source==="administrator"&&decision==="slot_candidate"&&liveProtected&&!pendingUnpublish&&
    oldDecision==="slot_candidate"&&oldQueue.permanentExcluded!==true&&lower(row.status)!=="suppressed"&&
    targetKey&&targetKey===approvedKey&&oldRows.length===1&&owned.length===1&&
    text(owned[0].hub_key)+"|"+text(owned[0].slot_key)===targetKey&&
    !["unpublish_requested","unpublish_failed"].includes(lower(owned[0].publication_status))&&
    plain(oldPayload.managementControl).source==="administrator"&&plain(oldPayload.managementControl).administratorLocked===true;
  if(sameConfirmedAssignment){
    const verified=await verifyAuthorityWrite(candidateId,scope,"slot_candidate",targetKey);
    return {candidateId,decision,effectiveDecision:decision,placement:oldPayload.approvedPlacement,status,assignmentId:owned[0].id,ok:true,ledgerVerified:verified.verified,assignmentCount:verified.assignmentCount,unchanged:true,frontSyncRequired:true,frontBuildDispatched:false,unpublicationPending:false};
  }
  if(decision!=="front_unmatch"&&liveProtected&&!administratorPrivateRelease&&(!isManualSectionMove||pendingUnpublish)){
    throw Object.assign(new Error(pendingUnpublish?"front_unpublish_pending_complete_before_move":"published_or_unpublish_pending_candidate_protected"),{statusCode:409});
  }

  if((decision==="slot_candidate"||decision==="sync_ai")&&(oldQueue.permanentExcluded===true||oldDecision==="purge"||lower(row.status)==="suppressed"&&lower(oldQueue.action)==="purge")){
    throw Object.assign(new Error("영구 제외된 상품은 배치할 수 없습니다. 먼저 제외 목록에서 후보로 복원해 주세요."),{statusCode:409,code:"candidate_permanently_excluded"});
  }

  if(decision==="slot_candidate"||decision==="sync_ai"){
    const target=placementKey(key||text(plain(payload.approvedPlacement||payload.placement).key)||((text(plain(payload.approvedPlacement||payload.placement).page)&&text(plain(payload.approvedPlacement||payload.placement).sectionKey||plain(payload.approvedPlacement||payload.placement).section))?text(plain(payload.approvedPlacement||payload.placement).page)+"|"+text(plain(payload.approvedPlacement||payload.placement).sectionKey||plain(payload.approvedPlacement||payload.placement).section):""));
    if(!target)throw Object.assign(new Error("배치할 23개 섹션을 확인하세요."),{statusCode:400});
    const split=splitKey(target),ai=(decision==="sync_ai"||source==="ai_automation");
    // Record the previous section before changing the private assignment. The
    // public output is still unchanged until the next verified Front Match.
    if(isManualSectionMove){
      payload.previousApprovedPlacement=Object.assign({},plain(sourceRecord),{
        key:sourceKey,country:scope.country,region:scope.region,
        removedAt:now,removedReason:"administrator_section_relocation",
        frontWasPublished:liveProtected
      });
      payload.sectionRelocation={schema:"igdc-section-relocation.v1",
        previousKey:sourceKey,targetKey:target,country:scope.country,region:scope.region,
        requestedAt:now,requestedBy:actorId,
        frontSyncRequired:liveProtected,frontSyncConfirmed:false};
    }
    // Reuse the existing ID, but never retain a second section assignment.
    // This remains a private-ledger move; frontend publication is a separate gate.
    await removeScopeAssignments(oldRows,scope);
    assignment=await upsertAssignment(candidateId,scope,target,actorId,ai?"ai_automation":"administrator",oldRows);
    payload.slotDecision="slot_candidate";
    payload.approvedPlacement={key:target,page:split.page,section:split.section,sectionKey:split.section,country:scope.country,region:scope.region,administratorSelected:!ai,aiSelected:ai,proposalOnly:false,publicPublication:false,selectedAt:now,selectedBy:actorId,selectionSource:ai?"ai_automation":"administrator"};
    payload.placement=Object.assign({},payload.approvedPlacement);
    payload.managementControl=Object.assign({},plain(oldPayload.managementControl),{schema:"igdc-product-management-control.v1",source:ai?"ai_automation":"administrator",administratorLocked:!ai,aiReclassificationAllowed:ai,decidedAt:now,decidedBy:actorId});
    payload.queueControl=Object.assign({},plain(payload.queueControl),{hiddenFromCountryQueue:false,permanentExcluded:false,action:ai?"ai_section_selected":"section_selected",restoredAt:now,restoredBy:actorId});
    payload.frontPublication=Object.assign({},plain(payload.frontPublication),{schema:"igdc-product-front-publication-control.v4",candidateId,operation:"match",status:"ready",queued:false,persisted:true,pendingBuild:false,publicSnapshotConfirmed:false,buildVerificationRequired:true,authority:"administrator_candidate_ledger",assignmentId:assignment.id,sectionKey:target,country:scope.country,region:scope.region,preparedAt:now,preparedBy:actorId,previousSectionKey:isManualSectionMove?sourceKey:null,relocationPendingFrontSync:isManualSectionMove&&liveProtected});
    // Keep the DB lifecycle status unchanged; only the private workflow decision changes.
    if(source==="ai_automation"&&verifiedMetadata){
      const category=text(verifiedMetadata.category).slice(0,80),tags=array(verifiedMetadata.categoryTags).map(text).filter(Boolean).slice(0,20);
      if(category){payload.productCategory=category;payload.productCategoryTags=tags;
        payload.productRanking=Object.assign({},plain(payload.productRanking),{category,categoryTags:tags});}
      payload.review=Object.assign({},plain(payload.review),{nextGate:"administrator_front_match",psomPlacementAt:now,psomPlacementBy:actorId,psomPolicyReason:text(verifiedMetadata.reason).slice(0,200)});
    }
    effective="slot_candidate";
  } else if(decision==="front_unmatch"){
    if(prior)payload.previousApprovedPlacement=Object.assign({},prior,{removedAt:now,removedReason:"administrator_front_unmatch"});
    for(const old of oldRows){
      if(!sameScope(old,scope)||!text(old.id))continue;
      await SlotStore.update("gslot_slot_assignments","id=eq."+encodeURIComponent(text(old.id)),{publication_status:"not_ready",updated_at:now,updated_by:actorId});
    }
    payload.frontPublication=Object.assign({},plain(payload.frontPublication),{schema:"igdc-product-front-publication-control.v4",candidateId,operation:"unmatch",status:"unpublish_requested",queued:false,persisted:true,pendingBuild:true,publicSnapshotConfirmed:false,buildVerificationRequired:true,reason:"administrator_selected_product_unmatch",page:prior&&prior.page||null,section:prior&&prior.sectionKey||prior&&prior.section||null,sectionKey:prior&&prior.sectionKey||prior&&prior.section||null,country:scope.country,region:scope.region,requestedAt:now,requestedBy:actorId});
    effective=lower(payload.slotDecision||"slot_candidate")||"slot_candidate";
  } else {
    if(prior)payload.previousApprovedPlacement=Object.assign({},prior,{removedAt:now,removedReason:"administrator_"+decision});
    await removeScopeAssignments(oldRows,scope);
    delete payload.approvedPlacement;delete payload.selectedPlacement;delete payload.placement;delete payload.primaryPlacement;
    if(decision==="hold"){payload.slotDecision="hold";effective="hold";}
    else if(decision==="dismiss"){payload.slotDecision="removed";effective="removed";}
    else if(decision==="remove_from_list"){payload.slotDecision="removed_from_list";effective="removed_from_list";}
    else if(decision==="reject"){payload.slotDecision="reject";effective="reject";}
    else if(decision==="purge"){payload.slotDecision="purge";effective="purge";}
    else {payload.slotDecision="undecided";effective="undecided";}
    payload.queueControl=Object.assign({},plain(payload.queueControl),{
      schema:"igdc-private-product-queue-control.v1",
      action:decision==="dismiss"?"dismiss":(decision==="remove_from_list"?"remove_from_list":effective),
      hiddenFromCountryQueue:["hold","reject","purge","removed","removed_from_list"].includes(effective),
      permanentExcluded:effective==="purge",
      rediscoveryAllowed:effective!=="purge",
      decidedAt:now,decidedBy:actorId
    });
    payload.managementControl=Object.assign({},plain(oldPayload.managementControl),{schema:"igdc-product-management-control.v1",source:"administrator",administratorLocked:true,aiReclassificationAllowed:false,decidedAt:now,decidedBy:actorId});
    // Two-phase withdrawal: first commit the operator's private decision and
    // clear the private assignment. When the card MAY still be in the public
    // snapshot, retain an explicit pending withdrawal instead of falsely
    // claiming that the live frontend was already changed. Front Match must
    // reconcile the published snapshot. Archive the original section/slot so
    // unpublication can be audited without restoring the product to the section.
    payload.frontPublication=Object.assign({},plain(oldPayload.frontPublication),{
      schema:"igdc-product-front-publication-control.v4",candidateId,operation:"unmatch",
      status:releaseNeedsFrontSync?"unpublish_requested":"unmatched",
      queued:false,persisted:true,pendingBuild:releaseNeedsFrontSync,
      publicSnapshotConfirmed:false,buildVerificationRequired:releaseNeedsFrontSync,
      deferredBuild:releaseNeedsFrontSync,
      reason:releaseNeedsFrontSync?"administrator_management_change_front_sync_required":"administrator_private_section_release",
      page:prior&&prior.page||text(plain(oldPayload.frontPublication).page)||null,
      section:prior&&(prior.sectionKey||prior.section)||text(plain(oldPayload.frontPublication).section)||null,
      sectionKey:prior&&(prior.sectionKey||prior.section)||text(plain(oldPayload.frontPublication).sectionKey)||null,
      country:scope.country,region:scope.region,requestedAt:now,requestedBy:actorId,
      originalPublicationStatus:frontStatus||null
    });
  }

  // A research candidate already exists in the canonical master. The explicit
  // administrator handoff to UNASSIGNED is a durable move of the worklist,
  // not a cloned candidate. Scope is verified above, and the normal 20-section
  // manager continues to read this SAME candidate ID.
  if(effective==="undecided" && (source==="latest_research_group"||source==="administrator")){
    payload.managementControl=Object.assign({},plain(payload.managementControl),{
      latestResearchHandoff:{completed:true,destination:"unassigned",country:scope.country,region:scope.region,completedAt:now,completedBy:actorId}
    });
  }
  payload.decisionAt=now;payload.decisionBy=actorId;payload.decisionSource=source==="ai_automation"?"ai_automation":"administrator_candidate_authority";payload.publicPublication=false;payload.automaticImport=false;
  const reviewState=decision==="dismiss"?"deleted_from_management":(decision==="remove_from_list"?"removed_from_list":(effective==="slot_candidate"?"pending":effective));
  payload.review=Object.assign({},plain(payload.review),{state:reviewState,decidedAt:now,decidedBy:actorId});
  // An administrator's explicit HOLD from the image-review worklist is
  // identifiable later in the standard hold queue. Never reject research or
  // permanently exclude a candidate because of this diagnostic annotation.
  if(decision==='hold'&&source==='administrator'&&plain(verifiedMetadata).reviewReason==='representative_image_requires_review'){
    payload.review=Object.assign({},payload.review,{
      recoveryReason:'대표 이미지 출처 또는 유형 확인 필요',
      qualityHold:{schema:'igdc-candidate-quality-hold.v1',reason:'representative_image_requires_review',originalPlacement:prior||null,recordedAt:now,recordedBy:actorId,rediscoveryBlocked:false}
    });
  }
  // Existing row.status already satisfies the database CHECK. It must not be
  // rewritten with queue-control terms such as research_pending/hold/suppressed.
  await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(candidateId),{source_payload:payload,updated_at:now});
  const verified=await verifyAuthorityWrite(candidateId,scope,effective, effective==="slot_candidate"?placementKey(payload.approvedPlacement&&payload.approvedPlacement.key):null);
  if(effective==="undecided"&&(source==="latest_research_group"||source==="administrator")){
    const saved=await candidateRow(candidateId),handoff=plain(plain(plain(saved.source_payload).managementControl).latestResearchHandoff);
    if(handoff.completed!==true||handoff.destination!=="unassigned"||handoff.country!==scope.country||handoff.region!==scope.region){
      throw Object.assign(new Error("latest_research_handoff_not_confirmed:"+candidateId),{statusCode:409});
    }
  }
  return{candidateId,decision,effectiveDecision:effective,placement:payload.approvedPlacement||null,status,assignmentId:assignment&&assignment.id||null,ok:true,ledgerVerified:verified.verified,assignmentCount:verified.assignmentCount,relocation:payload.sectionRelocation||null,frontSyncRequired:releaseNeedsFrontSync||!!(payload.sectionRelocation&&payload.sectionRelocation.frontSyncRequired),frontBuildDispatched:false,unpublicationPending:releaseNeedsFrontSync};
}

exports.handler=async function(event){
  try{
    const method=String(event&&event.httpMethod||"POST").toUpperCase();
    if(method==="OPTIONS")return json(204,{});
    if(method!=="POST")return json(405,{ok:false,error:"method_not_allowed"});
    const actor=await require("./lib/distribution-center-auth").requireCommerceHeadquarters(event);requireWrite(actor);
    const body=parse(event),scope=scopeFrom(body),decision=lower(body.decision),source=lower(body.source||"administrator");
    if(decision==='hq_price_read'||decision==='hq_price_save'){
      if(scope.region!=='NATIONWIDE'||scope.country!=='KR'||!Detail205.idValid(body.candidateId))throw Object.assign(Error('한국 전국 본사 상품을 선택하세요.'),{statusCode:400});
      const row=await candidateRow(body.candidateId);
      if(!row.id||!ALLOWED_SOURCE_REFS.has(text(row.source_ref))||!candidateScopeMatches(row,scope))throw Object.assign(Error('본사 원장 또는 국가 불일치'),{statusCode:403});
      const related=await assignments(row.id);
      if(related.length>=100||related.some(a=>!sameScope(a,scope)))throw Object.assign(Error('공유 시장 원장 · 개별 검토 필요'),{statusCode:409});
      const Review=require('./lib/commerce-hq-price-review236'),db=require('./lib/igdc-product-page-db.v1').db,c=Review.context(row,scope.country);
      const result=decision==='hq_price_read'?await Review.read(db,c):await Review.save(db,c,body,actor.memberId||actor.sub);
      return json(200,{ok:true,scope,candidateId:row.id,...result,publicPublication:false,paymentExecution:false});
    }
    if(decision==='detail_mode'){
      if(scope.region!=='NATIONWIDE'||!['original','internal'].includes(body.mode)||body.mode==='internal'&&body.rightsConfirmed!==true)throw Object.assign(new Error('상품 상세 연결 방식·자료 이용권 확인 필요'),{statusCode:400});
      const ids=array(body.candidateIds);if(!ids.length||ids.length>50||new Set(ids).size!==ids.length||ids.some(id=>!Detail205.idValid(id)))throw Object.assign(new Error('본사 상품 1~50개 선택 필요'),{statusCode:400});
      const results=[],failures=[];
      for(const id of ids){try{const row=await candidateRow(id);if(!row.id||!ALLOWED_SOURCE_REFS.has(text(row.source_ref))||!candidateScopeMatches(row,scope))throw Object.assign(new Error('본사 상품 원장 또는 선택 국가 불일치'),{statusCode:403});
        const related=await assignments(id);if(related.length>=100||related.some(a=>!sameScope(a,scope)))throw Object.assign(new Error('공유 시장 원장 · 개별 검토 필요'),{statusCode:409});
        const updated=await Detail205.save(SlotStore,row,scope.country,body.mode);results.push(updated);
      }catch(e){failures.push({candidateId:id,error:text(e.message)});}}
      return json(200,{ok:failures.length===0,scope,requested:ids.length,results,failures,publicPublication:false,paymentExecution:false});
    }
    let requests=[];
    if(decision==="sync_ai"){
      requests=array(body.placements).map(item=>({candidateId:text(item&&item.candidateId),placementKey:placementKey(item&&item.placementKey)})).filter(item=>item.candidateId&&item.placementKey).slice(0,3000);
    }else{
      const ids=Array.from(new Set(array(body.candidateIds).concat([body.candidateId]).map(text).filter(Boolean))).slice(0,3000);
      requests=ids.map(candidateId=>({candidateId,placementKey:placementKey(body.placementKey)}));
    }
    if(!requests.length)throw Object.assign(new Error("처리할 상품 후보를 선택하세요."),{statusCode:400});
    const allowed=new Set(["slot_candidate","sync_ai","undecided","hold","reject","purge","dismiss","remove_from_list","front_unmatch"]);
    if(!allowed.has(decision))throw Object.assign(new Error("지원하지 않는 관리자 상품 작업입니다."),{statusCode:400});

    const results=[],failures=[];
    for(let offset=0;offset<requests.length;offset+=8){
      const chunk=requests.slice(offset,offset+8);
      const settled=await Promise.allSettled(chunk.map(req=>applyOne(actor,req.candidateId,scope,decision,req.placementKey,source,decision==='hold'?{reviewReason:text(body.reviewReason)}:null)));
      settled.forEach((entry,index)=>{
        const req=chunk[index];
        if(entry.status==="fulfilled")results.push(entry.value);
        else failures.push({candidateId:req.candidateId,error:text(entry.reason&&entry.reason.message||entry.reason)});
      });
    }
    return json(200,{ok:failures.length===0,version:VERSION,complete:failures.length===0,requested:requests.length,processed:results.length,failed:failures.length,processedIds:results.map(r=>r.candidateId),results,failures,scope,publicPublication:false,paymentExecution:false});
  }catch(error){
    return json(Number(error&&error.statusCode)||500,{ok:false,version:VERSION,error:text(error&&error.message)||"candidate_admin_authority_failed"});
  }
};

// Server-internal bridge for already-verified PSOM placements. The public handler
// cannot call this function directly; /commerce-country-control authorizes the
// administrator and verifies exact product evidence before invoking it.
exports.applyVerifiedPsomPlacement=async function(actorId,candidateId,inputScope,sectionKey,metadata){
  const scope=scopeFrom({countryCode:inputScope&&inputScope.country,subdivisionCode:inputScope&&inputScope.region});
  if(!placementKey(sectionKey))throw Object.assign(new Error("invalid_psom_section"),{statusCode:400});
  return applyOne({sub:text(actorId)||"administrator"},text(candidateId),scope,"sync_ai",sectionKey,"ai_automation",plain(metadata));
};
