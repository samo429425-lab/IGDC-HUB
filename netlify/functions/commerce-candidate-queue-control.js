"use strict";

/*
 * Administrator-only cleanup actions for the private product candidate queue.
 * This endpoint never publishes, opens checkout, or changes the public snapshot.
 */

const AdminSession = require("./lib/distribution-center-auth");
const SlotStore = require("./lib/global-slot-console-supabase");
const ProductPipeline = require("./lib/commerce-product-pipeline-state.v1");
const CommerceAutomation = require("./lib/commerce-country-automation.v1");
const crypto = require("node:crypto");
const MarketSaleScope = require("./lib/market-sale-scope.v1");

const VERSION = "commerce-candidate-queue-control-v1.15.0-scoped-hold-replay";
const WRITE_ROLES = new Set(["owner","admin","super_admin","site_manager","site_manager_director","director"]);
const ACTIONS = new Set(["dismiss","purge","remove_from_list","hold","reject","restore","hard_delete","inspect"]);
const MANAGEABLE_PRODUCT_SOURCES = new Set([ProductPipeline.SOURCE_REF,"commerce-candidate-review-api"]);


function text(value){ return value == null ? "" : String(value).trim(); }
function lower(value){ return text(value).toLowerCase().replace(/[\s.]+/g,"_"); }
function plain(value){ return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
function array(value){ return Array.isArray(value) ? value : []; }
function json(statusCode,body){ return {statusCode,headers:{"content-type":"application/json; charset=utf-8","cache-control":"private, no-store, max-age=0","x-content-type-options":"nosniff","access-control-allow-headers":"Content-Type, Authorization","access-control-allow-methods":"POST,OPTIONS"},body:statusCode===204?"":JSON.stringify(body)}; }
function parse(event){ try{return event&&event.body?JSON.parse(event.isBase64Encoded?Buffer.from(event.body,"base64").toString("utf8"):event.body):{};}catch(_error){const error=new Error("요청 JSON 형식이 올바르지 않습니다.");error.statusCode=400;throw error;} }
function roles(actor){ return Array.from(new Set((actor&&actor.roles||[]).map(lower).filter(Boolean))); }
function requireWriteRole(actor){ if(!roles(actor).some((role)=>WRITE_ROLES.has(role))){const error=new Error("상품 후보 대기열 정리 권한이 없습니다.");error.statusCode=403;throw error;} }
function candidateIds(value){
  const input=Array.isArray(value)?value:[value],seen=new Set(),out=[];
  for(const raw of input){const id=text(raw);if(!/^[A-Za-z0-9_-]{3,180}$/.test(id)||seen.has(id))continue;seen.add(id);out.push(id);if(out.length>=3000)break;}
  return out;
}
async function readCandidate(id){
  const rows=await SlotStore.select("gslot_candidates","select=id,kind,status,source_ref,official_url,source_payload,owner_note,updated_at&limit=1&id=eq."+encodeURIComponent(id));
  return Array.isArray(rows)?rows[0]||null:null;
}
async function readAssignments(candidateId){
  const rows=await SlotStore.select("gslot_slot_assignments","select=id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,updated_at&candidate_id=eq."+encodeURIComponent(candidateId)+"&limit=100");
  if(!Array.isArray(rows))throw new Error("assignment_ledger_read_unconfirmed");
  return rows;
}
async function releaseSectionAssignment(candidateId){
  const rows=await SlotStore.remove("gslot_slot_assignments","candidate_id=eq."+encodeURIComponent(candidateId));
  if(!Array.isArray(rows))throw new Error("assignment_ledger_delete_not_confirmed");
  const remaining=await readAssignments(candidateId);
  if(remaining.length)throw new Error("assignment_ledger_cleanup_incomplete:"+candidateId);
  return{ok:true,count:rows.length};
}
function frontStateActive(value){return ["queued","publish_requested","published","matched","active"].includes(lower(value));}
function previousFrontPlacement(payload,assignments){
  const front=plain(payload&&payload.frontPublication),placement=plain(payload&&payload.approvedPlacement||payload&&payload.selectedPlacement||payload&&payload.placement||payload&&payload.primaryPlacement);
  const live=array(assignments).find((row)=>frontStateActive(row&&row.publication_status))||array(assignments)[0]||null;
  const page=text(live&&live.hub_key)||text(placement.page),section=text(live&&live.slot_key)||text(placement.sectionKey||placement.section),country=text(live&&live.country_code)||text(placement.country),region=text(live&&live.region_code)||text(placement.region)||"NATIONWIDE";
  // A stale payload publication marker is not public authority when the durable
  // assignment relation already exists. An inactive historical assignment must
  // not trap a HOLD/REJECT item forever. When there is no relation at all,
  // preserve a published payload marker until publication is reconciled.
  const active=array(assignments).length>0
    ?array(assignments).some((row)=>frontStateActive(row&&row.publication_status))
    :frontStateActive(front.status);
  if(!page||!section)return null;
  return{key:page+"|"+section,page,section,sectionKey:section,country:country||null,region:region||"NATIONWIDE",assignmentId:text(live&&live.id)||text(front.assignmentId)||null,publicationStatus:text(live&&live.publication_status)||text(front.status)||null,frontActive:active,priority:Number(live&&live.priority||placement.priority||0)||0,manualPinned:live&&live.manual_pinned===true||placement.manualPinned===true};
}
function stageFrontWithdrawal(payload,candidateId,prior,actorId,now,reason){
  if(prior)payload.previousApprovedPlacement=Object.assign({},prior,{removedAt:now,removedReason:reason});
  const shouldWithdraw=!!(prior&&prior.frontActive);
  payload.frontPublication=Object.assign({},plain(payload.frontPublication),shouldWithdraw?{
    schema:"igdc-product-front-publication-control.v4",candidateId,operation:"unmatch",status:"unpublish_requested",queued:false,persisted:true,pendingBuild:true,publicSnapshotConfirmed:false,buildVerificationRequired:true,deferredBuild:true,
    reason,page:prior.page,section:prior.sectionKey||prior.section,sectionKey:prior.sectionKey||prior.section,country:prior.country||null,region:prior.region||"NATIONWIDE",assignmentId:prior.assignmentId||null,requestedAt:now,requestedBy:text(actorId)||"administrator"
  }:{
    schema:"igdc-product-front-publication-control.v4",candidateId,operation:"unmatch",status:"unmatched",queued:false,persisted:true,pendingBuild:false,publicSnapshotConfirmed:false,buildVerificationRequired:false,deferredBuild:false,
    reason,requestedAt:now,requestedBy:text(actorId)||"administrator"
  });
  return shouldWithdraw;
}
function queuePersistedStatus(row){
  // Product life-cycle buckets are authoritative in source_payload. Prior
  // private workflow labels may be present in older rows; normalize those to
  // the known private-queue SQL value instead of recycling a stale DB label.
  const previous=text(row&&row.status),value=lower(previous);
  if(!previous||["research_pending","hold","rejected","removed","suppressed"].includes(value))return "approval_pending";
  return previous;
}
function candidateManagementBucket(row){
  const payload=plain(row&&row.source_payload),status=lower(row&&row.status),decision=lower(payload.slotDecision),review=lower(plain(payload.review).state),queueAction=lower(plain(payload.queueControl).action);
  // The administrator's latest slotDecision is authoritative. The SQL status
  // is an independent, restricted column and may legitimately remain unchanged.
  if(["removed","removed_from_list","remove_from_list","dismiss","deleted_from_management"].includes(decision))return "removed";
  if(decision==="hold")return "hold";
  if(decision==="purge"||decision==="permanent_excluded")return "purge";
  if(decision==="reject"||decision==="rejected")return "reject";
  if(decision==="undecided"||decision==="slot_candidate")return "active";
  if(["remove_from_list","dismiss"].includes(queueAction)||["removed_from_list","deleted_from_management"].includes(review))return "removed";
  if(queueAction==="purge"||review==="permanent_excluded")return "purge";
  if(queueAction==="reject"||review==="rejected")return "reject";
  if(queueAction==="hold"||review==="hold")return "hold";
  if(status==="removed")return "removed";
  if(["rejected","suppressed"].includes(status))return "reject";
  if(status==="hold")return "hold";
  return "active";
}
function candidateAlreadyRestored(row){
  const payload=plain(row&&row.source_payload),queueControl=plain(payload.queueControl);
  return ["approval_pending","research_pending"].includes(lower(row&&row.status))
    && lower(payload.slotDecision)==="undecided"
    && lower(queueControl.action)==="restored"
    && queueControl.hiddenFromCountryQueue!==true
    && queueControl.permanentExcluded!==true;
}
function requireExpectedBucket(row,expectedBucket,action){
  const expected=lower(expectedBucket),actual=candidateManagementBucket(row);
  if(!expected)return actual;
  if(!["hold","reject"].includes(expected)){const error=new Error("invalid_expected_bucket");error.code="invalid_expected_bucket";throw error;}
  if(actual!==expected){
    if(action==="restore" && actual==="active" && candidateAlreadyRestored(row))return actual;
    if(action==="hard_delete"&&expected==="reject"&&actual==="purge")return expected;
    if(actual==="removed" && ["dismiss","remove_from_list"].includes(action))return actual;
    if(actual===action&&["hold","reject","purge"].includes(action))return actual;
    const error=new Error("candidate_state_mismatch: expected "+expected+", actual "+actual);error.code="candidate_state_mismatch";throw error;
  }
  if(expected==="hold" && !["restore","dismiss","remove_from_list","reject","purge","hard_delete"].includes(action)){const error=new Error("action_not_allowed_for_hold");error.code="action_not_allowed_for_hold";throw error;}
  if(expected==="reject" && !["restore","hold","dismiss","remove_from_list","purge","hard_delete"].includes(action)){const error=new Error("action_not_allowed_for_reject");error.code="action_not_allowed_for_reject";throw error;}
  return actual;
}
function candidateWriteScopes(payload){
  // Match the administrator's indexed management reader. Old candidate rows
  // may record their jurisdiction in marketKeys/targetCountry/placement only.
  // Never infer a write scope from a thumbnail, browser IP, or user-supplied ID.
  const p=plain(payload),found=new Map();
  function add(country,region){
    country=MarketSaleScope.normalizeCountry(country);region=MarketSaleScope.normalizeRegion(region||"NATIONWIDE",country);
    if(!country||!region)return;
    found.set(country+"|"+region,{country,region});
  }
  for(const raw of array(p.marketKeys)){
    const match=text(raw).toUpperCase().match(/^([A-Z]{2})-(.+)$/);
    if(match)add(match[1],match[2]);
  }
  const market=plain(p.marketScope),supply=plain(p.countrySupply);
  add(market.marketCountry||market.country,market.marketRegion||market.region);
  add(supply.country||supply.countryCode||supply.targetMarket,supply.region||supply.regionCode||supply.targetRegion);
  for(const key of ["approvedPlacement","selectedPlacement","primaryPlacement","placement"]){
    const placement=plain(p[key]);
    add(placement.country||placement.countryCode,placement.region||placement.regionCode);
  }
  add(p.targetCountry||p.countryCode,p.targetRegion||p.regionCode);
  return Array.from(found.values());
}
function requireMatchingMarketScope(row,body){
  // Mutating/deleting a candidate impacts its entire master record. Only a
  // single explicit national/region scope may be edited in this queue. A
  // multi-market record must be separated through the regular management flow.
  const wanted=MarketSaleScope.normalizeCountry(body&&(body.countryCode||body.country)),
    wantedRegion=MarketSaleScope.normalizeRegion(body&&(body.subdivisionCode||body.regionCode||body.region),wanted);
  if(!/^[A-Z]{2}$/.test(wanted)||!wantedRegion){
    const error=new Error('explicit_country_and_region_required');error.statusCode=400;throw error;
  }
  const scopes=candidateWriteScopes(row&&row.source_payload);
  if(!scopes.length){
    const error=new Error('candidate_market_scope_unverified');error.statusCode=409;error.code='candidate_market_scope_unverified';throw error;
  }
  if(scopes.some(s=>s.country!==wanted||s.region!==wantedRegion)){
    const error=new Error('candidate_market_scope_mismatch: requested '+wanted+'/'+wantedRegion+', stored '+scopes.map(s=>s.country+'/'+s.region).join(','));
    error.statusCode=409;error.code='candidate_market_scope_mismatch';throw error;
  }
}

function requireNoForeignCandidateAssignments(assignments,body){
  const wanted=MarketSaleScope.normalizeCountry(body&&(body.countryCode||body.country)),
    region=MarketSaleScope.normalizeRegion(body&&(body.subdivisionCode||body.regionCode||body.region),wanted);
  for(const assignment of array(assignments)){
    if(MarketSaleScope.normalizeCountry(assignment.country_code)!==wanted||
       MarketSaleScope.normalizeRegion(assignment.region_code||'NATIONWIDE',wanted)!==region){
      const error=new Error('candidate_has_other_market_assignment_no_cross_scope_mutation');
      error.statusCode=409;throw error;
    }
  }
}

async function applyAction(actorId,row,action){
  const id=text(row&&row.id),payload=Object.assign({},plain(row&&row.source_payload)),now=new Date().toISOString();
  const oldAssignments=await readAssignments(id);let priorFront=previousFrontPlacement(payload,oldAssignments);
  // A legacy record may identify its market only by its old placement. Store
  // that already-verified scope BEFORE clearing placement fields.
  const scopes=candidateWriteScopes(payload);
  if(scopes.length===1){payload.marketScope=Object.assign({},plain(payload.marketScope),{marketCountry:scopes[0].country,marketRegion:scopes[0].region});}
  // Excluded-queue deletion is never a back door for removing assigned or
  // already-public items. Those require the ordinary section/front workflow.
  // Historical inactive slot rows can remain after a HOLD/REJECT decision.
  // They must not permanently block explicit deletion from the private lists.
  // Keep ACTIVE publication and currently approved section cards protected.
  const currentDecision=lower(payload.slotDecision),hasCurrentPlacement=!!(plain(payload.approvedPlacement).sectionKey||plain(payload.approvedPlacement).section);
  const livePublication=(oldAssignments.length>0
    ?oldAssignments.some((entry)=>frontStateActive(entry&&entry.publication_status))
    :(frontStateActive(plain(payload.frontPublication).status)||!!(priorFront&&priorFront.frontActive)))
    || ["unpublish_requested","unpublish_failed"].includes(lower(plain(payload.frontPublication).status));
  // Explicit administrator removal of an unPUBLISHED section candidate is
  // permitted: a PSOM placement is not a front publication. The relation is
  // removed and read back before the archived candidate state is committed.
  if(payload.publicPublication===true||plain(payload.publication).public===true)throw Object.assign(new Error("assigned_or_published_candidate_protected:"+id),{statusCode:409});
  if(livePublication){
    // HOLD/REJECT tombstones from older releases can retain a pending-unpublish
    // marker after the canonical public snapshot has demonstrably withdrawn
    // them. Only release-proof (never a missing assignment alone) can clear it.
    const front=plain(payload.frontPublication),frontStatus=lower(front.status||front.publicationStatus);
    const actualActive=oldAssignments.some((entry)=>frontStateActive(entry&&entry.publication_status));
    const explicitlyNeverPublished=frontStatus==="unpublish_requested"&&oldAssignments.length===0
      &&front.queued===false&&front.pendingBuild===false&&front.publicSnapshotConfirmed===false
      &&front.buildVerificationRequired!==true&&payload.publicPublication===false
      &&plain(payload.publication).public!==true;
    let releaseProof=explicitlyNeverPublished?{ok:true,releaseId:null,verifiedAt:now}:null;
    if(!releaseProof&&!actualActive&&["unpublish_requested","unpublish_failed","unmatch_requested","unmatch_pending","deferred_section_release"].includes(frontStatus)){
      releaseProof=await verifiedFrontWithdrawal(row,oldAssignments);
    }
    if(actualActive||!releaseProof||releaseProof.ok!==true){
      const error=new Error("assigned_or_published_candidate_protected:"+id+(releaseProof?":canonical_recheck="+text(releaseProof.reason||"not_verified"):""));
      error.statusCode=409;throw error;
    }
    // stageFrontWithdrawal below must not recreate an unpublish request for
    // a card that the verified current canonical release no longer contains.
    payload.frontPublication=Object.assign({},front,{status:"unmatched",queued:false,pendingBuild:false,
      publicSnapshotConfirmed:false,buildVerificationRequired:false,deferredBuild:false,
      canonicalWithdrawalVerifiedAt:releaseProof.verifiedAt,canonicalWithdrawalReleaseId:releaseProof.releaseId});
    priorFront=previousFrontPlacement(payload,oldAssignments);
  }
  if(action==="restore"){
    if(candidateAlreadyRestored(row))return{id,action,status:text(row&&row.status)||"approval_pending",restoredToCandidate:true,idempotent:true,assignmentCleanup:{ok:true,count:0}};
    const previousStatus=text(row&&row.status)||"approval_pending",previousBucket=candidateManagementBucket(row),assignmentCleanup=await releaseSectionAssignment(id);
    payload.slotDecision="undecided";
    delete payload.approvedPlacement;delete payload.selectedPlacement;delete payload.placement;delete payload.primaryPlacement;
    delete payload.page;delete payload.channel;delete payload.section;delete payload.psom_key;delete payload.slot;
    payload.queueControl=Object.assign({},plain(payload.queueControl),{schema:"igdc-private-product-queue-control.v1",action:"restored",previousStatus,previousBucket,hiddenFromCountryQueue:false,permanentExcluded:false,researchExcluded:false,rediscoveryAllowed:true,restoredAt:now,restoredBy:text(actorId)||"administrator",decidedAt:now,decidedBy:text(actorId)||"administrator"});
    payload.review=Object.assign({},plain(payload.review),{state:"pending",restoredFrom:previousBucket,decidedAt:now,decidedBy:text(actorId)||"administrator"});
    payload.managementControl=Object.assign({},plain(payload.managementControl),{schema:"igdc-product-management-control.v1",source:"administrator_restore",administratorLocked:true,aiReclassificationAllowed:false,decidedAt:now,decidedBy:text(actorId)||"administrator"});
    payload.frontPublication=Object.assign({},plain(payload.frontPublication),{operation:"unmatch",status:"unmatched",queued:false,pendingBuild:false,publicSnapshotConfirmed:false,buildVerificationRequired:false,deferredBuild:false,reason:"administrator_restored_to_candidate_pool",requestedAt:now,requestedBy:text(actorId)||"administrator"});
    payload.decisionAt=now;payload.decisionBy=text(actorId)||"administrator";payload.decisionSource="administrator_restore";payload.publicPublication=false;payload.automaticImport=false;
    const confirmedUpdate=await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(id),{status:"approval_pending",source_payload:payload,owner_note:"관리자가 보류·제외 상품을 전체 상품 후보·배치 관리 목록으로 복원했습니다.",updated_at:now});
    if(!array(confirmedUpdate).some((item)=>text(item&&item.id)===id))throw new Error("candidate_update_not_confirmed:"+id);
    return{id,action,status:"approval_pending",restoredToCandidate:true,previousBucket,assignmentCleanup};
  }
  if(action==="dismiss"){
    /* SAFE DELETE: never physically delete the shared master candidate row from
       a HOLD/REJECT management screen.  The master ledger is also the source for
       the normal candidate/18-section manager.  A physical DELETE here made a
       secondary cleanup action capable of erasing the primary management view.
       Archive only the selected candidate, clear only its slot assignment, and
       keep research/evidence history so the candidate can be rediscovered or
       restored later without affecting unrelated candidates. */
    const assignmentCleanup=await releaseSectionAssignment(id);
    const previousStatus=text(row&&row.status)||"approval_pending";
    const queueControl=Object.assign({},plain(payload.queueControl),{
      schema:"igdc-private-product-queue-control.v1",action:"dismiss",previousStatus,hiddenFromCountryQueue:true,permanentExcluded:false,researchExcluded:false,permanentExclusionUrl:null,rediscoveryAllowed:true,decidedAt:now,decidedBy:text(actorId)||"administrator"
    });
    payload.queueControl=queueControl;payload.slotDecision="removed";
    delete payload.approvedPlacement;delete payload.selectedPlacement;delete payload.placement;delete payload.primaryPlacement;delete payload.page;delete payload.channel;delete payload.section;delete payload.psom_key;delete payload.slot;
    payload.review=Object.assign({},plain(payload.review),{state:"deleted_from_management",decidedAt:now,decidedBy:text(actorId)||"administrator"});
    stageFrontWithdrawal(payload,id,priorFront,actorId,now,"administrator_management_dismiss");
    const confirmedUpdate=await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(id),{status:queuePersistedStatus(row),source_payload:payload,owner_note:"관리자가 보류·제외 관리 목록에서 삭제했습니다. 공유 후보 원장은 보존하며 재수집을 허용합니다.",updated_at:now});
    if(!array(confirmedUpdate).some((item)=>text(item&&item.id)===id))throw new Error("candidate_update_not_confirmed:"+id);
    return{id,action,status:queuePersistedStatus(row),managementStatus:"removed",deletedFromManagement:true,masterLedgerPreserved:true,rediscoveryAllowed:true,assignmentCleanup};
  }
  const previousStatus=text(row&&row.status)||"approval_pending";
  const queueControl=Object.assign({},plain(payload.queueControl),{
    schema:"igdc-private-product-queue-control.v1",
    action,
    previousStatus,
    hiddenFromCountryQueue:true,
    permanentExcluded:action==="purge",
    researchExcluded:action==="reject"||action==="purge",
    rediscoveryAllowed:action==="dismiss"||action==="remove_from_list",
    permanentExclusionUrl:action==="purge"?text(payload.externalProductUrl||payload.url||row&&row.official_url)||null:plain(payload.queueControl).permanentExclusionUrl||null,
    decidedAt:now,
    decidedBy:text(actorId)||"administrator"
  });
  payload.queueControl=queueControl;
  payload.slotDecision=action==="purge"?"purge":action==="reject"?"reject":action==="remove_from_list"?"removed":"hold";
  if(action==="hold"||action==="reject"||action==="purge"||action==="remove_from_list"){
    delete payload.approvedPlacement; delete payload.selectedPlacement; delete payload.placement; delete payload.primaryPlacement;
    delete payload.page; delete payload.channel; delete payload.section; delete payload.psom_key; delete payload.slot;
  }
  payload.review=Object.assign({},plain(payload.review),{
    state:action==="purge"?"permanent_excluded":action==="reject"?"rejected":action==="remove_from_list"?"removed_from_list":"hold",
    decidedAt:now,
    decidedBy:text(actorId)||"administrator"
  });
  const assignmentCleanup=await releaseSectionAssignment(id);
  stageFrontWithdrawal(payload,id,priorFront,actorId,now,"administrator_management_"+action);
  const status=action==="purge"?"suppressed":action==="reject"?"rejected":action==="remove_from_list"?"removed":"hold";
  const note=action==="purge"
    ?"관리자가 이 상품 후보를 보류·제외 관리에서 영구 제외했습니다. 자동 상품 리서치가 같은 후보를 다시 승격하지 않도록 원장 기록을 보존합니다."
    :action==="reject"
      ?"관리자가 이 상품 후보를 현재 후보·배치 목록에서 제외하고 보류·제외 관리로 이동했습니다. 영구 삭제는 수행하지 않았습니다."
      :action==="remove_from_list"
        ?"관리자가 이 상품 후보 원장은 보존하고 현재 후보 관리 목록에서만 제거했습니다. 이후 리서치 재발견은 허용됩니다."
        :"관리자가 이 상품 후보를 보류했습니다. 원장과 기존 검토 기록은 보존합니다.";
  const confirmedUpdate=await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(id),{status:queuePersistedStatus(row),source_payload:payload,owner_note:note,updated_at:now});
  if(!array(confirmedUpdate).some((item)=>text(item&&item.id)===id))throw new Error("candidate_update_not_confirmed:"+id);
  return {id,action,status:queuePersistedStatus(row),managementStatus:status,assignmentCleanup,frontBuildDispatched:false};
}


/*
 * Read-only verification of the CURRENT deployed Canonical release. Historical
 * candidate.frontPublication flags are not reliable proof of a still-live card.
 * Conversely, missing assignment rows alone do not establish unpublication.
 * Only a release after the candidate's last administrative change, together
 * with SHA-256 verified public snapshot bytes, can reconcile old pending flags.
 * Never infer success from an unavailable manifest, an old deployment, a
 * failed fetch, a partial/corrupted snapshot, or a client-supplied URL.
 */
let canonicalReleaseCache = {until:0, task:null};
async function fetchPublishedAsset(origin,pathname,maxBytes){
  const url = new URL(pathname,origin);
  if(url.origin!==origin)throw new Error("canonical_asset_origin_mismatch");
  const response=await fetch(url.href,{method:"GET",redirect:"error",cache:"no-store",headers:{Accept:"application/json"},signal:AbortSignal.timeout(4500)});
  if(!response||!response.ok)throw new Error("canonical_asset_http_"+Number(response&&response.status||0));
  const length=Number(response.headers&&response.headers.get("content-length")||0);
  if(length>maxBytes)throw new Error("canonical_asset_too_large");
  const bytes=Buffer.from(await response.arrayBuffer());
  if(!bytes.length||bytes.length>maxBytes)throw new Error("canonical_asset_size_invalid");
  let data;try{data=JSON.parse(bytes.toString("utf8"));}catch(_e){throw new Error("canonical_asset_json_invalid");}
  return {data,sha256:crypto.createHash("sha256").update(bytes).digest("hex")};
}
async function loadCanonicalRelease(){
  const base=text(process.env.URL);
  let origin;
  try{const parsed=new URL(base);if(parsed.protocol!=="https:"||parsed.username||parsed.password||!parsed.hostname)throw new Error("not_https");origin=parsed.origin;}
  catch(_e){return {ok:false,reason:"canonical_production_url_unavailable"};}
  const now=Date.now();
  if(canonicalReleaseCache.task&&now<canonicalReleaseCache.until)return canonicalReleaseCache.task;
  canonicalReleaseCache.until=now+12000;
  canonicalReleaseCache.task=(async()=>{
    try{
      const manifestAsset=await fetchPublishedAsset(origin,"/data/canonical-snapshot/current-manifest.json",4*1024*1024);
      const m=plain(manifestAsset.data),verification=plain(m.verification),mapping=m.mapping,outputs=array(m.outputs);
      if(m.schema!=="canonical-snapshot-release-manifest-v1"||m.status!=="published"||!text(m.releaseId)||
          verification.publicMirrorConsensus!==true||verification.noImplicitPromotion!==true||
          !Array.isArray(mapping)||!Number.isInteger(Number(m.input&&m.input.accepted))||
          Number(m.input.accepted)!==mapping.length||outputs.length!==3)throw new Error("canonical_manifest_unverified");
      const output=outputs.find(item=>text(item&&item.path)==="data/search-bank.snapshot.json");
      if(!output||!/^[a-f0-9]{64}$/.test(text(output.sha256))||Number(output.count)!==mapping.length)throw new Error("canonical_manifest_mirror_invalid");
      const snapshotAsset=await fetchPublishedAsset(origin,"/data/search-bank.snapshot.json",32*1024*1024);
      const doc=plain(snapshotAsset.data),meta=plain(doc.meta),items=doc.items;
      if(snapshotAsset.sha256!==output.sha256||meta.schema!=="search-bank.snapshot.canonical.v1"||
          meta.releaseId!==m.releaseId||meta.publicOnlyVerified!==true||!Array.isArray(items)||items.length!==mapping.length){
        throw new Error("canonical_snapshot_manifest_mismatch");
      }
      const publishedIds=new Set(),manifestIds=new Set();
      for(const entry of mapping){const id=text(entry&&entry.candidateId);if(!id)throw new Error("canonical_manifest_identity_invalid");manifestIds.add(id);}
      for(const item of items){const p=plain(item&&item.canonicalPublication),id=text(p.candidateId);
        if(p.status!=="published"||p.releaseId!==m.releaseId||!manifestIds.has(id))throw new Error("canonical_snapshot_identity_invalid");
        publishedIds.add(id);
      }
      if(publishedIds.size!==manifestIds.size)throw new Error("canonical_snapshot_identity_count_mismatch");
      const generatedAt=Date.parse(text(m.generatedAt));
      if(!Number.isFinite(generatedAt)||generatedAt>Date.now()+120000)throw new Error("canonical_release_time_invalid");
      return {ok:true,releaseId:text(m.releaseId),generatedAt,publishedIds};
    }catch(error){return {ok:false,reason:text(error&&error.message)||"canonical_release_check_failed"};}
  })();
  const result=await canonicalReleaseCache.task;
  if(!result.ok)canonicalReleaseCache.until=Date.now()+1200;
  return result;
}
async function verifiedFrontWithdrawal(row,assignments){
  const payload=plain(row&&row.source_payload),front=plain(payload.frontPublication);
  const status=lower(front.status||front.publicationStatus),id=text(row&&row.id);
  if(!["unpublish_requested","unpublish_failed","unmatch_requested","unmatch_pending","deferred_section_release"].includes(status))return {ok:false,reason:"candidate_not_in_unpublication_state"};
  // Legacy HOLD rows often have no explicit publicPublication=false field and
  // a stale queued flag. Those are NOT permission to delete: only a later,
  // hash-verified canonical release proving the candidate absent may clear it.
  // Explicit true flags, live relations and approved placements always block.
  if(array(assignments).length||payload.publicPublication===true||plain(payload.publication).public===true||
      plain(payload.approvedPlacement).sectionKey||plain(payload.approvedPlacement).section||
      plain(payload.selectedPlacement).sectionKey||plain(payload.selectedPlacement).section)return {ok:false,reason:"candidate_has_live_or_unverified_placement"};
  const changedAt=Date.parse(text(row&&row.updated_at));
  const requestedAt=front.requestedAt?Date.parse(text(front.requestedAt)):changedAt;
  if(!Number.isFinite(changedAt)||!Number.isFinite(requestedAt))return {ok:false,reason:"withdrawal_time_unverified"};
  const release=await loadCanonicalRelease();
  if(!release.ok)return release;
  // A later published release supersedes old pending flags, not vice versa.
  if(release.generatedAt<=Math.max(changedAt,requestedAt))return {ok:false,reason:"canonical_release_predates_withdrawal"};
  if(release.publishedIds.has(id)||[...release.publishedIds].some(key=>key.startsWith(id+"::")))
    return {ok:false,reason:"candidate_present_in_public_canonical_release"};
  return {ok:true,releaseId:release.releaseId,verifiedAt:new Date(release.generatedAt).toISOString()};
}

/* Physical removal is an intentionally separate, explicitly confirmed action.
   The ordinary dismiss/purge actions must continue preserving their audit rows.
   Only an already-excluded private product can use this pathway. */
const RELATED_CANDIDATE_TABLES=[
  "gslot_slot_assignments","gslot_candidate_availability",
  "gslot_candidate_revenue","gslot_candidate_evidence"
];
function hardDeleteGuard(row,assignments,expectedBucket,body,canonicalReleaseEvidence){
  const id=text(row&&row.id),payload=plain(row&&row.source_payload),front=plain(payload.frontPublication);
  const current=lower(payload.slotDecision),bucket=candidateManagementBucket(row),statusValue=lower(row&&row.status),queueAction=lower(plain(payload.queueControl).action);
  // Older excluded candidates may have only suppressed/rejected durable status
  // rather than slotDecision; these must remain manageable by exact candidate ID.
  const recordedExclusion=current?["reject","purge"].includes(current):
    (["reject","purge"].includes(queueAction)||["rejected","suppressed"].includes(statusValue));
  if(!["reject","hold"].includes(expectedBucket)||(bucket!==expectedBucket&&!(expectedBucket==="reject"&&bucket==="purge"))||!(expectedBucket==="hold"?current==="hold"||queueAction==="hold"||statusValue==="hold":recordedExclusion)){
    const e=new Error("hard_delete_requires_confirmed_private_hold_or_excluded_candidate:"+id);e.statusCode=409;throw e;
  }
  if(body.hardDeleteConfirmed!==true||text(body.confirmation)!=="PERMANENT_DELETE_EXCLUDED_CANDIDATES"){
    const e=new Error("hard_delete_explicit_confirmation_required");e.statusCode=400;throw e;
  }
  const status=lower(front.status||front.publicationStatus);
  const publicFlag=payload.publicPublication===true||plain(payload.publication).public===true;
  // Old HOLD/REJECT rows may retain an unpublish_requested marker even though
  // every private publication flag is explicitly false and no assignment row
  // remains. Do NOT infer this from an absent field: require explicit false
  // evidence. Live/pending relations and any active/public status still block.
  const confirmedNeverQueuedWithdrawal=status==="unpublish_requested"
    &&array(assignments).length===0
    &&front.queued===false&&front.pendingBuild===false
    &&front.publicSnapshotConfirmed===false
    &&front.buildVerificationRequired!==true
    &&payload.publicPublication===false&&publicFlag===false;
  const canonicallyUnpublished=canonicalReleaseEvidence&&canonicalReleaseEvidence.ok===true;
  const publicationPending=(["unpublish_requested","unpublish_failed","unmatch_requested","unmatch_pending","deferred_section_release"].includes(status)
    &&!confirmedNeverQueuedWithdrawal&&!canonicallyUnpublished)
    ||(!canonicallyUnpublished&&(front.publicSnapshotConfirmed===true||front.pendingBuild===true||front.buildVerificationRequired===true));
  const placement=plain(payload.approvedPlacement),selected=plain(payload.selectedPlacement);
  const assigned=!!(placement.sectionKey||placement.section||selected.sectionKey||selected.section);
  const relationPublished=array(assignments).some(r=>frontStateActive(r.publication_status)||lower(r.state)==="published");
  if(publicationPending||frontStateActive(status)||publicFlag||relationPublished||assigned){
    const reason=relationPublished?"active_assignment":assigned?"approved_placement":
      publicationPending?"front_unpublish_not_verified":frontStateActive(status)?"front_publication_active":"public_flag";
    const e=new Error("hard_delete_blocked_front_or_approved_candidate:"+reason+":"+id);e.statusCode=409;throw e;
  }
  if(array(assignments).length>=100){const e=new Error("hard_delete_assignment_scan_limit:"+id);e.statusCode=409;throw e;}
  if(!text(row.updated_at)){const e=new Error("hard_delete_missing_concurrency_version:"+id);e.statusCode=409;throw e;}
}
async function hardDeleteCandidate(actorId,row,body,expectedBucket,knownAssignments){
  // The handler already queried/validated these exact candidate assignments.
  const id=text(row.id),assignments=Array.isArray(knownAssignments)?knownAssignments:await readAssignments(id);
  let releaseEvidence=null;
  try{hardDeleteGuard(row,assignments,expectedBucket,body);}
  catch(error){
    if(!text(error&&error.message).includes(":front_unpublish_not_verified:"))throw error;
    releaseEvidence=await verifiedFrontWithdrawal(row,assignments);
    if(!releaseEvidence.ok){error.message+="; canonical_recheck="+text(releaseEvidence.reason);throw error;}
    hardDeleteGuard(row,assignments,expectedBucket,body,releaseEvidence);
  }
  // Preflight FK relations, failing closed before any destructive call.
  // Independent SELECT-only preflights can run concurrently. Destructive
  // writes below are still sequential and every table is read back.
  const OPTIONAL_RELATIONS=new Set(["gslot_candidate_availability","gslot_candidate_revenue","gslot_candidate_evidence"]);
  function missingOptionalRelation(error){
    const msg=text(error&&error.message).toLowerCase();
    return /(?:could not find the table|relation [^ ]+ does not exist|42p01|pgrst205)/.test(msg);
  }
  const preflight=await Promise.all(RELATED_CANDIDATE_TABLES.map(async(table)=>{
    let rows;
    try{rows=await SlotStore.select(table,"select=candidate_id&candidate_id=eq."+encodeURIComponent(id)+"&limit=1001");}
    catch(error){
      if(OPTIONAL_RELATIONS.has(table)&&missingOptionalRelation(error))return {table,absent:true,count:0};
      throw error;
    }
    if(!Array.isArray(rows)||rows.length>1000)throw new Error("hard_delete_relation_preflight_failed:"+table);
    return {table,count:rows.length,absent:false};
  }));
  const before=preflight.filter(item=>!item.absent);
  const fresh=await readCandidate(id);
  if(!fresh||text(fresh.updated_at)!==text(row.updated_at)){
    const e=new Error("hard_delete_candidate_changed_since_preflight:"+id);e.statusCode=409;throw e;
  }
  hardDeleteGuard(fresh,assignments,expectedBucket,body,releaseEvidence);
  // REST operations are not a DB transaction: delete only this exact candidate's
  // relations, verify each, then conditionally delete the master last.
  const cleanup=[];
  for(const record of before){
    const query="candidate_id=eq."+encodeURIComponent(id);
    const deleted=await SlotStore.remove(record.table,query);
    if(!Array.isArray(deleted))throw new Error("hard_delete_relation_delete_unconfirmed:"+record.table);
    const remaining=await SlotStore.select(record.table,"select=candidate_id&"+query+"&limit=1");
    if(!Array.isArray(remaining)||remaining.length)throw new Error("hard_delete_relation_still_exists:"+record.table);
    cleanup.push({table:record.table,deleted:deleted.length});
  }
  const latest=await readCandidate(id);
  if(!latest||text(latest.updated_at)!==text(row.updated_at)){
    const e=new Error("hard_delete_candidate_changed_after_relation_cleanup:"+id);e.statusCode=409;throw e;
  }
  const result=await SlotStore.remove("gslot_candidates","id=eq."+encodeURIComponent(id)+"&updated_at=eq."+encodeURIComponent(text(row.updated_at)));
  if(!Array.isArray(result)||!result.some(x=>text(x&&x.id)===id))throw new Error("hard_delete_master_delete_unconfirmed:"+id);
  const after=await readCandidate(id);
  if(after)throw new Error("hard_delete_master_readback_still_exists:"+id);
  await Promise.all(before.map(async(record)=>{
    const remaining=await SlotStore.select(record.table,"select=candidate_id&candidate_id=eq."+encodeURIComponent(id)+"&limit=1");
    if(!Array.isArray(remaining)||remaining.length)throw new Error("hard_delete_final_relation_readback_failed:"+record.table);
  }));
  return{id,action:"hard_delete",deleted:true,masterLedgerDeleted:true,ledgerVerified:true,relationCleanup:cleanup,
    canonicalUnpublicationVerification:releaseEvidence&&releaseEvidence.ok?{releaseId:releaseEvidence.releaseId,verifiedAt:releaseEvidence.verifiedAt}:null,
    unavailableOptionalRelations:preflight.filter(item=>item.absent).map(item=>item.table),
    // Independent runtime research identity/suppression is reconciled separately.
    researchPolicy:"existing_research_runtime_policy_not_automatically_reset",actor:!!actorId};
}

// Read-only preflight runs exactly the same scope, bucket and publication gates
// before a destructive button is enabled. It never writes to Supabase or
// invokes the Netlify release dispatcher. A result is an eligibility estimate;
// the real write always rechecks every condition against fresh rows.
async function inspectPrivateCleanup(row,body,expectedBucket,decision){
  const id=text(row&&row.id);
  if(!row)throw Object.assign(new Error("candidate_not_found"),{statusCode:404});
  if(lower(row.kind)!=="product"||!MANAGEABLE_PRODUCT_SOURCES.has(text(row.source_ref))){
    throw Object.assign(new Error("unsupported_candidate_source"),{statusCode:409});
  }
  requireMatchingMarketScope(row,body);
  const assignments=await readAssignments(id);
  if(assignments.length>=100)throw Object.assign(new Error("candidate_assignment_scan_limit"),{statusCode:409});
  requireNoForeignCandidateAssignments(assignments,body);
  requireExpectedBucket(row,expectedBucket,decision);
  let releaseEvidence=null;
  if(decision==="hard_delete"){
    const confirmedBody=Object.assign({},body,{hardDeleteConfirmed:true,confirmation:"PERMANENT_DELETE_EXCLUDED_CANDIDATES"});
    try{hardDeleteGuard(row,assignments,expectedBucket,confirmedBody);}
    catch(error){
      if(!text(error.message).includes(":front_unpublish_not_verified:"))throw error;
      releaseEvidence=await verifiedFrontWithdrawal(row,assignments);
      if(!releaseEvidence.ok)throw Object.assign(new Error("front_unpublish_not_verified:"+text(releaseEvidence.reason)),{statusCode:409});
      hardDeleteGuard(row,assignments,expectedBucket,confirmedBody,releaseEvidence);
    }
  }else if(decision==="purge"){
    const payload=plain(row.source_payload),front=plain(payload.frontPublication),prior=previousFrontPlacement(payload,assignments);
    const status=lower(front.status||front.publicationStatus);
    const live=assignments.length>0
      ?assignments.some(entry=>frontStateActive(entry&&entry.publication_status))
      :(frontStateActive(status)||!!(prior&&prior.frontActive));
    if(payload.publicPublication===true||plain(payload.publication).public===true)throw Object.assign(new Error("assigned_or_published_candidate_protected:"+id),{statusCode:409});
    if(live||["unpublish_requested","unpublish_failed"].includes(status)){
      const activeAssignment=assignments.some(entry=>frontStateActive(entry&&entry.publication_status));
      const neverQueued=status==="unpublish_requested"&&assignments.length===0&&front.queued===false
        &&front.pendingBuild===false&&front.publicSnapshotConfirmed===false
        &&front.buildVerificationRequired!==true&&payload.publicPublication===false
        &&plain(payload.publication).public!==true;
      if(!activeAssignment&&!neverQueued)releaseEvidence=await verifiedFrontWithdrawal(row,assignments);
      if(activeAssignment||(!neverQueued&&!(releaseEvidence&&releaseEvidence.ok))){
        throw Object.assign(new Error("assigned_or_published_candidate_protected:"+id+
          (releaseEvidence?":canonical_recheck="+text(releaseEvidence.reason):"")),{statusCode:409});
      }
    }
  }
  return {id,allowed:true,decision,privateCandidate:true,assignmentCount:assignments.length,
    canonicalWithdrawalVerified:!!(releaseEvidence&&releaseEvidence.ok),
    note:"실제 삭제 시 공개 상태와 원장을 다시 검증합니다."};
}
function cleanupFailureCategory(error){
  const message=text(error&&error.message);
  if(/(?:front_|published|approved_placement|active_assignment|assigned_or_)/i.test(message))return "front_publication_protected";
  if(/(?:scope|market|subdivision|other_market)/i.test(message))return "market_scope_mismatch";
  if(/(?:relation|foreign key|23503|PGRST|42P01)/i.test(message))return "ledger_dependency";
  if(/(?:changed_since|changed_after|concurrency)/i.test(message))return "candidate_changed_retry";
  if(/(?:state_mismatch|requires_confirmed)/i.test(message))return "candidate_state_mismatch";
  return "other_error";
}
exports.handler=async function(event){
  try{
    const method=String(event&&event.httpMethod||"GET").toUpperCase();
    if(method==="OPTIONS")return json(204,{});
    if(method!=="POST")return json(405,{ok:false,error:"method_not_allowed"});
    const body=parse(event),action=lower(body.decision||body.action),ids=candidateIds(body.candidateIds||body.candidateId),expectedBucket=lower(body.expectedBucket);
    if(!ACTIONS.has(action)){const error=new Error("지원하지 않는 상품 후보 대기열 작업입니다.");error.statusCode=400;throw error;}
    if(action==="inspect"&&!(["purge","hard_delete"].includes(lower(body.inspectDecision)))){
      const error=new Error("inspect_requires_purge_or_hard_delete");error.statusCode=400;throw error;
    }
    if(!ids.length){const error=new Error("처리할 상품 후보를 선택해 주세요.");error.statusCode=400;throw error;}
    const actor=await AdminSession.requireCommerceHeadquarters(event);requireWriteRole(actor);const actorId=text(actor&&actor.sub);
    if(action==="hard_delete"&&ids.length>100){const e=new Error("hard_delete_batch_limit_100");e.statusCode=400;throw e;}
    if(action==="inspect"){
      if(ids.length>30)return json(400,{ok:false,error:"inspect_batch_limit_30"});
      const decision=lower(body.inspectDecision),results=[];
      for(const id of ids){
        try{results.push(await inspectPrivateCleanup(await readCandidate(id),body,expectedBucket,decision));}
        catch(error){results.push({id,allowed:false,decision,reason:text(error.message),category:cleanupFailureCategory(error),
          requiresManualFrontMatch:cleanupFailureCategory(error)==="front_publication_protected"});}
      }
      return json(200,{ok:true,inspectionOnly:true,version:VERSION,requested:ids.length,results,
        allowed:results.filter(x=>x.allowed).length,blocked:results.filter(x=>!x.allowed).length,
        publicPublication:false,netlifyBuildQueued:false});
    }
    const processed=[],failures=[];
    for(let offset=0;offset<ids.length;offset+=(action==="hard_delete"?1:8)){
      const chunk=ids.slice(offset,offset+(action==="hard_delete"?1:8));
      const settled=await Promise.allSettled(chunk.map(async(id)=>{
        const row=await readCandidate(id);
        if(!row)throw Object.assign(new Error("candidate_not_found"),{candidateId:id});
        if(lower(row&&row.kind)!=="product"||!MANAGEABLE_PRODUCT_SOURCES.has(text(row.source_ref)))throw Object.assign(new Error("unsupported_candidate_source"),{candidateId:id});
        requireMatchingMarketScope(row,body);
        const existingAssignments=await readAssignments(id);
        if(existingAssignments.length>=100)throw Object.assign(new Error('candidate_assignment_scan_limit'),{statusCode:409});
        requireNoForeignCandidateAssignments(existingAssignments,body);
        const actualBucket=requireExpectedBucket(row,expectedBucket,action);
        if(expectedBucket&&actualBucket!==expectedBucket&&existingAssignments.length)throw Object.assign(new Error("candidate_changed_after_previous_action"),{statusCode:409});
        if(action==="hard_delete")return await hardDeleteCandidate(actorId,row,body,expectedBucket,existingAssignments);
        const applied=await applyAction(actorId,row,action);
        // Persisted candidate state is the authority, not PATCH return or UI state.
        // A removed candidate intentionally remains in gslot_candidates: this
        // guarantees rediscovery and an auditable operator history.
        const verified=await readCandidate(id);
        const actual=lower(plain(verified&&verified.source_payload).slotDecision);
        const expected=action==="restore"?"undecided":(["dismiss","remove_from_list"].includes(action)?"removed":action);
        if(!verified||actual!==expected){
          const error=new Error("candidate_write_readback_mismatch:"+id+":"+(actual||"missing")+":"+expected);
          error.statusCode=409;throw error;
        }
        const remainingAssignments=await readAssignments(id);
        if(remainingAssignments.length){
          const error=new Error("candidate_assignment_cleanup_readback_mismatch:"+id);
          error.statusCode=409;throw error;
        }
        applied.ledgerVerified=true;
        // Keep the latest research view aligned with every management decision,
        // not only permanent exclusion. Otherwise hold/reject/list-removal rows
        // can be reloaded from the research job and appear to "come back".
        try{applied.researchVisibility=await CommerceAutomation.syncCandidateManagementResearchVisibilityByInput(actorId,body,id,action==="restore"?"undecided":action);}
        catch(syncError){applied.researchVisibility={ok:false,error:text(syncError&&syncError.message||syncError)};}
        // A secondary research-history sync error cannot invalidate a confirmed
        // candidate-ledger write. Return the primary result with a warning so the
        // operator does not retry destructive actions on an already-deleted row.
        if(applied.researchVisibility&&applied.researchVisibility.ok===false)applied.warning="research_visibility_sync_failed:"+text(applied.researchVisibility.error);
        return applied;
      }));
      settled.forEach((entry,index)=>{const id=chunk[index];if(entry.status==="fulfilled")processed.push(entry.value);else failures.push({id,error:text(entry.reason&&entry.reason.message||entry.reason),code:text(entry.reason&&entry.reason.code||entry.reason&&entry.reason.statusCode||"")});});
    }
    if(!processed.length){const firstFailure=text(failures[0]&&failures[0].error),error=new Error("선택 항목을 처리하지 못했습니다. "+(firstFailure?"원인: "+firstFailure+" · ":"")+"현재 원장 상태를 확인해 주세요.");error.statusCode=409;error.failures=failures;throw error;}
    return json(200,{ok:true,version:VERSION,decision:action,requested:ids.length,processed:processed.length,processedIds:processed.map((row)=>row.id),results:processed,failures,publicPublication:false,paymentExecution:false});
  }catch(error){return json(error&&error.statusCode||500,{ok:false,error:text(error&&error.message||error),code:text(error&&error.code)||null,failures:error&&error.failures||undefined});}
};
