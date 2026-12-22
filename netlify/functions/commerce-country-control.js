"use strict";

const AdminSession = require("./lib/global-slot-console-auth");
const SchedulerGuard = require("./lib/commerce-scheduler-db-guard.v1");
const Automation = require("./lib/commerce-country-automation.v1");
const PaidSupplierBudget = require("./lib/commerce-country-paid-search-budget.v1");
const SupplierAiAssist = require("./lib/commerce-country-ai-supplier-assist.v1");
const AutoBottleneck = require("./lib/commerce-automation-bottleneck-diagnostic.v1");
const Phase15Audit = require("./lib/commerce-country-phase15-diagnostic.v1");
const SupplierStaged = require("./lib/commerce-country-auto-supplier-pipeline.v1");
const ProductStaged = require("./lib/commerce-country-auto-product-pipeline.v1");
const MarketSignals = require("./lib/commerce-market-signal-intelligence.v1");
const PolicyDiscussion = require("./lib/commerce-policy-discussion.v1");
const ProductGoLiveAudit = require("./product-go-live-audit");
const CandidateReview = require("./commerce-candidate-review");
const SlotStore = require("./lib/global-slot-console-supabase");
const MarketSaleScope = require("./lib/market-sale-scope.v1");
const ProductRanking = require("./lib/commerce-product-ranking.v1");

const READ_ROLES = new Set(["owner","admin","super_admin","site_manager","site_manager_director","director","commerce_manager"]);
const WRITE_ROLES = new Set(["owner","admin","super_admin","site_manager","site_manager_director","director"]);

function text(value){return value==null?"":String(value).trim();}
function lower(value){return text(value).toLowerCase().replace(/[\s.]+/g,"_");}
function json(statusCode,body){return{statusCode,headers:{"content-type":"application/json; charset=utf-8","cache-control":"private, no-store, max-age=0","x-content-type-options":"nosniff","access-control-allow-headers":"Content-Type, Authorization","access-control-allow-methods":"GET,POST,OPTIONS"},body:statusCode===204?"":JSON.stringify(body)};}
function parse(event){try{return event&&event.body?JSON.parse(event.isBase64Encoded?Buffer.from(event.body,"base64").toString("utf8"):event.body):{};}catch(_e){const error=new Error("요청 JSON 형식이 올바르지 않습니다.");error.statusCode=400;throw error;}}
function roleList(actor){return Array.from(new Set((actor&&actor.roles||[]).map(lower).filter(Boolean)));}
function requireRole(actor,write){const allowed=write?WRITE_ROLES:READ_ROLES;const roles=roleList(actor);if(!roles.some((role)=>allowed.has(role))){const error=new Error(write?"국가·지역 자동화 설정 권한이 없습니다.":"국가·지역 책임 공급업체 관제는 관리자·운영진만 사용할 수 있습니다.");error.statusCode=403;throw error;}return roles;}
function plain(value){return value&&typeof value==="object"&&!Array.isArray(value)?value:{};}
async function authoritativeReplacementEligibility(body,candidateIdsInput){
  const requested=Array.from(new Set((Array.isArray(candidateIdsInput)?candidateIdsInput:[]).map(text).filter(Boolean))).slice(0,1800),eligible=[],blocked=[];
  for(let offset=0;offset<requested.length;offset+=400){
    const chunk=requested.slice(offset,offset+400);
    const plan=await Automation.productFrontSyncTargets(Object.assign({},plain(body),{operation:"match",mode:"candidates",candidateIds:chunk,ledgerMode:"candidate"}),null);
    const allowed=new Set((Array.isArray(plan&&plan.targets)?plan.targets:[]).map((row)=>text(row&&row.candidateId)).filter(Boolean));
    for(const id of chunk){if(allowed.has(id))eligible.push(id);else blocked.push(id);}
  }
  return{requested,eligible:Array.from(new Set(eligible)),blocked:Array.from(new Set(blocked))};
}

const ADMIN_GUARD_FIELDS = ["slotDecision","approvedPlacement","selectedPlacement","placement","primaryPlacement","page","channel","section","psom_key","slot","managementControl","queueControl","decisionAt","decisionBy","decisionSource"];
function array(value){return Array.isArray(value)?value:[];}
function clone(value){return value&&typeof value==="object"?JSON.parse(JSON.stringify(value)):value;}
function scopedAssignment(row,scope){
  if(!row||text(row.country_code).toUpperCase()!==text(scope.country).toUpperCase())return false;
  const region=MarketSaleScope.normalizeRegion(text(row.region_code||"NATIONWIDE"),scope.country)||"NATIONWIDE";
  return region===scope.region;
}
async function captureAdminPlacementGuard(candidateIds,scope){
  const ids=Array.from(new Set(array(candidateIds).map(text).filter(Boolean))).slice(0,2000);
  const snapshots=new Map();
  for(let off=0;off<ids.length;off+=300){
    const chunk=ids.slice(off,off+300),filter=chunk.map(id=>encodeURIComponent(id)).join(",");
    const rows=array(await SlotStore.select("gslot_candidates","select=id,status,source_payload&id=in.("+filter+")&limit=300"));
    const assigns=array(await SlotStore.select("gslot_slot_assignments","select=id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,created_at,updated_at,updated_by&candidate_id=in.("+filter+")&limit=3000"));
    for(const row of rows){
      const payload=plain(row.source_payload),admin={};
      for(const key of ADMIN_GUARD_FIELDS)if(Object.prototype.hasOwnProperty.call(payload,key))admin[key]=clone(payload[key]);
      snapshots.set(text(row.id),{candidateId:text(row.id),status:text(row.status),admin,assignments:assigns.filter(a=>text(a.candidate_id)===text(row.id)&&scopedAssignment(a,scope)).map(clone)});
    }
  }
  return snapshots;
}
async function restoreAdminPlacementGuard(snapshots,scope){
  const restored=[],failures=[];
  for(const snap of snapshots.values()){
    try{
      const rows=array(await SlotStore.select("gslot_candidates","select=id,status,source_payload&id=eq."+encodeURIComponent(snap.candidateId)+"&limit=1"));
      const row=plain(rows[0]);if(!Object.keys(row).length)continue;
      const payload=Object.assign({},plain(row.source_payload));
      for(const key of ADMIN_GUARD_FIELDS){
        if(Object.prototype.hasOwnProperty.call(snap.admin,key))payload[key]=clone(snap.admin[key]);
        else delete payload[key];
      }
      await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(snap.candidateId),{status:snap.status,source_payload:payload,updated_at:new Date().toISOString()});
      const current=array(await SlotStore.select("gslot_slot_assignments","select=id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,created_at,updated_at,updated_by&candidate_id=eq."+encodeURIComponent(snap.candidateId)+"&limit=100"));
      const byId=new Map(current.filter(a=>scopedAssignment(a,scope)).map(a=>[text(a.id),a]));
      for(const before of snap.assignments){
        const now=byId.get(text(before.id));
        const structuralChanged=!now||text(now.hub_key)!==text(before.hub_key)||text(now.slot_key)!==text(before.slot_key)||text(now.state)!==text(before.state)||Boolean(now.manual_pinned)!==Boolean(before.manual_pinned);
        if(structuralChanged){
          const replacement=Object.assign({},before,{publication_status:now?now.publication_status:before.publication_status,updated_at:new Date().toISOString()});
          await SlotStore.insert("gslot_slot_assignments",replacement,"resolution=merge-duplicates,return=representation");
        }
      }
      restored.push(snap.candidateId);
    }catch(error){failures.push({candidateId:snap.candidateId,error:text(error&&error.message)||"admin_guard_restore_failed"});}
  }
  return{ok:failures.length===0,restored,failures};
}

async function frontPublicationWithdrawAssignmentsOnly(assignments,actorId){
  const rows=array(assignments),results=[],unique=new Map();
  for(const item of rows){const id=text(item&&item.assignmentId);if(id&&!unique.has(id))unique.set(id,item);}
  const items=[...unique.values()];
  // Batch the same publication-only mutation; never rewrite slot/state/pins.
  for(let start=0;start<items.length;start+=50){
    const group=items.slice(start,start+50),ids=group.map(item=>text(item.assignmentId));
    let returned=new Set(),failure="";
    try{
      const written=await SlotStore.update("gslot_slot_assignments","id=in.("+ids.map(encodeURIComponent).join(",")+")",{publication_status:"not_ready",updated_at:new Date().toISOString(),updated_by:text(actorId)||"administrator"});
      returned=new Set(array(written).filter(r=>lower(r&&r.publication_status)==="not_ready").map(r=>text(r.id)));
    }catch(error){failure=text(error&&error.code)||"assignment_unpublish_failed";}
    for(const item of group){const assignmentId=text(item.assignmentId),ok=returned.has(assignmentId);results.push({candidateId:text(item.candidateId),assignmentId,status:ok?"unpublish_requested":"unpublish_failed",persisted:ok,pendingBuild:ok,reason:ok?(text(item.reason)||"front_runtime_unavailable"):(failure||"assignment_unpublish_not_confirmed")});}
  }
  return{ok:results.every(r=>r.persisted),items:results,requested:rows.length,persisted:results.filter(r=>r.persisted===true).length,candidateLedgerReadOnly:true};
}

// Finalize must verify the exact assignments acknowledged by preparation, not
// reselect the newest arbitrary assignment for the same candidate.
async function verifyPreparedFrontAssignments(candidateIds,refs,scope){
  const expected=new Map(),assignmentIds=new Set(),wanted=new Set(candidateIds);
  function fail(code){const e=new Error("프론트 공개 원장 재확인 실패: "+code);e.statusCode=409;e.code=code;throw e;}
  if(!Array.isArray(refs)||refs.length!==wanted.size)fail("front_finalize_receipts_incomplete");
  for(const raw of refs){const row=plain(raw),candidateId=text(row.candidateId),assignmentId=text(row.assignmentId),sectionKey=text(row.sectionKey);
    if(!wanted.has(candidateId)||expected.has(candidateId)||assignmentIds.has(assignmentId)||!assignmentId||!sectionKey.includes("|"))fail("front_finalize_receipts_invalid");
    expected.set(candidateId,{candidateId,assignmentId,sectionKey});assignmentIds.add(assignmentId);
  }
  const ids=[...assignmentIds],found=new Map();
  for(let start=0;start<ids.length;start+=60){
    const chunk=ids.slice(start,start+60),rows=await SlotStore.select("gslot_slot_assignments","select=id,candidate_id,hub_key,slot_key,country_code,region_code,state,publication_status&id=in.("+chunk.map(encodeURIComponent).join(",")+")&limit="+chunk.length);
    if(!Array.isArray(rows))fail("front_finalize_readback_unavailable");
    for(const row of rows){const id=text(row&&row.id);if(!assignmentIds.has(id)||found.has(id))fail("front_finalize_readback_invalid");found.set(id,row);}
  }
  const items=[];
  for(const ref of expected.values()){
    const row=found.get(ref.assignmentId);
    if(!row||text(row.candidate_id)!==ref.candidateId||text(row.hub_key)+"|"+text(row.slot_key)!==ref.sectionKey||!scopedAssignment(row,scope)||!["approved","pinned"].includes(lower(row.state))||!["publish_requested","published"].includes(lower(row.publication_status)))fail("front_finalize_assignment_changed");
    items.push({candidateId:ref.candidateId,assignmentId:ref.assignmentId,status:"publish_requested",persisted:true,pendingBuild:true,reason:"exact_prepared_assignment_verified"});
  }
  return {ok:true,status:"pending_build",requested:items.length,persisted:items.length,pendingBuild:items.length,blocked:0,items};
}

function requireQueuedFrontBuild(refreshResult,context){
  const release=plain(refreshResult&&refreshResult.release);
  if(release.queued===true)return release;
  const reason=text(release.reason)||"build_hook_not_queued",status=Number(release.status||0)||null,attempts=Number(release.attempts||0)||0,source=text(release.hookSource)||null;
  const error=new Error("Front Match 원장 저장은 완료됐지만 Netlify Build Hook을 시작하지 못했습니다: "+reason+(status?" · HTTP "+status:"")+(source?" · "+source:""));
  error.statusCode=502;error.code="front_build_hook_not_queued";error.details={context:text(context)||"front_match",reason,status,attempts,hookConfigured:release.hookConfigured===true,hookSource:source};
  throw error;
}

function frontBridgeFirst(){
  for(const value of arguments){const out=text(value);if(out)return out;}
  return "";
}
function frontBridgeCandidateUrl(row){
  const payload=plain(row&&row.source_payload),ready=plain(payload.researchReadiness),researchCard=plain(ready.productCard),card=Object.assign({},researchCard,plain(payload.productCard)),direct=plain(payload.directCommerceListing),broker=plain(payload.brokerageContract);
  return frontBridgeFirst(
    payload.externalProductUrl,payload.officialProductUrl,payload.productUrl,payload.productPageUrl,
    card.externalProductUrl,card.officialProductUrl,card.productUrl,card.productPageUrl,
    card.detailUrl,card.checkoutUrl,payload.detailUrl,payload.checkoutUrl,payload.purchaseUrl,payload.orderUrl,payload.productLink,
    direct.destinationUrl,broker.destinationUrl,payload.url,payload.link,payload.href,row&&row.official_url
  );
}
function frontBridgeCandidateImage(row){
  const payload=plain(row&&row.source_payload),ready=plain(payload.researchReadiness),researchCard=plain(ready.productCard),card=Object.assign({},researchCard,plain(payload.productCard));
  return frontBridgeFirst(
    card.image,card.imageUrl,card.imageOriginalUrl,card.thumbnail,card.thumbnailUrl,card.thumbnail_url,card.thumb,
    payload.imageUrl,payload.imageOriginalUrl,payload.image,payload.thumbnail,payload.thumbnailUrl,payload.thumbnail_url,payload.thumb,
    row&&row.thumbnail_url
  );
}
function frontBridgePlacementKey(row){
  const payload=plain(row&&row.source_payload),placement=plain(payload.approvedPlacement||payload.selectedPlacement||payload.placement||payload.primaryPlacement);
  const page=text(placement.page||payload.page||payload.channel),section=text(placement.sectionKey||placement.section||payload.section||payload.psom_key);
  return page&&section?page+"|"+section:"";
}
function frontBridgeHardBlocked(row){
  const payload=plain(row&&row.source_payload),queue=plain(payload.queueControl),risk=plain(payload.riskAssessment),runtimeRisk=plain(payload.risk),runtime=plain(payload.runtimeValidation),supplier=plain(payload.supplierAssessment);
  if(queue.permanentExcluded===true)return true;
  if(payload.productPageLive===false||payload.sameSupplierSite===false)return true;
  if(runtime.dead===true||lower(runtime.state)==="dead")return true;
  if(risk.explicitUnavailable===true||runtimeRisk.explicitUnavailable===true||risk.supplierSiteMatched===false||runtimeRisk.supplierSiteMatched===false)return true;
  const blockers=[].concat(array(risk.blockers),array(runtimeRisk.blockers),array(supplier.blockers),array(payload.riskBlockers),array(payload.blockers),array(payload.hardBlockers)).map(lower).join(" ");
  return /fraud|scam|phish|malware|illegal|counterfeit|forgery|adult|porn|sanction|prohibited|unsafe|product_page_unavailable|supplier_product_domain_mismatch|사기|악성|피싱|불법|위조|성인|음란|제재|금지/.test(blockers);
}
async function authoritativeFrontBridgeRecovery(candidateIdsInput,scope,targetRowsInput){
  const ids=Array.from(new Set(array(candidateIdsInput).map(text).filter(Boolean))).slice(0,1800);
  if(!ids.length)return{ok:true,recoveredCandidateIds:[],blocked:[],checked:0,source:"authoritative_candidate_row"};
  const targetById=new Map(array(targetRowsInput).map((row)=>[text(row&&row.candidateId),row]));
  const rows=[];
  for(let offset=0;offset<ids.length;offset+=250){
    const chunk=ids.slice(offset,offset+250),filter=chunk.map((id)=>encodeURIComponent(id)).join(",");
    const found=await SlotStore.select("gslot_candidates","select=id,title,official_url,status,thumbnail_url,source_payload,updated_at&id=in.("+filter+")&limit=250");
    rows.push(...array(found));
  }
  const byId=new Map(rows.map((row)=>[text(row&&row.id),row])),recoveredCandidateIds=[],blocked=[];
  for(const candidateId of ids){
    const row=plain(byId.get(candidateId)),target=plain(targetById.get(candidateId));
    if(!Object.keys(row).length){blocked.push({candidateId,reason:"candidate_ledger_row_missing"});continue;}
    const wanted=text(target.sectionKey),stored=frontBridgePlacementKey(row);
    if(!wanted||stored!==wanted){blocked.push({candidateId,reason:"administrator_placement_mismatch",storedPlacement:stored||null,wantedPlacement:wanted||null});continue;}
    if(frontBridgeHardBlocked(row)){blocked.push({candidateId,reason:"explicit_hard_risk"});continue;}
    const destination=frontBridgeCandidateUrl(row),imageRaw=frontBridgeCandidateImage(row);
    const image=ProductRanking.safeProductImageUrl(imageRaw);
    if(!destination||!ProductRanking.isSpecificProductUrl(destination)){blocked.push({candidateId,reason:"specific_product_url_missing"});continue;}
    if(!image){blocked.push({candidateId,reason:"actual_product_image_missing"});continue;}
    recoveredCandidateIds.push(candidateId);
  }
  return{ok:true,recoveredCandidateIds,blocked,checked:ids.length,source:"authoritative_candidate_row",candidateLedgerReadOnly:true};
}

const RequestGeo = require("./lib/request-geo.v1");
function normalizeGeo(event){
  const geo=RequestGeo.fromEvent(event), rawCountry=geo.country, excluded=rawCountry==="KP";
  const detected=excluded?null:Automation.countryRow(rawCountry),country=detected?detected.code:"";
  const region=country?geo.region:"";
  return {ok:true,version:Automation.VERSION,geoVersion:geo.version,source:geo.source,country:country||null,region:region||null,worldRegion:detected&&detected.regionGroup||null,resolved:!!country,excluded,detectedCountry:rawCountry||null,policy:{exactRegionFirst:true,nationwideFallbackWithinSameCountry:true,crossCountryFallback:false,unresolvedGeo:"empty",manualPinnedPrecedence:true,trustBeforeRevenue:true,revenueTieBreakOnly:true}};
}

function policyScopeFromInput(raw){
  const input=plain(raw),scopeType=lower(input.scopeType||input.type||"global"),workspaceKey=text(input.workspaceKey||input.topicKey||"policy"),workspaceLabel=text(input.workspaceLabel||input.topicLabel||"");
  if(scopeType==="global")return{scopeType:"global",scopeLabel:"전 세계 통합",workspaceKey,workspaceLabel};
  if(scopeType==="regional"){
    const regionGroup=text(input.regionGroup),region=Automation.regionRow(regionGroup);if(!region){const error=new Error("선택 권역을 찾을 수 없습니다.");error.statusCode=400;throw error;}
    return{scopeType:"regional",regionGroup,scopeLabel:(region.nameKo||region.nameEn||regionGroup)+" 권역",workspaceKey,workspaceLabel};
  }
  if(scopeType==="country"){
    const countryCode=text(input.countryCode||input.country).toUpperCase(),country=Automation.countryRow(countryCode);if(!country){const error=new Error("지원되는 국가 정책 범위를 찾을 수 없습니다.");error.statusCode=400;throw error;}
    const subdivisionCode=text(input.subdivisionCode||input.regionCode||input.region||"NATIONWIDE").toUpperCase()||"NATIONWIDE";
    if(subdivisionCode!=="NATIONWIDE"){const valid=Array.isArray(country.subdivisions)&&country.subdivisions.some((item)=>text(item&&item.code).toUpperCase()===subdivisionCode);if(!valid){const error=new Error("선택 국가의 공식 주·성·지역 정책 범위를 찾을 수 없습니다.");error.statusCode=400;throw error;}}
    return{scopeType:"country",regionGroup:country.regionGroup,countryCode,subdivisionCode,scopeLabel:(country.nameKo||country.nameEn||countryCode)+" · "+countryCode+" / "+(subdivisionCode==="NATIONWIDE"?"전국":subdivisionCode),workspaceKey,workspaceLabel};
  }
  const error=new Error("정책 협의 범위가 올바르지 않습니다.");error.statusCode=400;throw error;
}

function catalog(state){
  const reg=Automation.registry();
  return {ok:true,version:Automation.VERSION,trustPolicy:Automation.TRUST_POLICY,marketSignalPolicy:MarketSignals.POLICY,policyDiscussionVersion:PolicyDiscussion.VERSION,registry:{schema:reg.schema,version:reg.version,regions:reg.regions,excludedCountryCodes:["KP"],countryCount:reg.countries.length},countries:reg.countries.map((country)=>({
    code:country.code,nameKo:country.nameKo,nameEn:country.nameEn,regionGroup:country.regionGroup,enabled:country.enabled!==false,ipResolvable:country.ipResolvable===true,requiresSubdivision:country.requiresSubdivision===true,subdivisionType:country.subdivisionType||null,subdivisions:country.subdivisions||[],effective:Automation.effectiveSetting(state,country.code,"")
  })),settings:state.settings,storage:{available:state.storageAvailable,error:state.storageError||null},master:state.master,operatingStatus:Automation.operatingStatus(state)};
}

exports.handler=async function(event){
  try{
    const method=String(event&&event.httpMethod||"GET").toUpperCase();if(method==="OPTIONS")return json(204,{});
    const body=method==="GET"?{}:parse(event),query=event&&event.queryStringParameters||{},action=lower(query.action||body.action||"catalog");
    const actor=await require("./lib/distribution-center-auth").requireCommerceHeadquarters(event);const write=method!=="GET"||["run_now","research_begin","research_step","research_commit","supplier_manual_register","product_research_begin","product_research_step","product_research_pause_control","product_research_stage_current","product_candidate_action","product_candidate_ledger_action","product_candidate_ledger_bulk_action","product_candidate_ai_recover","product_candidate_hold_verify","product_candidate_psom_place","product_candidate_verified_psom_place","product_candidate_psom_ranked_replace","product_ai_automation","product_front_match","product_front_unmatch","product_front_finalize","commit_preview","setting_save","candidate_action","research_candidate_action","operating_preset_apply"].includes(action);requireRole(actor,write);
    const actorId=text(actor&&actor.sub);
    if(action==="session")return json(200,{ok:true,version:Automation.VERSION,trustPolicy:Automation.TRUST_POLICY,session:{authenticated:true,headquarters:true,memberId:actor.sub,roles:roleList(actor),write:roleList(actor).some((role)=>WRITE_ROLES.has(role))}});
    if(action==="geo")return json(200,normalizeGeo(event));
    if(action==="trust_policy")return json(200,{ok:true,version:Automation.VERSION,trustPolicy:Automation.TRUST_POLICY,marketSignalPolicy:MarketSignals.POLICY});
    // Research steps already read their own saved country scope. Avoid an
    // unrelated country-wide settings query on each checkpoint request.
    if(action==="scheduler_pressure_status"&&method==="GET")return json(200,{ok:true,schema:"igdc-commerce-scheduler-protection.v1",observedAt:new Date().toISOString(),protection:await SchedulerGuard.status()});
    if(action==="catalog")return json(200,catalog(await Automation.configState()));
    if(action==="diagnostic")return json(200,Automation.diagnostic(await Automation.configState()));
    if(action==="global_control_diagnostic")return json(200,await Automation.globalControlDiagnostic());
    if(action==="auto_bottleneck_diagnostic")return json(200,await AutoBottleneck.run({focusCountry:query.focusCountry,focusRegion:query.focusRegion}));
    // Read-only, administrator-authenticated phase 1–15 stage report; no writes or public listing.
    if(action==="auto_research_15_diagnostic")return json(200,await Phase15Audit.run());
    // Private usage ledger. No frontend/public API exposes this data.
    if(action==="paid_supplier_budget_status"){
      const country=text(query.countryCode||query.country||"").toUpperCase();
      const current=await Automation.configState(),master=plain(current.master),mode=text(master.mode).toLowerCase();
      const selected=mode==='selected'?array(master.selectedCountryCodes).map(code=>text(code).toUpperCase()).filter(code=>/^[A-Z]{2}$/.test(code)&&code!=='KP'):
        mode==='auto'?Automation.registry().countries.filter(c=>c&&c.code!=='KP'&&Automation.effectiveSetting(current,c.code,'').mode==='auto').map(c=>c.code):
        mode==='manual'&&master.selectedCountryCode?[text(master.selectedCountryCode).toUpperCase()]:[];
      return json(200,{ok:true,country:country?await PaidSupplierBudget.status(country):null,
        aggregate:await PaidSupplierBudget.aggregate(undefined,Array.from(new Set(selected))),
        openAiAssistConfigured:SupplierAiAssist.configured()});
    }
    if(action==="paid_supplier_ai_assist_once"){
      if(method!=="POST")throw Object.assign(new Error("POST 요청만 허용합니다."),{statusCode:405});
      return json(200,await SupplierAiAssist.run(body.countryCode||body.country,body.explicitApproval===true));
    }
    if(action==="toggle_kr_selected_research"){
      if(method!=="POST")return json(405,{ok:false,error:"POST 관리자 작업만 허용됩니다."});
      const latest=await Automation.configState();
      if(!latest.storageAvailable)return json(503,{ok:false,error:"국가 자동화 설정 원장을 읽을 수 없습니다."});
      if(latest.master.mode!=="selected")return json(409,{ok:false,error:"선택 국가 예약 가동 상태에서만 한국 조사를 켜거나 끌 수 있습니다."});
      const selected=Array.isArray(latest.master.selectedCountryCodes)?latest.master.selectedCountryCodes:[];
      const enabled=selected.includes("KR");
      const applied=await Automation.applyOperatingPreset(actorId,enabled?"selected_countries_pause":"selected_countries_auto",{countryCodes:["KR"]});
      const nowCountries=Array.isArray(applied.activeCountries)?applied.activeCountries:[];
      if(nowCountries.includes("KR")===enabled)throw Object.assign(new Error("한국 자동 조사 켜기·끄기 결과를 확인할 수 없습니다."),{statusCode:409});
      return json(200,{ok:true,scope:"KR",koreaResearchScheduled:!enabled,selectedCountryCount:nowCountries.length,automaticFrontPublication:false,priorManualAndPinnedRecordsPreserved:true});
    }
    if(action==="include_kr_selected_research"){
      if(method!=="POST")return json(405,{ok:false,error:"POST 관리자 작업만 허용됩니다."});
      const latest=await Automation.configState();
      if(!latest.storageAvailable)return json(503,{ok:false,error:"현재 국가 설정 원장을 확인할 수 없습니다."});
      if(latest.master.mode!=="selected")return json(409,{ok:false,error:"선택 국가 예약 가동 상태일 때만 한국 AI 조사를 추가할 수 있습니다. 다른 운영 모드를 임의로 변경하지 않습니다."});
      const current=Array.isArray(latest.master.selectedCountryCodes)?latest.master.selectedCountryCodes:[];
      if(current.includes("KR"))return json(200,{ok:true,alreadyIncluded:true,selectedCountryCount:current.length,koreaResearchScheduled:true,manualPinnedPreserved:true});
      const applied=await Automation.applyOperatingPreset(actorId,"selected_countries_auto",{countryCodes:["KR"]});
      const actual=Array.isArray(applied.activeCountries)?applied.activeCountries:[];
      if(!actual.includes("KR"))return json(409,{ok:false,error:"한국이 예약 국가 목록에 반영되지 않았습니다. 전체 관제 JSON 확인 필요."});
      return json(200,{ok:true,alreadyIncluded:false,selectedCountryCount:actual.length,koreaResearchScheduled:true,manualPinnedPreserved:true,automaticFrontPublication:false,operation:"existing_selection_plus_kr_only"});
    }
    if(action==="signal_status"){
      const regionGroup=text(query.regionGroup||body.regionGroup);
      if(regionGroup&&!Automation.regionRow(regionGroup)){const error=new Error("권역을 찾을 수 없습니다.");error.statusCode=400;throw error;}
      return json(200,await MarketSignals.signalStatus(regionGroup));
    }
    if(action==="signal_research_status"){
      const scopeType=lower(query.scopeType||body.scopeType||"global"),regionGroup=text(query.regionGroup||body.regionGroup);
      if(scopeType==="regional"&&!Automation.regionRow(regionGroup)){const error=new Error("권역을 찾을 수 없습니다.");error.statusCode=400;throw error;}
      return json(200,await MarketSignals.signalJobStatus({scopeType,regionGroup}));
    }
    if(action==="policy_workspace"){
      const scope=policyScopeFromInput(Object.assign({},query,body));
      return json(200,await PolicyDiscussion.getWorkspace(scope));
    }
    if(action==="policy_effective"){
      const scope=policyScopeFromInput(Object.assign({scopeType:"country"},query,body));
      return json(200,await PolicyDiscussion.effectivePolicy(scope));
    }
    if(action==="country_run_report"){
      const country=text(query.country||body.countryCode).toUpperCase(),region=text(query.region||body.subdivisionCode||body.regionCode||"NATIONWIDE").toUpperCase();
      const current=Automation.countryRow(country);if(!current)throw Object.assign(new Error("점검할 국가를 선택하세요."),{statusCode:400});
      const scope={countryCode:country,subdivisionCode:region};
      const [supplier,product,autoScope]=await Promise.allSettled([
        Automation.autoSupplierJobCheckpoint(scope),Automation.autoProductJobCheckpoint(scope),Automation.autoScopeStatus(scope)
      ]);
      const result=(x)=>x.status==="fulfilled"?x.value:{error:text(x.reason&&x.reason.message||x.reason)};
      return json(200,{ok:true,reportType:"igdc-country-execution-readonly",generatedAt:new Date().toISOString(),scope:{country,region},supplierCheckpoint:result(supplier),productCheckpoint:result(product),automationScope:result(autoScope),source:"country_durable_execution_checkpoints",internationalSafetyPolicy:require("./lib/commerce-international-distribution-safety.v1").POLICY,publicPublication:false});
    }
    if(action==="research_status")return json(200,await Automation.researchJobStatus({countryCode:query.country||body.countryCode,subdivisionCode:query.region||body.subdivisionCode||body.regionCode||"NATIONWIDE"}));
    if(action==="product_research_status")return json(200,await Automation.productResearchJobStatus({countryCode:query.country||body.countryCode,subdivisionCode:query.region||body.subdivisionCode||body.regionCode||"NATIONWIDE",fast:query.fast||body.fast||false,compact:query.compact||body.compact||false}));
    if(action==="scope"){
      const countryCode=text(query.country||body.countryCode).toUpperCase(),region=text(query.region||body.subdivisionCode||body.regionCode||"NATIONWIDE").toUpperCase()||"NATIONWIDE";
      const country=Automation.countryRow(countryCode);
      if(!country){const error=new Error("지원되는 국가 범위를 찾을 수 없습니다.");error.statusCode=400;throw error;}
      if(region!=="NATIONWIDE"){
        const valid=Array.isArray(country.subdivisions)&&country.subdivisions.some((item)=>text(item&&item.code).toUpperCase()===region);
        if(!valid){const error=new Error("선택 국가의 공식 주·성·지역 범위를 찾을 수 없습니다.");error.statusCode=400;throw error;}
      }
      const state=await Automation.configState();
      return json(200,{ok:true,version:Automation.VERSION,trustPolicy:Automation.TRUST_POLICY,marketSignalPolicy:MarketSignals.POLICY,country,effective:Automation.effectiveSetting(state,countryCode,region==="NATIONWIDE"?"":region),marketSignals:await MarketSignals.signalStatus(country.regionGroup),candidates:await Automation.listAutomationCandidates(countryCode,region)});
    }
    if(method!=="POST")return json(405,{ok:false,error:"method_not_allowed"});
    if(action==="research_begin")return json(200,await Automation.beginResearchJob(actorId,body,event));
    if(action==="research_step")return json(200,await Automation.advanceResearchJob(actorId,body,event));
    if(action==="research_commit")return json(200,await Automation.commitResearchJob(actorId,body));
    if(action==="supplier_manual_register")return json(200,await Automation.manualSupplierRegister(actorId,body));
    if(action==="product_research_target_import691"){if(method!=="POST")return json(405,{ok:false,error:"POST required"});return json(200,await Automation.importTargetResearch691(actorId,body));}
    if(action==="product_research_begin")return json(200,await Automation.beginProductResearchJob(actorId,body));
    if(action==="product_research_step")return json(200,await Automation.advanceProductResearchJob(actorId,body));
    if(action==="product_research_pause_control")return json(200,await Automation.productResearchPauseControl(actorId,body));
    if(action==="product_research_stage_current")return json(200,await Automation.stageCurrentProductResearchQueue(actorId,body));
    if(action==="product_candidate_action")return json(200,await Automation.productCandidateAction(actorId,body));
    if(action==="product_candidate_ledger_action")return json(200,await Automation.productCandidateLedgerAction(actorId,body));
    if(action==="product_candidate_ledger_bulk_action")return json(200,await Automation.productCandidateLedgerBulkAction(actorId,body));
    if(action==="product_candidate_ai_recover")return json(200,await Automation.productCandidateAiRecover(actorId,body));
    if(action==="product_candidate_hold_verify")return json(200,await Automation.productCandidateHoldVerify(actorId,body));
    if(action==="product_verified_review")return json(200,await Automation.productVerifiedReviewAction(actorId,body));
    if(action==="product_candidate_psom_place")return json(200,await Automation.productCandidatePsomPlace(actorId,body));
    if(action==="product_candidate_verified_psom_place")return json(200,await Automation.productCandidateVerifiedPsomPlace(actorId,body));
    if(action==="product_candidate_psom_ranked_replace")return json(200,await Automation.productCandidatePsomRankedReplace(actorId,body));
    if(action==="product_ai_automation")return json(200,await Automation.productAiAutomation(actorId,body));
    if(action==="maintenance_repair")return json(200,await Automation.runScopedMaintenanceRepair(actorId,body));
    if(action==="maintenance_replenish")return json(200,await ProductStaged.makePipeline().runScope({countryCode:text(body.countryCode||body.country).toUpperCase(),subdivisionCode:text(body.subdivisionCode||body.region||"NATIONWIDE").toUpperCase()}));
    if(action==="product_front_finalize"){
      const requestedOperation=lower(body.operation)==="unmatch"?"unmatch":(lower(body.operation)==="refresh"?"refresh":"match");
      const requestedCandidateIds=Array.from(new Set((Array.isArray(body.candidateIds)?body.candidateIds:[]).map(text).filter(Boolean))).slice(0,1800);
      // publicationReplacement is intentionally NOT an administrator-placement replacement.
      // It only makes the selected front publication scope mirror the current master board.
      // gslot_candidates and assignment hub/slot/state/manual_pinned remain read-only here.
      const publicationReplacement=body.publicationReplacement===true;
      const requestedReplacementCandidateIds=Array.from(new Set((Array.isArray(body.replacementCandidateIds)?body.replacementCandidateIds:[]).map(text).filter(Boolean))).slice(0,3000);
      const candidateIds=requestedCandidateIds;
      const scope=ProductGoLiveAudit.selectedScope(text(body.countryCode||body.country).toUpperCase(),text(body.subdivisionCode||body.regionCode||body.region||"NATIONWIDE").toUpperCase());
      // Validate confirmation and explicit market BEFORE any publication mutation.
      if(text(body.confirmation)!==(requestedOperation==="unmatch"?"SITE_UNPUBLISH":"SITE_PUBLISH")||!scope.active||!scope.country||!scope.region||scope.unresolved===true||scope.country==="UNSCOPED"||scope.region==="ALL"){
        const e=new Error("프론트 최종 승인 값 또는 국가·지역 범위를 확인하세요.");e.statusCode=409;e.code="front_finalize_confirmation_or_scope_invalid";throw e;
      }
      let verifiedPrepared=null;
      if(requestedOperation==="match"&&candidateIds.length&&Array.isArray(body.preparedAssignmentRefs))verifiedPrepared=await verifyPreparedFrontAssignments(candidateIds,body.preparedAssignmentRefs,scope);
      let replacementPlan=null,replacementUnpublish=null;
      if(publicationReplacement){
        replacementPlan=await Automation.productFrontReplacementPlan(Object.assign({},body,{authoritativeReplacement:true,explicitReplacementCleanup:true,replacementCandidateIds:requestedReplacementCandidateIds,allowVerifiedEmptyReplacement:body.allowVerifiedEmptyReplacement===true}));
        const staleAssignments=Array.isArray(replacementPlan&&replacementPlan.withdrawAssignments)?replacementPlan.withdrawAssignments:[];
        if(staleAssignments.length){
          // Publication-only stale cleanup: only publication_status is changed.
          // Never call candidate marker cleanup and never alter administrator placement fields.
          replacementUnpublish=await frontPublicationWithdrawAssignmentsOnly(staleAssignments,actorId);
          const failed=(Array.isArray(replacementUnpublish&&replacementUnpublish.items)?replacementUnpublish.items:[]).filter((item)=>item&&item.status==="unpublish_failed");
          if(failed.length){const error=new Error("현재 관리자 배치 목록으로 프론트를 치환하는 중 기존 공개 상품 "+failed.length+"건의 공개 해제 상태를 저장하지 못했습니다. 관리자 배치는 보존됐으며 다시 실행해 주세요.");error.statusCode=409;error.code="publication_replacement_unpublish_failed";throw error;}
        }
      }
      const effectiveOperation=requestedOperation==="unmatch"?"unmatch":(requestedOperation==="match"&&candidateIds.length?"match":"refresh");
      if(effectiveOperation==="match"&&candidateIds.length){
        const liveDoc={candidates:[]};
        // Finalize owns exactly one Build Hook dispatch.  First persist/confirm
        // publish_requested without dispatching, then call the refresh bridge
        // once.  This prevents the old branchy path where a no-op batch could
        // return before Netlify was ever called.
        let finalizeResult=verifiedPrepared||await ProductGoLiveAudit.requestPublicationBatch(event,actor,{mode:"production",confirmation:"SITE_PUBLISH",candidateIds,preparedByFrontLifecycle:true,deferRelease:true},scope,liveDoc);
        if(Number(finalizeResult.persisted)!==candidateIds.length||Number(finalizeResult.blocked)>0){const e=new Error("공개 원장 재확인에서 누락된 상품이 있습니다. 배포를 중단합니다.");e.statusCode=409;e.code="front_finalize_publication_incomplete";throw e;}
        const refresh=await ProductGoLiveAudit.dispatchFrontRefresh(event,actor,{mode:"production",operation:"publish",confirmation:"SITE_PUBLISH",candidateId:candidateIds[0]||null,candidateIds,candidateCount:Math.max(1,candidateIds.length)},scope);
        requireQueuedFrontBuild(refresh,"candidate_match");
        finalizeResult=Object.assign({},finalizeResult,{release:refresh.release,refreshDispatch:refresh,queued:1,pendingBuild:0});
        const recorded=await Automation.recordProductFrontSync(actorId,Object.assign({},body,{operation:"match",mode:"candidates",candidateIds,ledgerMode:"candidate",compactResponse:true}),finalizeResult,null);
        if(recorded&&recorded.frontSyncResult)recorded.frontSyncResult.replacement={publicationOnly:publicationReplacement,administratorPlacementReadOnly:true,plan:replacementPlan,unpublication:replacementUnpublish,desiredCandidateIds:requestedReplacementCandidateIds};
        const guardRestore={ok:true,restored:[],failures:[],skipped:true,reason:"front_candidate_ledger_read_only"};if(recorded&&recorded.frontSyncResult)recorded.frontSyncResult.adminPlacementGuard=guardRestore;
        return json(200,recorded);
      }
      const staleIds=Array.from(new Set((replacementPlan&&replacementPlan.staleCandidateIds||[]).map(text).filter(Boolean))),refreshIds=Array.from(new Set(candidateIds.concat(requestedCandidateIds,staleIds))).slice(0,1800);
      const refreshUnpublish=requestedOperation==="unmatch"||(requestedOperation==="refresh"&&refreshIds.length>0)||(publicationReplacement&&candidateIds.length===0&&staleIds.length>0);
      const refreshResult=await ProductGoLiveAudit.dispatchFrontRefresh(event,actor,{mode:"production",operation:refreshUnpublish?"unmatch":"refresh",confirmation:refreshUnpublish?"SITE_UNPUBLISH":"SITE_PUBLISH",candidateId:refreshIds[0]||null,candidateIds:refreshIds,candidateCount:Math.max(1,Number(body.changedCount)||refreshIds.length||1)},scope);
      requireQueuedFrontBuild(refreshResult,refreshUnpublish?"section_unmatch_or_cleanup":"section_refresh");
      const recorded=await Automation.recordProductFrontSync(actorId,Object.assign({},body,{operation:requestedOperation==="unmatch"?"unmatch":"match",mode:"candidates",candidateIds:refreshIds,ledgerMode:"candidate",compactResponse:true}),refreshResult,null);
      if(recorded&&recorded.frontSyncResult)recorded.frontSyncResult.replacement={publicationOnly:publicationReplacement,administratorPlacementReadOnly:true,plan:replacementPlan,unpublication:replacementUnpublish,desiredCandidateIds:requestedReplacementCandidateIds};
      const guardRestore={ok:true,restored:[],failures:[],skipped:true,reason:"front_candidate_ledger_read_only"};if(recorded&&recorded.frontSyncResult)recorded.frontSyncResult.adminPlacementGuard=guardRestore;
      return json(200,recorded);
    }
    if(action==="product_front_match"||action==="product_front_unmatch"){
      const operation=action==="product_front_unmatch"?"unmatch":"match";
      const request=Object.assign({},body,{operation});
      const candidateLedgerMode=lower(request.ledgerMode)==="candidate";
      const loadedJob=candidateLedgerMode?null:await Automation.loadProductResearchJob(request);
      let plan=await Automation.productFrontSyncTargets(request,loadedJob);
      const scope=ProductGoLiveAudit.selectedScope(plan.scope.country,plan.scope.region);
      const initialGuardIds=Array.from(new Set((Array.isArray(plan.targets)?plan.targets:[]).map((row)=>text(row&&row.candidateId)).filter(Boolean)));
      const adminGuard=new Map();
      let batchResult, refresh=null, repairUnpublish=null;
      if(!plan.targets.length){
        batchResult={ok:true,status:"empty",action:operation==="match"?"request_publication_batch":"request_unpublication_batch",requested:0,queued:0,persisted:0,pendingBuild:0,blocked:0,items:[],release:{queued:false,reason:"no_selected_products"}};
      }else if(operation==="match"){
        // ADMIN -> FRONT ONE-WAY AUTHORITY.
        // Placement/title/image/product URL still come only from the administrator
        // board, but the exact seller detail URL must exist at publication time.
        // Revalidate that exact URL without reclassifying or rewriting Admin.
        // Only hard failures (404/410, explicit unavailable page, seller-home
        // redirect, domain mismatch, etc.) are withheld; temporary 403/429/5xx
        // remains inconclusive and does not destroy a valid administrator choice.
        const authoritativeAdminTargets=Array.isArray(plan.targets)&&plan.targets.length>0&&plan.targets.every((row)=>row&&row.administratorBoardAuthority===true);
        let runtimeInvalidRows=[],publishTargets=plan.targets;
        if(authoritativeAdminTargets){
          // The administrator master board is the final placement/publication
          // authority. Front Match must not run a second remote/research verdict
          // that can silently remove an otherwise complete administrator card.
          // Structural validation (candidate/title/HTTPS URL/image/page/section/
          // country/region) is enforced by prepareProductFrontTargets below.
          refresh={
            ok:true,status:"administrator_board_structural_only",
            administratorLedgerPreserved:true,frontRevalidationSkipped:true,
            requested:plan.targets.length,revalidated:0,remoteChecked:0,
            freshReused:0,invalid:0,inconclusive:0,withdrawn:0,
            withdrawCandidateIds:[],withdrawAssignments:[],results:[]
          };
        }else{
          refresh=await Automation.revalidateProductFrontTargets(actorId,request,plan.targets,{includePublishedScope:false});
          refresh=Object.assign({},refresh,{status:"legacy_exact_url_revalidated",administratorLedgerPreserved:true,frontRevalidationSkipped:false});
          runtimeInvalidRows=(Array.isArray(refresh&&refresh.results)?refresh.results:[]).filter((row)=>row&&row.invalid===true);
          const runtimeInvalidIds=new Set(runtimeInvalidRows.map((row)=>text(row&&row.candidateId)).filter(Boolean));
          publishTargets=plan.targets.filter((row)=>!runtimeInvalidIds.has(text(row&&row.candidateId)));
          if(Array.isArray(refresh&&refresh.withdrawAssignments)&&refresh.withdrawAssignments.length){
            repairUnpublish=await frontPublicationWithdrawAssignmentsOnly(refresh.withdrawAssignments,actorId);
          }
        }
        const preparation=await Automation.prepareProductFrontTargets(actorId,request,publishTargets,loadedJob);
        const runtimeBlockedItems=runtimeInvalidRows.map((row)=>({candidateId:text(row&&row.candidateId),status:"blocked",queued:false,persisted:false,pendingBuild:false,reason:"runtime_product_unavailable",reasons:Array.isArray(row&&row.reasons)?row.reasons:[],administratorLedgerPreserved:true}));
        const preparedIds=Array.isArray(preparation&&preparation.preparedCandidateIds)?preparation.preparedCandidateIds.slice():[];
        const preparedSet=new Set(preparedIds.map(text).filter(Boolean));
        const preparationBlocked=(Array.isArray(preparation&&preparation.items)?preparation.items:[]).filter((item)=>item&&item.status==="blocked"&&!preparedSet.has(text(item.candidateId)));
        const repairItems=Array.isArray(repairUnpublish&&repairUnpublish.items)?repairUnpublish.items:[];
        if(!preparedIds.length){
          const items=repairItems.concat(runtimeBlockedItems,preparationBlocked);
          const persisted=items.filter((item)=>item&&item.persisted===true).length;
          const blocked=items.filter((item)=>item&&(item.status==="blocked"||item.status==="unpublish_failed")).length;
          batchResult={ok:true,status:persisted?"pending_finalize":(blocked?"blocked":"empty"),action:"prepare_publication_batch",requested:plan.targets.length,queued:0,persisted,pendingBuild:persisted,blocked,items,release:{queued:false,reason:persisted?"deferred_single_build_finalize":"no_front_ready_products"},preparation,refresh,repairUnpublish};
        }else if(request.deferRelease===true){
          const preparedItems=Array.isArray(preparation&&preparation.items)?preparation.items:[];
          const items=repairItems.concat(runtimeBlockedItems,preparationBlocked,preparedItems.filter((item)=>item&&item.status!=="blocked"));
          const persisted=items.filter((item)=>item&&item.persisted===true).length;
          const blocked=items.filter((item)=>item&&(item.status==="blocked"||item.status==="unpublish_failed")).length;
          batchResult={ok:true,status:persisted?(blocked?"partial":"pending_finalize"):(blocked?"blocked":"empty"),action:"prepare_publication_batch",requested:plan.targets.length,queued:0,persisted,pendingBuild:persisted,blocked,items,preparation,refresh,repairUnpublish,release:{queued:false,reason:"deferred_single_build_finalize"},automaticPublication:false,publicSnapshotConfirmed:false,buildVerificationRequired:true};
        }else{
          const liveDoc=await CandidateReview.stage(process.cwd());
          const publishResult=await ProductGoLiveAudit.requestPublicationBatch(event,actor,{mode:"production",confirmation:text(body.confirmation),candidateIds:preparedIds,preparedByFrontLifecycle:true},scope,liveDoc);
          const publishItems=Array.isArray(publishResult&&publishResult.items)?publishResult.items:[];
          const items=repairItems.concat(runtimeBlockedItems,preparationBlocked,publishItems);
          const queued=items.filter((item)=>item&&item.queued===true).length;
          const persisted=items.filter((item)=>item&&item.persisted===true).length;
          const pendingBuild=items.filter((item)=>item&&item.pendingBuild===true).length;
          const blocked=items.filter((item)=>item&&(item.status==="blocked"||item.status==="unpublish_failed")).length;
          batchResult=Object.assign({},publishResult,{requested:plan.targets.length,queued,persisted,pendingBuild,blocked,items,preparation,refresh,repairUnpublish,status:queued?(blocked?"partial":"queued"):(pendingBuild?(blocked?"partial":"pending_build"):(blocked?"blocked":"empty"))});
        }
      }else{
        batchResult=await ProductGoLiveAudit.requestUnpublicationBatch(event,actor,{mode:"production",confirmation:text(body.confirmation),candidateIds:plan.targets.map((row)=>row.candidateId),deferRelease:request.deferRelease===true},scope);
      }
      const represented=new Set(array(batchResult.items).map(item=>text(item&&item.candidateId)));
      const omitted=array(plan.targetIssues).filter(item=>item&&item.candidateId&&!represented.has(text(item.candidateId))).map(item=>({candidateId:text(item.candidateId),status:"blocked",persisted:false,queued:false,reason:text(item.reason)||"front_target_missing"}));
      if(omitted.length)batchResult=Object.assign({},batchResult,{items:array(batchResult.items).concat(omitted),blocked:Number(batchResult.blocked||0)+omitted.length,status:batchResult.persisted?"partial":"blocked"});
      const recorded=await Automation.recordProductFrontSync(actorId,request,Object.assign({},batchResult,{refresh:refresh||batchResult.refresh||null,repairUnpublish:repairUnpublish||batchResult.repairUnpublish||null}),loadedJob);
      const guardRestore={ok:true,restored:[],failures:[],skipped:true,reason:"front_candidate_ledger_read_only"};if(recorded&&recorded.frontSyncResult)recorded.frontSyncResult.adminPlacementGuard=guardRestore;
      return json(200,recorded);
    }
    if(action==="automation_research_takeover"){
      // An explicit write-role administrator decision is required. This only
      // releases the COUNTRY JOB handover; manual supplier/product pins stay.
      const enabled=body.enabled===true;
      const country=text(body.countryCode).toUpperCase(),region=text(body.subdivisionCode||"NATIONWIDE").toUpperCase();
      const info=Automation.countryRow(country);
      if(!info||country==="KP"||(region!=="NATIONWIDE"&&!(info.subdivisions||[]).some(r=>r.code===region)))return json(400,{ok:false,error:"지원되는 국가·지역을 선택하세요."});
      const scope={countryCode:country,subdivisionCode:region};
      const details=[];
      for(const [kind,apply] of [["supplier",()=>SupplierStaged.setTakeover(actorId,scope,enabled)],["product",()=>ProductStaged.setTakeover(actorId,scope,enabled)]]){
        try{details.push({kind,...await apply()});}
        catch(e){details.push({kind,ok:false,error:text(e&&e.message||e)});}
      }
      const ok=details.every(row=>row.ok===true);
      return json(ok?200:409,{ok,scope,enabled,details,manualPinnedSupplierAndProductDataPreserved:true,noAutomaticFrontMatch:true});
    }
    if(action==="setting_save")return json(200,{ok:true,version:Automation.VERSION,setting:await Automation.saveSetting(actorId,body.setting||body)});
    if(action==="operating_preset_apply")return json(200,await Automation.applyOperatingPreset(actorId,body.preset,body.scope||{}));
    if(action==="signal_research_begin"||action==="signal_research_step"){
      const scopeType=lower(body.scopeType||"global"),regionGroup=text(body.regionGroup),region=scopeType==="regional"?Automation.regionRow(regionGroup):null;
      if(scopeType==="regional"&&!region){const error=new Error("선택 권역을 찾을 수 없습니다.");error.statusCode=400;throw error;}
      const options={event,scopeType,regionGroup,regionNameKo:region&&region.nameKo,regionNameEn:region&&region.nameEn,countryCodes:region?Automation.registry().countries.filter((row)=>row.regionGroup===regionGroup).map((row)=>row.code):[],restart:body.restart===true};
      return json(200,action==="signal_research_begin"?await MarketSignals.beginSignalJob(actorId,options):await MarketSignals.advanceSignalJob(actorId,options));
    }
    if(action==="global_signal_check")return json(200,await MarketSignals.beginSignalJob(actorId,{scopeType:"global",restart:body.restart===true}));
    if(action==="regional_signal_check"){
      const regionGroup=text(body.regionGroup),region=Automation.regionRow(regionGroup);if(!region){const error=new Error("선택 권역을 찾을 수 없습니다.");error.statusCode=400;throw error;}
      const countryCodes=Automation.registry().countries.filter((row)=>row.regionGroup===regionGroup).map((row)=>row.code);
      return json(200,await MarketSignals.beginSignalJob(actorId,{scopeType:"regional",regionGroup,regionNameKo:region.nameKo,regionNameEn:region.nameEn,countryCodes,restart:body.restart===true}));
    }
    if(action==="market_signal_apply"){
      const report=plain(body.report||body);if(report&&report.scope&&report.scope.type==="regional"&&!Automation.regionRow(report.scope.regionGroup)){const error=new Error("점검 결과의 권역을 찾을 수 없습니다.");error.statusCode=400;throw error;}
      return json(200,await MarketSignals.applySignalPlan(actorId,report));
    }
    if(action==="policy_ai_discuss"){
      const scope=policyScopeFromInput(body.scope||body);
      return json(200,await PolicyDiscussion.discuss(actorId,Object.assign({},body,{scope})));
    }
    if(action==="policy_decision_save"){
      const scope=policyScopeFromInput(body.scope||body);
      return json(200,await PolicyDiscussion.saveDecision(actorId,Object.assign({},body,{scope})));
    }
    if(action==="policy_messages_delete"){
      const scope=policyScopeFromInput(body.scope||body);
      return json(200,await PolicyDiscussion.deleteMessages(actorId,Object.assign({},body,{scope})));
    }
    if(action==="policy_decision_clear"){
      const scope=policyScopeFromInput(body.scope||body);
      return json(200,await PolicyDiscussion.clearDecision(actorId,{scope}));
    }
    if(action==="policy_workspace_delete"){
      const scope=policyScopeFromInput(body.scope||body);
      return json(200,await PolicyDiscussion.deleteWorkspace(actorId,{scope}));
    }
    if(action==="policy_promote"){
      const scope=policyScopeFromInput(body.scope||body);
      return json(200,await PolicyDiscussion.promoteToPolicy(actorId,Object.assign({},body,{scope})));
    }
    if(action==="policy_execution_log"){
      const scope=policyScopeFromInput(body.scope||body);
      return json(200,await PolicyDiscussion.appendExecutionLog(actorId,Object.assign({},body,{scope})));
    }
    if(action==="run_now")return json(200,await Automation.runScope({event,countryCode:body.countryCode,subdivisionCode:body.subdivisionCode||body.regionCode||"NATIONWIDE",actorId,trigger:"administrator-supplier-discovery",force:body.force===true,dryRun:body.dryRun===true}));
    if(action==="commit_preview")return json(200,await Automation.commitPreviewCandidates(actorId,body));
    if(action==="candidate_action")return json(200,await Automation.candidateAction(actorId,body));
    if(action==="research_candidate_action")return json(200,await Automation.researchCandidateAction(actorId,body));
    return json(404,{ok:false,error:"지원하지 않는 국가·지역 관제 요청입니다."});
  }catch(error){const detail=error&&error.details&&typeof error.details==="object"?error.details:null;const phase=text(error&&error.frontSyncPhase);const trace=error&&error.lifecycleTrace;const safeStages=trace&&array(trace.phases).map(p=>({name:text(p.name),ok:p.ok!==false,attempted:Number(p.attempted||0),verified:Number(p.verified||0),failed:Number(p.failed||0)}));return json(error&&error.statusCode||500,{ok:false,error:text(error&&error.message||error),code:text(error&&error.code)||null,details:phase?Object.assign({},detail||{},{phase,stages:safeStages||[]}):detail});}
};
