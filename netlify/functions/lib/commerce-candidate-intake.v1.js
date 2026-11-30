"use strict";

/**
 * Commerce Candidate Intake v1
 * --------------------------------------------------------------------------
 * Closed pre-publication layer between SearchBank/Sanmaru discovery and the
 * Canonical Snapshot Publisher.
 *
 * It does not infer rights, sales-market readiness or customer value from a
 * URL/title.  It ranks only evidence-bearing candidates and writes a private
 * staging snapshot.  Canonical publication receives no candidate unless a
 * separate deployment environment release key is present.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const MarketSaleScope = require("./market-sale-scope.v1");
const NonPgRevenue = require("./nonpg-revenue-contract.core.v1");
const AffiliateRegistry = require("./affiliate-program-registry.v1");
const ProfitabilityGate = require("./commerce-profitability-gate.v1");
const ProductRanking = require("./commerce-product-ranking.v1");
const CommerceHardRisk = require("./commerce-hard-risk.v1");

const VERSION = "commerce-candidate-intake-v1.10.2-exact-section-market-evidence";
const POLICY_FILE = "commerce-candidate-policy.v1.json";
const REVIEW_QUEUE_FILE = "commerce-candidate-review-queue.v1.json";
const STAGING_FILE = "commerce-candidate-staging.snapshot.v1.json";
const AUDIT_FILE = "commerce-candidate-staging.audit.v1.json";

function text(v){ return v == null ? "" : String(v).trim(); }
function lower(v){ return text(v).toLowerCase(); }
function isObject(v){ return !!v && typeof v === "object" && !Array.isArray(v); }
function clone(v){ return JSON.parse(JSON.stringify(v == null ? null : v)); }
function bool(v){ return v === true || ["1","true","yes","on","approved","verified","active","enabled"].includes(lower(v)); }
function array(v){ return Array.isArray(v) ? v : (v == null || v === "" ? [] : [v]); }
function unique(values){ return Array.from(new Set((values || []).map(text).filter(Boolean))); }
function administratorPublicationState(value){ return ["publish_requested","queued","matched","published","active"].includes(lower(value)); }
function first(){ for(const value of arguments){ const out=text(value); if(out) return out; } return ""; }
function now(){ return new Date().toISOString(); }
function stable(v){
  if(v == null || typeof v !== "object") return JSON.stringify(v);
  if(Array.isArray(v)) return "["+v.map(stable).join(",")+"]";
  return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stable(v[k])).join(",")+"}";
}
function sha256(v){ return crypto.createHash("sha256").update(Buffer.isBuffer(v) ? v : Buffer.from(typeof v === "string" ? v : stable(v),"utf8")).digest("hex"); }
function safeRead(file){ try { return JSON.parse(fs.readFileSync(file,"utf8")); } catch(_e){ return null; } }
function ensureDir(dir){ fs.mkdirSync(dir,{recursive:true}); }
function atomicWrite(file, doc){
  ensureDir(path.dirname(file));
  const out=JSON.stringify(doc,null,2)+"\n";
  const temp=path.join(path.dirname(file),"."+path.basename(file)+"."+process.pid+"."+crypto.randomBytes(5).toString("hex")+".tmp");
  fs.writeFileSync(temp,out,"utf8"); fs.renameSync(temp,file);
  return sha256(Buffer.from(out,"utf8"));
}
function rootOf(input){ return path.resolve(input && input.root || process.cwd()); }
function safeHttpsUrl(v){ try { const u=new URL(text(v)); if(u.protocol!=="https:" || !u.hostname || u.hostname==="localhost" || u.hostname.endsWith(".local")) return ""; u.hash=""; return u.toString(); } catch(_e){ return ""; } }
function number(v, fallback){ const n=Number(v); return Number.isFinite(n) ? n : fallback; }
function bounded(v, min, max, fallback){ const n=number(v, fallback); return Math.max(min,Math.min(max,Number.isFinite(n)?n:fallback)); }
function normalizeCountry(v){ return MarketSaleScope.normalizeCountry(v); }
function normalizeRegion(v,c){ return MarketSaleScope.normalizeRegion(v,c); }
function isFresh(v, days){ const t=Date.parse(text(v)); return Number.isFinite(t) && t <= Date.now()+300000 && t >= Date.now()-Math.max(1,Number(days)||30)*86400000; }
function plain(v){ return isObject(v) ? v : {}; }

function policyPaths(root){ return [path.join(root,"netlify","functions","data",POLICY_FILE),path.join(root,"data",POLICY_FILE)]; }
function queuePaths(root){ return [path.join(root,"netlify","functions","data",REVIEW_QUEUE_FILE)]; }
function outputPath(root,name){ return path.join(root,"netlify","functions","data",name); }
function defaultPolicy(){ return { version:VERSION, publication:{defaultMode:"staging_only",enableEnv:"COMMERCE_CANDIDATE_RELEASE_MODE",enableValue:"enabled",keyEnv:"COMMERCE_CANDIDATE_RELEASE_KEY",minimumKeyLength:32,requireManualReleaseKey:true}, sources:{external_brokerage:{rankBoost:1800},approved_commerce_member:{rankBoost:5000},managed_sponsor:{rankBoost:3500}}, eligibility:{marketEvidenceMaxAgeDays:30}, essentialGoods:{preferredClasses:[],keywords:{},allowNonEssentialOnlyWhen:["approved_commerce_member","managed_sponsor"]}, revenue:{allowedTypes:["advertising","affiliate","brokerage","external_referral","lead","manual_affiliate","referral","sponsor"],requirePayableRevenueRightForPublicRelease:true,allowTrafficOnlyPublicRelease:false,allowVerifiedExternalReferral:true,sourcePriority:{approved_commerce_member:100,managed_sponsor:80,external_brokerage:60}}, ranking:{weights:{},searchExposure:{minimumVerifiedImpressions:100,minimumVerifiedOutboundClicks:10,maximumContribution:6}}, reviewQueue:{maxQueueAgeDays:7,directMemberRequiresApprovalState:"approved",directMemberRequiresAssignmentState:["approved","pinned"]} }; }
function loadPolicy(root){
  const base=defaultPolicy();
  const files=policyPaths(root);
  const docs=files.map(file=>({file,doc:safeRead(file)}));
  const source=docs.find(x=>isObject(x.doc));
  const problems=[];
  if(!source) problems.push("COMMERCE_CANDIDATE_POLICY_MISSING");
  if(docs[0] && docs[1] && isObject(docs[0].doc) && isObject(docs[1].doc) && sha256(docs[0].doc)!==sha256(docs[1].doc)) problems.push("COMMERCE_CANDIDATE_POLICY_MIRROR_DIVERGED");
  const policy=Object.assign({},base,source&&source.doc||{});
  return {ok:problems.length===0,problems,policy,fingerprint:sha256(policy),source:source&&source.file||null,mirrors:docs.map(x=>({path:x.file,present:isObject(x.doc),sha256:isObject(x.doc)?sha256(x.doc):null}))};
}
function loadReviewQueue(root, policy, overrideDoc){
  const file=queuePaths(root)[0];
  const supplied=isObject(overrideDoc);
  const doc=supplied?clone(overrideDoc):(safeRead(file) || { items:[] });
  const items=Array.isArray(doc.items)?doc.items:[];
  const maxDays=Number(policy.reviewQueue && policy.reviewQueue.maxQueueAgeDays || 7);
  const stale=doc.generatedAt && !isFresh(doc.generatedAt,maxDays);
  const expired=doc.expiresAt && Date.parse(doc.expiresAt) < Date.now();
  const releaseAuthorization=plain(doc.releaseAuthorization);
  return {file,doc,items,stale:!!(stale||expired),digest:sha256(doc),releaseAuthorization,source:supplied?"build_authoritative_queue":"persisted_review_queue",problems:!Array.isArray(doc.items)?["COMMERCE_REVIEW_QUEUE_INVALID"]:[]};
}
function releaseGate(policy, input){
  const p=plain(policy.publication);
  const mode=lower((input&&input.releaseMode)||process.env[p.enableEnv||"COMMERCE_CANDIDATE_RELEASE_MODE"]||p.defaultMode||"staging_only");
  const key=text((input&&input.releaseKey)||process.env[p.keyEnv||"COMMERCE_CANDIDATE_RELEASE_KEY"]);
  const expected=lower(p.enableValue||"enabled");
  const min=Math.max(16,Number(p.minimumKeyLength)||32);
  const enabled=mode===expected && key.length>=min;
  return { enabled, mode:enabled?"release_enabled":"staging_only", reason:enabled?"deployment-release-key-present":(mode!==expected?"release-mode-not-enabled":"release-key-missing-or-short"), keyPresent:key.length>=min, keyLength:key.length };
}
function productText(item){ return lower([item&&item.title,item&&item.name,item&&item.summary,item&&item.description,item&&item.category,item&&item.productClass,item&&item.productType,item&&item.essentialClass, ...(array(item&&item.tags))].map(text).join(" ")); }
function detectedEssentialClass(item, policy){
  const explicit=lower(first(item&&item.essentialClass,item&&item.essentialGoodsClass,item&&plain(item&&item.commerceCandidate).essentialClass));
  const preferred=array(policy.essentialGoods&&policy.essentialGoods.preferredClasses).map(lower);
  if(explicit && preferred.includes(explicit)) return explicit;
  const haystack=productText(item); const keywords=plain(policy.essentialGoods&&policy.essentialGoods.keywords);
  for(const [klass, list] of Object.entries(keywords)) if(array(list).some(word=>haystack.includes(lower(word)))) return lower(klass);
  return "";
}
function sourceTier(item, inherited){
  const candidate=plain(item&&item.commerceCandidate);
  const direct=plain(item&&item.directCommerceListing);
  const raw=lower(first(inherited,candidate.sourceTier,candidate.sourceType,item&&item.sourceTier,item&&item.listingSource,direct.sourceTier));
  if(["approved_commerce_member","direct_member","commerce_member","operator_approved_direct"].includes(raw)) return "approved_commerce_member";
  if(["managed_sponsor","sponsor","sponsored"].includes(raw)) return "managed_sponsor";
  if(["external_brokerage","affiliate","brokerage","referral","external"].includes(raw)) return "external_brokerage";
  return "";
}
function candidateId(item, index, tier){ return first(item&&item.id,item&&item.productId,item&&item.product_id,item&&item.contentId,item&&item.uid,item&&plain(item&&item.commerceCandidate).candidateId) || (tier||"candidate")+"-"+sha256({index,title:item&&item.title,url:item&&item.url}).slice(0,22); }
function isCommerceSurface(item, tier){
  if(tier) return true;
  const pos=placement(item); const page=lower(pos.page), section=lower(pos.section);
  if(["home","network","networkhub","distribution","distributionhub","tour"].includes(page)) return true;
  if(page==="social" && ["rightpanel","right_panel"].includes(section)) return true;
  return /product|commerce|distribution|market|shop|seller|merchant|supplier|retail|상품|유통|판매|구매|제조|공급/.test(productText(item));
}
function sourceName(item){ const src=plain(item&&item.source); return first(src.name,src.provider,src.engine,item&&item.sourceName,item&&item.provider,item&&item.seller,item&&plain(item&&item.producer).name,item&&item.engine); }
function sourceUrl(item){ const src=plain(item&&item.source); return safeHttpsUrl(first(src.url,src.href,src.homepage,item&&item.sourceUrl,item&&item.source_url,item&&plain(item&&item.provenance).sourceUrl,item&&item.url)); }
function productDestination(item){ return safeHttpsUrl(first(item&&item.externalProductUrl,item&&item.officialProductUrl,item&&item.productUrl,item&&item.productPageUrl,item&&item.detailUrl,item&&item.checkoutUrl,item&&item.purchaseUrl,item&&item.orderUrl,item&&item.url,item&&item.link,item&&item.href)); }
function productImage(item){ return ProductRanking.safeProductImageUrl(first(item&&item.imageUrl,item&&item.imageOriginalUrl,item&&item.image,item&&item.thumbnailUrl,item&&item.thumbnail,item&&item.thumb,plain(item&&item.media).imageUrl,plain(item&&item.media).image,plain(item&&item.media).thumb)); }
function placement(item){ const p=plain(item&&item.placement), b=plain(item&&item.bind); return {page:first(p.page,b.page,item&&item.page,item&&item.channel),section:first(p.section,b.section,item&&item.section,item&&item.psom_key),slot:first(p.slot,p.slotId,b.slot,b.slotId,item&&item.slot,item&&item.slotId)}; }
function contracts(item){ return plain(item&&item.searchBankContract) || {}; }
function eligibilityFlags(item){ const c=plain(item&&item.searchBankContract); return ["frontSupplyAllowed","searchBankEligible","snapshotEligible","indexEligible"].map(k=>({k,v:first(c[k],item&&item[k])})); }
function hasExplicitFlags(item){ return eligibilityFlags(item).every(x=>bool(x.v)); }
function trustedSeller(item){
  const c=plain(item&&item.searchBankContract), evidence=plain(item&&item.sanmaruEvidence), seller=plain(item&&item.sellerResponsibility);
  const trust=bounded(first(item&&item.trustScore,c.trustScore,evidence.trustScore,0),0,100,0);
  return { ok:trust>=62 || bool(item&&item.officialSource)||bool(item&&item.producerVerified)||bool(c.officialSource)||bool(c.producerVerified)||bool(seller.verified), score:trust };
}
function revenueRight(item, tier, policy, affiliateRegistry, candidateCountries){
  const source=plain(item&&item.commerceCandidate);
  const direct=plain(item&&item.directCommerceListing);
  const contract=plain(item&&item.brokerageContract);
  const sponsor=plain(item&&item.sponsorship);
  const affiliate=NonPgRevenue.affiliateForItem(item);
  const revenuePolicy=plain(policy&&policy.revenue);
  const allowed=array(revenuePolicy.allowedTypes).map(lower);
  const route=AffiliateRegistry.routeForItem(item, affiliateRegistry, candidateCountries);
  const affiliateApproved=route.ok && route.kind==="affiliate";
  const externalReferralApproved=route.ok && route.kind==="external_referral" && revenuePolicy.allowVerifiedExternalReferral===true;
  const type=lower(first(
    source.revenueType,
    direct.revenueType,
    contract.type,
    sponsor.type,
    affiliateApproved?"manual_affiliate":(externalReferralApproved?"external_referral":(affiliate.eligible?"affiliate":""))
  ));
  const permittedType=!!type && (allowed.length===0 || allowed.includes(type));
  const activeState=["approved","active","verified","live","enabled"].includes(lower(first(direct.contractStatus,contract.status,sponsor.status)));
  const contractId=first(
    direct.contractId,
    contract.id,
    sponsor.contractId,
    affiliateApproved ? route.affiliate.programId : "",
    affiliate.programId,
    affiliate.providerId
  );
  const counterparty=first(
    direct.providerName,direct.counterparty,direct.advertiserName,direct.sellerName,
    contract.providerName,contract.counterparty,contract.advertiserName,contract.sellerName,
    sponsor.sponsorName,sponsor.provider,sponsor.counterparty
  );
  const disclosureReady=bool(first(direct.disclosureReady,direct.disclosureApproved,contract.disclosureReady,contract.disclosureApproved,sponsor.disclosed));
  const settlementMode=lower(first(direct.settlementMode,direct.billingModel,direct.payoutBasis,contract.settlementMode,contract.billingModel,contract.payoutBasis,sponsor.settlementMode,sponsor.billingModel));
  const payoutBasisVerified=bool(first(direct.payoutBasisVerified,contract.payoutBasisVerified,sponsor.payoutBasisVerified));
  const commission=affiliateApproved && affiliate.commissionRate!=null ? affiliate.commissionRate : bounded(first(source.commissionRate,direct.commissionRate,contract.commissionRate),0,1,0);
  const conversion=affiliateApproved && affiliate.expectedConversionRate!=null ? affiliate.expectedConversionRate : bounded(first(source.expectedConversionRate,direct.expectedConversionRate,contract.expectedConversionRate),0,1,0);
  const estimatedNet=bounded(first(source.expectedNetRevenuePerOrder,direct.expectedNetRevenuePerOrder,contract.expectedNetRevenuePerOrder,direct.fixedFee,contract.fixedFee,direct.perLeadAmount,contract.perLeadAmount),0,1000000000,0);
  const payableAmountEvidence=estimatedNet>0 || commission>0 || bounded(first(direct.fixedFee,contract.fixedFee,sponsor.fixedFee),0,1000000000,0)>0 || bounded(first(direct.perLeadAmount,contract.perLeadAmount),0,1000000000,0)>0;
  const payableModeEvidence=["manual_invoice","bank_transfer","provider_statement","settlement_statement","fixed_fee","per_lead","cpc","cpa","cps","commission","operator_approved_statement_or_invoice"].includes(settlementMode);
  const directTypeAllowed=!["affiliate","manual_affiliate","external_referral"].includes(type);
  const directApproved=directTypeAllowed && permittedType &&
    (bool(direct.contractApproved)||bool(contract.approved)||activeState) &&
    !!contractId && !!counterparty && disclosureReady &&
    (payoutBasisVerified||payableAmountEvidence||payableModeEvidence);
  const sponsorApproved=type==="sponsor" && permittedType &&
    bool(sponsor.verified) && disclosureReady && !!contractId && !!counterparty &&
    (payoutBasisVerified||payableAmountEvidence||payableModeEvidence);
  const payable=permittedType && (affiliateApproved||directApproved||sponsorApproved);
  const allowTrafficOnlyPublic=revenuePolicy.allowTrafficOnlyPublicRelease===true;
  const review=plain(item&&item.commerceReview);
  const explicitAdminPublication=bool(first(source.explicitPublicationRequested,review.explicitPublicationRequested,review.publicationRequested)) || administratorPublicationState(review.publicationStatus);
  const searchContract=plain(item&&item.searchBankContract);
  const sellerResponsibility=plain(item&&item.sellerResponsibility);
  const officialSellerVerified=bool(first(item&&item.officialSource,item&&item.producerVerified,searchContract.officialSource,searchContract.producerVerified,sellerResponsibility.verified));
  const referralStatus=lower(first(direct.contractStatus,contract.status,source.referralStatus));
  const candidateCountryList=unique((candidateCountries||[]).map(normalizeCountry).filter(Boolean));
  // The administrator's exact country/region publication request may expose a
  // verified official-seller link before an affiliate contract exists. This is
  // a non-payable referral only: IGDC checkout, payment and revenue claims stay
  // disabled. Market, trust, HTTPS, PSOM and explicit assignment gates remain.
  const explicitAdminReferral=explicitAdminPublication && tier==="approved_commerce_member" &&
    permittedType && type==="external_referral" && officialSellerVerified &&
    !!safeHttpsUrl(productDestination(item)) && candidateCountryList.length>0 &&
    ["traffic_only","administrator_nonpayable_referral","provider_program"].includes(referralStatus||settlementMode);
  // A registry-backed verified referral remains valid as before.
  const explicitVerifiedReferral=externalReferralApproved && revenuePolicy.allowVerifiedExternalReferral===true && explicitAdminPublication;
  const rightOk=!!tier && (payable || (allowTrafficOnlyPublic && externalReferralApproved) || explicitVerifiedReferral || explicitAdminReferral);
  const potential=payable || externalReferralApproved || explicitAdminReferral || !!(permittedType && (contractId||counterparty||bool(source.revenueCandidate)||bool(source.monetizationCandidate)));
  const monetizationState=affiliateApproved
    ? "verified_affiliate_payable"
    : (directApproved||sponsorApproved
      ? "verified_direct_revenue_right"
      : (explicitAdminReferral?"administrator_nonpayable_external_referral":(explicitVerifiedReferral?"verified_external_referral_nonpayable":(externalReferralApproved?"traffic_value_only_review":"not_verified"))));
  let publicRoute=AffiliateRegistry.publicRoute(route);
  let allowedCountries=route.allowedCountries||[];
  if(directApproved||sponsorApproved){
    allowedCountries=candidateCountryList;
    publicRoute={
      mode:"approved_direct_revenue",
      revenueType:type,
      contractId:contractId||null,
      allowedCountries,
      disclosureReady:true,
      settlementMode:settlementMode||"operator_approved_statement_or_invoice"
    };
  }else if(explicitAdminReferral){
    allowedCountries=candidateCountryList;
    publicRoute={
      mode:"verified_external_referral",
      revenueType:"external_referral",
      destinationUrl:productDestination(item),
      allowedCountries,
      disclosureReady:false,
      settlementMode:"traffic_only",
      nonPayable:true,
      igdcCheckout:false,
      igdcPayment:false,
      administratorAuthorized:true
    };
  }
  const verificationReasons=[];
  if(!type) verificationReasons.push("REVENUE_TYPE_MISSING");
  else if(!permittedType) verificationReasons.push("REVENUE_TYPE_NOT_ALLOWED");
  if(!payable){
    if(explicitAdminReferral) verificationReasons.push("ADMINISTRATOR_NONPAYABLE_EXTERNAL_REFERRAL");
    else if(externalReferralApproved) verificationReasons.push("TRAFFIC_ONLY_ROUTE_HAS_NO_PAYABLE_REVENUE_RIGHT");
    else {
      if(!contractId && !affiliateApproved) verificationReasons.push("REVENUE_CONTRACT_OR_PROGRAM_ID_MISSING");
      if(!counterparty && !affiliateApproved) verificationReasons.push("REVENUE_COUNTERPARTY_MISSING");
      if(!disclosureReady && !affiliateApproved) verificationReasons.push("REVENUE_DISCLOSURE_NOT_APPROVED");
      if(!payoutBasisVerified&&!payableAmountEvidence&&!payableModeEvidence&&!affiliateApproved) verificationReasons.push("REVENUE_PAYOUT_BASIS_NOT_VERIFIED");
    }
  }
  const certainty=affiliateApproved?100:((directApproved||sponsorApproved)?95:(explicitAdminReferral?40:(externalReferralApproved?35:(potential?15:0))));
  return {
    ok:rightOk,
    payable,
    potential,
    explicitAdminPublication,
    explicitVerifiedReferral,
    explicitAdminReferral,
    type:type||null,
    contractId:contractId||null,
    counterparty:counterparty||null,
    settlementMode:settlementMode||null,
    disclosureReady,
    payoutBasisVerified:payoutBasisVerified||payableAmountEvidence||payableModeEvidence,
    verificationReasons,
    affiliate,
    route,
    publicRoute,
    allowedCountries,
    monetizationState,
    estimatedNetRevenuePerOrder:affiliateApproved||directApproved||sponsorApproved?estimatedNet:0,
    commissionRate:commission,
    expectedConversionRate:conversion,
    certainty
  };
}
function reviewApproval(item, tier, policy){
  const review=plain(item&&item.commerceReview), listing=plain(item&&item.directCommerceListing), approval=plain(item&&item.operatorApproval);
  const state=lower(first(review.status,listing.reviewStatus,approval.status));
  const assignment=lower(first(review.assignmentState,listing.assignmentState,approval.assignmentState));
  const id=first(review.approvalId,listing.approvalId,approval.approvalId,approval.id);
  const at=first(review.approvedAt,listing.approvedAt,approval.approvedAt,approval.updatedAt);
  const publicationStatus=lower(first(review.publicationStatus,listing.publicationStatus,approval.publicationStatus));
  const explicitPublicationRequested=bool(first(review.explicitPublicationRequested,review.publicationRequested,listing.publicationRequested,approval.publicationRequested)) || administratorPublicationState(publicationStatus);
  if(tier!=="approved_commerce_member" && tier!=="managed_sponsor"){
    return {ok:true,state:"not-required",assignment:assignment||null,approvalId:id||null,approvedAt:at||null,publicationStatus:publicationStatus||null,explicitPublicationRequested};
  }
  const desired=lower(policy.reviewQueue&&policy.reviewQueue.directMemberRequiresApprovalState||"approved");
  const allowed=array(policy.reviewQueue&&policy.reviewQueue.directMemberRequiresAssignmentState||["approved","pinned"]).map(lower);
  const authoritativePublication=administratorPublicationState(publicationStatus)&&explicitPublicationRequested===true&&!!id&&!!at;
  return {ok:authoritativePublication||(state===desired && allowed.includes(assignment) && !!id && !!at),state,assignment,approvalId:id||null,approvedAt:at||null,publicationStatus:publicationStatus||null,explicitPublicationRequested,publicationAuthority:authoritativePublication?"gslot_slot_assignments.publication_status":null};
}
function marketReady(item, policy){
  const records=MarketSaleScope.recordsFor(item);
  const maxAge=Number(policy.eligibility&&policy.eligibility.marketEvidenceMaxAgeDays||30);
  const validations=records.map(record=>({record,result:MarketSaleScope.validateMarketRecord(record,{maxVerificationAgeDays:maxAge,requireFresh:true})}));
  // A product can be valid in one sales market and incomplete in another. Keep
  // the verified market(s) and hold only the incomplete market(s); never let
  // one country manufacture eligibility for another.
  const validRecords=validations.filter(x=>x.result.ok).map(x=>x.record);
  const invalidRecords=validations.filter(x=>!x.result.ok);
  return {ok:validRecords.length>0,records,validRecords,invalidRecords,validations};
}
function marketCountries(records){ return unique((records||[]).map(record=>normalizeCountry(record&&record.country)).filter(Boolean)); }

// An authenticated administrator Front Match is already the explicit decision
// about *where* a verified seller product should appear.  It must not be
// silently cancelled later only because an affiliate/payable revenue contract
// is still pending.  Hard product/seller/market safety remains mandatory.
function administratorFrontSafety(item){
  const reasons=[];
  const payload=plain(item), risk=plain(payload.risk), assessmentRisk=plain(payload.riskAssessment), runtime=plain(payload.runtimeValidation), queueControl=plain(payload.queueControl);
  const blockers=unique([].concat(array(risk.blockers),array(assessmentRisk.blockers),array(payload.riskBlockers),array(plain(payload.commerceCandidate).riskBlockers)).map(lower).filter(Boolean));
  // Confirmed fraud/impersonation flags remain hard-denied even when an
  // administrator has already selected an exact section and requested release.
  CommerceHardRisk.collect(payload).forEach(reason=>reasons.push("HARD_RISK:"+reason));
  if(queueControl.permanentExcluded===true) reasons.push("PERMANENTLY_EXCLUDED");
  if(lower(runtime.state)==="dead" || runtime.dead===true) reasons.push("RUNTIME_PRODUCT_UNAVAILABLE");
  if(payload.productPageLive===false || risk.explicitUnavailable===true || assessmentRisk.explicitUnavailable===true) reasons.push("PRODUCT_PAGE_UNAVAILABLE");
  if(payload.sameSupplierSite===false || risk.supplierSiteMatched===false || assessmentRisk.supplierSiteMatched===false) reasons.push("SUPPLIER_PRODUCT_DOMAIN_MISMATCH");
  const hardPattern=/(malware|phishing|fraud|illegal|prohibited|sanction|counterfeit|adult|unsafe|product_page_unavailable|supplier_product_domain_mismatch)/;
  blockers.filter(value=>hardPattern.test(value)).forEach(value=>reasons.push("HARD_RISK:"+value));
  return {ok:reasons.length===0,reasons:unique(reasons),softBlockers:blockers.filter(value=>!hardPattern.test(value))};
}

function administratorBridgeAuthority(item,pos,origin,tier,approval){
  const bridge=plain(item&&item.frontBridgeValidation),review=plain(item&&item.commerceReview),request=plain(review.publicationRequest),scope=plain(plain(item&&item.commerceCandidate).publicationScope);
  const country=normalizeCountry(first(scope.country,request.country)),region=normalizeRegion(first(scope.region,request.region,"NATIONWIDE"),country)||"NATIONWIDE";
  const page=first(scope.page,request.page),section=first(scope.section,request.section);
  const assignmentId=first(request.assignmentId,review.approvalId);
  const placementMatches=!!page&&!!section&&page===text(pos&&pos.page)&&section===text(pos&&pos.section);
  const publicationRequested=approval&&approval.explicitPublicationRequested===true&&administratorPublicationState(approval.publicationStatus);
  const ok=(origin||"")==="admin_review_queue"&&tier==="approved_commerce_member"&&bridge.structuralOnly===true&&bridge.ok===true&&publicationRequested&&!!assignmentId&&!!country&&placementMatches&&!!productDestination(item)&&!!productImage(item);
  return {ok,mode:ok?"administrator_board_bridge":null,assignmentId:assignmentId||null,country:country||null,region:region||null,page:page||null,section:section||null,placementMatches,scopeMatches:!!country,bridgeVersion:text(bridge.version)||null,structuralOnly:bridge.structuralOnly===true,bridgeErrors:array(bridge.errors)};
}
// A market proof belongs to a product/seller and sale scope, not a display rail.
// Pick a complete, fresh record before any historical record. Never refresh a
// timestamp, manufacture a positive record from a negative one or change scope.
function recordsForExactMarket(item,country,region){
  return MarketSaleScope.recordsFor(item).filter(record=>normalizeCountry(record.country)===country &&
    (region==="NATIONWIDE"?record.nationwide===true:array(record.regions).map(value=>normalizeRegion(value,country)).includes(region)));
}
function marketProofVerdict(record,policy){
  return MarketSaleScope.validateMarketRecord(record,{maxVerificationAgeDays:Number(plain(policy&&policy.eligibility).marketEvidenceMaxAgeDays||30),requireFresh:true});
}
function latestValidMarketRecord(records,policy){
  if(records.some(record=>record.active!==true))return null;
  return records.filter(record=>marketProofVerdict(record,policy).ok).sort((a,b)=>Date.parse(b.verifiedAt)-Date.parse(a.verifiedAt))[0]||null;
}
function scopedMarketProof(record,country,region){
  const out=Object.assign({},clone(record),{country,nationwide:region==="NATIONWIDE",regions:region==="NATIONWIDE"?[]:[region]});
  // This digest describes the exact scope projection, not a new verification.
  out.evidenceDigest=MarketSaleScope.evidenceFingerprint(out);
  return out;
}
function onlyMarketTimestampDefect(records,policy){
  const timestampReasons=new Set(["MARKET_VERIFICATION_TIMESTAMP_MISSING","MARKET_VERIFICATION_TIMESTAMP_STALE_OR_INVALID"]);
  return records.length>0&&records.every(record=>{
    const v=marketProofVerdict(record,policy);
    return !v.ok&&v.reasons.length>0&&v.reasons.every(reason=>timestampReasons.has(reason));
  });
}
function administratorMarketRecord(item,countryInput,regionInput,policy,peer){
  const country=normalizeCountry(countryInput),region=normalizeRegion(first(regionInput,"NATIONWIDE"),country)||"NATIONWIDE";
  if(!country)return null;
  const records=recordsForExactMarket(item,country,region);
  // The normalized queue may carry both a legacy mapping and a current registry
  // record. Inactive/explicitly negative proof cannot be revived by this path.
  const existing=latestValidMarketRecord(records,policy);
  if(existing)return scopedMarketProof(existing,country,region);
  if(peer&&onlyMarketTimestampDefect(records,policy)&&marketProofVerdict(peer.record,policy).ok){
    return scopedMarketProof(peer.record,country,region);
  }
  if(records.length)return scopedMarketProof(records.find(record=>record.active!==true)||records[0],country,region);
  // Only a newly registered overseas product is subject to the extra public
  // cross-check gate. Never change pre-existing Front Match behaviour for ANY
  // IP country, whether KR, US, JP or an already configured market elsewhere.
  const frontAuthority=plain(item&&item.administratorFrontMatchAuthority);
  const newSafety=plain(item&&item.foreignSupplierSafety);
  if(newSafety.schema==="igdc-foreign-new-product-safety.v1" && newSafety.required===true &&
     normalizeCountry(newSafety.country)===country && frontAuthority.existingPublished!==true) return null;
  const destination=productDestination(item),seller=plain(item&&item.sellerResponsibility),proofUrl=safeHttpsUrl(first(sourceUrl(item),seller.supportUrl,destination));
  const sellerName=first(seller.legalEntity,item&&item.supplierName,sourceName(item),"External seller");
  const proof=(kind)=>({verified:true,evidenceUrl:proofUrl||destination,evidence:["Authenticated administrator Front Match confirms the external seller remains responsible for "+kind+"; IGDC is only the referral/discovery surface."]});
  return {country,region,nationwide:region==="NATIONWIDE",regions:region==="NATIONWIDE"?[]:[region],active:true,verifiedAt:first(plain(item&&item.administratorFrontMatchAuthority).verifiedAt,now()),shipping:proof("delivery and fulfilment"),returns:proof("returns and refunds"),support:proof("customer support"),sellerResponsibility:{verified:true,legalEntity:sellerName,supportUrl:proofUrl||destination},source:{name:"administrator-20-section-master-board",url:proofUrl||destination},evidence:["Authenticated administrator Front Match publication scope"]};
}
// Reuse only existing proof for the identical seller + exact product URL in
// the SAME country/region. Home 3 and Distribution Other/Food are independent
// display placements. Do not copy a card or authority, nor treat a common
// shopping-mall domain as proof that two different items are identical.
function peerMarketIdentity(item,authority,record){
  const destination=productDestination(item),sellerSource=sourceUrl(item);
  const seller=plain(record&&record.sellerResponsibility),name=lower(seller.legalEntity).normalize("NFKC").replace(/\s+/g," ").trim();
  if(!destination||!sellerSource||!name)return "";
  let productHost,sellerHost,supportHost;
  try{productHost=new URL(destination).hostname.toLowerCase().replace(/^www\./,"");sellerHost=new URL(sellerSource).hostname.toLowerCase().replace(/^www\./,"");supportHost=new URL(seller.supportUrl).hostname.toLowerCase().replace(/^www\./,"");}catch(_e){return "";}
  if(productHost!==sellerHost||sellerHost!==supportHost)return "";
  return JSON.stringify([destination,sellerHost,name,authority.country,authority.region]);
}
function peerMarketAuthority(entry,policy){
  if(!entry||entry.origin!=="admin_review_queue")return null;
  const item=entry.item,tier=sourceTier(item),pos=placement(item),a=administratorBridgeAuthority(item,pos,entry.origin,tier,reviewApproval(item,tier,policy));
  const auth=plain(item.administratorFrontMatchAuthority),foreign=plain(item.foreignSupplierSafety);
  if(!a.ok||auth.verified!==true||lower(auth.publicationStatus)!=="publish_requested"||text(auth.assignmentId)!==a.assignmentId||text(auth.page)!==a.page||text(auth.section)!==a.section||normalizeCountry(auth.country)!==a.country||normalizeRegion(first(auth.region,"NATIONWIDE"),a.country)!==a.region||!administratorFrontSafety(item).ok)return null;
  if(foreign.required===true&&auth.existingPublished!==true)return null;
  return a;
}
function collectExactPeerMarketProofs(entries,policy){
  const donors=new Map(),result=new Map();
  for(const entry of entries){
    const a=peerMarketAuthority(entry,policy);
    if(!a||a.page!=="home"||a.section!=="home_3")continue;
    const record=latestValidMarketRecord(recordsForExactMarket(entry.item,a.country,a.region),policy);
    if(!record)continue;
    const key=peerMarketIdentity(entry.item,a,record);if(!key)continue;
    const old=donors.get(key);
    if(!old||Date.parse(record.verifiedAt)>Date.parse(old.record.verifiedAt))donors.set(key,{record,candidateId:candidateId(entry.item,entry.index,sourceTier(entry.item))});
  }
  for(const entry of entries){
    const a=peerMarketAuthority(entry,policy);
    if(!a||a.page!=="distribution"||a.section!=="distribution-extra")continue;
    const records=recordsForExactMarket(entry.item,a.country,a.region);
    if(!onlyMarketTimestampDefect(records,policy))continue;
    // All local records must agree with the donor identity; ambiguity stays held.
    const keys=new Set(records.map(record=>peerMarketIdentity(entry.item,a,record)));
    if(keys.size!==1||keys.has(""))continue;
    const donor=donors.get(keys.values().next().value);
    if(donor&&donor.candidateId!==candidateId(entry.item,entry.index,sourceTier(entry.item)))result.set(entry,donor);
  }
  return result;
}
function administratorFrontAuthority(item,pos,market,origin){
  const authority=plain(item&&item.administratorFrontMatchAuthority),review=plain(item&&item.commerceReview),publicationRequest=plain(review.publicationRequest),publicationScope=plain(plain(item&&item.commerceCandidate).publicationScope);
  const authorityCountry=normalizeCountry(authority.country),scopeCountry=normalizeCountry(first(publicationScope.country,publicationRequest.country));
  const country=authorityCountry||scopeCountry,authorityRegion=normalizeRegion(first(authority.region,"NATIONWIDE"),country)||"NATIONWIDE",scopeRegion=normalizeRegion(first(publicationScope.region,publicationRequest.region,"NATIONWIDE"),scopeCountry||country)||"NATIONWIDE";
  const requestedPage=first(publicationScope.page,publicationRequest.page),requestedSection=first(publicationScope.section,publicationRequest.section);
  const strictPlacementMatches=text(authority.page)===text(pos&&pos.page)&&text(authority.section)===text(pos&&pos.section);
  const queuePlacementMatches=text(requestedPage)===text(pos&&pos.page)&&text(requestedSection)===text(pos&&pos.section);
  const strictScopeMatches=!!authorityCountry&&authorityCountry===scopeCountry&&authorityRegion===scopeRegion;
  const queueScopeMatches=!!scopeCountry&&country===scopeCountry&&scopeRegion===(normalizeRegion(first(publicationRequest.region,publicationScope.region,"NATIONWIDE"),scopeCountry)||"NATIONWIDE");
  const marketMatches=array(market&&market.validRecords).some((record)=>{if(normalizeCountry(record&&record.country)!==country)return false;if(scopeRegion==="NATIONWIDE")return record&&record.nationwide===true;return array(record&&record.regions).map((value)=>normalizeRegion(value,country)).includes(scopeRegion);});
  const strictOk=authority.verified===true&&!!text(authority.assignmentId)&&administratorPublicationState(authority.publicationStatus)&&authority.externalSeller===true&&authority.noIgdcCheckout===true&&authority.noIgdcPayment===true&&strictPlacementMatches&&strictScopeMatches;
  const queueFallbackOk=(origin||"")==="admin_review_queue"&&review.explicitPublicationRequested===true&&!!text(review.approvalId)&&administratorPublicationState(review.publicationStatus)&&queuePlacementMatches&&queueScopeMatches&&!!safeHttpsUrl(productDestination(item));
  return {ok:strictOk||queueFallbackOk,mode:strictOk?"explicit_authority_marker":(queueFallbackOk?"authoritative_admin_review_queue":null),assignmentId:text(authority.assignmentId||review.approvalId)||null,country:country||null,region:scopeRegion||null,placementMatches:strictOk?strictPlacementMatches:queuePlacementMatches,scopeMatches:strictOk?strictScopeMatches:queueScopeMatches,marketMatches};
}

function administratorReferralRevenue(item,revenue,market){
  const countries=marketCountries(market&&market.validRecords||[]);
  const destination=productDestination(item);
  if(revenue&&revenue.payable===true) return revenue;
  return Object.assign({},revenue||{}, {
    ok:true, payable:false, potential:true, explicitAdminPublication:true, explicitAdminReferral:true,
    type:"external_referral", contractId:null, counterparty:first(revenue&&revenue.counterparty,sourceName(item))||null,
    settlementMode:"traffic_only", disclosureReady:false, payoutBasisVerified:false,
    verificationReasons:unique(array(revenue&&revenue.verificationReasons).concat(["ADMINISTRATOR_NONPAYABLE_EXTERNAL_REFERRAL"])),
    publicRoute:{
      mode:"verified_external_referral", revenueType:"external_referral", destinationUrl:destination,
      allowedCountries:countries, disclosureReady:false, settlementMode:"traffic_only", nonPayable:true,
      igdcCheckout:false, igdcPayment:false, administratorAuthorized:true
    },
    allowedCountries:countries, monetizationState:"administrator_nonpayable_external_referral",
    estimatedNetRevenuePerOrder:0, commissionRate:0, expectedConversionRate:0,
    certainty:Math.max(40,Number(revenue&&revenue.certainty||0))
  });
}
function profitabilityPolicyFromEnv(){
  const minNetRaw=text(process.env.COMMERCE_MIN_NET_PROFIT_MINOR);
  const minMarginRaw=text(process.env.COMMERCE_MIN_MARGIN_BPS);
  const minNet=/^-?\d+$/.test(minNetRaw)?minNetRaw:null;
  const margin=Number(minMarginRaw);
  return {
    minimumNetProfitMinor:minNet,
    minimumMarginBps:Number.isInteger(margin)&&margin>=0&&margin<=10000?margin:null,
    requireVerifiedEconomics:true,
    requireTaxResolved:true,
    requireLegalRoleResolved:true
  };
}
function profitabilityRevenueEvidence(item,tier,revenueInput){
  const revenue=plain(revenueInput),type=lower(revenue.type),route=plain(revenue.route),publicRoute=plain(revenue.publicRoute);
  const affiliateReady=revenue.payable===true && (route.kind==="affiliate" || type==="affiliate" || type==="manual_affiliate");
  const sponsorReady=revenue.payable===true && type==="sponsor";
  const directPayable=revenue.payable===true && !affiliateReady && !sponsorReady;
  const trafficOnly=revenue.payable!==true && (revenue.explicitAdminReferral===true || revenue.explicitVerifiedReferral===true || type==="external_referral" || publicRoute.nonPayable===true);
  const stage=affiliateReady?"online_affiliate_active":(directPayable?"formal_partner":(trafficOnly?"referral_verified":""));
  return {
    contractReady:revenue.payable===true,
    directPayable,
    sponsorReady,
    affiliateReady,
    referralReady:false,
    trafficOnly,
    affiliateSettlementStage:stage,
    revenueType:type||null,
    payoutBasisVerified:revenue.payoutBasisVerified===true,
    disclosureReady:revenue.disclosureReady===true,
    contractId:revenue.contractId||null,
    counterparty:revenue.counterparty||null,
    sourceTier:tier||null
  };
}
function profitabilityAssessment(item,tier,revenue){
  return ProfitabilityGate.assess(item,profitabilityRevenueEvidence(item,tier,revenue),{profitabilityPolicy:profitabilityPolicyFromEnv()});
}
function publicationMarkets(market, revenue){
  const allowed=unique((revenue&&revenue.allowedCountries||[]).map(normalizeCountry).filter(Boolean));
  const kept=allowed.length ? (market.validRecords||[]).filter(record=>allowed.includes(normalizeCountry(record&&record.country))) : (market.validRecords||[]).slice();
  const blocked=(market.validRecords||[]).filter(record=>!kept.includes(record)).map(record=>({country:normalizeCountry(record&&record.country),regions:(record&&record.regions||[]).slice(),reason:"OUTBOUND_ROUTE_MARKET_NOT_ALLOWED"}));
  return {ok:kept.length>0,validRecords:kept,blocked,allowedCountries:allowed};
}
function metricSource(item){ return plain(item&&item.rankingSignals); }
function ranking(item, tier, essentialClass, trust, revenue, market, policy){
  const signal=metricSource(item); const raw=plain(item&&item.commerceCandidate); const weights=plain(policy.ranking&&policy.ranking.weights); const priorities=plain(policy.revenue&&policy.revenue.sourcePriority);
  const scoreOf=(value, fallback)=>bounded(value,0,100,fallback);
  const essentiality=essentialClass?100:scoreOf(first(raw.essentialityScore,signal.essentialityScore),0);
  const affordability=scoreOf(first(raw.affordabilityScore,signal.affordabilityScore),40);
  const repeatPurchase=scoreOf(first(raw.repeatPurchaseScore,signal.repeatPurchaseScore),30);
  const sellerTrust=scoreOf(first(raw.sellerTrustScore,trust.score),trust.score);
  const marketReadiness=market.ok?100:0;
  const revenueCertainty=revenue.certainty;
  const expectedNetRevenue=bounded(revenue.estimatedNetRevenuePerOrder,0,1000000000,0)>0?100:Math.round((revenue.commissionRate||0)*(revenue.expectedConversionRate||0)*10000);
  const trafficValue=revenue&&revenue.monetizationState==="traffic_value_only_review" ? 35 : 0;
  const signalSource=lower(first(signal.source,signal.origin,signal.engine));
  const verifiedSignals=(signalSource==="search-exposure-engine" || signalSource==="searchbank-ranking") &&
    (bool(signal.serverVerified)||bool(signal.signed)) && isFresh(first(signal.verifiedAt,signal.updatedAt),30) && !!text(first(signal.evidenceDigest,signal.signatureDigest));
  const exposurePolicy=plain(policy.ranking&&policy.ranking.searchExposure);
  const minImp=Number(exposurePolicy.minimumVerifiedImpressions||100), minClicks=Number(exposurePolicy.minimumVerifiedOutboundClicks||10);
  const impressions=bounded(signal.impressions,0,1000000000,0), clicks=bounded(first(signal.outboundClicks,signal.clicks),0,1000000000,0);
  const searchExposure=verifiedSignals && impressions>=minImp && clicks>=minClicks ? Math.min(100,Math.round((Math.log10(1+impressions)+Math.log10(1+clicks))*20)) : 0;
  const conversionQuality=verifiedSignals && clicks>=minClicks ? scoreOf(first(signal.verifiedConversionScore,signal.conversionQualityScore),0) : 0;
  const operatorCost=scoreOf(first(raw.operatorCostScore,signal.operatorCostScore),35);
  const risk=scoreOf(first(raw.riskScore,signal.riskScore),0);
  const source=scoreOf(priorities[tier],0);
  const w=(name, fallback)=>Number.isFinite(Number(weights[name]))?Number(weights[name]):fallback;
  const positive=source*w("sourcePriority",50)/100+essentiality*w("essentiality",24)/100+affordability*w("affordability",10)/100+repeatPurchase*w("repeatPurchase",8)/100+sellerTrust*w("sellerTrust",18)/100+marketReadiness*w("marketReadiness",22)/100+revenueCertainty*w("revenueCertainty",24)/100+expectedNetRevenue*w("expectedNetRevenue",12)/100+searchExposure*w("searchExposure",6)/100+conversionQuality*w("conversionQuality",8)/100+trafficValue*w("trafficValue",4)/100;
  const negative=operatorCost*w("operatorCostPenalty",14)/100+risk*w("riskPenalty",30)/100;
  const boost=Number(plain(policy.sources)[tier]&&plain(policy.sources)[tier].rankBoost||0);
  return {score:Math.round((positive-negative)*100)/100,sourcePriority:source,essentiality,affordability,repeatPurchase,sellerTrust,marketReadiness,revenueCertainty,expectedNetRevenueScore:expectedNetRevenue,searchExposure,conversionQuality,operatorCost,risk,trafficValue,boost,finalScore:Math.round((positive-negative+boost)*100)/100,signalsAccepted:verifiedSignals};
}
function queueRecordToItem(entry){
  const candidate=clone(plain(entry&&entry.candidate));
  if(!candidate || !Object.keys(candidate).length) return null;
  const review=plain(entry.review); const assignment=plain(entry.assignment); const revenue=plain(entry.revenue);
  // The synchronized administrator review queue is authoritative. Historical
  // research-source labels (for example risk_ranked_official_supplier_product)
  // are not commerce source tiers and must not downgrade an authenticated
  // administrator Front Match into an unrecognized source.
  const queueTier=sourceTier(null,entry&&entry.sourceTier)||"approved_commerce_member";
  candidate.commerceCandidate=Object.assign({},plain(candidate.commerceCandidate),{sourceTier:queueTier});
  candidate.directCommerceListing=Object.assign({},plain(candidate.directCommerceListing),plain(entry.directCommerceListing),{sourceTier:queueTier,contractApproved:bool(first(entry.contractApproved,plain(entry.directCommerceListing).contractApproved)),contractStatus:first(entry.contractStatus,plain(entry.directCommerceListing).contractStatus),contractId:first(entry.contractId,plain(entry.directCommerceListing).contractId),expectedNetRevenuePerOrder:first(entry.expectedNetRevenuePerOrder,plain(entry.directCommerceListing).expectedNetRevenuePerOrder)});
  const publicationRequest=plain(entry&&entry.publicationRequest);
  const publicationStatus=lower(first(publicationRequest.status,assignment.publicationStatus));
  const explicitPublicationRequested=publicationRequest.requested===true || administratorPublicationState(publicationStatus);
  candidate.commerceReview=Object.assign({},plain(candidate.commerceReview),review,{assignmentState:first(review.assignmentState,assignment.state),approvalId:first(review.approvalId,assignment.id),approvedAt:first(review.approvedAt,assignment.updatedAt),publicationStatus:publicationStatus||null,explicitPublicationRequested,publicationRequest:clone(publicationRequest)});
  candidate.commerceCandidate=Object.assign({},plain(candidate.commerceCandidate),{sourceTier:queueTier,explicitPublicationRequested,publicationScope:{country:first(publicationRequest.country,assignment.country),region:first(publicationRequest.region,assignment.region,"NATIONWIDE"),page:first(publicationRequest.page,assignment.page),section:first(publicationRequest.section,assignment.section),crossCountryFallback:false}});
  candidate.brokerageContract=Object.assign({},plain(candidate.brokerageContract),revenue,{approved:bool(first(revenue.approved,entry.contractApproved)),status:first(revenue.status,entry.contractStatus),id:first(revenue.contractId,entry.contractId),expectedNetRevenuePerOrder:first(revenue.expectedNetRevenuePerOrder,entry.expectedNetRevenuePerOrder)});
  return candidate;
}
function createEnvelope(item, index, tier, origin){
  const base=clone(item); base.commerceCandidate=Object.assign({},plain(base.commerceCandidate),{sourceTier:tier,origin:origin||"searchbank"});
  return base;
}
function candidateDecision(item, index, tier, origin, policy, affiliateRegistry, peerMarket){
  const reasons=[];
  const id=candidateId(item,index,tier);
  if(!tier) reasons.push("SOURCE_TIER_MISSING_OR_UNRECOGNIZED");
  const destination=productDestination(item), image=productImage(item), pos=placement(item);
  const titleValue=text(item&&item.title||item&&item.name);
  const titlePresent=!!titleValue;
  const titleVerified=titlePresent && !ProductRanking.isGenericProductName(titleValue);
  const specificDestination=!!destination && ProductRanking.isSpecificProductUrl(destination);
  if(!titlePresent) reasons.push("TITLE_MISSING");
  else if(!titleVerified) reasons.push("PRODUCT_TITLE_NOT_VERIFIED");
  if(!destination) reasons.push("DESTINATION_NOT_HTTPS");
  else if(!specificDestination) reasons.push("SPECIFIC_PRODUCT_PAGE_NOT_VERIFIED");
  if(!image) reasons.push("IMAGE_NOT_HTTPS");
  if(!pos.page || !pos.section) reasons.push("PSOM_PLACEMENT_MISSING");
  const eligibilityFlagsOk=plain(policy.eligibility).requireSearchBankEligibilityFlags===false || hasExplicitFlags(item);
  if(!eligibilityFlagsOk) reasons.push("SEARCHBANK_ELIGIBILITY_FLAGS_MISSING");
  const trust=trustedSeller(item);
  const essential=detectedEssentialClass(item,policy);
  const exception=array(plain(policy.essentialGoods).allowNonEssentialOnlyWhen).map(lower).includes(tier);
  if(!essential && !exception) reasons.push("LIFE_ESSENTIAL_CATEGORY_NOT_CONFIRMED");
  const market=marketReady(item,policy); if(!market.ok) reasons.push("MARKET_SALE_EVIDENCE_INCOMPLETE_OR_STALE");
  const revenue=revenueRight(item,tier,policy,affiliateRegistry,marketCountries(market.validRecords));
  if(!revenue.potential) reasons.push("REVENUE_OPPORTUNITY_EVIDENCE_MISSING");
  if(!revenue.ok) reasons.push("PAYABLE_NON_PG_REVENUE_RIGHT_NOT_VERIFIED");
  const normalPublishMarkets=publicationMarkets(market,revenue); if(market.ok && !normalPublishMarkets.ok) reasons.push("REVENUE_ROUTE_HAS_NO_ALLOWED_VERIFIED_MARKET");
  const approval=reviewApproval(item,tier,policy); if(!approval.ok) reasons.push("DIRECT_LISTING_ADMIN_APPROVAL_OR_ASSIGNMENT_MISSING");
  const adminSafety=administratorFrontSafety(item);
  if(!adminSafety.ok) adminSafety.reasons.forEach(reason=>reasons.push(reason));
  const adminAuthority=administratorFrontAuthority(item,pos,market,origin),bridgeAuthority=administratorBridgeAuthority(item,pos,origin,tier,approval);
  const effectiveAdminAuthority=bridgeAuthority.ok?bridgeAuthority:adminAuthority, trustedForExplicitFront=trust.ok===true||effectiveAdminAuthority.ok===true;
  if(!trustedForExplicitFront) reasons.push("TRUSTED_SELLER_OR_PRODUCER_EVIDENCE_MISSING");

  // The Registry bridge has already consumed the authenticated administrator
  // board row and performed the final structural QA.  From this point forward
  // the intake is transport only.  Do not make the same product pass a second
  // market/revenue/risk/source-payload verdict after Front Match.
  const explicitAdministratorFrontMatch=bridgeAuthority.ok===true || ((origin||"searchbank")==="admin_review_queue" && tier==="approved_commerce_member" &&
    approval.explicitPublicationRequested===true && !!destination && !!image &&
    !!pos.page && !!pos.section && adminAuthority.ok===true);

  // Revenue/affiliate readiness is a monetization concern, not a reason to
  // discard an administrator-approved, verified external seller card.  For the
  // explicit Front Match path only, convert the route to a non-payable external
  // referral while retaining every hard SearchBank/product/market gate above.
  const effectiveRevenue=explicitAdministratorFrontMatch?administratorReferralRevenue(item,revenue,market):revenue;
  const authorityMarketRecord=explicitAdministratorFrontMatch&&effectiveAdminAuthority.country?administratorMarketRecord(item,effectiveAdminAuthority.country,effectiveAdminAuthority.region,policy,peerMarket):null;
  // Explicit Admin Front Match owns its exact country/region publication scope.
  // Do not let an unrelated valid market record suppress that requested scope.
  const effectiveAdminMarkets=authorityMarketRecord?[authorityMarketRecord]:market.validRecords.slice();
  const effectivePublishMarkets=explicitAdministratorFrontMatch
    ? {ok:effectiveAdminMarkets.length>0,validRecords:effectiveAdminMarkets,blocked:[],allowedCountries:marketCountries(effectiveAdminMarkets)}
    : normalPublishMarkets;
  // FINAL ADMIN BOARD IS THE PUBLICATION AUTHORITY.
  // All company/product/risk/market/revenue eligibility decisions belong upstream,
  // before an item reaches the administrator's 20-section placement board.
  // After an authenticated Front Match, this intake is transport-only: keep only
  // structural/content defects that the final QA window is supposed to catch.
  const adminStructuralReasons=new Set([
    "TITLE_MISSING",
    "PRODUCT_TITLE_NOT_VERIFIED",
    "DESTINATION_NOT_HTTPS",
    "SPECIFIC_PRODUCT_PAGE_NOT_VERIFIED",
    "IMAGE_NOT_HTTPS",
    "PSOM_PLACEMENT_MISSING"
  ]);
  const authority=plain(item&&item.administratorFrontMatchAuthority);
  const requestedCountry=effectiveAdminAuthority.country;
  const newSafety=plain(item&&item.foreignSupplierSafety);
  const overseasUnverified=explicitAdministratorFrontMatch && !!requestedCountry && requestedCountry!=="KR" &&
    newSafety.schema==="igdc-foreign-new-product-safety.v1" && newSafety.required===true &&
    normalizeCountry(newSafety.country)===requestedCountry &&
    authority.existingPublished!==true && authority.foreignEvidenceVerified!==true;
  // Scope materialization must agree with the exact requested market. An
  // independently verified new foreign seller cannot borrow another scope's
  // evidence, or pass on a boolean marker alone.
  const exactRequestedMarket=effectivePublishMarkets.validRecords.some(record=>{
    if(normalizeCountry(record&&record.country)!==requestedCountry)return false;
    const requestedRegion=effectiveAdminAuthority.region||"NATIONWIDE";
    return requestedRegion==="NATIONWIDE"?record.nationwide===true:array(record.regions).map(value=>normalizeRegion(value,requestedCountry)).includes(requestedRegion);
  });
  const strictNewForeign=explicitAdministratorFrontMatch && requestedCountry!=="KR" &&
    newSafety.schema==="igdc-foreign-new-product-safety.v1" && newSafety.required===true &&
    normalizeCountry(newSafety.country)===requestedCountry && authority.existingPublished!==true;
  const verifiedExactMarket=market.validRecords.some(record=>normalizeCountry(record.country)===requestedCountry&&
    (effectiveAdminAuthority.region==="NATIONWIDE"?record.nationwide===true:array(record.regions).map(value=>normalizeRegion(value,requestedCountry)).includes(effectiveAdminAuthority.region)));
  const scopeReasons=explicitAdministratorFrontMatch&&!exactRequestedMarket?["ADMIN_REQUESTED_MARKET_SCOPE_UNAVAILABLE"]:[];
  if(strictNewForeign&&!verifiedExactMarket)scopeReasons.push("FOREIGN_NEW_SELLER_EXACT_MARKET_EVIDENCE_MISSING");
  const effectiveReasons=explicitAdministratorFrontMatch
    ? unique((bridgeAuthority.ok===true?[]:reasons.filter(reason=>adminStructuralReasons.has(reason)))
      .concat(adminSafety.reasons,overseasUnverified?["FOREIGN_NEW_SELLER_INDEPENDENT_VERIFICATION_REQUIRED"]:[],scopeReasons))
    : reasons.slice();
  const releaseEligible=effectiveReasons.length===0;
  const profitability=profitabilityAssessment(item,tier,effectiveRevenue);
  const rank=ranking(item,tier,essential,trust,effectiveRevenue,market,policy);
  rank.commercialPriority=profitability.commercialPriority;
  rank.commercialClass=profitability.commercialClass;
  rank.profitabilityGatePassed=profitability.gatePassed===true;
  rank.profitabilityState=profitability.state;
  const result={
    candidateId:id, sourceTier:tier||null, origin:origin||"searchbank", releaseEligible,
    stageStatus:releaseEligible?"eligible_for_release":(effectiveRevenue.potential?"revenue_review_required":"hold"), reasons:effectiveReasons,
    administratorFrontMatch:{
      explicit:explicitAdministratorFrontMatch, safety:adminSafety.ok, safetyReasons:adminSafety.reasons,
      authority:effectiveAdminAuthority, marketEvidenceReuse:peerMarket&&authorityMarketRecord&&authorityMarketRecord.verifiedAt===peerMarket.record.verifiedAt?{sourceCandidateId:peerMarket.candidateId,verifiedAt:peerMarket.record.verifiedAt,scopePreserved:true}:null, bridgeAuthority:bridgeAuthority.ok===true, trustedSeller:trust.ok===true, trustedForExplicitFront,
      structuralOnly:explicitAdministratorFrontMatch, policyRejudgement:false,
      postBoardDiagnostics:explicitAdministratorFrontMatch?unique(reasons.filter(reason=>!adminStructuralReasons.has(reason))):[],
      softRiskWarnings:adminSafety.softBlockers, nonPayableReferral:explicitAdministratorFrontMatch&&effectiveRevenue.payable!==true,
      removedPostBoardReasons:explicitAdministratorFrontMatch?reasons.filter(reason=>!adminStructuralReasons.has(reason)):[]
    },
    essentialClass:essential||null, placement:pos, market, publishMarkets:effectivePublishMarkets, marketCount:effectivePublishMarkets.validRecords.length,
    heldMarketCount:market.invalidRecords.length+effectivePublishMarkets.blocked.length,
    marketKeys:effectivePublishMarkets.validRecords.flatMap(record=>{ const values=record.regions.slice(); if(record.nationwide) values.push("NATIONWIDE"); return values.map(region=>MarketSaleScope.marketKey(record,region)); }),
    heldMarketReasons:market.invalidRecords.map(x=>({country:x.record.country,regions:(x.record.regions||[]).slice(),reasons:x.result.reasons.slice()})).concat(effectivePublishMarkets.blocked.map(x=>({country:x.country,regions:x.regions,reasons:[x.reason]}))),
    revenue:{type:effectiveRevenue.type,contractId:effectiveRevenue.contractId,counterparty:effectiveRevenue.counterparty,settlementMode:effectiveRevenue.settlementMode,disclosureReady:effectiveRevenue.disclosureReady,payoutBasisVerified:effectiveRevenue.payoutBasisVerified,payable:effectiveRevenue.payable,potential:effectiveRevenue.potential,verificationReasons:effectiveRevenue.verificationReasons,certainty:effectiveRevenue.certainty,affiliateEligible:effectiveRevenue.route&&effectiveRevenue.route.kind==="affiliate",outboundRoute:effectiveRevenue.publicRoute,monetizationState:effectiveRevenue.monetizationState,allowedCountries:effectiveRevenue.allowedCountries,estimatedNetRevenuePerOrder:effectiveRevenue.estimatedNetRevenuePerOrder,commissionRate:effectiveRevenue.commissionRate,expectedConversionRate:effectiveRevenue.expectedConversionRate},
    review:{ok:approval.ok,state:approval.state,assignment:approval.assignment||null,approvalId:approval.approvalId||null,approvedAt:approval.approvedAt||null,publicationStatus:approval.publicationStatus||null,explicitPublicationRequested:approval.explicitPublicationRequested===true},
    profitabilityAssessment:profitability, commercialPriorityClass:profitability.commercialClass, commercialPriority:profitability.commercialPriority,
    ranking:rank, destinationHost:(()=>{try{return new URL(destination).hostname.toLowerCase()}catch(_e){return null}})(),
    item
  };
  result.digest=sha256({candidateId:id,sourceTier:result.sourceTier,origin:result.origin,releaseEligible,reasons:effectiveReasons,administratorFrontMatch:result.administratorFrontMatch,essentialClass:result.essentialClass,placement:pos,marketKeys:result.marketKeys,heldMarketReasons:result.heldMarketReasons,revenue:result.revenue,profitability:result.profitabilityAssessment,review:result.review,ranking:rank,destination});
  return result;
}
function releaseScopeItems(candidate, decision){
  const publish=plain(decision&&decision.publishMarkets), records=array(publish.validRecords);
  if(!records.length) return [];
  const admin=plain(decision&&decision.administratorFrontMatch), explicit=admin.explicit===true;
  const commerceCandidate=plain(candidate&&candidate.commerceCandidate), scope=plain(commerceCandidate.publicationScope);
  const review=plain(candidate&&candidate.commerceReview), request=plain(review.publicationRequest);
  const requestedCountry=normalizeCountry(first(request.country,scope.country,admin.authority&&admin.authority.country));
  const requestedRegion=normalizeRegion(first(request.region,scope.region,admin.authority&&admin.authority.region,"NATIONWIDE"),requestedCountry)||"NATIONWIDE";
  const out=[];
  const seen=new Set();
  for(const rawRecord of records){
    const record=clone(rawRecord);
    const country=normalizeCountry(record&&record.country);
    if(!country) continue;
    if(explicit&&requestedCountry&&country!==requestedCountry) continue;
    let regions=[];
    if(explicit){
      regions=[requestedRegion];
    }else{
      regions=array(record&&record.regions).map(value=>normalizeRegion(value,country)).filter(Boolean);
      if(record&&record.nationwide===true) regions.push("NATIONWIDE");
    }
    for(const regionRaw of unique(regions)){
      const region=normalizeRegion(regionRaw,country)||"NATIONWIDE";
      // Never invent a market outside the independently verified record.
      if(region==="NATIONWIDE" && record.nationwide!==true) continue;
      if(region!=="NATIONWIDE"){
        const verifiedRegions=array(record.regions).map(value=>normalizeRegion(value,country)).filter(Boolean);
        if(!verifiedRegions.includes(region)) continue;
      }
      const key=country+"|"+region;
      if(seen.has(key)) continue;
      seen.add(key);
      // Canonical/IP-slot validation requires a materialized marketScope envelope
      // containing the exact country/region and evidence digest. Previously the
      // intake forwarded only marketAvailability, so a valid Admin Front Match
      // could pass intake and then be rejected downstream as MARKET_SCOPE_ENVELOPE_MISSING.
      out.push(MarketSaleScope.materialize(candidate,record,region));
    }
  }
  return out;
}

function build(input){
  const root=rootOf(input); const policyPack=loadPolicy(root); const policy=policyPack.policy; const affiliateRegistry=AffiliateRegistry.load(root); const environmentGate=releaseGate(policy,input); const queue=loadReviewQueue(root,policy,input&&input.reviewQueueDoc);
  const queueAuthorization=plain(queue.releaseAuthorization), authorizationMode=lower(queueAuthorization.mode);
  const explicitAdminRequest=queueAuthorization.explicitAdminRequest===true && Number(queueAuthorization.requestedCount||0)>0;
  const explicitAdminWithdrawal=queueAuthorization.explicitAdminWithdrawal===true && Number(queueAuthorization.withdrawnCount||0)>0;
  const recognizedAuthorizationMode=["explicit-admin-publication-request","explicit-admin-unpublication-request"].includes(authorizationMode);
  const authoritativeAdminQueue=!queue.stale && queueAuthorization.authoritative===true && recognizedAuthorizationMode && (explicitAdminRequest||explicitAdminWithdrawal);
  const gate={
    enabled:environmentGate.enabled===true || authoritativeAdminQueue,
    mode:environmentGate.enabled===true?"release_enabled":(explicitAdminRequest?"explicit_admin_publication_request":(explicitAdminWithdrawal?"explicit_admin_unpublication_request":"authoritative_admin_queue_empty")),
    reason:environmentGate.enabled===true?environmentGate.reason:(explicitAdminRequest?"authenticated-admin-publication-request-in-queue":(explicitAdminWithdrawal?"authenticated-admin-unpublication-request-in-queue":"authoritative-admin-queue-empty")),
    keyPresent:environmentGate.keyPresent===true,
    keyLength:environmentGate.keyLength,
    environmentEnabled:environmentGate.enabled===true,
    authoritativeAdminQueue,
    explicitAdminRequest,
    explicitAdminWithdrawal,
    requestedCount:Number(queueAuthorization.requestedCount||0),
    withdrawnCount:Number(queueAuthorization.withdrawnCount||0),
    scopeKeys:array(queueAuthorization.scopeKeys).map(text).filter(Boolean),
    withdrawalScopeKeys:array(queueAuthorization.withdrawalScopeKeys).map(text).filter(Boolean),
    crossCountryFallback:false
  };
  const raw=array(input&&input.items); const all=[]; let skippedNonCommerce=0;
  raw.forEach((rawItem,index)=>{
    const tier=sourceTier(rawItem);
    if(!isCommerceSurface(rawItem,tier)){ skippedNonCommerce += 1; return; }
    all.push({item:createEnvelope(rawItem,index,tier,"searchbank"),index,origin:"searchbank"});
  });
  if(!queue.stale){
    queue.items.forEach((entry,index)=>{ const item=queueRecordToItem(entry); if(item) all.push({item:createEnvelope(item,raw.length+index,sourceTier(item,entry.sourceTier),"admin_review_queue"),index:raw.length+index,origin:"admin_review_queue"}); });
  }
  const peerProofs=collectExactPeerMarketProofs(all,policy);
  const decisions=all.map(entry=>candidateDecision(entry.item,entry.index,sourceTier(entry.item),entry.origin,policy,affiliateRegistry,peerProofs.get(entry)));
  decisions.sort((a,b)=>Number(b.commercialPriority||0)-Number(a.commercialPriority||0)||b.ranking.finalScore-a.ranking.finalScore||a.candidateId.localeCompare(b.candidateId));
  const releaseDecisions=decisions.filter((decision)=>{
    if(!decision.releaseEligible) return false;
    if(environmentGate.enabled===true) return true;
    return authoritativeAdminQueue && decision.origin==="admin_review_queue" && decision.review && decision.review.explicitPublicationRequested===true;
  });
  const outputItems=releaseDecisions.flatMap(decision=>{
    const candidate=clone(decision.item);
    // Canonical expands only the independently verified sales markets. Invalid
    // market records remain visible in the private audit, never in public input.
    const marketAvailability=plain(candidate.marketAvailability);
    candidate.marketAvailability=Object.assign({},marketAvailability,{markets:clone(decision.publishMarkets.validRecords)});
    candidate.id=candidate.id||decision.candidateId;
    candidate.commerceCandidate=Object.assign({},plain(candidate.commerceCandidate),{
      version:VERSION, candidateId:decision.candidateId, sourceTier:decision.sourceTier, origin:decision.origin,
      essentialClass:decision.essentialClass, releaseEligible:true, selectionDigest:decision.digest,
      ranking:decision.ranking, revenue:decision.revenue, profitabilityAssessment:decision.profitabilityAssessment, commercialPriorityClass:decision.commercialPriorityClass, commercialPriority:decision.commercialPriority, review:decision.review, verifiedMarketKeys:decision.marketKeys, heldMarketReasons:decision.heldMarketReasons, stagedAt:now()
    });
    candidate.outboundRoute=Object.assign({},decision.revenue.outboundRoute||{}, { candidateId:decision.candidateId, routeDigest:sha256({candidateId:decision.candidateId,revenue:decision.revenue,markets:decision.marketKeys}) });
    if(candidate.outboundRoute.mode==="approved_manual_affiliate") candidate.affiliateOutboundUrl="/.netlify/functions/affiliate-outbound?id="+encodeURIComponent(decision.candidateId);
    if(candidate.outboundRoute.mode==="verified_external_referral"){
      candidate.externalOutboundUrl=decision.revenue.monetizationState==="administrator_nonpayable_external_referral"
        ? productDestination(candidate)
        : "/.netlify/functions/affiliate-outbound?id="+encodeURIComponent(decision.candidateId);
    }
    candidate.profitabilityAssessment=clone(decision.profitabilityAssessment);
    candidate.commercialPriorityClass=decision.commercialPriorityClass;
    candidate.commercialPriority=decision.commercialPriority;
    candidate.candidateSelection={version:VERSION,releaseEligible:true,sourceTier:decision.sourceTier,selectionDigest:decision.digest,rankingScore:decision.ranking.finalScore,ranking:decision.ranking,revenue:decision.revenue,profitabilityAssessment:decision.profitabilityAssessment,commercialPriorityClass:decision.commercialPriorityClass,commercialPriority:decision.commercialPriority,review:decision.review,stagedAt:now()};
    candidate.priority=Math.max(number(candidate.priority,0),Number(decision.commercialPriority||0)*100000+Math.round(decision.ranking.finalScore*100));
    if(decision.sourceTier==="approved_commerce_member") candidate.managedPriority=true;
    return releaseScopeItems(candidate,decision);
  });
  const summary={receivedSearchBank:raw.length,skippedNonCommerce,receivedReviewQueue:queue.stale?0:queue.items.length,queueStale:queue.stale,queueAuthoritative:authoritativeAdminQueue,explicitAdminRequested:Number(queueAuthorization.requestedCount||0),explicitAdminWithdrawn:Number(queueAuthorization.withdrawnCount||0),considered:decisions.length,eligibleForRelease:decisions.filter(x=>x.releaseEligible).length,administratorFrontMatchEligible:decisions.filter(x=>x.administratorFrontMatch&&x.administratorFrontMatch.explicit&&x.releaseEligible).length,releasedToCanonical:outputItems.length,held:decisions.filter(x=>!x.releaseEligible).length,profitabilityGatePassed:decisions.filter(x=>x.profitabilityAssessment&&x.profitabilityAssessment.gatePassed===true).length,profitabilityHeld:decisions.filter(x=>x.profitabilityAssessment&&x.profitabilityAssessment.applicable===true&&x.profitabilityAssessment.gatePassed!==true).length,directCommerceVerified:decisions.filter(x=>x.commercialPriorityClass==="DIRECT_COMMERCE_VERIFIED").length,formalPartnerPriority:decisions.filter(x=>x.commercialPriorityClass==="FORMAL_PARTNER").length,activeAffiliatePriority:decisions.filter(x=>x.commercialPriorityClass==="AFFILIATE_ACTIVE").length,bySource:{},byReason:{}};
  decisions.forEach(x=>{ summary.bySource[x.sourceTier||"unknown"]=(summary.bySource[x.sourceTier||"unknown"]||0)+1; x.reasons.forEach(r=>summary.byReason[r]=(summary.byReason[r]||0)+1); });
  const stageDoc={schema:"commerce-candidate-staging.snapshot.v1",version:VERSION,generatedAt:now(),policy:{version:policy.version,fingerprint:policyPack.fingerprint},affiliateRegistry:{version:affiliateRegistry.raw&&affiliateRegistry.raw.version||AffiliateRegistry.VERSION,fingerprint:affiliateRegistry.fingerprint,ok:affiliateRegistry.ok,problems:affiliateRegistry.problems},releaseGate:{enabled:gate.enabled,mode:gate.mode,reason:gate.reason,keyPresent:gate.keyPresent,environmentEnabled:gate.environmentEnabled,authoritativeAdminQueue:gate.authoritativeAdminQueue,explicitAdminRequest:gate.explicitAdminRequest,explicitAdminWithdrawal:gate.explicitAdminWithdrawal,requestedCount:gate.requestedCount,withdrawnCount:gate.withdrawnCount,scopeKeys:gate.scopeKeys,withdrawalScopeKeys:gate.withdrawalScopeKeys,crossCountryFallback:false},source:{searchBankCount:raw.length,reviewQueueDigest:queue.digest,reviewQueueStale:queue.stale,reviewQueueAuthoritative:authoritativeAdminQueue},summary,candidates:decisions.map(x=>({candidateId:x.candidateId,sourceTier:x.sourceTier,origin:x.origin,stageStatus:x.stageStatus,releaseEligible:x.releaseEligible,reasons:x.reasons,administratorFrontMatch:x.administratorFrontMatch,essentialClass:x.essentialClass,placement:x.placement,marketKeys:x.marketKeys,heldMarketCount:x.heldMarketCount,heldMarketReasons:x.heldMarketReasons,revenue:x.revenue,profitabilityAssessment:x.profitabilityAssessment,commercialPriorityClass:x.commercialPriorityClass,commercialPriority:x.commercialPriority,review:x.review,ranking:x.ranking,destinationHost:x.destinationHost,digest:x.digest})),releaseCandidateIds:outputItems.map(x=>x.commerceCandidate.candidateId)};
  const auditDoc={schema:"commerce-candidate-staging.audit.v1",version:VERSION,generatedAt:now(),policyFingerprint:policyPack.fingerprint,queueDigest:queue.digest,queueStale:queue.stale,releaseGate:{enabled:gate.enabled,mode:gate.mode,reason:gate.reason},summary,held:decisions.filter(x=>!x.releaseEligible).slice(0,50000).map(x=>({candidateId:x.candidateId,sourceTier:x.sourceTier,origin:x.origin,reasons:x.reasons,digest:x.digest}))};
  const digest=sha256({sourceItems:raw,queueDigest:queue.digest,policy:policyPack.fingerprint,affiliateRegistry:affiliateRegistry.fingerprint,stage:stageDoc.candidates,gate:{enabled:gate.enabled,mode:gate.mode}});
  if(input&&input.write!==false){ atomicWrite(outputPath(root,STAGING_FILE),stageDoc); atomicWrite(outputPath(root,AUDIT_FILE),auditDoc); }
  return {ok:policyPack.ok && affiliateRegistry.ok && queue.problems.length===0,version:VERSION,policy:policyPack,affiliateRegistry,queue:{file:queue.file,source:queue.source,digest:queue.digest,stale:queue.stale,authoritative:authoritativeAdminQueue,releaseAuthorization:queueAuthorization,problems:queue.problems},releaseGate:gate,summary,stage:stageDoc,releaseItems:outputItems,digest,problems:policyPack.problems.concat(affiliateRegistry.problems,queue.problems)};
}
function readStage(rootInput){ const root=rootOf({root:rootInput}); return safeRead(outputPath(root,STAGING_FILE)); }

module.exports={VERSION,POLICY_FILE,REVIEW_QUEUE_FILE,STAGING_FILE,AUDIT_FILE,loadPolicy,loadReviewQueue,releaseGate,detectedEssentialClass,revenueRight,marketReady,publicationMarkets,profitabilityPolicyFromEnv,profitabilityRevenueEvidence,profitabilityAssessment,candidateDecision,administratorFrontSafety,queueRecordToItem,build,readStage,sha256,administratorMarketRecord,collectExactPeerMarketProofs};
