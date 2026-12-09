"use strict";

/**
 * Commerce Candidate Registry Sync v1
 * --------------------------------------------------------------------------
 * Pulls only administrator-approved commerce candidates from the existing
 * Global Slot management database into a local, expiry-bound review queue.
 * It never publishes a front Snapshot and never opens a release key.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const MarketSaleScope = require("./market-sale-scope.v1");
const IpSlotPolicy = require("./ip-slot-policy.v1");
const ProductRanking = require("./commerce-product-ranking.v1");
const ProductPipeline = require("./commerce-product-pipeline-state.v1");

const VERSION = "commerce-candidate-registry-sync-v1.15.4-bounded-authoritative-read";
const QUEUE_FILE = "commerce-candidate-review-queue.v1.json";
const PRODUCT_RESEARCH_SOURCE_REF = "country-product-ranking-review";
const CANDIDATE_REVIEW_SOURCE_REF = "commerce-candidate-review-api";
const FRONT_AUTHORITY_NOTE_PREFIX = "IGDC_FRONT_AUTHORITY_V1:";

function text(v){ return v == null ? "" : String(v).trim(); }
function lower(v){ return text(v).toLowerCase(); }
function bool(v){ return v === true || ["1","true","yes","on","approved","verified","active","enabled"].includes(lower(v)); }
function isObject(v){ return !!v && typeof v === "object" && !Array.isArray(v); }
function plain(v){ return isObject(v) ? v : {}; }
function array(v){ return Array.isArray(v) ? v : (v == null || v === "" ? [] : [v]); }
function first(){ for(const v of arguments){ const x=text(v); if(x) return x; } return ""; }
function rootOf(input){ return path.resolve(input && input.root || process.cwd()); }
function now(){ return new Date().toISOString(); }
function sha256(v){ return crypto.createHash("sha256").update(typeof v === "string"?v:JSON.stringify(v)).digest("hex"); }
function ensureDir(dir){ fs.mkdirSync(dir,{recursive:true}); }
function atomicWrite(file,doc){ ensureDir(path.dirname(file)); const out=JSON.stringify(doc,null,2)+"\n"; const temp=path.join(path.dirname(file),"."+path.basename(file)+"."+process.pid+"."+crypto.randomBytes(5).toString("hex")+".tmp"); fs.writeFileSync(temp,out,"utf8"); fs.renameSync(temp,file); return sha256(out); }
function queuePath(root){ return path.join(root,"netlify","functions","data",QUEUE_FILE); }
function safeUrl(v){ try { const u=new URL(text(v)); return u.protocol==="https:"?u.toString():""; } catch(_e){return "";} }
function decodeFrontAuthorityNote(value){
  const note=text(value);
  if(!note.startsWith(FRONT_AUTHORITY_NOTE_PREFIX)) return null;
  try{
    let raw=note.slice(FRONT_AUTHORITY_NOTE_PREFIX.length).replace(/-/g,"+").replace(/_/g,"/");
    while(raw.length%4) raw+="=";
    const parsed=JSON.parse(Buffer.from(raw,"base64").toString("utf8"));
    return isObject(parsed)?parsed:null;
  }catch(_e){ return null; }
}
function assignmentFrontEnvelope(assignmentInput){
  const assignment=plain(assignmentInput), envelope=decodeFrontAuthorityNote(assignment.decision_note);
  if(!envelope||envelope.authoritative!==true||text(envelope.schema)!=="igdc-front-authority-envelope.v1") return null;
  const candidateId=text(assignment.candidate_id),page=text(assignment.hub_key),section=text(assignment.slot_key);
  const country=MarketSaleScope.normalizeCountry(assignment.country_code), region=MarketSaleScope.normalizeRegion(first(assignment.region_code,"NATIONWIDE"),country)||"NATIONWIDE";
  const envelopeCountry=MarketSaleScope.normalizeCountry(envelope.country), envelopeRegion=MarketSaleScope.normalizeRegion(first(envelope.region,"NATIONWIDE"),envelopeCountry)||"NATIONWIDE";
  const title=text(envelope.title),productUrl=safeUrl(envelope.productUrl),imageUrl=safeUrl(envelope.imageUrl);
  if(!candidateId||text(envelope.candidateId)!==candidateId||text(envelope.page)!==page||text(envelope.sectionKey||envelope.section)!==section) return null;
  if(!country||envelopeCountry!==country||envelopeRegion!==region) return null;
  if(!title||genericProductTitle(title)||!productUrl||/\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)(?:$|[?#])/i.test(productUrl)||!imageUrl) return null;
  const expected=sha256([candidateId,title,productUrl,imageUrl,text(envelope.supplierName),safeUrl(envelope.supplierUrl),String(envelope.price==null?"":envelope.price),text(envelope.priceCurrency),String(envelope.availability==null?"":envelope.availability),page,section,country,region].join("|"));
  if(text(envelope.digest)&&text(envelope.digest)!==expected) return null;
  const confirmation=plain(envelope.marketEvidenceReconfirmation),supplierUrl=safeUrl(envelope.supplierUrl),confirmationTime=Date.parse(confirmation.confirmedAt),requestTime=Date.parse(envelope.requestedAt);
  const binding=sha256([candidateId,page,section,country,region,productUrl,supplierUrl,confirmation.confirmedAt,confirmation.confirmedBy].join("|"));
  const validConfirmation=confirmation.schema==="igdc-existing-market-admin-review.v1"&&text(confirmation.confirmedBy)&&confirmation.productUrl===productUrl&&confirmation.supplierUrl===supplierUrl&&confirmation.country===country&&confirmation.region===region&&confirmation.binding===binding&&Number.isFinite(confirmationTime)&&Number.isFinite(requestTime)&&confirmationTime<=requestTime&&confirmationTime<=Date.now()+300000;
  return Object.assign({},envelope,{candidateId,title,productUrl,imageUrl,supplierName:text(envelope.supplierName),supplierUrl,price:envelope.price==null?null:envelope.price,priceCurrency:text(envelope.priceCurrency),availability:envelope.availability==null?null:envelope.availability,page,section,sectionKey:section,country,region,digest:expected,marketEvidenceReconfirmation:validConfirmation?confirmation:null});
}
function requiredEnvPresent(){ return !!(text(process.env.GSLOT_SUPABASE_URL) && text(process.env.GSLOT_SUPABASE_SECRET_KEY||process.env.GSLOT_SUPABASE_SERVICE_ROLE_KEY||process.env.GSLOT_SUPABASE_SERVICE_KEY)); }
function allowedCandidateStatus(v){ return ["revenue_ready","approval_pending","enrollable"].includes(lower(v)); }
function allowedAssignmentState(v){ return ["approved","pinned"].includes(lower(v)); }
function administratorPublicationState(v){ return ["publish_requested","queued","matched","published","active"].includes(lower(v)); }
function approvedRevenue(v){ return ["approved","active","verified","live","enabled"].includes(lower(v)); }
function approvedAvailability(v){ return ["active","approved","ready"].includes(lower(v)); }
function verifiedEvidenceRow(row){ return !!row && bool(row.verified) && !!safeUrl(row.evidence_url); }
function genericProductTitle(value){
  const valueText=lower(value).replace(/&[a-z0-9#]+;/g," ").replace(/[^a-z0-9가-힣]+/g," ").trim();
  return !valueText || valueText.length<4 || /^\d+(?:[.,]\d+)?$/i.test(valueText) ||
    /^(aside menu|menu|home|product|products|item|detail|details|상품|상품 상세|목록|대표이미지|대표 이미지|판매처에서 현재 가격 확인|현재 가격 확인|가격 확인)$/.test(valueText);
}
function productCardOf(payload){
  payload=plain(payload);
  const readiness=plain(payload.researchReadiness);
  const researchCard=plain(readiness.productCard);
  const directCard=plain(payload.productCard);
  return Object.assign({},researchCard,directCard);
}
function exactProductTitle(candidate,payload){
  const adminRecord=ProductPipeline.administratorProductRecord(candidate); if(adminRecord&&adminRecord.title)return text(adminRecord.title);
  payload=plain(payload); const card=productCardOf(payload);
  const candidates=[
    card.title,card.productName,card.name,card.itemName,card.displayName,card.sourceTitle,
    payload.productName,payload.productTitle,payload.itemName,payload.itemTitle,
    payload.displayName,payload.displayTitle,payload.offerTitle,payload.sourceTitle,
    payload.title,payload.name,candidate&&candidate.title
  ];
  for(const value of candidates){ if(value&&!genericProductTitle(value)) return text(value); }
  return first.apply(null,candidates);
}
function normalizedPresentationTitle(value){return lower(value).replace(/&[a-z0-9#]+;/g," ").replace(/[^0-9a-z가-힣]+/g,"").slice(0,220);}
function tourSameCardPresentation(candidate,payloadInput,assignmentInput){
  const payload=plain(payloadInput),assignment=plain(assignmentInput),envelope=assignmentFrontEnvelope(assignment);
  const readiness=plain(payload.researchReadiness),cards=[plain(payload.productCard),plain(readiness.productCard)];
  const supplier=supplierIdentity(candidate,payload),supplierKey=normalizedPresentationTitle(supplier.name);
  const rows=[];
  if(envelope)rows.push({title:envelope.title,productUrl:envelope.productUrl,imageUrl:envelope.imageUrl,source:"front_authority_envelope"});
  for(const card of cards){
    rows.push({
      title:first(card.title,card.productName,card.name,card.itemName,card.displayName,card.sourceTitle),
      productUrl:safeUrl(first(card.checkoutUrl,card.productUrl,card.externalProductUrl,card.officialProductUrl,card.productPageUrl,card.detailUrl)),
      imageUrl:safeUrl(first(card.image,card.imageUrl,card.imageOriginalUrl,card.thumbnail,card.thumbnailUrl,card.thumb)),
      source:"persisted_product_card"
    });
  }
  for(const row of rows){
    const title=text(row.title),url=safeUrl(row.productUrl),image=safeUrl(row.imageUrl),titleKey=normalizedPresentationTitle(title);
    if(!title||genericProductTitle(title)||!url||!image)continue;
    // An independent hotel/property can legitimately have the same display name
    // as its operating company. Allow that only after the travel inspector has
    // positively verified an inventory/booking detail page; otherwise a provider
    // homepage must not become a Tour product card.
    if(supplierKey&&titleKey===supplierKey&&payload.travelInventoryVerified!==true)continue;
    return Object.assign({},row,{title,productUrl:url,imageUrl:image});
  }
  return null;
}
function exactProductImage(candidate,payload){
  const adminRecord=ProductPipeline.administratorProductRecord(candidate); if(adminRecord&&adminRecord.imageUrl)return safeUrl(adminRecord.imageUrl);
  payload=plain(payload); const card=productCardOf(payload);
  const candidates=[card.image,card.imageUrl,card.imageOriginalUrl,card.thumbnail,card.thumbnailUrl,card.thumb,payload.imageUrl,payload.imageOriginalUrl,payload.image,payload.thumbnail,payload.thumb,candidate&&candidate.thumbnail_url];
  for(const value of candidates){ const url=safeUrl(value); if(url) return url; }
  return "";
}
function normalizedUrlKey(value){
  const url=safeUrl(value); if(!url) return "";
  try{ const u=new URL(url); u.hash=""; if(u.pathname!=="/")u.pathname=u.pathname.replace(/\/+$/,""); return u.toString(); }catch(_e){return "";}
}
function isRootPageUrl(value){
  const url=safeUrl(value); if(!url)return true;
  try{ const u=new URL(url); return (!u.pathname||u.pathname==="/")&&!u.search; }catch(_e){return true;}
}
function exactProductDestination(candidate,payload){
  const adminRecord=ProductPipeline.administratorProductRecord(candidate); if(adminRecord&&adminRecord.productUrl)return safeUrl(adminRecord.productUrl);
  payload=plain(payload); const card=productCardOf(payload);
  const supplierCandidates=[card.supplierUrl,payload.supplierSiteUrl,plain(payload.supplier).officialUrl,plain(payload.sellerResponsibility).supportUrl].map(normalizedUrlKey).filter(Boolean);
  const candidates=[
    payload.externalProductUrl,payload.officialProductUrl,payload.productUrl,payload.productPageUrl,
    card.productUrl,card.checkoutUrl,payload.detailUrl,payload.checkoutUrl,payload.purchaseUrl,payload.orderUrl,payload.productLink,
    plain(payload.directCommerceListing).destinationUrl,plain(payload.brokerageContract).destinationUrl,
    payload.url,payload.link,payload.href,candidate&&candidate.official_url
  ];
  for(const value of candidates){
    const url=safeUrl(value); if(!url||isRootPageUrl(url))continue;
    const key=normalizedUrlKey(url); if(supplierCandidates.includes(key))continue;
    return url;
  }
  return "";
}
function tourCommercialProfile(candidate,payload){
  payload=plain(payload); const card=productCardOf(payload);
  return ProductRanking.tourRightProfile({
    productName:exactProductTitle(candidate,payload),
    title:exactProductTitle(candidate,payload),
    summary:first(payload.summary,card.summary),
    description:first(payload.description,card.description),
    priorityLabel:first(payload.category,payload.type,payload.serviceType),
    productUrl:exactProductDestination(candidate,payload),
    url:exactProductDestination(candidate,payload)
  });
}
function qualifiedTourServiceCandidate(candidate,payload){
  payload=plain(payload);
  if(payload.travelService===true||payload.tourService===true||payload.bookingService===true) return true;
  return tourCommercialProfile(candidate,payload).service===true;
}
function qualifiedTourRecreationProductCandidate(candidate,payload){
  return tourCommercialProfile(candidate,payload).recreationProduct===true;
}
function qualifiedTourDiningCandidate(candidate,payload){
  return tourCommercialProfile(candidate,payload).diningAuxiliary===true;
}
function qualifiedTourCandidate(candidate,payload){
  return tourCommercialProfile(candidate,payload).eligible===true;
}
function productFirstVerifiedAt(candidate,payload){
  payload=plain(payload); const mapping=plain(payload.productMapping), timestamps=plain(payload.timestamps), research=plain(payload.research);
  return first(mapping.firstVerifiedAt,payload.firstVerifiedAt,payload.lastVerifiedAt,payload.listedAt,payload.discoveredAt,timestamps.discoveredAt,research.discoveredAt,candidate&&candidate.created_at,candidate&&candidate.updated_at);
}
function explicitHardRisk(payload){
  const risk=plain(payload&&payload.riskAssessment), runtimeRisk=plain(payload&&payload.risk);
  const supplier=plain(payload&&payload.supplierAssessment);
  const queueControl=plain(payload&&payload.queueControl);
  /* Missing/unfinished trust evidence is not itself a concrete danger signal.
     An authenticated administrator Front Match may publish a non-payable
     external-seller referral while those soft review fields remain pending.
     Keep only explicit safety, availability and seller-domain failures as hard
     blockers so the old market-evidence gate cannot silently cancel the
     administrator's publication request. */
  if(queueControl.permanentExcluded===true||queueControl.hiddenFromCountryQueue===true&&queueControl.rediscoveryAllowed===false) return true;
  if(payload&&payload.productPageLive===false) return true;
  if(payload&&payload.sameSupplierSite===false||risk.supplierSiteMatched===false||runtimeRisk.supplierSiteMatched===false||risk.explicitUnavailable===true||runtimeRisk.explicitUnavailable===true) return true;
  const blockers=unique([].concat(array(risk.blockers),array(runtimeRisk.blockers),array(supplier.blockers),array(payload&&payload.riskBlockers),array(payload&&payload.blockers),array(payload&&payload.hardBlockers))).map(lower).join(" ");
  return /fraud|scam|phish|malware|illegal|counterfeit|forgery|adult|porn|sanction|prohibited|unsafe|product_page_unavailable|supplier_product_domain_mismatch|사기|악성|피싱|불법|위조|성인|음란|제재|금지/.test(blockers);
}
function frontPublicationMarker(candidate){
  const payload=sourcePayload(candidate), front=plain(payload.frontPublication), review=plain(payload.review), pipeline=plain(payload.pipeline);
  const status=lower(first(front.status,review.publicationStatus,review.publicationRequested===true?"publish_requested":"",pipeline.explicitPublicationRequested===true?"publish_requested":""));
  // `ready`/`audit_ready` mean administrator placement is prepared but has not
  // been Front Matched.  Only an explicit publication request (or a later live
  // state) may enter the public registry.
  if(!["queued","publish_requested","matched","published","active"].includes(status)) return null;
  const placement=plain(payload.approvedPlacement||payload.selectedPlacement||payload.primaryPlacement||payload.placement);
  const page=first(placement.page,payload.page), section=first(placement.sectionKey,placement.section,payload.section,payload.psom_key);
  const country=MarketSaleScope.normalizeCountry(first(placement.country,front.country,payload.country,payload.targetCountry));
  const region=MarketSaleScope.normalizeRegion(first(placement.region,front.region,payload.region,"NATIONWIDE"),country)||"NATIONWIDE";
  if(!candidate||!candidate.id||!page||!section||!country) return null;
  return {
    status:"publish_requested", candidateId:candidate.id,
    assignmentId:first(front.assignmentId,"front-marker-"+candidate.id),
    page, section, country, region,
    requestedAt:first(front.requestedAt,review.decidedAt,candidate.updated_at,now()),
    requestedBy:first(front.requestedBy,review.decidedBy,"administrator"),
    priority:Number(first(placement.priority,payload.rankingScore,0))||0,
    manualPinned:bool(placement.manualPinned),
    authority:first(front.authority,"explicit_administrator_front_match")
  };
}
function frontWithdrawalMarker(candidate){
  const payload=sourcePayload(candidate), front=plain(payload.frontPublication), review=plain(payload.review), pipeline=plain(payload.pipeline);
  const status=lower(first(front.status,review.publicationStatus,pipeline.publicationStatus));
  const operation=lower(front.operation);
  // Only the durable marker written by the authenticated unpublication flow is
  // allowed to make an empty administrator queue authoritative. A generic empty
  // queue must never erase committed real-product snapshots.
  if(status!=="unpublish_requested"||operation!=="unmatch") return null;
  const placement=plain(payload.approvedPlacement||payload.selectedPlacement||payload.primaryPlacement||payload.placement), previous=plain(payload.previousApprovedPlacement);
  const page=first(front.page,placement.page,previous.page,payload.page), section=first(front.section,front.sectionKey,placement.sectionKey,placement.section,previous.sectionKey,previous.section,payload.section,payload.psom_key);
  const country=MarketSaleScope.normalizeCountry(first(front.country,placement.country,previous.country,payload.country,payload.targetCountry));
  const region=MarketSaleScope.normalizeRegion(first(front.region,placement.region,previous.region,payload.region,"NATIONWIDE"),country)||"NATIONWIDE";
  if(!candidate||!candidate.id||!country) return null;
  return {
    status:"unpublish_requested", operation:"unmatch", candidateId:candidate.id,
    assignmentId:first(front.assignmentId,"front-marker-"+candidate.id),
    page:page||null, section:section||null, country, region,
    requestedAt:first(front.requestedAt,candidate.updated_at,now()),
    requestedBy:first(front.requestedBy,"administrator"),
    reason:first(front.reason,"administrator_unmatch")
  };
}
function syntheticAssignmentFromMarker(candidate, marker){
  if(!marker) return null;
  return {
    id:marker.assignmentId,candidate_id:candidate.id,hub_key:marker.page,country_code:marker.country,
    region_code:marker.region||"NATIONWIDE",slot_key:marker.section,
    priority:marker.priority||0,state:marker.manualPinned?"pinned":"approved",publication_status:"publish_requested",
    manual_pinned:marker.manualPinned===true,updated_at:marker.requestedAt||candidate.updated_at||now(),updated_by:marker.requestedBy||"administrator"
  };
}
function publicationMarkerFromAssignment(candidate, assignment){
  candidate=plain(candidate); assignment=plain(assignment);
  if(!candidate.id || !administratorPublicationState(assignment.publication_status)) return null;
  const page=text(assignment.hub_key), section=text(assignment.slot_key);
  const country=MarketSaleScope.normalizeCountry(assignment.country_code);
  const region=MarketSaleScope.normalizeRegion(first(assignment.region_code,"NATIONWIDE"),country)||"NATIONWIDE";
  if(!page||!section||!country) return null;
  const envelope=assignmentFrontEnvelope(assignment);
  return {
    status:"publish_requested",
    candidateId:candidate.id,
    assignmentId:first(assignment.id,"assignment-"+candidate.id),
    page,section,country,region,
    title:envelope&&envelope.title||null,
    productUrl:envelope&&envelope.productUrl||null,
    imageUrl:envelope&&envelope.imageUrl||null,
    authorityEnvelopeDigest:envelope&&envelope.digest||null,
    requestedAt:first(assignment.updated_at,candidate.updated_at,now()),
    requestedBy:first(assignment.updated_by,"administrator"),
    priority:Number(assignment.priority||0)||0,
    manualPinned:assignment.manual_pinned===true,
    authority:"gslot_slot_assignments.publication_status"
  };
}
function supplierIdentity(candidate,payload){
  payload=plain(payload); const card=productCardOf(payload), seller=plain(payload.sellerResponsibility), supplier=plain(payload.supplier);
  const destination=exactProductDestination(candidate,payload);
  let destinationOrigin="";
  try { if(destination) destinationOrigin=new URL(destination).origin+"/"; } catch(_error){}
  return {
    url:safeUrl(first(card.supplierUrl,card.sellerUrl,payload.supplierSiteUrl,supplier.officialUrl,seller.supportUrl,candidate&&candidate.official_url,destinationOrigin)),
    name:first(card.supplierName,card.sellerName,payload.sellerName,payload.supplierName,supplier.name,seller.legalEntity,candidate&&candidate.title)
  };
}
function availabilityMatchesAssignment(row,assignment){
  row=plain(row); assignment=plain(assignment);
  const country=MarketSaleScope.normalizeCountry(assignment.country_code), rowCountry=MarketSaleScope.normalizeCountry(row.country_code);
  if(!country||rowCountry!==country) return false;
  const expected=MarketSaleScope.normalizeRegion(first(assignment.region_code,"NATIONWIDE"),country)||"NATIONWIDE";
  const actual=MarketSaleScope.normalizeRegion(first(row.region_code,"NATIONWIDE"),country)||"NATIONWIDE";
  return actual===expected && approvedAvailability(row.availability_state);
}
function syntheticAvailabilityFromMarker(candidate, marker){
  if(!marker) return [];
  const payload=sourcePayload(candidate), destination=safeUrl(marker&&marker.productUrl)||exactProductDestination(candidate,payload);
  return [{
    candidate_id:candidate.id,country_code:marker.country,region_code:marker.region||"NATIONWIDE",
    availability_state:"active",
    legal_basis:"Authenticated administrator Front Match for an external-seller referral. The external seller remains seller and merchant of record.",
    delivery_or_access:destination?"Administrator selected the official external seller product destination; checkout, delivery, returns, refunds and support remain with the external seller.":"Administrator selected an external-seller referral route.",
    updated_at:marker.requestedAt||candidate.updated_at||now(),updated_by:marker.requestedBy||"administrator"
  }];
}
function syntheticEvidenceFromMarker(candidate, marker){
  if(!marker) return [];
  const payload=sourcePayload(candidate), supplier=supplierIdentity(candidate,payload), url=first(safeUrl(marker&&marker.productUrl),supplier.url,exactProductDestination(candidate,payload));
  if(!url) return [];
  return [{
    id:"front-marker-evidence-"+candidate.id,candidate_id:candidate.id,evidence_type:"administrator_confirmed_official_supplier_product_reference",
    evidence_url:url,note:"Verified only as the administrator-selected official supplier/product reference for this Front Match; this does not assert IGDC seller, payment, delivery, return, refund or after-sales responsibility.",
    verified:true,created_at:marker.requestedAt||candidate.updated_at||now()
  }];
}
function explicitAdminReferralReady(candidate,assignment,availabilityRows){
  if(!administratorPublicationState(assignment&&assignment.publication_status)) return false;
  const envelope=assignmentFrontEnvelope(assignment);
  if(!envelope){
    const adminRecord=ProductPipeline.administratorProductRecord(candidate);
    if(!adminRecord||adminRecord.adminDisplayReady!==true||!safeUrl(adminRecord.productUrl)||!safeUrl(adminRecord.imageUrl)) return false;
  }
  if(!array(availabilityRows).length) return false;
  return true;
}
function explicitReferralRevenueRow(candidate,assignment){
  const payload=sourcePayload(candidate), supplier=supplierIdentity(candidate,payload), envelope=assignmentFrontEnvelope(assignment);
  return {
    id:first(assignment&&assignment.id,"admin-referral-"+text(candidate&&candidate.id)),
    candidate_id:candidate&&candidate.id,
    revenue_type:"external_referral",
    status:"administrator_nonpayable_referral",
    affiliate_url:first(envelope&&envelope.productUrl,exactProductDestination(candidate,payload)),
    provider_name:supplier.name,
    currency:null,
    note:"Authenticated administrator publication request; non-payable external seller referral",
    updated_at:first(assignment&&assignment.updated_at,candidate&&candidate.updated_at,now())
  };
}
function authoritativeSlotProfile(payload, slotStrategy){
  const required=array(slotStrategy&&slotStrategy.requiredSlotProfiles).map(text).filter(Boolean);
  const existing=first(plain(payload&&payload.productMapping).slotProfile,payload&&payload.slotProfile);
  if(existing&&required.includes(existing)) return existing;
  return first(required[0],slotStrategy&&slotStrategy.strategyId,existing);
}
function authoritativeProductClass(candidate,payload,page,slotStrategy){
  payload=plain(payload);
  const allowed=array(slotStrategy&&slotStrategy.allowedProductClasses).map(lower).filter(Boolean);
  const existing=lower(first(plain(payload.productMapping).productClass,payload.productClass));
  if(existing&&allowed.includes(existing)) return existing;
  // Tour accepts travel/booking services plus recreation goods and a small
  // auxiliary dining layer. Only actual travel/leisure services require the
  // travel-operator evidence gate; recreation goods and dining offers stay on
  // the external-seller/referral travel_product contract.
  if(page==="tour"){
    // Tour policy compatibility is decided before the Front Match is persisted.
    // At publication time, preserve that authoritative page/section decision
    // instead of reclassifying the same item again. Only genuine booking/service
    // offers use travel_service; every other approved Tour offer is travel_product.
    if(qualifiedTourServiceCandidate(candidate,payload)&&allowed.includes("travel_service")) return "travel_service";
    if(allowed.includes("travel_product")) return "travel_product";
  }
  if(allowed.includes("physical_product")) return "physical_product";
  return existing&&allowed.includes(existing)?existing:first(allowed[0],existing);
}
function authoritativeRequestedSlot(payload, assignment){
  if(!bool(assignment&&assignment.manual_pinned)) return "";
  const raw=first(plain(payload&&payload.placement).slot,payload&&payload.slot,assignment&&assignment.priority);
  const value=Number(raw);
  return Number.isInteger(value)&&value>=1&&value<=100?value:"";
}
function sourcePayload(candidate){
  const payload=plain(candidate.source_payload);
  if(isObject(payload.candidate)) return Object.assign({},payload.candidate);
  return Object.assign({},payload);
}
const SERVICE_EVIDENCE_RX = Object.freeze({
  shipping: /(?:shipping|delivery|dispatch|fulfil(?:l)?ment|ship\s*to|배송|배달|출고|택배|配送|配達|発送|送貨|送货|env[ií]o|entrega|livraison|expédition|lieferung|versand|spedizione|bezorging|доставка|توصيل|شحن|डिलीवरी|वितरण|ডেলিভারি|ترسیل|pengiriman|penghantaran|giao\s*hàng|จัดส่ง|teslimat|usafirishaji)/i,
  returns: /(?:returns?|refunds?|exchange|cancell?ation|반품|교환|환불|返品|返金|交換|退貨|退款|换货|devoluci[oó]n|reembolso|retour|remboursement|rückgabe|erstattung|reso|rimborso|retourneren|terugbetaling|возврат|возмещение|إرجاع|استرداد|वापसी|रिफंड|ফেরত|রিফান্ড|واپسی|ریفنڈ|pengembalian|refund|hoàn\s*trả|คืนสินค้า|คืนเงิน|iade|geri\s*ödeme|marejesho)/i,
  support: /(?:customer\s*(?:service|support|care)|support|contact|help\s*center|고객센터|고객지원|문의|客服|客户服务|カスタマーサポート|お問い合わせ|atenci[oó]n\s+al\s+cliente|servicio\s+al\s+cliente|service\s+client|kundendienst|kundenservice|servizio\s+clienti|klantenservice|поддержка|служба\s+поддержки|خدمة\s+العملاء|دعم|ग्राहक\s+सेवा|সহায়তা|کسٹمر\s+سروس|layanan\s+pelanggan|khách\s+hàng|บริการลูกค้า|müşteri\s+hizmetleri|huduma\s+kwa\s+wateja)/i
});
function serviceEvidenceRows(rows, kind, strictForeign){
  const rx=SERVICE_EVIDENCE_RX[kind];
  return array(rows).filter(verifiedEvidenceRow).filter((row)=>{
    // Evidence notes can contain negations such as "does not assert delivery".
    // Classify only by the evidence type and the policy URL itself so a generic
    // administrator note can never become a false service verification.
    const hay=strictForeign?text(row&&row.evidence_type):[row&&row.evidence_type,row&&row.evidence_url].map(text).join(" ");
    return !!(rx&&rx.test(hay));
  });
}
function serviceProof(kind, explicitUrl, evidence, evidenceRows, strictForeign){
  const direct=safeUrl(explicitUrl);
  const rows=serviceEvidenceRows(evidenceRows,kind,strictForeign);
  const rowUrl=first.apply(null,rows.map(row=>safeUrl(row&&row.evidence_url)));
  // For a NEW overseas market a URL entered in a candidate or an admin
  // assignment is a claim, not proof. Require a verified, service-specific
  // evidence ledger record; no homepage/checkout/synthetic marker substitute.
  const proofUrl=strictForeign?(rowUrl||""):(direct||rowUrl||"");
  const notes=unique([text(evidence)].concat(rows.flatMap(row=>[text(row&&row.evidence_type),text(row&&row.note)])).filter(Boolean));
  const verified=!!proofUrl && (strictForeign?rows.length>0:!!direct||rows.length>0);
  return { verified, evidenceUrl:proofUrl||null, evidence:verified?notes:[] };
}
function publicSellerCrosscheck(rows,supplierUrl){
  let supplierHost="";try{supplierHost=new URL(supplierUrl).hostname.toLowerCase().replace(/^www\./,"");}catch(_e){}
  const externallySourced=row=>{
    if(!verifiedEvidenceRow(row))return false;
    try{const host=new URL(row.evidence_url).hostname.toLowerCase().replace(/^www\./,"");
      return !!host && !!supplierHost && host!==supplierHost && !host.endsWith("."+supplierHost) && !supplierHost.endsWith("."+host);
    }catch(_e){return false;}
  };
  // Evidence can be gathered from publicly accessible company directories,
  // government registries or independently verified outbound seller listings.
  // The seller need not send IGDC business certificates or documents.
  const identity=array(rows).some(row=>externallySourced(row)&&/(?:business[_ -]?registr|company[_ -]?registr|merchant[_ -]?licen|legal[_ -]?identity|public[_ -]?(?:supplier|seller|merchant)[_ -]?(?:directory|listing)|verified[_ -]?public[_ -]?seller|사업자등록|법인등기|상업등기|공개[_ -]?업체[_ -]?목록)/i.test(text(row&&row.evidence_type)));
  const refund=array(rows).some(row=>verifiedEvidenceRow(row)&&/(?:refund|reimburse|return[_ -]?refund|환불|返金|退款|reembolso|remboursement|rückerstattung|rimborso|возмещени|استرداد|คืนเงิน)/i.test(text(row&&row.evidence_type)));
  return {identity,refund,method:"public_source_crosscheck",sellerDocumentsRequested:false};
}
// Only newly inserted overseas product candidates that carry the durable
// server-issued research marker receive the strict new-publication gate.
// Existing configured IP countries (KR and every other country alike) and
// their already recorded cards are never reclassified merely by nationality.
function needsNewForeignSafety(candidate,country){
  const payload=sourcePayload(candidate),scope=plain(payload.foreignSupplierSafety);
  return text(candidate&&candidate.source_ref)===PRODUCT_RESEARCH_SOURCE_REF &&
    scope.schema==="igdc-foreign-new-product-safety.v1" && scope.required===true &&
    !!country && country!=="KR" && MarketSaleScope.normalizeCountry(scope.country)===country;
}
function marketRecord(candidate, availability, evidenceRows, options){
  const payload=sourcePayload(candidate), adminExternalSeller=plain(options).administratorExternalSeller===true, supplier=supplierIdentity(candidate,payload);
  const country=MarketSaleScope.normalizeCountry(availability.country_code);
  const strictForeign=needsNewForeignSafety(candidate,country) && plain(options).existingPublished!==true;
  const verifiedSellerProof=strictForeign?publicSellerCrosscheck(evidenceRows,supplier.url):null;
  const region=MarketSaleScope.normalizeRegion(availability.region_code,country);
  const nationwide=!region || region==="NATIONWIDE";
  const legalBasis=text(availability.legal_basis);
  const deliveryEvidence=text(availability.delivery_or_access);
  const evidenceUrl=safeUrl(first(payload.marketEvidenceUrl,payload.shippingPolicyUrl,payload.returnsPolicyUrl,payload.supportUrl,supplier.url,candidate.official_url));
  const verifiedEvidence=(evidenceRows||[]).filter(row=>bool(row.verified)).map(row=>safeUrl(row.evidence_url)).filter(Boolean);
  const commonUrl=evidenceUrl||verifiedEvidence[0]||"";
  const seller=plain(payload.sellerResponsibility);
  const administratorServiceProof=(kind,existing)=>{
    if(strictForeign) return existing; // Never manufacture overseas proof from a homepage.
    if(existing&&existing.verified===true) return existing;
    if(!adminExternalSeller) return existing;
    const url=safeUrl(first(supplier.url,commonUrl,exactProductDestination(candidate,payload)));
    return {
      verified:true,
      evidenceUrl:url||null,
      evidence:unique([legalBasis,deliveryEvidence,"Authenticated administrator Front Match confirms that the selected external seller remains responsible for "+kind+" in this market; IGDC does not provide that service."])
    };
  };
  const shippingProof=administratorServiceProof("delivery/fulfillment",serviceProof("shipping",payload.shippingPolicyUrl,first(deliveryEvidence,legalBasis),evidenceRows,strictForeign));
  const returnsProof=administratorServiceProof("returns/refunds",serviceProof("returns",payload.returnsPolicyUrl,first(legalBasis,deliveryEvidence),evidenceRows,strictForeign));
  const supportProof=administratorServiceProof("customer support",serviceProof("support",payload.supportUrl,first(legalBasis,deliveryEvidence),evidenceRows,strictForeign));
  // Check publicly gathered policy and identity sources, never supplier-
  // submitted paperwork or a fictitious "no fraud" certification.
  if(strictForeign && !verifiedSellerProof.refund) returnsProof.verified=false;
  return {
    country,
    // The DB stores nationwide as the explicit NATIONWIDE sentinel.  Preserve
    // the market-sale contract's boolean as well so validation does not mistake
    // a nationwide record for a region-scoped record with no regions.
    region:region||"NATIONWIDE",
    nationwide,
    active:true,
    verifiedAt:first(availability.updated_at,candidate.updated_at),
    shipping:shippingProof,
    returns:returnsProof,
    support:supportProof,
    // explicitAdminReferralReady() has already verified the exact seller
    // identity, product destination, image, scope availability and hard-risk
    // state.  That authenticated Front Match is authoritative evidence that
    // the external seller (not IGDC) remains responsible for this listing.
    sellerResponsibility:{
      verified:strictForeign?(verifiedSellerProof.identity && !!first(seller.legalEntity,payload.sellerLegalEntity,payload.sellerName)):adminExternalSeller?true:bool(first(seller.verified,true)),
      legalEntity:strictForeign?first(seller.legalEntity,payload.sellerLegalEntity,payload.sellerName):first(seller.legalEntity,supplier.name,payload.sellerLegalEntity,payload.sellerName,plain(payload.supplier).name,candidate.title),
      supportUrl:safeUrl(first(seller.supportUrl,payload.supportUrl,supplier.url,commonUrl))||null
    },
    source:{name:"global-slot-console",url:first(supplier.url,safeUrl(candidate.official_url))||null},
    evidence:unique([legalBasis,deliveryEvidence].concat(verifiedEvidence))
  };
}
// Existing external referral: a genuine, explicitly confirmed administrator review
// is new evidence of market responsibility, not a rewrite of the historical check.
// Keep prior timestamp/source for audit and never waive the canonical 30-day gate.
function applyExistingMarketAdminReview(record,candidate,availability,assignment,envelope,options){
  const review=plain(envelope&&envelope.marketEvidenceReconfirmation),payload=sourcePayload(candidate),supplier=supplierIdentity(candidate,payload),opts=plain(options);
  if(!opts.administratorExternalSeller||!opts.trafficOnly||review.schema!=="igdc-existing-market-admin-review.v1"||!text(review.confirmedBy)||!text(review.binding)||!approvedAvailability(availability&&availability.availability_state)||!availabilityMatchesAssignment(availability,assignment))return record;
  // Synthetic fallback is not existing market evidence; no new foreign gate bypass.
  if(!opts.existingAvailability||needsNewForeignSafety(candidate,record.country)||plain(payload.foreignSupplierSafety).required===true)return record;
  const prior=Date.parse(record.verifiedAt),reviewAt=Date.parse(review.confirmedAt),nowMs=Date.now();
  if(!Number.isFinite(prior)||Date.parse(availability.updated_at)!==prior||!Number.isFinite(reviewAt)||prior>=nowMs-30*86400000||reviewAt<=prior||reviewAt>nowMs+300000||reviewAt<nowMs-30*86400000)return record;
  if(record.active!==true||!record.shipping?.verified||!record.returns?.verified||!record.support?.verified||!record.sellerResponsibility?.verified||!record.sellerResponsibility.legalEntity)return record;
  if(safeUrl(exactProductDestination(candidate,payload))!==safeUrl(envelope.productUrl))return record;
  function host(url){try{return new URL(url).hostname.toLowerCase().replace(/^www\./,"");}catch(_e){return "";}}
  const sellerHost=host(supplier.url),productHost=host(envelope.productUrl),selectedHost=host(envelope.supplierUrl),supportHost=host(record.sellerResponsibility.supportUrl);
  if(!sellerHost||sellerHost!==productHost||sellerHost!==selectedHost||sellerHost!==supportHost)return record;
  if(!record.shipping.evidenceUrl&&!array(record.shipping.evidence).length||!record.returns.evidenceUrl&&!array(record.returns.evidence).length||!record.support.evidenceUrl&&!array(record.support.evidence).length)return record;
  return Object.assign({},record,{verifiedAt:review.confirmedAt,source:Object.assign({},plain(record.source),{verificationMethod:"explicit_administrator_market_reconfirmation",independentRemoteVerification:false,originalMarketVerifiedAt:record.verifiedAt,reviewBinding:review.binding}),evidence:unique(array(record.evidence).concat(["Administrator explicitly reconfirmed existing product, sale scope, delivery, return/refund and support obligations; external seller remains responsible."]))});
}
function unique(values){ return Array.from(new Set((values||[]).map(text).filter(Boolean))); }
function runtimeTravelOperatorEvidence(candidate,payload,assignment){
  payload=plain(payload); assignment=plain(assignment);
  if(lower(assignment.hub_key)!=="tour" || !qualifiedTourServiceCandidate(candidate,payload)) return plain(payload.travelOperator);
  const runtime=plain(payload.runtimeValidation), prior=plain(payload.travelOperator), supplier=plain(payload.supplier), seller=plain(payload.sellerResponsibility);
  const liveVerified=lower(runtime.state)==="live" || (payload.productPageLive===true && payload.inspectionComplete===true && !runtime.state);
  const operatorName=first(prior.name,prior.operatorName,payload.supplierName,supplier.name,seller.legalEntity);
  const supplierUrl=safeUrl(first(prior.supportUrl,prior.bookingPolicyUrl,payload.supportUrl,supplier.supportUrl,supplier.officialUrl,payload.supplierSiteUrl,seller.supportUrl));
  const bookingUrl=exactProductDestination(candidate,payload);
  if(!liveVerified || !operatorName || !(supplierUrl||bookingUrl)) return prior;
  // This is not a licence assertion. It records only that the authenticated
  // administrator selected a live booking/service detail page whose external
  // operator identity and service URL were revalidated immediately before
  // publication. The external operator remains responsible for the service.
  return Object.assign({},prior,{
    responsibleOperatorVerified:true,
    name:operatorName,operatorName,
    supportUrl:first(prior.supportUrl,supplierUrl,bookingUrl),
    bookingPolicyUrl:first(prior.bookingPolicyUrl,bookingUrl),
    evidenceSource:"administrator_live_travel_detail_validation",
    verifiedAt:first(runtime.checkedAt,payload.inspectedAt,candidate&&candidate.updated_at,now()),
    externalOperator:true,igdcOperator:false
  });
}
function compactPayload(candidate, assignment, availabilityRows, revenueRows, evidenceRows, ipPolicy, options){
  const payload=sourcePayload(candidate), adminExternalSeller=plain(options).administratorExternalSeller===true, supplier=supplierIdentity(candidate,payload);
  const assignmentInfo=assignment||{}, frontEnvelope=assignmentFrontEnvelope(assignmentInfo);
  const revenue=(revenueRows||[]).find(row=>approvedRevenue(row.status)) || (revenueRows||[]).find(row=>lower(row.status)==="administrator_nonpayable_referral") || {};
  const revenueType=lower(revenue.revenue_type);
  const trafficOnly=revenueType==="external_referral";
  const payloadDirect=plain(payload.directCommerceListing);
  const payloadContract=plain(payload.brokerageContract);
  const revenueProvider=first(revenue.provider_name,payloadContract.providerName,payloadDirect.providerName);
  const revenueId=first(revenue.id,payloadContract.id,payloadDirect.contractId,assignmentInfo.id);
  const revenueUrl=safeUrl(first(revenue.affiliate_url,payloadContract.destinationUrl,payloadDirect.destinationUrl));
  const disclosureReady=bool(first(payloadContract.disclosureReady,payloadDirect.disclosureReady));
  const payoutBasisVerified=bool(first(payloadContract.payoutBasisVerified,payloadDirect.payoutBasisVerified));
  const storedSettlementMode=lower(first(payloadContract.settlementMode,payloadDirect.settlementMode));
  const directPayable=["advertising","brokerage","lead","referral","sponsor"].includes(revenueType) && !!revenueProvider && !!revenueId && disclosureReady && payoutBasisVerified && !!storedSettlementMode;
  const settlementMode=directPayable?storedSettlementMode:(trafficOnly?"traffic_only":"provider_program");
  const existingPublished=["matched","published","active"].includes(lower(assignmentInfo.publication_status));
  // A first-time publish_requested row is NOT evidence of an established card.
  // Conversely a pre-existing foreign card may also be publish_requested;
  // only the durable first-insert marker differentiates them safely.
  const assignmentCountry=MarketSaleScope.normalizeCountry(assignmentInfo.country_code);
  const newForeignSafety=needsNewForeignSafety(candidate,assignmentCountry) && !existingPublished;
  const markets=(availabilityRows||[]).map(row=>applyExistingMarketAdminReview(marketRecord(candidate,row,evidenceRows,{administratorExternalSeller:adminExternalSeller,existingPublished}),candidate,row,assignmentInfo,frontEnvelope,{administratorExternalSeller:adminExternalSeller,trafficOnly,existingAvailability:plain(options).existingAvailability===true}));
  const pageMap={home:"home",distribution:"distribution",network:"network",tour:"tour",social:"social"};
  const page=pageMap[first(frontEnvelope&&frontEnvelope.page,assignmentInfo.hub_key)]||text(payload.page);
  // The selected Global Slot assignment is the authoritative publication
  // route. A stale candidate payload must never override the administrator's
  // current page/section decision.
  const section=first(frontEnvelope&&frontEnvelope.sectionKey,assignmentInfo.slot_key,payload.section);
  const policyDoc=plain(ipPolicy&&ipPolicy.policy);
  const pageStrategies=plain(plain(policyDoc.slotStrategies)[page]);
  const slotStrategy=plain(pageStrategies[section]);
  const slotProfile=authoritativeSlotProfile(payload,slotStrategy);
  const productClass=authoritativeProductClass(candidate,payload,page,slotStrategy);
  // gslot_slot_assignments.priority is ranking priority, not a physical slot.
  // Only a manually pinned assignment may request a concrete slot number.
  const requestedSlot=authoritativeRequestedSlot(payload,assignmentInfo);
  const tourPresentation=page==="tour"?tourSameCardPresentation(candidate,payload,assignmentInfo):null;
  const destination=first(tourPresentation&&tourPresentation.productUrl,frontEnvelope&&frontEnvelope.productUrl,exactProductDestination(candidate,payload));
  const image=first(tourPresentation&&tourPresentation.imageUrl,frontEnvelope&&frontEnvelope.imageUrl,exactProductImage(candidate,payload));
  const rawTitle=first(tourPresentation&&tourPresentation.title,frontEnvelope&&frontEnvelope.title,exactProductTitle(candidate,payload));
  const title=!genericProductTitle(rawTitle)?rawTitle:(page==="tour"?"":first(supplier.name,"Verified product"));
  const runtimeState=lower(plain(payload.runtimeValidation).state);
  const administratorValidatedOrderPath=!!destination && (!!frontEnvelope || runtimeState==="live" || (payload.productPageLive===true && payload.inspectionComplete===true));
  const firstVerifiedAt=productFirstVerifiedAt(candidate,payload);
  const card=productCardOf(payload);
  const rawPrice=first(frontEnvelope&&frontEnvelope.price,card.price,payload.price,payload.salePrice,payload.currentPrice);
  const rawCurrency=first(frontEnvelope&&frontEnvelope.priceCurrency,card.priceCurrency,card.currency,payload.priceCurrency,payload.currency);
  const authorityCountry=MarketSaleScope.normalizeCountry(assignmentInfo.country_code), authorityRegion=MarketSaleScope.normalizeRegion(first(assignmentInfo.region_code,"NATIONWIDE"),authorityCountry)||"NATIONWIDE";
  const foreignEvidenceVerified=markets.some(record=>record.country===authorityCountry &&
    record.shipping&&record.shipping.verified===true && record.returns&&record.returns.verified===true &&
    record.support&&record.support.verified===true && record.sellerResponsibility&&record.sellerResponsibility.verified===true);
  const administratorFrontMatchAuthority=adminExternalSeller?{
    schema:"igdc-administrator-front-match-authority.v1",verified:true,assignmentId:text(assignmentInfo.id),publicationStatus:adminExternalSeller?"publish_requested":lower(assignmentInfo.publication_status),
    page,section,country:authorityCountry,region:authorityRegion,externalSeller:true,noIgdcCheckout:true,noIgdcPayment:true,
    existingPublished,foreignEvidenceVerified,
    verifiedAt:first(frontEnvelope&&frontEnvelope.requestedAt,assignmentInfo.updated_at,candidate.updated_at,now()),verificationSource:frontEnvelope?"gslot-slot-assignment-front-authority-envelope":"canonical-global-slot-relations",authorityEnvelopeDigest:frontEnvelope&&frontEnvelope.digest||undefined
  }:undefined;
  const administratorSelectionDigest=adminExternalSeller?sha256([
    text(candidate&&candidate.id),text(assignmentInfo.id),page,section,authorityCountry,authorityRegion,
    destination,image,title,first(frontEnvelope&&frontEnvelope.digest,"")
  ].join("|")):"";
  const item=Object.assign({},payload,{
    // The DB primary key is the Front Match identity. Never substitute a supplier payload ID.
    id:text(candidate.id),
    title,
    name:title,
    summary:"",
    description:"",
    url:destination,
    link:destination,
    href:destination,
    externalProductUrl:destination,
    productUrl:destination,
    productPageUrl:destination,
    detailUrl:destination,
    checkoutUrl:destination,
    externalOutboundUrl:trafficOnly?destination:payload.externalOutboundUrl,
    image,
    thumb:image,
    thumbnail:image,
    price:rawPrice||undefined,
    currency:rawCurrency||undefined,
    firstVerifiedAt:firstVerifiedAt||undefined,
    page,
    channel:page,
    route:page,
    section,
    psom_key:section,
    slotKey:section,
    bind:Object.assign({},plain(payload.bind),{page,section,psom_key:section,slot:requestedSlot}),
    layerPointer:Object.assign({},plain(payload.layerPointer),{page,section,slot:requestedSlot}),
    placement:Object.assign({},plain(payload.placement),{page,section,slot:requestedSlot}),
    source:{name:first(frontEnvelope&&frontEnvelope.supplierName,plain(payload.source).name,supplier.name,candidate.title,"Approved commerce member"),url:first(frontEnvelope&&frontEnvelope.supplierUrl,plain(payload.source).url,supplier.url,candidate.official_url,destination)},
    orderReady:bool(first(payload.orderReady,administratorValidatedOrderPath)),
    searchBankContract:Object.assign({},plain(payload.searchBankContract),{frontSupplyAllowed:true,searchBankEligible:true,snapshotEligible:true,indexEligible:true,orderReady:bool(first(plain(payload.searchBankContract).orderReady,administratorValidatedOrderPath)),lastVerifiedAt:first(plain(payload.runtimeValidation).checkedAt,candidate.updated_at,plain(payload.searchBankContract).lastVerifiedAt),trustScore:Number(plain(payload.searchBankContract).trustScore||payload.trustScore||75),trustTier:first(plain(payload.searchBankContract).trustTier,payload.trustTier,"A"),officialSource:adminExternalSeller?true:bool(first(plain(payload.searchBankContract).officialSource,payload.officialSource,true)),producerVerified:bool(first(plain(payload.searchBankContract).producerVerified,payload.producerVerified,true)),marketAvailability:{markets}}),
    marketAvailability:{markets},
    // Propagated by the trusted Registry bridge; legacy candidates omit this.
    foreignSupplierSafety:newForeignSafety?{
      schema:"igdc-foreign-new-product-safety.v1",country:assignmentCountry,required:true
    }:undefined,
    administratorFrontMatchAuthority,
    administratorFrontMatchRecord:frontEnvelope?{schema:frontEnvelope.schema,candidateId:frontEnvelope.candidateId,title:frontEnvelope.title,productUrl:frontEnvelope.productUrl,imageUrl:frontEnvelope.imageUrl,supplierName:frontEnvelope.supplierName||undefined,supplierUrl:frontEnvelope.supplierUrl||undefined,price:frontEnvelope.price==null?undefined:frontEnvelope.price,priceCurrency:frontEnvelope.priceCurrency||undefined,availability:frontEnvelope.availability==null?undefined:frontEnvelope.availability,page:frontEnvelope.page,section:frontEnvelope.sectionKey,country:frontEnvelope.country,region:frontEnvelope.region,digest:frontEnvelope.digest}:undefined,
    directCommerceListing:Object.assign({},plain(payload.directCommerceListing),{
      sourceTier:"approved_commerce_member",
      revenueType:first(plain(payload.directCommerceListing).revenueType,revenueType),
      contractApproved:directPayable,
      contractStatus:directPayable?"approved":(trafficOnly?"traffic_only":"provider_program"),
      contractId:first(plain(payload.directCommerceListing).contractId,revenueId),
      providerName:first(plain(payload.directCommerceListing).providerName,revenueProvider),
      counterparty:first(plain(payload.directCommerceListing).counterparty,revenueProvider),
      disclosureReady:directPayable,
      payoutBasisVerified:directPayable,
      settlementMode:first(plain(payload.directCommerceListing).settlementMode,settlementMode),
      destinationUrl:first(revenueUrl,destination,plain(payload.directCommerceListing).destinationUrl),
      expectedNetRevenuePerOrder:first(plain(payload.directCommerceListing).expectedNetRevenuePerOrder,payload.expectedNetRevenuePerOrder)
    }),
    candidateSelection:Object.assign({},plain(payload.candidateSelection),adminExternalSeller?{
      releaseEligible:true,
      sourceTier:"approved_commerce_member",
      selectionDigest:administratorSelectionDigest,
      selectionSource:"administrator_front_match",
      assignmentId:text(assignmentInfo.id),
      page,section,country:authorityCountry,region:authorityRegion
    }:{}),
    commerceCandidate:Object.assign({},plain(payload.commerceCandidate),{
      sourceTier:"approved_commerce_member",
      origin:"global-slot-console",
      essentialClass:first(plain(payload.commerceCandidate).essentialClass,payload.essentialClass),
      releaseEligible:adminExternalSeller?true:plain(payload.commerceCandidate).releaseEligible,
      selectionDigest:adminExternalSeller?administratorSelectionDigest:plain(payload.commerceCandidate).selectionDigest
    }),
    sellerResponsibility:Object.assign({},plain(payload.sellerResponsibility),{verified:true,legalEntity:first(frontEnvelope&&frontEnvelope.supplierName,plain(payload.sellerResponsibility).legalEntity,supplier.name,payload.sellerLegalEntity,payload.sellerName,candidate.title),supportUrl:first(frontEnvelope&&frontEnvelope.supplierUrl,plain(payload.sellerResponsibility).supportUrl,payload.supportUrl,supplier.url,candidate.official_url,destination)}),
    sponsorship:Object.assign({},plain(payload.sponsorship),
      revenueType==="sponsor" && directPayable ? {
        active:true, enabled:true, required:true, mode:"sponsored",
        disclosed:true, verified:true, sponsorName:revenueProvider, provider:revenueProvider, contractId:revenueId,
        disclosureSource:"approved_sponsor_revenue_record"
      } : {}
    ),
    brokerageContract:Object.assign({},plain(payload.brokerageContract),{
      approved:directPayable,
      status:directPayable?"approved":(trafficOnly?"traffic_only":"provider_program"),
      id:first(plain(payload.brokerageContract).id,revenueId),
      type:first(plain(payload.brokerageContract).type,revenueType,"brokerage"),
      providerName:first(plain(payload.brokerageContract).providerName,revenueProvider),
      counterparty:first(plain(payload.brokerageContract).counterparty,revenueProvider),
      disclosureReady:directPayable,
      payoutBasisVerified:directPayable,
      settlementMode:first(plain(payload.brokerageContract).settlementMode,settlementMode),
      destinationUrl:first(revenueUrl,destination,plain(payload.brokerageContract).destinationUrl),
      currency:first(plain(payload.brokerageContract).currency,revenue.currency),
      approvalSource:"global-slot-console-approved-revenue-record",
      approvalRecordId:revenueId||null,
      note:first(plain(payload.brokerageContract).note,revenue.note),
      expectedNetRevenuePerOrder:first(plain(payload.brokerageContract).expectedNetRevenuePerOrder,payload.expectedNetRevenuePerOrder)
    }),
    originCountry:first(payload.originCountry,payload.manufacturingCountry),
    productMapping:Object.assign({},plain(payload.productMapping),{slotProfile,productClass,productIdentity:first(plain(payload.productMapping).productIdentity,payload.productId,candidate.id),strategyId:first(slotStrategy.strategyId,slotProfile),strategyRole:first(slotStrategy.role),policyDerivedSlotProfile:!!slotStrategy.strategyId,firstVerifiedAt:firstVerifiedAt||undefined}),
    travelOperator:runtimeTravelOperatorEvidence(candidate,payload,assignmentInfo)
  });
  return item;
}

function currentAdministratorAssignmentMatches(candidate,row){
  const payload=sourcePayload(candidate), queueControl=plain(payload.queueControl), decision=lower(payload.slotDecision);
  if(queueControl.permanentExcluded===true||queueControl.hiddenFromCountryQueue===true) return false;
  if(decision&&decision!=="slot_candidate") return false;
  const placement=plain(payload.approvedPlacement||payload.selectedPlacement||payload.primaryPlacement||payload.placement);
  const page=text(first(placement.page,payload.page)), section=text(first(placement.sectionKey,placement.section,payload.section,payload.psom_key));
  if(!page||!section) return false;
  if(text(row&&row.hub_key)!==page||text(row&&row.slot_key)!==section) return false;
  const wantedCountry=MarketSaleScope.normalizeCountry(first(placement.country,payload.country,payload.targetCountry));
  const rowCountry=MarketSaleScope.normalizeCountry(row&&row.country_code);
  if(wantedCountry&&rowCountry!==wantedCountry) return false;
  const country=wantedCountry||rowCountry;
  const wantedRegion=MarketSaleScope.normalizeRegion(first(placement.region,payload.region,"NATIONWIDE"),country)||"NATIONWIDE";
  const rowRegion=MarketSaleScope.normalizeRegion(first(row&&row.region_code,"NATIONWIDE"),country)||"NATIONWIDE";
  return wantedRegion===rowRegion;
}


// Immutable ID cursor: timestamps are often identical within a prepared batch
// and can change while a deploy reads. Keep the old newest-first semantics
// after reading all rows, without relying on mutable timestamp offsets.
// Retry only read-only transient failures, at the SAME cursor/offset. Do not
// retry invalid queries or authorization failures, and never publish partial data.
function retryableRead(error){
  const code=String(error&&error.dbCode||error&&error.code||""),status=Number(error&&error.statusCode||0);
  if([400,401,403,404,422].includes(status)&&code!=="57014")return false;
  return /^(57014|55P03|40P01|53300|57P0[123]|08\w{3})$/.test(code)||[429,500,502,503,504].includes(status)||/statement timeout|lock timeout|fetch failed|connection reset|ECONNRESET|ETIMEDOUT|AbortError|TimeoutError/i.test(String(error&&error.name||"")+" "+String(error&&error.message||error));
}
async function selectAllRows(sb,table,selectClause,orderClause,pageSize,options={}){
  let size=Math.max(25,Math.min(1000,Number(pageSize)||200));
  const out=[],hasId=/^select=id(?:,|$)/.test(selectClause),seen=new Set();
  const stats=options.stats||{pages:0,retries:0,rows:0};
  const delay=options.delay||((ms)=>new Promise(resolve=>setTimeout(resolve,ms)));
  let cursor="",offset=0,previousPageDigest="",page=0;
  for(;;){
    const order=hasId?"order=id.asc":orderClause+",candidate_id.asc,country_code.asc,region_code.asc";
    const filter=hasId?(cursor?"&id=gt."+encodeURIComponent(cursor):""):"&offset="+offset;
    let rows;
    for(let attempt=1;;attempt++){
      try{
        rows=await sb.select(table,selectClause+"&"+order+"&limit="+size+filter+(options.filter||""));
        stats.pages++; break;
      }catch(error){
        const context={table,page:page+1,offset:hasId?null:offset,cursor:hasId?cursor:null,limit:size,attempt,dbCode:error&&error.dbCode||null,httpStatus:error&&error.statusCode||null};
        if(attempt>=4||!retryableRead(error)){
          const e=new Error("registry_read_failed:"+table+": "+String(error&&error.message||error));e.registryRead=context;throw e;
        }
        stats.retries++;console.warn("IGDC_REGISTRY_READ_RETRY "+JSON.stringify(context));
        size=Math.max(25,Math.floor(size/2));await delay(500*2**(attempt-1));
      }
    }
    if(!Array.isArray(rows)||rows.length>size)throw new Error("registry_invalid_page:"+table);
    if(!rows.length)break;
    if(!hasId){const digest=sha256(rows);if(digest===previousPageDigest)throw new Error("registry_offset_stalled:"+table);previousPageDigest=digest;}
    for(const row of rows){
      if(!row||typeof row!=="object")throw new Error("registry_invalid_row:"+table);
      if(options.allowedIds&&!options.allowedIds.has(text(row.candidate_id)))throw new Error("registry_related_scope_mismatch:"+table);
      if(hasId){const id=text(row.id);if(!id||seen.has(id))throw new Error("registry_duplicate_or_missing_id:"+table);seen.add(id);}
      out.push(row);
    }
    if(hasId){const next=text(rows[rows.length-1].id);if(!next||next===cursor)throw new Error("registry_cursor_stalled:"+table);cursor=next;}
    else offset+=rows.length;
    page++;stats.rows+=rows.length;
    // Even a short page can be the server's configured row cap. Read to empty.
  }
  if(hasId){const field=orderClause.includes("created_at")?"created_at":"updated_at";
    out.sort((a,b)=>(Date.parse(b[field])||0)-(Date.parse(a[field])||0)||text(a.id).localeCompare(text(b.id)));}
  return out;
}
// Complete global publication universe, NOT the candidateIds of the clicked
// button. Legacy durable markers and existing publications remain eligible.
function relatedCandidateIds(candidates,assignmentByCandidate){
  return unique(candidates.filter(candidate=>{
    const rows=assignmentByCandidate.get(candidate.id)||[];
    if(rows.some(row=>administratorPublicationState(row.publication_status)))return true;
    return allowedCandidateStatus(candidate.status)&&[PRODUCT_RESEARCH_SOURCE_REF,CANDIDATE_REVIEW_SOURCE_REF].includes(text(candidate.source_ref))&&!!frontPublicationMarker(candidate);
  }).map(row=>text(row.id)));
}
function postgrestLiteral(value){return '"'+String(value).replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"';}
async function readRelatedRows(sb,table,selectClause,orderClause,ids,stats){
  const out=[],seen=new Set();
  for(let i=0;i<ids.length;){
    // Keep REST URL bounded even if IDs are longer than ordinary product IDs.
    const batch=[];let chars=0;
    while(i<ids.length&&batch.length<100){const n=encodeURIComponent(postgrestLiteral(ids[i])).length+3;if(batch.length&&chars+n>4500)break;batch.push(ids[i++]);chars+=n;}
    const filter="&candidate_id=in."+encodeURIComponent("("+batch.map(postgrestLiteral).join(",")+")");
    const rows=await selectAllRows(sb,table,selectClause,orderClause,200,{filter,allowedIds:new Set(batch),stats});
    for(const row of rows){if(row.id!=null){const id=text(row.id);if(seen.has(id))throw new Error("registry_related_duplicate_id:"+table);seen.add(id);}out.push(row);}
  }
  // Each candidate appears in exactly one batch; its original within-candidate
  // ordering is unchanged. The projection never compares unrelated candidates.
  return out;
}
async function syncApprovedCandidates(input){
  const root=rootOf(input);
  const file=queuePath(root);
  if(!requiredEnvPresent()) return {ok:true,status:"not_configured",version:VERSION,wrote:false,file,reason:"global-slot-console-supabase-not-configured"};
  let sb;
  try { sb=require("./global-slot-console-supabase"); } catch(error){ return {ok:false,status:"blocked",version:VERSION,wrote:false,file,reason:"global-slot-console-store-unavailable",error:String(error&&error.message||error)}; }
  try {
    const ipPolicy=IpSlotPolicy.load(root);
    if(!ipPolicy.ok) return {ok:false,status:"blocked",version:VERSION,wrote:false,file,reason:"ip-slot-policy-invalid",problems:ipPolicy.problems||[]};
    const readStats={};
    const stats=table=>readStats[table]||(readStats[table]={pages:0,retries:0,rows:0});
    // Read the complete authoritative candidate and assignment ledgers, one at
    // a time. No five-way database burst alongside scheduled research.
    const candidates=await selectAllRows(sb,"gslot_candidates","select=id,kind,title,official_url,status,source_ref,thumbnail_url,description,source_payload,updated_at,created_at","order=updated_at.desc",200,{stats:stats("gslot_candidates")});
    const assignments=await selectAllRows(sb,"gslot_slot_assignments","select=id,candidate_id,hub_key,country_code,region_code,slot_key,priority,state,publication_status,manual_pinned,decision_note,updated_at,updated_by","order=updated_at.desc",200,{stats:stats("gslot_slot_assignments")});
    const assignmentByCandidate=new Map();
    array(assignments).forEach(row=>{ const publicationRequested=administratorPublicationState(row&&row.publication_status); if(!allowedAssignmentState(row.state)&&!publicationRequested)return; if(!assignmentByCandidate.has(row.candidate_id))assignmentByCandidate.set(row.candidate_id,[]); assignmentByCandidate.get(row.candidate_id).push(row); });
    const relatedIds=relatedCandidateIds(candidates,assignmentByCandidate);
    // Related proof is required only for records that can enter the existing
    // publication projection. Include ALL their rows, including negative market
    // evidence, and never use a partial result if any related read fails.
    const availability=await readRelatedRows(sb,"gslot_candidate_availability","select=candidate_id,country_code,region_code,availability_state,legal_basis,delivery_or_access,updated_at,updated_by","order=updated_at.desc",relatedIds,stats("gslot_candidate_availability"));
    const revenue=await readRelatedRows(sb,"gslot_candidate_revenue","select=id,candidate_id,revenue_type,status,affiliate_url,provider_name,currency,note,updated_at","order=updated_at.desc",relatedIds,stats("gslot_candidate_revenue"));
    const evidence=await readRelatedRows(sb,"gslot_candidate_evidence","select=id,candidate_id,evidence_type,evidence_url,note,verified,created_at","order=created_at.desc",relatedIds,stats("gslot_candidate_evidence"));
    console.log("IGDC_REGISTRY_READ_COMPLETE "+JSON.stringify({relatedCandidates:relatedIds.length,tables:readStats}));
    const avBy=new Map(), negativeMarketBy=new Map(), rBy=new Map(), eBy=new Map();
    array(availability).forEach(row=>{ if(!approvedAvailability(row.availability_state)){if(!negativeMarketBy.has(row.candidate_id))negativeMarketBy.set(row.candidate_id,[]);negativeMarketBy.get(row.candidate_id).push(row);return;} if(!avBy.has(row.candidate_id)) avBy.set(row.candidate_id,[]); avBy.get(row.candidate_id).push(row); });
    array(revenue).forEach(row=>{ if(!rBy.has(row.candidate_id)) rBy.set(row.candidate_id,[]); rBy.get(row.candidate_id).push(row); });
    array(evidence).forEach(row=>{ if(!eBy.has(row.candidate_id)) eBy.set(row.candidate_id,[]); eBy.get(row.candidate_id).push(row); });
    const withdrawalRows=[];
    for(const candidate of array(candidates)){
      const explicitAuditSource=[PRODUCT_RESEARCH_SOURCE_REF,CANDIDATE_REVIEW_SOURCE_REF].includes(text(candidate&&candidate.source_ref));
      if(!explicitAuditSource) continue;
      const marker=frontWithdrawalMarker(candidate);
      if(!marker) continue;
      const currentAssignments=assignmentByCandidate.get(candidate.id)||[];
      // A new publication request wins over an older withdrawal marker for the
      // same candidate. Otherwise the explicit withdrawal remains a durable
      // rebuild authorization, including when runtime revalidation put the
      // candidate into HOLD before the build hook executes.
      if(currentAssignments.some((row)=>administratorPublicationState(row&&row.publication_status))) continue;
      withdrawalRows.push(marker);
    }
    const output=[],projectionFailures=[];
    const candidateIdsRead=new Set(array(candidates).map(row=>text(row&&row.id)));
    const activeAssignments=array(assignments).filter(row=>administratorPublicationState(row&&row.publication_status));
    function noteProjectionFailure(candidateId,assignment,reason){projectionFailures.push({candidateId:text(candidateId),assignmentId:text(assignment&&assignment.id),country:text(assignment&&assignment.country_code),region:text(assignment&&assignment.region_code),page:text(assignment&&assignment.hub_key),section:text(assignment&&assignment.slot_key),reason});}
    for(const assignment of activeAssignments){if(!candidateIdsRead.has(text(assignment.candidate_id)))noteProjectionFailure(assignment.candidate_id,assignment,"candidate_row_not_read");}
    for(const candidate of array(candidates)){
      const assignmentRows=assignmentByCandidate.get(candidate.id)||[];
      // The slot-assignment relation is the current FRONT state. The candidate
      // payload is the administrator's desired NEXT state. An administrator may
      // move/hold/unassign a product privately without changing the live front
      // until an explicit Front Match/Unmatch demotes this relation.
      const explicitAuditSource=[PRODUCT_RESEARCH_SOURCE_REF,CANDIDATE_REVIEW_SOURCE_REF].includes(text(candidate.source_ref));
      // A persisted gslot_slot_assignments publish request is the administrator's
      // authoritative front state regardless of which research adapter originally
      // created the candidate. source_ref describes provenance, not publication
      // authority. Restricting publication by source_ref silently dropped valid
      // supplier products (for example research adapters outside the two legacy
      // source refs) even though the administrator had already Front Matched them.
      const currentFrontAssignment=assignmentRows.find((row)=>administratorPublicationState(row.publication_status))||null;
      if(!allowedCandidateStatus(candidate.status)&&!currentFrontAssignment) continue;
      const marker=explicitAuditSource?frontPublicationMarker(candidate):null;
      let assignment=currentFrontAssignment||assignmentRows.find((row)=>administratorPublicationState(row.publication_status));
      if(!assignment&&marker) assignment=syntheticAssignmentFromMarker(candidate,marker);
      if(!assignment) continue;
      // A persisted Front Match is the authoritative publication route. Do not
      // run the Tour classifier a second time here: reclassification belongs to
      // candidate selection, not to the publish bridge, and could otherwise
      // cancel an already matched Tour item before it reaches SearchBank.
      const publicationRequested=administratorPublicationState(assignment.publication_status);
      // The persisted slot-assignment publication flag is authoritative.
      // Front Match intentionally does not mutate gslot_candidates, so a missing
      // candidate.frontPublication marker must not drop an administrator-approved
      // product before SearchBank/Snapshot generation.
      const publicationMarker=publicationMarkerFromAssignment(candidate,assignment) || marker;
      let avail=(avBy.get(candidate.id)||[]).filter((row)=>availabilityMatchesAssignment(row,assignment));
      const existingAvailability=avail.length>0&&!(negativeMarketBy.get(candidate.id)||[]).some(row=>availabilityMatchesAssignment(Object.assign({},row,{availability_state:"active"}),assignment));
      if(!avail.length&&publicationMarker&&publicationRequested) avail=syntheticAvailabilityFromMarker(candidate,publicationMarker);
      if(!avail.length){if(publicationRequested)noteProjectionFailure(candidate.id,assignment,"assignment_market_availability_missing");continue;}
      const candidateRevenue=rBy.get(candidate.id)||[];
      const hasApprovedRevenue=candidateRevenue.some(row=>approvedRevenue(row.status));
      // The durable assignment itself is the authenticated administrator action.
      // Do not require the candidate's discovery source_ref to belong to a legacy
      // allow-list before honoring that explicit Front Match.
      const explicitAdminReferral=publicationRequested&&explicitAdminReferralReady(candidate,assignment,avail);
      if(!hasApprovedRevenue&&!explicitAdminReferral){if(publicationRequested)noteProjectionFailure(candidate.id,assignment,"assignment_referral_or_revenue_not_ready");continue;}
      let verifiedEvidence=(eBy.get(candidate.id)||[]).filter(verifiedEvidenceRow);
      if(!verifiedEvidence.length&&explicitAdminReferral&&publicationMarker) verifiedEvidence=syntheticEvidenceFromMarker(candidate,publicationMarker);
      if(!verifiedEvidence.length&&!explicitAdminReferral){if(publicationRequested)noteProjectionFailure(candidate.id,assignment,"assignment_evidence_missing");continue;}
      const publicationRevenue=hasApprovedRevenue?candidateRevenue:[explicitReferralRevenueRow(candidate,assignment)];
      // Same-card travel research remains a discovery/placement gate. Once the
      // administrator has issued a durable publication request, Registry must
      // project that exact approved record instead of re-running the discovery
      // classifier and silently shrinking the Tour front.
      if(lower(assignment.hub_key)==="tour"&&!publicationRequested&&!tourSameCardPresentation(candidate,sourcePayload(candidate),assignment)) continue;
      const compact=compactPayload(candidate,assignment,avail,publicationRevenue,verifiedEvidence,ipPolicy,{administratorExternalSeller:explicitAdminReferral,existingAvailability});
      const row=publicationRevenue.find(entry=>approvedRevenue(entry.status))||publicationRevenue[0]||{};
      const type=lower(row.revenue_type)||"external_referral";
      const contract=plain(compact.brokerageContract);
      const listing=plain(compact.directCommerceListing);
      const trafficOnly=type==="external_referral";
      const payable=bool(first(contract.approved,listing.contractApproved)) && bool(first(contract.disclosureReady,listing.disclosureReady)) && bool(first(contract.payoutBasisVerified,listing.payoutBasisVerified));
      const publicationStatus=publicationRequested?"publish_requested":lower(assignment.publication_status);
      output.push({
        id:"gslot-"+candidate.id,
        sourceTier:"approved_commerce_member",
        syncedAt:now(),
        candidate:compact,
        review:{status:"approved",assignmentState:assignment.state,approvalId:assignment.id,approvedAt:assignment.updated_at,approvedBy:assignment.updated_by||null},
        assignment:{id:assignment.id,state:assignment.state,page:assignment.hub_key,section:assignment.slot_key,country:assignment.country_code,region:assignment.region_code||null,priority:assignment.priority,publicationStatus,updatedAt:assignment.updated_at},
        publicationRequest:{
          requested:publicationRequested,
          status:publicationStatus||null,
          assignmentId:assignment.id,
          requestedAt:assignment.updated_at||candidate.updated_at||null,
          requestedBy:assignment.updated_by||null,
          country:assignment.country_code,
          region:assignment.region_code||"NATIONWIDE",
          page:assignment.hub_key,
          section:assignment.slot_key,
          crossCountryFallback:false
        },
        revenue:{id:row.id||null,status:payable?"approved":"administrator_nonpayable_referral",type,contractId:first(contract.id,listing.contractId,row.id,assignment.id),approved:payable,trafficValueOnly:trafficOnly,nonPayableReferral:trafficOnly&&!payable,providerName:first(contract.providerName,listing.providerName,row.provider_name)||null,settlementMode:first(contract.settlementMode,listing.settlementMode,trafficOnly?"traffic_only":"provider_program"),disclosureReady:bool(first(contract.disclosureReady,listing.disclosureReady)),payoutBasisVerified:bool(first(contract.payoutBasisVerified,listing.payoutBasisVerified))}
      });
    }
    const expires=new Date(Date.now()+7*86400000).toISOString();
    const requestedRows=output.filter((entry)=>entry&&entry.publicationRequest&&entry.publicationRequest.requested===true);
    const requestedScopeKeys=unique(requestedRows.map((entry)=>{
      const request=plain(entry.publicationRequest);
      const country=MarketSaleScope.normalizeCountry(request.country);
      const region=MarketSaleScope.normalizeRegion(request.region||"NATIONWIDE",country)||"NATIONWIDE";
      return country?country+"|"+region:"";
    }));
    const withdrawalScopeKeys=unique(withdrawalRows.map((entry)=>{
      const country=MarketSaleScope.normalizeCountry(entry&&entry.country);
      const region=MarketSaleScope.normalizeRegion(entry&&entry.region||"NATIONWIDE",country)||"NATIONWIDE";
      return country?country+"|"+region:"";
    }));
    const scopeKeys=unique(requestedScopeKeys.concat(withdrawalScopeKeys));
    const explicitAdminRequest=requestedRows.length>0, explicitAdminWithdrawal=withdrawalRows.length>0;
    const authoritative=explicitAdminRequest||explicitAdminWithdrawal;
    const mode=explicitAdminRequest?"explicit-admin-publication-request":"explicit-admin-unpublication-request";
    const releaseAuthorization={
      authoritative,
      mode,
      explicitAdminRequest,
      explicitAdminWithdrawal,
      requestedCount:requestedRows.length,
      withdrawnCount:withdrawalRows.length,
      scopeKeys,
      withdrawalScopeKeys,
      withdrawalCandidateIds:unique(withdrawalRows.map((row)=>row&&row.candidateId)),
      generatedAt:now(),
      source:"gslot_slot_assignments.publication_status|gslot_candidates.source_payload.frontPublication",
      crossCountryFallback:false,
      automaticPublication:false
    };
    const doc={schema:"commerce-candidate-review-queue.v1",version:VERSION,generatedAt:now(),expiresAt:expires,source:"global-slot-console-approved-candidates",sourceDigest:sha256({candidates,assignments,availability,revenue,evidence}),authoritative,mode,explicitAdminRequest,explicitAdminWithdrawal,requestedCount:requestedRows.length,withdrawnCount:withdrawalRows.length,scopeKeys,withdrawalScopeKeys,releaseAuthorization,items:output};
    const digest=atomicWrite(file,doc);
    return {ok:true,status:"synchronized",version:VERSION,wrote:true,file,digest,count:output.length,requestedCount:requestedRows.length,withdrawnCount:withdrawalRows.length,scopeKeys,withdrawalScopeKeys,authoritative,releaseAuthorization,expiresAt:expires,projectionFailures,registryRead:{relatedCandidates:relatedIds.length,tables:readStats}};
  } catch(error){
    return {ok:false,status:"blocked",version:VERSION,wrote:false,file,reason:"registry-sync-failed-existing-queue-preserved",error:String(error&&error.message||error),registryRead:error&&error.registryRead||null};
  }
}

module.exports={VERSION,QUEUE_FILE,PRODUCT_RESEARCH_SOURCE_REF,CANDIDATE_REVIEW_SOURCE_REF,syncApprovedCandidates,approvedAvailability,verifiedEvidenceRow,publicationMarkerFromAssignment,assignmentFrontEnvelope,selectAllRows,applyExistingMarketAdminReview};
