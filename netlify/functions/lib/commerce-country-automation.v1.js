"use strict";
const {isFootwearOutdoor} = require("./commerce-footwear-category.v1");

/*
 * IGDC country/region responsible-supplier discovery control.
 *
 * This is a thin orchestration layer over the existing regional brokerage
 * selector and the private gslot candidate queue. It discovers real producers,
 * manufacturers, cooperatives, and responsible sellers that operate their own
 * sales service. IGDC remains an intermediary: it never becomes seller of
 * record, never holds inventory, never processes checkout, and never assumes
 * delivery, return, refund, or after-sales responsibility.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const SlotStore = require("./global-slot-console-supabase");
const MarketSaleScope = require("./market-sale-scope.v1");
const RegionalSelector = require("../regional-brokerage-autoselector");
const MarketSignals = require("./commerce-market-signal-intelligence.v1");
const PolicyDiscussion = require("./commerce-policy-discussion.v1");
const ProductRanking = require("./commerce-product-ranking.v1");
const ProductReserve = require("./commerce-product-research-reserve.v1");
const PSOMRankCompare = require("./commerce-product-psom-rank-compare.v1");
const ProductDetailQuality = require("./commerce-product-detail-quality.v1");
const CommercialLanding = require("./commerce-commercial-landing-guard.v1");
const CommerceHardRisk = require("./commerce-hard-risk.v1");
const FrontIntakeSafety = require("./commerce-candidate-intake.v1").administratorFrontSafety;
const ProductPipeline = require("./commerce-product-pipeline-state.v1");
const AdminPlacementGuard = require("./commerce-admin-placement-guard.v1");
const OriginalProductEvidence = require("./igdc-original-product-url-evidence-20261013-all-safe.json");
const ReleaseDispatch = require("./commerce-release-dispatch.v1");
const SupplierSourceGuard = require("./commerce-supplier-source-guard.v1");
const FreeSupplierSearch = require("./commerce-country-free-supplier-search.v1");
const AutoResearchPolicy = require("./commerce-country-auto-research-policy.v1");
const ProductSellerOriginGuard = require("./commerce-product-seller-origin-guard.v1");
const CountryLogistics = require("./commerce-country-logistics-evidence.v1");
const InternationalSafety = require("./commerce-international-distribution-safety.v1");

const VERSION = "commerce-country-automation-v3.40.0-country-scoped-reserve-quality-guard";
// Deployment verification marker only. Do not change persisted job schema VERSION.
const PATCH_REVISION = "igdc-auto-20261122-commercial-scope-stability-v1";
const POLICY_PREFIX = "igdc_country_automation_";
const RESEARCH_JOB_PREFIX = "igdc_supplier_research_job_";
const RESEARCH_JOB_SCHEMA = "igdc-country-supplier-research-job.v1";
const MANUAL_SUPPLIER_PREFIX = "igdc_manual_supplier_registry_";
const MANUAL_SUPPLIER_SCHEMA = "igdc-country-manual-supplier-registry.v1";
const PRODUCT_JOB_PREFIX = "igdc_product_research_job_";
const PRODUCT_JOB_SCHEMA = "igdc-country-product-reference-research-job.v1";
const PRODUCT_RUNTIME_PREFIX = "igdc_product_research_runtime_";
const PRODUCT_RUNTIME_SCHEMA = "igdc-country-product-reference-research-runtime.v1";
const PRODUCT_CHUNK_PREFIX = "igdc_product_research_chunk_";
const PRODUCT_CHUNK_SCHEMA = "igdc-country-product-reference-research-chunk.v1";
const PRODUCT_CHUNK_SIZE = 50;
const PRODUCT_CHUNK_READ_CONCURRENCY = 4;
const SOURCE_REF = "commerce-country-supplier-discovery";
const PRODUCT_SOURCE_REF = "country-product-ranking-review";
// gslot_candidates.status has a restrictive CHECK unrelated to the product
// workflow's slotDecision/review/queueControl vocabulary. Never write those
// business states (hold, removed, suppressed, research_pending) into status.
// A row's existing DB value has already passed the CHECK. New private rows use
// approval_pending, the standard private-candidate insertion status.
function checkedCandidateStatus(existing){
  const previous=text(existing&&existing.status),value=lower(previous);
  // Normalize only the legacy PRIVATE workflow statuses. Do not downgrade
  // published, approved, active or other nonprivate DB lifecycle states.
  if(!previous||["research_pending","hold","rejected","removed","suppressed"].includes(value))return "approval_pending";
  return previous;
}
const DEFAULT_MODEL = "gpt-4o-mini";
// Global operating standard: two supplier-discovery eligibility cycles per 7 days (84 hours).
// The hourly scheduler remains the dispatcher; this is NOT a promise of automatic product publication.
const DEFAULT_INTERVAL_DAYS = 3.5;
const DEFAULT_MAX_CANDIDATES = 20;
const DEFAULT_SCOPES_PER_RUN = 12;
const MAX_SCOPES_PER_RUN = 24;
const PRODUCT_PORTFOLIO_LIMIT = 20000; // Current research cycle/identity-checkpoint safety; NOT a cumulative research or front pool cap.
const PRODUCT_STATUS_PAGE_LIMIT = 200;
const PRODUCT_STAGE_BATCH = 10;
const PRODUCT_STAGE_CONCURRENCY = 2;
const PRODUCT_PARTIAL_STAGE_BATCH = 10;
const PRODUCT_PARTIAL_STAGE_CONCURRENCY = 2;
const PRODUCT_SECTION_CAPACITY = 400;
const PRODUCT_AI_ENRICH_BATCH = 12;
const MAINTENANCE_STATE_ID = "igdc_global_product_maintenance_state_v2";
const MAINTENANCE_STATE_SCHEMA = "igdc-global-product-maintenance-state.v2";
const MAINTENANCE_QUEUE_SCHEMA = "igdc-global-product-maintenance-replacement.v1";
const MAINTENANCE_QUEUE_HUB = "global-product-maintenance-replacement";
const MAINTENANCE_QUEUE_PREFIX = "igdc_product_maintenance_replacement_";
// Small durable batches fit the scheduled-function execution budget.
const MAINTENANCE_CHECK_BATCH = 4;
const MAINTENANCE_QUEUE_READ_LIMIT = 1000;
const MAINTENANCE_PUBLISH_INTERVAL_MS = 24 * 60 * 60 * 1000;
const PRODUCT_SECTION_KEYS = Object.freeze([
  "home|home_1", "home|home_2", "home|home_7", "home|home_3", "home|home_4", "home|home_5", "home|home_6",
  "home|home_right_top", "home|home_right_middle", "home|home_right_bottom",
  "distribution|distribution-recommend", "distribution|distribution-trending",
  "distribution|distribution-sponsor", "distribution|distribution-special", "distribution|distribution-footwear", "distribution|distribution-new", "distribution|distribution-others", "distribution|distribution-extra", "distribution|distribution-misc",
  "distribution|distribution-right", "network|network-right", "social|rightPanel", "tour|tour"
]);
const AI_AUTO_BALANCE_GROUPS = ProductRanking.AI_AUTO_BALANCE_GROUPS || Object.freeze({
  homeMain: Object.freeze(["home|home_1", "home|home_2", "home|home_7", "home|home_3", "home|home_4", "home|home_5"]),
  homeRight: Object.freeze(["home|home_right_top", "home|home_right_middle", "home|home_right_bottom"]),
  distributionMain: Object.freeze([
    "distribution|distribution-recommend", "distribution|distribution-sponsor",
    "distribution|distribution-trending", "distribution|distribution-special", "distribution|distribution-footwear", "distribution|distribution-new", "distribution|distribution-others"
  ])
});
const AFFILIATE_SETTLEMENT_STAGES = Object.freeze(["connection_required", "referral_verified", "online_affiliate_active", "formal_partner"]);
const AFFILIATE_STAGE_PRIORITY = Object.freeze({ connection_required: 0, referral_verified: 1, online_affiliate_active: 2, formal_partner: 3 });
const TOUR_RIGHT_RESEARCH_PHRASES = Object.freeze({
  ko: Object.freeze([
    "공식 호텔 리조트 크루즈 여행 투어 관광 티켓 렌터카 예약",
    "공식 캠핑 등산 아웃도어 골프 스포츠 용품 온라인 구매",
    "공식 맛집 레스토랑 카페 다이닝 예약 메뉴"
  ]),
  en: Object.freeze([
    "official hotel resort cruise travel tour attraction ticket car rental booking",
    "official camping hiking outdoor golf sports gear online store",
    "official local restaurant cafe dining reservation menu"
  ]),
  ja: Object.freeze([
    "公式 ホテル リゾート クルーズ 旅行 ツアー 観光 チケット レンタカー 予約",
    "公式 キャンプ 登山 アウトドア ゴルフ スポーツ用品 オンライン購入",
    "公式 レストラン カフェ ダイニング 予約 メニュー"
  ]),
  "zh-hans": Object.freeze([
    "官方 酒店 度假村 邮轮 旅游 景点 门票 租车 预订",
    "官方 露营 徒步 户外 高尔夫 体育用品 在线购买",
    "官方 餐厅 咖啡馆 餐饮 预订 菜单"
  ]),
  "zh-hant": Object.freeze([
    "官方 飯店 度假村 郵輪 旅遊 景點 門票 租車 預訂",
    "官方 露營 健行 戶外 高爾夫 運動用品 線上購買",
    "官方 餐廳 咖啡館 餐飲 預訂 菜單"
  ]),
  es: Object.freeze([
    "oficial hotel resort crucero viaje tour atracción entradas alquiler coche reserva",
    "oficial camping senderismo aire libre golf artículos deportivos tienda online",
    "oficial restaurante cafetería gastronomía reserva menú"
  ]),
  pt: Object.freeze([
    "oficial hotel resort cruzeiro viagem tour atração ingresso aluguel carro reserva",
    "oficial camping trilha outdoor golfe artigos esportivos loja online",
    "oficial restaurante café gastronomia reserva menu"
  ]),
  fr: Object.freeze([
    "officiel hôtel resort croisière voyage visite attraction billet location voiture réservation",
    "officiel camping randonnée plein air golf articles de sport boutique en ligne",
    "officiel restaurant café gastronomie réservation menu"
  ]),
  de: Object.freeze([
    "offiziell hotel resort kreuzfahrt reise tour attraktion ticket mietwagen buchung",
    "offiziell camping wandern outdoor golf sportartikel online shop",
    "offiziell restaurant café gastronomie reservierung speisekarte"
  ])
});
const PRIVATE_REVIEW_SOFT_BLOCKERS = Object.freeze(new Set(["inspection_incomplete", "not_ready_for_admin_review"]));
const PRIVATE_REVIEW_UNASSIGNED_BLOCKERS = Object.freeze(new Set(["missing_https_product_image", "generic_or_unresolved_product_name"]));
const PRIVATE_REVIEW_HARD_STATUSES = Object.freeze(new Set(["http_404", "non_html", "blocked", "unavailable"]));
const SUPPLIER_RAW_LIMIT = 800;
const SUPPLIER_INSPECTION_LIMIT = 300;
const SUPPLIER_REVIEW_LIMIT = 300;
const TRUST_POLICY = Object.freeze({
  schema: "igdc-responsible-supplier-trust-policy.v1",
  principle: "trust_before_revenue",
  minimumTrustScore: 82,
  rankingOrder: ["approval_ready", "hard_trust_gate", "trust_score", "commercial_potential_tiebreaker"],
  hardEvidence: ["official_business", "responsible_entity", "direct_sales", "supplier_payment", "secure_transport", "shipping_policy", "return_policy", "refund_policy", "customer_support", "contact_channel", "legal_identity"],
  performanceEvidence: ["legal_verification", "contract_verification", "delivery_performance", "return_refund_performance", "support_performance"],
  revenueRule: "Commercial potential may break ties only after the trust gate; it can never promote a failed supplier.",
  automaticPublicPromotion: false,
  automaticProductImport: false,
  revalidation: { required: true, triggers: ["delivery_delay", "return_or_refund_failure", "support_failure", "identity_change", "site_unavailable", "policy_change", "repeated_complaints"] }
});
let REGISTRY_CACHE = null;
let BUNDLED_COUNTRY_REGISTRY = null;
let BUNDLED_SUBDIVISION_REGISTRY = null;
try { BUNDLED_COUNTRY_REGISTRY = require("../data/country-region-registry.v1.json"); } catch (_error) {}
try { BUNDLED_SUBDIVISION_REGISTRY = require("../data/country-subdivision-registry.v1.json"); } catch (_error) {}

function text(value) { return value == null ? "" : String(value).replace(/\u0000/g, "").trim(); }
function lower(value) { return text(value).toLowerCase().replace(/[\s.]+/g, "_"); }
function plain(value) { return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
function array(value) { return Array.isArray(value) ? value : []; }
function bool(value) {
  if (value === true) return true;
  if (value === false || value == null) return false;
  return ["1", "true", "yes", "on", "enabled", "auto"].includes(lower(value));
}
function clamp(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}
// Preserve exact 3.5-day cadence while retaining whole-day choices for custom schedules.
function normalizeIntervalDays(value) {
  const days = clamp(value, 1, 30, DEFAULT_INTERVAL_DAYS);
  return Math.abs(days - DEFAULT_INTERVAL_DAYS) < 0.001 ? DEFAULT_INTERVAL_DAYS : Math.round(days);
}
function iso() { return new Date().toISOString(); }
function sha256(value) { return crypto.createHash("sha256").update(String(value || "")).digest("hex"); }
// Local deterministic country/region research rotation. This controller must
// not reference the selector's private (non-exported) stableOffset helper.
function stableOffset(value,size) {
  let hash=0; for(const ch of String(value||""))hash=((hash<<5)-hash+ch.charCodeAt(0))|0;
  return size?Math.abs(hash)%size:0;
}
function normalizeCountry(value) { return MarketSaleScope.normalizeCountry(value); }
function normalizeRegion(value, country) { return MarketSaleScope.normalizeRegion(value, country); }
function safeUrl(value) {
  try {
    const url = new URL(text(value));
    if (url.protocol !== "https:" || url.username || url.password || url.port) return "";
    const host = url.hostname.toLowerCase();
    if (!host || host === "localhost" || host.endsWith(".local") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return "";
    url.hash = "";
    return url.toString();
  } catch (_error) { return ""; }
}
function affiliateSettlementStage(value) { const stage = lower(value); return AFFILIATE_SETTLEMENT_STAGES.includes(stage) ? stage : "connection_required"; }
function affiliateSettlementPriority(value) { return Number(AFFILIATE_STAGE_PRIORITY[affiliateSettlementStage(value)] || 0); }
function settlementHttpsUrl(value) { const url = safeUrl(value); return /^https:\/\//i.test(url) ? url : ""; }
function normalizeAffiliateSettlement(input, options) {
  const raw = plain(input), opts = plain(options), existing = plain(opts.existing), stage = affiliateSettlementStage(raw.stage || existing.stage);
  const counterparty = text(raw.counterparty || raw.providerName || existing.counterparty || existing.providerName);
  const trackingUrl = settlementHttpsUrl(raw.trackingUrl || raw.destinationUrl || existing.trackingUrl || existing.destinationUrl);
  const programId = text(raw.programId || existing.programId);
  const contractId = text(raw.contractId || existing.contractId || (stage === "formal_partner" ? programId : ""));
  const settlementMode = lower(raw.settlementMode || existing.settlementMode);
  const commissionRateRaw = raw.commissionRate != null ? Number(raw.commissionRate) : Number(existing.commissionRate);
  const payoutRaw = raw.payoutPerTransaction != null ? Number(raw.payoutPerTransaction) : Number(existing.payoutPerTransaction);
  const payoutBasisVerified = raw.payoutBasisVerified === true || (raw.payoutBasisVerified == null && existing.payoutBasisVerified === true);
  const trackingVerified = raw.trackingVerified === true || (raw.trackingVerified == null && existing.trackingVerified === true);
  const officialDestination = raw.officialDestination === true || (raw.officialDestination == null && existing.officialDestination === true);
  const contractVerified = raw.contractVerified === true || (raw.contractVerified == null && existing.contractVerified === true);
  const stageRank = affiliateSettlementPriority(stage);
  const baseEvidence = !!counterparty && !!trackingUrl && !!settlementMode && payoutBasisVerified && trackingVerified && officialDestination;
  const referralReady = stage === "referral_verified" && baseEvidence;
  const onlineReady = stage === "online_affiliate_active" && baseEvidence && !!programId;
  const partnerReady = stage === "formal_partner" && baseEvidence && !!(contractId || programId) && contractVerified;
  const settlementReady = referralReady || onlineReady || partnerReady;
  if (opts.validate === true && stage !== "connection_required" && !settlementReady) {
    const missing = [];
    if (!counterparty) missing.push("제휴사·정산 상대");
    if (!trackingUrl) missing.push("HTTPS 제휴 추적 URL");
    if (!settlementMode) missing.push("정산 기준");
    if (!payoutBasisVerified) missing.push("공식 지급 조건 확인");
    if (!trackingVerified) missing.push("성과 추적 확인");
    if (!officialDestination) missing.push("공식 판매처 목적지 확인");
    if (["online_affiliate_active","formal_partner"].includes(stage) && !programId && !contractId) missing.push("프로그램·계약 ID");
    if (stage === "formal_partner" && !contractVerified) missing.push("정식 계약·승인 증빙");
    const error = new Error("제휴·정산 단계를 활성화하려면 다음 항목이 필요합니다: " + missing.join(", ")); error.statusCode = 409; throw error;
  }
  return {
    schema: "igdc-affiliate-settlement-control.v1", stage, stageRank, counterparty: counterparty || null, providerName: counterparty || null,
    trackingUrl: trackingUrl || null, destinationUrl: trackingUrl || null, programId: programId || null, contractId: contractId || null, settlementMode: settlementMode || null,
    commissionRate: Number.isFinite(commissionRateRaw) && commissionRateRaw >= 0 && commissionRateRaw <= 1 ? commissionRateRaw : null,
    payoutPerTransaction: Number.isFinite(payoutRaw) && payoutRaw >= 0 ? payoutRaw : null, currency: text(raw.currency || existing.currency).toUpperCase() || null, payoutSchedule: text(raw.payoutSchedule || existing.payoutSchedule) || null,
    payoutBasisVerified, trackingVerified, officialDestination, contractVerified, operatorApproved: opts.operatorApproved === true || existing.operatorApproved === true,
    administratorSelected: opts.administratorSelected === true || existing.administratorSelected === true, administratorPriority: stageRank > 0, settlementReady,
    payableRevenueRightVerified: settlementReady, settlementState: partnerReady ? "formal_partner_settlement_ready" : onlineReady ? "online_affiliate_settlement_ready" : referralReady ? "referral_settlement_ready" : "affiliate_connection_required",
    settlementExecution: false, payoutAccountStoredHere: false, updatedAt: iso(), updatedBy: text(opts.actorId) || text(existing.updatedBy) || "administrator"
  };
}
function productAffiliateSettlement(rowInput) { return normalizeAffiliateSettlement(plain(rowInput).affiliateSettlement, { existing: plain(plain(rowInput).affiliateSettlement) }); }

function first() {
  for (const value of arguments) {
    const out = text(value);
    if (out) return out;
  }
  return "";
}
function readJson(name) {
  const files = [
    path.join(process.cwd(), "data", name),
    path.join(__dirname, "..", "..", "..", "data", name),
    path.join(__dirname, "..", "data", name)
  ];
  for (const file of files) {
    try {
      if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (_error) {}
  }
  return null;
}
function registry() {
  if (REGISTRY_CACHE) return REGISTRY_CACHE;
  const countryDoc = (BUNDLED_COUNTRY_REGISTRY && typeof BUNDLED_COUNTRY_REGISTRY === "object" ? BUNDLED_COUNTRY_REGISTRY : null)
    || readJson("country-region-registry.v1.json") || { regions: [], countries: [] };
  const subdivisionDoc = (BUNDLED_SUBDIVISION_REGISTRY && typeof BUNDLED_SUBDIVISION_REGISTRY === "object" ? BUNDLED_SUBDIVISION_REGISTRY : null)
    || readJson("country-subdivision-registry.v1.json") || { countries: [] };
  const subdivisionMap = new Map();
  for (const row of array(subdivisionDoc.countries)) {
    const country = normalizeCountry(row && row.countryCode);
    if (!country) continue;
    subdivisionMap.set(country, array(row.subdivisions).map((item) => ({
      code: normalizeRegion(item && item.code, country),
      isoCode: text(item && item.isoCode),
      nameKo: first(item && item.nameKo, item && item.nameEn, item && item.code),
      nameEn: first(item && item.nameEn, item && item.nameKo, item && item.code),
      type: first(item && item.type, row && row.subdivisionType)
    })).filter((item) => item.code));
  }
  const countries = array(countryDoc.countries)
    .filter((row) => normalizeCountry(row && row.code) && normalizeCountry(row && row.code) !== "KP")
    .map((row) => Object.assign({}, row, {
      code: normalizeCountry(row.code),
      subdivisions: subdivisionMap.get(normalizeCountry(row.code)) || []
    }));
  REGISTRY_CACHE = {
    schema: text(countryDoc.schema), version: text(countryDoc.version), policy: plain(countryDoc.policy),
    regions: array(countryDoc.regions), countries, subdivisionMap
  };
  return REGISTRY_CACHE;
}
function countryRow(code) { return registry().countries.find((row) => row.code === normalizeCountry(code)) || null; }
function regionRow(id) { return registry().regions.find((row) => text(row.id) === text(id)) || null; }

function settingId(scopeType, input) {
  const type = lower(scopeType);
  if (type === "master") return POLICY_PREFIX + "master";
  if (type === "region") return POLICY_PREFIX + "region_" + lower(input.regionGroup).replace(/[^a-z0-9_-]/g, "");
  const country = normalizeCountry(input.countryCode);
  if (type === "country") return POLICY_PREFIX + "country_" + country.toLowerCase();
  if (type === "subdivision") {
    const region = normalizeRegion(input.subdivisionCode || input.regionCode, country);
    return POLICY_PREFIX + "subdivision_" + country.toLowerCase() + "_" + lower(region).replace(/[^a-z0-9_-]/g, "");
  }
  return "";
}
function mode(value, fallback) {
  const out = lower(value);
  return ["inherit", "auto", "manual", "off", "selected"].includes(out) ? out : (fallback || "inherit");
}
function sanitizeSetting(input) {
  const raw = plain(input);
  const scopeType = lower(raw.scopeType);
  if (!["master", "region", "country", "subdivision"].includes(scopeType)) {
    const error = new Error("자동화 범위 종류가 올바르지 않습니다."); error.statusCode = 400; throw error;
  }
  const countryCode = normalizeCountry(raw.countryCode);
  const regionGroup = text(raw.regionGroup);
  const subdivisionCode = countryCode ? normalizeRegion(raw.subdivisionCode || raw.regionCode, countryCode) : "";
  if (scopeType === "region" && !regionRow(regionGroup)) { const error = new Error("권역을 찾을 수 없습니다."); error.statusCode = 400; throw error; }
  if ((scopeType === "country" || scopeType === "subdivision") && (!countryCode || countryCode === "KP" || !countryRow(countryCode))) { const error = new Error("지원되는 국가를 찾을 수 없습니다."); error.statusCode = 400; throw error; }
  if (scopeType === "subdivision" && !subdivisionCode) { const error = new Error("주·성·지역 코드가 필요합니다."); error.statusCode = 400; throw error; }
  if (scopeType === "subdivision") {
    const country = countryRow(countryCode);
    const valid = country && array(country.subdivisions).some((item) => item.code === subdivisionCode);
    if (!valid) { const error = new Error("선택 국가의 공식 주·성·지역 코드를 찾을 수 없습니다."); error.statusCode = 400; throw error; }
  }
  const settingMode = mode(raw.mode, scopeType === "master" ? "off" : "inherit");
  if (settingMode === "selected" && scopeType !== "master") {
    const error = new Error("선택 국가 운영 모드는 전 세계 예약 자동화에서만 사용할 수 있습니다."); error.statusCode = 400; throw error;
  }
  const selectedCountryCodes = scopeType === "master" && settingMode === "selected" ? validatedAutomationCountries(raw.selectedCountryCodes) : [];
  if (settingMode === "selected" && !selectedCountryCodes.length) {
    const error = new Error("예약 자동화 대상 국가를 최소 1개 선택해 주세요."); error.statusCode = 400; throw error;
  }
  return {
    scopeType, regionGroup: scopeType === "region" ? regionGroup : (countryRow(countryCode) && countryRow(countryCode).regionGroup) || null,
    countryCode: countryCode || null, subdivisionCode: subdivisionCode || null,
    mode: settingMode, enabled: settingMode !== "off",
    // Only the master can constrain the hourly scheduler to one selected scope.
    selectedCountryCode: scopeType === "master" && settingMode === "manual" ? normalizeCountry(raw.selectedCountryCode) || null : null,
    selectedSubdivisionCode: scopeType === "master" && settingMode === "manual" ? text(raw.selectedSubdivisionCode || "NATIONWIDE").toUpperCase() : null,
    selectedCountryCodes,
    intervalDays: normalizeIntervalDays(raw.intervalDays),
    expandSubdivisions: raw.expandSubdivisions === true,
    maxCandidates: Math.round(clamp(raw.maxCandidates, 1, 50, DEFAULT_MAX_CANDIDATES)),
    // The operator directive is a search hint, not a trust/safety override.
    researchDirective: ["country", "subdivision"].includes(scopeType) ? text(raw.researchDirective).slice(0, 1200) : ""
  };
}
function validatedAutomationCountries(input) {
  if (!Array.isArray(input) || input.length > registry().countries.length) {
    const error = new Error("자동화 국가 선택 목록이 올바르지 않습니다."); error.statusCode = 400; throw error;
  }
  const out = [], seen = new Set();
  for (const raw of input) {
    if (typeof raw !== "string" || !/^[A-Za-z]{2}$/.test(raw.trim())) {
      const error = new Error("자동화 대상 국가 코드는 두 글자 ISO 코드여야 합니다."); error.statusCode = 400; throw error;
    }
    const code = raw.trim().toUpperCase(), country = countryRow(code);
    if (!country || country.enabled === false || code === "KP") {
      const error = new Error("지원하지 않는 자동화 국가 코드입니다: " + code); error.statusCode = 400; throw error;
    }
    if (!seen.has(code)) { seen.add(code); out.push(code); }
  }
  return out;
}
function rowToSetting(row) {
  const rule = plain(row && row.rule);
  return {
    id: text(row && row.id), scopeType: lower(rule.scopeType), regionGroup: text(rule.regionGroup) || null,
    countryCode: normalizeCountry(rule.countryCode || row && row.scope_country) || null,
    subdivisionCode: normalizeRegion(rule.subdivisionCode || row && row.scope_region, rule.countryCode || row && row.scope_country) || null,
    mode: mode(rule.mode, row && row.enabled === false ? "off" : "inherit"), enabled: row && row.enabled !== false,
    selectedCountryCode: lower(rule.scopeType)==="master" ? normalizeCountry(rule.selectedCountryCode) || null : null,
    selectedSubdivisionCode: lower(rule.scopeType)==="master" ? text(rule.selectedSubdivisionCode || "NATIONWIDE").toUpperCase() : null,
    selectedCountryCodes: lower(rule.scopeType)==="master" ? array(rule.selectedCountryCodes).filter((code)=>countryRow(code)).map(normalizeCountry) : [],
    intervalDays: normalizeIntervalDays(rule.intervalDays),
    expandSubdivisions: rule.expandSubdivisions === true, maxCandidates: Math.round(clamp(rule.maxCandidates, 1, 50, DEFAULT_MAX_CANDIDATES)),
    researchDirective: ["country", "subdivision"].includes(lower(rule.scopeType)) ? text(rule.researchDirective).slice(0, 1200) : "",
    lastRunAt: text(rule.lastRunAt) || null, lastRunSummary: plain(rule.lastRunSummary),
    // Attempt time rotates retry priority; durable time allows product research
    // on actually saved supplier rows without falsely marking a partial run complete.
    lastAttemptAt: text(rule.lastAttemptAt) || null,
    lastAttemptSummary: plain(rule.lastAttemptSummary),
    lastDurableSupplierAt: text(rule.lastDurableSupplierAt) || null,
    updatedAt: text(row && row.updated_at) || null
  };
}
async function policyRows() {
  // The policy table also stores supplier/product research jobs. Product jobs can
  // grow to several MB, so a catalog/config read must never scan their rule JSON.
  // Read only the small country-commerce-control setting rows.
  const rows = await SlotStore.select("gslot_policies", "select=id,name,scope_hub,scope_country,scope_region,enabled,rule,updated_at,updated_by&scope_hub=eq.country-commerce-control&order=updated_at.desc&limit=1000");
  return array(rows).filter((row) => text(row && row.id).startsWith(POLICY_PREFIX));
}
async function configState() {
  let rows = [], storageAvailable = true, storageError = null;
  try { rows = await policyRows(); } catch (error) { storageAvailable = false; storageError = text(error && error.message); }
  const settings = rows.map(rowToSetting);
  const map = new Map(settings.map((row) => [row.id, row]));
  const masterId = settingId("master", {});
  const master = map.get(masterId) || { id: masterId, scopeType: "master", mode: "off", enabled: false, intervalDays: DEFAULT_INTERVAL_DAYS, expandSubdivisions: false, maxCandidates: DEFAULT_MAX_CANDIDATES, lastRunAt: null, lastRunSummary: {} };
  return { storageAvailable, storageError, rows, settings, map, master };
}
function specificSetting(state, type, input) { return state.map.get(settingId(type, input)) || null; }
function effectiveSetting(state, countryCode, subdivisionCode) {
  const country = countryRow(countryCode);
  if (!country) return { mode: "off", reason: "unsupported_country" };
  const region = specificSetting(state, "region", { regionGroup: country.regionGroup });
  const countrySetting = specificSetting(state, "country", { countryCode: country.code });
  const subdivision = subdivisionCode ? specificSetting(state, "subdivision", { countryCode: country.code, subdivisionCode }) : null;
  const chain = [subdivision, countrySetting, region, state.master].filter(Boolean);
  let selected = null;
  for (const item of chain) { if (item.mode && item.mode !== "inherit") { selected = item; break; } }
  selected = selected || state.master;
  const activeChain = chain.filter((item) => item && item.mode && item.mode !== "inherit");
  // The dedicated automation whitelist is a temporary scheduling overlay.
  // It never rewrites a country's original mode, evidence, or placement ledger.
  // Keep explicit subdivision OFF rules in force for expanded countries.
  const inSelectedMode = state.master.mode === "selected";
  const inGlobalMode = state.master.mode === "auto";
  const selectedForAutomation = inSelectedMode && array(state.master.selectedCountryCodes).includes(country.code);
  // Global and selected reservations share ONE country-local research pipeline.
  // Administrator research never depends on a visitor IP being resolvable.
  // An explicit operator OFF at the region, country or subdivision remains a
  // genuine pause. Its saved settings are not reset by global-start.
  const explicitlyPaused = [subdivision,countrySetting,region].some(item => item && item.mode === "off");
  const overlayMode = (inSelectedMode || inGlobalMode)
    ? ((inSelectedMode && !selectedForAutomation) || explicitlyPaused ? "off" : "auto") : null;
  const intervalSource = activeChain.find((item) => item && item.intervalDays) || state.master;
  const candidateSource = activeChain.find((item) => item && item.maxCandidates) || state.master;
  // Research directives follow the selected geographic scope, even if its mode is "inherit".
  const directiveSource = chain.find((item) => item && ["country", "subdivision"].includes(item.scopeType) && text(item.researchDirective));
  return {
    mode: overlayMode || selected.mode || "off", enabled: overlayMode ? overlayMode === "auto" : selected.mode === "auto", sourceId: inSelectedMode || inGlobalMode ? state.master.id : selected.id,
    automationPausedByAdministrator: explicitlyPaused, adminResearchIndependentOfIp: true,
    intervalDays: intervalSource.intervalDays || DEFAULT_INTERVAL_DAYS,
    maxCandidates: candidateSource.maxCandidates || DEFAULT_MAX_CANDIDATES,
    researchDirective: directiveSource ? text(directiveSource.researchDirective).slice(0, 1200) : "",
    expandSubdivisions: !!(countrySetting && countrySetting.expandSubdivisions),
    lastRunAt: (subdivision || countrySetting || {}).lastRunAt || null,
    lastAttemptAt: (subdivision || countrySetting || {}).lastAttemptAt || null,
    lastAttemptSummary: plain((subdivision || countrySetting || {}).lastAttemptSummary),
    lastDurableSupplierAt: (subdivision || countrySetting || {}).lastDurableSupplierAt || null,
    lastRunSummary: (subdivision || countrySetting || {}).lastRunSummary || {},
    chain: chain.map((item) => ({ id: item.id, mode: item.mode }))
  };
}
async function saveSetting(actorId, input) {
  const setting = sanitizeSetting(input);
  const id = settingId(setting.scopeType, setting);
  const existingRows = await policyRows();
  const existing = existingRows.find((row) => text(row.id) === id);
  const oldRule = plain(existing && existing.rule);
  const rule = Object.assign({}, oldRule, setting, { schema: VERSION, updatedBy: text(actorId) || "administrator", updatedAt: iso() });
  // Preserve the last explicit selected-country list while switching the master
  // to global/pause.  It is NOT active outside selected mode and is never
  // silently reactivated, but operators do not lose their 92-country choices.
  if (setting.scopeType === "master" && setting.mode !== "selected" && Array.isArray(oldRule.selectedCountryCodes)) {
    rule.selectedCountryCodes = validatedAutomationCountries(oldRule.selectedCountryCodes);
  }
  const labels = {
    master: "전체 국가 책임 공급업체 발굴 자동화", region: "권역 책임 공급업체 발굴 자동화", country: "국가 책임 공급업체 발굴 자동화", subdivision: "주·성·지역 책임 공급업체 발굴 자동화"
  };
  const row = {
    id, name: labels[setting.scopeType], scope_hub: "country-commerce-control",
    scope_country: setting.countryCode, scope_region: setting.scopeType === "subdivision" ? setting.subdivisionCode : null,
    enabled: setting.mode !== "off", rule, updated_at: iso(), updated_by: text(actorId) || "administrator"
  };
  if (!existing) row.created_at = iso();
  const saved = await SlotStore.insert("gslot_policies", row, "resolution=merge-duplicates,return=representation");
  return rowToSetting(array(saved)[0] || row);
}

function operatingStatus(stateInput) {
  const state = stateInput || { master: { mode: "off" }, map: new Map(), settings: [] };
  const masterMode = state.master && state.master.mode || "off";
  const profile = masterMode === "auto" ? "global_auto" : masterMode === "off" ? "global_pause" : masterMode === "selected" ? "selected_auto" : "country_auto";
  let autoCountries = 0;
  if (masterMode === "auto") {
    for (const country of registry().countries) {
      if (effectiveSetting(state, country.code, "").mode === "auto") autoCountries += 1;
    }
  } else if(masterMode === "manual" && countryRow(state.master.selectedCountryCode)) {
    const selected=countryRow(state.master.selectedCountryCode);
    autoCountries=selected.enabled!==false && effectiveSetting(state,selected.code,state.master.selectedSubdivisionCode||"").mode==="auto" ? 1 : 0;
  } else if(masterMode === "selected") autoCountries = array(state.master.selectedCountryCodes).filter(code => {
    const row=countryRow(code);
    return row && row.enabled!==false && effectiveSetting(state,code,"").mode==="auto";
  }).length;
  return {
    profile,
    masterMode,
    supportedCountryCount: registry().countries.length,
    autoCountryCount: autoCountries,
    schedule: "hourly-due-check",
    registryCountryParity: registry().countries.length,
    selectedAutoOnlyWhenSelectedMode: true,
    administratorResearchIgnoresVisitorIp: true,
    scopesPerSchedulerRun: Math.round(clamp(process.env.IGDC_COUNTRY_AUTOMATION_SCOPES_PER_RUN, 1, MAX_SCOPES_PER_RUN, DEFAULT_SCOPES_PER_RUN)),
    childOverrides: state.settings.filter((row) => row && row.scopeType !== "master" && row.mode && row.mode !== "inherit").length,
    selectedCountryCodes: masterMode === "selected" ? array(state.master.selectedCountryCodes) : []
  };
}

async function resetScopedOverrides(actorId, rowsInput) {
  const actor = text(actorId) || "administrator";
  const rows = array(rowsInput);
  const now = iso();
  const updates = [];
  for (const row of rows) {
    const setting = rowToSetting(row);
    if (!setting.id || setting.scopeType === "master") continue;
    const oldRule = plain(row && row.rule);
    const rule = Object.assign({}, oldRule, {
      mode: "inherit",
      enabled: true,
      schema: VERSION,
      updatedBy: actor,
      updatedAt: now
    });
    updates.push({
      id: setting.id,
      name: text(row && row.name) || "국가·권역 자동화 범위 설정",
      scope_hub: "country-commerce-control",
      scope_country: row && row.scope_country || setting.countryCode,
      scope_region: row && row.scope_region || (setting.scopeType === "subdivision" ? setting.subdivisionCode : null),
      enabled: true,
      rule,
      updated_at: now,
      updated_by: actor,
      created_at: text(row && row.created_at) || now
    });
  }
  if (updates.length) await SlotStore.insert("gslot_policies", updates, "resolution=merge-duplicates,return=minimal");
  return updates.length;
}

async function applyOperatingPreset(actorId, presetInput, scopeInput) {
  const preset = lower(presetInput);
  if (!["global_auto", "global_pause", "country_auto", "country_pause", "selected_countries_auto", "selected_countries_pause"].includes(preset)) {
    const error = new Error("지원하지 않는 운영 전환 설정입니다."); error.statusCode = 400; throw error;
  }
  if (preset === "selected_countries_auto" || preset === "selected_countries_pause") {
    const selected = validatedAutomationCountries(plain(scopeInput).countryCodes);
    if (!selected.length) { const error = new Error("자동화할 국가를 체크해 주세요."); error.statusCode = 400; throw error; }
    const before = await configState();
    if (!before.storageAvailable) { const error = new Error("자동화 설정 원장을 읽을 수 없어 변경을 중지했습니다."); error.statusCode = 503; throw error; }
    const previous = before.master.mode === "selected" ? validatedAutomationCountries(array(before.master.selectedCountryCodes)) : [];
    if (preset === "selected_countries_pause" && before.master.mode !== "selected") {
      const error = new Error("현재 선택 국가 예약 운영 상태가 아닙니다. 먼저 상단에서 대상 국가 자동화를 시작해 주세요."); error.statusCode = 409; throw error;
    }
    const removed = new Set(selected);
    const next = preset === "selected_countries_auto"
      ? Array.from(new Set(previous.concat(selected)))
      : previous.filter(code => !removed.has(code));
    await saveSetting(actorId, { scopeType: "master", mode: next.length ? "selected" : "off", selectedCountryCodes: next, intervalDays: before.master.intervalDays || DEFAULT_INTERVAL_DAYS, maxCandidates: before.master.maxCandidates || DEFAULT_MAX_CANDIDATES });
    const after = await configState();
    return { ok: true, reportType: "igdc-selected-country-scheduled-automation", version: VERSION, preset,
      requestedCountries: selected, activeCountries: array(after.master.selectedCountryCodes),
      operatingStatus: operatingStatus(after), existingCountryAndRegionSettingsPreserved: true,
      reservationOnly: true, automaticProductPublication: false, manualDecisionPrecedence: true };
  }
  if (preset === "country_auto" || preset === "country_pause") {
    const input=plain(scopeInput), country=normalizeCountry(input.countryCode||input.country), info=countryRow(country);
    if(!info||country==="KP"){const error=new Error("선택한 지원 국가가 올바르지 않습니다.");error.statusCode=400;throw error;}
    const region=normalizeRegion(input.subdivisionCode||input.regionCode||"NATIONWIDE",country)||"NATIONWIDE";
    if(region!=="NATIONWIDE"&&!array(info.subdivisions).some(item=>item.code===region)){
      const error=new Error("선택 국가의 공식 지역 코드가 아닙니다.");error.statusCode=400;throw error;
    }
    const stateBefore=await configState();
    // A country-only start is exclusive by design, not a global start.
    if(preset==="country_auto") {
      const scopeType=region==="NATIONWIDE"?"country":"subdivision";
      await saveSetting(actorId,{scopeType,countryCode:country,subdivisionCode:region,mode:"auto",intervalDays:DEFAULT_INTERVAL_DAYS,maxCandidates:DEFAULT_MAX_CANDIDATES});
      await saveSetting(actorId,{scopeType:"master",mode:"manual",selectedCountryCode:country,selectedSubdivisionCode:region,intervalDays:DEFAULT_INTERVAL_DAYS,maxCandidates:DEFAULT_MAX_CANDIDATES});
    }else{
      if(stateBefore.master.mode==="manual"&&stateBefore.master.selectedCountryCode===country){
        await saveSetting(actorId,{scopeType:"master",mode:"off",intervalDays:DEFAULT_INTERVAL_DAYS,maxCandidates:DEFAULT_MAX_CANDIDATES});
      }else{
        await saveSetting(actorId,{scopeType:region==="NATIONWIDE"?"country":"subdivision",countryCode:country,subdivisionCode:region,mode:"off",intervalDays:DEFAULT_INTERVAL_DAYS,maxCandidates:DEFAULT_MAX_CANDIDATES});
      }
    }
    const after=await configState();
    return{ok:true,reportType:"igdc-country-automation-operating-preset",version:VERSION,preset,scope:{country,region},operatingStatus:operatingStatus(after),reservationOnly:true,automaticProductPublication:false,manualDecisionPrecedence:true};
  }
  // Do not turn a failed policy read into a destructive reset.  Global mode
  // overlays the same country-local automation engine onto all enabled registry
  // countries; it never overwrites regional/country/subdivision settings.
  const before = await configState();
  if (!before.storageAvailable) {
    const error = new Error("국가별 설정 저장 공간을 확인하지 못해 전 세계 운영 전환을 중지했습니다.");
    error.statusCode = 503; throw error;
  }
  const clearedOverrides = 0;
  const masterMode = preset === "global_auto" ? "auto" : "off";
  await saveSetting(actorId, { scopeType: "master", mode: masterMode,
    intervalDays: before.master.intervalDays || DEFAULT_INTERVAL_DAYS,
    maxCandidates: before.master.maxCandidates || DEFAULT_MAX_CANDIDATES });
  const state = await configState();
  return {
    ok: true,
    reportType: "igdc-country-automation-operating-preset",
    version: VERSION,
    appliedAt: iso(),
    appliedBy: text(actorId) || "administrator",
    preset,
    clearedScopedOverrides: clearedOverrides,
    preservedScopedOverrides: state.settings.filter(row=>row.scopeType!=="master").length,
    selectedCountryListPreservedButInactiveOutsideSelectedMode: true,
    registryCountryCount: registry().countries.length,
    operatingStatus: operatingStatus(state),
    safeguards: {
      supportedCountriesOnly: true,
      excludedCountryCodes: ["KP"],
      administratorAutomationIgnoresVisitorIp: true,
      fullCountryRegistryEligibleForAutomation: registry().countries.length,
      privateSupplierQueueOnly: true,
      productAutomaticImport: false,
      publicAutomaticPublication: false,
      paymentAutomaticExecution: false,
      countryManagerOverridesCanBeAddedLater: true,
      existingScopedOverridesPreserved: true,
      adminAutomationIndependentOfVisitorIp: true,
      pausePreservesScopedSettings: true
    }
  };
}

function itemUrl(item) { return safeUrl(first(item && item.supplierOfficialUrl, item && item.supplierProfile && item.supplierProfile.officialUrl, item && item.url, item && item.href, item && item.link && item.link.url)); }
function itemTitle(item) { return first(item && item.supplierProfile && item.supplierProfile.name, item && item.title, item && item.name, item && item.label); }
function itemImage(item) { return safeUrl(first(item && item.image, item && item.thumb, item && item.thumbnail, item && item.imageUrl)); }
function hostOf(url) { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch (_error) { return ""; } }
function evidenceProjection(item) {
  const evidence = plain(item && item.brokerageVerification);
  const profile = plain(item && item.supplierProfile);
  const sourcePayload = plain(item && item.payload);
  const officialUrl = itemUrl(item);
  const detectedCountry = normalizeCountry(first(profile.detectedCountry, item && item.distributionMarketCountry, item && item.sellerMarketCountry));
  const targetCountry = normalizeCountry(first(profile.targetCountry, item && item.targetCountry));
  return {
    entityKind: "responsible_supplier",
    supplierType: text(profile.type || evidence.supplierType) || "unclassified",
    official: evidence.official === true || item && item.officialSource === true,
    responsibleEntity: evidence.responsibleEntity === true,
    directSales: evidence.directSales === true || profile.directSales === true,
    payment: evidence.payment === true || profile.handlesPayment === true || item && item.paymentAvailable === true,
    secureTransport: evidence.secureTransport === true || /^https:\/\//i.test(officialUrl),
    securePaymentSignal: evidence.securePaymentSignal === true,
    shipping: evidence.shipping === true || profile.handlesShipping === true || item && item.shippingAvailable === true,
    tracking: evidence.tracking === true || profile.offersTracking === true || item && item.shippingTrackingAvailable === true,
    deliveryCommitment: evidence.deliveryCommitment === true || profile.statesDeliveryCommitment === true || item && item.deliveryCommitmentAvailable === true,
    returns: evidence.returns === true || profile.handlesReturns === true || item && item.returnPolicyAvailable === true,
    refund: evidence.refund === true || profile.handlesRefunds === true || item && item.refundPolicyAvailable === true,
    exchange: evidence.exchange === true,
    service: evidence.service === true || profile.handlesCustomerSupport === true || item && item.customerServiceAvailable === true,
    contactChannel: evidence.contactChannel === true,
    warranty: evidence.warranty === true || profile.offersWarrantyOrAfterSales === true,
    legalIdentity: evidence.legalIdentity === true,
    termsPrivacy: evidence.termsPrivacy === true,
    marketplace: evidence.marketplace === true || evidence.majorPlatform === true,
    countryMatch: !!targetCountry && !!detectedCountry && targetCountry === detectedCountry,
    sourceTrust: Number(item && item.sourceTrust || evidence.provisionalTrustScore / 100 || 0),
    policyPagesInspected: Math.max(0, Number(evidence.policyPagesInspected || 0)),
    affiliatePotential: evidence.affiliatePotential === true || profile.affiliatePotential === true || item && item.affiliateEligible === true,
    catalogBreadth: evidence.catalogBreadth === true || profile.catalogBreadthSignal === true,
    productCatalogImportAllowed: item && item.productCatalogImportAllowed === true,
    legalVerificationComplete: evidence.legalVerificationComplete === true,
    contractVerificationComplete: evidence.contractVerificationComplete === true,
    deliveryPerformanceVerified: evidence.deliveryPerformanceVerified === true,
    returnRefundPerformanceVerified: evidence.returnRefundPerformanceVerified === true,
    supportPerformanceVerified: evidence.supportPerformanceVerified === true,
    supplierResearchEligible: evidence.supplierResearchEligible === true,
    supplierReviewEligible: evidence.supplierReviewEligible === true,
    researchStatus: text(evidence.researchStatus) || null,
    researchError: text(evidence.researchError) || null,
    researchMissingEvidence: array(evidence.researchMissingEvidence),
    supplyLane: first(sourcePayload.supplyLane, evidence.supplyLane) || "general",
    discoverySource: first(sourcePayload.source, item && item.source, item && item.provider) || null,
    officialDirectoryUrl: first(sourcePayload.directoryUrl) || null,
    automatedInspection: evidence.automated === true,
    targetCountry,
    publicDirectoryCorroborated: evidence.publicDirectoryCorroborated === true,
    publicCountryScopeCorroborated: evidence.publicCountryScopeCorroborated === true,
    publicShippingPolicyVerified: evidence.publicShippingPolicyVerified === true,
    publicReturnRefundPolicyVerified: evidence.publicReturnRefundPolicyVerified === true,
    publicCustomerSupportVerified: evidence.publicCustomerSupportVerified === true,
    publicPolicyChecks: plain(evidence.publicPolicyChecks),
    countryLogistics:plain(evidence.countryLogistics),inspectedUrl:text(evidence.inspectedUrl)||null,
    inspectedAt:text(evidence.inspectedAt)||null,
    sellerAddressCountryClaim:text(plain(evidence.countryLogistics).sellerAddressCountryClaim)||null
  };
}
function trustTier(score, hardGatePassed, approvalReady) {
  if (approvalReady && score >= 92) return "certified_top";
  if (approvalReady) return "certified";
  if (hardGatePassed && score >= 90) return "provisional_high";
  if (hardGatePassed && score >= TRUST_POLICY.minimumTrustScore) return "provisional_qualified";
  if (score >= 65) return "review_required";
  return "insufficient_evidence";
}
const AI_TRUST_SCALE = Object.freeze({
  schema: "igdc-ai-supplier-trust-ranking.v1",
  scale: "1_to_10",
  thresholds: {
    "10": "95~100",
    "9": "90~94",
    "8": "82~89",
    "7": "75~81",
    "6": "65~74",
    "5": "55~64",
    "4": "45~54",
    "3": "35~44",
    "2": "20~34",
    "1": "0~19"
  },
  meaning: {
    "10": "최우선 실사 추천",
    "9": "우선 실사 추천",
    "8": "실사 진행 후보",
    "7": "증빙 보완 후 재검토",
    "6": "주의 검토",
    "5": "보류 권고",
    "4": "강한 보류",
    "3": "제외 검토",
    "2": "제외 권고",
    "1": "위험·부적격"
  },
  rule: "AI는 확인된 증빙 범위 안에서만 점수·등급·추천을 낮출 수 있으며, 필수 신뢰 게이트를 우회하거나 자동 승인할 수 없습니다."
});
const RECOMMENDATION_LEVEL = Object.freeze({exclude:1,hold:2,evidence_required:3,verification_candidate:4,priority_verification:5});
function clampList(value, limit, itemLimit) {
  const out = [];
  for (const item of array(value)) {
    const row = text(item).replace(/\s+/g, " ").slice(0, itemLimit || 180);
    if (row && !out.includes(row)) out.push(row);
    if (out.length >= (limit || 5)) break;
  }
  return out;
}
function trustRating10(score) {
  const n = Math.max(0, Math.min(100, Number(score) || 0));
  if (n >= 95) return 10;
  if (n >= 90) return 9;
  if (n >= 82) return 8;
  if (n >= 75) return 7;
  if (n >= 65) return 6;
  if (n >= 55) return 5;
  if (n >= 45) return 4;
  if (n >= 35) return 3;
  if (n >= 20) return 2;
  return 1;
}
function policyRecommendation(assessment) {
  // A reported danger signal requires administrator review, not automatic deletion.
  if (array(assessment && assessment.confirmedRiskSignals).length) return "hold";
  const score = Number(assessment && (assessment.trustScore || assessment.score) || 0);
  if (assessment && assessment.approvalReady === true && score >= 92) return "priority_verification";
  if (assessment && assessment.hardGatePassed === true && score >= 90) return "priority_verification";
  if (assessment && assessment.hardGatePassed === true) return "verification_candidate";
  if (score >= 65) return "evidence_required";
  if (score >= 45) return "hold";
  return "exclude";
}
function recommendationLabel(code) {
  return ({
    priority_verification:"우선 실사 추천",
    verification_candidate:"실사 진행 후보",
    evidence_required:"증빙 보완 후 재검토",
    hold:"보류 권고",
    exclude:"제외 권고"
  })[text(code)] || "보류 권고";
}
function conservativeRecommendation(policyCode, aiCode) {
  const policy = RECOMMENDATION_LEVEL[policyCode] ? policyCode : "hold";
  const requested = RECOMMENDATION_LEVEL[aiCode] ? aiCode : policy;
  return RECOMMENDATION_LEVEL[requested] <= RECOMMENDATION_LEVEL[policy] ? requested : policy;
}
function evidenceLabel(code) {
  return ({
    official_business:"공식 사업체", responsible_entity:"판매 책임 주체", direct_sales:"직접 판매",
    supplier_payment:"판매업체 결제", secure_transport:"HTTPS 보안", shipping_policy:"배송 정책",
    return_policy:"반품 정책", refund_policy:"환불 정책", customer_support:"고객지원",
    contact_channel:"연락 채널", legal_identity:"법적 신원", legal_verification:"법인 실사",
    contract_verification:"중개 계약", delivery_performance:"배송 이행 실적",
    return_refund_performance:"반품·환불 처리 실적", support_performance:"고객지원 처리 실적",
    major_marketplace_or_aggregator:"대형 마켓플레이스·집합몰"
  })[text(code)] || text(code);
}
function fallbackAiNarrative(assessment, evidence) {
  const ev = plain(evidence);
  const missing = array(assessment && assessment.missingEvidence).map(evidenceLabel);
  const performance = array(assessment && assessment.performanceMissing).map(evidenceLabel);
  const strengths = [];
  const verified = [
    [ev.official, "공식 사업체 페이지"], [ev.responsibleEntity, "판매 책임 주체"], [ev.directSales, "직접 판매"],
    [ev.payment, "판매업체 결제"], [ev.shipping, "배송 정책"], [ev.returns, "반품 정책"],
    [ev.refund, "환불 정책"], [ev.service, "고객지원"], [ev.contactChannel, "연락 채널"],
    [ev.legalIdentity, "법적 신원"], [ev.tracking, "배송 추적"], [ev.deliveryCommitment, "배송 예정 기준"],
    [ev.warranty, "보증·AS 기준"]
  ];
  for (const row of verified) { if (row[0] === true) strengths.push(row[1]); if (strengths.length >= 5) break; }
  if (assessment && assessment.approvalReady === true && strengths.length < 5) strengths.push("운영 실적 검증 완료");
  const riskSignals = array(assessment && assessment.confirmedRiskSignals);
  const riskWarning = riskSignals.length ? ["사기·위조 관련 위험 표시: " + riskSignals.slice(0, 3).join(", ")] : [];
  const concerns = riskWarning.concat(missing, performance).slice(0, 5);
  const nextChecks = riskSignals.length ? ["위험 표시의 원본 증거·판매 주체·상품 진위를 관리자 확인 후 해제"] : (performance.length ? performance : (missing.length ? missing : ["정기 재검증 일정과 공개 조건 최종 확인"]));
  return {
    summary: text(assessment && assessment.reason).slice(0, 300),
    strengths: strengths.length ? strengths : ["확인된 강점 증빙 없음"],
    concerns,
    nextChecks: nextChecks.slice(0, 5)
  };
}
function deterministicAssessment(items) {
  return items.map((item, index) => {
    const ev = evidenceProjection(item);
    // Check explicit structured risk flags only; never infer fraud from geography or language.
    const confirmedRiskSignals = CommerceHardRisk.collect(item);
    const weighted =
      (ev.official ? 5 : 0) + (ev.responsibleEntity ? 12 : 0) + (ev.directSales ? 10 : 0) +
      (ev.payment ? 8 : 0) + (ev.secureTransport ? 5 : 0) + (ev.shipping ? 8 : 0) +
      (ev.tracking ? 4 : 0) + (ev.deliveryCommitment ? 4 : 0) + (ev.returns ? 8 : 0) +
      (ev.refund ? 8 : 0) + (ev.service ? 8 : 0) + (ev.contactChannel ? 5 : 0) +
      (ev.legalIdentity ? 7 : 0) + (ev.termsPrivacy ? 4 : 0) + (ev.warranty ? 3 : 0) +
      (ev.countryMatch ? 2 : 0) + Math.min(1, Math.max(0, ev.sourceTrust));
    const trustScore = Math.max(0, Math.min(100, Math.round(weighted - (ev.marketplace ? 100 : 0))));
    const required = {
      official_business: ev.official,
      responsible_entity: ev.responsibleEntity,
      direct_sales: ev.directSales,
      supplier_payment: ev.payment,
      secure_transport: ev.secureTransport,
      shipping_policy: ev.shipping,
      return_policy: ev.returns,
      refund_policy: ev.refund,
      customer_support: ev.service,
      contact_channel: ev.contactChannel,
      legal_identity: ev.legalIdentity
    };
    const missingEvidence = Object.entries(required).filter(([, value]) => value !== true).map(([name]) => name);
    // The crawler checks publicly accessible pages and any independently
    // discovered directory link. It does NOT request merchant paperwork and
    // does not claim that an unchecked fraud history is clean. A merchant's
    // self-written slogans are never enough for new overseas qualification.
    if (ev.automatedInspection && ev.targetCountry && ev.targetCountry !== "KR") {
      for (const [code, verified] of [
        ["public_directory_seller_crosscheck", ev.publicDirectoryCorroborated],
        ["fetched_shipping_policy", ev.publicShippingPolicyVerified],
        ["fetched_return_refund_policy", ev.publicReturnRefundPolicyVerified],
        ["fetched_customer_support_policy", ev.publicCustomerSupportVerified]
      ]) if (!verified) missingEvidence.push(code);
      if (!ev.publicCountryScopeCorroborated) missingEvidence.push("seller_target_country_not_corroborated");
    }
    if (ev.marketplace) missingEvidence.unshift("major_marketplace_or_aggregator");
    const hardGatePassed = !confirmedRiskSignals.length && !ev.marketplace && missingEvidence.length === 0 && trustScore >= TRUST_POLICY.minimumTrustScore;
    const performanceMissing = [
      ["legal_verification", ev.legalVerificationComplete],
      ["contract_verification", ev.contractVerificationComplete],
      ["delivery_performance", ev.deliveryPerformanceVerified],
      ["return_refund_performance", ev.returnRefundPerformanceVerified],
      ["support_performance", ev.supportPerformanceVerified]
    ].filter(([, value]) => value !== true).map(([name]) => name);
    const performanceGatePassed = performanceMissing.length === 0;
    const approvalReady = hardGatePassed && performanceGatePassed;
    const commercialScore = Math.max(0, Math.min(100, Math.round(
      (ev.affiliatePotential ? 45 : 0) + (ev.catalogBreadth ? 25 : 0) + (ev.directSales ? 10 : 0) +
      (["regional_distributor", "manufacturer", "producer", "cooperative"].includes(ev.supplierType) ? 10 : 0) +
      (ev.policyPagesInspected >= 2 ? 5 : 0) + (ev.warranty ? 5 : 0)
    )));
    const privateDiscovery = item && item.igdcPrivateReviewOnly === true;
    const tier = trustTier(trustScore, hardGatePassed, approvalReady);
    const decision = approvalReady && !privateDiscovery ? "candidate" : "hold";
    let reason;
    if (confirmedRiskSignals.length) reason = "사기·위조 등 위험 표시가 있어 관리자 확인 전 비공개 보류합니다: " + confirmedRiskSignals.slice(0, 5).join(", ");
    else if (ev.marketplace) reason = "대형 마켓플레이스·중개 집합몰은 책임 공급업체 직접거래 후보에서 제외합니다.";
    else if (!hardGatePassed) reason = "필수 신뢰 증빙이 부족하여 비공개 보류합니다: " + missingEvidence.join(", ");
    else if (!performanceGatePassed) reason = "공개 정책 신뢰 게이트는 통과했지만 법인·계약·배송·반품환불·고객지원 실적 검증 전이므로 비공개 보류합니다.";
    else if (privateDiscovery) reason = "신뢰 검증을 통과한 책임 공급업체 후보이나 관리자 인증과 상품별 선별 전에는 비공개 보류합니다.";
    else reason = "책임 공급업체 신뢰 게이트와 운영 실적 검증을 통과했습니다.";
    const baseAssessment = {
      index, decision, score: trustScore, trustScore, commercialScore, trustTier: tier,
      hardGatePassed, performanceGatePassed, approvalReady,
      confirmedRiskSignals, missingEvidence, performanceMissing, reason
    };
    const recommendation = policyRecommendation(baseAssessment);
    const narrative = fallbackAiNarrative(baseAssessment, ev);
    return Object.assign(baseAssessment, {
      rating10: trustRating10(trustScore), recommendation,
      recommendationLabel: recommendationLabel(recommendation),
      assessmentConfidence: Math.max(25, Math.min(95, Math.round(35 + ev.policyPagesInspected * 8 + (hardGatePassed ? 18 : 0) + (approvalReady ? 15 : 0) - missingEvidence.length * 3))),
      assessmentMode: "deterministic_fallback",
      aiSummary: narrative.summary, strengths: narrative.strengths, concerns: narrative.concerns, nextChecks: narrative.nextChecks
    });
  });
}
function parseOpenAiJson(raw) {
  const value = text(raw);
  if (!value) return null;
  try { return JSON.parse(value); } catch (_error) {}
  const start = value.indexOf("{"); const end = value.lastIndexOf("}");
  if (start >= 0 && end > start) { try { return JSON.parse(value.slice(start, end + 1)); } catch (_error) {} }
  return null;
}
async function openAiAssessment(items, scope, timeoutMs) {
  // Evidence-based supplier scoring is always local and unbilled. Mere
  // presence of OPENAI_API_KEY never consents to cost. Explicit one-time
  // administrator assistance is handled by the separate, authenticated
  // commerce-country-ai-supplier-assist module and persisted credit guard.
  return {provider:"local_evidence_rules",model:null,
    assessments:deterministicAssessment(items),error:null};
}
async function manualPinnedIds(country, region) {
  const query = [
    "select=candidate_id,country_code,region_code,manual_pinned,state,publication_status",
    "country_code=eq." + encodeURIComponent(country), "manual_pinned=eq.true", "limit=2000"
  ];
  const rows = await SlotStore.select("gslot_slot_assignments", query.join("&"));
  const wanted = normalizeRegion(region, country);
  return new Set(array(rows).filter((row) => {
    const rowRegion = normalizeRegion(row && row.region_code || "NATIONWIDE", country) || "NATIONWIDE";
    return !wanted || wanted === "NATIONWIDE" || rowRegion === wanted || rowRegion === "NATIONWIDE";
  }).map((row) => text(row && row.candidate_id)).filter(Boolean));
}
async function candidateRowsByIds(ids) {
  const out = new Map();
  const values = Array.from(ids || []).filter(Boolean).slice(0, 500);
  for (let i = 0; i < values.length; i += 40) {
    const batch = values.slice(i, i + 40);
    if (!batch.length) continue;
    const rows = await SlotStore.select("gslot_candidates", "select=id,official_url,status,source_ref,source_payload&id=in.(" + batch.map((id) => encodeURIComponent(id)).join(",") + ")&limit=100");
    for (const row of array(rows)) out.set(text(row && row.id), row);
  }
  return out;
}
// A seller may legitimately serve multiple countries. A manual or partner
// registration in market A must not suppress market B's supplier discovery.
// Unknown/missing market evidence is never treated as proof of a match.
function nonAiSupplierCandidateMatchesScope(row, scope) {
  const payload = plain(row && row.source_payload), automation = plain(payload.aiAutomation),
    profile = plain(payload.supplierProfile), market = plain(payload.marketScope),
    supply = plain(payload.countrySupply);
  const references = [
    [payload.targetCountry, payload.targetRegion],
    [automation.country, automation.region],
    [profile.targetCountry, profile.targetRegion],
    [market.marketCountry, market.marketRegion],
    [supply.country || supply.countryCode, supply.region || supply.regionCode]
  ];
  const declared = references.filter(([rawCountry]) => !!text(rawCountry));
  if (!declared.length) return false;
  // Conflicting country evidence inside one legacy record is not safe to
  // interpret as belonging to either market. Leave it for manual review.
  return declared.every(([rawCountry, rawRegion]) => {
    const country = normalizeCountry(rawCountry);
    if (!country || country !== scope.country) return false;
    const region = normalizeRegion(rawRegion || 'NATIONWIDE', country) || 'NATIONWIDE';
    return region === scope.region || (scope.region !== 'NATIONWIDE' && region === 'NATIONWIDE');
  });
}
async function existingNonAiCandidateByUrl(url, scope) {
  if (!url) return null;
  // A common marketplace or distributor may have valid entries in numerous
  // countries. Page the URL matches, compare the target market and NEVER
  // use an entry from another market as a dedup/blocking decision.
  const pageSize=200;
  for(let offset=0;offset<3000;offset+=pageSize){
    const rows=array(await SlotStore.select('gslot_candidates',
      'select=id,status,source_ref,official_url,source_payload&official_url=eq.'+encodeURIComponent(url)+
      '&order=id.asc&limit='+pageSize+'&offset='+offset));
    const same=rows.find(row=>text(row&&row.source_ref)!==SOURCE_REF&&nonAiSupplierCandidateMatchesScope(row,scope));
    if(same)return same;
    if(rows.length<pageSize)return null;
  }
  throw Object.assign(new Error('supplier_same_url_scope_lookup_incomplete'),{statusCode:503});
}
async function persistCandidate(item, assessment, scope, actorId, manualIds, manualRows) {
  const url = itemUrl(item); const title = itemTitle(item); if (!url || !title) return { status: "skipped", reason: "supplier_title_or_https_url_missing" };
  if(SupplierSourceGuard.reason(url))return{status:"skipped",reason:"not_a_supplier_site:"+SupplierSourceGuard.reason(url)};
  const deterministicId = "country_supplier_" + sha256(scope.country + "|" + scope.region + "|" + url).slice(0, 24);
  if (manualIds.has(deterministicId)) return { status: "manual_preserved", candidateId: deterministicId };
  for (const row of manualRows.values()) { if (safeUrl(row && row.official_url) === url) return { status: "manual_preserved", candidateId: text(row.id) }; }
  const existingManual = await existingNonAiCandidateByUrl(url, scope);
  if (existingManual) return { status: "existing_non_ai_preserved", candidateId: text(existingManual.id) };
  const now = iso(); const privateDiscovery = item && item.igdcPrivateReviewOnly === true;
  const profile = Object.assign({}, plain(item && item.supplierProfile), {
    name: title, officialUrl: url, targetCountry: scope.country, targetRegion: scope.region,
    trustRank: Number(assessment.rank || 0) || null, trustScore: Number(assessment.trustScore || assessment.score || 0),
    trustTier: text(assessment.trustTier) || "insufficient_evidence",
    hardTrustGatePassed: assessment.hardGatePassed === true, approvalReady: assessment.approvalReady === true,
    adminVerificationRequired: true, performanceVerificationRequired: true, productCatalogImportAllowed: false
  });
  const intermediaryContract = Object.assign({
    schema: "igdc-distribution-service-intermediary.v1",
    igdcRole: "distribution_service_intermediary",
    supplierIntroducedToUser: true,
    transactionAtSupplier: true,
    sellerOfRecord: false,
    merchantOfRecord: false,
    inventoryCustody: false,
    checkoutOnIgdc: false,
    paymentProcessing: false,
    fulfillment: false,
    deliveryResponsibility: false,
    returnsHandling: false,
    refundResponsibility: false,
    afterSalesService: false,
    supplierResponsibilities: ["sale", "payment", "delivery", "returns", "refund", "customer_support", "after_sales_service"],
    legalEffectDependsOnTermsAndActualOperations: true
  }, plain(item && item.intermediaryContract));
  const supplierTrust = {
    schema: TRUST_POLICY.schema,
    principle: TRUST_POLICY.principle,
    rank: Number(assessment.rank || 0) || null,
    trustScore: Number(assessment.trustScore || assessment.score || 0),
    commercialScore: Number(assessment.commercialScore || 0),
    trustTier: text(assessment.trustTier) || "insufficient_evidence",
    confirmedRiskSignals: array(assessment.confirmedRiskSignals),
    rating10: Number(assessment.rating10 || trustRating10(assessment.trustScore || assessment.score)),
    recommendation: text(assessment.recommendation) || policyRecommendation(assessment),
    recommendationLabel: text(assessment.recommendationLabel) || recommendationLabel(assessment.recommendation),
    assessmentConfidence: Number(assessment.assessmentConfidence || 0),
    assessmentMode: text(assessment.assessmentMode) || "deterministic_fallback",
    aiSummary: text(assessment.aiSummary), strengths: clampList(assessment.strengths, 5, 180),
    concerns: clampList(assessment.concerns, 5, 180), nextChecks: clampList(assessment.nextChecks, 5, 180),
    hardGatePassed: assessment.hardGatePassed === true,
    performanceGatePassed: assessment.performanceGatePassed === true,
    approvalReady: assessment.approvalReady === true,
    missingEvidence: array(assessment.missingEvidence),
    performanceMissing: array(assessment.performanceMissing),
    revenueTieBreakOnly: true,
    automaticProductImport: false,
    automaticPublicPromotion: false,
    assessedAt: now
  };
  const payload = Object.assign({}, item, {
    id: deterministicId, entityKind: "responsible_supplier", title, url, supplierOfficialUrl: url, supplierProfile: profile, supplierTrust,
    targetCountry: scope.country, targetRegion: scope.region,
    countryLogistics:Object.assign({},CountryLogistics.assess(scope.country,[],url),plain(item&&item.brokerageVerification&&item.brokerageVerification.countryLogistics)),
    productCatalogImportAllowed: false, productReferenceSelectionRequired: true,
    intermediaryContract,
    commerceCandidate: Object.assign({}, plain(item && item.commerceCandidate), {
      sourceTier: "responsible_supplier_intermediary",
      origin: privateDiscovery ? "ai-country-supplier-private-discovery" : "ai-country-supplier-automation",
      submittedBy: text(actorId) || "scheduled-automation",
      privateDiscoveryOnly: privateDiscovery,
      destinationHub: "distribution",
      directTransactionAtSupplier: true
    }),
    commerceReview: Object.assign({}, plain(item && item.commerceReview), {
      status: "pending", assignmentState: "draft", aiAutomation: true,
      supplierVerificationRequired: true,
      trustGateRequired: true,
      hardTrustGatePassed: assessment.hardGatePassed === true,
      operatingPerformanceVerificationRequired: true,
      approvalReady: assessment.approvalReady === true,
      productSelectionRequiredAfterSupplierApproval: true,
      publicProductPublication: false
    }),
    aiAutomation: {
      schema: VERSION, country: scope.country, region: scope.region, provider: assessment.provider, model: assessment.model,
      rank: Number(assessment.rank || 0) || null,
      decision: assessment.decision, score: assessment.trustScore || assessment.score, trustScore: assessment.trustScore || assessment.score,
      commercialScore: assessment.commercialScore || 0, trustTier: assessment.trustTier || "insufficient_evidence",
      confirmedRiskSignals: array(assessment.confirmedRiskSignals),
      rating10: Number(assessment.rating10 || trustRating10(assessment.trustScore || assessment.score)),
      recommendation: text(assessment.recommendation) || policyRecommendation(assessment),
      recommendationLabel: text(assessment.recommendationLabel) || recommendationLabel(assessment.recommendation),
      assessmentConfidence: Number(assessment.assessmentConfidence || 0), assessmentMode: text(assessment.assessmentMode) || "deterministic_fallback",
      aiSummary: text(assessment.aiSummary), strengths: clampList(assessment.strengths, 5, 180),
      concerns: clampList(assessment.concerns, 5, 180), nextChecks: clampList(assessment.nextChecks, 5, 180),
      hardGatePassed: assessment.hardGatePassed === true, approvalReady: assessment.approvalReady === true,
      reason: assessment.reason, generatedAt: now,
      entityKind: "supplier", collectionStage: "responsible_supplier_private_discovery",
      publicPublication: false, productImport: false, checkout: false, paymentExecution: false
    }
  });
  const existing = array(await SlotStore.select("gslot_candidates", "select=id,status,source_ref,source_payload,created_at&limit=1&id=eq." + encodeURIComponent(deterministicId)))[0];
  if (existing && text(existing.source_ref) !== SOURCE_REF) return { status: "existing_non_ai_preserved", candidateId: deterministicId };
  if (existing && !nonAiSupplierCandidateMatchesScope(existing, scope)) return {
    status: "supplier_market_scope_conflict_preserved", candidateId: null,
    reason: "existing_supplier_scope_mismatch"
  };
  const operatorDecision = text(existing && existing.source_payload && existing.source_payload.aiAutomation && existing.source_payload.aiAutomation.operatorDecision);
  if (existing && operatorDecision) return { status: "operator_state_preserved", candidateId: deterministicId, currentStatus: text(existing.status), operatorDecision };
  if (existing && !["approval_pending", "hold"].includes(lower(existing.status))) return { status: "operator_state_preserved", candidateId: deterministicId, currentStatus: text(existing.status) };
  const row = {
    id: deterministicId, kind: "supplier", title, official_url: url,
    status: checkedCandidateStatus(existing), source_ref: SOURCE_REF,
    thumbnail_url: itemImage(item) || null,
    description: first(item && item.description, item && item.summary).slice(0, 2000) || null,
    owner_note: "신뢰 우선 책임 공급업체 소개 후보입니다. IGDC는 중개망이며 판매·결제·배송·반품·환불·AS 책임을 인수하지 않습니다. 법인·계약·배송 실적·반품환불 처리·고객지원 실적을 인증하고, 해당 업체 상품도 별도 선별하기 전에는 공개하지 않습니다.",
    source_payload: payload, updated_at: now
  };
  if (existing) {
    await SlotStore.update("gslot_candidates", "id=eq." + encodeURIComponent(deterministicId), row);
    return { status: assessment.decision === "candidate" ? "updated_candidate" : "updated_hold", candidateId: deterministicId };
  }
  row.created_at = now;
  await SlotStore.insert("gslot_candidates", row, "return=representation");
  return { status: assessment.decision === "candidate" ? "created_candidate" : "created_hold", candidateId: deterministicId };
}

async function persistCandidateBatch(entriesInput, scope, actorId, manualIds, manualRows) {
  const entries = array(entriesInput);
  const results = new Array(entries.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(4, entries.length));
  async function worker() {
    while (true) {
      const index = cursor++;
      if (index >= entries.length) return;
      const entry = plain(entries[index]);
      try {
        results[index] = await persistCandidate(entry.item, entry.assessment, scope, actorId, manualIds, manualRows);
      } catch (error) {
        results[index] = {
          status: "storage_error",
          candidateId: null,
          error: text(error && error.message) || "후보 저장 중 알 수 없는 오류가 발생했습니다."
        };
      }
    }
  }
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

function previewCandidateToItem(rowInput, scope) {
  const row = plain(rowInput);
  const ev = plain(row.evidence);
  const url = safeUrl(row.url);
  const title = text(row.title || row.name).slice(0, 500);
  if (!url || !title) return null;
  const supplierType = text(row.supplierType || ev.supplierType) || "unclassified";
  return {
    title,
    url,
    supplierOfficialUrl: url,
    // Preserve structured danger flags through the existing private preview-commit path.
    confirmedRiskSignals: array(row.confirmedRiskSignals),
    description: text(row.aiSummary || plain(row.aiAssessment).summary || row.reason).slice(0, 2000) || null,
    targetCountry: scope.country,
    targetRegion: scope.region,
    sourceTrust: Number(ev.sourceTrust || 0),
    igdcPrivateReviewOnly: true,
    productCatalogImportAllowed: false,
    supplierProfile: {
      name: title,
      type: supplierType,
      officialUrl: url,
      targetCountry: scope.country,
      targetRegion: scope.region,
      detectedCountry: ev.countryMatch === true ? scope.country : null,
      detectedRegion: ev.countryMatch === true ? scope.region : null,
      directSales: ev.directSales === true,
      handlesPayment: ev.payment === true,
      handlesShipping: ev.shipping === true,
      handlesReturns: ev.returns === true,
      handlesRefunds: ev.refund === true,
      handlesCustomerSupport: ev.service === true,
      offersTracking: ev.tracking === true,
      statesDeliveryCommitment: ev.deliveryCommitment === true,
      offersWarrantyOrAfterSales: ev.warranty === true,
      affiliatePotential: ev.affiliatePotential === true,
      catalogBreadthSignal: ev.catalogBreadth === true
    },
    brokerageVerification: {
      supplierType,
      official: ev.official === true,
      responsibleEntity: ev.responsibleEntity === true,
      directSales: ev.directSales === true,
      payment: ev.payment === true,
      secureTransport: ev.secureTransport !== false,
      securePaymentSignal: ev.securePaymentSignal === true,
      shipping: ev.shipping === true,
      tracking: ev.tracking === true,
      deliveryCommitment: ev.deliveryCommitment === true,
      returns: ev.returns === true,
      refund: ev.refund === true,
      exchange: ev.exchange === true,
      service: ev.service === true,
      contactChannel: ev.contactChannel === true,
      warranty: ev.warranty === true,
      legalIdentity: ev.legalIdentity === true,
      termsPrivacy: ev.termsPrivacy === true,
      marketplace: ev.marketplace === true,
      affiliatePotential: ev.affiliatePotential === true,
      catalogBreadth: ev.catalogBreadth === true,
      provisionalTrustScore: Math.max(0, Math.min(100, Number(ev.sourceTrust || 0) * 100)),
      policyPagesInspected: Math.max(0, Number(ev.policyPagesInspected || 0)),
      legalVerificationComplete: ev.legalVerificationComplete === true,
      contractVerificationComplete: ev.contractVerificationComplete === true,
      deliveryPerformanceVerified: ev.deliveryPerformanceVerified === true,
      returnRefundPerformanceVerified: ev.returnRefundPerformanceVerified === true,
      supportPerformanceVerified: ev.supportPerformanceVerified === true,
      supplierResearchEligible: true,
      supplierReviewEligible: ev.supplierReviewEligible === true,
      researchStatus: text(ev.researchStatus) || "preview_confirmed",
      researchError: text(ev.researchError) || null,
      researchMissingEvidence: array(ev.researchMissingEvidence)
    },
    previewAiAssessment: {
      sourceRunId: text(row.sourceRunId) || null,
      rating10: Number(row.rating10 || plain(row.aiAssessment).rating10 || 0),
      recommendation: text(row.recommendation || plain(row.aiAssessment).recommendation) || null,
      recommendationLabel: text(row.recommendationLabel || plain(row.aiAssessment).recommendationLabel) || null,
      confidence: Number(row.assessmentConfidence || plain(row.aiAssessment).confidence || 0),
      summary: text(row.aiSummary || plain(row.aiAssessment).summary).slice(0, 500) || null,
      strengths: clampList(row.strengths || plain(row.aiAssessment).strengths, 5, 180),
      concerns: clampList(row.concerns || plain(row.aiAssessment).concerns, 5, 180),
      nextChecks: clampList(row.nextChecks || plain(row.aiAssessment).nextChecks, 5, 180)
    }
  };
}

function previewCandidateAssessment(rowInput, item, rank) {
  const row = plain(rowInput);
  const base = deterministicAssessment([item])[0];
  const requestedScore = Number(row.trustScore != null ? row.trustScore : row.score);
  const trustScore = Number.isFinite(requestedScore) ? Math.min(base.trustScore, Math.max(0, Math.min(100, requestedScore))) : base.trustScore;
  const hardGatePassed = base.hardGatePassed === true && trustScore >= TRUST_POLICY.minimumTrustScore;
  const performanceGatePassed = base.performanceGatePassed === true;
  const approvalReady = hardGatePassed && performanceGatePassed;
  const conservative = conservativeRecommendation(policyRecommendation(Object.assign({}, base, { trustScore, score: trustScore, hardGatePassed, approvalReady })), text(row.recommendation));
  const aiRow = plain(row.aiAssessment);
  return Object.assign({}, base, {
    provider: "administrator-preview-commit",
    model: null,
    rank,
    decision: "hold",
    score: trustScore,
    trustScore,
    commercialScore: Math.min(base.commercialScore, Math.max(0, Number(row.commercialScore || 0))),
    trustTier: trustTier(trustScore, hardGatePassed, approvalReady),
    hardGatePassed,
    performanceGatePassed,
    approvalReady,
    rating10: trustRating10(trustScore),
    recommendation: conservative,
    recommendationLabel: recommendationLabel(conservative),
    assessmentConfidence: Math.min(base.assessmentConfidence, Math.max(0, Number(row.assessmentConfidence || aiRow.confidence || base.assessmentConfidence))),
    assessmentMode: "preview_commit_conservative",
    aiSummary: text(row.aiSummary || aiRow.summary || base.aiSummary).slice(0, 500),
    strengths: clampList(row.strengths || aiRow.strengths || base.strengths, 5, 180),
    concerns: clampList(row.concerns || aiRow.concerns || base.concerns, 5, 180),
    nextChecks: clampList(row.nextChecks || aiRow.nextChecks || base.nextChecks, 5, 180),
    reason: text(base.reason)
  });
}

async function commitPreviewCandidates(actorId, input) {
  const raw = plain(input);
  const country = normalizeCountry(raw.countryCode || raw.country);
  const countryInfo = countryRow(country);
  if (!countryInfo || country === "KP") {
    const error = new Error("지원되는 국가 범위가 아닙니다.");
    error.statusCode = 400;
    throw error;
  }
  const region = normalizeRegion(raw.subdivisionCode || raw.regionCode || raw.region || "NATIONWIDE", country) || "NATIONWIDE";
  if (region !== "NATIONWIDE") {
    const valid = array(countryInfo.subdivisions).some((item) => item.code === region);
    if (!valid) {
      const error = new Error("선택 국가의 공식 주·성·지역 범위가 아닙니다.");
      error.statusCode = 400;
      throw error;
    }
  }
  const sourceCandidates = array(raw.candidates).slice(0, 50);
  if (!sourceCandidates.length) {
    const error = new Error("실행할 검색 후보가 없습니다. 먼저 책임 공급업체 검색을 완료하세요.");
    error.statusCode = 400;
    throw error;
  }
  const scope = { country, region, regionGroup: countryInfo.regionGroup, countryName: countryInfo.nameKo || countryInfo.nameEn || country };
  const startedAt = iso();
  const report = {
    ok: true,
    reportType: "igdc-country-responsible-supplier-preview-commit",
    version: VERSION,
    runId: "country_commit_" + sha256(startedAt + "|" + country + "|" + region + "|" + Math.random()).slice(0, 20),
    sourceRunId: text(raw.sourceRunId) || null,
    trigger: "administrator-preview-commit",
    startedAt,
    scope,
    trustPolicy: TRUST_POLICY,
    safety: {
      privateCandidateQueueOnly: true,
      entityKind: "supplier",
      sourcePreviewRequired: true,
      trustBeforeRevenue: true,
      productImport: false,
      publicSnapshotPublication: false,
      checkout: false,
      payment: false,
      manualPinnedOverwrite: false
    },
    ai: { provider: "administrator-preview-commit", model: null, error: null, trustScale: AI_TRUST_SCALE },
    summary: {
      collected: sourceCandidates.length,
      considered: 0,
      researchCandidates: 0,
      evidenceReady: 0,
      ranked: 0,
      trustGatePassed: 0,
      approvalReady: 0,
      previewed: 0,
      created: 0,
      updated: 0,
      held: 0,
      manualPreserved: 0,
      skipped: 0,
      persistenceFailed: 0
    },
    candidates: [],
    persistenceErrors: [],
    error: null
  };
  const entries = [];
  for (let index = 0; index < sourceCandidates.length; index += 1) {
    const source = plain(sourceCandidates[index]);
    const item = previewCandidateToItem(source, scope);
    if (!item) {
      report.summary.skipped += 1;
      continue;
    }
    const assessment = previewCandidateAssessment(source, item, entries.length + 1);
    entries.push({ item, assessment, source });
  }
  report.summary.considered = entries.length;
  report.summary.researchCandidates = entries.length;
  report.summary.evidenceReady = entries.filter((entry) => plain(entry.item.brokerageVerification).supplierReviewEligible === true).length;
  report.summary.ranked = entries.length;
  report.summary.trustGatePassed = entries.filter((entry) => entry.assessment.hardGatePassed === true).length;
  report.summary.approvalReady = entries.filter((entry) => entry.assessment.approvalReady === true).length;
  const manualIds = await manualPinnedIds(country, region);
  const manualRows = await candidateRowsByIds(manualIds);
  const results = await persistCandidateBatch(entries, scope, actorId, manualIds, manualRows);
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const assessment = entry.assessment;
    const result = results[index] || { status: "storage_error", candidateId: null, error: "후보 저장 결과가 없습니다." };
    if (/created_candidate/.test(result.status)) report.summary.created += 1;
    else if (/updated_candidate/.test(result.status)) report.summary.updated += 1;
    else if (/hold/.test(result.status)) report.summary.held += 1;
    else if (/manual_preserved|existing_non_ai_preserved|operator_state_preserved/.test(result.status)) report.summary.manualPreserved += 1;
    else report.summary.skipped += 1;
    if (result.error) {
      report.summary.persistenceFailed += 1;
      report.persistenceErrors.push({ rank: index + 1, title: itemTitle(entry.item), url: itemUrl(entry.item), error: result.error });
    }
    report.candidates.push({
      rank: index + 1,
      candidateId: result.candidateId || null,
      entityKind: "supplier",
      supplierType: text(entry.item.supplierProfile && entry.item.supplierProfile.type) || "unclassified",
      title: itemTitle(entry.item),
      url: itemUrl(entry.item),
      collectionStage: "responsible_supplier_preview_commit",
      productImport: false,
      transactionAtSupplier: true,
      decision: assessment.decision,
      score: assessment.trustScore,
      trustScore: assessment.trustScore,
      commercialScore: assessment.commercialScore || 0,
      trustTier: assessment.trustTier,
      rating10: assessment.rating10,
      recommendation: assessment.recommendation,
      recommendationLabel: assessment.recommendationLabel,
      assessmentConfidence: assessment.assessmentConfidence,
      assessmentMode: assessment.assessmentMode,
      aiSummary: assessment.aiSummary,
      strengths: assessment.strengths,
      concerns: assessment.concerns,
      nextChecks: assessment.nextChecks,
      confirmedRiskSignals: array(assessment.confirmedRiskSignals),
      aiAssessment: {
        scale: "1_to_10",
        rating10: assessment.rating10,
        rank: index + 1,
        recommendation: assessment.recommendation,
        recommendationLabel: assessment.recommendationLabel,
        confidence: assessment.assessmentConfidence,
        mode: assessment.assessmentMode,
        summary: assessment.aiSummary,
        strengths: assessment.strengths,
        concerns: assessment.concerns,
        nextChecks: assessment.nextChecks
      },
      hardGatePassed: assessment.hardGatePassed === true,
      approvalReady: assessment.approvalReady === true,
      evidence: evidenceProjection(entry.item),
      missingEvidence: array(assessment.missingEvidence),
      performanceMissing: array(assessment.performanceMissing),
      reason: assessment.reason,
      persistence: result.status,
      persistenceError: result.error || null
    });
  }
  if (report.persistenceErrors.length) {
    report.ok = report.summary.created + report.summary.updated + report.summary.held + report.summary.manualPreserved > 0;
    report.storageWarning = report.summary.persistenceFailed + "개 후보 저장이 실패했습니다. 오류는 이 JSON에 보존했습니다.";
  }
  report.finishedAt = iso();
  report.durationMs = Math.max(0, Date.parse(report.finishedAt) - Date.parse(report.startedAt));
  // Incremental scheduler discoveries are NOT a completed 84-hour supplier
  // cycle. Preserve scheduler timing until the full country search finishes.
  if (!(text(actorId)==="scheduled-automation" && raw.progressivePrivateCommit===true)) {
    try {
      const state = await configState();
      const currentSetting = specificSetting(state, region === "NATIONWIDE" ? "country" : "subdivision", { countryCode: country, subdivisionCode: region });
      await updateRunState(scope, currentSetting, report, actorId);
    } catch (error) {
      report.runStateWarning = text(error && error.message);
    }
  }
  return report;
}

function mergeCandidateItems(primary, secondary, limit) {
  const out = [], seen = new Set();
  for (const item of array(primary).concat(array(secondary))) {
    const url = itemUrl(item); const title = itemTitle(item);
    if (!url || !title) continue;
    const key = url.toLowerCase(); if (seen.has(key)) continue;
    seen.add(key); out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

async function updateRunState(scope, currentSetting, report, actorId) {
  const scopeType = scope.region && scope.region !== "NATIONWIDE" ? "subdivision" : "country";
  const input = { scopeType, countryCode: scope.country, subdivisionCode: scope.region, mode: currentSetting && currentSetting.mode || "inherit", intervalDays: currentSetting && currentSetting.intervalDays || DEFAULT_INTERVAL_DAYS, maxCandidates: currentSetting && currentSetting.maxCandidates || DEFAULT_MAX_CANDIDATES, expandSubdivisions: currentSetting && currentSetting.expandSubdivisions === true, researchDirective: text(currentSetting && currentSetting.researchDirective) };
  const sanitized = sanitizeSetting(input); const id = settingId(scopeType, sanitized);
  const existingRows = await policyRows(); const existing = existingRows.find((row) => text(row.id) === id);
  const oldRule = plain(existing && existing.rule);
  const failedWrites = Number(plain(report.summary).persistenceFailed || 0);
  const completed = report.ok === true && !report.error && failedWrites === 0;
  const summary = { runId: report.runId, trigger: report.trigger, startedAt: report.startedAt, finishedAt: report.finishedAt, collected: report.summary.collected, considered: report.summary.considered, researchCandidates: report.summary.researchCandidates, evidenceReady: report.summary.evidenceReady, ranked: report.summary.ranked, created: report.summary.created, updated: report.summary.updated, held: report.summary.held, manualPreserved: report.summary.manualPreserved, persistenceFailed: failedWrites, provider: report.ai.provider, error: report.error || null, completed };
  // lastRunAt drives the 3.5-day scheduler.  Never advance that success marker
  // for a failed/partial save; otherwise unsaved findings remain hidden until
  // the next long research interval after a deploy or transient DB outage.
  const progress = { schema: VERSION, lastAttemptAt: report.finishedAt, lastAttemptSummary: summary, updatedAt: report.finishedAt, updatedBy: text(actorId) || "scheduled-automation" };
  // Distinguish a fully successful supplier refresh from a partial run that
  // nevertheless committed usable country-local supplier records. Only the
  // former satisfies the 84-hour refresh timer. The latter may still feed the
  // separate private product research/PSOM worker, which revalidates sources.
  const persistedCount = Number(report.summary.created || 0) + Number(report.summary.updated || 0) +
    Number(report.summary.held || 0) + Number(report.summary.manualPreserved || 0);
  if (persistedCount > 0) progress.lastDurableSupplierAt = report.finishedAt;
  if (completed) { progress.lastRunAt = report.finishedAt; progress.lastRunSummary = summary; }
  const rule = Object.assign({}, oldRule, sanitized, progress);
  const row = { id, name: scopeType === "country" ? "국가 책임 공급업체 발굴 자동화" : "주·성·지역 책임 공급업체 발굴 자동화", scope_hub: "country-commerce-control", scope_country: scope.country, scope_region: scopeType === "subdivision" ? scope.region : null, enabled: sanitized.mode !== "off", rule, updated_at: report.finishedAt, updated_by: text(actorId) || "scheduled-automation" };
  if (!existing) row.created_at = report.finishedAt;
  await SlotStore.insert("gslot_policies", row, "resolution=merge-duplicates,return=representation");
}

function researchScope(input) {
  const raw = plain(input); const country = normalizeCountry(raw.countryCode || raw.country); const countryInfo = countryRow(country);
  if (!countryInfo || country === "KP") { const error = new Error("지원되는 국가 범위가 아닙니다."); error.statusCode = 400; throw error; }
  const region = normalizeRegion(raw.subdivisionCode || raw.regionCode || raw.region || "NATIONWIDE", country) || "NATIONWIDE";
  if (region !== "NATIONWIDE" && !array(countryInfo.subdivisions).some((item) => item.code === region)) { const error = new Error("선택 국가의 공식 주·성·지역 범위가 아닙니다."); error.statusCode = 400; throw error; }
  return { country, region, regionGroup: countryInfo.regionGroup, countryName: countryInfo.nameKo || countryInfo.nameEn || country, scopeAuthority: lower(raw.scopeAuthority) === "administrator-selected" ? "administrator-selected" : "explicit-request", requestGeoIgnored: raw.ignoreRequestGeo === true || lower(raw.scopeAuthority) === "administrator-selected" };
}
// Human research and country scheduler must not contend for one mutable job.
// Keep the administrator's established key unchanged; the scheduled worker
// has an independent resumable checkpoint for the same geographical scope.
function researchJobId(scope, actorId) {
  const base=RESEARCH_JOB_PREFIX + lower(scope.country) + "_" + lower(scope.region || "NATIONWIDE").replace(/[^a-z0-9_-]/g, "_");
  return text(actorId)==="scheduled-automation"?base+"_scheduled":base;
}
async function researchJobRule(scope, actorId) {
  const id=researchJobId(scope,actorId);
  const query=(value)=>"select=id,name,scope_hub,scope_country,scope_region,enabled,rule,updated_at,updated_by&id=eq."+encodeURIComponent(value)+"&limit=1";
  const rows=await SlotStore.select("gslot_policies",query(id));
  const row=array(rows)[0];
  if(row)return Object.assign({},plain(row.rule));
  if(text(actorId)!=="scheduled-automation")return null;
  // One-time, non-destructive migration: resume old scheduled work without
  // taking ownership of an administrator job. The original row is retained.
  const legacy=array(await SlotStore.select("gslot_policies",query(researchJobId(scope))))[0];
  if(!legacy||text(legacy.updated_by)!=="scheduled-automation")return null;
  const historic=plain(legacy.rule);
  if(historic.schema!==RESEARCH_JOB_SCHEMA||!text(historic.jobId))return null;
  const migrated=Object.assign({},historic,{migratedFromSharedCheckpointAt:iso()});
  await saveResearchJob(migrated,"scheduled-automation");
  return migrated;
}
async function saveResearchJob(job, actorId) {
  const now = iso(); job.updatedAt = now;
  // Scheduled polling reads ONLY this bounded projection. The full checkpoint
  // may contain thousands of search tasks and several MB of inspection data.
  job.checkpointMeta={candidateCount:array(job.candidates).length,
    searchCursor:Number(job.searchCursor||0),searchTotal:array(job.searchTasks).length,
    inspectCursor:Number(job.inspectCursor||0),inspectTotal:array(job.inspectionPool).length,
    rankCursor:Number(job.rankCursor||0),rankTotal:array(job.rankQueue).length};
  const row = { id: researchJobId(job.scope,actorId), name: "국가 책임 공급업체 단계별 리서치 작업", scope_hub: text(actorId)==="scheduled-automation"?"country-supplier-scheduled-research-job":"country-supplier-research-job", scope_country: job.scope.country, scope_region: job.scope.region === "NATIONWIDE" ? null : job.scope.region, enabled: !["complete","committed","cancelled"].includes(job.status), rule: job, updated_at: now, updated_by: text(actorId) || "country-research-orchestrator" };
  if (!job.createdAt) { job.createdAt = now; row.created_at = now; }
  // A new deploy must never report a checkpoint as saved if the database did
  // not return the same country/job identity.  Keep the previous checkpoint
  // available when a write is rejected or routed to a wrong scope.
  // A full returned `rule` duplicates a potentially multi-MB checkpoint on
  // every 1-step request. Ask PostgREST for only the persisted identity.
  // This retains the existing upsert and its jobId read-after-write guard.
  const stored = await SlotStore.request(SlotStore.rest("gslot_policies",
    "select=id,scope_country,stored_job_id:rule->>jobId"), {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify([row])
  });
  const written = array(stored)[0];
  if (!written || text(written.id) !== row.id ||
      text(written.scope_country) !== job.scope.country ||
      text(written.stored_job_id) !== text(job.jobId)) {
    const error = new Error("SUPPLIER_RESEARCH_CHECKPOINT_NOT_CONFIRMED");
    error.statusCode = 503; throw error;
  }
  return job;
}
function manualSupplierRegistryId(scope) { return MANUAL_SUPPLIER_PREFIX + lower(scope.country) + "_" + lower(scope.region || "NATIONWIDE").replace(/[^a-z0-9_-]/g, "_"); }
async function manualSupplierRegistry(scope) {
  const id=manualSupplierRegistryId(scope),rows=await SlotStore.select("gslot_policies","select=id,rule,updated_at,updated_by&id=eq."+encodeURIComponent(id)+"&limit=1"),row=array(rows)[0],rule=plain(row&&row.rule);
  return {schema:MANUAL_SUPPLIER_SCHEMA,version:VERSION,scope,suppliers:array(rule.suppliers),updatedAt:row&&row.updated_at||rule.updatedAt||null,updatedBy:row&&row.updated_by||rule.updatedBy||null};
}
async function saveManualSupplierRegistry(scope,registry,actorId){
  const now=iso(),rule={schema:MANUAL_SUPPLIER_SCHEMA,version:VERSION,scope,suppliers:array(registry&&registry.suppliers).slice(0,500),updatedAt:now,updatedBy:text(actorId)||"administrator"};
  const row={id:manualSupplierRegistryId(scope),name:"관리자 직접 책임 공급업체 등록·고정 원장",scope_hub:"country-manual-supplier-registry",scope_country:scope.country,scope_region:scope.region==="NATIONWIDE"?null:scope.region,enabled:rule.suppliers.some((item)=>item&&item.adminPinned===true&&item.state!=="disabled"),rule,updated_at:now,updated_by:rule.updatedBy};
  await SlotStore.insert("gslot_policies",row,"resolution=merge-duplicates,return=representation");return rule;
}
function supplierRootUrl(value){const url=safeUrl(value);if(!url)return"";try{const parsed=new URL(url);parsed.pathname="/";parsed.search="";parsed.hash="";return parsed.toString();}catch(_error){return"";}}
// Compare manually registered supplier domains without treating www and bare
// hostnames as separate companies. Keep subdomains distinct: a marketplace
// seller under the same parent domain is not automatically the same supplier.
function manualSupplierDomainKey(value){
  const root=supplierRootUrl(value);if(!root)return"";
  try{return new URL(root).hostname.toLowerCase().replace(/^www\./,"");}catch(_error){return"";}
}
function activePinnedManualSupplier(registry,reference){
  const ref=plain(reference),id=text(ref.manualSupplierId),host=manualSupplierDomainKey(first(ref.officialUrl,ref.supplierSiteUrl));
  return array(registry&&registry.suppliers).find(row=>row&&row.adminPinned===true&&row.state!=="disabled"&&
    ((id&&text(row.id)===id)||(host&&manualSupplierDomainKey(row.officialUrl)===host)))||null;
}

function sameSupplierSite(left,right){try{const a=new URL(left),b=new URL(right),ah=a.hostname.toLowerCase().replace(/^www\./,""),bh=b.hostname.toLowerCase().replace(/^www\./,"");return ah===bh||ah.endsWith("."+bh)||bh.endsWith("."+ah);}catch(_error){return false;}}
function manualSupplierSeed(scope,row){
  const entry=plain(row),officialUrl=supplierRootUrl(entry.officialUrl),productPageUrl=safeUrl(entry.productPageUrl)||officialUrl,now=text(entry.updatedAt||entry.registeredAt)||iso();
  return {title:text(entry.name)||supplierHostLabel((()=>{try{return new URL(officialUrl).hostname;}catch(_e){return"";}})()),name:text(entry.name),url:officialUrl,link:officialUrl,supplierOfficialUrl:officialUrl,sourceCandidateUrl:productPageUrl,productPageUrl,manualSupplierId:text(entry.id),manualRegistered:true,adminPinned:entry.adminPinned!==false,manualPinned:entry.adminPinned!==false,manualRegisteredAt:text(entry.registeredAt),manualRegisteredBy:text(entry.registeredBy),updatedAt:now,supplierType:text(entry.supplierType)||"responsible_seller",affiliateSettlement:normalizeAffiliateSettlement(entry.affiliateSettlement,{existing:entry.affiliateSettlement}),igdcSupplierCandidate:true,igdcProductCandidate:false,supplierProfile:{name:text(entry.name),type:text(entry.supplierType)||"responsible_seller",officialUrl,targetCountry:scope.country,targetRegion:scope.region,responsibleForTransaction:true,adminVerificationRequired:true,performanceVerificationRequired:true,productCatalogImportAllowed:false,researchStatus:"manual_registration_verification_pending"},brokerageVerification:{automated:false,manualRegistered:true,official:false,responsibleEntity:false,directSales:false,payment:false,secureTransport:true,shipping:false,returns:false,refund:false,service:false,contactChannel:false,legalIdentity:false,marketplace:false,supplierType:text(entry.supplierType)||"responsible_seller",supplierReviewEligible:false,supplierResearchEligible:true,trustEvidenceReady:false,provisionalTrustScore:0,researchStatus:"manual_registration_verification_pending",privateQueueOnly:true,publicEligible:false}};
}
function activeManualSupplierSeeds(registry){return array(registry&&registry.suppliers).filter((row)=>row&&row.adminPinned===true&&row.state!=="disabled"&&supplierRootUrl(row.officialUrl)).map((row)=>manualSupplierSeed(registry.scope,row));}
function reindexCandidateRows(rows){return array(rows).map((row,index)=>Object.assign({},row,{rank:index+1,aiAssessment:Object.assign({},plain(row&&row.aiAssessment),{rank:index+1})}));}
function preservePinnedReviewPool(pool,sources){const out=[],seen=new Set();for(const row of array(sources).filter((item)=>item&&item.adminPinned===true).concat(array(pool))){const url=researchCandidateUrl(row),key=text(url).toLowerCase();if(!key||seen.has(key))continue;seen.add(key);out.push(row);}return out.slice(0,SUPPLIER_REVIEW_LIMIT);}
function supplierFocusLane(item){
  const payload=plain(item&&item.payload),evidence=plain(item&&item.evidence),lane=lower(first(payload.supplyLane,evidence.supplyLane,item&&item.supplyLane));
  if(lane==="digital_books_focus"||lane==="books_focus")return "digital_books_focus";
  if(["mobile_accessories_focus","beauty_focus","electronics_focus","small_appliance_focus","household_essentials_focus","health_food_focus","fashion_focus","food_focus","agri_food_focus"].includes(lane))return lane;
  // Only recognize clear digital-publishing supplier evidence; do not classify notebooks,
  // generic marketplaces, or unrelated sellers as ebook/webtoon sources.
  const title=text(first(item&&item.title,item&&item.name,payload&&payload.name,evidence&&evidence.supplierName));
  if(/(?:웹툰|전자책|웹소설|디지털\s*만화|e[ -]?books?|webtoon|webcomic|digital\s*comics?|online\s*bookstore)/i.test(title))return "digital_books_focus";
  return lane==="food_essentials"?"food_focus":lane==="agri_cooperative"?"agri_food_focus":"";
}
function supplierRankEntries(reviewPool,maxCandidates,policyHintsInput){
  const hints=plain(policyHintsInput);
  const scored=deterministicAssessment(reviewPool).map((assessment,index)=>({item:reviewPool[index],assessment,originalIndex:index,policyAffinity:supplierPolicyAffinity(reviewPool[index],hints)})).sort((a,b)=>Number(b.item&&b.item.adminPinned===true)-Number(a.item&&a.item.adminPinned===true)||Number(b.assessment.hardGatePassed===true)-Number(a.assessment.hardGatePassed===true)||Number(b.assessment.trustScore||0)-Number(a.assessment.trustScore||0)||Number(b.policyAffinity||0)-Number(a.policyAffinity||0)||Number(b.assessment.commercialScore||0)-Number(a.assessment.commercialScore||0));
  const pinned=scored.filter((row)=>row.item&&row.item.adminPinned===true),normal=scored.filter((row)=>!(row.item&&row.item.adminPinned===true)),limit=Math.max(1,Number(maxCandidates)||DEFAULT_MAX_CANDIDATES),capacity=Math.max(0,limit-pinned.length);
  if(!capacity)return pinned;
  // Private research needs category coverage as well as trust ordering. Reserve a
  // small lane quota so beauty/electronics/small-appliance/household/health-food/fashion suppliers are not
  // crowded out by a single high-volume category. This does NOT bypass hard
  // trust, approval or public-release gates; it only decides which private
  // candidates receive the next detailed assessment.
  const focusLanes=["digital_books_focus","mobile_accessories_focus","beauty_focus","electronics_focus","small_appliance_focus","household_essentials_focus","health_food_focus","fashion_focus","food_focus","agri_food_focus"],reserveEach=capacity>=16?2:1,selected=[],used=new Set();
  for(const lane of focusLanes){
    let taken=0;
    for(const row of normal){
      if(taken>=reserveEach||selected.length>=capacity)break;
      if(used.has(row.originalIndex)||supplierFocusLane(row.item)!==lane)continue;
      used.add(row.originalIndex);selected.push(row);taken+=1;
    }
  }
  for(const row of normal){
    if(selected.length>=capacity)break;
    if(used.has(row.originalIndex))continue;
    used.add(row.originalIndex);selected.push(row);
  }
  return pinned.concat(selected);
}
function researchCandidateUrl(item) { try { const value = first(item && item.supplierOfficialUrl, item && item.url, item && item.href, item && item.link && item.link.url, item && item.link); const url = new URL(text(value)); if (!["https:","http:"].includes(url.protocol) || url.username || url.password || !url.hostname) return ""; url.hash = ""; return url.toString(); } catch (_error) { return ""; } }
function decodeLoose(value) { try { return decodeURIComponent(text(value).replace(/\+/g," ")); } catch (_error) { return text(value); } }
function supplierHostLabel(hostInput) {
  const host=text(hostInput).toLowerCase().replace(/^www\./,"");
  const known={"shopping.naver.com":"네이버쇼핑","mall.epost.kr":"우체국쇼핑","akmall.com":"AK몰","lloyd.elandmall.co.kr":"로이드 공식몰","kleannaramall.com":"깨끗한나라몰","domeggook.com":"도매꾹"};
  if(known[host]) return known[host];
  const part=(host.split(".")[0]||host).replace(/[-_]+/g," ").trim();
  return part ? part.replace(/\b\w/g,(m)=>m.toUpperCase()) : host;
}
function supplierDisplayTitle(item, host, normalizedFromDetail) {
  const original=itemTitle(item), raw=text(original), garbled=/\uFFFD|���/.test(raw), productish=/\b(item|goods|product)\b|상품|구매|세트|개입|박스|사이즈|색상|특가|프로모션|할인|온라인단독|본사\s*운영|\d{2,}/i.test(raw);
  if(!normalizedFromDetail && raw && raw.length<=90 && !productish && !garbled) return raw;
  const parts=raw.split(/\s(?:\||-|–|—|·)\s|\|/).map(text).filter(Boolean);
  for(let i=parts.length-1;i>=0;i--){
    const candidate=parts[i];
    if(candidate.length>=2 && candidate.length<=60 && !/\uFFFD|���|상품|구매|세트|개입|박스|사이즈|색상|특가|프로모션|할인|온라인단독|\d{4,}/i.test(candidate)) return candidate;
  }
  return supplierHostLabel(host);
}
function supplierSurfaceDisposition(item, blockedKeysInput) {
  const originalUrl=researchCandidateUrl(item), blockedKeys=new Set(array(blockedKeysInput).map(text).filter(Boolean));
  if(!originalUrl) return {state:"holding",reason:"invalid_supplier_url",originalUrl:"",normalizedUrl:"",host:"",urlKey:"",hostKey:""};
  const sourceProblem=SupplierSourceGuard.reason(originalUrl);
  if(sourceProblem)return{state:"holding",reason:sourceProblem,originalUrl,normalizedUrl:"",host:"",urlKey:"",hostKey:""};
  let parsed; try { parsed=new URL(originalUrl); } catch (_error) { return {state:"holding",reason:"invalid_supplier_url",originalUrl,normalizedUrl:"",host:"",urlKey:"",hostKey:""}; }
  const host=parsed.hostname.toLowerCase().replace(/^www\./,""), hostKey="host:"+host, urlKey="url:"+sha256(originalUrl.toLowerCase()).slice(0,32);
  const rootUrl=parsed.protocol+"//"+parsed.host+"/", title=itemTitle(item), decoded=(decodeLoose(title+" "+parsed.pathname+" "+parsed.search)).toLowerCase();
  if(blockedKeys.has(hostKey)||blockedKeys.has(urlKey)) return {state:"blocked",reason:blockedKeys.has(hostKey)?"operator_domain_block":"operator_url_block",originalUrl,normalizedUrl:rootUrl,host,urlKey,hostKey};
  if(parsed.protocol!=="https:") return {state:"holding",reason:"insecure_http_supplier_site",originalUrl,normalizedUrl:rootUrl,host,urlKey,hostKey};
  const documentExtension=/\.(?:hwp|hwpx|pdf|doc|docx|xls|xlsx|ppt|pptx|zip|rar|7z)(?:$|[?#&])/i.test(originalUrl)||/\.(?:hwp|hwpx|pdf|doc|docx|xls|xlsx|ppt|pptx|zip|rar|7z)(?:\s|$)/i.test(title);
  const downloadSurface=/(?:filedown|downloadbbsfile|boarddown|download\.do|download\/|file\/view|bbsattachfile|atchmnfl|attach(?:ment)?|user_file_nm|sys_file_nm|file_path|fleDwnDs)/i.test(decoded);
  const documentTitle=/(?:시행지침|지침서|규정|정책|공고|입찰|제도|보고서|연구자료|연구보고서|백서|연차보고서|지속가능(?:경영)?보고서|ESG(?:보고서)?|투자자\s*자료|IR\s*자료|목\s*차|매뉴얼|서식|양식|회의록|보도자료|사업계획서|논문|학술자료|자료실|다운로드|white\s*paper|annual\s*report|sustainability\s*report|research\s*report|investor\s*relations|press\s*release|publication)/i.test(title);
  const documentPath=/(?:\/(?:report|reports|research|white-?paper|press|news|media|publication|publications|investor|investors|ir|esg|sustainability|document|documents|archive|reference|download|downloads)(?:\/|$)|[?&](?:download|file|attachment)=)/i.test(parsed.pathname+parsed.search);
  const commerceCue=/(?:shop|store|mall|product|products|goods|item|catalog|category|cart|buy|order|판매|상품|제품|쇼핑|스토어|몰|구매|주문)/i.test((title||"")+" "+parsed.pathname);
  const publicDocumentHost=/\.(?:go\.kr|or\.kr)$/i.test(host)&&/(?:\/board|\/bbs|\/notice|\/news|\/download|\/file|\/document|\/policy|\/guideline|\/archive|\/reference|\/attach)/i.test(parsed.pathname);
  if(documentExtension||downloadSurface||documentTitle||publicDocumentHost||(documentPath&&!commerceCue)) return {state:"holding",reason:documentExtension?"document_file_link":(downloadSurface?"download_handler_link":((documentTitle||documentPath)?"document_or_report_page":"public_document_reference")),originalUrl,normalizedUrl:rootUrl,host,urlKey,hostKey};
  if(/(?:wordpress\d*\.|blogspot\.|tistory\.|magicseller\.|hera\d+\.)/i.test(host)) return {state:"holding",reason:"blog_or_unverified_content_surface",originalUrl,normalizedUrl:rootUrl,host,urlKey,hostKey};
  const detail=/(?:\/goods\/|goodsdetail|\/product\/|\/products\/|\/item\/|\/i\/item|itemno=|goods_id=|productid=|sku=)/i.test(parsed.pathname+parsed.search);
  const normalizedTitle=supplierDisplayTitle(item,host,detail);
  return {state:"active",reason:detail?"product_page_normalized_to_supplier_root":"supplier_site_root",originalUrl,normalizedUrl:rootUrl,host,urlKey,hostKey,title:normalizedTitle};
}
function normalizedSupplierItem(item, disposition) {
  const source=Object.assign({},plain(item)),designated=safeUrl(first(source.productPageUrl,source.sourceCandidateUrl,disposition.originalUrl));
  return Object.assign({},source,{title:text(source.title)||text(disposition.title)||itemTitle(item)||supplierHostLabel(disposition.host),url:disposition.normalizedUrl,supplierOfficialUrl:disposition.normalizedUrl,sourceCandidateUrl:designated&&sameSupplierSite(disposition.normalizedUrl,designated)?designated:disposition.originalUrl,productPageUrl:designated&&sameSupplierSite(disposition.normalizedUrl,designated)?designated:text(source.productPageUrl),supplierSurface:Object.assign({},plain(source.supplierSurface),{state:disposition.state,reason:disposition.reason,host:disposition.host,originalUrl:disposition.originalUrl,normalizedUrl:disposition.normalizedUrl})});
}
function supplierQueueRow(item, disposition, queueState) {
  const source=plain(item),designated=safeUrl(first(source.productPageUrl,source.sourceCandidateUrl,disposition.originalUrl));
  return {title:itemTitle(item)||supplierHostLabel(disposition.host),url:disposition.originalUrl,normalizedSupplierUrl:disposition.normalizedUrl,host:disposition.host,supplierType:text(item&&item.supplierProfile&&item.supplierProfile.type)||text(item&&item.supplierType)||"research_reference",queueState:queueState||disposition.state,holdReason:disposition.reason,sourceCandidateUrl:designated||disposition.originalUrl,productPageUrl:text(source.productPageUrl),manualSupplierId:text(source.manualSupplierId),manualRegistered:source.manualRegistered===true,adminPinned:source.adminPinned===true,manualPinned:source.manualPinned===true,operatorDecision:null,updatedAt:iso()};
}
function mergeResearchItems(existing, incoming, max, blockedKeys) {
  const out=[],seen=new Set();
  for(const item of array(existing).concat(array(incoming))){
    const disposition=supplierSurfaceDisposition(item,blockedKeys);
    if(disposition.state!=="active"||!disposition.normalizedUrl) continue;
    const normalized=normalizedSupplierItem(item,disposition), key=disposition.normalizedUrl.toLowerCase();
    if(seen.has(key)) continue; seen.add(key); out.push(normalized); if(out.length>=(max||240)) break;
  }
  return out;
}

function supplierResearchRootKey(item) {
  const disposition=supplierSurfaceDisposition(typeof item==="string"?{url:item}:item,[]);
  return disposition.normalizedUrl ? disposition.normalizedUrl.toLowerCase() : "";
}
function filterKnownSupplierItems(items, knownKeysInput) {
  const known=knownKeysInput instanceof Set?knownKeysInput:new Set(array(knownKeysInput).map(text).filter(Boolean));
  const out=[],seen=new Set();
  for(const item of array(items)){
    const key=supplierResearchRootKey(item);
    if(!key||known.has(key)||seen.has(key))continue;
    seen.add(key);out.push(item);
  }
  return out;
}
function persistedSupplierActive(row){
  const status=lower(row&&row.status);
  return !!safeUrl(row&&row.url)&&!SupplierSourceGuard.reason(row&&row.url)&&!["hold","suppressed","rejected","blocked","disabled","purged"].includes(status);
}
function persistedSupplierResearchRow(rowInput){
  const row=plain(rowInput),evidence=plain(row.evidence),supplier=plain(row.supplier),trust=plain(row.trust),ai=plain(row.ai),url=safeUrl(row.url);
  if(!url)return null;
  const recommendation=text(first(ai.recommendation,trust.recommendation))||"verification_candidate",score=Number(first(trust.trustScore,trust.score,ai.trustScore,ai.score,0))||0,rating10=Number(first(ai.rating10,trust.rating10,trustRating10(score)))||trustRating10(score);
  return {
    rank:Number(row.rank||0)||null,candidateId:text(row.id)||null,entityKind:"supplier",supplierType:text(first(row.supplierType,supplier.type,evidence.supplierType))||"unclassified",title:text(row.title)||text(supplier.name)||url,url,
    collectionStage:"responsible_supplier_preserved_existing",productImport:false,transactionAtSupplier:true,decision:"candidate",score,trustScore:score,commercialScore:Number(first(ai.commercialScore,trust.commercialScore,0))||0,trustTier:text(first(trust.trustTier,ai.trustTier)),rating10,recommendation,recommendationLabel:text(first(ai.recommendationLabel,trust.recommendationLabel))||recommendationLabel(recommendation),assessmentConfidence:Number(first(ai.assessmentConfidence,ai.confidence,trust.assessmentConfidence,0))||0,assessmentMode:"preserved_existing_no_duplicate_research",
    aiSummary:text(first(ai.aiSummary,ai.summary,trust.aiSummary)),strengths:clampList(first(ai.strengths,trust.strengths),5,180),concerns:clampList(first(ai.concerns,trust.concerns),5,180),nextChecks:clampList(first(ai.nextChecks,trust.nextChecks),5,180),
    aiAssessment:{scale:"1_to_10",rating10,recommendation,recommendationLabel:text(first(ai.recommendationLabel,trust.recommendationLabel))||recommendationLabel(recommendation),confidence:Number(first(ai.assessmentConfidence,ai.confidence,0))||0,mode:"preserved_existing_no_duplicate_research",summary:text(first(ai.aiSummary,ai.summary,trust.aiSummary)),strengths:clampList(first(ai.strengths,trust.strengths),5,180),concerns:clampList(first(ai.concerns,trust.concerns),5,180),nextChecks:clampList(first(ai.nextChecks,trust.nextChecks),5,180)},
    hardGatePassed:trust.hardGatePassed===true||evidence.supplierReviewEligible===true,approvalReady:trust.approvalReady===true,evidence:Object.assign({},evidence),missingEvidence:array(first(ai.missingEvidence,trust.missingEvidence)),performanceMissing:array(first(ai.performanceMissing,trust.performanceMissing)),reason:"existing_supplier_preserved_without_duplicate_research",
    adminPinned:row.adminPinned===true,manualPinned:row.manualPinned===true,manualRegistered:row.manualRegistered===true,manualSupplierId:text(row.manualSupplierId),affiliateSettlement:plain(row.affiliateSettlement),productPageUrl:safeUrl(row.productPageUrl)||null,sourceCandidateUrl:safeUrl(row.sourceCandidateUrl)||null,persistence:"existing_preserved",preservedExisting:true,preservedCandidateId:text(row.id)||null,preservedAt:text(row.updatedAt)||null
  };
}
function mergePreservedSupplierRows(previousCandidates,persistedRows){
  const out=[],seen=new Set();
  function add(row){const key=supplierResearchRootKey(row);if(!key||seen.has(key))return;seen.add(key);out.push(Object.assign({},row,{preservedExisting:true,persistence:"existing_preserved"}));}
  for(const row of array(previousCandidates)){if(!row)continue;const decision=lower(row.decision),status=lower(row.persistence);if(decision==="reject"||decision==="exclude"||status==="blocked")continue;add(row);}
  for(const row of array(persistedRows)){if(!persistedSupplierActive(row))continue;const converted=persistedSupplierResearchRow(row);if(converted)add(converted);}
  return reindexCandidateRows(out);
}
function mergeSupplierHolding(existing,incoming,blockedKeys,max){
  const out=[],seen=new Set();
  for(const row of array(existing)){const key=text(row&&row.url).toLowerCase();if(key&&!seen.has(key)){seen.add(key);out.push(row);}}
  for(const item of array(incoming)){
    const disposition=supplierSurfaceDisposition(item,blockedKeys); if(disposition.state!=="holding"||!disposition.originalUrl) continue;
    const key=disposition.originalUrl.toLowerCase(); if(seen.has(key)) continue; seen.add(key); out.push(supplierQueueRow(item,disposition,"holding")); if(out.length>=(max||240)) break;
  }
  return out;
}
function mergeSupplierBlocked(existing,incoming,blockedKeys,max){
  const out=[],seen=new Set();
  for(const row of array(existing)){const key=text(row&&row.url).toLowerCase();if(key&&!seen.has(key)){seen.add(key);out.push(row);}}
  for(const item of array(incoming)){
    const disposition=supplierSurfaceDisposition(item,blockedKeys); if(disposition.state!=="blocked"||!disposition.originalUrl) continue;
    const key=disposition.originalUrl.toLowerCase(); if(seen.has(key)) continue; seen.add(key); out.push(supplierQueueRow(item,disposition,"blocked")); if(out.length>=(max||240)) break;
  }
  return out;
}
function retryableResearchStatus(status) { return /timeout|abort|aborted|network|http_(408|409|425|429|5\d\d)/i.test(text(status)); }
function supplierExplicitDanger(row) {
  // Flagged suppliers remain privately visible for administrator review but
  // cannot unlock product research until the recorded danger is resolved.
  return CommerceHardRisk.collect(row).length > 0 || array(row && row.confirmedRiskSignals).length > 0;
}
function stagedCandidateRow(entry, rank) {
  const item = entry.item, assessment = Object.assign({}, entry.assessment, { rank });
  return {
    rank, originalIndex: entry.originalIndex, candidateId: null, entityKind: "supplier",
    supplierType: text(item && item.supplierProfile && item.supplierProfile.type) || "unclassified",
    title: itemTitle(item), url: researchCandidateUrl(item), collectionStage: "responsible_supplier_persisted_research",
    productImport: false, transactionAtSupplier: true, decision: assessment.decision,
    confirmedRiskSignals: array(assessment.confirmedRiskSignals),
    score: assessment.trustScore || assessment.score, trustScore: assessment.trustScore || assessment.score,
    commercialScore: assessment.commercialScore || 0, trustTier: assessment.trustTier,
    rating10: Number(assessment.rating10 || trustRating10(assessment.trustScore || assessment.score)),
    recommendation: text(assessment.recommendation) || policyRecommendation(assessment),
    recommendationLabel: text(assessment.recommendationLabel) || recommendationLabel(assessment.recommendation),
    assessmentConfidence: Number(assessment.assessmentConfidence || 0), assessmentMode: text(assessment.assessmentMode) || "deterministic_fallback",
    aiSummary: text(assessment.aiSummary), strengths: clampList(assessment.strengths, 5, 180), concerns: clampList(assessment.concerns, 5, 180), nextChecks: clampList(assessment.nextChecks, 5, 180),
    aiAssessment: { scale: "1_to_10", rating10: Number(assessment.rating10 || trustRating10(assessment.trustScore || assessment.score)), rank, recommendation: text(assessment.recommendation) || policyRecommendation(assessment), recommendationLabel: text(assessment.recommendationLabel) || recommendationLabel(assessment.recommendation), confidence: Number(assessment.assessmentConfidence || 0), mode: text(assessment.assessmentMode) || "deterministic_fallback", summary: text(assessment.aiSummary), strengths: clampList(assessment.strengths, 5, 180), concerns: clampList(assessment.concerns, 5, 180), nextChecks: clampList(assessment.nextChecks, 5, 180) },
    hardGatePassed: assessment.hardGatePassed === true, approvalReady: assessment.approvalReady === true,
    evidence: evidenceProjection(item), missingEvidence: array(assessment.missingEvidence), performanceMissing: array(assessment.performanceMissing), reason: assessment.reason,
    manualSupplierId: text(item && item.manualSupplierId), manualRegistered: item && item.manualRegistered === true, adminPinned: item && item.adminPinned === true, manualPinned: item && item.manualPinned === true,
    manualRegisteredAt: text(item && item.manualRegisteredAt) || null, manualRegisteredBy: text(item && item.manualRegisteredBy) || null,
    affiliateSettlement: normalizeAffiliateSettlement(item && item.affiliateSettlement, { existing: item && item.affiliateSettlement }),
    productPageUrl: safeUrl(item && item.productPageUrl) || null, sourceCandidateUrl: safeUrl(item && item.sourceCandidateUrl) || null,
    persistence: "research_preview", persistenceError: null, sourceRunId: null
  };
}
function researchProgress(job) {
  const searchTotal = array(job.searchTasks).length, searchDone = Math.min(searchTotal, Number(job.searchCursor || 0));
  const inspectTotal = array(job.inspectionPool).length, inspectDone = Math.min(inspectTotal, Number(job.inspectCursor || 0));
  const rankTotal = array(job.rankQueue).length, rankDone = Math.min(rankTotal, Number(job.rankCursor || 0));
  return { stage: job.status, search: { done: searchDone, total: searchTotal }, inspection: { done: inspectDone, total: inspectTotal }, ranking: { done: rankDone, total: rankTotal }, resumable: !["complete","committed","cancelled"].includes(job.status) };
}
function supplierSuppressedWorklistRow(rowInput){
  const row=plain(rowInput),decision=lower(first(row.operatorDecision,plain(row.aiAutomation).operatorDecision)),reason=lower(row.holdReason);
  return ["purge","block"].includes(decision)||["operator_url_block","operator_domain_block"].includes(reason)||lower(row.queueState)==="suppressed";
}
function publicResearchJob(job) {
  if (!job) return { ok: true, reportType: "igdc-country-responsible-supplier-research-status", version: VERSION, status: "not_started", candidates: [] };
  // Current worklist visibility is authoritative: old inspection, ranking and
  // cached supplier arrays must never recreate an operator-removed URL.
  const hidden = new Set(array(job.operatorHiddenSupplierUrls).map(supplierControlTargetUrl).filter(Boolean).map(lower));
  const hiddenKeys = new Set(array(job.blockedSupplierKeys).map(text).filter(Boolean));
  function visibleSupplier(row) {
    const url=supplierControlTargetUrl(supplierRowUrl(row));
    if (!url || hidden.has(lower(url)) || supplierSuppressedWorklistRow(row)) return false;
    const key="url:"+sha256(url.toLowerCase()).slice(0,32),host=supplierRowHost({url});
    return !hiddenKeys.has(key)&&!(host&&hiddenKeys.has("host:"+host));
  }
  const candidates = array(job.candidates).filter(visibleSupplier);
  return {
    ok: true, reportType: "igdc-country-responsible-supplier-persisted-research", version: VERSION, jobId: job.jobId, status: job.status, startedAt: job.startedAt, finishedAt: job.finishedAt || null, updatedAt: job.updatedAt || null,
    scope: job.scope, effective: job.effective, trustPolicy: TRUST_POLICY,
    safety: { persistedWorkspaceOnly: true, privateCandidateQueueOnly: true, noSingleRequestDeadlineRace: true, restartSafe: true, productImport: false, publicPublication: false, payment: false, manualPinnedOverwrite: false, preserveExistingSuppliers: true, skipDuplicateSupplierResearch: true },
    researchPlan: { version: job.researchPlanVersion || null, queryCount: array(job.planRows).length, taskCount: array(job.searchTasks).length, diagnostics: plain(job.planDiagnostics) },
    progress: researchProgress(job),
    summary: { collected: array(job.rawCandidates).length + array(job.supplierHoldingCandidates).length + array(job.supplierBlockedCandidates).length, considered: array(job.inspectionPool).length, inspected: array(job.inspectedCandidates).length, researchCandidates: array(job.reviewPool).length, evidenceReady: array(job.reviewPool).filter((item) => plain(item && item.brokerageVerification).supplierReviewEligible === true).length, ranked: candidates.length, newRanked: candidates.filter((row)=>row&&row.preservedExisting!==true).length, preservedExisting: candidates.filter((row)=>row&&row.preservedExisting===true).length, targetTotalCandidates:Number(job.targetTotalCandidates||job.effective&&job.effective.maxCandidates||DEFAULT_MAX_CANDIDATES), newCandidateTarget:Number(job.newCandidateTarget||0), researchRounds:Number(job.researchRounds||1), perRoundCandidateLimit:Number(job.perRunCandidateLimit||job.effective&&job.effective.maxCandidates||DEFAULT_MAX_CANDIDATES), duplicateResearchSkipped:true, trustGatePassed: candidates.filter((row) => row.hardGatePassed === true).length, approvalReady: candidates.filter((row) => row.approvalReady === true).length, previewed: candidates.length, held: array(job.supplierHoldingCandidates).length, blocked: array(job.supplierBlockedCandidates).length, created: 0, updated: 0, manualPreserved: candidates.filter((row) => row.adminPinned === true).length, skipped: 0, persistenceFailed: 0 },
    candidates, holdingCandidates: array(job.supplierHoldingCandidates).filter(visibleSupplier), blockedCandidates: array(job.supplierBlockedCandidates).filter(visibleSupplier), blockedSupplierKeys: array(job.blockedSupplierKeys), trace: array(job.trace).slice(-120), errors: array(job.errors).slice(-30), lastError: job.lastError || null, commit: plain(job.commit)
  };
}
// Scheduled workers never consume administrator HTML/worklist arrays. Returning
// the full multi-MB workspace after each 1-step continuation wastes CPU and
// exacerbates scheduled-function timeouts. Keep the manual endpoint unchanged.
function supplierResearchStepView(job,actorId) {
  if(text(actorId)!=="scheduled-automation")return publicResearchJob(job);
  if(!job)return{ok:true,status:"not_started",progress:{search:{done:0,total:0}},trace:[]};
  return{ok:true,jobId:job.jobId,status:job.status,startedAt:job.startedAt,
    progress:researchProgress(job),trace:array(job.trace).slice(-3),
    candidateCount:array(job.candidates).length,noPublicPublication:true,
    freeFallbackPending:job.deferredFreeFallback===true,
    freeFallbackWaitingForSlot:job.deferredFreeFallback===true&&
      Number(job.searchCursor||0)>=array(job.searchTasks).length,
    freeFallbackRetryAt:job.freeFallbackRetryAt||null};
}
async function researchContext(scope) {
  let marketSignalStatus = null; try { marketSignalStatus = await MarketSignals.signalStatus(scope.regionGroup); } catch (error) { marketSignalStatus = { effective: { active: false, categoryWeights: {} }, error: text(error && error.message) }; }
  const marketSignalPlan = plain(marketSignalStatus && marketSignalStatus.effective);
  let policyControl = null; try { policyControl = await PolicyDiscussion.effectivePolicy({ scopeType: "country", regionGroup: scope.regionGroup, countryCode: scope.country, subdivisionCode: scope.region }); } catch (error) { policyControl = { active: false, categoryWeights: {}, priorityDirections: [], avoidDirections: [], manualPriorityTargets: [], manualBlockedTargets: [], sources: [], error: text(error && error.message) }; }
  return { marketSignalPlan, policyControl, effectiveCategoryWeights: PolicyDiscussion.mergeWithAutomaticWeights(plain(marketSignalPlan.categoryWeights), policyControl) };
}
function tourRightResearchLocale(value) {
  const raw=text(value).trim(), low=raw.toLowerCase();
  if(TOUR_RIGHT_RESEARCH_PHRASES[low]) return low;
  if(low.startsWith("zh")) return /hant|tw|hk/.test(low)?"zh-hant":"zh-hans";
  const short=low.split(/[-_]/)[0];
  return TOUR_RIGHT_RESEARCH_PHRASES[short]?short:"en";
}
function augmentTourRightResearchPlan(planInput, scopeInput, policyInput) {
  const plan=Object.assign({},plain(planInput)), scope=plain(scopeInput), policy=plain(policyInput), rows=array(plan.rows).slice(), tasks=array(plan.tasks).slice();
  const locale=tourRightResearchLocale(first(rows[0]&&rows[0].locale,array(plan.locales)[0],scope.country==="KR"?"ko":"en"));
  const localName=first(rows[0]&&rows[0].localName,scope.country),phrases=array(TOUR_RIGHT_RESEARCH_PHRASES[locale]||TOUR_RIGHT_RESEARCH_PHRASES.en);
  const policyText=lower(array(policy.priorityDirections).concat(array(policy.manualPriorityTargets)).concat([policy.finalDecision]).map(text).join(" "));
  const explicitTour=/(여행|관광|호텔|숙박|크루즈|투어|티켓|렌터카|travel|tour|hotel|resort|cruise|ticket|rental)/i.test(policyText);
  const explicitDining=/(맛집|레스토랑|식당|카페|다이닝|restaurant|dining|cafe)/i.test(policyText);
  const rotation=stableOffset(scope.country+"|"+(scope.region||"NATIONWIDE")+"|"+Math.floor(Date.now()/(3*86400000)),4)===0;
  const chosen=[];if(phrases[1])chosen.push(phrases[1]);if(phrases[0]&&(explicitTour||rotation))chosen.push(phrases[0]);if(phrases[2]&&explicitDining)chosen.push(phrases[2]);
  const seen=new Set(rows.map((row)=>lower(row&&row.query)));let added=0;
  for(const phrase of chosen){const query=(localName+" "+text(phrase)).replace(/\s+/g," ").trim().slice(0,880),key=lower(query);if(!query||seen.has(key))continue;seen.add(key);const rowIndex=rows.length,row={query,locale,origin:"administrator-policy-tour-right",lane:"tour-right",localName};rows.push(row);if(scope.country==="KR")tasks.push({lane:"naver",rowIndex,query,locale,origin:row.origin,supplyLane:row.lane,attempt:0});else tasks.push({lane:"google",rowIndex,query,locale,origin:row.origin,supplyLane:row.lane,attempt:0});tasks.push({lane:"sanmaru",rowIndex,query,locale,origin:row.origin,supplyLane:row.lane,attempt:0});if(scope.country==="KR")tasks.push({lane:"google",rowIndex,query,locale,origin:row.origin,supplyLane:row.lane,attempt:0});added+=1;}
  plan.rows=rows;plan.tasks=tasks;plan.diagnostics=Object.assign({},plain(plan.diagnostics),{tourRightCommercialPolicy:true,tourRightQueriesAdded:added,tourRightLocale:locale,tourRightOutdoorAlways:true,tourRightTravelServiceThrottled:!explicitTour,tourRightDiningAuxiliary:explicitDining});return plan;
}
function administratorPriorityResearchPhrases(policyInput){
  const policy=plain(policyInput),out=[],seen=new Set(),values=[];
  // Country/region operator search instructions have priority within the bounded
  // discovery plan. They cannot change verification gates or publication state.
  if(text(policy.researchDirective)){
    values.push(...text(policy.researchDirective).slice(0,1200).split(/[\n;；。]+|(?<=[.!?])\s+/).map((part)=>part.trim()).filter(Boolean));
  }
  values.push(...array(policy.manualPriorityTargets),...array(policy.priorityDirections));
  if(text(policy.finalDecision))values.push(policy.finalDecision);
  for(const raw of values){
    let phrase=text(raw).replace(/https?:\/\/\S+/gi," ").replace(/\s+/g," ").trim();
    if(!phrase||/^https?:/i.test(phrase))continue;
    phrase=phrase.slice(0,180);
    const key=lower(phrase);
    if(key.length<2||seen.has(key))continue;
    seen.add(key);out.push(phrase);
    if(out.length>=6)break;
  }
  return out;
}
function augmentAdministratorPriorityResearchPlan(planInput,scopeInput,policyInput){
  const plan=Object.assign({},plain(planInput)),scope=plain(scopeInput),policy=plain(policyInput),phrases=administratorPriorityResearchPhrases(policy);
  if(!phrases.length)return plan;
  const rows=array(plan.rows).slice(),tasks=array(plan.tasks).slice(),seen=new Set(rows.map((row)=>lower(row&&row.query)));
  const locale=tourRightResearchLocale(first(rows[0]&&rows[0].locale,array(plan.locales)[0],scope.country==="KR"?"ko":"en"));
  const localName=text(first(rows[0]&&rows[0].localName,scope.country)),suffix=locale==="ko"?"공식 판매업체 제조사 전문점":"official supplier manufacturer store";
  let added=0;
  for(const phrase of phrases){
    const query=(localName+" "+phrase+" "+suffix).replace(/\s+/g," ").trim().slice(0,880),key=lower(query);
    if(!query||seen.has(key))continue;
    seen.add(key);
    const rowIndex=rows.length,row={query,locale,origin:"administrator-policy-priority",lane:"administrator-priority",localName};
    rows.push(row);
    if(scope.country==="KR")tasks.push({lane:"naver",rowIndex,query,locale,origin:row.origin,supplyLane:row.lane,attempt:0});
    tasks.push({lane:"google",rowIndex,query,locale,origin:row.origin,supplyLane:row.lane,attempt:0});
    tasks.push({lane:"sanmaru",rowIndex,query,locale,origin:row.origin,supplyLane:row.lane,attempt:0});
    added+=1;
  }
  plan.rows=rows;plan.tasks=tasks;plan.diagnostics=Object.assign({},plain(plan.diagnostics),{administratorPolicyDiscovery:true,administratorPolicyQueriesAdded:added,administratorPolicyQueryLimit:6});
  return plan;
}

function supplierResearchRoundCount(input){
  const n=Math.round(Number(plain(input).researchRounds||1));
  return Math.max(1,Math.min(5,Number.isFinite(n)?n:1));
}
function expandSupplierResearchRounds(planInput,scopeInput,roundsInput){
  const rounds=Math.max(1,Math.min(5,Math.round(Number(roundsInput)||1))),plan=Object.assign({},plain(planInput));
  if(rounds<=1){plan.diagnostics=Object.assign({},plain(plan.diagnostics),{researchRounds:1});return plan;}
  const baseRows=array(plan.rows).slice(),baseTasks=array(plan.tasks).slice(),rows=baseRows.slice(),tasks=baseTasks.slice(),scope=plain(scopeInput);
  const ko=["","브랜드 공식몰 전문 판매처","제조사 직영몰 공식 판매처","온라인 공식 스토어 전문점","공식 제조사 판매점 추가 탐색"];
  const en=["","brand official store specialty retailer","manufacturer direct official store","official online shop authorized retailer","additional official manufacturer seller"];
  const modifiers=scope.country==="KR"?ko:en;
  for(let round=2;round<=rounds;round+=1){
    const rowMap=new Map();
    for(let index=0;index<baseRows.length;index+=1){
      const base=plain(baseRows[index]),query=(text(base.query)+" "+text(modifiers[round-1])).replace(/\s+/g," ").trim().slice(0,880),newIndex=rows.length;
      rows.push(Object.assign({},base,{query,origin:text(base.origin||"supplier-research")+":round"+round,researchRound:round}));rowMap.set(index,newIndex);
    }
    for(const taskInput of baseTasks){
      const task=plain(taskInput),mapped=rowMap.get(Number(task.rowIndex));if(mapped==null)continue;
      tasks.push(Object.assign({},task,{rowIndex:mapped,query:text(rows[mapped]&&rows[mapped].query),origin:text(task.origin||"supplier-research")+":round"+round,researchRound:round,searchPage:round,attempt:0}));
    }
  }
  plan.rows=rows;plan.tasks=tasks.map((task)=>Object.assign({searchPage:Math.max(1,Number(task&&task.searchPage)||1)},task));plan.diagnostics=Object.assign({},plain(plan.diagnostics),{researchRounds:rounds,baseQueryCount:baseRows.length,totalQueryCount:rows.length,totalTaskCount:tasks.length,roundDeduplication:true,deepResultPaging:true,perRoundCandidateCap:50});
  return plan;
}

// Scheduled research rotates distinct, COUNTRY-LOCAL queries instead of spending
// several days on repetitive zero-yield Sanmaru tasks. The entire configured
// base plan is still revisited across the five independent persistent rounds.
// Administrator/manual plans are unchanged. No paid Google lane is activated.
function scheduledSupplierSearchTasks(tasksInput,roundIndex,budgetInput){
  const tasks=array(tasksInput).map(x=>Object.assign({},plain(x))),
    budget=Math.max(1,Math.min(12,Math.floor(Number(budgetInput)||8))),
    round=Math.max(1,Math.floor(Number(roundIndex)||1));
  if(tasks.length<=budget)return tasks;
  // Reserve up to two seats for explicit operator-priority research; these are
  // already in the operator's private search plan, never generated URLs.
  const priority=tasks.filter(t=>/administrator-policy-priority/.test(text(t.origin))).slice(0,2);
  const others=tasks.filter(t=>!priority.includes(t));
  if(!others.length)return priority.slice(0,budget);
  const remaining=budget-priority.length;
  // Rotating rather than always picking the first N ensures that country and
  // category variations eventually have a chance even in empty-result markets.
  const start=((round-1)*remaining)%others.length,selected=[];
  for(let i=0;i<Math.min(remaining,others.length);i++)selected.push(others[(start+i)%others.length]);
  return priority.concat(selected);
}

// Allow the autonomous scheduler to persist each of the five distinct search
// rounds separately. Administrator runs retain the existing 1–5 round plan.
function selectSingleSupplierResearchRound(planInput,roundInput){
  const round=Math.max(1,Math.min(5,Math.round(Number(roundInput)||1))),original=plain(planInput);
  if(round===1)return Object.assign({},original,{diagnostics:Object.assign({},plain(original.diagnostics),{selectedResearchRound:1})});
  const originalRows=array(original.rows),rows=[],mapped=new Map();
  for(let index=0;index<originalRows.length;index++){
    const row=plain(originalRows[index]);
    if(Number(row.researchRound||1)!==round)continue;
    mapped.set(index,rows.length);rows.push(row);
  }
  const tasks=array(original.tasks).filter(task=>Number(plain(task).researchRound||1)===round)
    .map(task=>Object.assign({},task,{rowIndex:mapped.get(Number(task.rowIndex))}))
    .filter(task=>Number.isInteger(task.rowIndex));
  return Object.assign({},original,{rows,tasks,diagnostics:Object.assign({},plain(original.diagnostics),{
    selectedResearchRound:round,totalQueryCount:rows.length,totalTaskCount:tasks.length,
    stagedRoundIndependent:true
  })});
}

async function archiveSupplierResearchCycle(job, actorId) {
  if (!job || !text(job.jobId)) return;
  const scope = plain(job.scope), now = iso();
  if (!scope.country || !scope.region) {
    const error = new Error("SUPPLIER_RESEARCH_ARCHIVE_SCOPE_MISSING");
    error.statusCode = 409; throw error;
  }
  const id = "country_supplier_research_archive_" + sha256(scope.country + "|" + scope.region + "|" + job.jobId).slice(0, 32);
  const rule = Object.assign({}, job, { archivedAt: now, archiveReason: "new_cycle_non_destructive_checkpoint_preservation", archivedBy: text(actorId) || "scheduled-automation" });
  const row = { id, name: "보존된 국가별 공급업체 리서치 주기", scope_hub: "country-supplier-research-archive", scope_country: scope.country, scope_region: scope.region === "NATIONWIDE" ? null : scope.region, enabled: false, rule, updated_at: now, updated_by: text(actorId) || "scheduled-automation" };
  const stored = array(await SlotStore.insert("gslot_policies", row, "resolution=merge-duplicates,return=representation"))[0];
  if (!stored || text(stored.id) !== id || text(plain(stored.rule).jobId) !== text(job.jobId)) {
    const error = new Error("SUPPLIER_RESEARCH_ARCHIVE_NOT_CONFIRMED");
    error.statusCode = 503; throw error;
  }
}
async function beginResearchJob(actorId, input, event) {
  const raw=plain(input),scope=researchScope(raw),state=await configState(),effective=effectiveSetting(state,scope.country,scope.region==="NATIONWIDE"?"":scope.region),existing=await researchJobRule(scope,actorId),context=await researchContext(scope),researchRounds=supplierResearchRoundCount(raw),
    researchRoundIndex=text(actorId)==="scheduled-automation"?Math.max(1,Math.min(5,Math.round(Number(raw.researchRoundIndex)||1))):1;
  // A run may resume only when the operating/policy signature is unchanged.
  // Completed runs are historical.  A new run is cumulative: previously
  // researched suppliers stay in the private ledger and are NOT searched or
  // inspected again merely to fill a larger operator quota.
  const researchSignature=sha256(JSON.stringify({
    scope:{country:scope.country,region:scope.region},
    effective:{mode:effective.mode,enabled:effective.enabled===true,intervalDays:Number(effective.intervalDays||0),maxCandidates:Number(effective.maxCandidates||DEFAULT_MAX_CANDIDATES),expandSubdivisions:effective.expandSubdivisions===true,researchDirective:text(effective.researchDirective),researchRounds,...(text(actorId)==="scheduled-automation"&&researchRoundIndex>1?{researchRoundIndex}:{})},
    categoryWeights:plain(context.effectiveCategoryWeights),
    policyControl:{active:context.policyControl&&context.policyControl.active===true,categoryWeights:plain(context.policyControl&&context.policyControl.categoryWeights),priorityDirections:array(context.policyControl&&context.policyControl.priorityDirections),avoidDirections:array(context.policyControl&&context.policyControl.avoidDirections),manualPriorityTargets:array(context.policyControl&&context.policyControl.manualPriorityTargets),manualBlockedTargets:array(context.policyControl&&context.policyControl.manualBlockedTargets),finalDecision:text(context.policyControl&&context.policyControl.finalDecision)},
    marketSignal:{active:context.marketSignalPlan&&context.marketSignalPlan.active===true,categoryWeights:plain(context.marketSignalPlan&&context.marketSignalPlan.categoryWeights)}
  }));
  const existingStatus=lower(existing&&existing.status), forceNewRun=raw.restart===true||raw.forceNewRun===true;
  // Protect a saved checkpoint from a future deployment whose schema differs.
  // An incompatible stored job must be migrated deliberately, never silently replaced.
  if (existing && existing.schema !== RESEARCH_JOB_SCHEMA) {
    const error = new Error("SUPPLIER_RESEARCH_EXISTING_SCHEMA_REVIEW_REQUIRED");
    error.statusCode = 409; throw error;
  }
  const resumableExisting=existing&&existing.schema===RESEARCH_JOB_SCHEMA&&existing.manualOnly!==true&&!["complete","committed","cancelled","failed"].includes(existingStatus)&&text(existing.researchSignature)===researchSignature;
  if(resumableExisting&&!forceNewRun)return supplierResearchStepView(existing,actorId);

  // Failed scope reads are NOT an empty supplier portfolio.  If the database
  // is temporarily unavailable, do not start a fresh cycle over a false zero.
  const persistedSupplierRows = await listAutomationCandidates(scope.country, scope.region);
  // Load durable URL/domain suppression before rebuilding the preserved active
  // line-up.  This prevents a legacy DB row that still says approval_pending
  // from being resurrected after the operator blocked/purged that supplier.
  const persistentBlockedKeys=await persistentSupplierSuppressionKeys(scope),blockedSupplierKeys=Array.from(new Set(array(existing&&existing.blockedSupplierKeys).concat(persistentBlockedKeys).map(text).filter(Boolean)));
  const preservedCandidates=mergePreservedSupplierRows(array(existing&&existing.candidates),persistedSupplierRows).filter((row)=>supplierSurfaceDisposition(row,blockedSupplierKeys).state==="active"),preservedHolding=array(existing&&existing.supplierHoldingCandidates),preservedBlocked=array(existing&&existing.supplierBlockedCandidates),knownSupplierKeys=new Set();
  for(const row of array(persistedSupplierRows).concat(array(existing&&existing.candidates),preservedHolding,preservedBlocked)){const key=supplierResearchRootKey(row);if(key)knownSupplierKeys.add(key);}
  // maxCandidates is the maximum NEW supplier candidates for THIS run.
  // It is not a lifetime/cumulative ledger ceiling. Existing supplier rows are
  // preserved and every new research run may append up to another 1..50 novel
  // suppliers after URL/domain deduplication and operator suppression checks.
  const perRunCandidateLimit=Math.max(1,Math.min(50,Number(effective.maxCandidates||DEFAULT_MAX_CANDIDATES)));
  const newCandidateTarget=perRunCandidateLimit*researchRounds;
  const targetTotal=preservedCandidates.length+newCandidateTarget;

  const selectorInput={country:scope.country,region:scope.region==="NATIONWIDE"?undefined:scope.region,scopeAuthority:"administrator-selected",ignoreRequestGeo:true,categoryWeights:context.effectiveCategoryWeights,policyHints:{priorityDirections:array(context.policyControl&&context.policyControl.priorityDirections),avoidDirections:array(context.policyControl&&context.policyControl.avoidDirections),manualPriorityTargets:array(context.policyControl&&context.policyControl.manualPriorityTargets),manualBlockedTargets:array(context.policyControl&&context.policyControl.manualBlockedTargets),finalDecision:text(context.policyControl&&context.policyControl.finalDecision)},signalPlanVersion:"persisted-staged-research"},basePlan=augmentAdministratorPriorityResearchPlan(augmentTourRightResearchPlan(RegionalSelector.createSupplierResearchPlan(selectorInput),scope,context.policyControl),scope,Object.assign({},context.policyControl,{researchDirective:text(effective.researchDirective)})),plan=researchRoundIndex>1?selectSingleSupplierResearchRound(expandSupplierResearchRounds(basePlan,scope,researchRoundIndex),researchRoundIndex):expandSupplierResearchRounds(basePlan,scope,researchRounds),now=iso(),manualRegistry=await manualSupplierRegistry(scope),manualSeeds=activeManualSupplierSeeds(manualRegistry);
  const novelSeeds=filterKnownSupplierItems(manualSeeds.concat(array(plan.seeds)),knownSupplierKeys);
  // A scheduled provider cooldown must not suppress the independent Sanmaru
  // source, or alter a human-initiated research plan. These values were missing
  // in earlier deployed builds, causing ReferenceError on each NEW job.
  // Persisted across successive five-round cycles: no supplier category in
  // a large country plan is permanently starved by always selecting query 1.
  const scheduledQueryCycleIndex=text(actorId)==='scheduled-automation'
    ? Math.max(0,Math.floor(Number(raw.scheduledQueryCycleIndex)||0)):0;
  const cooldowns=text(actorId)==="scheduled-automation"?plain(raw.scheduledProviderCooldowns):{};
  const suppressedScheduledLanes=["google","naver"].filter(lane=>Date.parse(text(cooldowns[lane]))>Date.now());
  // Zero-new-spend policy: scheduled supplier research must not consume a
  // potentially billable Google Custom Search API. No environment override
  // can re-enable a billable SCHEDULED search; manual search is unchanged.
  // Explicit zero-new-spend rule for scheduled countries: the prior
  // environment override could unexpectedly activate billable Google calls.
  // It remains available to the existing human/manual workflow only.
  // Paid fallback is a distinct, deliberate AFTER-FREE job. A scheduled
  // worker must never receive Google tasks in its five free rounds.
  const scheduled=text(actorId)==="scheduled-automation";
  const paidRecovery=scheduled&&raw.scheduledPaidRecovery===true;
  const noBillableSearch=scheduled&&!paidRecovery;
  const enabledTasks=array(plan.tasks).filter(task=>
    !suppressedScheduledLanes.includes(lower(plain(task).lane)) &&
    (!scheduled || (paidRecovery?lower(plain(task).lane)==='google':lower(plain(task).lane)!=='google')));
  const searchPlanTasks=noBillableSearch?
    scheduledSupplierSearchTasks(enabledTasks,researchRoundIndex+5*scheduledQueryCycleIndex,
      AutoResearchPolicy.SCHEDULED_SUPPLIER_QUERIES_PER_ROUND):paidRecovery?
    enabledTasks.slice(0,10):
    // Manual run: finish its local/free searches BEFORE at most 5 allowed
    // Google lookups; the budget guard owns the final cumulative quota.
    enabledTasks.filter(task=>lower(plain(task).lane)!=='google').concat(
      enabledTasks.filter(task=>lower(plain(task).lane)==='google'));
  const initialStatus=newCandidateTarget<=0?"complete":(searchPlanTasks.length?"searching":"inspecting");
  const job={schema:RESEARCH_JOB_SCHEMA,version:VERSION,jobId:"country_research_"+sha256(now+"|"+scope.country+"|"+scope.region+"|"+Math.random()).slice(0,20),previousJobId:text(existing&&existing.jobId)||null,newRunToken:text(raw.newRunToken)||null,status:initialStatus,startedAt:now,createdAt:now,finishedAt:newCandidateTarget<=0?now:null,scope,effective:Object.assign({},effective,{researchRounds}),researchRounds,researchRoundIndex,researchSignature,selectorInput,scheduledFallbackCooldowns:cooldowns,scheduledQueryCycleIndex,liveFallbackCallCount:0,liveFallbackDisabled:false,researchPlanVersion:plan.researchPlanVersion||plan.version||null,planRows:array(plan.rows),planDiagnostics:Object.assign({},plain(plan.diagnostics),{manualPinnedSuppliers:manualSeeds.length,cumulativeResearch:true,preserveExistingSuppliers:true,preserveExistingHoldingSuppliers:true,preserveExistingBlockedSuppliers:true,skipDuplicateSupplierResearch:true,preservedExistingSupplierCount:preservedCandidates.length,preservedHoldingSupplierCount:preservedHolding.length,preservedBlockedSupplierCount:preservedBlocked.length,targetTotalCandidates:targetTotal,perRunCandidateLimit,newCandidateTarget,researchRounds,scheduledProviderCooldowns:suppressedScheduledLanes,noBillableSearch,googleAutoDisabledForCost:noBillableSearch,scheduledSearchTaskBudget:scheduled?(paidRecovery?10:AutoResearchPolicy.SCHEDULED_SUPPLIER_QUERIES_PER_ROUND):null,scheduledPaidRecovery:paidRecovery,paidSearchAfterFree:scheduled||!paidRecovery,scheduledQueryCycleIndex,selectedSearchTasks:searchPlanTasks.length,totalSearchPlanTasks:enabledTasks.length}),searchTasks:newCandidateTarget>0?searchPlanTasks:[],searchCursor:0,blockedSupplierKeys,knownSupplierKeys:Array.from(knownSupplierKeys),manualSupplierCount:manualSeeds.length,manualOnly:false,preservedCandidates,newCandidateTarget,perRunCandidateLimit,targetTotalCandidates:targetTotal,rawCandidates:mergeResearchItems([],novelSeeds,SUPPLIER_RAW_LIMIT,blockedSupplierKeys),supplierHoldingCandidates:mergeSupplierHolding(preservedHolding,novelSeeds,blockedSupplierKeys,300),supplierBlockedCandidates:mergeSupplierBlocked(preservedBlocked,novelSeeds,blockedSupplierKeys,300),inspectionPool:[],inspectCursor:0,inspectedCandidates:[],reviewPool:[],rankQueue:[],rankCursor:0,rankAttempt:0,rankedEntries:[],newCandidates:[],candidates:preservedCandidates,trace:[{source:"research-job",status:newCandidateTarget<=0?"target_already_filled":"cumulative_started",at:now,queries:array(plan.rows).length,tasks:newCandidateTarget>0?searchPlanTasks.length:0,snapshotSeeds:array(plan.seeds).length,manualPinnedSeeds:manualSeeds.length,preservedExistingSuppliers:preservedCandidates.length,preservedHoldingSuppliers:preservedHolding.length,preservedBlockedSuppliers:preservedBlocked.length,newCandidateTarget,researchRounds,targetTotalCandidates:targetTotal,duplicateResearchSkipped:true}],errors:[],lastError:null,marketSignals:{active:context.marketSignalPlan.active===true,categoryWeights:plain(context.marketSignalPlan.categoryWeights)},policyControl:{active:context.policyControl&&context.policyControl.active===true,categoryWeights:plain(context.policyControl&&context.policyControl.categoryWeights),priorityDirections:array(context.policyControl&&context.policyControl.priorityDirections),avoidDirections:array(context.policyControl&&context.policyControl.avoidDirections),manualPriorityTargets:array(context.policyControl&&context.policyControl.manualPriorityTargets),manualBlockedTargets:array(context.policyControl&&context.policyControl.manualBlockedTargets),finalDecision:text(context.policyControl&&context.policyControl.finalDecision)}};
  if(newCandidateTarget>0&&!job.searchTasks.length){job.inspectionPool=RegionalSelector.prepareSupplierInspectionPool(job.rawCandidates,Object.assign({},selectorInput,{limit:Math.min(SUPPLIER_INSPECTION_LIMIT,Math.max(80,newCandidateTarget*4))}));job.status="inspecting";}
  if (existing && text(existing.jobId) !== text(job.jobId)) await archiveSupplierResearchCycle(existing, actorId);
  await saveResearchJob(job,actorId);return supplierResearchStepView(job,actorId);
}
async function researchJobStatus(input) { const scope = researchScope(input); return publicResearchJob(await researchJobRule(scope)); }
// Shared, durable provider-only lease. It is not a country-wide pause and it
// never turns a free directory hit into a trusted seller. CAS ensures parallel
// scheduled country functions cannot all hit the same public WDQS endpoint.
async function claimPublicSupplierQuerySlot() {
  const id='igdc_supplier_provider_cooldown_global_v1', now=Date.now();
  try {
    const rows=array(await SlotStore.select('gslot_policies',
      'select=id,rule,updated_at&id=eq.'+encodeURIComponent(id)+'&limit=1'));
    const prior=rows[0]||null, rule=plain(prior&&prior.rule);
    const until=Date.parse(text(rule.freeSourceLeaseUntil))||0;
    if(until>now)return {allowed:false,reason:'global_cooldown',retryAt:rule.freeSourceLeaseUntil};
    const revision=new Date(Math.max(now,(Date.parse(text(prior&&prior.updated_at))||0)+1)).toISOString();
    const next=Object.assign({},rule,{freeSourceLeaseUntil:new Date(now+30*1000).toISOString(),updatedAt:revision});
    let written;
    if(prior){
      written=await SlotStore.update('gslot_policies',
        'id=eq.'+encodeURIComponent(id)+'&updated_at=eq.'+encodeURIComponent(text(prior.updated_at)),
        {rule:next,updated_at:revision,updated_by:'scheduled-automation'});
    }else{
      written=await SlotStore.insert('gslot_policies',{
        id,name:'공유 검색 제공업체 예약 호출량 보호',scope_hub:'country-supplier-provider-guard',
        scope_country:null,scope_region:null,enabled:true,rule:next,
        created_at:revision,updated_at:revision,updated_by:'scheduled-automation'
      },'resolution=ignore-duplicates,return=representation');
    }
    return array(written).length===1 ? {allowed:true,reason:'claimed',retryAt:next.freeSourceLeaseUntil} :
      {allowed:false,reason:'concurrent_claim'};
  }catch(_error){return {allowed:false,reason:'guard_unavailable'};}
}
// Prefer a healthy independent public directory when the other public
// provider has a persisted quota/error cooldown. Otherwise rotate across
// countries/rounds without requesting any paid search or OpenAI credit.
function preferPublicOsm(job){
  const cooldowns=plain(job&&job.scheduledFallbackCooldowns),now=Date.now();
  const wikiBlocked=(Date.parse(text(cooldowns.wikidata))||0)>now;
  const osmBlocked=(Date.parse(text(cooldowns.osm))||0)>now;
  if(wikiBlocked!==osmBlocked)return wikiBlocked;
  return (Math.max(1,Number(job&&job.researchRoundIndex)||1)+
    Number(job&&job.liveFallbackCallCount||0)+
    Number(job&&job.scheduledQueryCycleIndex||0))%2===0;
}
async function advanceResearchJob(actorId, input, event) {
  const scope = researchScope(input), job = await researchJobRule(scope,actorId); if (!job || job.schema !== RESEARCH_JOB_SCHEMA) { const error = new Error("진행 중인 국가 책임 공급업체 리서치 작업이 없습니다."); error.statusCode = 404; throw error; }
  if (["complete","committed"].includes(job.status)) return supplierResearchStepView(job,actorId);
  const selectorInput = Object.assign({}, plain(job.selectorInput), { country: scope.country, region: scope.region === "NATIONWIDE" ? undefined : scope.region });
  try {
    if (job.status === "searching") {
      // Migrate ONLY unexecuted manual tasks: finish local/free provider
      // searches before the permitted five Google calls. Previously found
      // supplier evidence and the completed search cursor are immutable.
      if(text(actorId)!=='scheduled-automation' &&
         plain(job.planDiagnostics).manualFreeFirstReordered!==true){
        const cursor=Math.max(0,Math.min(array(job.searchTasks).length,Number(job.searchCursor||0)));
        const done=array(job.searchTasks).slice(0,cursor),pending=array(job.searchTasks).slice(cursor);
        job.searchTasks=done.concat(pending.filter(row=>lower(plain(row).lane)!=='google'),
          pending.filter(row=>lower(plain(row).lane)==='google'));
        job.planDiagnostics=Object.assign({},plain(job.planDiagnostics),{
          manualFreeFirstReordered:true,manualFreeFirstCursorPreserved:cursor});
      }
      // Older deployed jobs may contain dozens of outstanding searches from
      // the pre-budget plan. Keep the exact completed prefix/cursor and all
      // already found candidates, but narrow only the UNEXECUTED tail once.
      // This makes the new bounded research policy effective on deployment
      // without deleting research jobs or resetting manual work.
      if(text(actorId)==='scheduled-automation' &&
         plain(job.planDiagnostics).scheduledPendingRebudgetApplied!==true){
        const cursor=Math.max(0,Math.min(array(job.searchTasks).length,Number(job.searchCursor||0)));
        const prefix=array(job.searchTasks).slice(0,cursor),pending=array(job.searchTasks).slice(cursor),
          selected=scheduledSupplierSearchTasks(pending,Number(job.researchRoundIndex||1)+5*Number(job.scheduledQueryCycleIndex||0),
            AutoResearchPolicy.SCHEDULED_SUPPLIER_QUERIES_PER_ROUND);
        if(selected.length<pending.length)job.searchTasks=prefix.concat(selected);
        job.planDiagnostics=Object.assign({},plain(job.planDiagnostics),{
          scheduledPendingRebudgetApplied:true,
          scheduledPendingTasksBefore:pending.length,
          scheduledPendingTasksAfter:selected.length,
          preservedSearchCursor:cursor});
      }
      const task = array(job.searchTasks)[Number(job.searchCursor || 0)];
      if (!task) {
        // When all real search lanes were empty and a shared public-query
        // lease was busy, do NOT lose this country's only free search chance.
        // Retry this final, read-only lookup in a later scheduled tick;
        // preserve the current job and every completed search cursor.
        if(job.deferredFreeFallback===true &&
            Number(job.liveFallbackCallCount||0)<(text(actorId)==='scheduled-automation'?1:2) && job.liveFallbackDisabled!==true &&
            FreeSupplierSearch.configured()){
          const slot=await claimPublicSupplierQuerySlot();
          if(!slot.allowed){
            job.freeFallbackRetryAt=slot.retryAt||new Date(Date.now()+2*60*1000).toISOString();
            job.trace=array(job.trace).concat([{at:iso(),source:'free-search-gate',
              status:slot.reason,count:0,retryAt:job.freeFallbackRetryAt,
              postponedNotDiscarded:true}]).slice(-240);
            await saveResearchJob(job,actorId);
            return supplierResearchStepView(job,actorId);
          }
          const offset=((Math.floor(Math.max(0,Number(job.scheduledQueryCycleIndex)||0))%3)*5+
            (Math.max(1,Math.min(5,Number(job.researchRoundIndex)||1))-1))*24;
          const alternative=await FreeSupplierSearch.search({supplyLane:'deferred-official-web'},scope,
            {timeoutMs:AutoResearchPolicy.FREE_DIRECTORY_TIMEOUT_MS,offset,
              preferOsm:preferPublicOsm(job)});
          job.liveFallbackCallCount=Number(job.liveFallbackCallCount||0)+1;
          job.deferredFreeFallback=false;job.freeFallbackRetryAt=null;
          const safeItems=array(alternative.items).filter(item=>!SupplierSourceGuard.reason(researchCandidateUrl(item)));
          const novelItems=filterKnownSupplierItems(safeItems,new Set(array(job.knownSupplierKeys)));
          job.supplierHoldingCandidates=mergeSupplierHolding(job.supplierHoldingCandidates,novelItems,job.blockedSupplierKeys,300);
          job.supplierBlockedCandidates=mergeSupplierBlocked(job.supplierBlockedCandidates,novelItems,job.blockedSupplierKeys,300);
          job.rawCandidates=mergeResearchItems(job.rawCandidates,novelItems,SUPPLIER_RAW_LIMIT,job.blockedSupplierKeys);
          job.trace=array(job.trace).concat([{at:iso(),source:text(alternative.provider)||'wikidata',status:text(alternative.status),
            count:safeItems.length,returned:safeItems.length,novel:novelItems.length,
            rawBindings:Number(alternative.rawBindings||0),rejected:plain(alternative.rejected),
            elapsedMs:Number(alternative.elapsedMs||0),offset,deferredRecovered:true,retryAfterMs:Number(alternative.retryAfterMs||0),httpStatus:Number(alternative.httpStatus||0),
            duplicateExistingSkipped:Math.max(0,safeItems.length-novelItems.length)}]).slice(-240);
        }
        job.inspectionPool=RegionalSelector.prepareSupplierInspectionPool(job.rawCandidates,
          Object.assign({},selectorInput,{limit:Math.min(SUPPLIER_INSPECTION_LIMIT,
          Math.max(80,Number(job.newCandidateTarget||job.effective&&job.effective.maxCandidates||DEFAULT_MAX_CANDIDATES)*2))}));
        job.status='inspecting';job.inspectCursor=0;
      }
      else {
        if(task.lane==='google' && job.deferredFreeFallback===true){
          const slot=await claimPublicSupplierQuerySlot();
          if(!slot.allowed){
            job.freeFallbackRetryAt=slot.retryAt||new Date(Date.now()+30*1000).toISOString();
            await saveResearchJob(job,actorId);
            return supplierResearchStepView(job,actorId);
          }
          const offset=((Math.floor(Math.max(0,Number(job.scheduledQueryCycleIndex)||0))%3)*5+
            (Math.max(1,Math.min(5,Number(job.researchRoundIndex)||1))-1))*24;
          const alternative=await FreeSupplierSearch.search({supplyLane:'deferred-before-paid'},scope,{
            timeoutMs:AutoResearchPolicy.FREE_DIRECTORY_TIMEOUT_MS,offset,
            preferOsm:preferPublicOsm(job)});
          job.liveFallbackCallCount=Number(job.liveFallbackCallCount||0)+1;
          job.deferredFreeFallback=false;job.freeFallbackRetryAt=null;
          const safeItems=array(alternative.items).filter(item=>!SupplierSourceGuard.reason(researchCandidateUrl(item)));
          const novelItems=filterKnownSupplierItems(safeItems,new Set(array(job.knownSupplierKeys)));
          job.supplierHoldingCandidates=mergeSupplierHolding(job.supplierHoldingCandidates,novelItems,job.blockedSupplierKeys,300);
          job.supplierBlockedCandidates=mergeSupplierBlocked(job.supplierBlockedCandidates,novelItems,job.blockedSupplierKeys,300);
          job.rawCandidates=mergeResearchItems(job.rawCandidates,novelItems,SUPPLIER_RAW_LIMIT,job.blockedSupplierKeys);
          job.trace=array(job.trace).concat([{at:iso(),source:text(alternative.provider)||'wikidata',
            status:text(alternative.status),count:safeItems.length,returned:safeItems.length,novel:novelItems.length,
            offset,deferredRecovered:true,beforePaidGoogle:true,elapsedMs:Number(alternative.elapsedMs||0),
            httpStatus:Number(alternative.httpStatus||0),retryAfterMs:Number(alternative.retryAfterMs||0)}]).slice(-240);
          // A fresh FREE lead requires actual inspection BEFORE the first
          // paid request. It may prove enough verified responsible sellers.
          // Preserve every remaining Google task in the checkpoint for audit,
          // but finish this free supplier cycle without executing them.
          if(novelItems.length){
            job.inspectionPool=RegionalSelector.prepareSupplierInspectionPool(job.rawCandidates,
              Object.assign({},selectorInput,{limit:Math.min(SUPPLIER_INSPECTION_LIMIT,
              Math.max(80,Number(job.newCandidateTarget||job.effective&&job.effective.maxCandidates||DEFAULT_MAX_CANDIDATES)*2))}));
            job.status='inspecting';job.inspectCursor=0;
            job.planDiagnostics=Object.assign({},plain(job.planDiagnostics),{
              paidGoogleDeferredForFreshFreeLeads:true,freeLeadsAwaitingVerification:novelItems.length});
          }
          await saveResearchJob(job,actorId);
          return supplierResearchStepView(job,actorId);
        }
        const matchingGoogleTrace = task.lane === "sanmaru" ? array(job.trace).slice().reverse().find((row) => row && row.source === "google" && text(row.query) === text(task.query)) : null;
        const externalFallback = scope.country !== "KR" && task.lane === "sanmaru" && (!matchingGoogleTrace || matchingGoogleTrace.status !== "ok" || Number(matchingGoogleTrace.count || matchingGoogleTrace.returned || 0) <= 0);
        const result = await RegionalSelector.searchSupplierResearchStep(event || {}, Object.assign({}, selectorInput, { task, externalFallback, billingActor:text(actorId)==='scheduled-automation'?'auto':'manual', limit: Number(job.effective && job.effective.maxCandidates || DEFAULT_MAX_CANDIDATES), timeoutMs: 7000 }));
        // A search-link/Google Workspace result is not a seller. Reject it
        // BEFORE private inspection and ledger writes; do not just hide it on
        // the administrator's product page after it has contaminated research.
        const primaryItems=array(result.items).filter(item=>!SupplierSourceGuard.reason(researchCandidateUrl(item)));
        let searchItems=primaryItems,liveTrace=null;
        const liveAllowed=task.lane==='sanmaru' &&
          primaryItems.length===0 && !job.liveFallbackDisabled &&
          Number(job.liveFallbackCallCount||0)<(text(actorId)==='scheduled-automation'?1:2) &&
          FreeSupplierSearch.configured();
        // A public Wikidata query is bounded to one call per country cycle.
        // Results are leads only; no substitute for official-store checks.
        if(liveAllowed){
          const slot=await claimPublicSupplierQuerySlot();
          if(slot.allowed){
            const offset=((Math.floor(Math.max(0,Number(job.scheduledQueryCycleIndex)||0))%3)*5+
            (Math.max(1,Math.min(5,Number(job.researchRoundIndex)||1))-1))*24;
            const alternative=await FreeSupplierSearch.search(task,scope,{timeoutMs:AutoResearchPolicy.FREE_DIRECTORY_TIMEOUT_MS,offset,
              preferOsm:preferPublicOsm(job)});
            job.liveFallbackCallCount=Number(job.liveFallbackCallCount||0)+1;
            searchItems=array(alternative.items).filter(item=>!SupplierSourceGuard.reason(researchCandidateUrl(item)));
            job.deferredFreeFallback=false;job.freeFallbackRetryAt=null;
            liveTrace={at:iso(),source:text(alternative.provider)||'wikidata',status:text(alternative.status),count:searchItems.length,
              query:text(task.query).slice(0,300),fallbackFor:'sanmaru',publicDirectoryOnly:true,
              offset,realHttpSearch:true,retryAfterMs:Number(alternative.retryAfterMs||0),httpStatus:Number(alternative.httpStatus||0),rawBindings:Number(alternative.rawBindings||0),
              rejected:plain(alternative.rejected),elapsedMs:Number(alternative.elapsedMs||0)};
            if(['http_401','http_403','http_422','http_429','not_configured'].includes(lower(alternative.status)))
              job.freeProviderWarning={provider:text(alternative.provider)||'wikidata',status:text(alternative.status)};
          }else{
            job.deferredFreeFallback=true;
            job.freeFallbackRetryAt=slot.retryAt||new Date(Date.now()+2*60*1000).toISOString();
            liveTrace={at:iso(),source:'free-search-gate',status:slot.reason,count:0,
              retryAt:job.freeFallbackRetryAt,freeSearchSkipped:true,postponedNotDiscarded:true,realHttpSearch:false};
          }
        }
        const novelItems=filterKnownSupplierItems(searchItems,new Set(array(job.knownSupplierKeys)));
        if(liveTrace&&['wikidata','osm'].includes(liveTrace.source))Object.assign(liveTrace,{
          returned:searchItems.length,novel:novelItems.length,duplicateExistingSkipped:Math.max(0,searchItems.length-novelItems.length)});
        job.supplierHoldingCandidates=mergeSupplierHolding(job.supplierHoldingCandidates,novelItems,job.blockedSupplierKeys,300); job.supplierBlockedCandidates=mergeSupplierBlocked(job.supplierBlockedCandidates,novelItems,job.blockedSupplierKeys,300); job.rawCandidates = mergeResearchItems(job.rawCandidates, novelItems, SUPPLIER_RAW_LIMIT, job.blockedSupplierKeys);
        job.trace = array(job.trace).concat([Object.assign({ at: iso(), attempt: Number(task.attempt || 0), returned:Number(array(result.items).length), rejectedNonSeller:Number(array(result.items).length-primaryItems.length), novel:Number(novelItems.length), duplicateExistingSkipped:Math.max(0,searchItems.length-novelItems.length) }, plain(result.trace))].concat(liveTrace?[liveTrace]:[])); job.searchCursor = Number(job.searchCursor || 0) + 1;
        // An absent provider key or a confirmed Google API permission denial
        // will fail identically for EVERY remaining query in this country.
        // Skip only this unavailable provider lane for the CURRENT scheduled
        // research cycle and let the independent Sanmaru tasks run sooner.
        // Administrator research jobs and all future cycles remain unchanged.
        const providerStatus=lower(result.status);
        const permissionDenied=task.lane==='google' && providerStatus==='http_403' &&
          /does not have (?:the )?access to custom search json api|custom search (?:json )?api.{0,100}(?:disabled|not (?:used|enabled)|not authorized)|api key not valid|permission.denied/i.test(text(result.detail));
        // Account-level quota (429) and 403 must not be retried for every
        // remaining query in this country round. Keep Sanmaru and any other
        // independently configured lane. A NEW cycle may probe the provider
        // again: do not permanently disable or alter any API credentials.
        const providerQuota=providerStatus==='http_429';
        const providerAccessDenied=providerStatus==='http_403';
        const providerUnavailable=['google','naver'].includes(task.lane) &&
          (providerStatus==='not_configured'||permissionDenied||providerQuota||providerAccessDenied||
           (task.lane==='google'&&['google_permission_cooldown','country_paid_supplier_limit_reached'].includes(providerStatus)));
        if(providerUnavailable){
          const prefix=job.searchTasks.slice(0,job.searchCursor),tail=job.searchTasks.slice(job.searchCursor);
          const retained=tail.filter(row=>plain(row).lane!==task.lane),skippedTasks=tail.length-retained.length;
          job.searchTasks=prefix.concat(retained);
          job.trace=array(job.trace).concat([{at:iso(),source:'scheduled-provider-fallback',
            status:providerQuota?'provider_quota_short_circuit':providerStatus==='not_configured'?'provider_not_configured':providerStatus==='country_paid_supplier_limit_reached'?'country_budget_exhausted':'provider_permission_denied',
            provider:task.lane,skippedTasks,fallback:'sanmaru',privateResearchOnly:true}]);
          job.providerWarnings=Object.assign({},plain(job.providerWarnings),{
            [task.lane==='google'?'googleProviderUnavailable':'naverProviderUnavailable']:true
          });
        }
        // In Node fetch() failures often arrive as TypeError("fetch failed").
        // The provider wrapper reports that as "typeerror", not "network";
        // without this scheduler-only guard, automatic searches consumed those
        // tasks permanently with zero sellers. Retry later in the persisted
        // queue (never in a request-time loop). No retry on permission denial,
        // missing credentials, or an ordinary legitimate empty result.
        const scheduledTransportFailure=text(actorId)==="scheduled-automation" &&
          /^(?:typeerror|fetch_failed|fetch failed|econnreset|etimedout|eai_again|enotfound|socket(?: hang up)?|network_error)$/i.test(text(result.status));
        const retryLimit=scheduledTransportFailure?2:1;
        if (!providerUnavailable && (retryableResearchStatus(result.status)||scheduledTransportFailure) && Number(task.attempt || 0)<retryLimit)
          job.searchTasks.push(Object.assign({},task,{attempt:Number(task.attempt||0)+1,retryOf:Number(job.searchCursor||0)-1}));
        if (job.searchCursor >= array(job.searchTasks).length &&
            !(text(actorId)==='scheduled-automation' && job.deferredFreeFallback===true &&
              Number(job.liveFallbackCallCount||0)<1 && job.liveFallbackDisabled!==true)) {
          job.inspectionPool=RegionalSelector.prepareSupplierInspectionPool(job.rawCandidates,
            Object.assign({},selectorInput,{limit:Math.min(SUPPLIER_INSPECTION_LIMIT,
            Math.max(80,Number(job.newCandidateTarget||job.effective&&job.effective.maxCandidates||DEFAULT_MAX_CANDIDATES)*2))}));
          job.status='inspecting';job.inspectCursor=0;
        }
        // Otherwise keep SEARCHING with searchCursor at the end, so the
        // deferred free-source branch runs on the NEXT scheduled tick.

      }
    } else if (job.status === "inspecting") {
      const batch = array(job.inspectionPool).slice(Number(job.inspectCursor || 0), Number(job.inspectCursor || 0) + 3);
      if (!batch.length) {
        job.reviewPool=preservePinnedReviewPool(RegionalSelector.buildSupplierReviewPool(job.rawCandidates,job.inspectedCandidates,Object.assign({},selectorInput,{limit:Math.min(SUPPLIER_REVIEW_LIMIT,Math.max(Number(job.newCandidateTarget||job.effective&&job.effective.maxCandidates||DEFAULT_MAX_CANDIDATES)*2,60))})),array(job.inspectedCandidates).concat(array(job.rawCandidates)));
        job.rankQueue=supplierRankEntries(job.reviewPool,Math.max(0,Number(job.newCandidateTarget!=null?job.newCandidateTarget:(job.effective&&job.effective.maxCandidates)||DEFAULT_MAX_CANDIDATES)),plain(job.selectorInput).policyHints).map((row)=>row.item);job.status="ranking";job.rankCursor=0;job.rankAttempt=0;
      } else {
        const inspected = await RegionalSelector.inspectSupplierResearchStep(batch, Object.assign({},selectorInput,{timeoutMs:6500})); job.inspectedCandidates = mergeResearchItems(job.inspectedCandidates, inspected.items, 300); job.inspectCursor = Number(job.inspectCursor || 0) + batch.length; job.trace = array(job.trace).concat([{ source: "page-evidence-inspection", status: "ok", at: iso(), count: array(inspected.items).length, done: job.inspectCursor, total: array(job.inspectionPool).length }]);
        if(job.inspectCursor>=array(job.inspectionPool).length){job.reviewPool=preservePinnedReviewPool(RegionalSelector.buildSupplierReviewPool(job.rawCandidates,job.inspectedCandidates,Object.assign({},selectorInput,{limit:Math.min(SUPPLIER_REVIEW_LIMIT,Math.max(Number(job.newCandidateTarget||job.effective&&job.effective.maxCandidates||DEFAULT_MAX_CANDIDATES)*2,60))})),array(job.inspectedCandidates).concat(array(job.rawCandidates)));job.rankQueue=supplierRankEntries(job.reviewPool,Math.max(0,Number(job.newCandidateTarget!=null?job.newCandidateTarget:(job.effective&&job.effective.maxCandidates)||DEFAULT_MAX_CANDIDATES)),plain(job.selectorInput).policyHints).map((row)=>row.item);job.status="ranking";job.rankCursor=0;job.rankAttempt=0;}
      }
    } else if (job.status === "ranking") {
      const start = Number(job.rankCursor || 0), batch = array(job.rankQueue).slice(start, start + 3);
      if (!batch.length) job.status = "complete";
      else {
        const ai = await openAiAssessment(batch, scope, 22000);
        if (ai.error && retryableResearchStatus(ai.error) && Number(job.rankAttempt || 0) < 1) { job.rankAttempt = Number(job.rankAttempt || 0) + 1; job.trace = array(job.trace).concat([{ source: ai.provider === "local_evidence_rules" ? "local-evidence-ranking" : "openai-ranking", status: "retry_scheduled", at: iso(), batchStart: start, error: ai.error }]); }
        else { for (let index = 0; index < batch.length; index += 1) job.rankedEntries.push({ item: batch[index], originalIndex: start + index, assessment: Object.assign({ provider: ai.provider, model: ai.model }, ai.assessments[index] || deterministicAssessment([batch[index]])[0]) }); job.rankCursor = start + batch.length; job.rankAttempt = 0; job.trace = array(job.trace).concat([{ source: ai.provider === "local_evidence_rules" ? "local-evidence-ranking" : "openai-ranking", status: ai.error ? "deterministic_fallback_after_retry" : "ok", at: iso(), batchStart: start, count: batch.length, error: ai.error || null }]); if (job.rankCursor >= array(job.rankQueue).length) job.status = "complete"; }
      }
      if(job.status==="complete"){const rankedAll=array(job.rankedEntries).sort((a,b)=>Number(b.item&&b.item.adminPinned===true)-Number(a.item&&a.item.adminPinned===true)||Number(b.assessment.approvalReady===true)-Number(a.assessment.approvalReady===true)||Number(b.assessment.hardGatePassed===true)-Number(a.assessment.hardGatePassed===true)||Number(b.assessment.trustScore||b.assessment.score||0)-Number(a.assessment.trustScore||a.assessment.score||0)||supplierPolicyAffinity(b.item,plain(job.selectorInput).policyHints)-supplierPolicyAffinity(a.item,plain(job.selectorInput).policyHints)||Number(b.assessment.commercialScore||0)-Number(a.assessment.commercialScore||0)||itemTitle(a.item).localeCompare(itemTitle(b.item))),seenRanked=new Set(),known=new Set(array(job.knownSupplierKeys)),ranked=rankedAll.filter((entry)=>{const key=supplierResearchRootKey(entry&&entry.item);if(!key||known.has(key)||seenRanked.has(key))return false;seenRanked.add(key);return true;}).slice(0,Math.max(0,Number(job.newCandidateTarget||0)));job.newCandidates=ranked.map((entry,index)=>stagedCandidateRow(entry,index+1));job.candidates=reindexCandidateRows(array(job.preservedCandidates).concat(job.newCandidates));job.finishedAt=iso();}
    }
    job.lastError = null; await saveResearchJob(job, actorId); return supplierResearchStepView(job,actorId);
  } catch (error) {
    job.lastError = { at: iso(), stage: job.status, message: text(error && error.message), code: text(error && error.code) || null }; job.errors = array(job.errors).concat([job.lastError]);
    try { await saveResearchJob(job, actorId); } catch (_saveError) {}
    throw error;
  }
}
async function commitResearchJob(actorId, input) {
  const scope = researchScope(input), job = await researchJobRule(scope,actorId); if (!job || !["complete","committed"].includes(job.status) || !array(job.candidates).length) { const error = new Error("실행 가능한 완료 리서치 결과가 없습니다. 단계별 검색·증빙·근거 기반 평가를 먼저 완료하세요."); error.statusCode = 409; throw error; }
  if (job.status === "committed" && job.commit && job.commit.result) return job.commit.result;
  const newCandidates=array(job.candidates).filter((row)=>row&&row.preservedExisting!==true);
  // Scheduled five-round research can produce up to 250 new supplier entries.
  // The existing administrator commit accepts only the first 50. Commit the
  // scheduler's entries in small, durable, idempotent chunks instead of either
  // silently dropping 200 entries or exhausting a Netlify scheduled invocation.
  if(text(actorId)==="scheduled-automation"){
    const CHUNK=8,cursor=Math.max(0,Math.min(newCandidates.length,Math.floor(Number(job.autoCommitCursor||0)))),batch=newCandidates.slice(cursor,cursor+CHUNK);
    let chunkReport=null;
    if(batch.length){
      chunkReport=await commitPreviewCandidates(actorId,{countryCode:scope.country,subdivisionCode:scope.region,candidates:batch,sourceRunId:job.jobId,sourceStartedAt:job.startedAt});
      if(!chunkReport||chunkReport.ok!==true||Number(plain(chunkReport.summary).persistenceFailed||0)>0){
        const error=new Error("scheduled_supplier_commit_chunk_failed_retry_same_cursor");error.statusCode=503;throw error;
      }
    }
    const summary=Object.assign({created:0,updated:0,held:0,manualPreserved:0,skipped:0},plain(job.autoCommitSummary));
    for(const field of Object.keys(summary))summary[field]+=Math.max(0,Number(plain(chunkReport&&chunkReport.summary)[field]||0));
    job.autoCommitSummary=summary;job.autoCommitCursor=cursor+batch.length;
    const complete=job.autoCommitCursor>=newCandidates.length;
    const result={ok:true,reportType:"igdc-country-scheduled-supplier-incremental-commit",scope,jobId:job.jobId,partial:!complete,
      committedCursor:job.autoCommitCursor,totalNewCandidates:newCandidates.length,remaining:newCandidates.length-job.autoCommitCursor,
      summary,chunkSummary:plain(chunkReport&&chunkReport.summary),manualPreserved:array(job.candidates).length-newCandidates.length,
      noAutomaticProductImport:true,automaticFrontMatch:false};
    if(complete){job.status="committed";job.commit={committedAt:iso(),committedBy:text(actorId),result};}
    await saveResearchJob(job,actorId);
    return result;
  }
  let result;
  if(newCandidates.length){
    result = await commitPreviewCandidates(actorId, { countryCode: scope.country, subdivisionCode: scope.region, candidates: newCandidates, sourceRunId: job.jobId, sourceStartedAt: job.startedAt });
    result=Object.assign({},result,{preservedExistingSuppliers:array(job.candidates).length-newCandidates.length,newSuppliersCommitted:newCandidates.length,duplicateResearchSkipped:true});
  }else{
    result={ok:true,reportType:"igdc-country-responsible-supplier-preview-commit",version:VERSION,runId:job.jobId,sourceRunId:job.jobId,scope,summary:{collected:0,considered:0,researchCandidates:0,evidenceReady:0,ranked:array(job.candidates).length,trustGatePassed:array(job.candidates).filter((row)=>row&&row.hardGatePassed===true).length,approvalReady:array(job.candidates).filter((row)=>row&&row.approvalReady===true).length,previewed:array(job.candidates).length,created:0,updated:0,held:0,manualPreserved:array(job.candidates).length,skipped:0,persistenceFailed:0},candidates:[],preservedExistingSuppliers:array(job.candidates).length,newSuppliersCommitted:0,duplicateResearchSkipped:true,note:"기존 조사 업체가 목표 수량을 이미 충족하여 중복 리서치·중복 저장 없이 기존 원장을 그대로 보존했습니다."};
  }
  job.status = "committed"; job.commit = { committedAt: iso(), committedBy: text(actorId), result }; await saveResearchJob(job, actorId); return result;
}


function productJobId(scope) { return PRODUCT_JOB_PREFIX + lower(scope.country) + "_" + lower(scope.region || "NATIONWIDE").replace(/[^a-z0-9_-]/g, "_"); }
function productRuntimeId(scope) { return PRODUCT_RUNTIME_PREFIX + lower(scope.country) + "_" + lower(scope.region || "NATIONWIDE").replace(/[^a-z0-9_-]/g, "_"); }
function productChunkScopeToken(scope){return lower(scope.country)+"_"+lower(scope.region||"NATIONWIDE").replace(/[^a-z0-9_-]/g,"_").slice(0,40);}
function productChunkJobToken(jobId){return sha256(text(jobId)).slice(0,18);}
function productChunkPrefix(scope,jobId,kind){return PRODUCT_CHUNK_PREFIX+productChunkScopeToken(scope)+"_"+productChunkJobToken(jobId)+"_"+lower(kind||"result")+"_";}
function productChunkId(scope,jobId,kind,index){return productChunkPrefix(scope,jobId,kind)+String(Math.max(0,Number(index)||0)).padStart(3,"0");}
async function productChunkRule(scope,jobId,kind,index){
  const id=productChunkId(scope,jobId,kind,index),rows=await SlotStore.request(SlotStore.rest("gslot_policies","select=id,rule,updated_at&id=eq."+encodeURIComponent(id)+"&limit=1"),{method:"GET"}),row=array(rows)[0],rule=plain(row&&row.rule);
  return rule&&rule.schema===PRODUCT_CHUNK_SCHEMA&&text(rule.jobId)===text(jobId)&&lower(rule.kind)===lower(kind)?Object.assign({},rule):{schema:PRODUCT_CHUNK_SCHEMA,version:VERSION,jobId:text(jobId),kind:lower(kind),index:Number(index)||0,rows:[]};
}
async function saveProductChunk(scope,jobId,kind,index,rowsInput,actorId){
  const now=iso(),rows=array(rowsInput).slice(0,PRODUCT_CHUNK_SIZE).map(compactProductWorkingRow),unsafeRule={schema:PRODUCT_CHUNK_SCHEMA,version:VERSION,jobId:text(jobId),kind:lower(kind),index:Number(index)||0,count:rows.length,rows,updatedAt:now,updatedBy:text(actorId)||"country-product-research-orchestrator"},rule=storageSafeJsonValue(unsafeRule,0),row={id:productChunkId(scope,jobId,kind,index),name:"국가 상품 리서치 "+lower(kind)+" 분할 원장",scope_hub:"country-product-reference-research-chunk",scope_country:scope.country,scope_region:scope.region==="NATIONWIDE"?null:scope.region,enabled:true,rule,updated_at:now,updated_by:rule.updatedBy};
  await SlotStore.insert("gslot_policies",row,"resolution=merge-duplicates,return=minimal");return rule;
}
async function removeProductChunks(scope,jobId){
  if(!text(jobId))return;for(const kind of ["discovery","result"]){const prefix=productChunkPrefix(scope,jobId,kind);try{await SlotStore.request(SlotStore.rest("gslot_policies","scope_hub=eq.country-product-reference-research-chunk&id=like."+encodeURIComponent(prefix+"*")),{method:"DELETE",headers:{Prefer:"return=minimal"}});}catch(_error){}}
}
function productChunkCountField(kind){return lower(kind)==="discovery"?"discoveryResultCount":"resultCount";}
function productChunkIdentityField(kind){return lower(kind)==="discovery"?"discoveryIdentities":"resultIdentities";}
async function appendProductChunkRows(job,kind,rowsInput,actorId){
  const scope=plain(job.scope),kindName=lower(kind),countField=productChunkCountField(kindName),identityField=productChunkIdentityField(kindName),known=new Set(array(job[identityField]).map(text).filter(Boolean)),incoming=[];
  for(const raw of array(rowsInput)){const row=compactProductWorkingRow(raw),identity=ProductRanking.productIdentity(row)||text(row.id);if(!identity||known.has(identity))continue;known.add(identity);incoming.push(Object.assign({},row,kindName==="result"?{researchCycleJobId:text(job.jobId)}:{}));}
  if(!incoming.length){job[identityField]=Array.from(known).slice(0,PRODUCT_PORTFOLIO_LIMIT);return{appended:[],count:Number(job[countField]||0)};}
  let count=Math.max(0,Number(job[countField]||0)),cursor=0,appended=[];
  while(cursor<incoming.length&&count<PRODUCT_PORTFOLIO_LIMIT){
    let chunkIndex=Math.floor(count/PRODUCT_CHUNK_SIZE),offset=count%PRODUCT_CHUNK_SIZE,chunk=await productChunkRule(scope,job.jobId,kindName,chunkIndex),chunkRows=array(chunk.rows);
    // If a prior request wrote this chunk but the small job checkpoint failed,
    // reconcile from the deterministic chunk before appending again.
    if(chunkRows.length>offset){count=chunkIndex*PRODUCT_CHUNK_SIZE+chunkRows.length;chunkIndex=Math.floor(count/PRODUCT_CHUNK_SIZE);offset=count%PRODUCT_CHUNK_SIZE;if(offset===0&&count<PRODUCT_PORTFOLIO_LIMIT){chunk=await productChunkRule(scope,job.jobId,kindName,chunkIndex);chunkRows=array(chunk.rows);}else chunkRows=array(chunk.rows);}
    const existingIds=new Set(chunkRows.map((row)=>ProductRanking.productIdentity(row)||text(row&&row.id)).filter(Boolean));
    const capacity=Math.max(0,PRODUCT_CHUNK_SIZE-chunkRows.length),take=[];
    while(cursor<incoming.length&&take.length<capacity&&count+take.length<PRODUCT_PORTFOLIO_LIMIT){const row=incoming[cursor++],identity=ProductRanking.productIdentity(row)||text(row.id);if(existingIds.has(identity))continue;existingIds.add(identity);take.push(Object.assign({},row,kindName==="result"?{researchResultIndex:count+take.length}:{}));}
    if(!take.length){if(capacity<=0){count=(chunkIndex+1)*PRODUCT_CHUNK_SIZE;continue;}break;}
    const saved=await saveProductChunk(scope,job.jobId,kindName,chunkIndex,chunkRows.concat(take),actorId);appended=appended.concat(take);count=chunkIndex*PRODUCT_CHUNK_SIZE+array(saved.rows).length;
  }
  job[countField]=Math.min(PRODUCT_PORTFOLIO_LIMIT,count);job[identityField]=Array.from(known).slice(0,PRODUCT_PORTFOLIO_LIMIT);job[kindName==="result"?"resultChunkCount":"discoveryChunkCount"]=Math.ceil(Number(job[countField]||0)/PRODUCT_CHUNK_SIZE);return{appended,count:Number(job[countField]||0)};
}
async function readProductChunkRange(job,kind,offsetInput,limitInput){
  const kindName=lower(kind),count=Math.max(0,Number(job[productChunkCountField(kindName)]||0)),offset=Math.max(0,Math.min(count,Number(offsetInput)||0)),limit=Math.max(0,Math.min(PRODUCT_STATUS_PAGE_LIMIT,Number(limitInput)||PRODUCT_STATUS_PAGE_LIMIT));if(!limit||offset>=count)return[];
  const end=Math.min(count,offset+limit),firstChunk=Math.floor(offset/PRODUCT_CHUNK_SIZE),lastChunk=Math.floor((end-1)/PRODUCT_CHUNK_SIZE),indexes=[];for(let i=firstChunk;i<=lastChunk;i++)indexes.push(i);const chunks=[];
  for(let pos=0;pos<indexes.length;pos+=PRODUCT_CHUNK_READ_CONCURRENCY){const group=indexes.slice(pos,pos+PRODUCT_CHUNK_READ_CONCURRENCY),settled=await Promise.all(group.map((index)=>productChunkRule(job.scope,job.jobId,kindName,index)));chunks.push(...settled);}
  const rows=[];for(const chunk of chunks)rows.push(...array(chunk.rows));const relativeStart=offset-firstChunk*PRODUCT_CHUNK_SIZE;return rows.slice(relativeStart,relativeStart+(end-offset));
}
async function readAllProductChunkRows(job,kind){const count=Math.max(0,Number(job[productChunkCountField(kind)]||0)),out=[];for(let offset=0;offset<count;offset+=PRODUCT_STATUS_PAGE_LIMIT)out.push(...await readProductChunkRange(job,kind,offset,PRODUCT_STATUS_PAGE_LIMIT));return out.slice(0,PRODUCT_PORTFOLIO_LIMIT);}
function productResearchStagingQualityReady(row){
  return !!(row&&row.inspectionComplete===true&&productImageUrl(row)&&
    !ProductRanking.isGenericProductName(first(row.productName,row.title)));
}
function summarizeProductResultRows(rowsInput){
  const stats={inspected:0,withImage:0,withVideo:0,readyForAdminReview:0,queueEligible:0,originRejected:0,slotCandidates:0,held:0,rejected:0,permanentExcluded:0};
  for(const row of array(rowsInput)){if(row&&row.inspectionComplete===true)stats.inspected+=1;if(productImageUrl(row))stats.withImage+=1;if(productVideoUrl(row))stats.withVideo+=1;if(row&&row.researchStatus==="ready_for_admin_review")stats.readyForAdminReview+=1;if(productResearchStagingQualityReady(row)&&ProductPipeline.researchReadiness(row).queueEligible===true){
      if(!ProductSellerOriginGuard.reason({supplierSiteUrl:row&&row.supplierSiteUrl},row))stats.queueEligible+=1;
      else stats.originRejected+=1;
    }const d=lower(row&&row.slotDecision||"undecided");if(d==="slot_candidate")stats.slotCandidates+=1;else if(d==="hold")stats.held+=1;else if(d==="reject")stats.rejected+=1;else if(d==="purge")stats.permanentExcluded+=1;}return stats;
}
function mergeProductResultStats(baseInput,deltaInput){const base=Object.assign({inspected:0,withImage:0,withVideo:0,readyForAdminReview:0,queueEligible:0,originRejected:0,slotCandidates:0,held:0,rejected:0,permanentExcluded:0},plain(baseInput)),delta=plain(deltaInput);for(const key of Object.keys(base))base[key]=Math.max(0,Number(base[key]||0)+Number(delta[key]||0));return base;}
async function appendInspectedProductResults(job,rowsInput,actorId){
  const raw=array(rowsInput);if(!raw.length)return[];const evaluated=ProductRanking.buildPortfolio(raw,plain(job.rankingContext)).products,evaluatedMap=new Map(array(evaluated).map((row)=>[ProductRanking.productIdentity(row)||text(row&&row.id),row])),ordered=raw.map((row)=>evaluatedMap.get(ProductRanking.productIdentity(row)||text(row&&row.id))||row);
  const before=Math.max(0,Number(job.resultCount||0)),result=await appendProductChunkRows(job,"result",ordered,actorId);job.resultStorage="chunked_v1";
  // Stats follow the durable chunk count rather than the in-memory append list.
  // If a previous request wrote a chunk but timed out before saving the small
  // job checkpoint, reconciliation below counts that durable row exactly once.
  const after=Math.max(before,Number(result.count||job.resultCount||0));
  if(after>before){const durableRows=await readProductChunkRange(job,"result",before,after-before);job.resultStats=mergeProductResultStats(job.resultStats,summarizeProductResultRows(durableRows));}
  return result.appended;
}
async function listProductChunkIndexes(scope,jobId,kind){const prefix=productChunkPrefix(scope,jobId,kind),rows=await SlotStore.request(SlotStore.rest("gslot_policies","select=id&scope_hub=eq.country-product-reference-research-chunk&id=like."+encodeURIComponent(prefix+"*")+"&order=id.asc&limit=64"),{method:"GET"});return array(rows).map((row)=>{const m=text(row&&row.id).match(/_(\d{3})$/);return m?Number(m[1]):-1;}).filter((n)=>n>=0);}
async function migrateLegacyProductResultsStep(job,actorId,maxChunks){
  if(job.resultStorage==="chunked_v1")return{complete:true,migrated:Number(job.resultCount||0),total:Number(job.resultCount||0)};const legacy=array(job.products).slice(0,PRODUCT_PORTFOLIO_LIMIT),total=legacy.length;if(!total){job.resultStorage="chunked_v1";job.resultCount=0;job.resultChunkCount=0;job.resultIdentities=[];job.resultStats=summarizeProductResultRows([]);await saveProductJob(job,actorId);return{complete:true,migrated:0,total:0};}
  const existing=new Set(await listProductChunkIndexes(job.scope,job.jobId,"result")),totalChunks=Math.ceil(total/PRODUCT_CHUNK_SIZE),limit=Math.max(1,Math.min(4,Number(maxChunks)||3));let written=0;
  for(let chunkIndex=0;chunkIndex<totalChunks&&written<limit;chunkIndex++){if(existing.has(chunkIndex))continue;const start=chunkIndex*PRODUCT_CHUNK_SIZE,rows=legacy.slice(start,start+PRODUCT_CHUNK_SIZE).map((row,offset)=>Object.assign({},row,{researchResultIndex:start+offset,researchCycleJobId:text(row&&row.researchCycleJobId)||text(job.jobId)}));await saveProductChunk(job.scope,job.jobId,"result",chunkIndex,rows,actorId);existing.add(chunkIndex);written+=1;}
  const complete=existing.size>=totalChunks,migrated=Math.min(total,existing.size*PRODUCT_CHUNK_SIZE);if(complete){job.resultStorage="chunked_v1";job.resultCount=total;job.resultChunkCount=totalChunks;job.resultIdentities=legacy.map((row)=>ProductRanking.productIdentity(row)||text(row&&row.id)).filter(Boolean).slice(0,PRODUCT_PORTFOLIO_LIMIT);job.resultStats=summarizeProductResultRows(legacy);job.products=[];job.currentCycleTouchedIdentities=[];await saveProductJob(job,actorId);}return{complete,migrated,total,chunkCount:existing.size,totalChunks};
}
async function productRuntimeRule(scope) {
  const rows = await SlotStore.select("gslot_policies", "select=id,rule,updated_at,updated_by&id=eq." + encodeURIComponent(productRuntimeId(scope)) + "&limit=1");
  const row = array(rows)[0], rule = plain(row && row.rule);
  return rule && rule.schema === PRODUCT_RUNTIME_SCHEMA ? Object.assign({}, rule) : {};
}
function productRuntimeCheckpoint(input, scope) {
  const row = plain(input), progress = plain(row.progress), summary = plain(row.summary), pipeline = plain(row.pipeline);
  return {
    ok: true, compact: true, reportType: "igdc-country-product-reference-research-progress",
    version: VERSION, rankingVersion: ProductRanking.VERSION, jobId: text(row.jobId) || null, status: text(row.status) || "not_started",
    startedAt: text(row.startedAt) || null, finishedAt: text(row.finishedAt) || null, updatedAt: text(row.updatedAt) || null,
    scope: { country: scope.country, region: scope.region, regionGroup: scope.regionGroup }, progress, summary,
    pipeline: { version: text(pipeline.version) || ProductPipeline.VERSION, automaticPrivateResearchStaging: false, automaticPublicPublication: false, stageSummary: plain(pipeline.stageSummary), partialQueue: plain(pipeline.partialQueue), nextGate: text(pipeline.nextGate) || text(row.status) || "not_started" },
    lastError: row.lastError ? { at: text(row.lastError.at) || null, stage: text(row.lastError.stage) || null, message: text(row.lastError.message) || null, code: text(row.lastError.code) || null } : null
  };
}
async function saveProductRuntime(scope, actorId, patchInput) {
  const current = await productRuntimeRule(scope), patch = plain(patchInput), now = iso();
  const rule = Object.assign({}, current, patch, { schema: PRODUCT_RUNTIME_SCHEMA, scope: { country: scope.country, region: scope.region, regionGroup: scope.regionGroup }, updatedAt: now, updatedBy: text(actorId) || "country-product-research-orchestrator" });
  const row = { id: productRuntimeId(scope), name: "국가 공식 상품 리서치 실행 제어", scope_hub: "country-product-reference-research-runtime", scope_country: scope.country, scope_region: scope.region === "NATIONWIDE" ? null : scope.region, enabled: true, rule, updated_at: now, updated_by: text(actorId) || "country-product-research-orchestrator" };
  if (!current.schema) row.created_at = now;
  await SlotStore.insert("gslot_policies", row, "resolution=merge-duplicates,return=minimal");
  return rule;
}
function publicProductRuntime(runtimeInput, jobId) {
  const runtime = plain(runtimeInput), sameJob = !text(runtime.jobId) || !text(jobId) || text(runtime.jobId) === text(jobId);
  return {
    schema: PRODUCT_RUNTIME_SCHEMA, jobId: sameJob ? (text(runtime.jobId) || text(jobId) || null) : text(jobId) || null,
    paused: sameJob && runtime.pauseRequested === true, pauseRequested: sameJob && runtime.pauseRequested === true,
    pauseMode: sameJob ? (lower(runtime.pauseMode) === "auto" ? "auto" : "manual") : "manual",
    requestedAt: sameJob ? text(runtime.pauseRequestedAt) || null : null, resumedAt: sameJob ? text(runtime.resumedAt) || null : null
  };
}
function attachProductRuntime(dataInput, runtimeInput) {
  const data = Object.assign({}, plain(dataInput)), runtime = plain(runtimeInput), runtimeView = publicProductRuntime(runtime, data.jobId);
  data.pause = runtimeView;
  data.progress = Object.assign({}, plain(data.progress), { paused: runtimeView.paused === true, resumable: runtimeView.paused === true ? true : plain(data.progress).resumable });
  const partialQueue = plain(runtime.partialQueueLast);
  data.pipeline = Object.assign({}, plain(data.pipeline), { partialQueue: Object.keys(partialQueue).length ? partialQueue : plain(data.pipeline).partialQueue });
  if (Object.keys(partialQueue).length) {
    data.summary = Object.assign({}, plain(data.summary), {
      privateResearchQueueEligible: Math.max(Number(plain(data.summary).privateResearchQueueEligible || 0), Number(partialQueue.eligible || 0)),
      privateResearchQueueStaged: Math.max(Number(plain(data.summary).privateResearchQueueStaged || 0), Number(partialQueue.done || 0))
    });
    data.progress = Object.assign({}, plain(data.progress), {
      privateQueue: Object.assign({}, plain(plain(data.progress).privateQueue), { done: Number(partialQueue.done || 0), total: Number(partialQueue.eligible || 0) })
    });
  }
  const sameJob = !text(runtime.jobId) || !text(data.jobId) || text(runtime.jobId) === text(data.jobId), deletedLatest = new Set(array(runtime.permanentExcludedIdentities).map(text).filter(Boolean).concat(array(runtime.researchExcludedIdentities).map(text).filter(Boolean), sameJob ? array(runtime.latestResearchDeletedIdentities).map(text).filter(Boolean) : []));
  if (deletedLatest.size) {
    const pagination = plain(data.pagination), alreadyFiltered = lower(pagination.kind) === "latest" && pagination.deletedFiltered === true;
    const visibleLatest = alreadyFiltered ? array(data.latestProducts) : array(data.latestProducts).filter((row) => !deletedLatest.has(ProductRanking.productIdentity(row) || text(row && row.id)));
    const removedFromVisible=Math.max(0,array(data.latestProducts).length-visibleLatest.length);
    if (Array.isArray(data.latestProducts)) data.latestProducts = visibleLatest;
    if (!alreadyFiltered) data.summary = Object.assign({}, plain(data.summary), { latestResearchProducts: Math.max(0, Number(plain(data.summary).latestResearchProducts || 0) - removedFromVisible) });
    if (lower(pagination.kind) === "latest" && !alreadyFiltered) data.pagination = Object.assign({}, pagination, { total: Math.max(0, Number(pagination.total || 0) - removedFromVisible), returned: visibleLatest.length });
    data.pipeline = Object.assign({}, plain(data.pipeline), { latestResearchDeleted: deletedLatest.size });
  }
  return data;
}
async function productResearchPauseControl(actorId, input) {
  const raw = plain(input), scope = researchScope(raw), mode = lower(raw.mode) === "resume" ? "resume" : "pause", jobId = text(raw.jobId);
  const currentJob=await productJobRule(scope);
  if(currentJob&&jobId&&text(currentJob.jobId)!==jobId){const error=new Error("다른 조사 주기의 중단·재개 요청은 거부합니다. 현재 작업 상태를 다시 조회하세요.");error.statusCode=409;error.code="PRODUCT_RESEARCH_STALE_JOB";throw error;}
  if (mode === "resume") {
    const runtime = await saveProductRuntime(scope, actorId, { jobId: jobId || null, pauseRequested: false, paused: false, pauseMode: "manual", resumedAt: iso() });
    return { ok: true, reportType: "igdc-country-product-reference-research-pause-control", version: VERSION, scope, pause: publicProductRuntime(runtime, jobId) };
  }
  const checkpoint = raw.checkpoint ? productRuntimeCheckpoint(raw.checkpoint, scope) : null;
  const runtime = await saveProductRuntime(scope, actorId, { jobId: jobId || text(checkpoint && checkpoint.jobId) || null, pauseRequested: true, paused: true, pauseMode: raw.automaticQueue === true ? "auto" : "manual", pauseRequestedAt: iso(), checkpoint: checkpoint || undefined });
  return { ok: true, reportType: "igdc-country-product-reference-research-pause-control", version: VERSION, scope, pause: publicProductRuntime(runtime, jobId), checkpoint: checkpoint || null };
}
async function refreshPausedProductRuntime(scope, actorId, job, requestedJobId) {
  let runtime = {};
  try { runtime = await productRuntimeRule(scope); } catch (_runtimeReadError) { return runtime; }
  const matches = runtime.pauseRequested === true && (!text(runtime.jobId) || !text(requestedJobId) || text(runtime.jobId) === text(requestedJobId));
  if (!matches) return runtime;
  try { return await saveProductRuntime(scope, actorId, { jobId: job.jobId, checkpoint: productRuntimeCheckpoint(compactProductResearchStep(job), scope) }); }
  catch (_runtimeCheckpointError) { return runtime; }
}
async function productJobRule(scope) {
  const rows = await SlotStore.select("gslot_policies", "select=id,name,scope_hub,scope_country,scope_region,enabled,rule,updated_at,updated_by&id=eq." + encodeURIComponent(productJobId(scope)) + "&limit=1");
  const row = array(rows)[0]; return row ? Object.assign({}, plain(row.rule)) : null;
}
function restoredProductFromCandidate(rowInput, scope) {
  const row=plain(rowInput),payload=plain(row.source_payload),adminRecord=ProductPipeline.administratorProductRecord(row),card=plain(adminRecord.productCard),supplier=plain(payload.supplier),ranking=plain(payload.productRanking),placement=plain(adminRecord.placement),readiness=plain(payload.researchReadiness),url=safeUrl(adminRecord.productUrl),image=safeUrl(adminRecord.imageUrl);
  if(!adminRecord.adminDisplayReady||!url||!image)return null;
  const market=plain(payload.marketScope),country=normalizeCountry(first(placement.country,scope.country,market.marketCountry,plain(payload.countrySupply).country)),region=normalizeRegion(first(placement.region,scope.region,market.marketRegion,plain(payload.countrySupply).region,"NATIONWIDE"),country)||"NATIONWIDE";
  if(country!==scope.country||region!==scope.region)return null;
  const sectionAssignments=array(payload.proposedPlacements).map((item)=>Object.assign({},plain(item),{sectionKey:text(item&&item.sectionKey||item&&item.section)}));
  return Object.assign({},payload,{
    candidateId:text(row.id),id:first(payload.originalProductId,row.id),productIdentity:first(payload.productIdentity,row.id),
    productName:first(adminRecord.title,payload.title,row.title,card.title),title:first(adminRecord.title,payload.title,row.title,card.title),sourceTitle:first(payload.sourceTitle,card.sourceTitle),
    productUrl:url,url,imageUrl:image,imageOriginalUrl:image,price:first(payload.price,card.price),priceCurrency:first(payload.priceCurrency,card.priceCurrency),availability:first(payload.availability,card.availability),
    supplierId:first(supplier.id,payload.supplierId),supplierName:first(adminRecord.supplierName,supplier.name,payload.supplierName,card.supplierName),supplierSiteUrl:first(adminRecord.supplierUrl,supplier.officialUrl,payload.supplierSiteUrl,card.supplierUrl),supplierType:first(supplier.type,payload.supplierType),supplierTrustScore:Number(first(supplier.trustScore,payload.supplierTrustScore))||0,supplierEvidenceReady:supplier.evidenceReady===true||payload.supplierEvidenceReady===true,
    productCategory:first(ranking.category,payload.productCategory),productCategoryTags:array(ranking.categoryTags).concat(array(payload.productCategoryTags)),rankingScore:Number(first(ranking.score,payload.rankingScore))||0,
    sectionAssignments,approvedPlacement:Object.keys(placement).length?placement:null,primaryPlacement:Object.keys(placement).length?placement:null,
    slotDecision:text(payload.slotDecision)||(["approved","revenue_ready"].includes(lower(row.status))?"slot_candidate":"undecided"),
    inspectionComplete:payload.inspectionComplete!==false,productPageLive:payload.productPageLive!==false,sameSupplierSite:payload.sameSupplierSite!==false,
    researchStatus:first(payload.researchStatus,readiness.stage,"research_review_ready"),updatedAt:first(row.updated_at,payload.updatedAt),publicPublication:false,automaticImport:false
  });
}
async function persistedProductRows(scope) {
  // Candidate-ledger recovery is scope-local.  Never pull the worldwide product
  // ledger merely to recover one country; that turns a recovery path into a
  // 502 risk once many countries are populated.
  const rows=[],seen=new Set(),pageSize=400,paths=[["->marketScope->>marketCountry","->marketScope->>marketRegion"],["->countrySupply->>country","->countrySupply->>region"]];let anyQuerySucceeded=false;
  for(const pair of paths){
    for(let offset=0;offset<PRODUCT_PORTFOLIO_LIMIT;offset+=pageSize){
      const query="select=id,title,official_url,status,source_ref,thumbnail_url,source_payload,created_at,updated_at"+
        "&source_ref=eq."+encodeURIComponent(PRODUCT_SOURCE_REF)+
        "&source_payload"+pair[0]+"=eq."+encodeURIComponent(scope.country)+
        "&source_payload"+pair[1]+"=eq."+encodeURIComponent(scope.region)+
        "&order=updated_at.desc&limit="+pageSize+"&offset="+offset;
      let page;try{page=array(await SlotStore.request(SlotStore.rest("gslot_candidates",query),{method:"GET"}));anyQuerySucceeded=true;}catch(_error){break;}
      for(const row of page){const id=text(row&&row.id);if(id&&!seen.has(id)){seen.add(id);rows.push(row);if(rows.length>=PRODUCT_PORTFOLIO_LIMIT)break;}}
      if(page.length<pageSize||rows.length>=PRODUCT_PORTFOLIO_LIMIT)break;
    }
    if(rows.length>=PRODUCT_PORTFOLIO_LIMIT)break;
  }
  if(!anyQuerySucceeded){
    const error=new Error("PRODUCT_CANDIDATE_LEDGER_READ_FAILED_NOT_EMPTY");
    error.statusCode=503;throw error;
  }
  return rows.map((row)=>restoredProductFromCandidate(row,scope)).filter(Boolean).slice(0,PRODUCT_PORTFOLIO_LIMIT);
}
async function loadProductResearchJob(input) {
  const scope=input&&input.country&&input.region&&input.regionGroup?input:researchScope(input),stored=await productJobRule(scope);
  const forceLedgerRecovery=plain(input).recoverCandidateLedger===true;
  // Future deploys may change the serialized job schema.  Never translate an
  // unknown saved checkpoint into an apparently empty new job and overwrite it.
  if(stored&&stored.schema!==PRODUCT_JOB_SCHEMA)return stored;
  /* The saved product job is the primary working ledger.  Reading every
     gslot candidate and its large source_payload on every status/front request
     becomes a 502/504 risk once the private queue grows into the hundreds.
     Keep that candidate scan only as an explicit/missing-job recovery path. */
  // A valid saved job is authoritative even while its current-cycle products
  // array is still empty (for example during discovery).  Falling through to
  // candidate-ledger recovery merely because products.length===0 makes every
  // compact status/pause recovery read hundreds or thousands of large candidate
  // payloads and was a direct 502/504 amplifier.
  if(stored&&stored.schema===PRODUCT_JOB_SCHEMA&&!forceLedgerRecovery)return stored;
  const ledger=await persistedProductRows(scope);
  if(!stored&&!ledger.length)return null;
  const job=stored&&stored.schema===PRODUCT_JOB_SCHEMA?stored:{schema:PRODUCT_JOB_SCHEMA,version:VERSION,rankingVersion:ProductRanking.VERSION,jobId:"country_product_recovered_"+sha256(scope.country+"|"+scope.region).slice(0,20),status:"complete",scope,startedAt:null,finishedAt:iso(),supplierSources:[],rankingContext:await productRankingContext(scope),discoveryCursor:0,rawProducts:[],inspectionPool:[],inspectCursor:0,products:[],stagePool:[],stageCursor:0,stageSummary:{eligible:0,created:0,updated:0,preserved:ledger.length,skipped:0,failed:0},partialQueueStagedIdentities:[],partialQueueLast:null,trace:[],errors:[],lastError:null};
  const before=array(job.products).length;
  job.products=mergeProductRows(ledger,job.products,PRODUCT_PORTFOLIO_LIMIT);
  job.recoveredFromCandidateLedger=Math.max(0,job.products.length-before);
  job.preservedCandidateLedgerCount=ledger.length;
  return job;
}
async function saveProductJob(job, actorId) {
  const now = iso(); job.updatedAt = now;
  const row = { id: productJobId(job.scope), name: "국가 공식 상품 이미지·원본 링크 리서치 작업", scope_hub: "country-product-reference-research-job", scope_country: job.scope.country, scope_region: job.scope.region === "NATIONWIDE" ? null : job.scope.region, enabled: !["complete","cancelled"].includes(job.status), rule: job, updated_at: now, updated_by: text(actorId) || "country-product-research-orchestrator" };
  if (!job.createdAt) { job.createdAt = now; row.created_at = now; }
  const chunkedDiscovery=job.discoveryStorage==="chunked_v1", chunkedResults=job.resultStorage==="chunked_v1";
  const storedRule=Object.assign({},job,{
    rawProducts:chunkedDiscovery?[]:array(job.rawProducts).map(compactProductWorkingRow),
    inspectionPool:job.inspectionStorage==="discovery_chunks_v1"?[]:array(job.inspectionPool).map(compactProductWorkingRow),
    products:chunkedResults?[]:array(job.products).map(compactProductWorkingRow),
    trace:array(job.trace).slice(-120),errors:array(job.errors).slice(-40)
  });
  row.rule=storageSafeJsonValue(storedRule,0);
  await SlotStore.insert("gslot_policies", row, "resolution=merge-duplicates,return=minimal");
  return job;
}
function productUrl(item) { return ProductRanking.canonicalProductUrl(first(item && item.productUrl, item && item.url)); }
function productImageUrl(item) {
  const url=ProductRanking.safeProductImageUrl(first(item&&item.imageUrl,item&&item.imageOriginalUrl));
  if(!url)return "";
  try{const u=new URL(url),path=decodeURIComponent(u.pathname).toLowerCase();
    if(/(?:^|\/)(?:shop_assets\/img\/btn|assets?\/img\/btn|images?\/buttons?|img\/common\/btn)(?:\/|$)/.test(path))return "";
    if(/(?:^|[\/_\-.])(?:btn[_-]|button|favicon|logo|icon|sprite|no[_-]?image|placeholder|loading|search[_-]?btn|magnifier)(?:[\/_\-.]|[a-z0-9])/i.test(path))return "";
  }catch(_error){return "";}
  return url;
}
function productVideoUrl(item) { return safeUrl(first(item && item.videoUrl, item && item.videoContentUrl, item && item.videoEmbedUrl)); }
function productVideoThumbnailUrl(item) { return safeUrl(first(item && item.videoThumbnailUrl, item && item.videoPosterUrl)); }
function isSpecificProductUrl(value) { return ProductRanking.isSpecificProductUrl(value); }
function merchandisePriority(value) {
  const hay = lower(value), labels = [];
  if (/(버섯|표고|느타리|목이|송이|고사리|산채|임산물|밤|대추|호두|잣|꿀|약초)/i.test(hay)) labels.push("버섯·임산물");
  if (/(쌀|잡곡|콩|참깨|들깨|고춧가루|마늘|양파|과일|채소|농산물|한우|돼지고기|닭고기|계란|우유|축산물|수산물|건어물|김|미역|젓갈|전복|굴|새우)/i.test(hay)) labels.push("농·축·수산물");
  if (/(식품|식료품|김치|장류|반찬|떡|한과|생필품|생활용품|세제|위생용품|주방용품)/i.test(hay)) labels.push("식품·생활필수품");
  if (/(화장품|뷰티|스킨케어|세럼|크림|로션|선크림|샴푸|린스|클렌징|마스크팩|메이크업|향수|personal care|beauty|cosmetic|skincare)/i.test(hay)) labels.push("뷰티·개인용품");
  if (/(공구|산업용품|기계|부품|금속|철강|플라스틱|고무|목재|포장재|전기자재|전자부품|자동차부품|건축자재|설비|안전용품|industrial|machinery|machine|tool|component|parts|metal|steel|plastic|rubber|packaging|electrical|hardware)/i.test(hay)) labels.push("공업·산업재");
  if (/(의류|섬유|패션|신발|가방|완구|교육용품|문구|유아용품|가구|조명|침구|apparel|textile|fashion|footwear|toy|stationery|furniture|lighting|bedding)/i.test(hay)) labels.push("소비재·제조상품");
  if (/(농협|축협|수협|산림조합|협동조합|영농조합|농업회사법인|로컬푸드|생산자|농장|어촌|산촌)/i.test(hay)) labels.push("생산자·조합");
  const tourProfile=ProductRanking.tourRightProfile({productName:hay,title:hay,productUrl:hay});
  if (tourProfile.service) labels.push("여행·관광·레저 서비스");
  else if (tourProfile.recreationProduct) labels.push("스포츠·캠핑·아웃도어");
  else if (tourProfile.diningAuxiliary) labels.push("지역 맛집·다이닝");
  return { score: labels.length * 40, label: labels[0] || "" };
}
function productResearchRefreshKeys(rowInput) {
  const row=plain(rowInput),supplier=text(ProductRanking.supplierKey(row)),url=ProductRanking.canonicalProductUrl(first(row.productUrl,row.url));
  if(!supplier)return[];
  const explicit=lower(first(row.productSku,row.productSKU,row.sku,row.productId,row.product_id));
  const urlId=lower(ProductRanking.productIdFromUrl(url));
  const identity=text(ProductRanking.productIdentity(row));
  const keys=[];
  if(explicit)keys.push("explicit|"+supplier+"|"+explicit);
  if(urlId)keys.push("urlid|"+supplier+"|"+urlId);
  if(url)keys.push("url|"+supplier+"|"+url);
  if(identity)keys.push("identity|"+identity);
  return Array.from(new Set(keys));
}
function normalizeProductResearchRow(rowInput) {
  const normalized=ProductRanking.mergeProductRows([], [rowInput], {limit:1});
  return normalized.length?plain(normalized[0]):null;
}
function mergeProductResearchRefreshPair(currentInput, refreshedInput) {
  const current=plain(currentInput),refreshed=plain(refreshedInput),next=Object.assign({},current);
  // A repeated catalog research is a refresh of the SAME product, not another
  // duplicate row. Refreshed non-empty catalog values win so price, stock,
  // title, image, model/SKU and other inspected details can actually change.
  for(const key of Object.keys(refreshed)){
    const value=refreshed[key];
    if(value===undefined||value===null)continue;
    if(typeof value==="string"&&!value.trim())continue;
    next[key]=value;
  }
  // Keep the stable row id. An existing administrator decision always wins over
  // a research refresh; if an older duplicate row carries the only operator
  // decision, preserve that decision while collapsing the duplicate.
  next.id=text(current.id)||text(refreshed.id);
  // Keep the already-issued internal identity/candidate id stable when this is
  // the same supplier product.  The visible catalog fields may change, but a
  // title/image refresh must update the existing queue row rather than create a
  // second candidate id for the same product.
  if(text(current.productIdentity))next.productIdentity=text(current.productIdentity);
  if(text(current.candidateId))next.candidateId=text(current.candidateId);
  const currentDecision=lower(current.slotDecision||"undecided"),refreshedDecision=lower(refreshed.slotDecision||"undecided");
  const decisionSource=currentDecision!=="undecided"?current:(refreshedDecision!=="undecided"?refreshed:current);
  for(const key of ["slotDecision","approvedPlacement","selectedPlacement","managementControl","frontPublication","candidateQueueSync","decisionAt","decisionBy","decisionSource"]){
    if(decisionSource[key]!==undefined)next[key]=decisionSource[key];
    else if(current[key]!==undefined)next[key]=current[key];
  }
  for(const key of ["createdAt","created_at"]){if(current[key]!==undefined)next[key]=current[key];}
  next.publicPublication=false;
  next.automaticImport=false;
  next.duplicateCount=Math.max(1,Number(current.duplicateCount)||1,Number(refreshed.duplicateCount)||1);
  next.duplicateReason="same_product_catalog_refresh";
  return next;
}
function mergeProductRows(existing, incoming, max) {
  const limit=Math.max(1,Math.min(PRODUCT_PORTFOLIO_LIMIT,Number(max)||300)),out=[],keyIndex=new Map();
  function register(row,index){for(const key of productResearchRefreshKeys(row))keyIndex.set(key,index);}
  function findIndex(row){for(const key of productResearchRefreshKeys(row)){if(keyIndex.has(key))return keyIndex.get(key);}return -1;}
  function add(raw){
    const row=normalizeProductResearchRow(raw);if(!row)return;
    const at=findIndex(row);
    if(at>=0){out[at]=mergeProductResearchRefreshPair(out[at],row);register(out[at],at);return;}
    if(out.length>=limit)return;
    const index=out.length;out.push(row);register(row,index);
  }
  // Existing rows establish stable ids/operator decisions. Incoming rows from
  // the current supplier catalog then refresh those rows in place. A new row is
  // appended only when no same-supplier product id, canonical URL, or existing
  // exact identity matches.
  for(const row of array(existing))add(row);
  for(const row of array(incoming))add(row);
  return out;
}

function productRawProductCount(job) {
  if(job&&job.discoveryStorage==="chunked_v1")return Math.max(0,Number(job.discoveryResultCount||0));
  return Math.max(Number(job && job.rawProductCount || 0), array(job && job.rawProducts).length);
}
function prepareProductInspectionPhase(job) {
  if(job&&job.discoveryStorage==="chunked_v1"){
    job.rawProductCount=Math.max(Number(job.rawProductCount||0),Number(job.discoveryResultCount||0));
    job.inspectionStorage="discovery_chunks_v1";
    job.inspectionProcessedBase=0;
    job.inspectionTotalCount=Math.max(0,Number(job.discoveryResultCount||0));
    job.inspectCursor=0;
    job.productInspectionRetryRefs=[];
    job.productInspectionRetryCounts={};
    job.productInspectionRetryPending=0;
    job.inspectionPool=[];
    job.rawProducts=[];
    return;
  }
  const rawCount = array(job.rawProducts).length, pool = incrementalInspectionPool(job);
  job.rawProductCount = Math.max(Number(job.rawProductCount || 0), rawCount);
  job.inspectionPool = pool;
  job.inspectionProcessedBase = 0;
  job.inspectionTotalCount = pool.length;
  job.inspectCursor = 0;
  job.productInspectionRetryCounts = plain(job.productInspectionRetryCounts);
  job.productInspectionRetryPending = 0;
  job.rawProducts = [];
}
function compactProductInspectionCheckpoint(job, force) {
  const cursor = Math.max(0, Number(job.inspectCursor || 0)), pool = array(job.inspectionPool);
  if (!cursor) return;
  if (!force && cursor < 64 && cursor < pool.length) return;
  job.inspectionProcessedBase = Math.max(0, Number(job.inspectionProcessedBase || 0)) + Math.min(cursor, pool.length);
  job.inspectionPool = pool.slice(Math.min(cursor, pool.length));
  job.inspectCursor = 0;
  job.inspectionTotalCount = Math.max(Number(job.inspectionTotalCount || 0), Number(job.inspectionProcessedBase || 0) + array(job.inspectionPool).length);
}
function prepareProductStagingPhase(job) {
  // A/B cannot write to C or D. All inspected results stay in durable
  // country/job chunks until the administrator explicitly registers candidates.
  // In particular, stopping research must never silently mutate placements.
  if (job && job.resultStorage === "chunked_v1") {
    const stats = plain(job.resultStats), eligible = Math.max(0, Number(stats.queueEligible || 0));
    job.stagePool = [];
    job.stagePoolFormat = "result_cursor_v1";
    job.stageTotalCount = Math.max(0, Number(job.resultCount || 0));
    job.stageCursor = 0;
    job.stageSummary = { eligible, created: 0, updated: 0, preserved: 0, skipped: 0, failed: 0 };
  } else {
    const portfolio = ProductRanking.buildPortfolio(array(job.products), plain(job.rankingContext));
    const eligibleRows = array(portfolio.products).filter((row) => ProductPipeline.researchReadiness(row).queueEligible === true).slice(0, PRODUCT_PORTFOLIO_LIMIT);
    const seen = new Set(), ids = [];
    for (const row of eligibleRows) {
      const id = ProductRanking.productIdentity(row) || text(row && row.id);
      if (id && !seen.has(id)) { seen.add(id); ids.push(id); }
    }
    job.stagePool = ids;
    job.stagePoolFormat = "identity_v1";
    job.stageTotalCount = ids.length;
    job.stageCursor = 0;
    job.stageSummary = { eligible: ids.length, created: 0, updated: 0, preserved: 0, skipped: 0, failed: 0 };
  }
  job.status = "complete";
  job.finishedAt = iso();
  job.inspectionPool = [];
  job.inspectCursor = Math.max(0, Number(job.inspectionTotalCount || job.inspectCursor || 0));
  job.productInspectionRetryPending = 0;
  job.trace = array(job.trace).concat([{ at: iso(), source: "product-research", status: "inspected_results_saved_awaiting_explicit_registration", eligible: Number(plain(job.stageSummary).eligible || 0), automaticPrivateQueueWrite: false }]).slice(-240);
}

function productStageBatch(job, start, count) {
  const slice = array(job.stagePool).slice(Number(start || 0), Number(start || 0) + Number(count || PRODUCT_STAGE_BATCH));
  if (!slice.length) return [];
  if (slice.some((item) => item && typeof item === "object")) return slice.filter((item) => item && typeof item === "object");
  const byIdentity = new Map(), byId = new Map();
  for (const row of array(job.products)) {
    const identity = ProductRanking.productIdentity(row), id = text(row && row.id);
    if (identity && !byIdentity.has(identity)) byIdentity.set(identity, row);
    if (id && !byId.has(id)) byId.set(id, row);
  }
  return slice.map((id) => byIdentity.get(text(id)) || byId.get(text(id))).filter(Boolean);
}

function storageSafeText(value){
  const raw=String(value==null?"":value).replace(/\u0000/g, "");
  return raw.length>1600?raw.slice(0,1600):raw;
}
function storageSafeJsonValue(value,depth){
  depth=Number(depth||0);
  if(value==null||typeof value==="boolean"||typeof value==="number")return value;
  if(typeof value==="string")return value.replace(/\u0000/g, "");
  if(depth>=10)return undefined;
  if(Array.isArray(value))return value.map((item)=>storageSafeJsonValue(item,depth+1)).filter((item)=>item!==undefined);
  if(typeof value==="object"){const out={};for(const [k,v] of Object.entries(value)){const safe=storageSafeJsonValue(v,depth+1);if(safe!==undefined)out[k]=safe;}return out;}
  return undefined;
}
function compactResearchValue(value, depth, key) {
  depth=Number(depth||0);key=lower(key||"");
  if(value==null||typeof value==="boolean"||typeof value==="number")return value;
  if(typeof value==="string")return storageSafeText(value);
  if(depth>=4)return undefined;
  if(/(?:html|body|document|rawhtml|pagehtml|script|stylesheet|headers|cookies|dom|screenshot|binary|base64)/i.test(key))return undefined;
  if(Array.isArray(value)){
    const out=[];for(const item of value.slice(0,24)){const v=compactResearchValue(item,depth+1,key);if(v!==undefined)out.push(v);}return out;
  }
  if(typeof value==="object"){
    const out={};let count=0;
    for(const [k,v0] of Object.entries(value)){
      if(count>=64)break;
      if(/(?:html|body|document|rawhtml|pagehtml|script|stylesheet|headers|cookies|dom|screenshot|binary|base64)/i.test(k))continue;
      const v=compactResearchValue(v0,depth+1,k);if(v!==undefined){out[k]=v;count+=1;}
    }
    return out;
  }
  return undefined;
}
function compactProductWorkingRow(rowInput){
  const row=plain(rowInput),out=compactResearchValue(row,0,"product")||{};
  // Always preserve the identity/evidence fields used by ranking, queue staging
  // and administrator review even if a provider returned a very large object.
  ["id","productIdentity","productName","title","sourceTitle","productUrl","url","sourcePageUrl","verifiedDetailPageUrl","sourceCandidateUrl","categoryPageUrl","catalogPageUrl","productListUrl","imageUrl","imageOriginalUrl","videoUrl","videoContentUrl","videoEmbedUrl","price","priceCurrency","availability","supplierId","supplierName","supplierSiteUrl","supplierOfficialUrl","supplierType","manualSupplierId","researchStatus","inspectedAt","updatedAt","lastVerifiedAt","researchCycleJobId","researchResultIndex"].forEach((key)=>{if(row[key]!=null)out[key]=typeof row[key]==="string"?storageSafeText(row[key]):row[key];});
  ["inspectionComplete","productPageLive","sameSupplierSite","jsonLdProduct","offerPresent","supplierEvidenceReady","supplierApprovalReady","supplierAdminPinned","supplierManualRegistered","provisionalName","inspectionDeferred","singleProductEvidenceVersion","productDetailProof","productEvidenceReviewRequired","productMediaReviewReasons","productDetailEvidenceSource","imageSource"].forEach((key)=>{if(row[key]!=null)out[key]=row[key];});
  return out;
}
function policySearchTerms(values){
  const stop=new Set(["공식","업체","상품","제품","관련","위주","우선","선별","리서치","검색","운영","정책","적용","포함","추천","판매","온라인","구매","서비스","the","and","for","with","official","product","products","supplier","suppliers","research","search","priority","policy"]),out=[];
  for(const raw of array(values)){
    for(const token of text(raw).toLowerCase().replace(/https?:\/\/\S+/g," ").split(/[^\p{L}\p{N}]+/u)){
      if(token.length<2||stop.has(token)||out.includes(token))continue;out.push(token);if(out.length>=40)return out;
    }
  }
  return out;
}
function supplierPolicyAffinity(item, policyHintsInput){
  const hints=plain(policyHintsInput),priority=policySearchTerms(array(hints.manualPriorityTargets).concat(array(hints.priorityDirections)).concat(text(hints.finalDecision)?[hints.finalDecision]:[])),avoid=policySearchTerms(array(hints.manualBlockedTargets).concat(array(hints.avoidDirections))),hay=lower([itemTitle(item),item&&item.name,item&&item.url,item&&item.link,item&&item.supplierOfficialUrl,plain(item&&item.payload).supplyLane].map(text).join(" "));
  let positive=0,negative=0;for(const term of priority)if(hay.includes(term))positive+=1;for(const term of avoid)if(hay.includes(term))negative+=1;
  return Math.max(-20,Math.min(20,positive*4-negative*8));
}
function productPolicyAffinity(rowInput,contextInput){
  const row=plain(rowInput),context=plain(contextInput),priority=policySearchTerms(array(context.manualPriorityTargets).concat(array(context.priorityDirections)).concat(text(context.finalDecision)?[context.finalDecision]:[])),avoid=policySearchTerms(array(context.avoidDirections)),blocked=policySearchTerms(array(context.manualBlockedTargets)),hay=lower([row.productName,row.title,row.sourceTitle,row.productUrl,row.url,row.supplierName,row.supplierOfficialUrl].map(text).join(" "));
  if(blocked.some((term)=>hay.includes(term)))return{blocked:true,score:-1000};
  let score=0;for(const term of priority)if(hay.includes(term))score+=12;for(const term of avoid)if(hay.includes(term))score-=6;
  return{blocked:false,score:Math.max(-120,Math.min(120,score))};
}
function orderProductDiscoveryByPolicy(rowsInput,contextInput){
  return array(rowsInput).map((row,index)=>({row,index,affinity:productPolicyAffinity(row,contextInput)})).filter((entry)=>!entry.affinity.blocked).sort((a,b)=>Number(b.affinity.score||0)-Number(a.affinity.score||0)||a.index-b.index).map((entry)=>Object.assign({},entry.row,{researchPolicyAffinity:Number(entry.affinity.score||0)}));
}

function productProgress(job) {
  const supplierTotal = array(job.supplierSources).length, supplierDone = Math.min(supplierTotal, Number(job.discoveryCursor || 0));
  let inspectDone,inspectTotal,retryPending;
  if(job&&job.inspectionStorage==="discovery_chunks_v1"){
    inspectTotal=Math.max(0,Number(job.inspectionTotalCount||job.discoveryResultCount||0));
    inspectDone=Math.min(inspectTotal,Math.max(0,Number(job.inspectCursor||0)));
    retryPending=array(job.productInspectionRetryRefs).length;
  }else{
    const legacyInspectTotal = array(job.inspectionPool).length;
    inspectDone = Number.isFinite(Number(job.inspectionProcessedBase)) || Number.isFinite(Number(job.inspectionTotalCount)) ? Math.max(0, Number(job.inspectionProcessedBase || 0) + Number(job.inspectCursor || 0)) : Math.min(legacyInspectTotal, Number(job.inspectCursor || 0));
    inspectTotal = Number(job.inspectionTotalCount || 0) > 0 ? Math.max(inspectDone, Number(job.inspectionTotalCount || 0)) : legacyInspectTotal;
    retryPending=Number(job.productInspectionRetryPending||0);
  }
  const stageSummary=plain(job.stageSummary),stageTotal=job&&job.resultStorage==="chunked_v1"?Math.max(0,Number(stageSummary.eligible||plain(job.resultStats).queueEligible||0)):(Number(job.stageTotalCount || 0) > 0 ? Number(job.stageTotalCount || 0) : array(job.stagePool).length);
  const stageDone=job&&job.resultStorage==="chunked_v1"?Math.min(stageTotal,Math.max(0,Number(stageSummary.created||0)+Number(stageSummary.updated||0)+Number(stageSummary.preserved||0)+Number(stageSummary.skipped||0))):Math.min(stageTotal,Number(job.stageCursor||0));
  return {
    stage: job.status,
    discovery: { done: supplierDone, total: supplierTotal, retryPending: array(job.supplierRetryQueue).length, temporarilyDeferred: array(job.temporarilyDeferredSupplierKeys).length },
    inspection: { done: inspectDone, total: inspectTotal, retryPending, temporarilyDeferred: array(job.temporarilyDeferredProductKeys).length },
    privateQueue: { done: stageDone, total: stageTotal, summary: stageSummary },
    resumable: !["complete","cancelled"].includes(job.status)
  };
}
function productSupplierResearchCounts(job) {
  const sources=array(job&&job.supplierSources),checkedCount=Math.max(0,Math.min(sources.length,Number(job&&job.discoveryCursor||0))),checked=sources.slice(0,checkedCount);
  const explicitExisting=Number(job&&job.existingSupplierSourceCount),explicitGap=Number(job&&job.gapSupplierSourceCount),explicitNew=Number(job&&job.newSupplierSourceCount);
  const grouped=sources.some((row)=>text(row&&row.researchCycleGroup));
  const existingTotal=Number.isFinite(explicitExisting)?Math.max(0,explicitExisting):(grouped?sources.filter((row)=>["existing","gap"].includes(text(row&&row.researchCycleGroup))).length:Number(job&&job.priorResearchedSupplierCount||0));
  const gapTotal=Number.isFinite(explicitGap)?Math.max(0,explicitGap):(grouped?sources.filter((row)=>text(row&&row.researchCycleGroup)==="gap").length:0);
  const newTotal=Number.isFinite(explicitNew)?Math.max(0,explicitNew):(grouped?sources.filter((row)=>text(row&&row.researchCycleGroup)==="new").length:Math.max(0,sources.length-existingTotal));
  return {
    existingTotal,gapTotal,newTotal,
    existingChecked:grouped?checked.filter((row)=>text(row&&row.researchCycleGroup)==="existing").length:Math.min(existingTotal,checkedCount),
    gapChecked:grouped?checked.filter((row)=>text(row&&row.researchCycleGroup)==="gap").length:0,
    newChecked:grouped?checked.filter((row)=>text(row&&row.researchCycleGroup)==="new").length:Math.max(0,checkedCount-Math.min(existingTotal,checkedCount))
  };
}
function latestResearchProducts(job, rows) {
  if(!job)return[];
  const preserved=new Set(array(job.preservedProductIdentities).map(text).filter(Boolean));
  const touched=new Set(array(job.currentCycleTouchedIdentities).map(text).filter(Boolean));
  const startedAt=Date.parse(text(job.startedAt))||0;
  const out=[];
  for(const row of array(rows)){
    if(!row)continue;
    const identity=ProductRanking.productIdentity(row);
    const inspectedAt=Date.parse(text(first(row.inspectedAt,row.updatedAt,row.lastVerifiedAt)))||0;
    const cycleJobId=text(row.researchCycleJobId);
    if((identity&&touched.has(identity))||(cycleJobId&&cycleJobId===text(job.jobId))||(identity&&!preserved.has(identity))||(startedAt>0&&inspectedAt>=startedAt)){
      out.push(row);
      if(out.length>=PRODUCT_PORTFOLIO_LIMIT)break;
    }
  }
  return out;
}

function publicProductJob(job) {
  if (!job) return { ok: true, reportType: "igdc-country-product-reference-research-status", version: VERSION, rankingVersion: ProductRanking.VERSION, status: "not_started", products: [] };
  const sourceProducts = array(job.rawProducts).concat(array(job.products));
  const portfolio = ProductRanking.buildPortfolio(sourceProducts, plain(job.rankingContext));
  const allRankedProducts = array(portfolio.products);
  const visibleProducts = allRankedProducts.filter((row) => {
    const specific = ProductRanking.isSpecificProductUrl(productUrl(row));
    const inspectedPreview = specific && row && row.inspectionComplete === true && !!productImageUrl(row);
    const provisionalPreview = specific && row && row.provisionalName === true;
    return ProductRanking.isReviewableProduct(row) || inspectedPreview || provisionalPreview;
  });
  const latestProducts=latestResearchProducts(job,visibleProducts),supplierResearch=productSupplierResearchCounts(job);
  return {
    ok: true, reportType: "igdc-country-product-reference-persisted-research", version: VERSION, rankingVersion: ProductRanking.VERSION, rankingPolicy: ProductRanking.POLICY, jobVersion: text(job.version), needsRefresh: text(job.version) !== VERSION, jobId: job.jobId, previousJobId:job.previousJobId||null, status: job.status, startedAt: job.startedAt, finishedAt: job.finishedAt || null, updatedAt: job.updatedAt || null, scope: job.scope,
    researchCycle:{mode:"delta_gap_fill",preserveExisting:true,restartFromFirstSupplierEveryRun:false,supplierGroups:"known_preserved_gap_retry_new",newProductsOnlyInspection:true,duplicatePolicy:"skip known supplier rescan; retry zero-result/deferred suppliers; inspect newly discovered products; refresh same product by supplier id/canonical url/exact identity; append only truly new products",administratorDecisionPrecedence:true},
    safety: { reviewOnly: true, partialDiscoveryVisible: true, actualProductImagesOnly: true, actualProductVideosOnly: true, companyLogoFallback: false, remoteImageReferenceOnly: true, remoteVideoReferenceOnly: true, copiesThirdPartyMedia: false, externalLinksOpenForAdministratorReview: true, sameTabBackNavigationExpected: true, automaticSlotPublication: false, automaticProductImport: false, checkout: false, payment: false, riskGateBeforeRevenueRanking: true, sponsorRequiresApprovedContract: true, sectionAssignmentsAreProposalsOnly: true, audienceAndRevenueValuePriority: true, noSectionQuotaFill: true, manualDecisionPrecedence: true, aiPrivatePlacementAutomation: true, affiliateSettlementTracking: true, payoutExecution: false },
    rankingContext: plain(job.rankingContext),
    progress: productProgress(job),
    summary: {
      suppliers: array(job.supplierSources).length,
      suppliersChecked: Math.min(array(job.supplierSources).length, Number(job.discoveryCursor || 0)),
      currentSupplierSources: Number(job.currentSupplierSourceCount||array(job.supplierSources).length),
      existingSupplierSources: supplierResearch.existingTotal,
      existingSuppliersChecked: supplierResearch.existingChecked,
      gapSupplierSources: supplierResearch.gapTotal,
      gapSuppliersChecked: supplierResearch.gapChecked,
      skippedKnownSupplierSources: Number(job.skippedKnownSupplierSourceCount||0),
      newSupplierSources: supplierResearch.newTotal,
      newSuppliersChecked: supplierResearch.newChecked,
      scheduledExistingSupplierRefresh: Number(job.refreshedSupplierSourceCount||0),
      refreshedExistingSuppliersChecked: array(job.supplierSources).slice(0,Math.max(0,Number(job.discoveryCursor||0))).filter((row)=>text(row&&row.researchCycleGroup)==="refresh").length,
      pendingNewSupplierSources: Number(job.pendingNewSupplierCount||0),
      previouslyResearchedSuppliers: supplierResearch.existingTotal,
      supplierRetryPending: array(job.supplierRetryQueue).length,
      temporarilyDeferredSuppliers: array(job.temporarilyDeferredSupplierKeys).length,
      temporarilyDeferredProducts: array(job.temporarilyDeferredProductKeys).length,
      latestResearchProducts: latestProducts.length,
      discovered: visibleProducts.length,
      discoveredRaw: productRawProductCount(job),
      discoveredThisCycle:Math.max(0,productRawProductCount(job)-Number(job.preservedRawCount||0)),
      preservedFromPreviousCycle:Number(job.preservedFromPreviousCycle||job.preservedCandidateLedgerCount||0),
      recoveredFromCandidateLedger:Number(job.recoveredFromCandidateLedger||0),
      discardedCategoryOrListPages: Math.max(0, allRankedProducts.length - visibleProducts.length),
      exactDuplicatesRemoved: Number(portfolio.summary && portfolio.summary.exactDuplicatesRemoved || 0),
      familyRepresentatives: Number(portfolio.summary && portfolio.summary.familyRepresentatives || 0),
      familyVariantsSuppressed: Number(portfolio.summary && portfolio.summary.familyVariantsSuppressed || 0),
      inspected: visibleProducts.filter((row) => row.inspectionComplete === true).length,
      withImage: visibleProducts.filter((row) => !!productImageUrl(row)).length,
      withVideo: visibleProducts.filter((row) => !!productVideoUrl(row)).length,
      readyForAdminReview: visibleProducts.filter((row) => row.researchStatus === "ready_for_admin_review").length,
      rankingEligible: visibleProducts.filter((row) => row.rankingEligible === true && row.familyRepresentative !== false).length,
      riskHeld: visibleProducts.filter((row) => row.rankingEligible !== true).length,
      supplierEvidenceReady: visibleProducts.filter((row) => row.supplierAssessment && row.supplierAssessment.evidenceReady === true).length,
      contractReady: visibleProducts.filter((row) => row.commercialAssessment && row.commercialAssessment.contractReady === true).length,
      payableRevenueRightVerified: visibleProducts.filter((row) => plain(row.valueAssessment).revenue && plain(row.valueAssessment).revenue.payableRevenueRightVerified === true).length,
      audienceQualified: visibleProducts.filter((row) => plain(row.valueAssessment).audience && plain(row.valueAssessment).audience.audienceQualified === true).length,
      privatePlacementValueEligible: visibleProducts.filter((row) => plain(row.valueAssessment).privatePlacementEligible === true).length,
      revenueReviewRequired: visibleProducts.filter((row) => plain(row.valueAssessment).privatePlacementEligible === true && !(row.commercialAssessment && row.commercialAssessment.contractReady === true)).length,
      highValuePriority: visibleProducts.filter((row) => Number(row.rankingScore || 0) >= 58).length,
      releaseReady: visibleProducts.filter((row) => row.releaseReadiness && row.releaseReadiness.releaseEligible === true).length,
      proposedPlacementProducts: visibleProducts.filter((row) => row.familyRepresentative !== false && array(row.sectionAssignments).length > 0).length,
      assignedPlacementProducts: visibleProducts.filter((row) => row.familyRepresentative !== false && !!row.primaryPlacement).length,
      slotCandidates: visibleProducts.filter((row) => row.slotDecision === "slot_candidate").length,
      held: visibleProducts.filter((row) => row.slotDecision === "hold").length,
      rejected: visibleProducts.filter((row) => row.slotDecision === "reject").length,
      permanentExcluded: visibleProducts.filter((row) => row.slotDecision === "purge").length,
      aiManagedSlotCandidates: visibleProducts.filter((row) => row.slotDecision === "slot_candidate" && plain(row.managementControl).source === "ai_automation").length,
      administratorLockedProducts: visibleProducts.filter((row) => plain(row.managementControl).administratorLocked === true).length,
      affiliateConnectionRequired: visibleProducts.filter((row) => affiliateSettlementStage(plain(row.affiliateSettlement).stage) === "connection_required").length,
      referralRevenueVerified: visibleProducts.filter((row) => affiliateSettlementStage(plain(row.affiliateSettlement).stage) === "referral_verified" && plain(row.affiliateSettlement).settlementReady === true).length,
      onlineAffiliateActive: visibleProducts.filter((row) => affiliateSettlementStage(plain(row.affiliateSettlement).stage) === "online_affiliate_active" && plain(row.affiliateSettlement).settlementReady === true).length,
      formalPartners: visibleProducts.filter((row) => affiliateSettlementStage(plain(row.affiliateSettlement).stage) === "formal_partner" && plain(row.affiliateSettlement).settlementReady === true).length,
      settlementReadyProducts: visibleProducts.filter((row) => plain(row.affiliateSettlement).settlementReady === true).length,
      sectionCounts: plain(portfolio.summary && portfolio.summary.sectionCounts),
      primaryPlacementCounts: plain(portfolio.summary && portfolio.summary.primaryPlacementCounts),
      sectionCapacity: Number(portfolio.summary && portfolio.summary.sectionCapacity || PRODUCT_SECTION_CAPACITY),
      sectionCapacityUnassigned: Number(portfolio.summary && portfolio.summary.sectionCapacityUnassigned || 0),
      sectionCapacityOverflow: plain(portfolio.summary && portfolio.summary.sectionCapacityOverflow),
      privateResearchQueueEligible: visibleProducts.filter((row) => ProductPipeline.researchReadiness(row).queueEligible === true).length,
      privateResearchQueueNeedsCompletion: visibleProducts.filter((row) => { const state = ProductPipeline.researchReadiness(row); return state.queueEligible === true && state.promotionEligible !== true; }).length,
      privateResearchQueueStaged: Number(job.stageSummary && (Number(job.stageSummary.created || 0) + Number(job.stageSummary.updated || 0) + Number(job.stageSummary.preserved || 0)) || 0)
    },
    pipeline: { version: ProductPipeline.VERSION, automaticPrivateResearchStaging: false, pausePartialStagingAvailable: true, automaticPublicPublication: false, stageSummary: plain(job.stageSummary), partialQueue: plain(job.partialQueueLast), nextGate: job.status === "complete" ? "administrator_private_queue_registration" : text(job.status) },
    aiAutomationDraft: plain(job.aiAutomationDraft),
    products: visibleProducts,
    latestProducts,
    sectionQueues: plain(portfolio.sectionQueues),
    trace: array(job.trace).slice(-120), errors: array(job.errors).slice(-30), lastError: job.lastError || null
  };
}

function compactProductResearchStep(job) {
  if(!job)return{ok:true,compact:true,reportType:"igdc-country-product-reference-research-progress",version:VERSION,rankingVersion:ProductRanking.VERSION,status:"not_started",progress:{},summary:{},pipeline:{version:ProductPipeline.VERSION,automaticPrivateResearchStaging:false,automaticPublicPublication:false,stageSummary:{},nextGate:"not_started"}};
  const products=array(job.products),stageSummary=plain(job.stageSummary),supplierResearch=productSupplierResearchCounts(job),chunked=job.resultStorage==="chunked_v1",stats=chunked?plain(job.resultStats):summarizeProductResultRows(products);
  const decisions=chunked?{slotCandidates:Number(stats.slotCandidates||0),held:Number(stats.held||0),rejected:Number(stats.rejected||0),permanentExcluded:Number(stats.permanentExcluded||0)}:{slotCandidates:0,held:0,rejected:0,permanentExcluded:0};
  if(!chunked){for(const row of products){const decision=lower(row&&row.slotDecision||"undecided");if(decision==="slot_candidate")decisions.slotCandidates+=1;else if(decision==="hold")decisions.held+=1;else if(decision==="reject")decisions.rejected+=1;else if(decision==="purge")decisions.permanentExcluded+=1;}}
  const resultCount=chunked?Math.max(0,Number(job.resultCount||0)):products.length;
  return {
    ok:true,compact:true,reportType:"igdc-country-product-reference-research-progress",
    version:VERSION,rankingVersion:ProductRanking.VERSION,jobId:job.jobId,status:job.status,
    startedAt:job.startedAt,finishedAt:job.finishedAt||null,updatedAt:job.updatedAt||null,scope:job.scope,
    progress:productProgress(job),
    summary:Object.assign({
      suppliers:array(job.supplierSources).length,
      suppliersChecked:Math.min(array(job.supplierSources).length,Number(job.discoveryCursor||0)),
      currentSupplierSources:Number(job.currentSupplierSourceCount||array(job.supplierSources).length),
      existingSupplierSources:supplierResearch.existingTotal,
      existingSuppliersChecked:supplierResearch.existingChecked,
      gapSupplierSources:supplierResearch.gapTotal,
      gapSuppliersChecked:supplierResearch.gapChecked,
      skippedKnownSupplierSources:Number(job.skippedKnownSupplierSourceCount||0),
      newSupplierSources:supplierResearch.newTotal,
      newSuppliersChecked:supplierResearch.newChecked,
      scheduledExistingSupplierRefresh:Number(job.refreshedSupplierSourceCount||0),
      refreshedExistingSuppliersChecked:array(job.supplierSources).slice(0,Math.max(0,Number(job.discoveryCursor||0))).filter((row)=>text(row&&row.researchCycleGroup)==="refresh").length,
      previouslyResearchedSuppliers:supplierResearch.existingTotal,
      supplierRetryPending:array(job.supplierRetryQueue).length,
      temporarilyDeferredSuppliers:array(job.temporarilyDeferredSupplierKeys).length,
      temporarilyDeferredProducts:array(job.temporarilyDeferredProductKeys).length,
      latestResearchProducts:chunked?resultCount:latestResearchProducts(job,products).length,
      discovered:resultCount,
      discoveredRaw:productRawProductCount(job),
      inspected:chunked?Number(stats.inspected||0):products.filter((row)=>row&&row.inspectionComplete===true).length,
      withImage:chunked?Number(stats.withImage||0):products.filter((row)=>!!productImageUrl(row)).length,
      withVideo:chunked?Number(stats.withVideo||0):products.filter((row)=>!!productVideoUrl(row)).length,
      readyForAdminReview:chunked?Number(stats.readyForAdminReview||0):products.filter((row)=>row&&row.researchStatus==="ready_for_admin_review").length,
      privateResearchQueueEligible:chunked?Number(stats.queueEligible||0):products.filter((row)=>row&&row.inspectionComplete===true&&ProductPipeline.researchReadiness(row).queueEligible===true).length,
      privateResearchQueueStaged:Number(stageSummary.created||0)+Number(stageSummary.updated||0)+Number(stageSummary.preserved||0)
    },decisions),
    pipeline:{version:ProductPipeline.VERSION,automaticPrivateResearchStaging:false,automaticPublicPublication:false,stageSummary,nextGate:job.status==="complete"?"administrator_private_queue_registration":text(job.status)},
    aiAutomationDraft:plain(job.aiAutomationDraft),
    storage:chunked?{mode:"country_region_chunked_v1",chunkSize:PRODUCT_CHUNK_SIZE,discoveryChunks:Number(job.discoveryChunkCount||0),resultChunks:Number(job.resultChunkCount||0)}:{mode:"legacy_inline"},
    lastError:job.lastError||null
  };
}

async function fastProductResearchStatus(job, input) {
  const options=plain(input), deletedLatest=new Set(array(options.__deletedLatestIdentities).map(text).filter(Boolean));
  if(!job)return{ok:true,fast:true,reportType:"igdc-country-product-reference-research-status",version:VERSION,rankingVersion:ProductRanking.VERSION,status:"not_started",products:[],latestProducts:[],summary:{},progress:{},pagination:{enabled:true,offset:0,limit:0,total:0,returned:0,nextOffset:null,hasMore:false}};
  const base=compactProductResearchStep(job),token=text(options.fast),match=/^(page|latest):(\d+):(\d+)$/.exec(token);
  if(job.resultStorage==="chunked_v1"){
    // Latest paging cursor indexes the RAW research chunks, not the visible
    // collection. Deletions may refer to a previous research cycle, so
    // `rawTotal - deletedIdentities.size` is NOT the visible count.
    // Filtering one raw window per call avoids quadratic rescans and holes.
    const kind=match?match[1]:"page",rawTotal=Math.max(0,Number(job.resultCount||0));
    const offset=match?Math.max(0,Math.min(rawTotal,Number(match[2]||0))):0;
    const limit=match?Math.max(25,Math.min(PRODUCT_STATUS_PAGE_LIMIT,Number(match[3]||PRODUCT_STATUS_PAGE_LIMIT))):PRODUCT_STATUS_PAGE_LIMIT;
    const rawRows=await readProductChunkRange(job,"result",offset,limit);
    if(offset<rawTotal&&!rawRows.length){const error=new Error("RESEARCH_RESULT_CHUNK_MISSING at offset "+offset);error.statusCode=503;throw error;}
    const rows=kind==="latest"&&deletedLatest.size?rawRows.filter((row)=>{
      const identity=ProductRanking.productIdentity(row)||text(row&&row.id);
      return !identity||!deletedLatest.has(identity);
    }):rawRows;
    const nextRawOffset=offset+rawRows.length;
    base.fast=true;base.reportType="igdc-country-product-reference-research-fast-status";
    base.products=kind==="latest"?[]:rows;
    base.latestProducts=kind==="latest"?rows:[];
    // `total` is the RAW scan domain; visible rows are counted by the client
    // after the final cursor, never estimated by subtracting historical IDs.
    base.pagination={enabled:true,kind,offset,limit,total:rawTotal,rawTotal,returned:rows.length,scanned:rawRows.length,nextOffset:nextRawOffset<rawTotal?nextRawOffset:null,hasMore:nextRawOffset<rawTotal,deletedFiltered:kind==="latest"&&deletedLatest.size>0,visibleTotalFinal:null};
    return base;
  }
  const allProducts=array(job.products).filter((row)=>{if(!row)return false;const url=productUrl(row),image=productImageUrl(row),decision=lower(row.slotDecision||"undecided");return!!url||!!image||decision!=="undecided"||row.inspectionComplete===true;}).slice(0,PRODUCT_PORTFOLIO_LIMIT),rawLatest=latestResearchProducts(job,allProducts),allLatest=deletedLatest.size?rawLatest.filter((row)=>!deletedLatest.has(ProductRanking.productIdentity(row)||text(row&&row.id))):rawLatest;
  const legacyMatch=/^(page|latest):(\d+):(\d+)$/.exec(token),kind=legacyMatch?legacyMatch[1]:"page",sourceRows=kind==="latest"?allLatest:allProducts,offset=legacyMatch?Math.max(0,Math.min(sourceRows.length,Number(legacyMatch[2]||0))):0,limit=legacyMatch?Math.max(25,Math.min(PRODUCT_STATUS_PAGE_LIMIT,Number(legacyMatch[3]||PRODUCT_STATUS_PAGE_LIMIT))):PRODUCT_STATUS_PAGE_LIMIT,rows=sourceRows.slice(offset,offset+limit),nextOffset=offset+rows.length;
  const latestKeys=new Set(allLatest.map((row)=>text(row&&row.id)||productUrl(row)||ProductRanking.productIdentity(row)).filter(Boolean));
  base.fast=true;base.reportType="igdc-country-product-reference-research-fast-status";base.products=kind==="latest"?[]:rows;base.latestProducts=kind==="latest"?rows:rows.filter((row)=>latestKeys.has(text(row&&row.id)||productUrl(row)||ProductRanking.productIdentity(row)));base.pagination={enabled:true,kind,offset,limit,total:sourceRows.length,returned:rows.length,nextOffset:nextOffset<sourceRows.length?nextOffset:null,hasMore:nextOffset<sourceRows.length,deletedFiltered:kind==="latest"&&deletedLatest.size>0};base.summary=Object.assign({},plain(base.summary),{latestResearchProducts:allLatest.length});return base;
}

function productResearchStepResponse(job, input) {
  return input && input.compact === true ? compactProductResearchStep(job) : publicProductJob(job);
}

function supplierSpecificStorefrontUrl(value){
  const url=safeUrl(value);if(!url)return"";
  try{
    const parsed=new URL(url),host=lower(parsed.hostname).replace(/^www\./,"");
    // These hosts can contain multiple independent sellers. The first path
    // segment is their storefront identifier; a domain-only key would merge
    // different newly registered suppliers into one previously checked site.
    if(!["smartstore.naver.com","brand.naver.com","storefarm.naver.com"].includes(host))return"";
    const shop=text(parsed.pathname.split("/").filter(Boolean)[0]);
    if(!shop||!/^[-a-z0-9_]{2,80}$/i.test(shop)||/^(?:products?|goods|search|category|categories|login|cart|mypage|home|main)$/i.test(shop))return"";
    return parsed.protocol+"//"+parsed.host+"/"+shop+"/";
  }catch(_error){return"";}
}
function productSupplierSource(row, marketCountry) {
  const url=researchCandidateUrl(row),evidence=plain(row&&row.evidence),title=text(row&&row.title),recommendation=lower(row&&row.recommendation),decision=lower(row&&row.decision);
  // Product discovery is a PRIVATE research stage.  A supplier that the
  // supplier engine explicitly marked research-eligible must be allowed to
  // contribute product references even while its stronger release evidence is
  // still incomplete.  Public release continues to use the downstream trust,
  // market, evidence, revenue and explicit administrator Front Match gates.
  if(!url||decision==="reject"||SupplierSourceGuard.reason(url))return null;
  const marketCheck=InternationalSafety.supplier(row,marketCountry);
  if(marketCheck.privateProductResearchAllowed!==true)return null;
  let parsed=null;try{parsed=new URL(url);}catch(_error){return null;}
  const host=lower(parsed.hostname).replace(/^www\./,''),pathName=lower(parsed.pathname),combined=lower(title+" "+url);
  // A general search-portal homepage is not an official seller.  Prior country
  // ledgers contained generic Google searches that later produced Google
  // Calendar as a supposed PH/GB retail product. Never delete those rows;
  // simply do not feed an unverified search portal into private product search.
  // Explicit administrator-specified suppliers remain under administrator care.
  const verifiedByOperator=row&&(
    row.manualRegistered===true||row.manualPinned===true||row.adminPinned===true);
  const searchPortal=/^(?:google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.yahoo\.com)$/.test(host);
  if(searchPortal&&!verifiedByOperator&&(!pathName||pathName==='/'||/^\/(?:search|url|shopping)(?:\/|$)/.test(pathName)))return null;
  if(/\.(?:pdf|hwp|hwpx|docx?|xlsx?|pptx?|zip|rar|7z)(?:$|[?#])/i.test(url))return null;
  if(/(?:\/attachment\/|\/filedownload|\/download(?:\/|\?|$)|\/board(?:\/|\?|$)|\/article(?:\/|\?|$)|\/news(?:\/|\?|$)|\/press(?:\/|\?|$)|\/blog(?:\/|\?|$)|bo_table=|boardid=)/i.test(pathName+parsed.search))return null;
  if(/(?:hera\d+\.|magicseller\.|tistory\.|blogspot\.|wordpress\.|news\.|press\.|media\.)/i.test(host))return null;
  if(/(?:뉴스|기사|보도자료|리포트|보고서|연구자료|질문|꿈해몽|위키|news|press release|report|research paper|wiki)/i.test(combined))return null;
  // This stage is PRIVATE product research, not public release. Every supplier
  // that has already been selected into supplierJob.candidates is a research
  // source unless it is explicitly rejected or has no usable official URL.
  // Do not impose an additional supplier-count / HTTPS-evidence / marketplace
  // gate here; the downstream public-release pipeline keeps its own trust,
  // market, safety, evidence, revenue and administrator Front Match gates.
  // first() stringifies values; an object would become "[object Object]" and
  // erase its country/policy evidence. Retain real structured metadata only.
  const logistics=plain(row&&row.countryLogistics&&typeof row.countryLogistics==='object'?row.countryLogistics:
    (plain(row&&row.supplier).countryLogistics||plain(row&&row.evidence).countryLogistics));
  const privateResearchEligible=true;
  const releaseEvidenceReady=evidence.supplierReviewEligible===true||(evidence.official===true&&evidence.responsibleEntity===true&&evidence.directSales===true&&evidence.legalIdentity===true&&evidence.contactChannel===true&&evidence.marketplace!==true);
  const designated=safeUrl(first(row&&row.productPageUrl,row&&row.sourceCandidateUrl));parsed.pathname="/";parsed.search="";parsed.hash="";
  const supplierSiteUrl=supplierSpecificStorefrontUrl(designated)||supplierSpecificStorefrontUrl(url)||parsed.toString();
  const sourceCandidateUrl=designated&&sameSupplierSite(supplierSiteUrl,designated)?designated:supplierSiteUrl,priority=merchandisePriority(title+" "+url+" "+parsed.hostname);
  const affiliateSettlement=normalizeAffiliateSettlement(row&&row.affiliateSettlement,{existing:row&&row.affiliateSettlement});
  const recordedLane=lower(first(row&&row.supplyLane,plain(row&&row.payload).supplyLane,plain(row&&row.ai).supplyLane,evidence.supplyLane));
  const supplierText=lower(title+" "+host+" "+pathName);
  // Older scoped ledgers can lack the supplier discovery lane. Reconstruct
  // only research scheduling hints, NOT commercial verification or eligibility.
  const recoveredLane=(recordedLane&&recordedLane!=="general")?recordedLane:
    /(?:웹툰|웹소설|전자책|디지털만화|출판사|전자서점|webtoon|webcomic|ebook|e-book|digital[ -]?(?:book|comic)|publisher|manga)/i.test(supplierText)?"digital_books_focus":
    /(?:소형가전|미니가전|주방가전|가습기|제습기|공기청정기|에어프라이어|청소기|small[ -]?appliance|humidifier|dehumidifier|air[ -]?purifier|kitchen[ -]?appliance)/i.test(supplierText)?"small_appliance_focus":
    /(?:모바일 액세서리|휴대폰 액세서리|스마트폰 케이스|보조배터리|무선충전|usb-c|magsafe|power[ -]?bank|phone[ -]?accessor|mobile[ -]?accessor)/i.test(supplierText)?"mobile_accessories_focus":recordedLane||"general";
  return{internationalSafety:marketCheck,supplierPolicyChecks:plain(evidence.publicPolicyChecks),sellerAddressCountryClaim:text(logistics.sellerAddressCountryClaim)||null,supplierId:text(row&&[row.id,row.candidateId,row.manualSupplierId].find(Boolean)),supplierName:title||parsed.hostname,supplierSiteUrl,url:supplierSiteUrl,supplierType:text(row&&row.supplierType||evidence.supplierType),trustScore:Number(row&&[row.trustScore,row.score].find(v=>v!=null)||0),supplierDecision:text(row&&row.decision),supplierRecommendation:recommendation,approvalReady:row&&row.approvalReady===true,sourceCandidateUrl,productPageUrl:sourceCandidateUrl,evidenceReady:releaseEvidenceReady,privateResearchOnly:releaseEvidenceReady!==true,supplyLane:recoveredLane,discoverySource:text(evidence.discoverySource),officialDirectoryUrl:text(evidence.officialDirectoryUrl),adminPinned:row&&row.adminPinned===true,manualRegistered:row&&row.manualRegistered===true,affiliateSettlement,countryLogistics:logistics,affiliateStage:affiliateSettlement.stage,affiliatePriority:affiliateSettlement.stageRank,priorityScore:priority.score+affiliateSettlement.stageRank*400,priorityLabel:affiliateSettlement.stageRank>0?affiliateSettlement.stage+" · "+(priority.label||"제휴 사이트"):priority.label};
}
function productSupplierSourceKey(source) {
  const raw=safeUrl(first(source&&source.supplierSiteUrl,source&&source.url,source&&source.sourceCandidateUrl));
  // Seller identity, never a product-page path. Twenty URLs on one retailer
  // are one supplier; each Naver merchant storefront has its own identity.
  return raw?SupplierSourceGuard.identityKey(raw):"";
}
function productSupplierSourceFingerprint(sources) {
  return sha256(array(sources).map(productSupplierSourceKey).filter(Boolean).sort());
}
function researchedProductSupplierKeys(existing) {
  if(!existing||existing.schema!==PRODUCT_JOB_SCHEMA)return new Set();
  const keys=new Set(array(existing.researchedSupplierKeys).map((value)=>productSupplierSourceKey({supplierSiteUrl:value})||text(value)).filter(Boolean));
  const addSource=function(value){
    const key=productSupplierSourceKey({supplierSiteUrl:first(value&&value.supplierSiteUrl,value&&value.supplierUrl,value&&value.sourcePageUrl)});
    if(key)keys.add(key);
  };
  // Recovered/older product ledgers may have researched products but no
  // researchedSupplierKeys. Rebuild that history so a new supplier cycle
  // searches only the newly-added supplier delta.
  array(existing.products).forEach(addSource);
  array(existing.rawProducts).forEach(addSource);
  const sources=array(existing.supplierSources);
  const done=existing.status==="complete"?sources.length:Math.max(0,Math.min(sources.length,Number(existing.discoveryCursor||0)));
  sources.slice(0,done).map(productSupplierSourceKey).filter(Boolean).forEach((key)=>keys.add(key));
  return keys;
}
function productGapSupplierKeys(existing){
  const keys=new Set();
  if(!existing||existing.schema!==PRODUCT_JOB_SCHEMA)return keys;
  array(existing.temporarilyDeferredSupplierKeys).concat(array(existing.supplierRetryQueue),array(existing.zeroProductSupplierKeys))
    .map((value)=>productSupplierSourceKey({supplierSiteUrl:value})||text(value)).filter(Boolean).forEach((key)=>keys.add(key));
  for(const row of array(existing.trace)){
    const supplierKey=productSupplierSourceKey({supplierSiteUrl:row&&row.supplierKey})||text(row&&row.supplierKey);if(!supplierKey||text(row&&row.source)!=="supplier-product-discovery")continue;
    const count=Number(row&&row.count||row&&row.returned||row&&row.fallbackCount||0),status=lower(row&&row.status);
    if(status==="ok"&&count>0)keys.delete(supplierKey);
    else if((status==="ok"||status==="supplier_url_missing"||row&&row.retryable===true)&&count<=0)keys.add(supplierKey);
  }
  return keys;
}

async function productRankingContext(scope) {
  let signalStatus = null, policyControl = null;
  try { signalStatus = await MarketSignals.signalStatus(scope.regionGroup); }
  catch (error) { signalStatus = { ok: false, error: text(error && error.message), effective: { active: false, categoryWeights: {} } }; }
  try { policyControl = await PolicyDiscussion.effectivePolicy({ scopeType: "country", regionGroup: scope.regionGroup, countryCode: scope.country, subdivisionCode: scope.region }); }
  catch (error) { policyControl = { ok: false, active: false, error: text(error && error.message), categoryWeights: {}, sources: [] }; }
  const marketPlan = plain(signalStatus && signalStatus.effective);
  const categoryWeights = PolicyDiscussion.mergeWithAutomaticWeights(plain(marketPlan.categoryWeights), policyControl);
  // Production profitability thresholds are deployment policy, never invented
  // by the ranking engine. Missing/invalid values intentionally leave the
  // monetization gate unconfigured, which prevents revenue-priority promotion
  // while keeping ordinary research/review available.
  const minNetRaw = text(process.env.COMMERCE_MIN_NET_PROFIT_MINOR);
  const minMarginRaw = text(process.env.COMMERCE_MIN_MARGIN_BPS);
  const minNetProfitMinor = /^\d+$/.test(minNetRaw) ? minNetRaw : null;
  const minMarginNumber = /^\d+$/.test(minMarginRaw) ? Number(minMarginRaw) : NaN;
  const minimumMarginBps = Number.isInteger(minMarginNumber) && minMarginNumber >= 0 && minMarginNumber <= 10000 ? minMarginNumber : null;
  return {
    generatedAt: iso(),
    categoryWeights,
    profitabilityPolicy: {
      minimumNetProfitMinor: minNetProfitMinor,
      minimumMarginBps,
      requireVerifiedEconomics: true,
      requireTaxResolved: true,
      requireLegalRoleResolved: true,
      thresholdConfigured: minNetProfitMinor !== null && minimumMarginBps !== null,
      source: "server_environment"
    },
    marketSignalActive: marketPlan.active === true,
    marketSignalSources: array(marketPlan.sourcePlans),
    administratorPolicyActive: policyControl && policyControl.active === true,
    administratorPolicySources: array(policyControl && policyControl.sources),
    priorityDirections: array(policyControl && policyControl.priorityDirections),
    avoidDirections: array(policyControl && policyControl.avoidDirections),
    manualPriorityTargets: array(policyControl && policyControl.manualPriorityTargets),
    manualBlockedTargets: array(policyControl && policyControl.manualBlockedTargets),
    finalDecision: text(policyControl && policyControl.finalDecision),
    policyPrecedence: array(policyControl && policyControl.precedence),
    safety: { advisoryWeightsOnly: true, administratorPolicyRankingApplied: true, riskGateChanged: false, supplierApprovalChanged: false, productImport: false, publicPublication: false }
  };
}
async function archiveProductResearchCycle(job, actorId){
  if(!job||!text(job.jobId))return;
  const now=iso(),scope=job.scope;
  const id="country_product_research_archive_"+sha256(scope.country+"|"+scope.region+"|"+job.jobId).slice(0,32);
  const previousRuntime=await productRuntimeRule(scope);
  const archived=Object.assign({},job,{
    archivedRuntimeCheckpoint:previousRuntime,
    archiveReason:"new_research_cycle_preserves_prior_inspection_and_queue_checkpoints",
    archivedAt:now,archivedBy:text(actorId)||"administrator",
    rawProducts:job.discoveryStorage==="chunked_v1"?[]:array(job.rawProducts).map(compactProductWorkingRow),
    products:job.resultStorage==="chunked_v1"?[]:array(job.products).map(compactProductWorkingRow)
  });
  // Fail closed: no new job if the previous metadata cannot be archived.
  await SlotStore.insert("gslot_policies",{
    id,name:"보존된 국가별 상품 리서치 주기",scope_hub:"country-product-reference-research-archive",
    scope_country:scope.country,scope_region:scope.region==="NATIONWIDE"?null:scope.region,
    enabled:false,rule:storageSafeJsonValue(archived,0),updated_at:now,updated_by:text(actorId)||"administrator"
  },"resolution=merge-duplicates,return=minimal");
  const check=array(await SlotStore.select("gslot_policies","select=id,scope_country,scope_region&id=eq."+encodeURIComponent(id)+"&limit=1"))[0];
  if(!check||text(check.id)!==id||text(check.scope_country)!==text(scope.country)||
     text(check.scope_region||"NATIONWIDE")!==text(scope.region)){
    const error=new Error("PRODUCT_RESEARCH_ARCHIVE_NOT_CONFIRMED");error.statusCode=503;throw error;
  }
}
async function beginProductResearchJob(actorId, input) {
  const raw=plain(input),scope=researchScope(raw),existing=await loadProductResearchJob(scope);
  // Explicit saved auto-takeover consent is checked by the scheduled worker.
  // At the data boundary independently verify the actor, an ACTUALLY paused
  // manual runtime, and the same job ID before allowing archival.  This must
  // not be settable by an ordinary/manual product research request.
  let archivePausedManual=false;
  if(text(actorId)==='scheduled-country-product-ai' && raw.archivePausedManual===true && existing &&
      !['complete','committed','cancelled'].includes(existing.status)){
    // A string actor is insufficient authority to archive an unfinished human
    // research job. Require the persisted, operator-controlled per-country
    // auto-takeover decision as well as the same paused runtime checkpoint.
    const takeoverId='igdc_product_private_auto_'+lower(scope.country)+'_'+
      lower(scope.region||'NATIONWIDE').replace(/[^a-z0-9_-]/g,'_');
    const takeoverRows=await SlotStore.select('gslot_policies',
      'select=rule&id=eq.'+encodeURIComponent(takeoverId)+'&limit=1');
    const takeover=plain(plain(array(takeoverRows)[0]).rule);
    const runtime=await productRuntimeRule(scope);
    archivePausedManual=takeover.autoTakeover===true && takeover.operatorAutoPause!==true &&
      runtime.pauseRequested===true && ['manual','auto'].includes(lower(runtime.pauseMode)) &&
      text(runtime.jobId)===text(existing.jobId);
    if(!archivePausedManual){
      const error=new Error('PAUSED_MANUAL_RESEARCH_REQUIRES_SAVED_TAKEOVER_AND_SAME_RUNTIME_JOB');
      error.code='PAUSED_MANUAL_TAKEOVER_NOT_AUTHORIZED';error.statusCode=409;throw error;
    }
  }
  if (existing && existing.schema !== PRODUCT_JOB_SCHEMA) {
    const error = new Error("PRODUCT_RESEARCH_EXISTING_SCHEMA_REVIEW_REQUIRED");
    error.statusCode = 409; throw error;
  }
  if(existing&&existing.schema===PRODUCT_JOB_SCHEMA&&raw.retryStaging===true){
    // Compatibility with older admin clients: a retry-staging begin no longer
    // starts an automatic writer.  It simply reopens the stored research cycle
    // as queue-ready completion; product_research_stage_current is the only
    // route that persists private candidate rows.
    existing.version=VERSION;existing.rankingVersion=ProductRanking.VERSION;prepareProductStagingPhase(existing);existing.lastError=null;existing.trace=array(existing.trace).concat([{at:iso(),source:"private-product-research-queue",status:"explicit_queue_registration_required",products:Number(existing.stageTotalCount||array(existing.stagePool).length),reason:"automatic_restage_disabled"}]).slice(-240);await saveProductJob(existing,actorId);return publicProductJob(existing);
  }

  if(existing&&existing.schema===PRODUCT_JOB_SCHEMA&&existing.status==="staging"&&raw.restart===true){
    // Historical research may be stranded here indefinitely. A/B is complete;
    // never invoke the old implicit candidate-writer just to unblock research.
    existing.status="complete";existing.finishedAt=existing.finishedAt||iso();
    existing.trace=array(existing.trace).concat([{at:iso(),source:"research-start",status:"stale_staging_completed_without_queue_write",automaticPrivateQueueWrite:false}]).slice(-120);
    await saveProductJob(existing,actorId);
  }
  const supplierJob=await researchJobRule(scope,text(actorId)==="scheduled-country-product-ai"?"scheduled-automation":null);
  // Product research must follow the CURRENT durable supplier candidate ledger,
  // not only the snapshot captured by the last supplier-research job.  A newly
  // registered/selected supplier can therefore enter product research
  // immediately even when it was added after that job was committed.
  // The current supplier ledger is mandatory. A stale supplier-research job
  // must never masquerade as a successful new search when this read fails.
  let durableSupplierRows=[];
  try{durableSupplierRows=await listAutomationCandidates(scope.country,scope.region);}
  catch(durableSupplierReadError){const error=new Error("현재 책임 공급업체 원장을 읽지 못해 신규 상품 조사를 시작하지 않았습니다. 저장된 조사 결과는 유지됩니다: "+text(durableSupplierReadError&&durableSupplierReadError.message));error.statusCode=502;error.code="PRODUCT_SUPPLIER_LEDGER_UNAVAILABLE";throw error;}
  // The visible private supplier candidate list is a PRODUCT-RESEARCH source
  // even when a deterministic supplier assessment stored the durable DB row as
  // "hold" for missing release evidence.  "hold" here is not the same as an
  // administrator removing the supplier from the private candidate list.
  // Exclude only truly disabled/blocked/rejected durable rows, while preserving
  // an explicit administrator operator hold as inactive.
  const inactiveSupplierStatuses=new Set(["blocked","suppressed","rejected","reject","disabled","excluded","removed","purged"]);
  const inactiveOperatorDecisions=new Set(["hold","held","blocked","suppressed","rejected","reject","disabled","excluded","dismiss","remove_from_list","purge"]);
  const currentDurableRows=array(durableSupplierRows).filter((row)=>!inactiveSupplierStatuses.has(lower(row&&row.status))&&!inactiveOperatorDecisions.has(lower(plain(row&&row.ai).operatorDecision))&&!supplierExplicitDanger(row));
  // Supplier registrations are persisted to the *active* supplier-research
  // job as vetted candidates even while its search/inspection is unfinished.
  // Read that private candidate list now, not only after complete/commit.
  // Never import the unverified raw/inspection pools as product suppliers.
  const activeReviewRows=supplierJob&&supplierJob.schema===RESEARCH_JOB_SCHEMA
    ?array(supplierJob.candidates).filter(Boolean)
    :[];
  const supplierBlockedKeys=array(supplierJob&&supplierJob.blockedSupplierKeys);
  const supplierRows=currentDurableRows.concat(activeReviewRows.filter((row)=>{
    const action=lower(first(row&&row.operatorDecision,plain(row&&row.ai).operatorDecision));
    return !inactiveOperatorDecisions.has(action)&&!inactiveSupplierStatuses.has(lower(row&&row.status))&&!supplierExplicitDanger(row)&&supplierSurfaceDisposition(row,supplierBlockedKeys).state!=="blocked";
  }));
  if(!supplierRows.length){const error=new Error("책임 공급업체 비공개 후보 원장에 상품 리서치할 활성 공급업체가 없습니다.");error.statusCode=409;throw error;}
  const sourcePool=[],seenSupplierSites=new Set();
  // Durable rows come first so the newest operator state/URL wins; the last
  // research-job rows are only a compatibility fallback for older records.
  for(const row of supplierRows){const source=productSupplierSource(row,scope.country);if(!source)continue;const key=productSupplierSourceKey(source);if(!key||seenSupplierSites.has(key))continue;seenSupplierSites.add(key);sourcePool.push(source);}
  // No semantic cap on selected suppliers for product research. If 10, 27,
  // 48, 100 or more new suppliers are present, all unresearched suppliers enter
  // this job. advanceProductResearchJob still processes them incrementally so
  // serverless request duration stays bounded without dropping any supplier.
  function focusedProductResearchPriority(source){
    const lane=lower(source&&source.supplyLane);
    if(["digital_books_focus","mobile_accessories_focus","small_appliance_focus"].includes(lane))return 3;
    if(["beauty_focus","electronics_focus","household_essentials_focus","health_food_focus","food_focus","agri_food_focus"].includes(lane))return 1;
    return 0;
  }
  const allSupplierSources=ProductReserve.interleaveSuppliers(sourcePool.sort((a,b)=>Number(b.adminPinned===true)-Number(a.adminPinned===true)||Number(b.affiliatePriority||0)-Number(a.affiliatePriority||0)||focusedProductResearchPriority(b)-focusedProductResearchPriority(a)||Number(b.priorityScore||0)-Number(a.priorityScore||0)||Number(b.trustScore||0)-Number(a.trustScore||0)||text(a.supplierName).localeCompare(text(b.supplierName))));
  if(!allSupplierSources.length){const error=new Error("완료된 공급업체 후보 중 비공개 상품 조사에 사용할 수 있는 공식 판매 출처 URL이 없습니다. 공급업체 후보의 공식 URL을 확인하세요.");error.statusCode=409;throw error;}
  // Autonomous product research begins only after the initial DISTINCT, verified,
  // operator-unblocked seller sites.  This is a research trigger, NOT a
  // public merchant approval and never authorizes a section placement.
  if(text(actorId)==="scheduled-country-product-ai") {
    const required=Math.max(AutoResearchPolicy.INITIAL_SUPPLIER_SITES,Math.min(200,Math.floor(Number(raw.minEligibleSupplierSources)||AutoResearchPolicy.INITIAL_SUPPLIER_SITES)));
    if(allSupplierSources.length<required){
      const error=new Error("AUTO_PRODUCT_SUPPLIER_THRESHOLD_PENDING: "+allSupplierSources.length+"/"+required+" official seller sites");
      error.code="AUTO_PRODUCT_SUPPLIER_THRESHOLD_PENDING";error.statusCode=409;throw error;
    }
  }

  const supplierLedgerSourceId=text(supplierJob&&supplierJob.jobId)||"durable_supplier_candidate_ledger";
  const priorResearchedKeys=researchedProductSupplierKeys(existing),priorGapKeys=productGapSupplierKeys(existing),supplierSourceFingerprint=productSupplierSourceFingerprint(allSupplierSources);
  const classifiedSupplierSources=allSupplierSources.map((source)=>{
    const key=productSupplierSourceKey(source),group=!priorResearchedKeys.has(key)?"new":(priorGapKeys.has(key)?"gap":"existing");
    return Object.assign({},source,{researchCycleGroup:group});
  });
  const existingSupplierSourceCount=classifiedSupplierSources.filter((source)=>source.researchCycleGroup!=="new").length;
  const gapSupplierSourceCount=classifiedSupplierSources.filter((source)=>source.researchCycleGroup==="gap").length;
  const newSupplierSourceCount=classifiedSupplierSources.filter((source)=>source.researchCycleGroup==="new").length;
  const skippedKnownSupplierSourceCount=Math.max(0,existingSupplierSourceCount-gapSupplierSourceCount);
  // Default product research is cumulative/delta based. Suppliers already
  // researched successfully are preserved without another full-site crawl.
  // Only newly added suppliers plus zero-result/deferred gap suppliers are
  // searched. A diagnostic full rescan is available only with fullRescan=true.
  const forceSourceRefresh=raw.fullRescan===true||raw.forceFullRescan===true;

  if(existing&&existing.schema===PRODUCT_JOB_SCHEMA&&!archivePausedManual&&!['complete','cancelled','failed'].includes(existing.status)){
    // Never replace an unfinished product job: its discovery/result chunks and
    // administrator queue checkpoints must survive a supplier-ledger update.
    // While still discovering, append only NEW supplier roots to the same job.
    // Once inspection/staging has begun the follow-up delta cycle is created
    // AFTER completion (admin runProductResearch checks the ledger again).
    const activeKeys=new Set(array(existing.supplierSources).map(productSupplierSourceKey).filter(Boolean));
    const additions=classifiedSupplierSources.filter(source=>source.researchCycleGroup==="new"&&!activeKeys.has(productSupplierSourceKey(source)));
    if(additions.length&&existing.status==="discovering"){
      existing.supplierSources=array(existing.supplierSources).concat(additions);
      existing.currentSupplierSourceCount=allSupplierSources.length;
      existing.newSupplierSourceCount=Number(existing.newSupplierSourceCount||0)+additions.length;
      existing.supplierSourceFingerprint=supplierSourceFingerprint;
      existing.trace=array(existing.trace).concat([{at:iso(),source:"product-research-supplier-delta",status:"new_suppliers_appended_to_active_discovery",count:additions.length,sourceCount:existing.supplierSources.length}]).slice(-120);
      await saveProductJob(existing,actorId);
    }else if(additions.length){
      // Expose the deferred delta for diagnostics, but do not mutate the
      // inspection pool of a running job or discard verified products.
      existing.pendingNewSupplierCount=additions.length;
    }
    return raw.compact===true?compactProductResearchStep(existing):publicProductJob(existing);
  }
  // A newly deployed research policy must reach already-known suppliers too.
  // Manual begin refreshes a bounded rotating slice; it never restarts every
  // country's old catalog or rewrites any product/publication decision.
  // Cooldown prevents repeated admin/A.I. begin calls from looping forever.
  const focusPolicyVersion="igdc-focused-commercial-research-v1-20261028";
  const lastFinished=Date.parse(text(existing&&existing.finishedAt)),
    dueByAge=!Number.isFinite(lastFinished)||Date.now()-lastFinished>=24*60*60*1000,
    dueByUpgrade=!!(existing&&existing.schema===PRODUCT_JOB_SCHEMA&&existing.supplierResearchFocusPolicyVersion!==focusPolicyVersion);
  const refreshRequested=!forceSourceRefresh&&(
    raw.refreshExisting===true||(raw.refreshExisting!==false&&!!existing&&(dueByUpgrade||dueByAge)));
  const refreshPool=classifiedSupplierSources.filter((source)=>source.researchCycleGroup==="existing")
    .sort((a,b)=>focusedProductResearchPriority(b)-focusedProductResearchPriority(a)||text(a.supplierName).localeCompare(text(b.supplierName)));
  const refreshFrom=refreshPool.length?Math.max(0,Number(existing&&existing.supplierRefreshCursor||0))%refreshPool.length:0;
  const refreshSize=refreshRequested?Math.min(raw.refreshExisting===true?16:6,refreshPool.length):0;
  const refreshing=[];
  for(let n=0;n<refreshSize;n++)refreshing.push(Object.assign({},refreshPool[(refreshFrom+n)%refreshPool.length],{researchCycleGroup:"refresh"}));
  const nextSupplierRefreshCursor=refreshPool.length?(refreshFrom+refreshSize)%refreshPool.length:0;
  const supplierSources=forceSourceRefresh?classifiedSupplierSources:classifiedSupplierSources.filter((source)=>source.researchCycleGroup==="new"||source.researchCycleGroup==="gap").concat(refreshing);
  if(existing&&existing.schema===PRODUCT_JOB_SCHEMA&&!forceSourceRefresh&&existing.status==="complete"&&!supplierSources.length){
    const view=Object.assign({},existing,{version:VERSION,rankingVersion:ProductRanking.VERSION,supplierResearchJobId:supplierLedgerSourceId,currentSupplierSourceCount:allSupplierSources.length,existingSupplierSourceCount,gapSupplierSourceCount,skippedKnownSupplierSourceCount,newSupplierSourceCount,priorResearchedSupplierCount:existingSupplierSourceCount,supplierSourceFingerprint,researchedSupplierKeys:Array.from(priorResearchedKeys)});
    return raw.compact===true?compactProductResearchStep(view):publicProductJob(view);
  }

  const rankingContext=await productRankingContext(scope);
  // The private product candidate ledger is the canonical baseline.  Do NOT
  // copy the previous multi-hundred product-research payload into every new
  // research job.  That made product_research_begin itself a large 502/504
  // hotspot and, when it failed, the admin screen fell back to the already
  // loaded candidate_ledger view so it looked as though no research ran.
  //
  // A new research cycle therefore starts lightweight: the existing candidate
  // ledger stays untouched in gslot_candidates while this job contains only
  // products discovered/inspected in the CURRENT supplier scan.  Staging
  // upserts those rows back into the durable candidate ledger, where identical
  // products are preserved, changed products are refreshed in place and truly
  // new products are appended.
  const previousCycleProductCount=existing&&existing.schema===PRODUCT_JOB_SCHEMA?(existing.resultStorage==="chunked_v1"?Number(existing.resultCount||0):array(existing.products).length):0;
  const cycleResearchedKeys=forceSourceRefresh?[]:Array.from(priorResearchedKeys);
  const now=iso(),job={schema:PRODUCT_JOB_SCHEMA,version:VERSION,
    archivedPausedManualJobId:archivePausedManual?text(existing&&existing.jobId):null,rankingVersion:ProductRanking.VERSION,supplierResearchFocusPolicyVersion:focusPolicyVersion,jobId:"country_product_research_"+sha256(now+"|"+scope.country+"|"+scope.region+"|"+Math.random()).slice(0,20),previousJobId:existing&&existing.jobId||null,preservedFromPreviousCycle:0,preservedRawCount:0,candidateLedgerBaseline:true,status:"discovering",scope,startedAt:now,finishedAt:null,supplierResearchJobId:supplierLedgerSourceId,supplierSources,supplierRefreshCursor:nextSupplierRefreshCursor,refreshedSupplierSourceCount:refreshing.length,currentSupplierSourceCount:allSupplierSources.length,existingSupplierSourceCount,gapSupplierSourceCount,skippedKnownSupplierSourceCount,newSupplierSourceCount,priorResearchedSupplierCount:existingSupplierSourceCount,supplierSourceFingerprint,researchedSupplierKeys:cycleResearchedKeys,zeroProductSupplierKeys:Array.from(priorGapKeys),supplierRetryQueue:[],supplierDiscoveryRetryCounts:{},temporarilyDeferredSupplierKeys:[],rankingContext,discoveryCursor:0,discoveryStorage:"chunked_v1",discoveryResultCount:0,discoveryChunkCount:0,discoveryIdentities:[],rawProducts:[],rawProductCount:0,inspectionStorage:"discovery_chunks_v1",inspectionPool:[],inspectionProcessedBase:0,inspectionTotalCount:0,inspectCursor:0,productInspectionRetryRefs:[],productInspectionRetryCounts:{},productInspectionRetryPending:0,temporarilyDeferredProductKeys:[],resultStorage:"chunked_v1",resultCount:0,resultChunkCount:0,resultIdentities:[],resultStats:summarizeProductResultRows([]),products:[],preservedProductIdentities:[],currentCycleTouchedIdentities:[],stagePool:[],stagePoolFormat:"result_cursor_v1",stageTotalCount:0,stageCursor:0,stageSummary:{eligible:0,created:0,updated:0,preserved:0,skipped:0,failed:0},partialQueueStagedIdentities:[],partialQueueLast:null,trace:[{at:now,source:"product-research-job",status:forceSourceRefresh?"candidate_ledger_preserved_supplier_rescan_started":"candidate_ledger_preserved_supplier_delta_started",suppliers:supplierSources.length,currentSupplierSources:allSupplierSources.length,previousCycleResearchedSuppliers:existingSupplierSourceCount,gapSupplierSources:gapSupplierSourceCount,skippedKnownSupplierSources:skippedKnownSupplierSourceCount,newSupplierSources:newSupplierSourceCount,previousResearchPayloadProducts:previousCycleProductCount,storage:"country_region_chunked_v1",chunkSize:PRODUCT_CHUNK_SIZE,canonicalBaseline:"gslot_candidates_private_product_ledger",sourcePolicy:forceSourceRefresh?"preserve_candidate_ledger; explicit_full_rescan; upsert_changed_products_in_place; append_only_truly_new_products; no_publication":"preserve_candidate_ledger; skip_successfully_researched_suppliers; research_new_and_gap_suppliers_only; upsert_changed_products_in_place; append_only_truly_new_products; no_publication"}],errors:[],lastError:null};
  if(existing&&existing.schema===PRODUCT_JOB_SCHEMA)await archiveProductResearchCycle(existing,actorId);
  await saveProductJob(job,actorId);
  // The job row is the only resumable head for this country.  Confirm the new
  // head exists BEFORE switching its runtime pointer; otherwise the admin UI
  // could show an empty new cycle while the previous results appear lost.
  const confirmedJob=await productJobRule(scope);
  if(!confirmedJob||text(confirmedJob.jobId)!==text(job.jobId)){
    const error=new Error("PRODUCT_RESEARCH_NEW_CYCLE_CHECKPOINT_NOT_CONFIRMED");error.statusCode=503;throw error;
  }
  await saveProductRuntime(scope,actorId,{jobId:job.jobId,pauseRequested:false,paused:false,pauseMode:"manual",pauseRequestedAt:null,resumedAt:null,partialQueueScanCursor:0,partialQueueStagedIdentities:[],partialQueueUnstagedIdentities:[],partialQueueReserveDeferredIdentities:[],latestResearchDeletedIdentities:[],partialQueueLast:null,checkpoint:productRuntimeCheckpoint(compactProductResearchStep(job),scope)});
  // product_research_begin only needs to return progress metadata.  Returning
  // the full historical product payload recreates the exact large-response
  // failure this lightweight cycle is designed to remove.
  return compactProductResearchStep(job);
}

function incrementalInspectionPool(job) {
  // Each research cycle inspects the products discovered from the CURRENT
  // active supplier catalog.  Prior candidate rows are not a fixed baseline:
  // matching identities may be refreshed, new products may be added, and
  // downstream runtime revalidation can replace/exclude stale candidates.
  const currentCycleRows=array(job.rawProducts);
  return RegionalSelector.prepareProductInspectionPool(currentCycleRows,{limit:Math.max(120,Math.min(PRODUCT_PORTFOLIO_LIMIT,array(job.supplierSources).length*40))});
}
async function productResearchJobStatus(input) {
  const options=plain(input),scope=researchScope(options),compactRequested=options.compact===true||options.compact==="1"||lower(options.compact)==="true";
  let runtime={};try{runtime=await productRuntimeRule(scope);}catch(_runtimeReadError){runtime={};}
  if(compactRequested&&runtime.pauseRequested===true&&runtime.checkpoint&&(!text(runtime.jobId)||text(runtime.jobId)===text(runtime.checkpoint.jobId)))return attachProductRuntime(productRuntimeCheckpoint(runtime.checkpoint,scope),runtime);
  const job=await loadProductResearchJob(scope);
  if(compactRequested)return attachProductRuntime(compactProductResearchStep(job),runtime);
  if(options.fast===true||options.fast==="1"||lower(options.fast)==="true"||/^(?:page|latest):\d+:\d+$/.test(text(options.fast)))return attachProductRuntime(await fastProductResearchStatus(job,Object.assign({},options,{__deletedLatestIdentities:array(runtime.latestResearchDeletedIdentities)})),runtime);
  if(job&&job.resultStorage==="chunked_v1"){
    const rows=await readAllProductChunkRows(job,"result"),view=Object.assign({},job,{products:rows,rawProducts:[]});
    return attachProductRuntime(publicProductJob(view),runtime);
  }
  return attachProductRuntime(publicProductJob(job),runtime);
}

function fallbackLikelyProductUrl(value, supplierSiteUrl) {
  const url=safeUrl(value);if(!url||!sameSupplierSite(supplierSiteUrl,url))return false;
  try{
    const u=new URL(url),path=lower(u.pathname),query=lower(u.search),joined=path+query;
    if(/\.(?:pdf|hwp|hwpx|docx?|xlsx?|pptx?|zip|rar|7z|css|js|json|xml)(?:$|[?#])/i.test(joined))return false;
    if(/(?:\/news|\/press|\/board|\/notice|\/blog|\/research|\/report|\/download|\/file|\/support|\/faq|\/login|\/member|\/cart|\/order)(?:\/|\?|$)/i.test(joined))return false;
    // Keep catalog URLs as discovery sources, not candidate items. The same
    // product identity gate applies to primary and fallback discovery.
    return ProductRanking.isSpecificProductUrl(url);
  }catch(_error){return false;}
}
function fallbackDecodeHtml(value){return text(value).replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,'<').replace(/&gt;/gi,'>');}
async function fallbackDiscoverSupplierProducts(sourceInput, scopeInput) {
  const source=plain(sourceInput),supplierSiteUrl=safeUrl(first(source.supplierSiteUrl,source.url)),candidateUrl=safeUrl(source.sourceCandidateUrl),scope=plain(scopeInput);
  if(!supplierSiteUrl)return{items:[],trace:{fallback:false,status:'supplier_url_missing'}};
  const urls=[],seenUrls=new Set(),addUrl=(value)=>{const url=safeUrl(value);if(!url||!sameSupplierSite(supplierSiteUrl,url))return;const key=lower(url);if(seenUrls.has(key))return;seenUrls.add(key);urls.push(url);};
  addUrl(supplierSiteUrl);addUrl(candidateUrl);addUrl(source.sourcePageUrl);addUrl(source.categoryPageUrl);addUrl(source.catalogPageUrl);addUrl(source.productListUrl);for(const value of array(source.sourcePageUrls))addUrl(value);
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),6500),headers={'user-agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/151 Safari/537.36 IGDC-MARU-ProductFallback/1.0','accept':'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5','accept-language':scope.country==='KR'?'ko-KR,ko;q=0.9,en;q=0.6':'en-US,en;q=0.8'};
  const found=[],seen=new Set();
  try{
    for(const pageUrl of urls){
      let res;try{res=await fetch(pageUrl,{redirect:'follow',signal:controller.signal,headers});}catch(_e){continue;}if(!res.ok)continue;
      const type=lower(res.headers.get('content-type'));if(type&&type.indexOf('html')<0&&type.indexOf('xhtml')<0)continue;
      const html=(await res.text()).slice(0,1400000),base=res.url||pageUrl;
      const rx=/(?:href|data-href|data-url|data-link|data-product-url|data-goods-url)\s*=\s*["']([^"']+)["']/gi;let m;
      while((m=rx.exec(html))){
        let raw=fallbackDecodeHtml(m[1]).replace(/\\u002f/gi,'/').replace(/\\\//g,'/');let absolute='';try{absolute=new URL(raw,base).toString();}catch(_e){continue;}
        if(!fallbackLikelyProductUrl(absolute,supplierSiteUrl))continue;let key='';try{const u=new URL(absolute);u.hash='';key=lower(u.toString());}catch(_e){continue;}if(seen.has(key))continue;seen.add(key);
        const left=Math.max(0,m.index-900),right=Math.min(html.length,rx.lastIndex+1400),context=html.slice(left,right),nameMatch=context.match(/(?:data-(?:goods|product)-name|title|alt)\s*=\s*["']([^"']{2,220})["']/i),tagMatch=context.match(/<(?:strong|em|span|p|div|a)\b[^>]*>([^<>]{2,220})<\/(?:strong|em|span|p|div|a)>/i),name=fallbackDecodeHtml(first(nameMatch&&nameMatch[1],tagMatch&&tagMatch[1],'상품명 확인 중')).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,220)||'상품명 확인 중',imgMatch=context.match(/<img\b[^>]*(?:data-original|data-lazy-src|data-src|src)\s*=\s*["']([^"']+)["']/i);let image='';if(imgMatch){try{image=new URL(fallbackDecodeHtml(imgMatch[1]),base).toString();}catch(_e){image='';}}
        found.push({id:'product_ref_fallback_'+sha256(key).slice(0,20),entityKind:'product_reference',productName:name,title:name,productUrl:absolute,url:absolute,imageUrl:image,imageOriginalUrl:image,imageSource:image?'fallback_product_context':'',supplierId:text(source.supplierId),supplierName:text(source.supplierName),supplierSiteUrl,supplierType:text(source.supplierType),supplierTrustScore:Number(source.trustScore)||0,supplierDecision:text(source.supplierDecision),supplierApprovalReady:source.approvalReady===true,supplierEvidenceReady:source.evidenceReady===true,countryLogistics:plain(source.countryLogistics),
          supplierPolicyChecks:plain(source.supplierPolicyChecks),supplierOriginCountryClaim:text(source.sellerAddressCountryClaim||source.supplierOriginCountryClaim),
          internationalSafety:plain(source.internationalSafety),sourcePageUrl:base,jsonLdProduct:false,offerPresent:false,provisionalName:name==='상품명 확인 중',productPageLive:null,sameSupplierSite:true,inspectionComplete:false,researchStatus:'discovered_fallback',slotDecision:'undecided',publicPublication:false,automaticImport:false});
        if(found.length>=80)break;
      }
      if(found.length>=80)break;
    }
  }finally{clearTimeout(timer);}
  return{items:found,trace:{fallback:true,status:found.length?'ok':'empty',count:found.length,pagesChecked:urls.length}};
}

async function advanceProductResearchJob(actorId, input) {
  const scope=researchScope(input),requestedJobId=text(input&&input.jobId);
  let runtime={};try{runtime=await productRuntimeRule(scope);}catch(_runtimeReadError){runtime={};}
  const job=await productJobRule(scope);if(!job||job.schema!==PRODUCT_JOB_SCHEMA){const error=new Error("진행 중인 공식 상품 리서치 작업이 없습니다.");error.statusCode=404;throw error;}
  if(requestedJobId&&text(job.jobId)&&requestedJobId!==text(job.jobId)){const error=new Error("현재 국가·지역의 최신 상품 리서치 작업과 요청 작업 ID가 일치하지 않습니다.");error.statusCode=409;throw error;}
  const pauseMatches=runtime.pauseRequested===true&&(!text(runtime.jobId)||text(runtime.jobId)===text(job.jobId));
  if(pauseMatches&&runtime.checkpoint&&text(runtime.checkpoint.jobId)===text(job.jobId))return attachProductRuntime(productRuntimeCheckpoint(runtime.checkpoint,scope),runtime);
  if(pauseMatches)return attachProductRuntime(productResearchStepResponse(job,input),runtime);
  if(job.status==="staging"){
    // Legacy jobs were left in staging and could auto-write the C-stage ledger
    // on every resume. They are already inspected: checkpoint and end A/B only.
    job.status="complete";job.finishedAt=job.finishedAt||iso();job.lastError=null;
    job.trace=array(job.trace).concat([{at:iso(),source:"legacy-staging-recovery",status:"safe_complete_no_candidate_write",automaticPrivateQueueWrite:false}]).slice(-240);
    await saveProductJob(job,actorId);
    const view=productResearchStepResponse(job,input);
    view.registrationRequired=true;
    return attachProductRuntime(view,await refreshPausedProductRuntime(scope,actorId,job,requestedJobId));
  }
  if(["complete","cancelled"].includes(job.status))return attachProductRuntime(productResearchStepResponse(job,input),runtime);

  // Legacy v12.10/v12.11 jobs may already contain hundreds of inspected rows in
  // one JSON rule. Migrate only a few 50-row chunks per request before doing any
  // new network work. The legacy array is dropped only after every chunk exists.
  if(job.resultStorage!=="chunked_v1"&&array(job.products).length>80){
    const migration=await migrateLegacyProductResultsStep(job,actorId,3);
    if(!migration.complete){
      const view=compactProductResearchStep(job);view.migration=Object.assign({active:true,kind:"legacy_results_to_country_region_chunks"},migration);
      return attachProductRuntime(view,runtime);
    }
  }

  try{
    if(job.status==="discovering"){
      const sources=array(job.supplierSources),cursor=Number(job.discoveryCursor||0),retryQueue=array(job.supplierRetryQueue);
      let source=null,retryKey="",retryMode=false;
      if(cursor<sources.length)source=sources[cursor];
      else if(retryQueue.length){retryKey=text(retryQueue.shift());job.supplierRetryQueue=retryQueue;source=sources.find((row)=>productSupplierSourceKey(row)===retryKey)||null;retryMode=true;}
      if(!source){prepareProductInspectionPhase(job);job.status="inspecting";}
      else{
        let result;
        try{result=await RegionalSelector.discoverSupplierProductsStep(source,{country:scope.country,region:scope.region,limit:100,timeoutMs:7000});}
        catch(discoveryError){result={ok:true,items:[],retryable:true,trace:{source:"supplier-product-discovery",status:"step_exception",detail:text(discoveryError&&discoveryError.message),code:text(discoveryError&&discoveryError.code)||null,retryable:true}};job.errors=array(job.errors).concat([{at:iso(),stage:"discovering",supplierKey:productSupplierSourceKey(source),message:text(discoveryError&&discoveryError.message)||"supplier_product_discovery_failed",recoverable:true}]).slice(-60);}
        if(!array(result.items).some(item=>!ProductSellerOriginGuard.reason(source,item))){
          try{
            const fallback=await fallbackDiscoverSupplierProducts(source,scope);
            if(array(fallback.items).length){result=Object.assign({},result,{items:fallback.items,retryable:false,trace:Object.assign({},plain(result.trace),{fallbackDiscovery:true,fallbackCount:array(fallback.items).length,fallbackStatus:plain(fallback.trace).status})});}
            else result=Object.assign({},result,{trace:Object.assign({},plain(result.trace),{fallbackDiscovery:true,fallbackCount:0,fallbackStatus:plain(fallback.trace).status})});
          }catch(fallbackError){result=Object.assign({},result,{trace:Object.assign({},plain(result.trace),{fallbackDiscovery:true,fallbackCount:0,fallbackStatus:'error',fallbackDetail:text(fallbackError&&fallbackError.message)})});}
        }
        const sourceSettlement=normalizeAffiliateSettlement(source.affiliateSettlement,{existing:source.affiliateSettlement});
        // A search engine may return Google product/service pages for an
        // unrelated country's merchant. Only seller-origin-matching product
        // references enter the automatic inspection/registration pipeline.
        const discoveredRaw=array(result.items),matchedRows=discoveredRaw.filter(row=>!ProductSellerOriginGuard.reason(source,row));
        const supplierOriginRejected=discoveredRaw.length-matchedRows.length;
        const discoveredItems=orderProductDiscoveryByPolicy(matchedRows.map((row)=>compactProductWorkingRow(Object.assign({},row,{affiliateSettlement:sourceSettlement,affiliateStage:sourceSettlement.stage,supplierAdminPinned:source.adminPinned===true,supplierManualRegistered:source.manualRegistered===true,manualSupplierId:text(source.manualSupplierId),supplierAffiliatePriority:sourceSettlement.stageRank,countryLogistics:plain(source.countryLogistics),
          supplierPolicyChecks:plain(source.supplierPolicyChecks),supplierOriginCountryClaim:text(source.sellerAddressCountryClaim),
          internationalSafety:plain(source.internationalSafety)}))),job.rankingContext);
        if(job.discoveryStorage==="chunked_v1"){
          await appendProductChunkRows(job,"discovery",discoveredItems,actorId);
          job.rawProductCount=Math.max(Number(job.rawProductCount||0),Number(job.discoveryResultCount||0));
        }else job.rawProducts=mergeProductRows(job.rawProducts,discoveredItems,PRODUCT_PORTFOLIO_LIMIT);
        const researchedKey=productSupplierSourceKey(source),trace=Object.assign({},plain(result.trace),{supplierOriginRejected,sourceItemsReturned:discoveredRaw.length,verifiedSourceItems:discoveredItems.length}),retryable=result.retryable===true||trace.retryable===true,retryCounts=plain(job.supplierDiscoveryRetryCounts);job.supplierDiscoveryRetryCounts=retryCounts;
        if(retryable&&!discoveredItems.length&&researchedKey){const attempt=Number(retryCounts[researchedKey]||0)+1;retryCounts[researchedKey]=attempt;if(attempt<3){const queue=array(job.supplierRetryQueue);if(!queue.includes(researchedKey))queue.push(researchedKey);job.supplierRetryQueue=queue;}else{const deferred=array(job.temporarilyDeferredSupplierKeys);if(!deferred.includes(researchedKey))deferred.push(researchedKey);job.temporarilyDeferredSupplierKeys=deferred;}if(!array(job.zeroProductSupplierKeys).includes(researchedKey))job.zeroProductSupplierKeys=array(job.zeroProductSupplierKeys).concat([researchedKey]);}
        else if(researchedKey){if(!array(job.researchedSupplierKeys).includes(researchedKey))job.researchedSupplierKeys=array(job.researchedSupplierKeys).concat([researchedKey]);job.temporarilyDeferredSupplierKeys=array(job.temporarilyDeferredSupplierKeys).filter((key)=>key!==researchedKey);if(discoveredItems.length){job.zeroProductSupplierKeys=array(job.zeroProductSupplierKeys).filter((key)=>key!==researchedKey);}else if(!array(job.zeroProductSupplierKeys).includes(researchedKey)){job.zeroProductSupplierKeys=array(job.zeroProductSupplierKeys).concat([researchedKey]);}}
        if(!retryMode)job.discoveryCursor=cursor+1;
        job.trace=array(job.trace).concat([Object.assign({at:iso(),supplierIndex:retryMode?cursor:job.discoveryCursor-1,supplierKey:researchedKey||null,retryMode,retryAttempt:researchedKey?Number(retryCounts[researchedKey]||0):0,chunked:job.discoveryStorage==="chunked_v1",discoveredTotal:productRawProductCount(job)},trace)]).slice(-240);
        if(job.discoveryCursor>=sources.length&&!array(job.supplierRetryQueue).length){prepareProductInspectionPhase(job);job.status="inspecting";}
      }
    }else if(job.status==="inspecting"){
      if(job.inspectionStorage==="discovery_chunks_v1"){
        const total=Math.max(0,Number(job.inspectionTotalCount||job.discoveryResultCount||0)),sequentialCursor=Math.min(total,Math.max(0,Number(job.inspectCursor||0))),retryRefs=array(job.productInspectionRetryRefs);
        let refs=[],sequential=false;
        if(sequentialCursor<total){sequential=true;for(let index=sequentialCursor;index<Math.min(total,sequentialCursor+2);index++)refs.push({index,attempt:0});}
        else if(retryRefs.length){refs=retryRefs.splice(0,2);job.productInspectionRetryRefs=retryRefs;}
        if(!refs.length){prepareProductStagingPhase(job);}
        else{
          const sourceRows=[];
          for(const ref of refs){const row=(await readProductChunkRange(job,"discovery",Number(ref.index||0),1))[0];if(row)sourceRows.push(Object.assign({},row,{_researchSourceIndex:Number(ref.index||0),_researchRetryAttempt:Number(ref.attempt||0)}));}
          const result=sourceRows.length?await RegionalSelector.inspectProductResearchStep(sourceRows,{country:scope.country,region:scope.region,timeoutMs:6000}):{items:[]};
          const completed=[],deferredKeys=array(job.temporarilyDeferredProductKeys),pending=array(job.productInspectionRetryRefs);
          const byIndex=new Map(sourceRows.map((row)=>[Number(row._researchSourceIndex),row]));
          for(let pos=0;pos<sourceRows.length;pos++){
            const sourceRow=sourceRows[pos],item=array(result.items)[pos]||sourceRow,index=Number(sourceRow._researchSourceIndex),identity=ProductRanking.productIdentity(item)||ProductRanking.productIdentity(sourceRow),retryable=item&&item.inspectionDeferred===true,previousAttempt=Number(sourceRow._researchRetryAttempt||0);
            if(retryable){
              const attempt=previousAttempt+1;
              if(attempt<3&&!pending.some((ref)=>Number(ref.index)===index))pending.push({index,attempt});
              else if(identity&&!deferredKeys.includes(identity))deferredKeys.push(identity);
            }else{
              const compactItem=compactProductWorkingRow(Object.assign({},item,{inspectedAt:text(item&&item.inspectedAt)||iso(),researchCycleJobId:job.jobId}));
              completed.push(compactItem);
              if(identity){const at=deferredKeys.indexOf(identity);if(at>=0)deferredKeys.splice(at,1);}
            }
          }
          if(completed.length)await appendInspectedProductResults(job,completed,actorId);
          if(sequential)job.inspectCursor=Math.min(total,sequentialCursor+refs.length);
          job.productInspectionRetryRefs=pending.slice(0,PRODUCT_PORTFOLIO_LIMIT);job.productInspectionRetryPending=job.productInspectionRetryRefs.length;job.temporarilyDeferredProductKeys=deferredKeys;
          const progress=productProgress(job);job.trace=array(job.trace).concat([{at:iso(),source:"product-page-inspection",status:"ok",count:completed.length,deferred:sourceRows.length-completed.length,retryPending:job.productInspectionRetryRefs.length,done:Number(progress.inspection.done||0),total:Number(progress.inspection.total||0),chunked:true}]).slice(-240);
          if(Number(job.inspectCursor||0)>=total&&!job.productInspectionRetryRefs.length)prepareProductStagingPhase(job);
        }
      }else{
        const batch=array(job.inspectionPool).slice(Number(job.inspectCursor||0),Number(job.inspectCursor||0)+2);
        if(!batch.length)prepareProductStagingPhase(job);
        else{
          const result=await RegionalSelector.inspectProductResearchStep(batch,{country:scope.country,region:scope.region,timeoutMs:6000}),retryCounts=plain(job.productInspectionRetryCounts),deferredKeys=array(job.temporarilyDeferredProductKeys),completed=[];let retryPending=0;job.productInspectionRetryCounts=retryCounts;
          for(const item of array(result.items)){const identity=ProductRanking.productIdentity(item),retryable=item&&item.inspectionDeferred===true;if(retryable&&identity){const attempt=Number(retryCounts[identity]||0)+1;retryCounts[identity]=attempt;if(attempt<3){job.inspectionPool=array(job.inspectionPool).concat([Object.assign({},item,{inspectionDeferred:false})]);retryPending+=1;}else if(!deferredKeys.includes(identity))deferredKeys.push(identity);}else{const compactItem=compactProductWorkingRow(Object.assign({},item,{inspectedAt:text(item&&item.inspectedAt)||iso(),researchCycleJobId:job.jobId}));completed.push(compactItem);}}
          if(completed.length){if(job.resultStorage==="chunked_v1")await appendInspectedProductResults(job,completed,actorId);else job.products=mergeProductRows(job.products,completed,PRODUCT_PORTFOLIO_LIMIT);}
          job.temporarilyDeferredProductKeys=deferredKeys;job.productInspectionRetryPending=retryPending;job.inspectCursor=Number(job.inspectCursor||0)+batch.length;job.inspectionTotalCount=Math.max(Number(job.inspectionTotalCount||0),Number(job.inspectionProcessedBase||0)+array(job.inspectionPool).length);
          const progress=productProgress(job);job.trace=array(job.trace).concat([{at:iso(),source:"product-page-inspection",status:"ok",count:completed.length,deferred:array(result.items).length-completed.length,retryPending,done:Number(progress.inspection.done||0),total:Number(progress.inspection.total||0),chunked:job.resultStorage==="chunked_v1"}]).slice(-240);
          if(job.inspectCursor>=array(job.inspectionPool).length){compactProductInspectionCheckpoint(job,true);prepareProductStagingPhase(job);}else compactProductInspectionCheckpoint(job,false);
        }
      }
    }
    job.lastError=null;await saveProductJob(job,actorId);
    const afterRuntime=await refreshPausedProductRuntime(scope,actorId,job,requestedJobId);
    return attachProductRuntime(productResearchStepResponse(job,input),afterRuntime);
  }catch(error){
    job.lastError={at:iso(),stage:job.status,message:text(error&&error.message),code:text(error&&error.code)||null};job.errors=array(job.errors).concat([job.lastError]).slice(-60);
    try{await saveProductJob(job,actorId);}catch(_saveError){}
    try{await refreshPausedProductRuntime(scope,actorId,job,requestedJobId);}catch(_runtimeCheckpointError){}
    throw error;
  }
}

function productQueueIdentity(row){
  return ProductRanking.productIdentity(row)||text(row&&row.productIdentity)||text(row&&row.id)||productUrl(row);
}
function productSelectionAliases(row){
  return Array.from(new Set([text(row&&row.id),text(row&&row.productIdentity),ProductRanking.productIdentity(row),productUrl(row)].map(text).filter(Boolean)));
}
function productSelectionMatches(row,requestedIds){
  if(!requestedIds||!requestedIds.size)return false;
  return productSelectionAliases(row).some((key)=>requestedIds.has(key));
}
async function resolveChunkedProductSelection(job,input){
  const refs=array(input&&input.productRefs).slice(0,100),ids=new Set(array(input&&input.productIds).map(text).filter(Boolean).slice(0,100)),out=[],seen=new Set();
  if(refs.length){
    const byChunk=new Map();
    for(const ref of refs){const index=Math.floor(Number(ref&&ref.resultIndex));if(!Number.isFinite(index)||index<0||index>=Number(job.resultCount||0))continue;const chunkIndex=Math.floor(index/PRODUCT_CHUNK_SIZE);if(!byChunk.has(chunkIndex))byChunk.set(chunkIndex,[]);byChunk.get(chunkIndex).push({index,id:text(ref&&ref.id)});}
    for(const [chunkIndex,entries] of byChunk){const chunk=await productChunkRule(job.scope,job.jobId,"result",chunkIndex),rows=array(chunk.rows);for(const entry of entries){const row=rows[entry.index-chunkIndex*PRODUCT_CHUNK_SIZE],aliases=productSelectionAliases(row);if(!row||(entry.id&&!aliases.includes(entry.id)))continue;const key=ProductRanking.productIdentity(row)||text(row&&row.id)||productUrl(row);if(key&&!seen.has(key)){seen.add(key);out.push(row);}}}
    if(out.length)return out;
  }
  if(!ids.size)return[];
  const total=Math.max(0,Number(job.resultCount||0));
  for(let offset=0;offset<total&&out.length<ids.size;offset+=PRODUCT_STATUS_PAGE_LIMIT){const rows=await readProductChunkRange(job,"result",offset,PRODUCT_STATUS_PAGE_LIMIT);for(const row of rows){const identity=ProductRanking.productIdentity(row),key=identity||text(row&&row.id)||productUrl(row);if(productSelectionMatches(row,ids)&&key&&!seen.has(key)){seen.add(key);out.push(row);}}}
  return out;
}
async function registeredProductCandidateByUrl(product,scope){
  const url=productUrl(product);if(!url)return null;
  try{
    const rows=await SlotStore.select("gslot_candidates","select=id,official_url,status,source_ref,source_payload&source_ref=eq."+encodeURIComponent(PRODUCT_SOURCE_REF)+"&official_url=eq."+encodeURIComponent(url)+"&limit=300");
    const row=array(rows).find(r=>heldCandidateMatchesScope(r,scope));return row&&text(row.source_ref)===PRODUCT_SOURCE_REF?row:null;
  }catch(_error){return null;}
}
async function durableProductCandidate(scope,product,candidateIdInput){
  const candidateId=text(candidateIdInput)||productCandidateId(scope,product);
  if(candidateId){
    try{
      const row=array(await SlotStore.select("gslot_candidates","select=id,official_url,status,source_ref,source_payload&id=eq."+encodeURIComponent(candidateId)+"&limit=1"))[0];
      if(row&&text(row.source_ref)===PRODUCT_SOURCE_REF&&heldCandidateMatchesScope(row,scope))return row;
    }catch(_error){}
  }
  return registeredProductCandidateByUrl(product,scope);
}
function candidateNeedsQueueReactivation(row){
  const payload=plain(row&&row.source_payload),decision=lower(payload.slotDecision),control=plain(payload.managementControl),queue=plain(payload.queueControl),front=plain(payload.frontPublication),frontStatus=lower(front.status);
  return decision==="hold"&&plain(control.latestResearchHandoff).completed!==true&&control.administratorLocked!==true&&control.aiReclassificationAllowed!==false&&queue.permanentExcluded!==true&&!(["queued","publish_requested","published","matched","active","unpublish_requested"].includes(frontStatus));
}
async function reconcileExplicitPrivateQueueSelection(scope,products,handled,rankingContext,optionsInput){
  const options=plain(optionsInput),reactivateReviewable=options.reactivateReviewable===true,selected=array(products).slice(0,100),evaluated=array(ProductRanking.buildPortfolio(selected,plain(rankingContext)).products),identityByCandidate=new Map(),candidateIds=[];
  for(const product of evaluated){const identity=productQueueIdentity(product);if(!identity)continue;const candidateId=productCandidateId(scope,product);if(!candidateId)continue;identityByCandidate.set(candidateId,{identity,product});candidateIds.push(candidateId);}
  const existing=await candidateRowsByIds(new Set(candidateIds)),actualCandidateIds=[],actualIdentities=new Set(),unresolved=[];let staleHandledRepaired=0,reactivationPending=0;
  for(const [candidateId,entry] of identityByCandidate){const row=existing.get(candidateId),registered=!!(row&&text(row.source_ref)===PRODUCT_SOURCE_REF);if(registered){if(reactivateReviewable&&candidateNeedsQueueReactivation(row)){handled.delete(entry.identity);reactivationPending+=1;}else{handled.add(entry.identity);actualIdentities.add(entry.identity);actualCandidateIds.push(text(row.id)||candidateId);}}else unresolved.push({candidateId,identity:entry.identity,product:entry.product});}
  /* Product identity can legitimately change when a later research cycle improves
     a title/image. The durable private ledger is URL-stable, so reconcile the
     unresolved deterministic IDs against official_url as well. Without this,
     the same first 10 rows were repeatedly treated as unstaged forever. */
  for(let offset=0;offset<unresolved.length;offset+=6){
    const group=unresolved.slice(offset,offset+6),rows=await Promise.all(group.map((entry)=>registeredProductCandidateByUrl(entry.product,scope)));
    for(let i=0;i<group.length;i++){const entry=group[i],row=rows[i];if(row){if(reactivateReviewable&&candidateNeedsQueueReactivation(row)){handled.delete(entry.identity);reactivationPending+=1;}else{handled.add(entry.identity);actualIdentities.add(entry.identity);actualCandidateIds.push(text(row.id));}}else if(handled.delete(entry.identity))staleHandledRepaired+=1;}
  }
  return{products:evaluated,actualCandidateIds:Array.from(new Set(actualCandidateIds.filter(Boolean))),actualIdentities,staleHandledRepaired,reactivationPending,checked:identityByCandidate.size};
}

async function unmatchPrivateResearchRows(actorId,scope,products,handled,explicitlyUnstaged){
  let removed=0,skipped=0,blocked=0,failed=0;const details=[];
  for(const product of array(products).slice(0,100)){
    const identity=ProductRanking.productIdentity(product);
    try{
      let candidateId=productCandidateId(scope,product),candidate=array(await SlotStore.select("gslot_candidates","select=id,status,source_ref,source_payload,official_url&id=eq."+encodeURIComponent(candidateId)+"&limit=1"))[0];
      if(!candidate){const currentUrl=productUrl(product);if(currentUrl)candidate=array(await SlotStore.select("gslot_candidates","select=id,status,source_ref,source_payload,official_url&source_ref=eq."+encodeURIComponent(PRODUCT_SOURCE_REF)+"&official_url=eq."+encodeURIComponent(currentUrl)+"&limit=1000")).find(r=>heldCandidateMatchesScope(r,scope));if(candidate)candidateId=text(candidate.id);}
      if(!candidate||text(candidate.source_ref)!==PRODUCT_SOURCE_REF){skipped+=1;handled.delete(identity);if(identity)explicitlyUnstaged.add(identity);details.push({productId:text(product.id),candidateId:candidateId||null,status:"not_registered"});continue;}
      const payload=plain(candidate.source_payload),decision=lower(payload.slotDecision||"undecided"),control=plain(payload.managementControl),front=plain(payload.frontPublication),frontStatus=lower(front.status),status=lower(candidate.status||"approval_pending");
      const handoff=plain(control.latestResearchHandoff);
      // Unstaging a research JOB is not authorization to physically DELETE an
      // already registered candidate from the permanent management ledger.
      // This includes candidates moved to the unassigned review queue.
      const protectedState=handoff.registered===true||handoff.completed===true||decision!=="undecided"||control.administratorLocked===true||!["approval_pending","research_pending"].includes(status)||["queued","publish_requested","published","matched","active","unpublish_requested"].includes(frontStatus);
      let assignmentExists=false;if(!protectedState)assignmentExists=array(await SlotStore.select("gslot_slot_assignments","select=id&candidate_id=eq."+encodeURIComponent(candidateId)+"&limit=1")).length>0;
      if(protectedState||assignmentExists){blocked+=1;details.push({productId:text(product.id),candidateId,status:"protected_downstream_state"});continue;}
      // A registered candidate is a permanent ledger record, regardless of
      // legacy handoff metadata. Leave it intact and report the blocked delete.
      blocked+=1;details.push({productId:text(product.id),candidateId,status:"registered_candidate_preserved"});
    }catch(error){failed+=1;details.push({productId:text(product&&product.id),candidateId:null,status:"failed",error:text(error&&error.message||error)});}
  }
  return{removed,skipped,blocked,failed,details};
}
async function persistLatestProductPermanentExclusion(actorId,scope,productInput){
  const product=plain(productInput),candidateId=productCandidateId(scope,product),now=iso();
  let existing=array(await SlotStore.select("gslot_candidates","select=id,status,source_ref,source_payload,official_url,thumbnail_url,title&id=eq."+encodeURIComponent(candidateId)+"&limit=1"))[0];
  if(existing&&text(existing.source_ref)!==PRODUCT_SOURCE_REF){const error=new Error("existing_non_product_candidate_preserved");error.code="existing_non_product_candidate_preserved";throw error;}
  const base=productCandidatePayload(actorId,scope,product,"research_pending"),prior=plain(existing&&existing.source_payload),payload=Object.assign({},base,prior,{
    title:first(base.title,prior.title,text(product.productName||product.title)||"영구 제외 상품"),
    url:first(base.url,prior.url,productUrl(product)),externalProductUrl:first(base.externalProductUrl,prior.externalProductUrl,productUrl(product)),
    image:first(base.image,prior.image,productImageUrl(product)),thumb:first(base.thumb,prior.thumb,productImageUrl(product)),
    slotDecision:"purge",approvedPlacement:null,selectedPlacement:null,placement:null,publicPublication:false,automaticImport:false,
    queueControl:Object.assign({},plain(prior.queueControl),{schema:"igdc-private-product-queue-control.v1",action:"purge",hiddenFromCountryQueue:true,permanentExcluded:true,rediscoveryAllowed:false,decidedAt:now,decidedBy:text(actorId)||"administrator"}),
    review:Object.assign({},plain(prior.review),{state:"permanent_excluded",decidedAt:now,decidedBy:text(actorId)||"administrator"}),
    managementControl:Object.assign({},plain(prior.managementControl),{schema:"igdc-product-management-control.v1",source:"administrator",administratorLocked:true,aiReclassificationAllowed:false,updatedAt:now,updatedBy:text(actorId)||"administrator"})
  });
  delete payload.page;delete payload.channel;delete payload.section;delete payload.psom_key;delete payload.slot;
  const existingRelations=array(await SlotStore.select("gslot_slot_assignments","select=id&candidate_id=eq."+encodeURIComponent(candidateId)+"&limit=1"));
  if(existingRelations.length)throw Object.assign(new Error("assigned_product_requires_section_management_before_exclusion"),{statusCode:409});
  const row={id:candidateId,kind:"product",title:text(payload.title)||"영구 제외 상품",official_url:safeUrl(payload.externalProductUrl)||null,status:checkedCandidateStatus(existing),source_ref:PRODUCT_SOURCE_REF,thumbnail_url:safeUrl(payload.image)||null,description:"Administrator permanent product exclusion tombstone.",owner_note:"관리자가 최신 상품 리서치 목록에서 영구 제외했습니다. 동일 상품의 자동 재수집·승격을 차단합니다.",source_payload:storageSafeJsonValue(payload,0),updated_at:now};
  if(existing)await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(candidateId),row);else{row.created_at=now;row.created_by=text(actorId)||"administrator";await SlotStore.insert("gslot_candidates",row,"resolution=merge-duplicates,return=minimal");}
  return{candidateId,status:"permanent_excluded",identity:ProductRanking.productIdentity(product)||text(product.id)||productUrl(product)};
}


function latestProductValidationDisposition(productInput){
  const product=plain(productInput),readiness=ProductPipeline.researchReadiness(product),risk=plain(product.riskAssessment),status=lower(product.researchStatus),blockers=array(readiness.blockers).map(lower),reviewGaps=array(readiness.reviewGaps).map(lower);
  const structuralBlockers=new Set(["specific_product_detail_url_missing","template_or_placeholder_url","supplier_identity_missing","supplier_product_domain_mismatch"]);
  const structuralInvalid=!productUrl(product)||risk.specificProductUrl===false||product.sameSupplierSite===false||blockers.some((code)=>structuralBlockers.has(code))||["http_404","non_html"].includes(status);
  // A temporary 403/429/Cafe24 restriction or incomplete scraper run is NOT a
  // seller-confirmed product deletion. Leave the newly researched row in the
  // latest review inbox; never manufacture a hold/reject for missing evidence.
  const decision=structuralInvalid?"reject":"pending";
  const reason=structuralInvalid?"invalid_product_reference":((product.productPageLive===false||risk.explicitUnavailable===true||blockers.includes("product_page_unavailable"))?"awaiting_confirmed_product_page":"validation_incomplete");
  return{decision,reason,blockers,reviewGaps,status:status||null};
}
async function persistLatestProductValidationDisposition(actorId,scope,productInput,dispositionInput){
  const product=plain(productInput),disposition=plain(dispositionInput),decision=disposition.decision==="reject"?"reject":"hold",candidateId=productCandidateId(scope,product),now=iso();
  if(!candidateId)return{status:"failed",decision,error:"missing_product_identity"};
  let existing=array(await SlotStore.select("gslot_candidates","select=id,status,source_ref,source_payload,official_url,thumbnail_url,title&id=eq."+encodeURIComponent(candidateId)+"&limit=1"))[0];
  if(!existing){const currentUrl=productUrl(product);if(currentUrl)existing=await registeredProductCandidateByUrl(product,scope);}
  if(existing&&!heldCandidateMatchesScope(existing,scope))return{status:"protected",decision,candidateId:null,reason:"cross_market_candidate_preserved"};
  if(existing&&text(existing.source_ref)!==PRODUCT_SOURCE_REF)return{status:"protected",decision,candidateId:text(existing.id)||candidateId,reason:"existing_non_product_candidate_preserved"};
  const prior=plain(existing&&existing.source_payload),priorDecision=lower(prior.slotDecision),priorControl=plain(prior.managementControl),priorQueue=plain(prior.queueControl),front=plain(prior.frontPublication),frontStatus=lower(front.status);
  const protectedState=plain(priorControl.latestResearchHandoff).completed===true||priorQueue.permanentExcluded===true||priorControl.administratorLocked===true||lower(priorControl.source)==="administrator"||priorDecision==="slot_candidate"||["queued","publish_requested","matched","published","active","unpublish_requested"].includes(frontStatus);
  if(protectedState)return{status:"protected",decision:priorDecision||decision,candidateId:text(existing&&existing.id)||candidateId,reason:"existing_downstream_or_administrator_state_preserved"};
  if(existing&&array(await SlotStore.select("gslot_slot_assignments","select=id&candidate_id=eq."+encodeURIComponent(text(existing.id))+"&limit=1")).length)
    return{status:"protected",decision:priorDecision||decision,candidateId:text(existing.id),reason:"existing_assignment_preserved"};
  const base=preserveOrMarkNewForeignCandidate(productCandidatePayload(actorId,scope,product,"research_pending"),scope,existing),payload=Object.assign({},prior,base),finalId=text(existing&&existing.id)||candidateId;
  payload.id=finalId;payload.slotDecision=decision;payload.approvedPlacement=null;payload.selectedPlacement=null;payload.placement=null;payload.publicPublication=false;payload.automaticImport=false;
  payload.queueControl=Object.assign({},priorQueue,{schema:"igdc-private-product-queue-control.v1",action:decision,hiddenFromCountryQueue:true,permanentExcluded:false,rediscoveryAllowed:true,automaticValidationDisposition:true,validationReason:text(disposition.reason),validationBlockers:array(disposition.blockers),validationReviewGaps:array(disposition.reviewGaps),decidedAt:now,decidedBy:text(actorId)||"administrator"});
  payload.review=Object.assign({},plain(prior.review),{state:decision==="reject"?"validation_rejected":"validation_hold",decidedAt:now,decidedBy:text(actorId)||"administrator",reason:text(disposition.reason)});
  payload.managementControl=Object.assign({},priorControl,{schema:"igdc-product-management-control.v1",source:"research_validation",administratorLocked:false,aiReclassificationAllowed:true,updatedAt:now,updatedBy:text(actorId)||"administrator"});
  payload.pipeline=Object.assign({},plain(payload.pipeline),{stage:decision==="reject"?"rejected":"held",nextGate:decision==="reject"?"new_valid_product_reference":"administrator_reconsideration",validationDisposition:true,updatedAt:now});
  delete payload.page;delete payload.channel;delete payload.section;delete payload.psom_key;delete payload.slot;
  // An invalid external reference can be held/rejected privately without
  // removing anyone else's assignment. Assigned candidates were guarded above.
  const row={id:finalId,kind:"product",title:text(payload.title)||text(product.productName||product.title)||"상품 검증 대기",official_url:safeUrl(payload.externalProductUrl)||null,status:checkedCandidateStatus(existing),source_ref:PRODUCT_SOURCE_REF,thumbnail_url:safeUrl(payload.image)||null,description:"Latest product research validation disposition.",owner_note:decision==="reject"?"최신 상품 검증에서 실제 상품 상세 URL 조건을 통과하지 못해 제외 목록으로 이동했습니다. 다음 리서치에서 유효 상품 URL이 다시 발견되면 재검토할 수 있습니다.":"최신 상품 검증이 일시적으로 완료되지 않아 보류 목록으로 이동했습니다. 다음 리서치 또는 관리자 재검토에서 다시 확인할 수 있습니다.",source_payload:storageSafeJsonValue(payload,0),updated_at:now};
  if(existing)await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(finalId),row);else{row.created_at=now;row.created_by=text(actorId)||"administrator";await SlotStore.insert("gslot_candidates",row,"resolution=merge-duplicates,return=minimal");}
  return{status:decision==="reject"?"rejected":"held",decision,candidateId:finalId,reason:text(disposition.reason)};
}
async function routeBlockedLatestProducts(actorId,scope,rowsInput){
  const rows=array(rowsInput).slice(0,100),out={attempted:rows.length,routedHold:0,routedReject:0,protectedPreserved:0,failed:0,details:[],consumedIdentities:[],candidateHoldKeys:[],candidateRejectKeys:[],protectedKeys:[]};
  const consumed=new Set(),holdKeys=new Set(),rejectKeys=new Set(),protectedKeys=new Set();
  for(const product of rows){
    const disposition=latestProductValidationDisposition(product),identity=productQueueIdentity(product),selectionKeys=productSelectionAliases(product);
    if(disposition.decision==="pending"){
      // Unknown evidence must not enter the excluded/held ledger or consume the
      // original latest result. A later verified pass may still promote it.
      out.details.push({productId:text(product&&product.id),status:"validation_pending_preserved_in_latest",reason:disposition.reason});
      continue;
    }
    try{
      const saved=await persistLatestProductValidationDisposition(actorId,scope,product,disposition),detail=Object.assign({productId:text(product&&product.id),title:text(product&&product.productName||product&&product.title)||null,url:productUrl(product)||null,identity:identity||null,selectionKeys},saved,{blockers:disposition.blockers,reviewGaps:disposition.reviewGaps});
      out.details.push(detail);
      if(saved.status==="held"){out.routedHold+=1;if(identity)consumed.add(identity);selectionKeys.forEach((key)=>holdKeys.add(key));}
      else if(saved.status==="rejected"){out.routedReject+=1;if(identity)consumed.add(identity);selectionKeys.forEach((key)=>rejectKeys.add(key));}
      else if(saved.status==="protected"){out.protectedPreserved+=1;if(identity)consumed.add(identity);selectionKeys.forEach((key)=>protectedKeys.add(key));}
      else out.failed+=1;
    }catch(error){out.failed+=1;out.details.push({productId:text(product&&product.id),title:text(product&&product.productName||product&&product.title)||null,url:productUrl(product)||null,identity:identity||null,selectionKeys,status:"failed",decision:disposition.decision,error:text(error&&error.message||error),blockers:disposition.blockers,reviewGaps:disposition.reviewGaps});}
  }
  out.routed=out.routedHold+out.routedReject;out.unresolved=Math.max(0,out.attempted-out.routed-out.protectedPreserved-out.failed);out.consumedIdentities=Array.from(consumed);out.candidateHoldKeys=Array.from(holdKeys);out.candidateRejectKeys=Array.from(rejectKeys);out.protectedKeys=Array.from(protectedKeys);return out;
}

async function stageCurrentProductResearchQueueChunked(actorId,input,job,runtime,scope,operation){
  // The chunked staging path is called directly before the outer staging
  // function's local pause flag exists. Resolve it from this job's checkpoint.
  const durablePaused=runtime.pauseRequested===true&&(!text(runtime.jobId)||text(runtime.jobId)===text(job.jobId));
  // Only the trusted scheduler actor can bypass a section-level candidate
  // reserve. Administrator-supplied request.source alone is not authority.
  const automaticInbox=lower(input&&input.source)==="scheduled_auto"&&text(actorId)==="scheduled-country-product-ai";
  const requestedIds=new Set(array(input&&input.productIds).map(text).filter(Boolean).slice(0,100)),hasSelection=requestedIds.size>0||array(input&&input.productRefs).length>0,handled=new Set(array(runtime.partialQueueStagedIdentities).map(text).filter(Boolean)),explicitlyUnstaged=new Set(array(runtime.partialQueueUnstagedIdentities).map(text).filter(Boolean));
  if(operation==="purge"){
    if(!hasSelection){const error=new Error("영구 제외할 최신 상품을 선택하세요.");error.statusCode=400;throw error;}
    const rows=await resolveChunkedProductSelection(job,input);
    if(!rows.length){const error=new Error("최신 리서치 결과에서 영구 제외 대상 ID를 찾지 못했습니다. 최신 목록을 새로 읽고 다시 시도하세요.");error.statusCode=409;error.code="LATEST_RESEARCH_PURGE_TARGET_NOT_FOUND";throw error;}
    const deletedLatest=new Set(array(runtime.latestResearchDeletedIdentities).map(text).filter(Boolean)),details=[];let excluded=0,failed=0;
    for(const product of rows){try{const saved=await persistLatestProductPermanentExclusion(actorId,scope,product),identity=saved.identity;if(identity)deletedLatest.add(identity);excluded+=1;details.push(saved);}catch(error){failed+=1;details.push({productId:text(product&&product.id),status:"failed",error:text(error&&error.message||error)});}}
    const deletedKeys=Array.from(new Set(rows.flatMap(productSelectionAliases))).slice(0,400),partialQueue={schema:"igdc-product-research-partial-private-queue.v4",operation:"purge",source:"latest_list_manual",eligible:rows.length,done:excluded,remaining:0,attempted:rows.length,handled:excluded,permanentExcluded:excluded,deletedKeys,blocked:0,failed,complete:true,researchStatus:job.status,researchCursorPreserved:true,latestResearchRowsPreserved:false,latestResearchRowsDeleted:excluded,rediscoveryAllowed:false,automaticFullCompletionStaging:false,stagedAt:iso(),stagedBy:text(actorId)||"administrator",details};
    {const permanent=new Set(array(runtime.permanentExcludedIdentities).map(text).filter(Boolean));for(const product of rows){const identity=ProductRanking.productIdentity(product)||text(product&&product.id)||productUrl(product);if(identity)permanent.add(identity);}runtime=await saveProductRuntime(scope,actorId,{jobId:job.jobId,latestResearchDeletedIdentities:Array.from(deletedLatest).slice(0,PRODUCT_PORTFOLIO_LIMIT),permanentExcludedIdentities:Array.from(permanent).slice(0,PRODUCT_PORTFOLIO_LIMIT),partialQueueLast:partialQueue});}
    return{ok:failed===0,reportType:"igdc-country-product-reference-partial-queue-stage",version:VERSION,jobId:job.jobId,status:job.status,scope:job.scope,partialQueue,pause:publicProductRuntime(runtime,job.jobId),safety:{researchCursorPreserved:true,currentCyclePermanentExclude:true,rediscoveryAllowedNextResearch:false,automaticPublicPublication:false,automaticSlotPlacement:false,checkout:false,payment:false}};
  }
  if(operation==="delete"){
    if(!hasSelection){const error=new Error("대기열에서 삭제할 최신 상품을 선택하세요.");error.statusCode=400;throw error;}
    const rows=await resolveChunkedProductSelection(job,input);
    if(!rows.length){const error=new Error("최신 리서치 결과에서 삭제 대상 ID를 찾지 못했습니다. 최신 목록을 새로 읽고 다시 시도하세요.");error.statusCode=409;error.code="LATEST_RESEARCH_DELETE_TARGET_NOT_FOUND";throw error;}
    const result=await unmatchPrivateResearchRows(actorId,scope,rows,handled,explicitlyUnstaged),deletedLatest=new Set(array(runtime.latestResearchDeletedIdentities).map(text).filter(Boolean));let deleted=0;
    // Deleting from the latest-research view is a list-management action. Always
    // hide the administrator-selected research rows from this cycle, even when a
    // downstream candidate/placement is protected. Protected downstream state is
    // kept intact and is reported separately in partialQueue.blocked.
    for(const row of rows){const identity=ProductRanking.productIdentity(row)||text(row&&row.id)||productUrl(row);if(identity&&!deletedLatest.has(identity)){deletedLatest.add(identity);deleted+=1;}}
    const deletedKeys=Array.from(new Set(rows.flatMap(productSelectionAliases))).slice(0,400);
    const partialQueue={schema:"igdc-product-research-partial-private-queue.v4",operation:"delete",source:"latest_list_manual",eligible:rows.length,done:deleted,remaining:0,attempted:rows.length,handled:deleted,deleted,deletedKeys,removed:result.removed,skipped:result.skipped,blocked:result.blocked,failed:result.failed,complete:true,researchStatus:job.status,researchCursorPreserved:true,latestResearchRowsPreserved:false,latestResearchRowsDeleted:deleted,protectedDownstreamPreserved:result.blocked,automaticFullCompletionStaging:false,stagedAt:iso(),stagedBy:text(actorId)||"administrator",details:result.details};
    runtime=await saveProductRuntime(scope,actorId,{jobId:job.jobId,partialQueueStagedIdentities:Array.from(handled).slice(0,PRODUCT_PORTFOLIO_LIMIT),partialQueueUnstagedIdentities:Array.from(explicitlyUnstaged).slice(0,PRODUCT_PORTFOLIO_LIMIT),latestResearchDeletedIdentities:Array.from(deletedLatest).slice(0,PRODUCT_PORTFOLIO_LIMIT),partialQueueLast:partialQueue});
    return{ok:true,reportType:"igdc-country-product-reference-partial-queue-stage",version:VERSION,jobId:job.jobId,status:job.status,scope:job.scope,partialQueue,pause:publicProductRuntime(runtime,job.jobId),safety:{researchCursorPreserved:true,currentCycleListDeleteOnly:true,rediscoveryAllowedNextResearch:true,protectedDownstreamStatePreserved:true,automaticPublicPublication:false,automaticSlotPlacement:false,checkout:false,payment:false}};
  }
  if(operation==="unmatch"){
    if(!hasSelection){const error=new Error("대기열 매칭을 해제할 최신 상품을 선택하세요.");error.statusCode=400;throw error;}
    const rows=await resolveChunkedProductSelection(job,input),result=await unmatchPrivateResearchRows(actorId,scope,rows,handled,explicitlyUnstaged),effectiveUnmatched=result.removed+result.skipped,partialQueue={schema:"igdc-product-research-partial-private-queue.v4",operation:"unmatch",source:"latest_list_manual",eligible:rows.length,done:effectiveUnmatched,remaining:0,attempted:rows.length,handled:effectiveUnmatched,removed:result.removed,alreadyUnmatched:result.skipped,skipped:result.skipped,blocked:result.blocked,failed:result.failed,complete:true,researchStatus:job.status,researchCursorPreserved:true,latestResearchRowsPreserved:true,automaticFullCompletionStaging:false,stagedAt:iso(),stagedBy:text(actorId)||"administrator",details:result.details};
    runtime=await saveProductRuntime(scope,actorId,{jobId:job.jobId,partialQueueStagedIdentities:Array.from(handled).slice(0,PRODUCT_PORTFOLIO_LIMIT),partialQueueUnstagedIdentities:Array.from(explicitlyUnstaged).slice(0,PRODUCT_PORTFOLIO_LIMIT),partialQueueLast:partialQueue});
    return{ok:true,reportType:"igdc-country-product-reference-partial-queue-stage",version:VERSION,jobId:job.jobId,status:job.status,scope:job.scope,partialQueue,pause:publicProductRuntime(runtime,job.jobId),safety:{researchCursorPreserved:true,latestResearchRowsPreserved:true,automaticPublicPublication:false,automaticSlotPlacement:false,checkout:false,payment:false}};
  }

  let scanCursor=Math.max(0,Number(runtime.partialQueueScanCursor||0)),selectedRows=hasSelection?await resolveChunkedProductSelection(job,input):[],batch=[],scanned=0,total=Math.max(0,Number(job.resultCount||0)),manualReviewQueue=lower(input&&input.source)==="latest_list_manual",selectionReconcile={actualCandidateIds:[],actualIdentities:new Set(),staleHandledRepaired:0,reactivationPending:0,checked:0};
  const durableLedgerCheckpointFresh=text(runtime.partialQueueLedgerVerifiedVersion)===VERSION;
  if(!hasSelection&&!durableLedgerCheckpointFresh){scanCursor=0;handled.clear();}
  const researchSuppressed=new Set(array(runtime.permanentExcludedIdentities).map(text).filter(Boolean).concat(array(runtime.researchExcludedIdentities).map(text).filter(Boolean)));
  // Previous section-reserve deferrals must not suppress verified products
  // when the scheduler now writes to the separate, unassigned research inbox.
  const previouslyReserveDeferred=new Set(automaticInbox?[]:array(runtime.partialQueueReserveDeferredIdentities).map(text).filter(Boolean));
  let sourceValidationRejectedInScan=0;
  const queueAccepts=(row)=>{
    const identity=productQueueIdentity(row);
    if(!row||identity&&previouslyReserveDeferred.has(identity)||identity&&researchSuppressed.has(identity))return false;
    if(automaticInbox&&ProductSellerOriginGuard.reason({supplierSiteUrl:row.supplierSiteUrl},row)){
      sourceValidationRejectedInScan++;return false;
    }
    return productResearchStagingQualityReady(row)&&(ProductPipeline.researchReadiness(row).queueEligible===true||(manualReviewQueue&&administratorReviewQueueEligible(row)));
  };
  // An explicit latest-list registration/AI request is an administrator command to
  // re-check the selected product pages now. Product discovery may have produced a
  // provisional row (for example a catalog anchor with an image) before the normal
  // background inspection reached it. Re-inspect only the selected <=4 rows in this
  // request, then keep the normal private-queue safety gate. Invalid/list/document
  // URLs still remain blocked and can never be promoted by this path.
  if(hasSelection&&manualReviewQueue&&plain(input).reinspectSelected===true&&selectedRows.length){
    const pendingIndexes=[],pendingRows=[];
    selectedRows.forEach((row,index)=>{if(!queueAccepts(row)){pendingIndexes.push(index);pendingRows.push(row);}});
    if(pendingRows.length){
      const checked=await RegionalSelector.inspectProductResearchStep(pendingRows.slice(0,4),{country:scope.country,region:scope.region,timeoutMs:6000}),checkedRows=array(checked&&checked.items);
      for(let i=0;i<checkedRows.length&&i<pendingIndexes.length;i++){
        const at=pendingIndexes[i],prior=selectedRows[at],inspected=checkedRows[i];
        selectedRows[at]=compactProductWorkingRow(Object.assign({},prior,inspected,{researchResultIndex:Number(prior&&prior.researchResultIndex),researchCycleJobId:text(prior&&prior.researchCycleJobId)||text(job.jobId)}));
      }
    }
  }
  // Explicit latest-list clicks must reflect the real private candidate ledger,
  // not only the historical partialQueueStagedIdentities checkpoint. Older
  // builds could mark an identity handled when research completed even though
  // no gslot_candidates row was written. Repair those stale markers before
  // deciding that a selected product is already staged.
  const explicitManualQueue=["latest_list_manual","administrator_manual"].includes(lower(input&&input.source));
  if(hasSelection){selectionReconcile=await reconcileExplicitPrivateQueueSelection(scope,selectedRows,handled,job.rankingContext,{reactivateReviewable:explicitManualQueue});selectedRows=array(selectionReconcile.products);}
  const selectedValidationBlockedRows=hasSelection?selectedRows.filter((row)=>!queueAccepts(row)):[],validationRoute=hasSelection&&manualReviewQueue&&selectedValidationBlockedRows.length?await routeBlockedLatestProducts(actorId,scope,selectedValidationBlockedRows):{attempted:0,routedHold:0,routedReject:0,protectedPreserved:0,failed:0,routed:0,unresolved:selectedValidationBlockedRows.length,details:[]};
  /* A completed one-way cursor can become stale when inspection/ranking makes
     additional durable result rows queue-eligible after an earlier partial
     stage.  Do one bounded restart from the beginning whenever the checkpoint
     says there should still be unstaged eligible rows.  Explicit latest-list
     registration does not use this cursor at all. */
  if(!hasSelection&&scanCursor>=total&&total>0)scanCursor=0;
  if(hasSelection){
    for(const product of selectedRows){const identity=productQueueIdentity(product);if(!identity||handled.has(identity))continue;if(queueAccepts(product))batch.push({identity,product,absoluteIndex:Number(product.researchResultIndex)});if(batch.length>=PRODUCT_PARTIAL_STAGE_BATCH)break;}
  }else{
    while(scanCursor<total&&batch.length<PRODUCT_PARTIAL_STAGE_BATCH){
      const rows=await readProductChunkRange(job,"result",scanCursor,Math.min(40,total-scanCursor));if(!rows.length){scanCursor=total;break;}
      const evaluated=ProductRanking.buildPortfolio(rows,plain(job.rankingContext)).products,windowReconcile=await reconcileExplicitPrivateQueueSelection(scope,evaluated,handled,job.rankingContext,{reactivateReviewable:explicitManualQueue}),evaluatedMap=new Map(array(windowReconcile.products).map((row)=>[productQueueIdentity(row),row]));
      selectionReconcile.actualCandidateIds=selectionReconcile.actualCandidateIds.concat(array(windowReconcile.actualCandidateIds));selectionReconcile.staleHandledRepaired+=Number(windowReconcile.staleHandledRepaired||0);selectionReconcile.reactivationPending+=Number(windowReconcile.reactivationPending||0);selectionReconcile.checked+=Number(windowReconcile.checked||0);
      let localScanned=0;
      for(let i=0;i<rows.length;i++){const raw=rows[i],identity=productQueueIdentity(raw),product=evaluatedMap.get(identity)||raw;localScanned=i+1;if(!identity||handled.has(identity)||explicitlyUnstaged.has(identity))continue;if(!queueAccepts(product))continue;batch.push({identity,product,absoluteIndex:scanCursor+i});if(batch.length>=PRODUCT_PARTIAL_STAGE_BATCH)break;}
      scanned+=localScanned;scanCursor+=Math.max(1,localScanned);
      if(localScanned<rows.length||batch.length>=PRODUCT_PARTIAL_STAGE_BATCH)break;
    }
  }

  // The 20-section reserve policy applies ONLY to administrator-managed
  // section candidates, never to the upstream unassigned research inbox.
  // Scheduled research must register independently verified products to the
  // country-scoped private candidate ledger even when every section is full.
  // No automatic front assignment is performed by this staging operation.
  const reserveManaged=!hasSelection&&!automaticInbox;
  const reserveRows=reserveManaged&&batch.length?await readResearchReserveRows(scope):null;
  const reserveDeferred=new Set(automaticInbox?[]:array(runtime.partialQueueReserveDeferredIdentities).map(text).filter(Boolean));
  const summary={created:0,updated:0,preserved:0,skipped:0,failed:0,reserveDeferred:0,reserveReplaced:0},stagedCandidateIds=new Set();let firstFailed=null;
  for(let offset=0;offset<batch.length;offset+=(reserveManaged?1:PRODUCT_PARTIAL_STAGE_CONCURRENCY)){
    const group=batch.slice(offset,offset+(reserveManaged?1:PRODUCT_PARTIAL_STAGE_CONCURRENCY)),settled=await Promise.allSettled(group.map((entry)=>syncProductResearchPreview(actorId,scope,entry.product,{allowAdministratorReviewQueue:manualReviewQueue,restoreReviewableExisting:explicitManualQueue,reserveRows,privateAutomaticNewOnly:automaticInbox})));
    for(let i=0;i<settled.length;i++){const result=settled[i],entry=group[i];if(result.status!=="fulfilled"){summary.failed+=1;if(!hasSelection&&Number.isFinite(entry.absoluteIndex)&&(firstFailed==null||entry.absoluteIndex<firstFailed))firstFailed=entry.absoluteIndex;continue;}const state=text(result.value&&result.value.status),candidateId=text(result.value&&result.value.candidateId),registered=result.value&&result.value.registered===true;if(!registered){summary.skipped+=1;
        if(state==='research_reserve_deferred'){reserveDeferred.add(entry.identity);summary.reserveDeferred+=1;continue;}
        if(!hasSelection&&Number.isFinite(entry.absoluteIndex)&&(firstFailed==null||entry.absoluteIndex<firstFailed))firstFailed=entry.absoluteIndex;continue;}if(/created/.test(state))summary.created+=1;else if(/updated/.test(state))summary.updated+=1;else summary.preserved+=1;
      if(result.value&&result.value.reserveReplacement&&result.value.reserveReplacement.archived===true)summary.reserveReplaced+=1;
      handled.add(entry.identity);reserveDeferred.delete(entry.identity);explicitlyUnstaged.delete(entry.identity);if(candidateId)stagedCandidateIds.add(candidateId);}
  }
  if(!hasSelection&&firstFailed!=null)scanCursor=Math.min(scanCursor,firstFailed);
  const globalEligibleTotal=Math.max(0,Number(plain(job.resultStats).queueEligible||0)-Math.min(Number(plain(job.resultStats).queueEligible||0),explicitlyUnstaged.size+reserveDeferred.size)),globalDone=Math.min(globalEligibleTotal,handled.size),rawGlobalRemaining=Math.max(0,globalEligibleTotal-globalDone),globalRemaining=!hasSelection&&scanCursor>=total&&summary.failed===0?0:(!hasSelection&&scanCursor<total?Math.max(1,rawGlobalRemaining):rawGlobalRemaining);
  const selectedEligible=hasSelection?selectedRows.filter(queueAccepts):[],selectedPending=hasSelection?selectedEligible.filter((row)=>{const identity=productQueueIdentity(row);return identity&&!handled.has(identity);}):[],eligibleTotal=hasSelection?selectedEligible.length:globalEligibleTotal,done=hasSelection?Math.max(0,eligibleTotal-selectedPending.length):globalDone,remaining=hasSelection?selectedPending.length+Number(validationRoute.failed||0):globalRemaining,totalFailed=summary.failed+Number(validationRoute.failed||0),complete=hasSelection?(remaining===0&&totalFailed===0):(scanCursor>=total&&summary.failed===0);
  const selectedBlocked=hasSelection?Math.max(0,Number(validationRoute.unresolved||0)+Number(validationRoute.failed||0)):0,blockedReasons=hasSelection?selectedValidationBlockedRows.map((row)=>{const readiness=ProductPipeline.researchReadiness(row),disposition=latestProductValidationDisposition(row);return{productId:text(row&&row.id)||null,title:text(row&&row.productName||row&&row.title)||null,url:productUrl(row)||null,inspectionComplete:row&&row.inspectionComplete===true,researchStatus:text(row&&row.researchStatus)||null,automaticDisposition:disposition.decision,automaticDispositionReason:disposition.reason,blockers:array(readiness&&readiness.blockers),reviewGaps:array(readiness&&readiness.reviewGaps)};}).slice(0,20):[],verifiedCandidateIds=Array.from(new Set(selectionReconcile.actualCandidateIds.concat(Array.from(stagedCandidateIds)))).slice(0,100);
  const candidateTransferredIdentities=new Set(),candidateTransferredKeys=new Set();
  if(hasSelection&&manualReviewQueue){for(const row of selectedEligible){const identity=productQueueIdentity(row);if(identity&&handled.has(identity)){candidateTransferredIdentities.add(identity);productSelectionAliases(row).forEach((key)=>candidateTransferredKeys.add(key));}}}
  const validationConsumedIdentities=new Set(array(validationRoute.consumedIdentities).map(text).filter(Boolean)),transferredIdentities=new Set([...candidateTransferredIdentities,...validationConsumedIdentities]);
  const holdTransferredKeys=Array.from(new Set(array(validationRoute.candidateHoldKeys).map(text).filter(Boolean))),rejectTransferredKeys=Array.from(new Set(array(validationRoute.candidateRejectKeys).map(text).filter(Boolean))),protectedTransferredKeys=Array.from(new Set(array(validationRoute.protectedKeys).map(text).filter(Boolean))),allTransferredKeys=Array.from(new Set([...candidateTransferredKeys,...holdTransferredKeys,...rejectTransferredKeys,...protectedTransferredKeys]));
  const movedToCandidate=candidateTransferredIdentities.size,transferred=movedToCandidate+Number(validationRoute.routedHold||0)+Number(validationRoute.routedReject||0)+Number(validationRoute.protectedPreserved||0);
  const partialQueue={schema:"igdc-product-research-partial-private-queue.v6",operation:"stage",source:automaticInbox?"scheduled_auto":(lower(input&&input.source)==="pause_auto"?"pause_auto":(lower(input&&input.source)==="latest_list_manual"?"latest_list_manual":"administrator_manual")),eligible:eligibleTotal,done,remaining,attempted:batch.length+Number(validationRoute.attempted||0),handled:summary.created+summary.updated+summary.preserved,movedToCandidate,transferred,transferredKeys:allTransferredKeys,candidateTransferredKeys:Array.from(candidateTransferredKeys),holdTransferredKeys,rejectTransferredKeys,protectedTransferredKeys,created:summary.created,updated:summary.updated,preserved:summary.preserved,skipped:summary.skipped,sourceValidationRejectedInScan,reserveDeferred:summary.reserveDeferred,reserveReplaced:summary.reserveReplaced,validationBlocked:selectedValidationBlockedRows.length,routedHold:Number(validationRoute.routedHold||0),routedReject:Number(validationRoute.routedReject||0),protectedPreserved:Number(validationRoute.protectedPreserved||0),blocked:selectedBlocked,blockedReasons,failed:totalFailed,candidateIds:verifiedCandidateIds,staleHandledRepaired:Number(selectionReconcile.staleHandledRepaired||0),verifiedExisting:Number(selectionReconcile.actualCandidateIds.length||0),reactivationPending:Number(selectionReconcile.reactivationPending||0),complete,researchStatus:job.status,researchCursorPreserved:true,latestResearchRowsTransferred:hasSelection&&manualReviewQueue?transferred:0,automaticFullCompletionStaging:false,scanCursor,totalResults:total,stagedAt:iso(),stagedBy:text(actorId)||"administrator"};
  const consumedLatest=new Set(array(runtime.latestResearchDeletedIdentities).map(text).filter(Boolean));if(hasSelection&&manualReviewQueue)transferredIdentities.forEach((identity)=>consumedLatest.add(identity));
  runtime=await saveProductRuntime(scope,actorId,{jobId:job.jobId,partialQueueScanCursor:hasSelection?Number(runtime.partialQueueScanCursor||0):((job.status!=="complete"&&!durablePaused&&lower(input&&input.source)==="administrator_manual")?0:scanCursor),partialQueueLedgerVerifiedVersion:hasSelection?text(runtime.partialQueueLedgerVerifiedVersion):VERSION,partialQueueStagedIdentities:Array.from(handled).slice(0,PRODUCT_PORTFOLIO_LIMIT),partialQueueUnstagedIdentities:Array.from(explicitlyUnstaged).slice(0,PRODUCT_PORTFOLIO_LIMIT),partialQueueReserveDeferredIdentities:Array.from(reserveDeferred).slice(0,PRODUCT_PORTFOLIO_LIMIT),latestResearchDeletedIdentities:Array.from(consumedLatest).slice(0,PRODUCT_PORTFOLIO_LIMIT),partialQueueLast:partialQueue});
  return{ok:true,reportType:"igdc-country-product-reference-partial-queue-stage",version:VERSION,jobId:job.jobId,status:job.status,scope:job.scope,partialQueue,pause:publicProductRuntime(runtime,job.jobId),safety:{researchCursorPreserved:true,onlyValidatedProductsEnterActiveCandidateQueue:true,invalidLatestRowsClassifiedToHoldOrReject:hasSelection&&manualReviewQueue,latestListActsAsTransferInbox:hasSelection&&manualReviewQueue,automaticPublicPublication:false,automaticSlotPlacement:false,checkout:false,payment:false}};
}


async function stageCurrentProductResearchQueue(actorId,input){
  const scope=researchScope(input),requestedOperation=lower(input&&input.operation),operation=requestedOperation==="unmatch"?"unmatch":(requestedOperation==="delete"?"delete":(requestedOperation==="purge"?"purge":"stage"));
  let runtime={};try{runtime=await productRuntimeRule(scope);}catch(_runtimeReadError){runtime={};}
  const job=await productJobRule(scope);
  if(!job||job.schema!==PRODUCT_JOB_SCHEMA){const error=new Error("현재 조사분을 등록할 공식 상품 리서치 작업이 없습니다.");error.statusCode=404;throw error;}
  const requestedJobId=text(input&&input.jobId);if(requestedJobId&&text(job.jobId)&&requestedJobId!==text(job.jobId)){const error=new Error("현재 국가·지역의 최신 상품 리서치 작업과 요청 작업 ID가 일치하지 않습니다. 상태를 새로 읽은 뒤 다시 실행하세요.");error.statusCode=409;throw error;}
  const durablePaused=runtime.pauseRequested===true&&(!text(runtime.jobId)||text(runtime.jobId)===text(job.jobId)),explicitSelection=array(input&&input.productIds).map(text).filter(Boolean).length>0||array(input&&input.productRefs).length>0;
  // Manual operator staging is a snapshot of ALREADY inspected products, not
  // a command to complete an in-flight crawler. The inspection/quality gate
  // downstream remains mandatory. The automatic pause path requires a durable
  // pause; browser-only pause signals are not sufficient.
  const stageSource=lower(input&&input.source),explicitManualSnapshot=stageSource==="administrator_manual",
    internalAutoSnapshot=stageSource==="scheduled_auto"&&text(actorId)==="scheduled-country-product-ai";
  if(operation==="stage"&&job.status!=="complete"&&!durablePaused&&!explicitSelection&&!explicitManualSnapshot&&!internalAutoSnapshot){const error=new Error("상품 리서치 진행 중 자동 일괄 등록은 서버 일시정지 확인 후 실행하세요.");error.statusCode=409;error.code="PRODUCT_RESEARCH_QUEUE_PHASE_NOT_READY";throw error;}
  if(operation!=="delete"&&job.resultStorage!=="chunked_v1"&&array(job.products).length>80){
    const migration=await migrateLegacyProductResultsStep(job,actorId,3);
    if(!migration.complete){
      const partialQueue={schema:"igdc-product-research-partial-private-queue.v4",operation:"stage",source:"legacy_migration",migration:true,migrationKind:"legacy_results_to_country_region_chunks",eligible:0,done:0,remaining:Math.max(0,Number(migration.total||0)-Number(migration.migrated||0)),attempted:0,handled:0,failed:0,complete:false,researchStatus:job.status,researchCursorPreserved:true,migrated:Number(migration.migrated||0),migrationTotal:Number(migration.total||0),chunkCount:Number(migration.chunkCount||0),totalChunks:Number(migration.totalChunks||0)};
      return{ok:true,reportType:"igdc-country-product-reference-partial-queue-stage",version:VERSION,jobId:job.jobId,status:job.status,scope:job.scope,partialQueue,pause:publicProductRuntime(runtime,job.jobId),safety:{researchCursorPreserved:true,legacyMigrationOnly:true,automaticPublicPublication:false,automaticSlotPlacement:false}};
    }
  }
  if(job.resultStorage==="chunked_v1")return stageCurrentProductResearchQueueChunked(actorId,input,job,runtime,scope,operation);
  return stageCurrentProductResearchQueueLegacy(actorId,input);
}
async function stageCurrentProductResearchQueueLegacy(actorId, input) {
  const scope = researchScope(input), requestedOperation = lower(input && input.operation), operation = requestedOperation === "unmatch" ? "unmatch" : (requestedOperation === "delete" ? "delete" : (requestedOperation === "purge" ? "purge" : "stage"));
  let runtime = {};
  try { runtime = await productRuntimeRule(scope); } catch (_runtimeReadError) { runtime = {}; }
  const job = await productJobRule(scope);
  if (!job || job.schema !== PRODUCT_JOB_SCHEMA) { const error = new Error("현재 조사분을 등록할 공식 상품 리서치 작업이 없습니다."); error.statusCode = 404; throw error; }
  const requestedJobId = text(input && input.jobId);
  if (requestedJobId && text(job.jobId) && requestedJobId !== text(job.jobId)) { const error = new Error("현재 국가·지역의 최신 상품 리서치 작업과 요청 작업 ID가 일치하지 않습니다. 상태를 새로 읽은 뒤 다시 실행하세요."); error.statusCode = 409; throw error; }

  const requestedIds = new Set(array(input && input.productIds).map(text).filter(Boolean).slice(0, PRODUCT_PORTFOLIO_LIMIT));
  // Only inspected rows can enter the partial private queue. Rebuilding the
  // portfolio from raw discovery rows on every click repeated expensive work
  // and could turn a pause operation into a 504 even though no new research was
  // being performed.
  // Partial pause/manual queue registration is a PRIVATE ledger operation,
  // not an AI placement/ranking run.  The inspected job rows already contain
  // the current product evidence needed by ProductPipeline.researchReadiness().
  // Rebuilding the full 20-section portfolio on every 20-item queue request
  // was both semantically unnecessary and an O(N)-to-O(N log N) hot path that
  // repeated up to 120 times for a 2,400-row country.  Keep original inspected
  // order and evaluate queue readiness directly; AI/front placement stays fully
  // separate and unchanged.
  const portfolioRows = array(job.products).slice(0, PRODUCT_PORTFOLIO_LIMIT);
  let requestedRows = requestedIds.size ? portfolioRows.filter((row) => productSelectionMatches(row, requestedIds)) : portfolioRows;
  const handled = new Set(array(runtime.partialQueueStagedIdentities).concat(array(job.partialQueueStagedIdentities)).map(text).filter(Boolean));
  const explicitlyUnstaged = new Set(array(runtime.partialQueueUnstagedIdentities).concat(array(job.partialQueueUnstagedIdentities)).map(text).filter(Boolean));
  let selectionReconcile={actualCandidateIds:[],actualIdentities:new Set(),staleHandledRepaired:0,checked:0};

  if (operation === "purge") {
    if (!requestedIds.size) { const error = new Error("영구 제외할 최신 상품을 선택하세요."); error.statusCode = 400; throw error; }
    const selectedPurgeRows=requestedRows.slice(0,100);
    if(!selectedPurgeRows.length){const error=new Error("기존 리서치 결과에서 영구 제외 대상 ID를 찾지 못했습니다. 최신 목록을 새로 읽고 다시 시도하세요.");error.statusCode=409;error.code="LEGACY_LATEST_PURGE_TARGET_NOT_FOUND";throw error;}
    const deletedLatest=new Set(array(runtime.latestResearchDeletedIdentities).map(text).filter(Boolean)),details=[];let excluded=0,failed=0;
    for(const product of selectedPurgeRows){try{const saved=await persistLatestProductPermanentExclusion(actorId,scope,product),identity=saved.identity;if(identity)deletedLatest.add(identity);excluded+=1;details.push(saved);}catch(error){failed+=1;details.push({productId:text(product&&product.id),status:"failed",error:text(error&&error.message||error)});}}
    const deletedKeys=Array.from(new Set(selectedPurgeRows.flatMap(productSelectionAliases))).slice(0,400),partialQueue={schema:"igdc-product-research-partial-private-queue.v3",operation:"purge",source:"latest_list_manual",eligible:selectedPurgeRows.length,done:excluded,remaining:0,attempted:selectedPurgeRows.length,handled:excluded,permanentExcluded:excluded,deletedKeys,blocked:0,failed,complete:true,researchStatus:job.status,researchCursorPreserved:true,latestResearchRowsPreserved:false,latestResearchRowsDeleted:excluded,rediscoveryAllowed:false,automaticFullCompletionStaging:false,stagedAt:iso(),stagedBy:text(actorId)||"administrator",details};
    {const permanent=new Set(array(runtime.permanentExcludedIdentities).map(text).filter(Boolean));for(const product of selectedPurgeRows){const identity=ProductRanking.productIdentity(product)||text(product&&product.id)||productUrl(product);if(identity)permanent.add(identity);}runtime=await saveProductRuntime(scope,actorId,{jobId:job.jobId,latestResearchDeletedIdentities:Array.from(deletedLatest).slice(0,PRODUCT_PORTFOLIO_LIMIT),permanentExcludedIdentities:Array.from(permanent).slice(0,PRODUCT_PORTFOLIO_LIMIT),partialQueueLast:partialQueue});}
    return{ok:failed===0,reportType:"igdc-country-product-reference-partial-queue-stage",version:VERSION,jobId:job.jobId,status:job.status,scope:job.scope,partialQueue,pause:publicProductRuntime(runtime,job.jobId),safety:{researchCursorPreserved:true,currentCyclePermanentExclude:true,rediscoveryAllowedNextResearch:false,automaticPublicPublication:false,automaticSlotPlacement:false,checkout:false,payment:false}};
  }

  if (operation === "delete") {
    if (!requestedIds.size) { const error = new Error("대기열에서 삭제할 최신 상품을 선택하세요."); error.statusCode = 400; throw error; }
    const selectedDeleteRows = requestedRows.slice(0, 100);
    if(!selectedDeleteRows.length){const error=new Error("기존 리서치 결과에서 삭제 대상 ID를 찾지 못했습니다. 최신 목록을 새로 읽고 다시 시도하세요.");error.statusCode=409;error.code="LEGACY_LATEST_DELETE_TARGET_NOT_FOUND";throw error;}
    const result = await unmatchPrivateResearchRows(actorId, scope, selectedDeleteRows, handled, explicitlyUnstaged), deletedLatest = new Set(array(runtime.latestResearchDeletedIdentities).map(text).filter(Boolean)); let deleted = 0;
    for (const row of selectedDeleteRows) { const identity = ProductRanking.productIdentity(row) || text(row && row.id) || productUrl(row); if (identity && !deletedLatest.has(identity)) { deletedLatest.add(identity); deleted += 1; } }
    const deletedKeys = Array.from(new Set(selectedDeleteRows.flatMap(productSelectionAliases))).slice(0,400);
    const partialQueue = { schema:"igdc-product-research-partial-private-queue.v3", operation:"delete", source:"latest_list_manual", eligible:selectedDeleteRows.length, done:deleted, remaining:0, attempted:selectedDeleteRows.length, handled:deleted, deleted, deletedKeys, removed:result.removed, skipped:result.skipped, blocked:result.blocked, failed:result.failed, complete:true, researchStatus:job.status, researchCursorPreserved:true, latestResearchRowsPreserved:false, latestResearchRowsDeleted:deleted, protectedDownstreamPreserved:result.blocked, automaticFullCompletionStaging:false, stagedAt:iso(), stagedBy:text(actorId)||"administrator", details:result.details };
    runtime = await saveProductRuntime(scope, actorId, { jobId:job.jobId, partialQueueStagedIdentities:Array.from(handled).slice(0,PRODUCT_PORTFOLIO_LIMIT), partialQueueUnstagedIdentities:Array.from(explicitlyUnstaged).slice(0,PRODUCT_PORTFOLIO_LIMIT), latestResearchDeletedIdentities:Array.from(deletedLatest).slice(0,PRODUCT_PORTFOLIO_LIMIT), partialQueueLast:partialQueue });
    return { ok:true, reportType:"igdc-country-product-reference-partial-queue-stage", version:VERSION, jobId:job.jobId, status:job.status, scope:job.scope, partialQueue, pause:publicProductRuntime(runtime,job.jobId), safety:{ researchCursorPreserved:true, currentCycleListDeleteOnly:true, rediscoveryAllowedNextResearch:true, protectedDownstreamStatePreserved:true, automaticPublicPublication:false, automaticSlotPlacement:false, checkout:false, payment:false } };
  }

  // Latest-product queue unmatch is intentionally narrower than reject/purge.
  // It removes only an undecided private research-queue row and leaves the
  // research job/product itself intact so the administrator can register it
  // again later. Any downstream/manual/publication state blocks this action.
  if (operation === "unmatch") {
    if (!requestedIds.size) { const error = new Error("대기열 매칭을 해제할 최신 상품을 선택하세요."); error.statusCode = 400; throw error; }
    let removed = 0, skipped = 0, blocked = 0, failed = 0;
    const details = [];
    for (const product of requestedRows.slice(0, 100)) {
      const identity = ProductRanking.productIdentity(product);
      try {
        let candidateId = productCandidateId(scope, product), candidate = array(await SlotStore.select("gslot_candidates", "select=id,status,source_ref,source_payload,official_url&id=eq." + encodeURIComponent(candidateId) + "&limit=1"))[0];
        if (!candidate) {
          const currentUrl = productUrl(product);
          if (currentUrl) candidate = await registeredProductCandidateByUrl(product,scope);
          if (candidate) candidateId = text(candidate.id);
        }
        if (!candidate || text(candidate.source_ref) !== PRODUCT_SOURCE_REF) { skipped += 1; handled.delete(identity); explicitlyUnstaged.add(identity); details.push({ productId:text(product.id), candidateId:candidateId||null, status:"not_registered" }); continue; }
        // This is a research-job UNSTAGE action, not canonical-ledger deletion.
        // A registered candidate must be managed through the candidate ledger
        // so its administrator decision, market and publication stay intact.
        if(!heldCandidateMatchesScope(candidate,scope)){
          blocked+=1;details.push({productId:text(product.id),candidateId,status:"cross_market_candidate_preserved"});continue;
        }
        blocked+=1;details.push({productId:text(product.id),candidateId,status:"registered_candidate_requires_ledger_management"});continue;
      } catch (error) {
        failed += 1; details.push({ productId:text(product && product.id), candidateId:null, status:"failed", error:text(error && error.message || error) });
      }
    }
    const partialQueue = {
      schema: "igdc-product-research-partial-private-queue.v3", operation:"unmatch", source:"latest_list_manual",
      eligible: requestedRows.length, done: removed + skipped, remaining: 0, attempted: requestedRows.length,
      handled: removed + skipped, removed, alreadyUnmatched: skipped, skipped, blocked, failed, complete: true, researchStatus: job.status,
      researchCursorPreserved: true, latestResearchRowsPreserved: true, automaticCandidateLedgerSync: lower(input&&input.source)==="research_auto",
      stagedAt: iso(), stagedBy: text(actorId) || "administrator", details
    };
    runtime = await saveProductRuntime(scope, actorId, {
      jobId: job.jobId,
      partialQueueStagedIdentities: Array.from(handled).slice(0, PRODUCT_PORTFOLIO_LIMIT),
      partialQueueUnstagedIdentities: Array.from(explicitlyUnstaged).slice(0, PRODUCT_PORTFOLIO_LIMIT),
      partialQueueLast: partialQueue
    });
    return { ok: true, reportType: "igdc-country-product-reference-partial-queue-stage", version: VERSION, jobId: job.jobId, status: job.status, scope: job.scope, partialQueue, pause: publicProductRuntime(runtime, job.jobId), safety: { researchCursorPreserved: true, latestResearchRowsPreserved: true, automaticPublicPublication: false, automaticSlotPlacement: false, checkout: false, payment: false } };
  }

  const manualReviewQueue = lower(input&&input.source)==="latest_list_manual";
  if(requestedIds.size&&manualReviewQueue&&plain(input).reinspectSelected===true&&requestedRows.length){
    const checked=await RegionalSelector.inspectProductResearchStep(requestedRows.slice(0,4),{country:scope.country,region:scope.region,timeoutMs:6000}),checkedRows=array(checked&&checked.items);
    requestedRows=requestedRows.map((prior,index)=>index<checkedRows.length?Object.assign({},prior,checkedRows[index]):prior);
  }
  const eligibleAll = requestedRows.filter((row) => productResearchStagingQualityReady(row) && (ProductPipeline.researchReadiness(row).queueEligible === true || (manualReviewQueue && administratorReviewQueueEligible(row))));
  const blockedLegacyRows=requestedIds.size&&manualReviewQueue?requestedRows.filter((row)=>!eligibleAll.includes(row)):[],legacyValidationRoute=blockedLegacyRows.length?await routeBlockedLatestProducts(actorId,scope,blockedLegacyRows):{attempted:0,routedHold:0,routedReject:0,protectedPreserved:0,failed:0,routed:0,unresolved:blockedLegacyRows.length,details:[]};
  selectionReconcile=await reconcileExplicitPrivateQueueSelection(scope,eligibleAll,handled,job.rankingContext);
  const eligibleRows=array(selectionReconcile.products).filter((row)=>productResearchStagingQualityReady(row)&&(ProductPipeline.researchReadiness(row).queueEligible===true||(manualReviewQueue&&administratorReviewQueueEligible(row))));
  const eligibleByIdentity = new Map();
  for (const row of eligibleRows) { const identity = productQueueIdentity(row); if (identity && !eligibleByIdentity.has(identity)) eligibleByIdentity.set(identity, row); }

  // Historical job completion/stage cursors are not proof of a durable private
  // candidate row. Only reconcileExplicitPrivateQueueSelection() above may mark
  // a product handled, because it checks the actual gslot_candidates ledger.

  const pending = Array.from(eligibleByIdentity.entries()).filter(([identity]) => !handled.has(identity));
  const batch = pending.slice(0, PRODUCT_PARTIAL_STAGE_BATCH), summary = { created: 0, updated: 0, preserved: 0, skipped: 0, failed: 0 }, stagedCandidateIds = new Set();
  if (batch.length) {
    // Evaluate only this small checkpoint through the current ranking/policy
    // context before it enters the private queue.  This makes a paused/manual
    // queue obey the same saved administrator policy as normal full completion
    // without rebuilding the whole country portfolio on every click.
    const evaluatedBatch=ProductRanking.buildPortfolio(batch.map(([,product])=>product),plain(job.rankingContext)).products;
    const evaluatedByIdentity=new Map(array(evaluatedBatch).map((row)=>[productQueueIdentity(row),row]));
    const rankedBatch=batch.map(([identity,product])=>[identity,evaluatedByIdentity.get(identity)||product]);
    // Ten products per request and two concurrent DB writes keep each serverless
    // checkpoint bounded while preserving deterministic progress.
    for (let offset = 0; offset < rankedBatch.length; offset += PRODUCT_PARTIAL_STAGE_CONCURRENCY) {
      const group = rankedBatch.slice(offset, offset + PRODUCT_PARTIAL_STAGE_CONCURRENCY);
      const settled = await Promise.allSettled(group.map(([, product]) => syncProductResearchPreview(actorId, scope, product, {allowAdministratorReviewQueue:manualReviewQueue})));
      for (let index = 0; index < settled.length; index += 1) {
        const result = settled[index], identity = group[index][0];
        if (result.status !== "fulfilled") { summary.failed += 1; continue; }
        const state = text(result.value && result.value.status), registered = result.value && result.value.registered === true, candidateId = text(result.value && result.value.candidateId);
        if (!registered) { summary.skipped += 1; continue; }
        if (/created/.test(state)) summary.created += 1;
        else if (/updated/.test(state)) summary.updated += 1;
        else summary.preserved += 1;
        handled.add(identity); explicitlyUnstaged.delete(identity); if(candidateId)stagedCandidateIds.add(candidateId);
      }
    }
  }

  const done = Array.from(eligibleByIdentity.keys()).filter((identity) => handled.has(identity)).length;
  const remaining = Math.max(0, eligibleByIdentity.size - done) + Number(legacyValidationRoute.failed||0);
  const blocked = Math.max(0, Number(legacyValidationRoute.unresolved||0) + Number(legacyValidationRoute.failed||0));
  const legacyBlockedReasons=blockedLegacyRows.map((row)=>{const readiness=ProductPipeline.researchReadiness(row),disposition=latestProductValidationDisposition(row);return{productId:text(row&&row.id)||null,title:text(row&&row.productName||row&&row.title)||null,url:productUrl(row)||null,inspectionComplete:row&&row.inspectionComplete===true,researchStatus:text(row&&row.researchStatus)||null,automaticDisposition:disposition.decision,automaticDispositionReason:disposition.reason,blockers:array(readiness&&readiness.blockers),reviewGaps:array(readiness&&readiness.reviewGaps)};}).slice(0,20);
  const candidateTransferredIdentities=new Set(),candidateTransferredKeys=new Set();
  if(requestedIds.size&&manualReviewQueue){for(const row of eligibleRows){const identity=productQueueIdentity(row);if(identity&&handled.has(identity)){candidateTransferredIdentities.add(identity);productSelectionAliases(row).forEach((key)=>candidateTransferredKeys.add(key));}}}
  const validationConsumedIdentities=new Set(array(legacyValidationRoute.consumedIdentities).map(text).filter(Boolean)),transferredIdentities=new Set([...candidateTransferredIdentities,...validationConsumedIdentities]);
  const holdTransferredKeys=Array.from(new Set(array(legacyValidationRoute.candidateHoldKeys).map(text).filter(Boolean))),rejectTransferredKeys=Array.from(new Set(array(legacyValidationRoute.candidateRejectKeys).map(text).filter(Boolean))),protectedTransferredKeys=Array.from(new Set(array(legacyValidationRoute.protectedKeys).map(text).filter(Boolean))),allTransferredKeys=Array.from(new Set([...candidateTransferredKeys,...holdTransferredKeys,...rejectTransferredKeys,...protectedTransferredKeys]));
  const movedToCandidate=candidateTransferredIdentities.size,transferred=movedToCandidate+Number(legacyValidationRoute.routedHold||0)+Number(legacyValidationRoute.routedReject||0)+Number(legacyValidationRoute.protectedPreserved||0);
  const verifiedCandidateIds=Array.from(new Set(selectionReconcile.actualCandidateIds.concat(Array.from(stagedCandidateIds)))).slice(0,100);
  const partialQueue = {
    schema: "igdc-product-research-partial-private-queue.v6",
    operation:"stage",
    source: lower(input && input.source) === "research_auto" ? "research_auto" : (lower(input && input.source) === "pause_auto" ? "pause_auto" : (lower(input && input.source) === "latest_list_manual" ? "latest_list_manual" : "administrator_manual")),
    eligible: eligibleByIdentity.size,
    done,
    remaining,
    attempted: batch.length + Number(legacyValidationRoute.attempted||0),
    handled: summary.created + summary.updated + summary.preserved,
    movedToCandidate,
    transferred,
    transferredKeys:allTransferredKeys,
    candidateTransferredKeys:Array.from(candidateTransferredKeys),
    holdTransferredKeys,
    rejectTransferredKeys,
    protectedTransferredKeys,
    created: summary.created,
    updated: summary.updated,
    preserved: summary.preserved,
    skipped: summary.skipped,
    validationBlocked:blockedLegacyRows.length,
    routedHold:Number(legacyValidationRoute.routedHold||0),
    routedReject:Number(legacyValidationRoute.routedReject||0),
    protectedPreserved:Number(legacyValidationRoute.protectedPreserved||0),
    blocked,
    blockedReasons:legacyBlockedReasons,
    failed: summary.failed + Number(legacyValidationRoute.failed||0),
    candidateIds: verifiedCandidateIds,
    staleHandledRepaired: Number(selectionReconcile.staleHandledRepaired||0),
    verifiedExisting: Number(selectionReconcile.actualCandidateIds.length||0),
    complete: remaining === 0 && summary.failed + Number(legacyValidationRoute.failed||0) === 0,
    researchStatus: job.status,
    researchCursorPreserved: true,
    latestResearchRowsTransferred:requestedIds.size&&manualReviewQueue?transferred:0,
    automaticFullCompletionStagingUnchanged: true,
    stagedAt: iso(),
    stagedBy: text(actorId) || "administrator"
  };
  const consumedLatest=new Set(array(runtime.latestResearchDeletedIdentities).map(text).filter(Boolean));if(requestedIds.size&&manualReviewQueue)transferredIdentities.forEach((identity)=>consumedLatest.add(identity));
  runtime = await saveProductRuntime(scope, actorId, {
    jobId: job.jobId,
    partialQueueLedgerVerifiedVersion: VERSION,
    partialQueueStagedIdentities: Array.from(handled).slice(0, PRODUCT_PORTFOLIO_LIMIT),
    partialQueueUnstagedIdentities: Array.from(explicitlyUnstaged).slice(0, PRODUCT_PORTFOLIO_LIMIT),
    latestResearchDeletedIdentities:Array.from(consumedLatest).slice(0,PRODUCT_PORTFOLIO_LIMIT),
    partialQueueLast: partialQueue
  });
  return { ok: true, reportType: "igdc-country-product-reference-partial-queue-stage", version: VERSION, jobId: job.jobId, status: job.status, scope: job.scope, partialQueue, pause: publicProductRuntime(runtime, job.jobId), safety: { researchCursorPreserved: true, onlyInspectionCompleteProducts: true, latestListActsAsTransferInbox:requestedIds.size&&manualReviewQueue, automaticPublicPublication: false, automaticSlotPlacement: false, checkout: false, payment: false } };
}

function productPlacementKey(placementInput) {
  const placement = plain(placementInput), page = text(placement.page || placement.channel), section = text(placement.sectionKey || placement.section || placement.psom_key);
  return page && section ? page + "|" + section : "";
}
function validProductSectionKey(value) { return PRODUCT_SECTION_KEYS.includes(text(value)); }
function splitProductSectionKey(value) {
  const key = text(value), index = key.indexOf("|");
  return index > 0 ? { key, page: key.slice(0, index), sectionKey: key.slice(index + 1) } : null;
}
function productAutomationManaged(rowInput) {
  const row = plain(rowInput), control = plain(row.managementControl), placement = plain(row.approvedPlacement);
  return lower(control.source) === "ai_automation" || placement.aiSelected === true || lower(placement.selectedBy) === "ai_automation";
}
function productFrontPublicationLocked(rowInput) {
  const status = lower(plain(rowInput && rowInput.frontPublication).status);
  return ["queued", "publish_requested", "matched", "published", "unpublish_failed"].includes(status);
}
function productAdministratorLocked(rowInput) {
  const row = plain(rowInput), control = plain(row.managementControl), placement = plain(row.approvedPlacement), source = lower(control.source || row.decisionSource);
  if (productFrontPublicationLocked(row)) return true;
  // A valid recorded slot assignment is already C-stage state, even if an old
  // automation stored slotDecision=undecided or aiReclassificationAllowed=true.
  // Only a distinct explicit repair or administrator action may alter it.
  const durableKey = productPlacementKey(row.approvedPlacement || row.selectedPlacement || row.primaryPlacement || row.placement);
  if (validProductSectionKey(durableKey) && row.placementInvalid !== true && placement.placementInvalid !== true &&
      !["purge", "reject"].includes(lower(row.slotDecision))) return true;
  if (control.administratorLocked === true || control.aiReclassificationAllowed === false || source === "administrator") return true;
  if (placement.administratorSelected === true && placement.aiSelected !== true) return true;
  const decision = lower(row.slotDecision || "undecided");
  return ["hold", "reject", "purge"].includes(decision) && !productAutomationManaged(row);
}
function productPrivateReviewAssessment(rowInput, marketCountry) {
  const row = plain(rowInput), risk = plain(row.riskAssessment), status = lower(row.researchStatus), blockers = array(risk.blockers).map(lower), warnings = [];
  const globalGate=InternationalSafety.product(row,marketCountry);
  if(globalGate.eligibleForAutomaticPrivatePlacement!==true)
    return {eligible:false,hold:globalGate.sourceBlocked===true,reason:globalGate.reason,warnings:globalGate.blockers,safetyPolicyVersion:InternationalSafety.VERSION};
  if (PRIVATE_REVIEW_HARD_STATUSES.has(status) || row.productPageLive === false || risk.explicitUnavailable === true) return { eligible: false, hold: true, reason: "product_page_unavailable", warnings };
  if (SupplierSourceGuard.reason(productUrl(row))) return { eligible: false, hold: true, reason: "source_service_not_product_seller", warnings };
  if (!ProductRanking.isSpecificProductUrl(productUrl(row))) return { eligible: false, hold: false, reason: "specific_product_page_not_verified", warnings };
  if (row.sameSupplierSite === false) return { eligible: false, hold: true, reason: "supplier_product_domain_mismatch", warnings };
  const commercial=CommercialLanding.evaluate(row);
  if(!commercial.accepted)return{eligible:false,hold:false,reason:commercial.issues.join(","),warnings:commercial.issues};
  if (!productImageUrl(row)) return { eligible: false, hold: false, reason: "actual_product_image_not_verified", warnings };
  const genericNamePending = row.provisionalName === true || ProductRanking.isGenericProductName(first(row.productName, row.title)) || blockers.includes("generic_or_unresolved_product_name");
  if (genericNamePending || /^(?:keep\s*shopping|continue\s*shopping|re[- ]?order|shop\s*now|add\s*to\s*cart|product\s*information|view\s*details?)$/i.test(text(first(row.productName,row.title))))
    return { eligible: false, hold: false, reason: "product_name_not_verified", warnings };
  const hardBlockers = blockers.filter((item) => !PRIVATE_REVIEW_SOFT_BLOCKERS.has(item) && !PRIVATE_REVIEW_UNASSIGNED_BLOCKERS.has(item));
  if (hardBlockers.length) return { eligible: false, hold: true, reason: hardBlockers.join(",") || "risk_gate_failed", warnings };
  if (genericNamePending) warnings.push("product_name_pending");
  if (row.inspectionComplete !== true) warnings.push("inspection_pending");
  if (!text(row.price)) warnings.push("price_pending");
  if (!text(row.availability)) warnings.push("availability_pending");
  if (plain(row.supplierAssessment).approvalReady !== true) warnings.push("supplier_approval_pending");
  if (Number(row.supplierTrustScore || plain(row.supplierAssessment).trustScore || 0) < 82) warnings.push("supplier_trust_review_pending");
  if (normalizeAffiliateSettlement(row.affiliateSettlement, { existing: row.affiliateSettlement }).settlementReady !== true) warnings.push("affiliate_connection_pending");
  return { eligible: true, hold: false, reason: "private_review_eligible", warnings };
}
function manualPrivatePlacementAssessment(rowInput) {
  const row = plain(rowInput), risk = plain(row.riskAssessment), status = lower(row.researchStatus), blockers = array(risk.blockers).map(lower), warnings = [];
  const url = productUrl(row);
  if (!text(row.id)) return { eligible: false, reason: "missing_product_id", warnings };
  if (!url) return { eligible: false, reason: "missing_product_url", warnings };
  if (SupplierSourceGuard.reason(url)) return { eligible: false, reason: "source_service_not_product_seller", warnings };
  if (PRIVATE_REVIEW_HARD_STATUSES.has(status) || row.productPageLive === false || risk.explicitUnavailable === true) return { eligible: false, reason: "product_page_unavailable", warnings };
  if (!ProductRanking.isSpecificProductUrl(url) && risk.specificProductUrl !== true) return { eligible: false, reason: "specific_product_page_not_verified", warnings };
  if (row.sameSupplierSite === false) return { eligible: false, reason: "supplier_product_domain_mismatch", warnings };
  const commercial=CommercialLanding.evaluate(row);
  if(!commercial.accepted)return{eligible:false,reason:commercial.issues.join(","),warnings:commercial.issues};
  const prohibited = blockers.filter((item) => /(malware|phishing|fraud|illegal|prohibited|sanction|counterfeit|adult|unsafe|product_page_unavailable|supplier_product_domain_mismatch)/.test(item));
  if (prohibited.length) return { eligible: false, reason: prohibited.join(","), warnings };
  if (!productImageUrl(row)) warnings.push("actual_product_image_pending");
  if (row.provisionalName === true || ProductRanking.isGenericProductName(first(row.productName, row.title))) warnings.push("product_name_pending");
  if (row.inspectionComplete !== true) warnings.push("inspection_pending");
  if (!text(row.price)) warnings.push("price_pending");
  if (!text(row.availability)) warnings.push("availability_pending");
  if (plain(row.supplierAssessment).approvalReady !== true) warnings.push("supplier_approval_pending");
  if (Number(row.supplierTrustScore || plain(row.supplierAssessment).trustScore || 0) < 82) warnings.push("supplier_trust_review_pending");
  warnings.push(...blockers.filter((item) => !PRIVATE_REVIEW_SOFT_BLOCKERS.has(item) && !PRIVATE_REVIEW_UNASSIGNED_BLOCKERS.has(item) && !prohibited.includes(item)));
  return { eligible: true, reason: warnings.length ? "administrator_private_placement_with_pending_evidence" : "administrator_private_placement_eligible", warnings: Array.from(new Set(warnings.filter(Boolean))) };
}
function privateReviewFallbackAssignments(rowInput) {
  const row = plain(rowInput), assessment = productPrivateReviewAssessment(row);
  if (!assessment.eligible) return [];
  const strict = ProductRanking.strictPlacementSectionKeys(row);
  // Unknown/ambiguous products stay unassigned.  AI is not allowed to guess a
  // section merely because that section has free capacity.
  if (!strict || !array(strict.keys).length || text(strict.family) === "unknown") return [];
  const scoreByKey = {
    "tour|tour":130,
    "home|home_7":130, "home|home_1":126, "home|home_2":126, "home|home_3":124, "home|home_4":124, "home|home_5":116, "home|home_6":126,
    "home|home_right_top":122, "home|home_right_middle":126, "home|home_right_bottom":124,
    "distribution|distribution-recommend":112, "distribution|distribution-trending":114,
    "distribution|distribution-sponsor":126, "distribution|distribution-new":126, "distribution|distribution-special":126,
    "distribution|distribution-footwear":130, "distribution|distribution-others":124, "distribution|distribution-extra":124, "distribution|distribution-misc":124, "distribution|distribution-right":128,
    "network|network-right":116, "social|rightPanel":108
  };
  return array(strict.keys).filter(validProductSectionKey).map((key) => {
    const split = splitProductSectionKey(key);
    return {
      key, page:split.page, sectionKey:split.sectionKey, section:split.sectionKey,
      score:Number(scoreByKey[key] || 100),
      reason:"strict_semantic_family:" + text(strict.family),
      policyRole:"strict_semantic_" + text(strict.family),
      strictSemanticFamily:text(strict.family), strictSemanticConfidence:Number(strict.confidence || 0),
      requiredEvidence:[], evidenceGaps:assessment.warnings.slice(), valueQualified:true,
      reviewEligible:true, approvalEligible:false, privateReviewOnly:true,
      publicReleaseEvidencePending:assessment.warnings.length > 0,
      proposalOnly:true, publicPublication:false
    };
  });
}
function combinedProductAssignments(rowInput) {
  const row = plain(rowInput), byKey = new Map(), fallback = privateReviewFallbackAssignments(row);
  const allowedKeys = new Set(fallback.map(productPlacementKey).filter(validProductSectionKey));
  for (const assignmentInput of array(row.sectionAssignments).concat(fallback)) {
    const assignment = plain(assignmentInput), key = productPlacementKey(assignment);
    if (!validProductSectionKey(key) || !allowedKeys.has(key)) continue;
    const prior = byKey.get(key);
    if (!prior) { byKey.set(key, assignment); continue; }
    const priorScore = Number(prior.score || 0), nextScore = Number(assignment.score || 0);
    const preferred = nextScore > priorScore ? assignment : prior;
    byKey.set(key, Object.assign({}, prior, assignment, preferred, {
      score: Math.max(priorScore, nextScore),
      approvalEligible: prior.approvalEligible === true || assignment.approvalEligible === true,
      reviewEligible: prior.reviewEligible === true || assignment.reviewEligible === true,
      valueQualified: prior.valueQualified === true || assignment.valueQualified === true,
      privateReviewOnly: prior.privateReviewOnly === true || assignment.privateReviewOnly === true,
      publicReleaseEvidencePending: prior.publicReleaseEvidencePending === true || assignment.publicReleaseEvidencePending === true,
      evidenceGaps: Array.from(new Set(array(prior.evidenceGaps).concat(array(assignment.evidenceGaps)))),
      publicPublication: false
    }));
  }
  return Array.from(byKey.values());
}
function productAutomaticPlacement(rowInput, requestedKey) {
  const row = plain(rowInput), key = text(requestedKey);
  if (!validProductSectionKey(key)) return null;
  return combinedProductAssignments(row).find((assignment) => assignment && (assignment.approvalEligible === true || assignment.reviewEligible === true) && productPlacementKey(assignment) === key) || null;
}
function stripAutomaticProductPlacement(rowInput) {
  const row = Object.assign({}, plain(rowInput));
  if (!productAutomationManaged(row)) return row;
  delete row.approvedPlacement;
  delete row.selectedPlacement;
  row.slotDecision = "undecided";
  row.decisionSource = "ai_reclassification";
  return row;
}
function productAutomaticHoldReason(rowInput) {
  const assessment = productPrivateReviewAssessment(rowInput);
  return assessment.hold === true ? assessment.reason : "";
}
function productAutomaticAssignmentEligible(rowInput, requestedSectionKey) {
  const row = plain(rowInput), assessment = productPrivateReviewAssessment(row);
  if (!assessment.eligible) return false;
  const key = text(requestedSectionKey || productPlacementKey(row.primaryPlacement));
  if (!validProductSectionKey(key)) return false;
  const assignment = productAutomaticPlacement(row, key);
  if (!assignment) return false;
  return true;
}
function productAutomaticPlacementOptions(rowInput, requestedSectionKey) {
  const row = plain(rowInput), onlyKey = text(requestedSectionKey), combined = combinedProductAssignments(row);
  return combined.filter((assignment) => {
    const key = productPlacementKey(assignment);
    if (!validProductSectionKey(key) || (onlyKey && key !== onlyKey)) return false;
    if (assignment.approvalEligible !== true && assignment.reviewEligible !== true) return false;
    return productAutomaticAssignmentEligible(row, key);
  });
}
function productAutomaticPlacementScore(rowInput, assignmentInput) {
  const row = plain(rowInput), assignment = plain(assignmentInput), settlement = normalizeAffiliateSettlement(row.affiliateSettlement, { existing: row.affiliateSettlement });
  const affiliateBonus = Number(AFFILIATE_STAGE_PRIORITY[affiliateSettlementStage(settlement.stage)] || 0) * 6;
  const approvalBonus = assignment.approvalEligible === true ? 18 : (assignment.reviewEligible === true ? 8 : 0);
  const value = plain(row.valueAssessment);
  return Number(assignment.score || 0) * 10 + Number(row.rankingScore || 0) + Number(value.portfolioPriorityScore || 0) + affiliateBonus + approvalBonus;
}

function normalizeProductSectionCounts(input) {
  const source = plain(input), out = {};
  for (const key of PRODUCT_SECTION_KEYS) out[key] = Math.max(0, Math.min(PRODUCT_SECTION_CAPACITY * 20, Math.floor(Number(source[key] || 0) || 0)));
  return out;
}
function automaticBalanceGroupName(keyInput) {
  const key = text(keyInput);
  for (const name of Object.keys(AI_AUTO_BALANCE_GROUPS)) if (array(AI_AUTO_BALANCE_GROUPS[name]).includes(key)) return name;
  return "";
}
function automaticBalancedPlacement(rowInput, optionsInput, countsInput) {
  const row = plain(rowInput), counts = normalizeProductSectionCounts(countsInput);
  const available = array(optionsInput).filter((assignment) => {
    const key = productPlacementKey(assignment);
    return validProductSectionKey(key) && Number(counts[key] || 0) < PRODUCT_SECTION_CAPACITY;
  });
  if (!available.length) return null;
  const bestFit = Math.max(...available.map((assignment) => Number(assignment && assignment.score || 0)));
  const closeFit = available.filter((assignment) => Number(assignment && assignment.score || 0) >= bestFit - 14);
  const pool = closeFit.length ? closeFit : available;
  function adjustedScore(assignment) {
    const key = productPlacementKey(assignment), group = automaticBalanceGroupName(key), count = Number(counts[key] || 0);
    // Absolute load keeps one eligible page/rail from monopolising the run.
    // The 14-point policy-fit window above is still authoritative, so balancing
    // never turns an unrelated section into a valid destination.
    let balancePenalty = count * 8;
    if (group) {
      const sameGroup = pool.filter((item) => automaticBalanceGroupName(productPlacementKey(item)) === group);
      const minimum = sameGroup.length ? Math.min(...sameGroup.map((item) => Number(counts[productPlacementKey(item)] || 0))) : count;
      // Inside Home main/right and Distribution main, prefer the least-loaded
      // compatible section more strongly so thumbnails spread across the slots.
      balancePenalty += Math.max(0, count - minimum) * 25;
    }
    return productAutomaticPlacementScore(row, assignment) - balancePenalty;
  }
  return pool.slice().sort((a, b) => {
    const aKey = productPlacementKey(a), bKey = productPlacementKey(b);
    return adjustedScore(b) - adjustedScore(a) ||
      Number(counts[aKey] || 0) - Number(counts[bKey] || 0) ||
      PRODUCT_SECTION_KEYS.indexOf(aKey) - PRODUCT_SECTION_KEYS.indexOf(bKey);
  })[0] || null;
}
function productAutomaticUnassignedReason(rowInput) {
  const row = plain(rowInput), assessment = productPrivateReviewAssessment(row);
  if (!assessment.eligible) return assessment.reason;
  if (!productAutomaticPlacementOptions(row).length) return "no_compatible_private_review_section";
  return "all_compatible_sections_full";
}
function automaticPlacementRecord(assignmentInput, scope, actorId, mode, runId) {
  const assignment = plain(assignmentInput), key = productPlacementKey(assignment), split = splitProductSectionKey(key);
  return Object.assign({}, assignment, {
    key,
    page: split && split.page,
    sectionKey: split && split.sectionKey,
    section: split && split.sectionKey,
    country: scope.country,
    region: scope.region,
    proposalOnly: false,
    administratorSelected: false,
    aiSelected: true,
    automaticPrivatePlacement: true,
    privateReviewOnly: assignment.privateReviewOnly === true,
    publicReleaseEvidencePending: assignment.publicReleaseEvidencePending === true,
    privatePlacementWarnings: array(assignment.evidenceGaps),
    publicPublication: false,
    selectedAt: iso(),
    selectedBy: "ai-automation",
    requestedBy: text(actorId) || "administrator",
    automationMode: mode,
    automationRunId: runId
  });
}
function automaticManagementControl(actorId, mode, runId, extra) {
  return Object.assign({
    schema: "igdc-product-management-control.v1",
    source: "ai_automation",
    administratorLocked: false,
    aiReclassificationAllowed: true,
    automaticPrivatePlacement: true,
    publicPublication: false,
    productImport: false,
    checkout: false,
    paymentExecution: false,
    automationMode: mode,
    automationRunId: runId,
    automationRequestedBy: text(actorId) || "administrator",
    updatedAt: iso()
  }, plain(extra));
}
function productAutomationPlanningSource(job) {
  // Never strip a previously confirmed placement while recomputing an AI plan.
  // A prior AI placement is also a durable C-stage decision, not an invitation
  // for every subsequent run to move the item back to research or hold.
  return array(job.rawProducts).concat(array(job.products).map((row) => {
    const decision=lower(row&&row.slotDecision||"undecided");
    return productAdministratorLocked(row)||decision!=="undecided"?plain(row):stripAutomaticProductPlacement(row);
  }));
}
function productNeedsAutomationEnrichment(rowInput) {
  const row = plain(rowInput), decision = lower(row.slotDecision || "undecided");
  if (productAdministratorLocked(row) || decision !== "undecided") return false;
  if (!ProductRanking.isSpecificProductUrl(productUrl(row))) return false;
  const name = first(row.productName, row.title), attempts = Number(row.automationEnrichmentAttempts || 0);
  return attempts < 1 && (row.inspectionComplete !== true || row.provisionalName === true || ProductRanking.isGenericProductName(name));
}
function mergeAutomationInspection(currentInput, inspectedInput) {
  const current = plain(currentInput), inspected = plain(inspectedInput);
  const next = Object.assign({}, current, inspected, {
    id: text(current.id) || text(inspected.id),
    slotDecision: text(current.slotDecision) || text(inspected.slotDecision) || "undecided",
    automationEnrichmentAttempts: Number(current.automationEnrichmentAttempts || 0) + 1,
    automationEnrichmentAt: iso(),
    publicPublication: false,
    automaticImport: false
  });
  for (const key of ["approvedPlacement","selectedPlacement","managementControl","affiliateSettlement","affiliateStage","frontPublication","decisionAt","decisionBy","decisionSource"]) {
    if (current[key] !== undefined) next[key] = current[key];
  }
  return next;
}
async function enrichAutomationProducts(job, mode) {
  if (mode !== "all") return { attempted: 0, completed: 0, changed: 0, remaining: array(job.products).filter(productNeedsAutomationEnrichment).length };
  const currentRows = array(job.products), candidates = currentRows.filter(productNeedsAutomationEnrichment).slice(0, PRODUCT_AI_ENRICH_BATCH);
  if (!candidates.length) return { attempted: 0, completed: 0, changed: 0, remaining: 0 };
  const chunks = [];
  for (let offset = 0; offset < candidates.length; offset += 4) chunks.push(candidates.slice(offset, offset + 4));
  const settled = await Promise.allSettled(chunks.map((chunk) => RegionalSelector.inspectProductResearchStep(chunk)));
  const inspectedRows = [];
  for (const result of settled) {
    if (result.status === "fulfilled") inspectedRows.push(...array(result.value && result.value.items));
  }
  const inspectedByIdentity = new Map(inspectedRows.map((row) => [ProductRanking.productIdentity(row), row]));
  let completed = 0, changed = 0;
  job.products = currentRows.map((current) => {
    const inspected = inspectedByIdentity.get(ProductRanking.productIdentity(current));
    if (!inspected) return current;
    const next = mergeAutomationInspection(current, inspected);
    if (next.inspectionComplete === true) completed += 1;
    if (text(next.productName) !== text(current.productName) || next.inspectionComplete !== current.inspectionComplete || text(next.researchStatus) !== text(current.researchStatus) || text(next.imageUrl) !== text(current.imageUrl)) changed += 1;
    return next;
  });
  const refreshedByIdentity = new Map(array(job.products).map((row) => [ProductRanking.productIdentity(row), row]));
  job.rawProducts = array(job.rawProducts).map((row) => {
    const refreshed = refreshedByIdentity.get(ProductRanking.productIdentity(row));
    return refreshed ? mergeAutomationInspection(row, refreshed) : row;
  });
  return {
    attempted: candidates.length,
    completed,
    changed,
    remaining: array(job.products).filter(productNeedsAutomationEnrichment).length
  };
}
// Compare the ledger revision observed by this request with the persisted
// revision. A late research response cannot silently overwrite an operator
// handoff made while the external seller was being inspected.
async function writeCandidateAtObservedRevision(candidateId, existing, patch){
  const observed=text(existing&&existing.updated_at),query="id=eq."+encodeURIComponent(candidateId)+
    (observed?"&updated_at=eq."+encodeURIComponent(observed):"");
  const saved=array(await SlotStore.update("gslot_candidates",query,patch));
  if(!saved.some(row=>text(row&&row.id)===candidateId))
    throw Object.assign(new Error("candidate_revision_conflict_retry_from_ledger:"+candidateId),{statusCode:409});
  return saved;
}
function productCandidateId(scope, product) {
  const restored=text(product&&product.candidateId);
  if(/^country_product_[a-f0-9]{24}$/i.test(restored))return restored;
  const identity=productQueueIdentity(product);
  return identity?"country_product_"+sha256(scope.country+"|"+scope.region+"|"+identity).slice(0,24):"";
}
// Safety applicability is based on whether the durable candidate is NEW, not
// on a KR-only exception or a guess from its publish_requested status.
// A previously stored candidate in ANY IP country retains its established
// settings and assignment. This marker is only written by server-side inserts.
function preserveOrMarkNewForeignCandidate(payload, scope, existing) {
  const prior=plain(existing&&existing.source_payload);
  const priorScope=plain(prior.foreignSupplierSafety);
  if(existing){
    if(priorScope.schema==="igdc-foreign-new-product-safety.v1") payload.foreignSupplierSafety=priorScope;
    return payload;
  }
  if(normalizeCountry(scope&&scope.country)&&normalizeCountry(scope.country)!=="KR"){
    payload.foreignSupplierSafety={schema:"igdc-foreign-new-product-safety.v1",
      country:normalizeCountry(scope.country),region:normalizeRegion(scope.region||"NATIONWIDE",scope.country)||"NATIONWIDE",
      registeredAt:iso(),source:"server_first_insert_product_research",required:true,
      publicInformationCrosscheck:true,merchantDocumentSubmissionRequired:false};
  }
  return payload;
}
function productCandidatePayload(actorId, scope, product, decision) {
  const selected = decision === "slot_candidate", managementControl = Object.assign({},plain(product.managementControl)), aiSelected = selected && lower(managementControl.source) === "ai_automation";
  if (plain(managementControl.latestResearchHandoff).completed !== true) {
    managementControl.latestResearchHandoff = Object.assign({}, plain(managementControl.latestResearchHandoff),
      { registered:true, completed:false, destination:"latest_research", registeredAt:iso(), scopeCountry:scope.country, scopeRegion:scope.region });
  }
  const placement = plain(product.approvedPlacement || product.selectedPlacement || product.primaryPlacement || array(product.sectionAssignments)[0]);
  const productUrlValue = productUrl(product), imageUrlValue = productImageUrl(product), readiness = ProductPipeline.researchReadiness(product), card = ProductPipeline.productCard(product);
  const internationalMarketReview=InternationalSafety.product(product,scope.country);
  const placementRecord = { page: text(placement.page), section: text(placement.sectionKey || placement.section), country: scope.country, region: scope.region, proposalOnly: !selected, administratorSelected: selected && !aiSelected, aiSelected, publicationPending: selected, publicPublication: false };
  return {
    id: productCandidateId(scope, product), entityKind: "product_reference",
    researchIdentity: productQueueIdentity(product), researchOriginalId: text(product&&product.id),
    productSku: text(first(product&&product.productSku,product&&product.productSKU,product&&product.sku)),
    title: card.title, sourceTitle: card.sourceTitle, url: productUrlValue, externalProductUrl: productUrlValue, productUrl: productUrlValue, sourcePageUrl: safeUrl(product.sourcePageUrl) || null, verifiedDetailPageUrl: safeUrl(product.verifiedDetailPageUrl) || productUrlValue || null, image: imageUrlValue, thumb: imageUrlValue, imageUrl: imageUrlValue,
    price: text(product.price), priceCurrency: text(product.priceCurrency), availability: text(product.availability), productCard: card,
    // The scheduled PSOM worker reads the DURABLE candidate, not the product
    // research checkpoint.  Preserve the observed evidence verbatim instead of
    // inferring success from a queue registration or stamping a new inspection.
    productName: text(first(product.productName,product.title)),
    researchStatus: text(product.researchStatus),
    inspectionComplete: product.inspectionComplete === true,
    productPageLive: product.productPageLive === true,
    sameSupplierSite: product.sameSupplierSite === true,
    inspectedAt: text(first(product.inspectedAt,product.lastVerifiedAt)) || null,
    lastVerifiedAt: text(first(product.lastVerifiedAt,product.inspectedAt)) || null,
    supplierEvidenceReady: product.supplierEvidenceReady === true,
    supplierSiteUrl: text(product.supplierSiteUrl),
    page: placementRecord.page, channel: placementRecord.page, section: placementRecord.section, psom_key: placementRecord.section,
    placement: placementRecord, approvedPlacement: selected ? placementRecord : null, proposedPlacements: array(product.sectionAssignments), managementControl,
    marketKeys: [scope.country + "-" + scope.region], marketScope: { marketCountry: scope.country, marketRegion: scope.region }, internationalSafety:Object.assign({},plain(product.internationalSafety),{schema:InternationalSafety.VERSION,automaticPrivatePlacementEligible:internationalMarketReview.eligibleForAutomaticPrivatePlacement,policyBlockers:internationalMarketReview.blockers,publicPublicationApproved:false}),
    supplierPolicyChecks:plain(product.supplierPolicyChecks),countryLogistics:plain(product.countryLogistics),
    countrySupply: { country: scope.country, region: scope.region, localOnly: true, crossCountryFallback: false, logisticsEvidence: plain(product.countryLogistics), crossBorderMarketApproval: false, actualCarrierAndVolumeEvidenceRequired: true },
    supplier: { id: text(product.supplierId), name: text(product.supplierName), officialUrl: text(product.supplierSiteUrl), type: text(product.supplierType), trustScore: Number(product.supplierTrustScore) || 0, evidenceReady: product.supplierEvidenceReady === true, logisticsEvidence: plain(product.countryLogistics),
      adminPinned: product.supplierAdminPinned === true, manualRegistered: product.supplierManualRegistered === true, manualSupplierId: text(product.manualSupplierId) || null },
    productRanking: { version: ProductRanking.VERSION, rank: Number(product.rank) || null, score: Number(product.rankingScore) || 0, reviewPriority: text(product.valueAssessment && product.valueAssessment.reviewPriority), audienceDemandScore: Number(product.valueAssessment && product.valueAssessment.audience && product.valueAssessment.audience.audienceDemandScore) || 0, revenueOpportunityScore: Number(product.valueAssessment && product.valueAssessment.revenue && product.valueAssessment.revenue.revenueOpportunityScore) || 0, category: text(product.productCategory), categoryTags: array(product.productCategoryTags), duplicateGroupKey: text(product.duplicateGroupKey), familyKey: text(product.productFamilyKey), familyRepresentative: product.familyRepresentative !== false, familyVariantCount: Number(product.familyVariantCount) || 0, duplicateCount: Number(product.duplicateCount) || 1 },
    supplierAssessment: plain(product.supplierAssessment), riskAssessment: plain(product.riskAssessment), commercialAssessment: plain(product.commercialAssessment), valueAssessment: plain(product.valueAssessment), releaseReadiness: plain(product.releaseReadiness), researchReadiness: readiness,
    revenue: { type: text(product.commercialAssessment && product.commercialAssessment.revenueType) || "commercial_candidate", monetizationState: text(product.commercialAssessment && product.commercialAssessment.monetizationState) || "contract_required", contractId: text(product.commercialAssessment && product.commercialAssessment.revenueEvidence && product.commercialAssessment.revenueEvidence.contractId) || text(plain(product.affiliateSettlement).contractId) || null, affiliateStage: affiliateSettlementStage(plain(product.affiliateSettlement).stage), settlementState: text(plain(product.affiliateSettlement).settlementState) || "affiliate_connection_required", payableRevenueRightVerified: plain(product.affiliateSettlement).settlementReady === true || (plain(product.valueAssessment).revenue && plain(product.valueAssessment).revenue.payableRevenueRightVerified === true), settlementExecution: false },
    affiliateSettlement: Object.assign({}, normalizeAffiliateSettlement(product.affiliateSettlement, { existing: product.affiliateSettlement }), { payoutAccountStoredHere: false, settlementExecution: false }),
    settlementLedger: { schema: "igdc-affiliate-settlement-ledger.v1", attributionKey: sha256(scope.country + "|" + scope.region + "|" + text(product.productIdentity) + "|" + text(plain(product.affiliateSettlement).trackingUrl)).slice(0, 32), attributionMode: plain(product.affiliateSettlement).trackingVerified === true ? "affiliate_tracking_url" : "not_connected", state: plain(product.affiliateSettlement).settlementReady === true ? "awaiting_external_conversion_reports" : "affiliate_connection_required", grossCommission: null, cancellationReturnAdjustment: null, netPayable: null, reconciliationRequired: true, externalStatementRequired: true, settlementExecution: false, payoutAccountStoredHere: false },
    commerceCandidate: { sourceTier: "risk_ranked_official_supplier_product", origin: PRODUCT_SOURCE_REF, administratorReviewRequired: true, riskGatePassed: product.riskAssessment && product.riskAssessment.gatePassed === true, automaticPrivateResearchStaging: false, automaticPublication: false },
    connectionAdapter: { schema: "igdc-commerce-connection-adapter.v1", supplyLane: text(product.supplyLane) || "general", discoveryMode: text(product.discoverySource) || "official_public_page", currentIntegrationMode: "public_page_product_reference", supportedUpgradeModes: ["structured_data", "sitemap", "manual_product_feed", "supplier_self_registration", "affiliate_deeplink", "affiliate_api"], apiKeyRequiredNow: false, externalSellerCheckout: true },
    pipeline: { version: ProductPipeline.VERSION, stage: selected ? "administrator_selection_pending" : "private_research_queue", nextGate: selected ? "market_evidence_and_revenue_route" : "administrator_product_selection", promotedAt: iso(), promotedBy: text(actorId) || "product-research-orchestrator" },
    review: { state: selected ? "pending" : "research_pending", submittedAt: iso(), submittedBy: text(actorId) || "product-research-orchestrator" },
    slotDecision: selected ? "slot_candidate" : "undecided", publicPublication: false, automaticImport: false, checkout: false, payment: false
  };
}
function administratorReviewQueueEligible(productInput) {
  const product=plain(productInput),risk=plain(product.riskAssessment),url=productUrl(product);
  if(product.inspectionComplete!==true||!url||SupplierSourceGuard.reason(url))return false;
  if(product.productPageLive===false||risk.explicitUnavailable===true||risk.specificProductUrl===false)return false;
  return true;
}
// Scan all durable product records for this country/region.  A per-page
// count would allow a popular category to overrun the private reserve or
// accidentally compare a Korean candidate with another market's goods.
// Each market is queried on the server rather than loading all countries.
// Do not use an arbitrary worldwide 30,000-record scan: 249 country ledgers
// cannot share a single query/limit, and every reserve decision is market-local.
async function readResearchReserveRows(scope){
  const collected=new Map(),batchSize=250,maxPerSchema=25000,cc=encodeURIComponent(scope.country);
  const fields="id,status,source_ref,source_payload,official_url";
  const scopeSelectors=[
    "source_payload->marketScope->>marketCountry=eq."+cc,
    "source_payload->countrySupply->>country=eq."+cc,
    "source_payload->countrySupply->>countryCode=eq."+cc,
    "source_payload->approvedPlacement->>country=eq."+cc,
    "source_payload->primaryPlacement->>country=eq."+cc,
    "source_payload->placement->>country=eq."+cc,
    "source_payload->>countryCode=eq."+cc
  ];
  for(const selector of scopeSelectors){
    let complete=false;
    for(let offset=0;offset<maxPerSchema;offset+=batchSize){
      const query="select="+fields+"&source_ref=eq."+encodeURIComponent(PRODUCT_SOURCE_REF)+"&"+selector+"&order=id.asc&limit="+batchSize+"&offset="+offset;
      const rows=array(await SlotStore.select("gslot_candidates",query));
      for(const row of rows)if(ProductReserve.scopeMatches(row,scope))collected.set(text(row.id),row);
      if(rows.length<batchSize){complete=true;break;}
    }
    if(!complete){const error=new Error("국가별 상품 후보 조회가 완료되지 않아 자동 후보 치환을 보류했습니다.");error.statusCode=503;error.code="MARKET_RESERVE_LEDGER_INCOMPLETE";throw error;}
  }
  const registry=await manualSupplierRegistry(scope);
  return Array.from(collected.values()).map(row=>{
    const supplier=plain(plain(row.source_payload).supplier);
    return activePinnedManualSupplier(registry,supplier)?Object.assign({},row,{_supplierRegistryProtected:true}):row;
  });
}
async function archiveReplacedPrivateResearchCandidate(actorId,olderId,scope){
  const older=array(await SlotStore.select("gslot_candidates","select=id,status,source_ref,source_payload&source_ref=eq."+encodeURIComponent(PRODUCT_SOURCE_REF)+"&id=eq."+encodeURIComponent(olderId)+"&limit=1"))[0];
  if(!older||!ProductReserve.scopeMatches(older,scope)||!ProductReserve.reserveRowActive(older)||ProductReserve.protectedRow(older))return false;
  if(plain(plain(plain(older.source_payload).managementControl).latestResearchHandoff).completed===true)return false;
  // Any assignment relation is stronger than a possibly stale payload marker.
  const relations=array(await SlotStore.select("gslot_slot_assignments","select=id&candidate_id=eq."+encodeURIComponent(olderId)+"&limit=1"));
  if(relations.length)return false;
  const payload=Object.assign({},plain(older.source_payload)),now=iso();
  payload.slotDecision="removed";payload.researchReserve=Object.assign({},plain(payload.researchReserve),{status:"out_ranked_in_private_reserve",removedAt:now,researchReplacementOnly:true});
  payload.queueControl=Object.assign({},plain(payload.queueControl),{action:"reserve_replaced",hiddenFromCountryQueue:true,rediscoveryAllowed:true,decidedAt:now,decidedBy:text(actorId)||"product-research-reserve"});
  const updated=array(await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(olderId),{status:checkedCandidateStatus(older),source_payload:payload,updated_at:now}));
  return updated.some(row=>text(row&&row.id)===olderId);
}
// 691: explicit HQ intake only. No country archive, scheduler, placement or
// publication writes. Imported observations are not confirmed trading evidence.
async function importTargetResearch691(actorId,input){
  const scope=researchScope(input),records=input&&input.records;
  if(!text(actorId)||scope.region!=="NATIONWIDE"||input.permission_confirmed!==true||!Array.isArray(records)||records.length<1||records.length>4){
    throw Object.assign(new Error("본사 전국 상품 1~4개 및 자료 이용 권한 확인 필요"),{statusCode:400});
  }
  const Site=require("./distribution-center-site-collection"),Capture=require("../../../distribution-center/capture-core");
  const out=[],seen=new Set();
  for(let index=0;index<records.length;index++){
    const r=plain(records[index]),raw=Capture.url(r.source_url),url=ProductRanking.canonicalProductUrl(raw);
    let receipt={index,registered:false,status:"source_identity_unverified"};
    try{
      if(!raw||!url||Site.address(url)!==url||SupplierSourceGuard.reason(url)||!ProductRanking.isSpecificProductUrl(url)||!text(r.title)||r.variant_conflict===true||r.identity_review===true||["listing_link","catalog_group"].includes(r.capture_type)||seen.has(url)){
        out.push(receipt);continue;
      }
      seen.add(url);
      const prior=await registeredProductCandidateByUrl({productUrl:url},scope);
      if(prior){
        const pp=plain(prior.source_payload),blocked=plain(pp.queueControl).permanentExcluded===true||["hold","reject","purge"].includes(lower(pp.slotDecision));
        receipt={index,registered:!blocked,candidateId:blocked?null:text(prior.id),status:blocked?"existing_operator_state_preserved":"existing_preserved"};
        out.push(receipt);continue;
      }
      const response=await RegionalSelector.inspectProductResearchStep([{productUrl:url,url,supplierSiteUrl:new URL(url).origin,discoverySource:"hq_selected_research691"}],{country:scope.country,region:scope.region,timeoutMs:4500,strictPublicRead691:true,allowSupplierRecovery:false});
      const verified=plain(array(response&&response.items)[0]);
      if(verified.productPageLive!==true||verified.inspectionComplete!==true||verified.productDetailProof!==true||productUrl(verified)!==url||!productResearchStagingQualityReady(verified)){
        receipt.status="public_detail_verification_required";out.push(receipt);continue;
      }
      // Never copy client price/approval/placement/identity from a research export.
      const ranked=plain(array(ProductRanking.buildPortfolio([verified],{}).products)[0]);
      const rawObservation=plain(r.observation),number=v=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=1e12?v:null;
      const observation={schema:"hq-research-intake691/1",reviewOnly:true,verifiedPurchaseCost:false,
        group:text(rawObservation.group).slice(0,80),sourceLabel:text(rawObservation.source_label).slice(0,150),
        method:["official_api","browser","direct"].includes(rawObservation.method)?rawObservation.method:"unknown",
        observedAt:typeof rawObservation.observed_at==="string"&&Number.isFinite(Date.parse(rawObservation.observed_at))?new Date(rawObservation.observed_at).toISOString():null,
        stock:number(rawObservation.stock),shipping:number(rawObservation.shipping_observed),moq:number(rawObservation.minimum_order),
        observedCost:number(plain(rawObservation.observed_supplier_cost).amount),
        currency:/^[A-Z]{3}$/.test(text(plain(rawObservation.observed_supplier_cost).currency))?text(plain(rawObservation.observed_supplier_cost).currency):null,
        marketPrice:number(rawObservation.market_price),marketSource:Capture.url(rawObservation.market_source)||null,
        marketCheckedAt:typeof rawObservation.market_checked_at==="string"&&Number.isFinite(Date.parse(rawObservation.market_checked_at))?new Date(rawObservation.market_checked_at).toISOString():null};
      ranked.managementControl={researchIntake691:observation};
      const info=await syncProductResearchPreview(actorId,scope,ranked,{allowAdministratorReviewQueue:true,importOnly691:true});
      const durable=info.registered===true&&await durableProductCandidate(scope,ranked,info.candidateId);
      if(durable){
        const pp=plain(durable.source_payload),blocked=plain(pp.queueControl).permanentExcluded===true||["hold","reject","purge"].includes(lower(pp.slotDecision));
        receipt={index,registered:!blocked,candidateId:blocked?null:text(durable.id),status:blocked?"existing_operator_state_preserved":info.status};
      }else receipt.status=text(info.status)||"registration_unverified";
    }catch(_e){receipt.status="registration_unverified";}
    out.push(receipt);
  }
  return {ok:true,country:scope.country,region:scope.region,ledger:"hq_private_latest_research",results:out,safety:{automaticPublication:false,automaticSlotPlacement:false,countryArchiveWrite:false}};
}
async function syncProductResearchPreview(actorId, scope, productInput, optionsInput) {
  const options=plain(optionsInput),readiness = ProductPipeline.researchReadiness(productInput),manualReviewQueue=options.allowAdministratorReviewQueue===true;
  if(options.privateAutomaticNewOnly===true){
    const originProblem=ProductSellerOriginGuard.reason({supplierSiteUrl:productInput&&productInput.supplierSiteUrl},productInput);
    if(originProblem)return{status:"automatic_product_origin_rejected",reason:originProblem,candidateId:null,registered:false};
  }
  // A bare sitemap/catalog URL or a text-only discovery is RESEARCH evidence,
  // not a ready product card. Keep it in the research result until inspection
  // recovers an authentic image. Never fabricate a misleading seller thumbnail.
  if(!productImageUrl(productInput)||ProductRanking.isGenericProductName(first(productInput&&productInput.productName,productInput&&productInput.title))){
    return{status:"product_media_or_title_incomplete",candidateId:null,registered:false,blockers:[!productImageUrl(productInput)?"product_image_missing":"",ProductRanking.isGenericProductName(first(productInput&&productInput.productName,productInput&&productInput.title))?"product_title_generic":""].filter(Boolean)};
  }
  const detailQuality=ProductDetailQuality.evaluate(productInput);
  if(!detailQuality.accepted)return{status:"product_detail_quality_rejected",candidateId:null,registered:false,blockers:detailQuality.reasons};
  if (!readiness.queueEligible && !(manualReviewQueue&&administratorReviewQueueEligible(productInput))) return { status: "research_preview_skipped", candidateId: null, registered:false, blockers: readiness.blockers };
  let product=productInput,candidateId=productCandidateId(scope, product);
  let existing=array(await SlotStore.select("gslot_candidates", "select=id,status,source_ref,source_payload,official_url,thumbnail_url,title,updated_at&id=eq." + encodeURIComponent(candidateId) + "&limit=1"))[0];

  // If the stable product identity changed only because a title/image changed,
  // reuse the existing private-ledger row with the same canonical product URL.
  // This keeps one product as one candidate while still allowing its current
  // title/image/price/availability to be refreshed by a later research cycle.
  if(!existing){
    const currentUrl=productUrl(product);
    if(currentUrl){
      try{
        const sameUrl=array(await SlotStore.select("gslot_candidates", "select=id,status,source_ref,source_payload,official_url,thumbnail_url,title,updated_at&source_ref=eq." + encodeURIComponent(PRODUCT_SOURCE_REF) + "&official_url=eq." + encodeURIComponent(currentUrl) + "&limit=300")).find(row=>heldCandidateMatchesScope(row,scope));
        if(sameUrl){existing=sameUrl;candidateId=text(sameUrl.id);product=Object.assign({},product,{candidateId});}
      }catch(_sameUrlLookupError){}
    }
  }

  if(existing&&!heldCandidateMatchesScope(existing,scope))return{status:"cross_market_candidate_id_rejected",candidateId:null,registered:false,reason:"candidate_scope_mismatch"};
  // Scheduled automatic research may CREATE its own new private candidates but
  // must never rewrite, archive, replace or reassign an older candidate owned
  // by an administrator or a previous country research cycle.  Treat an
  // existing candidate as already reconciled so the staging cursor can move
  // forward without getting trapped retrying the preserved row forever.
  if(options.importOnly691===true&&existing)return{status:"existing_preserved",candidateId,registered:text(existing.source_ref)===PRODUCT_SOURCE_REF,preserved:true};
  if (options.privateAutomaticNewOnly === true && existing) return {
    status: "research_preview_preserved_existing_immutable", candidateId,
    registered: true, preserved: true, currentStatus: text(existing.status)
  };
  if (existing && text(existing.source_ref) !== PRODUCT_SOURCE_REF) return { status: "existing_non_auto_candidate_preserved", candidateId, registered:false, currentStatus: text(existing.status) };
  const existingPayload = plain(existing && existing.source_payload), operatorDecision = lower(existingPayload.slotDecision), permanentExcluded = plain(existingPayload.queueControl).permanentExcluded === true;
  if(existing&&permanentExcluded)return { status: "operator_state_preserved", candidateId, registered:false, currentStatus: text(existing.status), decision: "purge", approvedPlacement: plain(existingPayload.approvedPlacement) };
  // ABCD C/D immutability: a fresh supplier crawl is never an approval, a reset
  // or a replacement for a confirmed administrator product. Do not rewrite even
  // the saved original URL/image here if the incoming response was a challenge.
  const previewAssignments=existing?await SlotStore.select("gslot_slot_assignments","select=id&candidate_id=eq."+encodeURIComponent(candidateId)+"&limit=1"):[];
  if(existing&&(AdminPlacementGuard.establishedCandidate(existing)||array(previewAssignments).length>0))return {status:"confirmed_candidate_preserved_by_research",candidateId,registered:true,preserved:true,currentStatus:text(existing.status),decision:operatorDecision,approvedPlacement:plain(existingPayload.approvedPlacement)};

  let reservePlan=null;
  if(!existing&&Array.isArray(options.reserveRows)){
    reservePlan=ProductReserve.decision(options.reserveRows,product,{frontCapacities:options.frontCapacities});
    if(reservePlan.action==='defer')return{status:'research_reserve_deferred',candidateId:null,registered:false,reserve:reservePlan};
    if(reservePlan.action==='replace'){
      // Scheduled automation is append-only: an older private research record
      // may be reviewed or removed only through explicit administrator action.
      if (options.privateAutomaticNewOnly === true) return {
        status:'research_reserve_deferred',candidateId:null,registered:false,
        reserve:Object.assign({},reservePlan,{reason:'scheduled_automation_never_replaces_prior_candidate'})
      };
      const older=options.reserveRows.find(row=>text(row&&row.id)===reservePlan.replacementId);
      if(!older||ProductReserve.protectedRow(older))return{status:'research_reserve_deferred',candidateId:null,registered:false,reserve:reservePlan};
      const assigns=array(await SlotStore.select('gslot_slot_assignments','select=id&candidate_id=eq.'+encodeURIComponent(reservePlan.replacementId)+'&limit=1'));
      if(assigns.length)return{status:'research_reserve_deferred',candidateId:null,registered:false,reserve:Object.assign({},reservePlan,{reason:'replacement_has_assignment'})};
    }
  }
  const payload = preserveOrMarkNewForeignCandidate(productCandidatePayload(actorId, scope, product, "research_pending"),scope,existing);
  if (existing) {
    // Research discovery may refresh non-authoritative product evidence, but it
    // must NOT undo a prior management handoff or reset an operator queue state.
    // The browser research job ID is never authoritative for this transition.
    payload.managementControl=Object.assign({},plain(payload.managementControl),plain(existingPayload.managementControl));
    payload.queueControl=Object.assign({},plain(existingPayload.queueControl));
    payload.slotDecision=text(existingPayload.slotDecision)||payload.slotDecision;
    const handoff=plain(plain(existingPayload.managementControl).latestResearchHandoff);
    if(handoff.registered===true||handoff.completed===true){
      payload.review=Object.assign({},plain(payload.review),plain(existingPayload.review));
      payload.researchRegistration=Object.assign({},plain(payload.researchRegistration),plain(existingPayload.researchRegistration));
    }
  }

  // An explicit administrator queue-registration click means a rediscovered,
  // reviewable HOLD candidate should return to the active private management
  // queue unless it is permanently excluded, administrator-locked, or already
  // in a front-publication lifecycle. This is deliberately NOT used by the
  // unattended pause-auto path.
  if(existing&&options.restoreReviewableExisting===true&&candidateNeedsQueueReactivation(existing)){
    const now=iso(),refreshedPayload=Object.assign({},existingPayload,payload,{
      slotDecision:"undecided",approvedPlacement:null,primaryPlacement:null,selectedPlacement:null,placement:null,
      decisionAt:now,decisionBy:text(actorId)||"administrator",decisionSource:"administrator_queue_reactivation",
      review:Object.assign({},plain(existingPayload.review),{state:"research_pending",nextGate:"administrator_product_selection",decidedAt:now,decidedBy:text(actorId)||"administrator"}),
      queueControl:Object.assign({},plain(existingPayload.queueControl),{permanentExcluded:false,hiddenFromCountryQueue:false,rediscoveryAllowed:true,restoredAt:now,restoredBy:text(actorId)||"administrator"}),
      managementControl:Object.assign({},plain(existingPayload.managementControl),{administratorLocked:false,aiReclassificationAllowed:true})
    });
    await writeCandidateAtObservedRevision(candidateId,existing,{title:payload.title,official_url:payload.externalProductUrl,thumbnail_url:payload.image,status:checkedCandidateStatus(existing),source_payload:refreshedPayload,updated_at:now});
    const durable=await durableProductCandidate(scope,product,candidateId);if(!durable)throw new Error("PRIVATE_PRODUCT_QUEUE_DURABLE_VERIFY_FAILED");candidateId=text(durable.id)||candidateId;
    return{status:"research_preview_updated_reactivated",candidateId,registered:true,currentStatus:"approval_pending",decision:"undecided",approvedPlacement:null};
  }

  // A researched product may already have an administrator placement/hold or a
  // later publication lifecycle state.  Refresh only its current product
  // content and research assessments; never erase the operator decision,
  // placement, queue control or publication lifecycle.
  if(existing&&(["slot_candidate","hold","reject","purge"].includes(operatorDecision)||!["approval_pending"].includes(lower(existing.status)))){
    const refreshedPayload=Object.assign({},existingPayload,{
      title:payload.title,sourceTitle:payload.sourceTitle,url:payload.url,externalProductUrl:payload.externalProductUrl,image:payload.image,thumb:payload.thumb,
      price:payload.price,priceCurrency:payload.priceCurrency,availability:payload.availability,productCard:payload.productCard,
      marketKeys:payload.marketKeys,marketScope:payload.marketScope,countrySupply:payload.countrySupply,supplier:payload.supplier,
      productRanking:payload.productRanking,supplierAssessment:payload.supplierAssessment,riskAssessment:payload.riskAssessment,
      commercialAssessment:payload.commercialAssessment,valueAssessment:payload.valueAssessment,releaseReadiness:payload.releaseReadiness,
      researchReadiness:payload.researchReadiness,connectionAdapter:payload.connectionAdapter,
      commerceCandidate:Object.assign({},plain(existingPayload.commerceCandidate),plain(payload.commerceCandidate))
    });
    await writeCandidateAtObservedRevision(candidateId,existing,{title:payload.title,official_url:payload.externalProductUrl,thumbnail_url:payload.image,source_payload:refreshedPayload,updated_at:iso()});
    const durable=await durableProductCandidate(scope,product,candidateId);if(!durable)throw new Error("PRIVATE_PRODUCT_QUEUE_DURABLE_VERIFY_FAILED");candidateId=text(durable.id)||candidateId;
    return { status: "operator_state_preserved_content_updated", candidateId, registered:true, currentStatus: text(existing.status), decision: operatorDecision||null, approvedPlacement: plain(existingPayload.approvedPlacement) };
  }

  const row = { id: candidateId, kind: "product", title: payload.title, official_url: payload.externalProductUrl, status: "approval_pending", source_ref: PRODUCT_SOURCE_REF, thumbnail_url: payload.image, description: "Private researched external-seller product card. Administrator selection, market evidence, revenue route and slot assignment remain pending.", owner_note: "Automatically placed in the private research queue only; no publication, checkout or payment.", source_payload: payload, updated_at: iso() };
  if (existing) { row.status=checkedCandidateStatus(existing); await writeCandidateAtObservedRevision(candidateId,existing,row); const durable=await durableProductCandidate(scope,product,candidateId);if(!durable)throw new Error("PRIVATE_PRODUCT_QUEUE_DURABLE_VERIFY_FAILED");candidateId=text(durable.id)||candidateId;return { status: "research_preview_updated", candidateId, registered:true, decision: "undecided", approvedPlacement: null }; }
  row.created_at = iso(); row.created_by = text(actorId) || "product-research-orchestrator"; await SlotStore.insert("gslot_candidates", row, "return=minimal"); const durable=await durableProductCandidate(scope,product,candidateId);if(!durable)throw new Error("PRIVATE_PRODUCT_QUEUE_DURABLE_VERIFY_FAILED");candidateId=text(durable.id)||candidateId;
  let reserveReplacement={attempted:false,archived:false};
  if(reservePlan&&reservePlan.action==='replace'){
    reserveReplacement.attempted=true;
    try{reserveReplacement.archived=await archiveReplacedPrivateResearchCandidate(actorId,reservePlan.replacementId,scope);}
    catch(error){reserveReplacement.error=text(error&&error.message)||'reserve_archive_failed';}
    if(!reserveReplacement.archived){
      // Never represent an over-capacity insert as a successful substitution.
      // A newly created row is the only row we may undo; published/placed and
      // historically approved items are never removed by this code.
      const assignments=array(await SlotStore.select("gslot_slot_assignments","select=id&candidate_id=eq."+encodeURIComponent(candidateId)+"&limit=1"));
      if(assignments.length){const error=new Error("자동 예비 후보 등록 후 관계가 추가되어 롤백을 중단했습니다. 운영 원장 점검이 필요합니다.");error.statusCode=409;error.code="RESERVE_REPLACEMENT_ROLLBACK_BLOCKED";throw error;}
      await SlotStore.remove("gslot_candidates","id=eq."+encodeURIComponent(candidateId));
      const remains=array(await SlotStore.select("gslot_candidates","select=id&id=eq."+encodeURIComponent(candidateId)+"&limit=1"));
      if(remains.length){const error=new Error("자동 예비 후보 롤백 저장 확인 실패");error.statusCode=409;error.code="RESERVE_REPLACEMENT_ROLLBACK_UNCONFIRMED";throw error;}
      return{status:"research_reserve_deferred",candidateId:null,registered:false,reserve:Object.assign({},reservePlan,{reason:"replacement_not_archived"})};
    }
  }
  if(Array.isArray(options.reserveRows)){
    if(reserveReplacement.archived)options.reserveRows.splice(options.reserveRows.findIndex(x=>text(x&&x.id)===reservePlan.replacementId),1);
    options.reserveRows.push({id:candidateId,status:'approval_pending',source_ref:PRODUCT_SOURCE_REF,source_payload:payload,official_url:row.official_url});
  }
  return { status: "research_preview_created", candidateId, registered:true, decision: "undecided", approvedPlacement: null, reserve:reservePlan, reserveReplacement };
}

async function syncProductCandidateQueue(actorId, scope, product, decision, optionsInput) {
  const candidateId = productCandidateId(scope, product);
  const existing = array(await SlotStore.select("gslot_candidates", "select=id,status,source_ref,source_payload,updated_at&id=eq." + encodeURIComponent(candidateId) + "&limit=1"))[0];
  // The product ID may originate from research metadata. Never allow a
  // country/region A job to overwrite country/region B's existing product.
  if (existing && !heldCandidateMatchesScope(existing, scope)) return {
    status: 'cross_market_candidate_id_rejected', candidateId: null, preserved: true,
    reason: 'candidate_scope_mismatch'
  };
  if (existing && text(existing.source_ref) !== PRODUCT_SOURCE_REF) return { status: "existing_non_auto_candidate_preserved", candidateId, currentStatus: text(existing.status) };
  // A stale research identity can refer to an already placed durable product
  // under a DIFFERENT candidate id. Never create a duplicate by URL in AI sync.
  if(!existing&&productUrl(product)){
    const sameUrl=array(await SlotStore.select("gslot_candidates","select=id,status,source_ref,source_payload&source_ref=eq."+encodeURIComponent(PRODUCT_SOURCE_REF)+"&official_url=eq."+encodeURIComponent(productUrl(product))+"&limit=300")).find(row=>heldCandidateMatchesScope(row,scope));
    if(sameUrl)return{status:"matching_url_candidate_preserved",candidateId:text(sameUrl.id),preserved:true,currentStatus:text(sameUrl.status)};
  }
  // Durable administrator ledger, not a possibly old research-job copy,
  // is authoritative. AI may never demote/reassign an established candidate.
  // This gate applies to ALL AI queue sync paths (including queue_sync batches).
  const assignmentLocks=await SlotStore.select("gslot_slot_assignments","select=id&candidate_id=eq."+encodeURIComponent(candidateId)+"&limit=1");
  if(existing && (AdminPlacementGuard.establishedCandidate(existing)||array(assignmentLocks).length>0) && plain(optionsInput).administratorExplicit!==true) {
    return {status:"administrator_placement_immutable",candidateId,registered:true,
      preserved:true,currentStatus:text(existing.status),
      decision:text(plain(existing.source_payload).slotDecision)||null,
      approvedPlacement:plain(plain(existing.source_payload).approvedPlacement)};
  }
  const now = iso();
  if (decision !== "slot_candidate") {
    if (!existing) return { status: "no_private_candidate_created", candidateId: null };
    const persisted=plain(existing.source_payload);
    const freshResearchPayload=decision==="undecided"?productCandidatePayload(actorId,scope,product,"research_pending"):null;
    const sourcePayload = freshResearchPayload
      ? Object.assign({},persisted,freshResearchPayload,{
          managementControl:Object.assign({},plain(freshResearchPayload.managementControl),plain(persisted.managementControl)),
          queueControl:Object.assign({},plain(persisted.queueControl))
        })
      : Object.assign({},persisted);
    // Explicit operator state change is allowed, but an existing registration
    // or completed handoff must survive reprocessing of the same research ID.
    sourcePayload.slotDecision = decision;
    sourcePayload.approvedPlacement = null;
    sourcePayload.review = Object.assign({}, plain(sourcePayload.review), { state: decision === "undecided" ? "research_pending" : (decision === "hold" ? "hold" : "suppressed"), decidedAt: now, decidedBy: text(product.decisionBy || actorId) || "administrator" });
    if (decision === "purge") sourcePayload.queueControl = Object.assign({}, plain(sourcePayload.queueControl), { schema: "igdc-private-product-queue-control.v1", action: "purge", permanentExcluded: true, hiddenFromCountryQueue: true, rediscoveryAllowed: false, decidedAt: now, decidedBy: text(actorId) || "administrator" });
    else if (decision === "undecided") sourcePayload.queueControl = Object.assign({}, plain(sourcePayload.queueControl), { permanentExcluded: false, hiddenFromCountryQueue: false, rediscoveryAllowed: true, restoredAt: now, restoredBy: text(actorId) || "administrator" });
    const status = decision === "undecided" ? "approval_pending" : (decision === "hold" ? "hold" : "suppressed");
    const written=await writeCandidateAtObservedRevision(candidateId,existing,{ status:checkedCandidateStatus(existing), source_payload: sourcePayload, updated_at: now });
    if(!written.some(r=>text(r&&r.id)===candidateId))throw Object.assign(new Error("product_management_write_not_confirmed:"+candidateId),{statusCode:409});
    const durable=array(await SlotStore.select("gslot_candidates","select=id,source_payload&id=eq."+encodeURIComponent(candidateId)+"&limit=1"))[0];
    if(!durable||lower(plain(durable.source_payload).slotDecision)!==decision||
       (plain(plain(persisted.managementControl).latestResearchHandoff).completed===true&&
        plain(plain(plain(durable.source_payload).managementControl).latestResearchHandoff).completed!==true))
       throw Object.assign(new Error("product_management_state_not_confirmed:"+candidateId),{statusCode:409});
    return { status: decision === "undecided" ? "private_candidate_restored_to_research" : (decision === "purge" ? "private_candidate_permanently_suppressed" : "private_candidate_" + status), candidateId };
  }
  const payload = preserveOrMarkNewForeignCandidate(productCandidatePayload(actorId, scope, product, "slot_candidate"),scope,existing);
  if(existing){
    payload.managementControl=Object.assign({},plain(payload.managementControl),plain(plain(existing.source_payload).managementControl));
    payload.researchRegistration=Object.assign({},plain(plain(existing.source_payload).researchRegistration));
  }
  const row = { id: candidateId, kind: "product", title: payload.title, official_url: payload.externalProductUrl, status: "approval_pending", source_ref: PRODUCT_SOURCE_REF, thumbnail_url: payload.image, description: "Administrator-selected, risk-gated external-seller product candidate. It remains private until market evidence, revenue rights, PSOM slot assignment, Canonical validation and explicit publication are complete.", owner_note: productAutomationManaged(product) ? "AI selected a private target section under administrator request; no publication, payment or seller responsibility transfer." : "Administrator selected a target section; no publication, payment or seller responsibility transfer.", source_payload: payload, updated_at: now };
  if (existing) { row.status=checkedCandidateStatus(existing); await writeCandidateAtObservedRevision(candidateId,existing,row); return { status: "private_candidate_updated", candidateId, placement: payload.placement }; }
  row.created_at = now; row.created_by = text(actorId) || "administrator"; await SlotStore.insert("gslot_candidates", row, "return=minimal"); return { status: "private_candidate_created", candidateId, placement: payload.placement };
}
async function productCandidateAction(actorId, input) {
  const scope = researchScope(input), job = await loadProductResearchJob(scope); if (!job || job.schema !== PRODUCT_JOB_SCHEMA) { const error = new Error("공식 상품 리서치 작업을 찾을 수 없습니다."); error.statusCode = 404; throw error; }
  const id = text(input && input.productId), decision = lower(input && input.decision); if (!id || !["slot_candidate","hold","reject","purge","undecided","ai_reclassify","remove_from_list","dismiss","affiliate_settlement"].includes(decision)) { const error = new Error("상품 후보 ID와 관리자 판정을 확인하세요."); error.statusCode = 400; throw error; }
  const portfolio = ProductRanking.buildPortfolio(array(job.rawProducts).concat(array(job.products)), plain(job.rankingContext));
  const evaluated = array(portfolio.products).find((row) => text(row && row.id) === id); if (!evaluated) { const error = new Error("상품 후보를 찾을 수 없습니다. 최신 상품 리서치 상태를 다시 읽어 주세요."); error.statusCode = 404; throw error; }
  const identity = text(evaluated.productIdentity), index = array(job.products).findIndex((row) => text(row && row.id) === id || ProductRanking.productIdentity(row) === identity); if (index < 0) { const error = new Error("상세페이지 검증을 마친 상품 후보를 찾을 수 없습니다. 발견 단계 상품은 검증 완료 후 판정할 수 있습니다."); error.statusCode = 404; throw error; }
  if (decision === "dismiss") {
    const current=plain(job.products[index]),candidateId=productCandidateId(scope,current),now=iso(),relationTables=["gslot_slot_assignments","gslot_candidate_availability","gslot_candidate_revenue","gslot_candidate_evidence"],relationCleanup=[];
    const persisted=array(await SlotStore.select("gslot_candidates","select=id,source_ref,source_payload&id=eq."+encodeURIComponent(candidateId)+"&limit=1"))[0];
    if(persisted&&(!heldCandidateMatchesScope(persisted,scope)||text(persisted.source_ref)!==PRODUCT_SOURCE_REF))
      throw Object.assign(new Error("product_delete_market_or_owner_mismatch"),{statusCode:409});
    const existingAssignments=array(await SlotStore.select("gslot_slot_assignments","select=id&candidate_id=eq."+encodeURIComponent(candidateId)+"&limit=1"));
    const front=plain(plain(persisted&&persisted.source_payload).frontPublication);
    if(existingAssignments.length||["queued","publish_requested","published","matched","active","unpublish_requested","unpublish_failed"].includes(lower(front.status)))
      throw Object.assign(new Error("assigned_product_requires_section_management_before_deletion"),{statusCode:409});
    for(const table of relationTables){try{const removed=await SlotStore.remove(table,"candidate_id=eq."+encodeURIComponent(candidateId));relationCleanup.push({table,ok:true,count:array(removed).length});}catch(error){relationCleanup.push({table,ok:false,error:text(error&&error.message)||"delete_failed"});}}
    const relationFailures=relationCleanup.filter((item)=>item&&item.ok!==true);
    if(relationFailures.length){const cleanupError=new Error("상품 후보 관계 원장 삭제를 완료하지 못했습니다. 후보 삭제를 중단했습니다.");cleanupError.statusCode=409;cleanupError.code="candidate_relation_cleanup_failed";cleanupError.relationCleanup=relationCleanup;throw cleanupError;}
    try{await SlotStore.remove("gslot_candidates","id=eq."+encodeURIComponent(candidateId));}catch(error){const deleteError=new Error("상품 후보 원장 삭제를 완료하지 못했습니다. 다시 시도해 주세요.");deleteError.statusCode=409;deleteError.code="candidate_delete_failed";deleteError.cause=text(error&&error.message)||"delete_failed";throw deleteError;}
    const currentIdentity=ProductRanking.productIdentity(current);
    job.products=array(job.products).filter((row,position)=>position!==index&&ProductRanking.productIdentity(row)!==currentIdentity);
    job.rawProducts=array(job.rawProducts).filter((row)=>text(row&&row.id)!==id&&ProductRanking.productIdentity(row)!==currentIdentity);
    job.trace=array(job.trace).concat([{at:now,source:"product-management-control",status:"dismiss",productId:id,candidateId,rediscoveryAllowed:true,publicPublication:false,actor:text(actorId)||"administrator"}]).slice(-240);
    await saveProductJob(job,actorId);
    const result=publicProductJob(job);result.actionResult={productId:id,candidateId,decision:"dismiss",effectiveDecision:"deleted",deleted:true,rediscoveryAllowed:true,relationCleanup,publicPublication:false,paymentExecution:false};return result;
  }
  if (decision === "affiliate_settlement") {
    const current = plain(job.products[index]), now = iso(), settlement = normalizeAffiliateSettlement(input && input.affiliateSettlement, { existing: current.affiliateSettlement, validate: true, operatorApproved: true, administratorSelected: true, actorId });
    const next = Object.assign({}, current, evaluated, { affiliateSettlement: settlement, affiliateStage: settlement.stage, affiliateSettlementUpdatedAt: now, affiliateSettlementUpdatedBy: text(actorId) || "administrator", publicPublication: false, automaticImport: false });
    job.products[index] = next;
    const queueSync = await syncProductCandidateQueue(actorId, scope, next, lower(next.slotDecision || "undecided"));
    job.version = VERSION; job.rankingVersion = ProductRanking.VERSION;
    job.trace = array(job.trace).concat([{ at: now, source: "affiliate-settlement-control", status: settlement.stage, productId: id, settlementReady: settlement.settlementReady, administratorPriority: true, settlementExecution: false, publicPublication: false }]).slice(-240);
    await saveProductJob(job, actorId);
    const result = publicProductJob(job); result.candidateQueue = queueSync; result.actionResult = { productId: id, decision, affiliateSettlement: settlement, administratorRevenuePriority: true, publicPublication: false, paymentExecution: false, settlementExecution: false }; return result;
  }
  let approvedPlacement = null;
  if (decision === "slot_candidate") {
    const privateReview = productPrivateReviewAssessment(evaluated), manualReview = manualPrivatePlacementAssessment(evaluated);
    if (!privateReview.eligible && !manualReview.eligible) { const error = new Error("비공개 섹션 후보로 지정할 수 없는 상품입니다. 보완 사항: " + (manualReview.reason || privateReview.reason)); error.statusCode = 409; throw error; }
    const requestedKey = text(input && input.placementKey);
    if (requestedKey && !validProductSectionKey(requestedKey)) { const error = new Error("20개 관리 섹션 중 하나를 선택해 주세요."); error.statusCode = 400; throw error; }
    const eligibleAssignments = array(evaluated.sectionAssignments).concat(privateReviewFallbackAssignments(evaluated)).filter((row) => row && (row.approvalEligible === true || row.reviewEligible === true));
    const fallbackKey = productPlacementKey(evaluated.approvedPlacement || evaluated.primaryPlacement || eligibleAssignments[0]);
    const selectedKey = requestedKey || fallbackKey;
    if (!selectedKey) { const error = new Error("선택 가능한 배치 섹션이 없습니다. 23개 섹션 드롭다운에서 대상을 지정해 주세요."); error.statusCode = 409; throw error; }
    const split = splitProductSectionKey(selectedKey), selectedAssignment = eligibleAssignments.find((row) => productPlacementKey(row) === selectedKey);
    const placementWarnings = Array.from(new Set(array(privateReview.warnings).concat(array(manualReview.warnings)).concat(privateReview.eligible ? [] : [privateReview.reason]).filter(Boolean)));
    approvedPlacement = Object.assign({}, selectedAssignment || {
      page: split.page, sectionKey: split.sectionKey, section: split.sectionKey, score: 0, reason: "administrator_private_section_override", role: "administrator_selected_private_placement", evidenceGaps: [], proposalOnly: false
    }, {
      key: selectedKey, page: split.page, sectionKey: split.sectionKey, section: split.sectionKey, country: scope.country, region: scope.region,
      approvalEligible: privateReview.eligible === true && selectedAssignment && selectedAssignment.approvalEligible === true, reviewEligible: true, privateReviewOnly: privateReview.eligible !== true || placementWarnings.length > 0,
      evidenceGaps: placementWarnings, privatePlacementWarnings: placementWarnings, publicReleaseEvidencePending: privateReview.eligible !== true || placementWarnings.length > 0,
      localOnly: true, crossCountryFallback: false, proposalOnly: false, publicPublication: false
    });
    const currentIdentity = ProductRanking.productIdentity(job.products[index]);
    const occupied = array(job.products).filter((row) => lower(row && row.slotDecision) === "slot_candidate" && ProductRanking.productIdentity(row) !== currentIdentity && productPlacementKey(row && (row.approvedPlacement || row.selectedPlacement || row.primaryPlacement)) === selectedKey).length;
    if (occupied >= PRODUCT_SECTION_CAPACITY) { const error = new Error("선택 섹션은 후보·예비 정원 400개로 가득 찼습니다. AI 랭킹 상위 200 정리 또는 수동 목록 제거 후 다시 지정해 주세요."); error.statusCode = 409; throw error; }
  }
  const effectiveDecision = decision === "ai_reclassify" ? "undecided" : (decision === "remove_from_list" ? "removed" : decision), current = plain(job.products[index]), now = iso();
  const preservedSettlement = normalizeAffiliateSettlement(current.affiliateSettlement || evaluated.affiliateSettlement, { existing: current.affiliateSettlement || evaluated.affiliateSettlement });
  const next = Object.assign({}, current, evaluated, { affiliateSettlement: preservedSettlement, affiliateStage: preservedSettlement.stage,
    slotDecision: effectiveDecision,
    decisionAt: now,
    decisionBy: text(actorId) || "administrator",
    decisionSource: decision === "ai_reclassify" ? "ai_reclassification_allowed" : "administrator",
    publicPublication: false,
    automaticImport: false,
    managementControl: Object.assign({}, plain(current.managementControl), decision === "ai_reclassify" ? {
      schema: "igdc-product-management-control.v1", source: "ai_reclassification_allowed", administratorLocked: false, aiReclassificationAllowed: true, publicPublication: false, productImport: false, checkout: false, paymentExecution: false, updatedAt: now, updatedBy: text(actorId) || "administrator"
    } : {
      schema: "igdc-product-management-control.v1", source: "administrator", administratorLocked: true, aiReclassificationAllowed: false, publicPublication: false, productImport: false, checkout: false, paymentExecution: false, updatedAt: now, updatedBy: text(actorId) || "administrator"
    })
  });
  if (effectiveDecision === "slot_candidate") {
    next.approvedPlacement = Object.assign({}, approvedPlacement, { key: productPlacementKey(approvedPlacement), administratorSelected: true, aiSelected: false, proposalOnly: false, publicPublication: false, selectedAt: now, selectedBy: text(actorId) || "administrator" });
    next.queueControl = Object.assign({}, plain(next.queueControl), { hiddenFromCountryQueue:false, permanentExcluded:false, action:"section_selected", restoredAt:now, restoredBy:text(actorId)||"administrator" });
  } else {
    delete next.approvedPlacement; delete next.selectedPlacement;
    if (decision === "remove_from_list") {
      next.queueControl = Object.assign({}, plain(next.queueControl), { schema:"igdc-private-product-queue-control.v1", action:"remove_from_list", hiddenFromCountryQueue:true, permanentExcluded:false, rediscoveryAllowed:true, decidedAt:now, decidedBy:text(actorId)||"administrator" });
      next.review = Object.assign({}, plain(next.review), { state:"removed_from_list", decidedAt:now, decidedBy:text(actorId)||"administrator" });
    } else if (decision === "undecided" || decision === "ai_reclassify") {
      next.queueControl = Object.assign({}, plain(next.queueControl), { hiddenFromCountryQueue:false, permanentExcluded:false, action:"restored", restoredAt:now, restoredBy:text(actorId)||"administrator" });
    }
  }
  let assignmentCleanup={ok:true,count:0};
  if (effectiveDecision !== "slot_candidate") {
    const candidateId=productCandidateId(scope,next);
    try { const removed=await SlotStore.remove("gslot_slot_assignments","candidate_id=eq."+encodeURIComponent(candidateId)); assignmentCleanup={ok:true,count:array(removed).length}; }
    catch (error) { assignmentCleanup={ok:false,error:text(error&&error.message)||"assignment_release_failed"}; }
    next.frontPublication = Object.assign({}, plain(next.frontPublication), { operation:"unmatch", status:"deferred_section_release", queued:false, persisted:true, pendingBuild:true, publicSnapshotConfirmed:false, buildVerificationRequired:true, deferredBuild:true, requestedAt:now, requestedBy:text(actorId)||"administrator" });
  }
  job.products[index] = next;
  const savedProduct = job.products[index], queueSync = await syncProductCandidateQueue(actorId, scope, savedProduct, effectiveDecision, {administratorExplicit:true});
  job.version = VERSION; job.rankingVersion = ProductRanking.VERSION;
  job.trace = array(job.trace).concat([{ at: now, source: "product-management-control", status: decision, productId: id, placementKey: effectiveDecision === "slot_candidate" ? productPlacementKey(next.approvedPlacement) : null, administratorPriority: decision !== "ai_reclassify", publicPublication: false }]).slice(-240);
  await saveProductJob(job, actorId);
  const result = publicProductJob(job);
  result.candidateQueue = queueSync;
  result.actionResult = { productId: id, decision, effectiveDecision, placement: effectiveDecision === "slot_candidate" ? plain(savedProduct.approvedPlacement) : null, assignmentCleanup, deferredFrontBuild:effectiveDecision !== "slot_candidate", administratorLocked: decision !== "ai_reclassify", publicPublication: false, paymentExecution: false };
  return result;
}


function candidateLedgerPlacementRecord(scope, placementInput, actorId, source) {
  const placement = plain(placementInput), directKey = text(placement.key), key = validProductSectionKey(directKey) ? directKey : productPlacementKey(placement), split = splitProductSectionKey(key), now = iso();
  if (!validProductSectionKey(key)) return null;
  return Object.assign({}, placement, {
    key, page: split.page, section: split.sectionKey, sectionKey: split.sectionKey,
    country: scope.country, region: scope.region, proposalOnly: false, reviewEligible: true,
    administratorSelected: source === "administrator", aiSelected: source !== "administrator",
    publicPublication: false, publicReleaseEvidencePending: true,
    selectedAt: now, selectedBy: text(actorId) || "administrator", selectionSource: source || "candidate_ledger"
  });
}
async function syncCandidateManagementResearchVisibility(actorId, scope, candidateId, decision) {
  try {
    const job = await loadProductResearchJob(scope);
    if (!job || job.schema !== PRODUCT_JOB_SCHEMA) return { ok:true, skipped:true, reason:"product_research_job_missing" };
    const rows = array(job.products).concat(array(job.rawProducts));
    const matched = rows.filter((row) => productCandidateId(scope,row) === candidateId);
    const identities = Array.from(new Set(matched.map((row) => ProductRanking.productIdentity(row) || text(row&&row.id) || productUrl(row)).filter(Boolean)));
    // Chunked research jobs do not populate job.products/job.rawProducts.
    // The prior implementation returned research_identity_not_found for EVERY
    // HOLD/REJECT/deletion on a chunked cycle, leaving the latest list unchanged
    // even after the durable management candidate had been updated.
    if (!identities.length) {
      const saved=array(await SlotStore.select("gslot_candidates",
        "select=id,official_url,source_ref,source_payload&id=eq."+encodeURIComponent(candidateId)+"&limit=1"))[0];
      if (saved && text(saved.source_ref)===PRODUCT_SOURCE_REF) {
        const payload=plain(saved.source_payload),supplier=plain(payload.supplier);
        const stored=text(payload.researchIdentity);
        if(stored)identities.push(stored);
        else {
          // Older candidates have no stored identity. Rebuild it from exactly
          // the product detail URL/title/supplier saved at queue admission.
          // Avoid treating a seller homepage as a valid product identity.
          const detail=safeUrl(first(payload.externalProductUrl,payload.productUrl,saved.official_url));
          if(detail){
            const fallback=ProductRanking.productIdentity({
              productUrl:detail,productName:first(payload.sourceTitle,payload.title),
              supplierSiteUrl:first(supplier.officialUrl,detail),
              supplierName:supplier.name,imageUrl:first(payload.image,payload.thumb),
              productSku:payload.productSku
            });
            if(fallback)identities.push(fallback);
          }
        }
      }
    }
    if (!identities.length) return { ok:true, skipped:true, reason:"research_identity_not_found" };
    const runtime = await productRuntimeRule(scope), permanent = new Set(array(runtime.permanentExcludedIdentities).map(text).filter(Boolean)), researchExcluded = new Set(array(runtime.researchExcludedIdentities).map(text).filter(Boolean)), deleted = new Set(array(runtime.latestResearchDeletedIdentities).map(text).filter(Boolean));
    if (decision === "purge") {
      identities.forEach((identity) => { permanent.add(identity); researchExcluded.add(identity); deleted.add(identity); });
    } else if (decision === "reject") {
      // Reversible research exclusion, separate from URL/domain permanent blocking.
      identities.forEach((identity) => { researchExcluded.add(identity); deleted.add(identity); });
    } else if (decision === "hold") {
      identities.forEach((identity) => deleted.add(identity));
    } else if (["dismiss","remove_from_list","removed"].includes(decision)) {
      // An explicit delete with rediscovery allowed must also clear any prior
      // permanent/research suppression left by a previous PURGE/REJECT action.
      identities.forEach((identity) => { permanent.delete(identity); researchExcluded.delete(identity); deleted.add(identity); });
    } else if (decision === "undecided" || decision === "restore" || decision === "ai_reclassify") {
      identities.forEach((identity) => { permanent.delete(identity); researchExcluded.delete(identity); deleted.delete(identity); });
    }
    await saveProductRuntime(scope,actorId,{jobId:text(runtime.jobId)||text(job.jobId)||null,permanentExcludedIdentities:Array.from(permanent).slice(0,PRODUCT_PORTFOLIO_LIMIT),researchExcludedIdentities:Array.from(researchExcluded).slice(0,PRODUCT_PORTFOLIO_LIMIT),latestResearchDeletedIdentities:Array.from(deleted).slice(0,PRODUCT_PORTFOLIO_LIMIT)});
    return { ok:true, identities, permanentExcluded:decision === "purge", researchExcluded:decision === "reject" || decision === "purge" };
  } catch (error) {
    return { ok:false, error:text(error&&error.message||error)||"research_visibility_sync_failed" };
  }
}
async function syncCandidateManagementResearchVisibilityByInput(actorId, input, candidateId, decision) {
  return syncCandidateManagementResearchVisibility(actorId,researchScope(input),text(candidateId),lower(decision));
}
async function productCandidateLedgerAction(actorId, input) {
  const scope = researchScope(input), candidateId = text(input && (input.candidateId || input.productId)), decision = lower(input && input.decision);
  if (!candidateId) { const error = new Error("관리할 상품 후보를 선택하세요."); error.statusCode = 400; throw error; }
  const rows = await frontSyncSelectCandidates([candidateId]), row = plain(rows[0]);
  if (!Object.keys(row).length || text(row.source_ref) !== PRODUCT_SOURCE_REF) { const error = new Error("선택 상품 후보 원장을 찾을 수 없습니다."); error.statusCode = 404; throw error; }
  if (!heldCandidateMatchesScope(row,scope)) { const error = new Error("선택 상품이 현재 관리 국가·지역 원장에 속하지 않습니다."); error.statusCode=403; throw error; }
  const payload = Object.assign({}, plain(row.source_payload)), now = iso(), actor = text(actorId) || "administrator";
  const priorPlacement = plain(payload.approvedPlacement || payload.selectedPlacement || payload.placement), priorStructuredKey = productPlacementKey(priorPlacement), priorLegacyKey = text(payload.page) && text(payload.section) ? text(payload.page) + "|" + text(payload.section) : "", priorKey = validProductSectionKey(priorStructuredKey) ? priorStructuredKey : (validProductSectionKey(priorLegacyKey) ? priorLegacyKey : "");
  let status = text(row.status) || "approval_pending", placement = null, effectiveDecision = decision, releaseAssignment = false;
  if (decision === "slot_candidate") {
    const key = text(input && input.placementKey), sourcePlacement = array(payload.proposedPlacements).find((item) => productPlacementKey(item) === key) || { key };
    placement = candidateLedgerPlacementRecord(scope, sourcePlacement, actor, "administrator");
    if (!placement) { const error = new Error("지정할 23개 섹션을 확인하세요."); error.statusCode = 400; throw error; }
    payload.slotDecision = "slot_candidate"; payload.approvedPlacement = placement; payload.placement = placement; payload.page = placement.page; payload.channel = placement.page; payload.section = placement.sectionKey; payload.psom_key = placement.sectionKey; status = checkedCandidateStatus(row);
    payload.queueControl = Object.assign({}, plain(payload.queueControl), { hiddenFromCountryQueue:false, permanentExcluded:false, action:"section_selected", restoredAt:now, restoredBy:actor });
    payload.managementControl = Object.assign({}, plain(payload.managementControl), { schema: "igdc-product-management-control.v1", source: "administrator", administratorLocked: true, aiReclassificationAllowed: false, decidedAt: now, decidedBy: actor });
  } else if (decision === "undecided" || decision === "ai_reclassify") {
    payload.slotDecision = "undecided"; delete payload.approvedPlacement; delete payload.selectedPlacement; delete payload.placement; status = checkedCandidateStatus(row); releaseAssignment = true;
    payload.queueControl = Object.assign({}, plain(payload.queueControl), { hiddenFromCountryQueue:false, permanentExcluded:false, action:"restored", restoredAt:now, restoredBy:actor });
    payload.managementControl = Object.assign({}, plain(payload.managementControl), { schema: "igdc-product-management-control.v1", source: decision === "ai_reclassify" ? "administrator_ai_reclassify" : "administrator", administratorLocked: decision !== "ai_reclassify", aiReclassificationAllowed: decision === "ai_reclassify", decidedAt: now, decidedBy: actor });
    effectiveDecision = "undecided";
  } else if (decision === "hold") {
    payload.slotDecision = "hold"; status = checkedCandidateStatus(row); releaseAssignment = true;
    payload.queueControl = Object.assign({}, plain(payload.queueControl), { schema:"igdc-private-product-queue-control.v1", action:"hold", hiddenFromCountryQueue:true, permanentExcluded:false, decidedAt:now, decidedBy:actor });
    payload.managementControl = Object.assign({}, plain(payload.managementControl), { schema: "igdc-product-management-control.v1", source: "administrator", administratorLocked: true, aiReclassificationAllowed: false, decidedAt: now, decidedBy: actor });
  } else if (decision === "remove_from_list") {
    payload.slotDecision = "removed"; status = checkedCandidateStatus(row); releaseAssignment = true; effectiveDecision = "removed";
    payload.queueControl = Object.assign({}, plain(payload.queueControl), { schema:"igdc-private-product-queue-control.v1", action:"remove_from_list", hiddenFromCountryQueue:true, permanentExcluded:false, rediscoveryAllowed:true, decidedAt:now, decidedBy:actor });
    payload.managementControl = Object.assign({}, plain(payload.managementControl), { schema: "igdc-product-management-control.v1", source: "administrator_list_cleanup", administratorLocked: true, aiReclassificationAllowed: false, decidedAt: now, decidedBy: actor });
  } else if (decision === "reject" || decision === "purge") {
    payload.slotDecision = decision; status = checkedCandidateStatus(row); releaseAssignment = true;
    payload.queueControl = Object.assign({}, plain(payload.queueControl), { schema:"igdc-private-product-queue-control.v1", action:decision, hiddenFromCountryQueue:true, permanentExcluded:decision==="purge", rediscoveryAllowed:decision!=="purge", decidedAt:now, decidedBy:actor });
    payload.managementControl = Object.assign({}, plain(payload.managementControl), { schema: "igdc-product-management-control.v1", source: "administrator", administratorLocked: true, aiReclassificationAllowed: false, decidedAt: now, decidedBy: actor });
  } else if (decision === "affiliate_settlement") {
    payload.affiliateSettlement = normalizeAffiliateSettlement(input && input.affiliateSettlement, { existing: payload.affiliateSettlement }); effectiveDecision = lower(payload.slotDecision || "undecided");
  } else { const error = new Error("지원하지 않는 상품 후보 관리 작업입니다."); error.statusCode = 400; throw error; }

  let assignmentCleanup={ok:true,count:0,deferred:false};
  if (releaseAssignment) {
    let assignmentRows=[];
    try{assignmentRows=array(await frontSyncSelectByCandidate("gslot_slot_assignments","id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,updated_at",[candidateId]));}
    catch(assignmentReadError){const error=new Error("상품 배치 관계 조회 실패 · 상태 변경 중단: "+text(assignmentReadError&&assignmentReadError.message));error.statusCode=503;throw error;}
    const scopedAssignments=assignmentRows.filter((assignment)=>normalizeCountry(assignment&&assignment.country_code)===scope.country&&frontSyncExpectedRegion(assignment,scope.country)===scope.region);
    const liveAssignment=scopedAssignments.find((assignment)=>["queued","publish_requested","published","matched","active"].includes(lower(assignment&&assignment.publication_status)))||null;
    const priorAssignment=liveAssignment||scopedAssignments[0]||null;
    const priorFrontStatus=lower(plain(payload.frontPublication).status);
    if(liveAssignment||["queued","publish_requested","published","matched","active","unpublish_requested"].includes(priorFrontStatus)){
      const error=new Error("프론트 공개 또는 공개 해제 대기 상품입니다. Front Match 공개 해제 완료 후 배치·삭제할 수 있습니다.");error.statusCode=409;throw error;
    }
    const assignmentKey=priorAssignment&&validProductSectionKey(text(priorAssignment.hub_key)+"|"+text(priorAssignment.slot_key))?text(priorAssignment.hub_key)+"|"+text(priorAssignment.slot_key):"";
    const effectivePriorKey=validProductSectionKey(priorKey)?priorKey:assignmentKey;
    const priorSplit = validProductSectionKey(effectivePriorKey) ? splitProductSectionKey(effectivePriorKey) : null;
    if (priorSplit) payload.previousApprovedPlacement = Object.assign({}, priorPlacement, { key:effectivePriorKey, page:priorSplit.page, section:priorSplit.sectionKey, sectionKey:priorSplit.sectionKey, country:scope.country, region:scope.region, assignmentId:text(priorAssignment&&priorAssignment.id)||null, removedAt:now, removedReason:"administrator_section_release" });
    delete payload.approvedPlacement; delete payload.selectedPlacement; delete payload.placement; delete payload.page; delete payload.channel; delete payload.section; delete payload.psom_key; delete payload.slot;
    const existingFront=plain(payload.frontPublication),frontWasActive=!!liveAssignment||["queued","publish_requested","published","matched","active"].includes(lower(existingFront.status));
    payload.frontPublication = Object.assign({}, existingFront, frontWasActive ? { schema:"igdc-product-front-publication-control.v4", candidateId, operation:"unmatch", status:"unpublish_requested", queued:false, persisted:true, pendingBuild:true, publicSnapshotConfirmed:false, buildVerificationRequired:true, deferredBuild:true, reason:"administrator_section_release", page:priorSplit&&priorSplit.page||text(existingFront.page)||null, section:priorSplit&&priorSplit.sectionKey||text(existingFront.section)||null, sectionKey:priorSplit&&priorSplit.sectionKey||text(existingFront.sectionKey)||null, country:scope.country, region:scope.region, assignmentId:text(priorAssignment&&priorAssignment.id)||text(existingFront.assignmentId)||null, requestedAt:now, requestedBy:actor } : { schema:"igdc-product-front-publication-control.v4", candidateId, operation:"unmatch", status:"unmatched", queued:false, persisted:true, pendingBuild:false, publicSnapshotConfirmed:false, buildVerificationRequired:false, deferredBuild:false, reason:"administrator_section_release", requestedAt:now, requestedBy:actor });
    let removed=0,removeFailed=[];
    for(const assignment of scopedAssignments){
      if(!text(assignment&&assignment.id))continue;
      try{await SlotStore.remove("gslot_slot_assignments","id=eq."+encodeURIComponent(text(assignment.id)));removed+=1;}
      catch(error){removeFailed.push({id:text(assignment.id),error:text(error&&error.message)||"assignment_remove_failed"});}
    }
    if(removeFailed.length){const error=new Error("섹션 배치 관계 삭제 실패 · 후보 상태 변경 중단: "+removeFailed.map(x=>x.id).join(","));error.statusCode=503;throw error;}
    const remainingRelations=array(await frontSyncSelectByCandidate("gslot_slot_assignments","id,candidate_id,country_code,region_code",[candidateId]))
      .filter((assignment)=>normalizeCountry(assignment&&assignment.country_code)===scope.country&&frontSyncExpectedRegion(assignment,scope.country)===scope.region);
    if(remainingRelations.length){const error=new Error("섹션 배치 관계가 남아 있어 상품 이동·삭제를 중단했습니다.");error.statusCode=409;throw error;}
    assignmentCleanup={ok:true,count:removed,failed:0,failures:[],deferredFrontBuild:false};
  }
  payload.decisionAt = now; payload.decisionBy = actor; payload.decisionSource = "candidate_ledger_control"; payload.publicPublication = false; payload.automaticImport = false;
  if (decision !== "affiliate_settlement") payload.review = Object.assign({}, plain(payload.review), { state: decision === "remove_from_list" ? "removed_from_list" : (effectiveDecision === "slot_candidate" ? "pending" : effectiveDecision), decidedAt: now, decidedBy: actor });
  status=checkedCandidateStatus(row);
  await SlotStore.update("gslot_candidates", "id=eq." + encodeURIComponent(candidateId), { status, source_payload: payload, updated_at: now });
  const written=array(await frontSyncSelectCandidates([candidateId])).find((item)=>text(item&&item.id)===candidateId);
  if(!written||!heldCandidateMatchesScope(written,scope)||lower(written.status)!==lower(status)||lower(plain(written.source_payload).slotDecision)!==lower(payload.slotDecision)){
    const error=new Error("상품 후보 저장 후 상태 재조회 불일치");error.statusCode=503;throw error;
  }
  const researchVisibility = await syncCandidateManagementResearchVisibility(actorId,scope,candidateId,effectiveDecision);
  return { ok: true, candidateLedger: true, candidateId, actionResult: { candidateId, decision, effectiveDecision, placement, status, assignmentCleanup, researchVisibility, deferredFrontBuild:assignmentCleanup.deferredFrontBuild===true, publicPublication: false, paymentExecution: false } };
}
async function productCandidateLedgerBulkAction(actorId, input) {
  const scope = researchScope(input), ids = Array.from(new Set(array(input && (input.candidateIds || input.productIds)).map(text).filter(Boolean))).slice(0, 3000), decision = lower(input && input.decision), placementKey = text(input && input.placementKey);
  if (!ids.length) { const error = new Error("관리할 상품 후보를 선택하세요."); error.statusCode = 400; throw error; }
  const results = [], failures = [];
  // Persist each exact administrator decision without reloading the whole product
  // board between items. The browser refreshes the candidate ledger only once at
  // the end, so multi-select manual placement/hold/reject cannot lose its remaining
  // selection after the first successful item.
  for (let offset = 0; offset < ids.length; offset += 6) {
    const batch = ids.slice(offset, offset + 6);
    const settled = await Promise.allSettled(batch.map((candidateId) => productCandidateLedgerAction(actorId, { countryCode:scope.country, subdivisionCode:scope.region, candidateId, decision, placementKey })));
    settled.forEach((entry, index) => {
      const candidateId = batch[index];
      if (entry.status === "fulfilled") results.push(entry.value.actionResult || { candidateId, decision, ok:true });
      else failures.push({ candidateId, error:text(entry.reason && entry.reason.message || entry.reason) });
    });
  }
  return { ok:true, complete:failures.length===0, candidateLedger:true, requested:ids.length, processed:results.length, failed:failures.length, decision, placementKey:placementKey||null, results, failures, publicPublication:false, paymentExecution:false };
}

function candidateRuntimeManualLock(payloadInput) {
  const payload = plain(payloadInput), control = plain(payload.managementControl), placement = plain(payload.approvedPlacement || payload.placement), source = lower(control.source || payload.decisionSource);
  return control.administratorLocked === true || control.aiReclassificationAllowed === false || source === "administrator" || (placement.administratorSelected === true && placement.aiSelected !== true);
}
function candidateRuntimeProduct(rowInput, scope) {
  const row = plain(rowInput), payload = plain(row.source_payload), adminRecord = ProductPipeline.administratorProductRecord(row), card = plain(adminRecord.productCard), supplier = plain(payload.supplier), placement = plain(adminRecord.placement);
  const url = safeUrl(adminRecord.productUrl);
  if (!url) return null;
  const image = safeUrl(adminRecord.imageUrl);
  return Object.assign({}, payload, {
    candidateId: text(row.id), id: first(payload.originalProductId, row.id), productIdentity: first(payload.productIdentity, row.id), candidateRegisteredAt: first(payload.candidateRegisteredAt, payload.createdAt, row.created_at),
    productName: first(adminRecord.title, payload.title, row.title, card.title), title: first(adminRecord.title, payload.title, row.title, card.title), sourceTitle: first(payload.sourceTitle, card.sourceTitle),
    productUrl: url, url, imageUrl: image, imageOriginalUrl: image, price: first(payload.price, card.price), priceCurrency: first(payload.priceCurrency, card.priceCurrency), availability: first(payload.availability, card.availability),
    supplierId: first(supplier.id, payload.supplierId), supplierName: first(adminRecord.supplierName, supplier.name, payload.supplierName, card.supplierName), supplierSiteUrl: first(adminRecord.supplierUrl, supplier.officialUrl, payload.supplierSiteUrl, card.supplierUrl), supplierType: first(supplier.type, payload.supplierType), supplierTrustScore: Number(first(supplier.trustScore, payload.supplierTrustScore)) || 0, supplierEvidenceReady: supplier.evidenceReady === true || payload.supplierEvidenceReady === true,
    productCategory: first(plain(payload.productRanking).category, payload.productCategory), productCategoryTags: array(plain(payload.productRanking).categoryTags).concat(array(payload.productCategoryTags)),
    sectionAssignments: array(payload.proposedPlacements).map((item) => Object.assign({}, plain(item), { sectionKey: text(item && (item.sectionKey || item.section)) })),
    approvedPlacement: Object.keys(placement).length ? placement : null, primaryPlacement: Object.keys(placement).length ? placement : null,
    slotDecision: text(payload.slotDecision) || (["approved","revenue_ready","enrollable"].includes(lower(row.status)) ? "slot_candidate" : "undecided"),
    inspectionComplete: payload.inspectionComplete === true, productPageLive: payload.productPageLive !== false, sameSupplierSite: payload.sameSupplierSite !== false,
    researchStatus: first(payload.researchStatus, plain(payload.researchReadiness).stage, "research_review_ready"), publicPublication: false, automaticImport: false
  });
}
function candidateRuntimePriorLiveProof(payloadInput, productInput) {
  const payload = plain(payloadInput), readiness = plain(payload.researchReadiness), card = plain(readiness.productCard), product = plain(productInput);
  const priorUrl = safeUrl(first(card.checkoutUrl, card.productUrl, payload.externalProductUrl, payload.productUrl, payload.url));
  const currentUrl = safeUrl(productUrl(product));
  const priorImage = safeUrl(first(card.image, card.imageUrl, payload.image, payload.imageUrl, payload.thumb));
  const verifiedAt = first(card.lastVerifiedAt, readiness.lastVerifiedAt, payload.inspectedAt);
  const stamp = Date.parse(verifiedAt), maxAge = 30 * 86400000, now = Date.now();
  let sameProduct = false;
  try { sameProduct = !!priorUrl && !!currentUrl && ProductRanking.canonicalProductUrl(priorUrl) === ProductRanking.canonicalProductUrl(currentUrl); } catch (_error) { sameProduct = priorUrl === currentUrl; }
  const fresh = Number.isFinite(stamp) && stamp <= now + 300000 && stamp >= now - maxAge;
  return { ok:!!(fresh && sameProduct && priorImage && ProductRanking.isSpecificProductUrl(priorUrl)), verifiedAt:verifiedAt||null, productUrl:priorUrl||null, imageUrl:priorImage||null };
}
function candidateRuntimeFreshValidation(payloadInput, productInput, maxAgeMinutesInput) {
  const payload = plain(payloadInput), product = plain(productInput), runtime = plain(payload.runtimeValidation), readiness = plain(payload.researchReadiness), card = plain(readiness.productCard);
  const maxAgeMinutes = Math.max(5, Math.min(1440, Number(maxAgeMinutesInput) || 720));
  const verifiedAt = first(runtime.checkedAt, readiness.lastVerifiedAt, card.lastVerifiedAt, payload.inspectedAt, payload.updatedAt);
  const stamp = Date.parse(verifiedAt), now = Date.now(), fresh = Number.isFinite(stamp) && stamp <= now + 300000 && stamp >= now - maxAgeMinutes * 60000;
  const health = candidateRuntimeHealth(product);
  const specific = ProductRanking.isSpecificProductUrl(productUrl(product));
  const image = !!productImageUrl(product);
  return { ok:!!(fresh && health.live && specific && image && product.inspectionComplete === true && product.sameSupplierSite !== false), verifiedAt:verifiedAt||null, ageMinutes:Number.isFinite(stamp)?Math.max(0,Math.round((now-stamp)/60000)):null };
}
function candidateRuntimeHealth(productInput) {
  const product = plain(productInput), status = lower(product.researchStatus), risk = plain(product.riskAssessment), reasons = [];
  const hardDeadStatuses = new Set(["http_404","http_410","invalid_product_url","product_page_explicit_invalid_message","product_page_redirected_to_seller_home"]);
  const inconclusiveStatuses = new Set(["http_401","http_403","http_408","http_409","http_425","http_429","http_500","http_502","http_503","http_504","page_too_large","non_html","blocked","unavailable","inspection_error","timeout","aborterror","fetch_failed"]);
  // Anti-bot / transient gateway responses must NOT be promoted to a hard
  // product deletion even if their HTML contains no product title or image.
  if (product.inspectionDeferred === true || status === "inspection_deferred" || AdminPlacementGuard.isTemporaryAccessFailure(status)) {
    return { ok:false, live:false, dead:false, inconclusive:true, state:"inconclusive", reasons:["temporary_supplier_access_failure",status] };
  }
  const productTitle = lower(first(product.productName, product.title, product.sourceTitle));
  const navigationTitle = /^(?:aside(?:_?menu)?|sidebar|side_?menu|navigation|nav_?menu|header|footer|recommend(?:ed)?_?item(?:_?\d+)?|product_?item(?:_?\d+)?)(?:_|\b)/.test(productTitle.replace(/\s+/g,"_"));
  let hardDead = hardDeadStatuses.has(status), inconclusive = false;
  if (!productTitle || navigationTitle) { reasons.push(navigationTitle ? "non_product_navigation_title" : "product_title_missing"); hardDead = true; }
  if (!ProductRanking.isSpecificProductUrl(productUrl(product))) { reasons.push("specific_product_url_missing"); hardDead = true; }
  if (!productImageUrl(product)) { reasons.push("actual_product_image_missing"); hardDead = true; }
  if (product.sameSupplierSite === false) { reasons.push("supplier_product_domain_mismatch"); hardDead = true; }
  if (risk.explicitUnavailable === true) { reasons.push("explicit_product_unavailable"); hardDead = true; }
  // Stock rejection requires an explicit inspected availability value, not a
  // vague seller snippet, price change, or a temporary 403/429 response.
  const availability=lower(product.availability);
  if(product.inspectionComplete===true && /(?:out\s*of\s*stock|sold\s*out|discontinued|품절|단종|agotado|épuisé|ausverkauft|esgotado)/i.test(availability)) {
    reasons.push("explicit_out_of_stock");hardDead=true;
  }
  if (product.productPageLive !== true) {
    reasons.push(status || "product_page_unavailable");
    if (!hardDead) inconclusive = inconclusiveStatuses.has(status) || /^http_5\d\d$/.test(status) || /^http_4\d\d$/.test(status);
    if (!hardDead && !inconclusive) hardDead = true;
  }
  if (hardDeadStatuses.has(status)) reasons.push(status);
  const state = hardDead ? "dead" : (inconclusive ? "inconclusive" : "live");
  return { ok:state === "live", live:state === "live", dead:state === "dead", inconclusive:state === "inconclusive", state, reasons:Array.from(new Set(reasons.filter(Boolean))) };
}
function candidateRuntimeDraftPolicyOptions(productInput, categoryInput, tourProfileInput) {
  const product = plain(productInput), category = plain(categoryInput), tourProfile = plain(tourProfileInput);
  const primary = text(category.primary), options = [], assessment = productPrivateReviewAssessment(product);
  const warnings = array(assessment.warnings).concat(assessment.reason && assessment.eligible !== true ? [assessment.reason] : []);
  const add = (key, score, reason, role) => {
    if (!validProductSectionKey(key) || options.some((row) => row.key === key)) return;
    const split = splitProductSectionKey(key);
    options.push({
      key, page:split.page, sectionKey:split.sectionKey, section:split.sectionKey,
      score, reason, policyRole:role, requiredEvidence:[], evidenceGaps:Array.from(new Set(warnings.filter(Boolean))),
      valueQualified:true, reviewEligible:true, approvalEligible:false, privateReviewOnly:true,
      provisionalPolicyPlacement:true, publicReleaseEvidencePending:true, proposalOnly:true, publicPublication:false
    });
  };

  // Travel/booking services have one canonical automatic destination: Tour right.
  // This rule intentionally beats load-balancing so hotels, cruises, tickets and
  // tour packages can never drift into Distribution recommendation rails.
  if (primary === "travel_local_services" || tourProfile.service === true) {
    add("tour|tour", 120, "여행·관광·숙박·크루즈·예약 서비스는 투어 우측 전용", "psom_tour_service_only");
    return options;
  }

  const hay = lower([product.productName,product.title,product.sourceTitle,product.description,product.summary,product.supplierName,product.supplierType,product.productUrl].map(text).join(" "));
  const automotiveFit=/(자동차|차량|자동차용품|차량용품|타이어|휠|블랙박스|대시캠|카케어|세차기|카샴푸|차량청소|car\b|vehicle|automotive|tire|wheel|dashcam|car care|car wash)/i.test(hay);
  const footwearOutdoorFit=isFootwearOutdoor(product);
  const outdoorFit=tourProfile.recreationProduct===true||/(아웃도어|등산|트레킹|캠핑|골프|스포츠용품|텐트|침낭|등산화|등산스틱|outdoor|hiking|trekking|camping|golf|sports gear|tent|sleeping bag)/i.test(hay);
  const furnitureFit=/(가구|소파|의자|테이블|책상|수납장|침대|매트리스|침구|조명|인테리어|리빙|furniture|sofa|chair|table|desk|cabinet|bed|mattress|bedding|lighting|interior|living)/i.test(hay);
  const explicitFoodFit=/(식품|식료품|식재료|농산물|수산물|축산물|건강식품|가공식품|즉석식품|간편식|음료|과자|커피|차\b|김치|장류|고추장|된장|간장|젓갈|양념|소스|쌀|잡곡|과일|채소|food|grocery|ingredient|produce|seafood|beverage|snack|coffee|tea\b)/i.test(hay)||primary==="agriculture_fishery_forestry";
  const householdFit=!explicitFoodFit&&(primary==="food_household_essentials"||/(생필품|생활필수|생활용품|화장지|휴지|티슈|물티슈|세제|세정제|청소|위생|주방용품|욕실용품|수납|household|essential|tissue|detergent|cleaning|hygiene|kitchen|bath|storage)/i.test(hay));
  const smallApplianceFit=!furnitureFit&&(primary==="electronics_accessories"||/(소형가전|이어폰|이어버드|헤드폰|스피커|태블릿|웹캠|카메라|짐벌|마이크|스마트워치|프로젝터|선풍기|써큘레이터|가습기|제습기|공기청정기|청소기|전기포트|토스터|블렌더|커피머신|small appliance|earbud|headphone|speaker|tablet|webcam|camera|gimbal|microphone|smartwatch|projector|fan|humidifier|dehumidifier|air purifier|vacuum|kettle|toaster|blender|coffee machine)/i.test(hay));
  const beautyFit=primary==="beauty_personal_care"||/(뷰티|화장품|스킨케어|세럼|앰플|토너|크림|로션|선크림|클렌징|메이크업|립스틱|립틴트|마스크팩|향수|샴푸|beauty|cosmetic|skincare|serum|toner|cream|sunscreen|makeup|lipstick|perfume|shampoo)/i.test(hay);
  const fashionFit=primary==="fashion"||/(패션|의류|옷|자켓|재킷|코트|셔츠|블라우스|원피스|팬츠|청바지|정장|캐주얼|빈티지|신발|가방|밍크|모피|fashion|apparel|clothing|jacket|coat|shirt|dress|pants|jeans|suit|casual|vintage|shoes|bag|mink|fur)/i.test(hay);
  const bookFit=/(도서|책방|서점|책\b|출판|전자책|웹툰|코믹|만화|bookstore|book\b|books\b|publishing|ebook|webtoon|comic)/i.test(hay);
  const healthKnowledgeFit=primary==="baby_family_education"||/(지식|교육|학습|건강|헬스|피트니스|영양제|비타민|웰니스|knowledge|education|learning|health|fitness|supplement|vitamin|wellness)/i.test(hay);
  const premiumBrandFit=/(프리미엄|명품|럭셔리|고급|하이엔드|밍크|모피|디자이너|premium|luxury|high[- ]?end|mink|fur|designer|flagship)/i.test(hay);
  // PSOM Home 6 policy: everyday miscellaneous goods and consumable essentials.
  // The supplier homepage/category title is not product evidence.
  const home6Title=lower([product.productName,product.title,product.sourceTitle,product.summary].map(text).join(" "));
  const home6EverydayFit=!bookFit && !explicitFoodFit && !beautyFit && !fashionFit &&
    !smallApplianceFit && !furnitureFit && !automotiveFit && !outdoorFit &&
    /(생활잡화|일상잡화|잡화|생필품|생활필수품|생활용품|생활소모품|일회용품|화장지|휴지|티슈|물티슈|생리대|기저귀|위생용품|욕실용품|수납용품|수납함|정리함|휴대용품|생활편의|daily\s*goods|everyday\s*(?:goods|essentials)|general\s*merchandise|household\s*(?:goods|essentials|supplies|consumables)|toiletries|tissue|wipes?|diapers?|disposable\s*supplies|organizers?)/i.test(home6Title);
  if (home6EverydayFit) add("home|home_6", 128, "홈 6 잡화·생필품·생활용품 개별 상품", "psom_home6_misc_daily_essentials");

  // Physical outdoor/sports goods are retail products. Only travel/booking services are Tour-exclusive.
  if (automotiveFit || outdoorFit) add("home|home_right_middle", 124, automotiveFit?"자동차 용품 홈 우측 중단":"아웃도어 홈 우측 중단", "psom_home_right_automotive_outdoor");
  if (outdoorFit && !footwearOutdoorFit) add("distribution|distribution-footwear", 112, "유통 신발·아웃도어", "psom_distribution_outdoor");
  if (furnitureFit) { add("home|home_5",116,"홈 5 소형 리빙·가구","psom_home5_living"); add("home|home_right_bottom", 122, "가구·리빙 홈 우측 하단", "psom_home_right_living"); }
  if (bookFit) { add("home|home_right_bottom", 108, "책방·리빙 우측 하단", "psom_home_right_books"); }
  if (healthKnowledgeFit || /(헬스케어|건강식품|영양제|보충제|wellness|healthcare|supplement)/i.test(hay)) add("home|home_right_top", 118, "지식·건강·생활 우측 상단", "psom_home_right_health_knowledge");

  if (footwearOutdoorFit) {
    add("home|home_7",130,"홈 신발·아웃도어","psom_home_footwear");
    add("distribution|distribution-footwear",130,"유통 신발·아웃도어","psom_distribution_footwear");
  } else if (beautyFit) {
    add("home|home_1",124,"홈 1 뷰티 중심","psom_home1_beauty");
    add("distribution|distribution-sponsor",122,"유통 뷰티 전용","psom_distribution_beauty");
    add("distribution|distribution-recommend",108,"뷰티 오늘의 추천","psom_distribution_recommend_beauty");
    add("social|rightPanel",104,"뷰티 소셜 우측 후보","psom_social_beauty");
  } else if (fashionFit) {
    add("home|home_2",122,"홈 2 의류·패션","psom_home2_fashion");
    add("distribution|distribution-special",122,"유통 의류·패션 전용","psom_distribution_fashion");
    add("social|rightPanel",104,"인기 의류·패션 소셜 우측 후보","psom_social_fashion");
  } else if (smallApplianceFit) {
    add("home|home_3",122,"홈 3 소형가전·컴퓨터 주변기기·문구","psom_home3_small_appliance");
    add("distribution|distribution-new",122,"유통 소형가전 전용","psom_distribution_small_appliance");
    add("distribution|distribution-recommend",106,"소형가전 오늘의 추천","psom_distribution_recommend_small_appliance");
  } else if (explicitFoodFit) {
    add("home|home_4",124,"홈 4 포장 식재료·식품","psom_home4_food");
    add("distribution|distribution-extra",122,"유통 식품 전용","psom_distribution_food");
  } else if (householdFit) {
    add("home|home_5",122,"홈 5 생필품·생활필수","psom_home5_essentials");
    add("distribution|distribution-others",120,"유통 생필품·생활","psom_distribution_essentials");
  } else if (furnitureFit) {
    add("distribution|distribution-others",112,"유통 리빙·가구","psom_distribution_living");
  } else if (!automotiveFit && !outdoorFit && !bookFit && !healthKnowledgeFit && !home6EverydayFit) {
    add("home|home_5",108,"홈 5 일반 소형 리빙 검토","psom_home5_general_living");
  }
  if (premiumBrandFit && (fashionFit||furnitureFit||beautyFit)) add("distribution|distribution-right",126,"검증 브랜드 가구·의류·뷰티 우측 추천","psom_distribution_premium_brand");
  // Unknown-but-real product candidates are still allowed into a private
  // pre-front placement so hundreds of rows do not require hand assignment.
  // Final Front Match keeps the strict live/evidence/revenue safety gates.
  const strict = ProductRanking.strictPlacementSectionKeys(product);
  if (strict.keys.includes("distribution|distribution-misc")) add("distribution|distribution-misc", 122, "유통 기타 상품 비공개 후보", "psom_distribution_misc");
  // A product without positive category evidence stays unassigned.
  return options.filter(row => !row.key.startsWith("distribution|") || strict.keys.includes(row.key));
}
function candidateRuntimePlacementOptions(productInput, payloadInput, marketCountryInput) {
  const product = plain(productInput), payload = plain(payloadInput), category = ProductRanking.classifyCategory(product), tourProfile = ProductRanking.tourRightProfile(product);
  const market=first(marketCountryInput,plain(payload.marketScope).marketCountry,plain(payload.countrySupply).country,plain(payload.foreignSupplierSafety).country);
  const overseasProof=InternationalSafety.product(Object.assign({},payload,product,{
    marketScope:plain(payload.marketScope),countrySupply:plain(payload.countrySupply),
    countryLogistics:Object.assign({},plain(payload.countryLogistics),plain(product.countryLogistics)),
    supplierPolicyChecks:Object.assign({},plain(payload.supplierPolicyChecks),plain(product.supplierPolicyChecks)),
    supplierEvidenceReady:product.supplierEvidenceReady===true||payload.supplierEvidenceReady===true,
    inspectedAt:first(product.inspectedAt,product.lastVerifiedAt,plain(payload.runtimeValidation).checkedAt)
  }),market);
  if(overseasProof.eligibleForAutomaticPrivatePlacement!==true)
    return {category,options:[],internationalSafety:overseasProof};
  const pureTourService = category.primary === "travel_local_services" || tourProfile.service === true;
  product.productCategory = category.primary; product.productCategoryTags = category.tags;
  const strictFallback = privateReviewFallbackAssignments(product);
  // HARD GATE: stale ranking proposals, legacy AI placements and load-balancing
  // may only survive when the current product-specific semantic classifier says
  // the destination is compatible. Unknown products remain unassigned.
  const fallback = pureTourService
    ? strictFallback.filter((item) => productPlacementKey(item) === "tour|tour")
    : strictFallback;
  const byKey = new Map(), allowedKeys = new Set(fallback.map(productPlacementKey).filter(validProductSectionKey));
  const source = array(payload.proposedPlacements).concat(array(product.sectionAssignments)).concat(fallback);
  for (const itemInput of source) {
    const item = plain(itemInput), key = productPlacementKey(item);
    if (!validProductSectionKey(key) || !allowedKeys.has(key)) continue;
    if (pureTourService && key !== "tour|tour") continue;
    if (key === "tour|tour" && !pureTourService && tourProfile.eligible !== true) continue;
    if (item.reviewEligible === false || item.valueQualified === false) continue;
    const prior = byKey.get(key), nextScore = Number(item.score || 0), priorScore = Number(prior && prior.score || 0);
    if (!prior || nextScore > priorScore) byKey.set(key, Object.assign({}, item, { key }));
  }
  return { category, options:Array.from(byKey.values()).sort((a,b) => Number(b && b.score || 0) - Number(a && a.score || 0) || PRODUCT_SECTION_KEYS.indexOf(productPlacementKey(a)) - PRODUCT_SECTION_KEYS.indexOf(productPlacementKey(b))) };
}

function candidateRuntimePublishedStatus(value) { return ["publish_requested","published","matched","active","queued"].includes(lower(value)); }
function candidateRuntimeAssignmentKey(rowInput) { const row = plain(rowInput); return text(row.hub_key) && text(row.slot_key) ? text(row.hub_key) + "|" + text(row.slot_key) : ""; }
function candidateRuntimeCard(payloadInput, productInput) {
  const payload = plain(payloadInput), product = plain(productInput), prior = plain(payload.productCard), url = productUrl(product), image = productImageUrl(product), title = first(product.productName, product.title, prior.title), supplierUrl = safeUrl(first(product.supplierSiteUrl, prior.supplierUrl)), supplierName = first(product.supplierName, prior.supplierName);
  return Object.assign({}, prior, { title, sourceTitle:first(product.sourceTitle, prior.sourceTitle, title), checkoutUrl:url, productUrl:url, image, imageUrl:image, price:first(product.price, prior.price), priceCurrency:first(product.priceCurrency, prior.priceCurrency), availability:first(product.availability, prior.availability), supplierName, supplierUrl });
}
function runtimeProductOrigin(value) {
  const url=safeUrl(value);if(!url)return"";
  try{return new URL(url).origin+"/";}catch(_e){return"";}
}
function runtimeSameSellerSite(leftInput,rightInput){
  const left=safeUrl(leftInput),right=safeUrl(rightInput);if(!left||!right)return false;
  try{
    const a=new URL(left).hostname.toLowerCase().replace(/^www\./,""),b=new URL(right).hostname.toLowerCase().replace(/^www\./,"");
    return !!a&&!!b&&(a===b||a.endsWith("."+b)||b.endsWith("."+a));
  }catch(_e){return false;}
}
function authoritativeRuntimeSupplierUrl(targetInput,productUrlInput,fallbackInput){
  const target=plain(targetInput),productUrl=safeUrl(productUrlInput),adminSupplier=safeUrl(target.administratorSupplierUrl),fallback=safeUrl(fallbackInput);
  if(!productUrl)return adminSupplier||fallback;
  if(adminSupplier&&runtimeSameSellerSite(adminSupplier,productUrl))return adminSupplier;
  if(fallback&&runtimeSameSellerSite(fallback,productUrl))return fallback;
  return runtimeProductOrigin(productUrl);
}
function authoritativeRuntimeProduct(productInput, targetInput) {
  const product = Object.assign({}, plain(productInput)), target = plain(targetInput);
  if (target.administratorBoardAuthority !== true) return product;
  const title = text(target.administratorTitle), url = safeUrl(target.administratorProductUrl), image = safeUrl(target.administratorImageUrl);
  if (title) { product.productName = title; product.title = title; product.sourceTitle = title; }
  if (url) {
    product.productUrl = url; product.externalProductUrl = url; product.url = url; product.checkoutUrl = url; product.detailUrl = url;
    // The current administrator product detail URL is publication authority.
    // Historical discovery metadata may carry a stale/wrong supplierSiteUrl.
    // Validate against the current product host, never against that stale host.
    const supplierUrl=authoritativeRuntimeSupplierUrl(target,url,product.supplierSiteUrl);
    if(supplierUrl){product.supplierSiteUrl=supplierUrl;product.supplierUrl=supplierUrl;}
  }
  if (image) { product.imageUrl = image; product.imageOriginalUrl = image; product.image = image; product.thumb = image; product.thumbnail = image; }
  product.administratorRuntimeAuthority = true;
  return product;
}
async function revalidateCandidateLedgerRows(actorId, input, candidateIdsInput, optionsInput) {
  const scope = researchScope(input), actor = text(actorId) || "administrator", options = plain(optionsInput), ids = Array.from(new Set(array(candidateIdsInput).map(text).filter(Boolean))).slice(0, 500);
  const authoritativeTargets = new Map(array(options.authoritativeTargets).map((row)=>[text(row&&row.candidateId),plain(row)]).filter((pair)=>pair[0]));
  const validationOnly = options.reassign === false, forceSelectedAi = options.forceSelectedAi === true;
  const rebalance = options.rebalance === true, suppliedBalanceCounts = Object.keys(plain(options.balanceCounts)).length > 0;
  let workingCounts = normalizeProductSectionCounts(options.balanceCounts);
  let tourDiningAutomaticCount = Math.max(0, Math.floor(Number(options.tourDiningAutomaticCount || 0) || 0));
  if (!ids.length) return { ok:true, requested:0, revalidated:0, live:0, invalid:0, inconclusive:0, assigned:0, unassigned:0, held:0, preserved:0, lockedInvalid:0, changedSection:0, balanceCounts:workingCounts, tourDiningAutomaticCount, withdrawCandidateIds:[], withdrawAssignments:[], results:[] };
  const [rows, assignments] = await Promise.all([
    frontSyncSelectCandidates(ids),
    frontSyncSelectByCandidate("gslot_slot_assignments", "id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,decision_note,created_at,updated_at", ids)
  ]);
  const rowById = new Map(array(rows).map((row) => [text(row && row.id), row])), assignmentByCandidate = new Map();
  for (const assignment of array(assignments)) { const id = text(assignment && assignment.candidate_id); if (!assignmentByCandidate.has(id)) assignmentByCandidate.set(id, []); assignmentByCandidate.get(id).push(assignment); }
  if (rebalance && !suppliedBalanceCounts) {
    for (const candidateRow of array(rows)) {
      const payload = plain(candidateRow && candidateRow.source_payload), product = candidateRuntimeProduct(candidateRow, scope), decision = lower(payload.slotDecision || product && product.slotDecision || "undecided");
      const key = productPlacementKey(payload.approvedPlacement || payload.placement || product && product.approvedPlacement);
      if (decision !== "slot_candidate" || !validProductSectionKey(key)) continue;
      workingCounts[key] = Number(workingCounts[key] || 0) + 1;
      if (key === "tour|tour" && product && ProductRanking.tourRightProfile(product).diningAuxiliary === true) tourDiningAutomaticCount += 1;
    }
  }
  const inspectInputs = [], missingProducts = new Set(), reusedFreshById = new Map();
  const reuseFreshValidation = options.reuseFreshValidation === true, freshValidationMinutes = Math.max(5, Math.min(1440, Number(options.freshValidationMinutes) || 720));
  for (const id of ids) {
    const row = rowById.get(id), target = authoritativeTargets.get(id), baseProduct = candidateRuntimeProduct(row, scope), product = baseProduct ? authoritativeRuntimeProduct(baseProduct, target) : null;
    if (!row || !product) { missingProducts.add(id); continue; }
    product.candidateId = id; product.id = id;
    const fresh = reuseFreshValidation ? candidateRuntimeFreshValidation(plain(row.source_payload), product, freshValidationMinutes) : {ok:false};
    const sameVerifiedProduct = target && target.administratorBoardAuthority === true ? candidateRuntimePriorLiveProof(plain(row.source_payload), product).ok : true;
    if (fresh.ok && sameVerifiedProduct) reusedFreshById.set(id, Object.assign({}, product, { candidateId:id, id:id, runtimeFreshReuse:true, runtimeFreshVerifiedAt:fresh.verifiedAt }));
    else inspectInputs.push(product);
  }
  const inspectedById = new Map(reusedFreshById);
  const chunks = frontSyncChunk(inspectInputs, 4);
  const settled = await Promise.allSettled(chunks.map((chunk) => RegionalSelector.inspectProductResearchStep(chunk,{country:scope.country,region:scope.region,timeoutMs:6000,allowSupplierRecovery:options.allowSupplierRecovery===true})));
  for (const entry of settled) {
    if (entry.status !== "fulfilled") continue;
    for (const inspected of array(entry.value && entry.value.items)) inspectedById.set(text(inspected && (inspected.candidateId || inspected.id)), inspected);
  }
  const results = [], withdrawAssignments = [], withdrawCandidateIds = new Set();
  for (const id of ids) {
    const row = plain(rowById.get(id)), existingPayload = Object.assign({}, plain(row.source_payload)), target = authoritativeTargets.get(id), baseSourceProduct = candidateRuntimeProduct(row, scope), sourceProduct = baseSourceProduct ? authoritativeRuntimeProduct(baseSourceProduct, target) : null, inspectedRaw = plain(inspectedById.get(id));
    const activeAssignments = array(assignmentByCandidate.get(id)).filter((assignment) => normalizeCountry(assignment && assignment.country_code) === scope.country && frontSyncExpectedRegion(assignment, scope.country) === scope.region && candidateRuntimePublishedStatus(assignment && assignment.publication_status));
    if (!Object.keys(row).length || !sourceProduct) {
      // Missing scraper data is NOT proof that the published supplier product
      // was deleted. Preserve all existing assignments for review/recovery.
      results.push({ candidateId:id, status:"inconclusive", live:false, invalid:false, inconclusive:true, assigned:activeAssignments.length>0, reason:"candidate_product_reference_missing_inspection_required", activePublication:activeAssignments.length>0, administratorLedgerPreserved:true });
      continue;
    }
    const inspected = Object.keys(inspectedRaw).length ? Object.assign({}, sourceProduct, inspectedRaw, { candidateId:id, id:id }) : Object.assign({}, sourceProduct, { candidateId:id, id:id, productPageLive:false, inspectionComplete:true, researchStatus:"inspection_error" });
    if (validationOnly) {
      // Front Match is a publication/readiness check, not a second scraper-owned
      // source of product identity. A live inspector may return navigation text,
      // omit an image, or fail to recover a JS-rendered product title even when
      // the administrator ledger already contains an exact verified detail URL,
      // title and image. Preserve those authoritative fields unless the runtime
      // check reports an explicit hard URL/domain failure (404/410, seller-home
      // redirect, supplier-domain mismatch, etc.).
      const sourceTitle = first(sourceProduct.productName, sourceProduct.title, sourceProduct.sourceTitle);
      const runtimeTitle = first(inspected.productName, inspected.title, inspected.sourceTitle);
      const runtimeTitleKey = lower(runtimeTitle).replace(/\s+/g,"_");
      const noisyRuntimeTitle = !runtimeTitle || ProductRanking.isGenericProductName(runtimeTitle) || /^(?:aside(?:_?menu)?|sidebar|side_?menu|navigation|nav_?menu|header|footer|recommend(?:ed)?_?item(?:_?\d+)?|product_?item(?:_?\d+)?)(?:_|\b)/.test(runtimeTitleKey);
      if (sourceTitle && noisyRuntimeTitle) {
        inspected.productName = sourceTitle;
        inspected.title = sourceTitle;
        inspected.sourceTitle = first(sourceProduct.sourceTitle, sourceTitle);
      }
      const sourceUrl = productUrl(sourceProduct), runtimeUrl = productUrl(inspected);
      if (ProductRanking.isSpecificProductUrl(sourceUrl) && !ProductRanking.isSpecificProductUrl(runtimeUrl)) {
        inspected.productUrl = sourceUrl;
        inspected.url = sourceUrl;
        inspected.externalProductUrl = sourceUrl;
      }
      const sourceImage = productImageUrl(sourceProduct), runtimeImage = productImageUrl(inspected);
      if (sourceImage && !runtimeImage) {
        inspected.imageUrl = sourceImage;
        inspected.imageOriginalUrl = sourceImage;
        inspected.image = sourceImage;
        inspected.thumb = sourceImage;
      }
    }
    const initialHealth = candidateRuntimeHealth(inspected), manualLocked = candidateRuntimeManualLock(existingPayload);
    const automaticEvidenceReady = !SupplierSourceGuard.reason(productUrl(inspected)) && inspected.inspectionComplete===true && inspected.productPageLive===true &&
      !!productImageUrl(inspected) && !!productUrl(inspected) && ProductRanking.isSpecificProductUrl(productUrl(inspected)) &&
      !ProductRanking.isGenericProductName(first(inspected.productName,inspected.title,inspected.sourceTitle));
    // A site returning HTTP 200 is not proof of a sellable item. Without an
    // actual product image/title/detail-page proof AI must KEEP it unassigned.
    const health = !validationOnly && !manualLocked && initialHealth.live && !automaticEvidenceReady
      ? Object.assign({},initialHealth,{inconclusive:true,live:false,ok:false,state:"inconclusive",reasons:array(initialHealth.reasons).concat(["automatic_product_evidence_incomplete"])})
      : initialHealth;
    const priorLiveProof = candidateRuntimePriorLiveProof(existingPayload, sourceProduct), priorLiveFallback = health.inconclusive && priorLiveProof.ok, placementPlan = candidateRuntimePlacementOptions(inspected, existingPayload,scope.country), currentDecision = lower(existingPayload.slotDecision || sourceProduct.slotDecision || "undecided"), currentPlacement = plain(existingPayload.approvedPlacement || existingPayload.placement || sourceProduct.approvedPlacement), currentKey = productPlacementKey(currentPlacement), tourProfile = ProductRanking.tourRightProfile(inspected);
    // A product that reached C/D is immutable to automated revalidation.
    // Even explicit 404 can block publication, but must never demote the
    // administrator ledger or delete its slot while replacement is unresolved.
    const establishedPlacement = (currentDecision === "slot_candidate" && validProductSectionKey(currentKey))
      || activeAssignments.length > 0 || AdminPlacementGuard.establishedCandidate(row);
    const preserveLedger = validationOnly || establishedPlacement;
    let nextDecision = currentDecision, nextPlacement = currentPlacement, status = text(row.status) || "research_pending", assigned = currentDecision === "slot_candidate" && validProductSectionKey(currentKey), changeReason = "runtime_revalidated", currentBalanceReleased = false;
    if (preserveLedger) {
      // FRONT MATCH IS READ-ONLY AGAINST THE ADMINISTRATOR LEDGER.
      // Runtime checks may decide whether a public assignment should be built,
      // but they must never rewrite candidate.status, slotDecision, placement,
      // page/section/psom_key, managementControl, or any administrator choice.
      assigned = currentDecision === "slot_candidate" && validProductSectionKey(currentKey);
      changeReason = health.dead
        ? (manualLocked ? "front_validation_hard_invalid_admin_ledger_preserved" : "front_validation_hard_invalid_ledger_preserved")
        : (health.inconclusive
          ? (priorLiveFallback ? "front_validation_inconclusive_prior_verified_admin_ledger_preserved" : "front_validation_inconclusive_admin_ledger_preserved")
          : "front_validation_live_admin_ledger_preserved");
      // A single inspection error or dead-looking URL is a replacement
      // investigation, never automatic deletion of an established slot.
      // Withdrawal must use a separate verified-replacement lifecycle.
      results.push({
        candidateId:id,
        status:health.dead?"invalid":(health.inconclusive?"inconclusive":(assigned?"assigned":"unassigned")),
        live:health.live,
        invalid:health.dead,
        inconclusive:health.inconclusive,
        assigned,
        manualLocked,
        reason:changeReason,
        reasons:health.reasons,
        previousSectionKey:currentKey || null,
        sectionKey:currentKey || null,
        changedSection:false,
        activePublication:activeAssignments.length>0,
        administratorLedgerPreserved:true
      });
      continue;
    }
    const releaseCurrentBalance = () => {
      if (!rebalance || currentBalanceReleased || currentDecision !== "slot_candidate" || !validProductSectionKey(currentKey)) return;
      workingCounts[currentKey] = Math.max(0, Number(workingCounts[currentKey] || 0) - 1);
      if (currentKey === "tour|tour" && tourProfile.diningAuxiliary === true) tourDiningAutomaticCount = Math.max(0, tourDiningAutomaticCount - 1);
      currentBalanceReleased = true;
    };
    if (preserveLedger) {
      // Front Match is publication validation only. Even a hard-dead/non-product
      // result MUST NOT demote, hold, unassign, rebalance, or move the durable
      // administrator ledger. Publication can be blocked independently while
      // the operator decides whether to repair, hold, reject, or delete later.
      assigned = currentDecision === "slot_candidate" && validProductSectionKey(currentKey);
      changeReason = health.dead ? "front_validation_hard_invalid_admin_state_preserved" :
        (health.inconclusive ? (priorLiveFallback ? "front_validation_inconclusive_prior_verified_admin_state_preserved" : "front_validation_inconclusive_admin_state_preserved") : "front_validation_live_admin_state_preserved");
    } else if (health.dead) {
      releaseCurrentBalance();
      nextDecision = "hold"; nextPlacement = null; status = "hold"; assigned = false;
      changeReason = manualLocked ? "runtime_product_unavailable_administrator_locked" : "runtime_product_unavailable";
    } else if (health.inconclusive && (!automaticEvidenceReady || !(forceSelectedAi && priorLiveFallback))) {
      // Anti-bot/429/temporary server failures are not proof that a product was
      // removed. A recent, exact prior detail-page verification may preserve an
      // administrator-selected external referral without inventing new evidence.
      assigned = currentDecision === "slot_candidate" && validProductSectionKey(currentKey);
      if (priorLiveFallback && assigned && ["hold","research_pending","approval_pending"].includes(lower(status))) status = "approval_pending";
      changeReason = priorLiveFallback ? "runtime_validation_inconclusive_prior_verified" : "runtime_validation_inconclusive";
    } else if (manualLocked) {
      assigned = currentDecision === "slot_candidate" && validProductSectionKey(currentKey);
      if (assigned && ["hold","research_pending","approval_pending"].includes(lower(status))) status = "approval_pending";
      changeReason = assigned ? "runtime_live_administrator_placement_preserved" : "runtime_live_administrator_control_preserved";
    } else if (options.reassign !== false) {
      const compatibleCurrent = placementPlan.options.find((item) => productPlacementKey(item) === currentKey);
      let picked = compatibleCurrent || placementPlan.options[0] || null;
      if (rebalance) {
        releaseCurrentBalance();
        const balancedOptions = placementPlan.options.filter((item) => {
          const key = productPlacementKey(item);
          if (Number(workingCounts[key] || 0) >= PRODUCT_SECTION_CAPACITY) return false;
          if (key === "tour|tour" && tourProfile.diningAuxiliary === true && tourDiningAutomaticCount >= Number(ProductRanking.POLICY.tourRightPolicy && ProductRanking.POLICY.tourRightPolicy.diningAutomaticCap || 2)) return false;
          return true;
        });
        picked = automaticBalancedPlacement(inspected, balancedOptions, workingCounts);
      }
      if (picked) {
        nextPlacement = candidateLedgerPlacementRecord(scope, picked, actor, "ai_automation"); nextDecision = "slot_candidate"; assigned = true;
        const pickedKey = productPlacementKey(nextPlacement);
        if (rebalance) {
          workingCounts[pickedKey] = Number(workingCounts[pickedKey] || 0) + 1;
          if (pickedKey === "tour|tour" && tourProfile.diningAuxiliary === true) tourDiningAutomaticCount += 1;
        }
        if (!["revenue_ready","enrollable"].includes(lower(status))) status = "approval_pending";
        changeReason = currentKey && currentKey !== pickedKey ? "runtime_policy_balanced_reclassified" : "runtime_revalidated_and_assigned";
      } else {
        nextDecision = "undecided"; nextPlacement = null; assigned = false; status = "research_pending"; changeReason = "runtime_live_but_no_compatible_section";
      }
    }
    const payload = Object.assign({}, existingPayload), card = candidateRuntimeCard(payload, inspected), category = placementPlan.category, now = iso();
    payload.title = first(inspected.productName, inspected.title, payload.title, row.title); payload.productName = payload.title; payload.sourceTitle = first(inspected.sourceTitle, payload.sourceTitle, payload.title);
    payload.url = productUrl(inspected); payload.externalProductUrl = productUrl(inspected); payload.productUrl = productUrl(inspected); payload.image = productImageUrl(inspected); payload.thumb = productImageUrl(inspected); payload.imageUrl = productImageUrl(inspected); payload.productCard = card;
    payload.price = first(inspected.price, payload.price); payload.priceCurrency = first(inspected.priceCurrency, payload.priceCurrency); payload.availability = first(inspected.availability, payload.availability);
    payload.productPageLive = priorLiveFallback ? true : inspected.productPageLive === true; payload.sameSupplierSite = inspected.sameSupplierSite !== false; payload.inspectionComplete = inspected.inspectionComplete === true; payload.researchStatus = first(inspected.researchStatus, payload.researchStatus);
    payload.productCategory = category.primary; payload.productCategoryTags = category.tags; payload.productRanking = Object.assign({}, plain(payload.productRanking), { category:category.primary, categoryTags:category.tags });
    payload.researchReadiness = Object.assign({}, plain(payload.researchReadiness), { stage:payload.researchStatus, productPageLive:payload.productPageLive, inspectionComplete:payload.inspectionComplete, productCard:card, lastVerifiedAt:now });
    payload.runtimeValidation = { schema:"igdc-product-runtime-validation.v3", source:options.source || "administrator_refresh", checkedAt:now, checkedBy:actor, state:health.state, live:health.live, dead:health.dead, inconclusive:health.inconclusive, priorLiveFallbackAllowed:priorLiveFallback, priorLiveVerifiedAt:priorLiveFallback?priorLiveProof.verifiedAt:null, reasons:health.reasons, exactProductUrl:payload.url || null, imageUrl:payload.image || null, category:category.primary, previousSectionKey:currentKey || null, nextSectionKey:productPlacementKey(nextPlacement) || null };
    // CRITICAL INVARIANT: front-match validation is publication-only.
    // It must never rewrite the administrator candidate ledger, placement,
    // assignment, hold/reject state, or management lock. A dead/unreachable
    // product may be blocked from publication, but the administrator's work
    // remains exactly where it was until an explicit management action changes it.
    payload.publicPublication = false; payload.automaticImport = false;
    if (preserveLedger) {
      payload.slotDecision = currentDecision;
      // Preserve every administrator placement field byte-for-byte where possible.
      if (Object.keys(currentPlacement).length) {
        payload.approvedPlacement = Object.assign({}, currentPlacement);
        if (existingPayload.placement) payload.placement = Object.assign({}, plain(existingPayload.placement));
        if (existingPayload.selectedPlacement) payload.selectedPlacement = Object.assign({}, plain(existingPayload.selectedPlacement));
      }
      payload.review = Object.assign({}, plain(payload.review), {
        runtimeValidation:health.dead?"failed":(health.inconclusive?"inconclusive":"passed"),
        runtimeReasons:health.reasons, runtimeCheckedAt:now,
        administratorPlacementPreserved:true,
        publicationEligible:health.dead?false:true,
        publicationBlockedReason:health.dead?"runtime_product_unavailable":null,
        quarantinedByFrontMatch:false
      });
      status = text(row.status) || status;
    } else {
      payload.slotDecision = nextDecision;
      if (nextPlacement && validProductSectionKey(productPlacementKey(nextPlacement))) {
        payload.approvedPlacement = nextPlacement; payload.placement = nextPlacement; payload.page = nextPlacement.page; payload.channel = nextPlacement.page; payload.section = nextPlacement.sectionKey || nextPlacement.section; payload.psom_key = nextPlacement.sectionKey || nextPlacement.section;
      } else if (!manualLocked || !health.ok) {
        if (currentKey) payload.previousApprovedPlacement = Object.assign({}, currentPlacement, { removedAt:now, removedReason:changeReason });
        delete payload.approvedPlacement; delete payload.selectedPlacement; delete payload.placement; delete payload.page; delete payload.channel; delete payload.section; delete payload.psom_key; delete payload.slot;
      }
      if (!manualLocked) payload.managementControl = Object.assign({}, plain(payload.managementControl), { schema:"igdc-product-management-control.v1", source:"ai_automation", administratorLocked:false, aiReclassificationAllowed:true, automationMode:"runtime_refresh", updatedAt:now, decidedBy:actor });
      if (health.dead) payload.review = Object.assign({}, plain(payload.review), { state:"hold", runtimeValidation:"failed", runtimeReasons:health.reasons, runtimeCheckedAt:now });
      else if (health.inconclusive) payload.review = Object.assign({}, plain(payload.review), { runtimeValidation:"inconclusive", runtimeReasons:health.reasons, runtimeCheckedAt:now });
      else payload.review = Object.assign({}, plain(payload.review), { runtimeValidation:"passed", runtimeReasons:[], runtimeCheckedAt:now });
    }
    if (preserveLedger) {
      const preservedPayload=Object.assign({},existingPayload,{
        runtimeValidation:payload.runtimeValidation,
        review:payload.review
      });
      for(const key of Object.keys(payload))delete payload[key];
      Object.assign(payload,preservedPayload);
    }
    // Keep the DB-compatible status; AI changes the product decision only in source_payload.
    status=checkedCandidateStatus(row);
    await SlotStore.update("gslot_candidates", "id=eq." + encodeURIComponent(id), { title:payload.title || row.title, official_url:payload.url || row.official_url, thumbnail_url:payload.image || row.thumbnail_url, status, source_payload:payload, updated_at:now });
    const nextKey = productPlacementKey(payload.approvedPlacement || payload.placement);
    for (const assignment of activeAssignments) {
      const assignmentKey = candidateRuntimeAssignmentKey(assignment), shouldWithdraw = !preserveLedger && !health.inconclusive && (health.dead || nextDecision !== "slot_candidate" || !validProductSectionKey(nextKey) || assignmentKey !== nextKey);
      if (shouldWithdraw) { withdrawAssignments.push({ candidateId:id, assignmentId:text(assignment.id), sectionKey:assignmentKey, reason:health.dead?"runtime_product_unavailable":"runtime_section_changed" }); withdrawCandidateIds.add(id); }
    }
    results.push({ candidateId:id, status:health.dead?"invalid":(health.inconclusive?"inconclusive":(assigned?"assigned":"unassigned")), live:health.live, invalid:health.dead, inconclusive:health.inconclusive, assigned, manualLocked, reason:changeReason, reasons:health.reasons, previousSectionKey:currentKey || null, sectionKey:nextKey || null, changedSection:!!(currentKey && nextKey && currentKey !== nextKey), activePublication:activeAssignments.length>0 });
  }
  return {
    ok:true, requested:ids.length, revalidated:results.filter((row)=>row.status!=="missing").length, live:results.filter((row)=>row.live===true).length, invalid:results.filter((row)=>row.invalid===true).length, inconclusive:results.filter((row)=>row.inconclusive===true).length,
    assigned:results.filter((row)=>row.assigned===true).length, unassigned:results.filter((row)=>row.status==="unassigned").length, held:results.filter((row)=>row.status==="invalid").length, preserved:results.filter((row)=>row.manualLocked===true&&row.live===true).length, lockedInvalid:results.filter((row)=>row.manualLocked===true&&row.invalid===true).length,
    changedSection:results.filter((row)=>row.changedSection===true).length, remoteChecked:inspectInputs.length, freshReused:reusedFreshById.size, freshValidationMinutes, balanceCounts:workingCounts, tourDiningAutomaticCount, policyAwareBalancing:rebalance, balancedSectionGroups:AI_AUTO_BALANCE_GROUPS,
    withdrawCandidateIds:Array.from(withdrawCandidateIds), withdrawAssignments, results, publicPublication:false, paymentExecution:false
  };
}
/**
 * Operator-selected PSOM rank replacement. All scope/rank/relations are read
 * from the durable ledger. Preview is strictly read-only. The accepted plan is
 * rechecked at apply time; a changed victim or section blocks that operation.
 * Published/manual/assigned candidates are not automatically displaced.
 */
async function productCandidatePsomRankedReplace(actorId,input){
  const scope=researchScope(input), actor=text(actorId)||'administrator', mode=lower(input&&input.previewOnly===true?'preview':'apply');
  const preferred=validProductSectionKey(input&&input.preferredSectionKey)?text(input.preferredSectionKey):'';
  const ids=Array.from(new Set(array(input&&input.candidateIds).map(text).filter(Boolean))).slice(0,8);
  if(!ids.length){const e=new Error('AI 랭킹 비교할 미배치 상품을 선택하세요.');e.statusCode=400;throw e;}
  if(input&&input.preferredSectionKey&&!preferred){const e=new Error('23개 섹션 중 올바른 섹션을 선택하세요.');e.statusCode=400;throw e;}
  const selected=await frontSyncSelectCandidates(ids),byId=new Map(selected.map(row=>[text(row.id),row]));
  // Scope-local across 249 country ledgers. Never use browser-provided counts.
  const scopedRows=await readResearchReserveRows(scope),bySection=new Map();
  // A top-pin release does not terminate an administrator's supplier contract.
  // Read CURRENT registry authority for the selected country/region before
  // allowing private ranked replacements (product-card flags may be stale).
  const protectedSuppliers=await manualSupplierRegistry(scope);
  for(const row of scopedRows){
    const p=plain(row&&row.source_payload),supplier=plain(p.supplier);
    const root=first(supplier.officialUrl,p.supplierSiteUrl,p.supplierOfficialUrl,row&&row.official_url);
    if(activePinnedManualSupplier(protectedSuppliers,{officialUrl:root,manualSupplierId:first(supplier.manualSupplierId,p.manualSupplierId)}))row._supplierRegistryProtected=true;
    const key=PSOMRankCompare.sectionKey(row);if(!key)continue;if(!bySection.has(key))bySection.set(key,[]);bySection.get(key).push(row);
  }
  const replacementCandidates=scopedRows.filter(row=>PSOMRankCompare.sectionKey(row)&&lower(plain(row.source_payload).slotDecision)==='slot_candidate'&&!PSOMRankCompare.isProtected(row,[]));
  const relationById={};
  for(let start=0;start<replacementCandidates.length;start+=80){
    const chunk=replacementCandidates.slice(start,start+80).map(row=>text(row.id)),relations=await frontSyncSelectByCandidate('gslot_slot_assignments','id,candidate_id,publication_status,state,manual_pinned',chunk);
    for(const relation of relations){const id=text(relation.candidate_id);(relationById[id]||(relationById[id]=[])).push(relation);}
  }
  const expected=plain(input&&input.acceptedPlan),results=[],now=iso();let processed=0,failed=0,replaced=0;
  for(const id of ids){
    try{
      const row=plain(byId.get(id)),payload=plain(row.source_payload);
      if(!text(row.id)||text(row.source_ref)!==PRODUCT_SOURCE_REF||!heldCandidateMatchesScope(row,scope)){results.push({candidateId:id,assigned:false,error:'candidate_not_found_in_selected_market'});failed++;continue;}
      if(lower(payload.slotDecision)!=='undecided'||plain(payload.queueControl).hiddenFromCountryQueue===true){results.push({candidateId:id,assigned:false,error:'selected_candidate_is_not_unassigned'});failed++;continue;}
      const product=candidateRuntimeProduct(row,scope);
      if(!product){results.push({candidateId:id,assigned:false,error:'individual_product_url_missing'});failed++;continue;}
      const quality=ProductDetailQuality.evaluate(product);
      if(!quality.accepted){results.push({candidateId:id,assigned:false,error:'product_quality_review_required',reasons:quality.reasons});failed++;continue;}
      const options=candidateRuntimePlacementOptions(product,payload,scope.country),counts=normalizeProductSectionCounts(Object.fromEntries(PRODUCT_SECTION_KEYS.map(key=>[key,array(bySection.get(key)).filter(r=>lower(plain(r.source_payload).slotDecision)==='slot_candidate').length])));
      const candidateOptions=array(options.options);
      let preferredOption=preferred?candidateOptions.find(option=>productPlacementKey(option)===preferred):null;
      if(preferred&&!preferredOption){results.push({candidateId:id,assigned:false,error:'selected_section_not_compatible_with_product',requestedSectionKey:preferred});failed++;continue;}
      if(!preferredOption){preferredOption=automaticBalancedPlacement(product,candidateOptions,counts)||candidateOptions.slice().sort((a,b)=>Number(b.score||0)-Number(a.score||0))[0];}
      const section=productPlacementKey(preferredOption);
      if(!validProductSectionKey(section)){results.push({candidateId:id,assigned:false,error:'no_compatible_psom_section'});failed++;continue;}
      const pool=array(bySection.get(section)),verdict=PSOMRankCompare.choose(row,pool,{sectionKey:section,frontCapacity:200,sectionCapacity:400,relations:relationById,minImprovement:15});
      const response={candidateId:id,sectionKey:section,action:verdict.action,incomingScore:verdict.incomingScore,replacementScore:verdict.replacementScore||null,replacementId:verdict.replacementId||null,reason:verdict.reason||null,sectionCount:verdict.sectionCount};
      if(mode==='preview'){
        results.push(Object.assign({assigned:false,preview:true},response));
        // Simulate the accepted batch so two selected products do not both
        // preview against the very same lower-ranked candidate. Mark the
        // simulated new placement as protected during this preview only.
        if(verdict.action==='place'||verdict.action==='replace'){
          const simulated=Object.assign({},row,{_relationProtected:true,source_payload:Object.assign({},payload,{slotDecision:'slot_candidate',approvedPlacement:candidateLedgerPlacementRecord(scope,preferredOption,actor,'ai_psom_ranked_preview')})});
          bySection.set(section,array(bySection.get(section)).filter(item=>text(item.id)!==text(verdict.replacementId)).concat([simulated]));
        }
        continue;
      }
      const agreed=plain(expected[id]);
      if(agreed.action!==verdict.action||text(agreed.sectionKey)!==section||text(agreed.replacementId)!==text(verdict.replacementId)){results.push(Object.assign({assigned:false,error:'rank_replacement_plan_changed_repreview_required'},response));failed++;continue;}
      if(!['replace','place'].includes(verdict.action)){results.push(Object.assign({assigned:false,error:'no_rank_improvement_or_safe_slot'},response));failed++;continue;}
      // Reconfirm both candidate and victim just before any write. Relations
      // cannot be replaced by stale status flags or client-side guesses.
      const fresh=plain(array(await frontSyncSelectCandidates([id]))[0]);
      if(!heldCandidateMatchesScope(fresh,scope)||lower(plain(fresh.source_payload).slotDecision)!=='undecided'){results.push(Object.assign({assigned:false,error:'candidate_changed_before_apply'},response));failed++;continue;}
      let victim=null;
      if(verdict.action==='replace'){
        victim=plain(array(await frontSyncSelectCandidates([verdict.replacementId]))[0]);
        const live=await frontSyncSelectByCandidate('gslot_slot_assignments','id,candidate_id,publication_status,state,manual_pinned',[verdict.replacementId]);
        if(!heldCandidateMatchesScope(victim,scope)||PSOMRankCompare.sectionKey(victim)!==section||PSOMRankCompare.isProtected(victim,live)||PSOMRankCompare.rank(row)<PSOMRankCompare.rank(victim)+15){results.push(Object.assign({assigned:false,error:'replacement_no_longer_safe'},response));failed++;continue;}
      }
      const placement=candidateLedgerPlacementRecord(scope,preferredOption,actor,'ai_psom_ranked_replace');
      const next=Object.assign({},plain(fresh.source_payload),{slotDecision:'slot_candidate',approvedPlacement:placement,placement,page:placement.page,channel:placement.page,section:placement.sectionKey,psom_key:placement.sectionKey});
      next.productCategory=options.category.primary;next.productCategoryTags=options.category.tags;
      next.productRanking=Object.assign({},plain(next.productRanking),{category:options.category.primary,categoryTags:options.category.tags});
      next.queueControl=Object.assign({},plain(next.queueControl),{action:'section_selected',hiddenFromCountryQueue:false});
      next.managementControl=Object.assign({},plain(next.managementControl),{source:'ai_psom_ranked_replace',administratorLocked:false,aiReclassificationAllowed:true,automaticPrivatePlacement:true,publicPublication:false,decidedAt:now,decidedBy:actor});
      next.review=Object.assign({},plain(next.review),{state:'pending',nextGate:'administrator_front_match',psomPlacementAt:now,psomPlacementBy:actor});
      // Promote first: failure cannot destroy the previous section placement.
      // CAS protects concurrent admin edits from stale overwrites.
      const updated=array(await SlotStore.update('gslot_candidates','id=eq.'+encodeURIComponent(id)+'&updated_at=eq.'+encodeURIComponent(text(fresh.updated_at)),{status:'approval_pending',source_payload:next,updated_at:now}));
      if(!updated.some(r=>text(r.id)===id)){results.push(Object.assign({assigned:false,error:'promotion_cas_failed'},response));failed++;continue;}
      const confirmed=plain(array(await frontSyncSelectCandidates([id]))[0]);
      if(PSOMRankCompare.sectionKey(confirmed)!==section||lower(plain(confirmed.source_payload).slotDecision)!=='slot_candidate'){
        results.push(Object.assign({assigned:false,error:'promotion_readback_failed'},response));failed++;continue;
      }
      async function rollbackNewPromotion(){
        // No cross-row DB transaction is available. If victim retirement is
        // blocked by a concurrent edit, only revert OUR still-unpublished CAS
        // promotion; never overwrite a later administrator/front decision.
        const latest=plain(array(await frontSyncSelectCandidates([id]))[0]);
        const live=await frontSyncSelectByCandidate('gslot_slot_assignments','id,candidate_id,publication_status,state,manual_pinned',[id]);
        if(live.length||text(latest.updated_at)!==text(confirmed.updated_at)||
           PSOMRankCompare.sectionKey(latest)!==section||
           lower(plain(latest.source_payload).slotDecision)!=='slot_candidate')return false;
        const rollback=array(await SlotStore.update('gslot_candidates',
          'id=eq.'+encodeURIComponent(id)+'&updated_at=eq.'+encodeURIComponent(text(latest.updated_at)),
          {status:text(fresh.status)||'approval_pending',source_payload:fresh.source_payload,updated_at:iso()}));
        return rollback.some(r=>text(r.id)===id);
      }
      if(victim){
        // Recheck relations before demotion. If concurrent publication/lock
        // appears, leave the prior card untouched and report partial safety.
        const freshVictim=plain(array(await frontSyncSelectCandidates([verdict.replacementId]))[0]);
        const live=await frontSyncSelectByCandidate('gslot_slot_assignments','id,candidate_id,publication_status,state,manual_pinned',[verdict.replacementId]);
        // Phase 13: supplier pin authority can change after the initial rank preview.
        // Re-read the actual registry before demotion; a failed read is not permission.
        let pinnedNow=true;
        try{
          const currentRegistry=await manualSupplierRegistry(scope),vp=plain(freshVictim.source_payload),supplier=plain(vp.supplier);
          pinnedNow=!!activePinnedManualSupplier(currentRegistry,{officialUrl:first(supplier.officialUrl,vp.supplierSiteUrl,vp.supplierOfficialUrl,freshVictim.official_url),manualSupplierId:first(supplier.manualSupplierId,vp.manualSupplierId)});
        }catch(_registryError){pinnedNow=true;}
        if(pinnedNow||!heldCandidateMatchesScope(freshVictim,scope)||PSOMRankCompare.sectionKey(freshVictim)!==section||PSOMRankCompare.isProtected(freshVictim,live)||PSOMRankCompare.rank(confirmed)<PSOMRankCompare.rank(freshVictim)+15){
          const rolledBack=await rollbackNewPromotion();
          results.push(Object.assign({assigned:!rolledBack,partial:true,error:rolledBack?'replacement_changed_promotion_rolled_back':'old_candidate_changed_no_demotion'},response));if(!rolledBack)processed++;else failed++;continue;
        }
        const oldPayload=Object.assign({},plain(freshVictim.source_payload),{slotDecision:'undecided'});
        oldPayload.previousApprovedPlacement=Object.assign({},plain(oldPayload.approvedPlacement),{removedAt:now,removedReason:'administrator_approved_psom_ranked_replace',rankedReplacementBy:id});
        for(const field of ['approvedPlacement','selectedPlacement','primaryPlacement','placement','page','channel','section','psom_key','slot'])delete oldPayload[field];
        oldPayload.queueControl=Object.assign({},plain(oldPayload.queueControl),{action:'ranked_demoted_to_unassigned',hiddenFromCountryQueue:false,rediscoveryAllowed:true});
        oldPayload.managementControl=Object.assign({},plain(oldPayload.managementControl),{source:'ai_psom_ranked_replace',administratorLocked:false,aiReclassificationAllowed:true,decidedAt:now,decidedBy:actor});
        const demoted=array(await SlotStore.update('gslot_candidates','id=eq.'+encodeURIComponent(verdict.replacementId)+'&updated_at=eq.'+encodeURIComponent(text(freshVictim.updated_at)),{status:'approval_pending',source_payload:oldPayload,updated_at:now}));
        if(!demoted.some(r=>text(r.id)===verdict.replacementId)){
          const rolledBack=await rollbackNewPromotion();
          results.push(Object.assign({assigned:!rolledBack,partial:true,error:rolledBack?'old_candidate_demote_failed_promotion_rolled_back':'old_candidate_demote_cas_failed_kept_existing'},response));if(!rolledBack)processed++;else failed++;continue;
        }
        const verifyVictim=plain(array(await frontSyncSelectCandidates([verdict.replacementId]))[0]);
        if(lower(plain(verifyVictim.source_payload).slotDecision)!=='undecided'){
          results.push(Object.assign({assigned:true,partial:true,error:'old_candidate_demote_readback_failed'},response));processed++;continue;
        }
        replaced++;
      }
      // Keep request-local pool current so one selected batch cannot select
      // the same losing candidate twice.
      if(victim){bySection.set(section,array(bySection.get(section)).filter(item=>text(item.id)!==text(victim.id)).concat([confirmed]));}
      else{bySection.set(section,array(bySection.get(section)).concat([confirmed]));}
      results.push(Object.assign({assigned:true,replacedExisting:!!victim,ledgerVerified:true},response));processed++;
    }catch(error){results.push({candidateId:id,assigned:false,error:text(error&&error.message)||'rank_replacement_failed'});failed++;}
  }
  return {ok:true,status:mode==='preview'?'preview':(failed?'partial':'complete'),mode:'psom_ranked_compare',preview:mode==='preview',requested:ids.length,processed,failed,replaced,results,publicPublication:false,frontMatchRequired:true,administratorConfirmed:mode==='apply'};
}

async function productCandidatePsomPlace(actorId, input) {
  const scope = researchScope(input), actor = text(actorId) || "administrator";
  const preferredSectionKey = validProductSectionKey(input && input.preferredSectionKey) ? text(input.preferredSectionKey) : "";
  const ids = Array.from(new Set(array(input && input.candidateIds).map(text).filter(Boolean))).slice(0, 12);
  if (!ids.length) { const error = new Error("PSOM 기준으로 배치할 상품 후보를 선택하세요."); error.statusCode = 400; throw error; }
  const rows = await frontSyncSelectCandidates(ids), rowById = new Map(array(rows).map((row) => [text(row && row.id), row]));
  const counts = normalizeProductSectionCounts(plain(input && input.balanceCounts)), results = [], now = iso();
  for (const id of ids) {
    try {
      const row = plain(rowById.get(id));
      if (!Object.keys(row).length || text(row.source_ref) !== PRODUCT_SOURCE_REF) { results.push({candidateId:id,assigned:false,error:"candidate_not_found"}); continue; }
      if (!heldCandidateMatchesScope(row,scope)) { results.push({candidateId:id,assigned:false,error:"candidate_outside_selected_country_region"}); continue; }
      const payload = Object.assign({}, plain(row.source_payload)), current = lower(payload.slotDecision || "undecided");
      // The scheduled AI is not an administrator: unlike an explicit operator
      // PSOM click, it cannot override a human lock or take over a candidate
      // created/staged by another actor, even if its ID was queued earlier.
      if(actor === "scheduled-country-product-ai" &&
        (plain(payload.managementControl).administratorLocked === true ||
         text(plain(payload.pipeline).promotedBy) !== actor)) {
        results.push({candidateId:id,assigned:false,error:"existing_or_administrator_candidate_preserved"});
        continue;
      }
      if (["hold","reject","purge","removed"].includes(current) || plain(payload.queueControl).permanentExcluded === true) { results.push({candidateId:id,assigned:false,error:"candidate_excluded"}); continue; }
      // Administrator/manual decisions always outrank automatic PSOM placement.
      // A bulk AI click must never silently rewrite a manually fixed section or
      // a manually held/undecided candidate.
      if (current === "slot_candidate" || plain(payload.frontPublication).status && ["matched","published","active","publish_requested","queued"].includes(lower(plain(payload.frontPublication).status))) {
        const lockedKey = productPlacementKey(payload.approvedPlacement || payload.placement || payload.selectedPlacement);
        // Never let an AI/PSOM bulk pass rewrite an existing confirmed slot.
        // Missing historical section data must be reviewed, not replaced by a guess.
        if(validProductSectionKey(lockedKey)){
          // balanceCounts already includes the entire current 20-section board.
          // Preserving a placed row does not consume a new slot.
          results.push({candidateId:id,assigned:true,sectionKey:lockedKey,preservedExisting:true,source:"existing_placement_immutable"});
        }else{
          results.push({candidateId:id,assigned:false,preservedExisting:true,error:"existing_placement_missing_manual_repair_required"});
        }
        continue;
      }
      // An explicit administrator click on AI/PSOM placement is itself a new
      // administrator instruction. An undecided/restored row may carry an old
      // administrator lock, but that lock must not make the placement buttons inert.
      // Rejected/purged/removed rows were blocked above and remain protected.
      const product = candidateRuntimeProduct(row, scope);
      if (!product) { results.push({candidateId:id,assigned:false,error:"candidate_product_payload_missing"}); continue; }
      product.candidateId = id; product.id = id;
      const plan = candidateRuntimePlacementOptions(product, payload,scope.country);
      // Automatic scheduled placement is narrower than a human-initiated PSOM
      // click. Require full PRIVATE evidence and an unambiguous strict semantic
      // section family. Never use the generic "some available section" fallback.
      const semantic=actor==="scheduled-country-product-ai"?ProductRanking.strictPlacementSectionKeys(product):null;
      const strictKeys=new Set(array(semantic&&semantic.keys));
      if(actor==="scheduled-country-product-ai"&&
        (productPrivateReviewAssessment(product,scope.country).eligible!==true||!strictKeys.size)){
        results.push({candidateId:id,assigned:false,error:"automatic_psom_evidence_or_semantic_section_pending"});continue;
      }
      const placementOptions=semantic?array(plan.options).filter(option=>strictKeys.has(productPlacementKey(option))):array(plan.options);
      let picked = null;
      if (preferredSectionKey) {
        picked = array(plan.options).find((option) => productPlacementKey(option) === preferredSectionKey) || null;
        if (!picked) {
          const preferred = splitProductSectionKey(preferredSectionKey);
          // The administrator clicked the placement control inside this exact
          // visible PSOM group. That explicit choice is stronger than a later
          // category reclassification pass. Preserve the group unless the key
          // itself is structurally invalid or the section is full.
          picked = preferred ? {
            page:preferred.page,
            section:preferred.sectionKey,
            sectionKey:preferred.sectionKey,
            score:Number(product && product.rankingScore || 0),
            reason:"administrator_psom_group_selected",
            approvalEligible:true,
            reviewEligible:true,
            administratorSelected:true
          } : null;
        }
      } else {
        picked = automaticBalancedPlacement(product, placementOptions, counts);
      }
      if (!picked) { const review=productPrivateReviewAssessment(product),semantic=ProductRanking.strictPlacementSectionKeys(product);
        results.push({candidateId:id,assigned:false,error:"no_compatible_psom_section",semanticFamily:text(semantic.family),reviewReason:text(review.reason),strictSectionCount:array(semantic.keys).length,possibleSections:array(plan.options).map(productPlacementKey)}); continue; }
      const placement = candidateLedgerPlacementRecord(scope, picked, actor, "ai_psom_bulk"), key = productPlacementKey(placement);
      if (!placement || !validProductSectionKey(key)) { results.push({candidateId:id,assigned:false,error:"invalid_psom_section"}); continue; }
      // Use exactly the same canonical C-stage candidate+assignment authority as
      // the working manual candidate manager. Legacy PSOM only patched JSON
      // and created no gslot_slot_assignments relation; that split was the bug.
      const authority=require("../commerce-candidate-admin-authority");
      const linked=await authority.applyVerifiedPsomPlacement(actor,id,scope,key,{
        category:plan.category.primary,
        categoryTags:plan.category.tags,
        reason:text(picked.reason||"verified_psom_semantic_placement")
      });
      if(!linked||linked.ledgerVerified!==true||Number(linked.assignmentCount)!==1){
        results.push({candidateId:id,assigned:false,error:"psom_canonical_authority_not_confirmed",expectedSectionKey:key});
        continue;
      }
      counts[key] = Number(counts[key] || 0) + 1;
      results.push({candidateId:id,assigned:true,sectionKey:key,category:plan.category.primary,score:Number(picked.score||0),source:preferredSectionKey?"psom_group_preserved":"canonical_candidate_assignment_authority",requestedSectionKey:preferredSectionKey||null,ledgerVerified:true,assignmentVerified:true});
    } catch (error) {
      // One damaged/slow row must never invalidate already-durable placements in
      // the same Netlify invocation. Return the exact failed candidate so the
      // administrator UI can keep it selected for another review pass.
      results.push({candidateId:id,assigned:false,error:text(error&&error.message||error)||"candidate_psom_write_failed"});
    }
  }
  const assigned = results.filter((row)=>row.assigned===true).length, failed = results.length-assigned;
  // HTTP/application success means the batch was processed and every per-row
  // outcome is explicit. A partial placement is not a request failure: returning
  // ok:false made the browser discard successful writes and retry/mark the whole
  // chunk failed, which left the unassigned screen visually stale.
  return {ok:true,status:failed?(assigned?"partial":"review_required"):"complete",complete:failed===0,candidateLedger:true,mode:"psom_private_pre_front",requested:ids.length,processed:assigned,assigned,failed,unassigned:failed,processedIds:results.filter((row)=>row.assigned===true).map((row)=>row.candidateId),results,balanceCounts:counts,publicPublication:false,frontMatchRequired:true,runtimeValidationDeferredToFrontMatch:true};
}

async function productCandidateVerifiedPsomPlace(actorId,input){
  const scope=researchScope(input),actor=text(actorId)||"administrator",
    ids=Array.from(new Set(array(input&&input.candidateIds).map(text).filter(Boolean))).slice(0,8);
  if(!ids.length){const error=new Error("검증·자동 배치할 실제 후보 ID를 선택하세요.");error.statusCode=400;throw error;}
  const rows=await frontSyncSelectCandidates(ids),byId=new Map(array(rows).map(r=>[text(r&&r.id),r])),eligible=[],results=[];
  for(const id of ids){
    const row=plain(byId.get(id)),payload=plain(row.source_payload),priorFront=lower(plain(payload.frontPublication).status);
    if(!text(row.id)||text(row.source_ref)!==PRODUCT_SOURCE_REF||!heldCandidateMatchesScope(row,scope)){
      results.push({candidateId:id,assigned:false,reason:"candidate_not_in_selected_market"});continue;
    }
    if(lower(payload.slotDecision)!=="undecided"||plain(payload.queueControl).permanentExcluded===true||
      ["queued","publish_requested","published","matched","active","unpublish_requested"].includes(priorFront)){
      results.push({candidateId:id,assigned:false,reason:"candidate_not_private_unassigned"});continue;
    }
    eligible.push(id);
  }
  if(!eligible.length)return{ok:true,requested:ids.length,assigned:0,held:0,inconclusive:0,failed:results.length,results,publicPublication:false};
  const inspection=await revalidateCandidateLedgerRows(actorId,{countryCode:scope.country,subdivisionCode:scope.region},eligible,
    {source:"explicit_verified_psom_inspection",reassign:false,reuseFreshValidation:true,freshValidationMinutes:720});
  const verified=[],hardInvalid=[];
  for(const id of eligible){
    const item=array(inspection.results).find(r=>text(r&&r.candidateId)===id);
    if(item&&item.live===true&&item.invalid!==true&&item.inconclusive!==true)verified.push(id);
    else if(item&&item.invalid===true&&item.inconclusive!==true)hardInvalid.push(id);
    else results.push({candidateId:id,assigned:false,inconclusive:true,reason:text(item&&item.reason)||"exact_product_validation_inconclusive"});
  }
  for(const id of hardInvalid){
    try{
      await productCandidateLedgerAction(actorId,{countryCode:scope.country,subdivisionCode:scope.region,candidateId:id,decision:"hold"});
      results.push({candidateId:id,assigned:false,held:true,reason:"verified_invalid_detail_moved_to_hold"});
    }catch(error){results.push({candidateId:id,assigned:false,reason:"hold_transition_failed: "+text(error&&error.message)});}
  }
  let finalCounts=normalizeProductSectionCounts(plain(input&&input.balanceCounts));
  if(verified.length){
    const placement=await productCandidatePsomPlace(actorId,{countryCode:scope.country,subdivisionCode:scope.region,
      candidateIds:verified,balanceCounts:finalCounts});
    if(placement.balanceCounts)finalCounts=placement.balanceCounts;
    for(const item of array(placement.results))results.push(Object.assign({reason:item&&item.error||null},item));
  }
  const assigned=results.filter(r=>r.assigned===true).length,held=results.filter(r=>r.held===true).length,
    inconclusive=results.filter(r=>r.inconclusive===true).length;
  return{ok:true,complete:assigned===ids.length,requested:ids.length,assigned,held,inconclusive,
    failed:results.length-assigned-held-inconclusive,results,publicPublication:false,frontMatchRequired:true,
    country:scope.country,region:scope.region,balanceCounts:finalCounts};
}

async function productCandidateAiRecover(actorId, input) {
  const ids = Array.from(new Set(array(input && input.candidateIds).map(text).filter(Boolean))).slice(0, 12);
  if (!ids.length) { const error = new Error("AI 자동 배치·갱신할 상품 후보를 선택하세요."); error.statusCode = 400; throw error; }
  const result = await revalidateCandidateLedgerRows(actorId, input, ids, {
    source:"ai_auto_placement_refresh", reassign:true, rebalance:true, forceSelectedAi:false,
    // Reuse a recent successful product-page validation. Re-running every remote
    // page check on repeated AI placement clicks caused otherwise valid products
    // to stall on transient 403/429/5xx responses and wasted external requests.
    reuseFreshValidation:true, freshValidationMinutes:720,
    balanceCounts:plain(input && input.balanceCounts),
    tourDiningAutomaticCount:Number(input && input.tourDiningAutomaticCount || 0) || 0
  });
  return Object.assign({ candidateLedger:true }, result);
}
function heldCandidateRecoverySource(candidateInput){
  const candidate=plain(candidateInput),payload=plain(candidate.source_payload),supplier=plain(payload.supplier),card=plain(payload.productCard),readiness=plain(payload.researchReadiness),readinessCard=plain(readiness.productCard),mapping=plain(payload.productMapping),current=ProductRanking.canonicalProductUrl(first(payload.externalProductUrl,payload.productUrl,payload.url,candidate.official_url));
  let supplierSiteUrl=safeUrl(first(supplier.officialUrl,supplier.url,payload.supplierSiteUrl,card.supplierUrl,readinessCard.supplierUrl));
  if(supplierSiteUrl&&ProductRanking.isSpecificProductUrl(supplierSiteUrl))supplierSiteUrl=runtimeProductOrigin(supplierSiteUrl);
  // Previous supplier metadata may refer to a stale or unrelated website.
  // The existing held product host is the only safe same-seller recovery scope.
  if(current&&supplierSiteUrl&&!sameSupplierSite(current,supplierSiteUrl))supplierSiteUrl=runtimeProductOrigin(current);
  if(!supplierSiteUrl&&current)supplierSiteUrl=runtimeProductOrigin(current);
  if(!supplierSiteUrl)return null;
  const sourcePages=[],addSourcePage=(value)=>{const url=safeUrl(value);if(!url||!sameSupplierSite(supplierSiteUrl,url)||ProductRanking.canonicalProductUrl(url)===current)return;if(!sourcePages.includes(url))sourcePages.push(url);};
  [payload.sourcePageUrl,payload.discoverySourcePageUrl,payload.categoryPageUrl,payload.catalogPageUrl,payload.productListUrl,mapping.sourcePageUrl,card.sourcePageUrl,readinessCard.sourcePageUrl].forEach(addSourcePage);
  for(const value of array(payload.sourcePageUrls))addSourcePage(value);
  return{url:supplierSiteUrl,supplierSiteUrl,supplierId:first(supplier.id,payload.supplierId),supplierName:first(supplier.name,payload.supplierName,card.supplierName,readinessCard.supplierName,candidate.title),title:first(supplier.name,payload.supplierName,candidate.title),name:first(supplier.name,payload.supplierName,candidate.title),supplierType:first(supplier.type,payload.supplierType),trustScore:Number(first(supplier.trustScore,payload.supplierTrustScore))||0,supplierDecision:first(supplier.decision,payload.supplierDecision),approvalReady:supplier.approvalReady===true||payload.supplierApprovalReady===true,evidenceReady:supplier.evidenceReady===true||payload.supplierEvidenceReady===true,supplyLane:payload.supplyLane,discoverySource:payload.discoverySource,officialDirectoryUrl:payload.officialDirectoryUrl,sourcePageUrl:sourcePages[0]||"",sourcePageUrls:sourcePages,referenceProductUrl:current||""};
}
async function replacementProductExclusions(scope,candidateIdInput){
  const candidateId=text(candidateIdInput),urls=new Set(),identities=new Set();
  function add(rowInput){const row=plain(rowInput);if(candidateId&&text(row.candidateId||row.id)===candidateId)return;const url=ProductRanking.canonicalProductUrl(productUrl(row)||row.externalProductUrl||row.url);const identity=ProductRanking.productIdentity(row)||text(row.productIdentity);if(url)urls.add(url);if(identity)identities.add(identity);}
  try{for(const row of await persistedProductRows(scope))add(row);}catch(_e){}
  try{
    const job=await productJobRule(scope);
    for(const key of ["resultIdentities","discoveryIdentities","preservedProductIdentities","currentCycleTouchedIdentities","partialQueueStagedIdentities"])for(const value of array(job&&job[key]))if(text(value))identities.add(text(value));
    for(const row of array(job&&job.products))add(row);
  }catch(_e){}
  return{urls,identities};
}
async function replacementProductAlreadyInLedger(scope,productInput,candidateIdInput){
  // The same genuine product may be sold in multiple countries. Only a
  // second registration IN THIS market should block a replacement.
  const candidateId=text(candidateIdInput),url=ProductRanking.canonicalProductUrl(productUrl(productInput));
  if(!url)return{duplicate:true,reason:"replacement_url_missing"};
  try{
    const pageSize=300;
    // A popular shared marketplace URL can have many country records.
    // Do not mistake the first N foreign records for this market's data.
    for(let offset=0;offset<3000;offset+=pageSize){
      const rows=array(await SlotStore.select("gslot_candidates","select=id,official_url,status,source_ref,source_payload&source_ref=eq."+encodeURIComponent(PRODUCT_SOURCE_REF)+"&official_url=eq."+encodeURIComponent(url)+"&order=id.asc&limit="+pageSize+"&offset="+offset));
      const duplicate=rows.find(row=>text(row&&row.id)!==candidateId&&heldCandidateMatchesScope(row,scope));
      if(duplicate)return{duplicate:true,reason:"replacement_already_in_market_ledger",candidateId:text(duplicate.id)};
      if(rows.length<pageSize)return{duplicate:false,reason:null,candidateId:null};
    }
    return{duplicate:true,reason:"market_duplicate_lookup_incomplete",inconclusive:true};
  }catch(_error){return{duplicate:true,reason:"market_duplicate_check_unavailable",inconclusive:true};}
}
// A valid supplier catalogue does not prove that an arbitrary replacement is the
// ORIGINAL held product. Only an immutable product reference may auto-repair the
// existing candidate; another real product is a separate, review-only suggestion.
function heldProductReference(urlInput){
  const url=safeUrl(urlInput);if(!url)return"";
  try{
    const u=new URL(url),keys=new Set(["goodsno","goodsid","productno","productid","productcode","prdno","itemno","itemid","sku","isproductcd"]);
    for(const [key,value] of u.searchParams.entries()){
      const normalized=lower(key).replace(/[_-]/g,"");
      if(keys.has(normalized)&&text(value))return normalized+":"+lower(value);
    }
    return"";
  }catch(_error){return"";}
}
function heldDetailCaseVariants(urlInput){
  const original=safeUrl(urlInput);if(!original)return[];
  const variants=[],known={goodsno:"goodsNo",goodsid:"goodsId",productno:"productNo",productid:"productId",productcode:"productCode",prdno:"prdNo",itemno:"itemNo",itemid:"itemId"};
  try{
    const url=new URL(original);
    for(const [key,value] of url.searchParams.entries()){
      const canonical=known[lower(key).replace(/[_-]/g,"")];
      if(!canonical||key===canonical||!text(value))continue;
      const alternate=new URL(original);const entries=Array.from(alternate.searchParams.entries());alternate.search="";
      for(const [name,part] of entries)alternate.searchParams.append(name===key?canonical:name,part);
      const candidate=safeUrl(alternate.toString());if(candidate&&candidate!==original&&!variants.includes(candidate))variants.push(candidate);
    }
  }catch(_error){}
  return variants.slice(0,3);
}
function heldRecoveryReferenceMatches(originalInput,recoveredInput){
  const original=safeUrl(originalInput),recovered=safeUrl(recoveredInput),reference=heldProductReference(original);
  return !!(reference&&recovered&&sameSupplierSite(original,recovered)&&heldProductReference(recovered)===reference);
}
function heldReplacementSuggestion(rowInput,sourceInput){
  const row=plain(rowInput),source=plain(sourceInput),url=productUrl(row),image=productImageUrl(row),title=first(row.productName,row.title);
  if(!url||!title||!image||!sameSupplierSite(source.supplierSiteUrl,url))return null;
  return{productName:title,productUrl:url,imageUrl:image,supplierName:first(source.supplierName,row.supplierName),status:"page_checked_alternative_requires_administrator_approval"};
}
async function recoverHeldCandidateProduct(candidateInput,scope,optionsInput){
  const candidate=plain(candidateInput),source=heldCandidateRecoverySource(candidate);if(!source)return{ok:false,reason:"supplier_site_missing",suggestions:[]};
  const options=plain(optionsInput),deadline=Number(options.maintenanceDeadline)||0,budget=ms=>!deadline||Date.now()+ms<deadline;
  if(!budget(10000))return{ok:false,reason:"maintenance_recovery_deferred",suggestions:[]};
  const payload=plain(candidate.source_payload),currentUrl=ProductRanking.canonicalProductUrl(first(payload.externalProductUrl,payload.productUrl,payload.url,candidate.official_url)),exclusions=await replacementProductExclusions(scope,text(candidate.id));
  if(currentUrl)exclusions.urls.add(currentUrl);
  if(text(payload.productIdentity))exclusions.identities.add(text(payload.productIdentity));
  for(const value of array(options.excludedCanonicalUrls)){const url=ProductRanking.canonicalProductUrl(value);if(url)exclusions.urls.add(url);}
  for(const value of array(options.excludedProductIdentities))if(text(value))exclusions.identities.add(text(value));
  // Some legacy PHP storefronts use case-sensitive query keys (goodsno vs
  // goodsNo). Preserve the exact immutable product number while probing a
  // bounded corrected URL; never assume a functioning homepage is a product.
  const variants=heldDetailCaseVariants(currentUrl);
  for(const variant of variants){
    if(!budget(9000))return{ok:false,reason:"maintenance_recovery_deferred",suggestions:[]};
    const seed={productUrl:variant,url:variant,productName:"",title:"",sourceTitle:"",imageUrl:"",imageOriginalUrl:"",supplierId:source.supplierId,supplierName:source.supplierName,supplierSiteUrl:source.supplierSiteUrl};
    let verified=null;
    try{const response=await RegionalSelector.inspectProductResearchStep([seed],{country:scope.country,region:scope.region,timeoutMs:5500,allowSupplierRecovery:false});verified=plain(array(response&&response.items)[0]);}catch(_error){verified=null;}
    const resolved=ProductRanking.canonicalProductUrl(productUrl(verified)),finalUrl=safeUrl(first(verified&&verified.verifiedDetailPageUrl,resolved));
    if(!verified||!candidateRuntimeHealth(verified).live||verified.inspectionComplete!==true||verified.sameSupplierSite===false||!productImageUrl(verified)||!ProductRanking.isSpecificProductUrl(resolved))continue;
    if(!heldRecoveryReferenceMatches(currentUrl,resolved)||!heldRecoveryReferenceMatches(currentUrl,finalUrl))continue;
    const globalCheck=await replacementProductAlreadyInLedger(scope,verified,text(candidate.id));if(globalCheck.duplicate===true)continue;
    return{ok:true,kind:"same_product_url_repair",product:verified,source,currentUrl,recoveredUrl:resolved,verifiedDetailPageUrl:finalUrl,suggestions:[],checkedVariants:variants.length};
  }
  // Supplier discovery is intentionally independent of regional brand names.
  // Search official catalogues using the original source-page hints, then
  // inspect real detail pages. A different product ID must NOT overwrite the
  // original candidate, even if its title or photograph looks similar.
  if(!budget(12000))return{ok:false,reason:"maintenance_recovery_deferred",suggestions:[]};
  let discovery=null;try{discovery=await RegionalSelector.discoverSupplierProductsStep(source,{country:scope.country,region:scope.region,limit:120,timeoutMs:8500,recoveryMode:false});}catch(_error){discovery=null;}
  let rows=array(discovery&&discovery.items);
  if(rows.length<48&&budget(15000)){
    try{const fallback=await fallbackDiscoverSupplierProducts(source,scope),seen=new Set(rows.map(row=>ProductRanking.canonicalProductUrl(productUrl(row))).filter(Boolean));for(const item of array(fallback&&fallback.items)){const url=ProductRanking.canonicalProductUrl(productUrl(item));if(url&&!seen.has(url)){seen.add(url);rows.push(item);}}}catch(_error){}
  }
  let pool=RegionalSelector.prepareProductInspectionPool(rows,{limit:120}).filter(row=>{
    const url=ProductRanking.canonicalProductUrl(row&&row.productUrl),identity=ProductRanking.productIdentity(row);
    return !!url&&!exclusions.urls.has(url)&&(!identity||!exclusions.identities.has(identity))&&sameSupplierSite(source.supplierSiteUrl,url);
  });
  if(!pool.length)return{ok:false,reason:"replacement_product_not_found",suggestions:[],excludedUrls:exclusions.urls.size,excludedIdentities:exclusions.identities.size};
  // First validate exact product-number matches; the remaining catalogue is
  // sampled only to propose alternatives for administrator review.
  const originalRef=heldProductReference(currentUrl),exact=originalRef?pool.filter(row=>heldProductReference(productUrl(row))===originalRef):[];
  const others=pool.filter(row=>!exact.includes(row));
  const rotation=(parseInt(sha256(text(candidate.id)+"|"+currentUrl).slice(0,8),16)+Math.max(0,Number(options.pass)||0)*24)%Math.max(others.length,1);
  pool=exact.concat(others.slice(rotation).concat(others.slice(0,rotation))).slice(0,options.reviewMaxInspectionCandidates===8?8:24);
  const suggestions=[];
  for(let offset=0;offset<pool.length;offset+=4){
    if(!budget(9000))return{ok:false,reason:"maintenance_recovery_deferred",suggestions};
    let checked=null;try{checked=await RegionalSelector.inspectProductResearchStep(pool.slice(offset,offset+4),{country:scope.country,region:scope.region,timeoutMs:5000,allowSupplierRecovery:false});}catch(_error){checked=null;}
    const liveRows=array(checked&&checked.items).filter(item=>{
      if(!candidateRuntimeHealth(item).live||item.inspectionComplete!==true||item.sameSupplierSite===false||!ProductRanking.isSpecificProductUrl(productUrl(item)))return false;
      const url=ProductRanking.canonicalProductUrl(productUrl(item)),identity=ProductRanking.productIdentity(item);
      return !!url&&sameSupplierSite(source.supplierSiteUrl,url)&&!exclusions.urls.has(url)&&(!identity||!exclusions.identities.has(identity));
    });
    for(const live of liveRows){
      const globalCheck=await replacementProductAlreadyInLedger(scope,live,text(candidate.id));if(globalCheck.duplicate===true)continue;
      const resolved=ProductRanking.canonicalProductUrl(productUrl(live)),finalUrl=safeUrl(first(live.verifiedDetailPageUrl,resolved));
      if(heldRecoveryReferenceMatches(currentUrl,resolved)&&heldRecoveryReferenceMatches(currentUrl,finalUrl)){
        return{ok:true,kind:"same_product_reference_recovered",product:live,source,currentUrl,recoveredUrl:resolved,suggestions,checkedVariants:variants.length};
      }
      const suggestion=heldReplacementSuggestion(live,source);
      if(suggestion&&suggestions.length<5&&!suggestions.some(row=>row.productUrl===suggestion.productUrl))suggestions.push(suggestion);
    }
  }
  return{ok:false,reason:suggestions.length?"alternative_products_require_administrator_review":"same_product_not_verified",suggestions,excludedUrls:exclusions.urls.size,excludedIdentities:exclusions.identities.size,checkedVariants:variants.length};
}



// Historical URLs are merely original-source evidence. They are never deemed
// current/live unless the independent detail-page inspector succeeds. Look up
// by immutable ledger id AND the complete product title, not seller/brand alone.
function normalizedHeldEvidenceTitle(value){
  return text(value).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu,"");
}
function historicalHeldOriginal(candidateInput){
  const candidate=plain(candidateInput),payload=plain(candidate.source_payload),row=plain(plain(OriginalProductEvidence).entries)[text(candidate.id)];
  const name=first(candidate.title,payload.productName,payload.title),url=ProductRanking.canonicalProductUrl(row.url);
  const expected=normalizedHeldEvidenceTitle(name),recorded=normalizedHeldEvidenceTitle(row.name);
  if(!expected||!recorded||expected!==recorded||!url||!ProductRanking.isSpecificProductUrl(url))return null;
  const current=safeUrl(first(payload.externalProductUrl,payload.productUrl,payload.url,candidate.official_url));
  const supplierSite=safeUrl(first(plain(payload.supplier).officialUrl,payload.supplierSiteUrl));
  // If the current/detail or trusted seller URL exists, historical evidence
  // cannot silently redirect to a different merchant's domain.
  if(current&&!sameSupplierSite(current,url))return null;
  if(!current&&supplierSite&&!sameSupplierSite(supplierSite,url))return null;
  return{url,name:text(row.name),source:"historical_exact_candidate_id_and_title",imageUrl:ProductRanking.safeProductImageUrl(row.imageUrl)};
}
function verifiedHeldInspection(itemInput,originalUrl,expectedUrl){
  const item=plain(itemInput),candidateUrl=ProductRanking.canonicalProductUrl(productUrl(item));
  if(!candidateUrl||!ProductRanking.isSpecificProductUrl(candidateUrl)||
     !item.productPageLive||item.inspectionComplete!==true||item.sameSupplierSite!==true||
     !productImageUrl(item)||!first(item.productName,item.title)||
     ProductRanking.isGenericProductName(first(item.productName,item.title))||!candidateRuntimeHealth(item).live)return false;
  const expected=ProductRanking.canonicalProductUrl(expectedUrl),source=ProductRanking.canonicalProductUrl(originalUrl);
  if(!expected||!sameSupplierSite(expected,candidateUrl))return false;
  // Only the same, immutable vendor item reference may survive redirects.
  const expectedId=ProductRanking.productIdFromUrl(expected),actualId=ProductRanking.productIdFromUrl(candidateUrl);
  const expectedReference=heldProductReference(expected),actualReference=heldProductReference(candidateUrl);
  if(!((expectedReference&&expectedReference===actualReference)||(expectedId&&expectedId===actualId)))return false;
  const detail=ProductRanking.canonicalProductUrl(first(item.verifiedDetailPageUrl,candidateUrl));
  if(!detail||!sameSupplierSite(expected,detail)||
     !((expectedReference&&heldProductReference(detail)===expectedReference)||(expectedId&&ProductRanking.productIdFromUrl(detail)===expectedId)))return false;
  // A changed original item number is acceptable ONLY with an independent
  // immutable candidate+name historical proof (checked by caller).
  return !source||sameSupplierSite(source,candidateUrl);
}
async function twoStepHeldProductRecovery(candidateInput,scope,sourceInput,currentInput){
  const candidate=plain(candidateInput),source=plain(sourceInput),current=ProductRanking.canonicalProductUrl(currentInput);
  const historical=historicalHeldOriginal(candidate),attempts=[];
  if(historical&&historical.url!==current){
    const seed=Object.assign({},source,{id:text(candidate.id),candidateId:text(candidate.id),
      productUrl:historical.url,url:historical.url,productName:historical.name,title:historical.name,
      imageUrl:"",imageOriginalUrl:""});
    let inspected={};
    try{const result=await RegionalSelector.inspectProductResearchStep([seed],{country:scope.country,region:scope.region,timeoutMs:6000,allowSupplierRecovery:false});inspected=plain(array(result&&result.items)[0]);}
    catch(_error){attempts.push("historical_url_inspection_network_failure");}
    if(verifiedHeldInspection(inspected,current,historical.url)){
      const recoveredUrl=ProductRanking.canonicalProductUrl(productUrl(inspected));
      const duplicate=await replacementProductAlreadyInLedger(scope,inspected,text(candidate.id));
      if(duplicate.duplicate!==true)return{verified:true,url:recoveredUrl,product:inspected,source:historical.source,previousUrl:current};
      attempts.push(duplicate.reason||"duplicate_product_url");
    }else attempts.push("historical_original_url_not_live_verified");
  }
  // Bounded vendor-catalog search is the fallback when the historical detail
  // page cannot be confirmed. It can propose alternatives, but only the very
  // same item reference may be accepted as a recovered original.
  if(current&&ProductRanking.isSpecificProductUrl(current)){
    let recovered={};
    try{recovered=plain(await recoverHeldCandidateProduct(candidate,scope,{reviewMaxInspectionCandidates:8}));}
    catch(_error){attempts.push("supplier_catalog_recovery_network_failure");}
    if(recovered.ok===true&&["same_product_url_repair","same_product_reference_recovered"].includes(recovered.kind)&&
       heldRecoveryReferenceMatches(current,recovered.recoveredUrl)&&
       verifiedHeldInspection(recovered.product,current,recovered.recoveredUrl)){
      return{verified:true,url:ProductRanking.canonicalProductUrl(recovered.recoveredUrl),product:plain(recovered.product),source:recovered.kind,previousUrl:current};
    }
    attempts.push(recovered.reason||"same_product_not_verified");
  }
  return{verified:false,reason:attempts.length?Array.from(new Set(attempts)).join("|"):"same_product_original_proof_missing",historicalFound:!!historical};
}

// Two-step product review: proof is stored in a PRIVATE per-product policy, not
// as a candidate decision. Verification may NEVER demote, stage, place or publish.
// Only a later explicit administrator restore request can move an approved row.
const VERIFIED_REVIEW_SCHEMA="igdc-private-product-two-step-verification.v1";
const VERIFIED_REVIEW_MAX_AGE=24*60*60*1000;
function verifiedReviewKey(scope,bucket,itemId){
  return "igdc_private_product_verified_review_"+lower(scope.country)+"_"+lower(scope.region||"NATIONWIDE").replace(/[^a-z0-9_-]/g,"_")+"_"+bucket+"_"+sha256(text(itemId)).slice(0,28);
}
async function verifiedReviewGet(scope,bucket,itemId){
  const id=verifiedReviewKey(scope,bucket,itemId),rows=await SlotStore.select("gslot_policies","select=id,rule&id=eq."+encodeURIComponent(id)+"&limit=1"),rule=plain(array(rows)[0]&&array(rows)[0].rule);
  return rule.schema===VERIFIED_REVIEW_SCHEMA&&rule.bucket===bucket&&text(rule.itemId)===text(itemId)?rule:{};
}
async function verifiedReviewSave(scope,actor,bucket,itemId,proof){
  const id=verifiedReviewKey(scope,bucket,itemId),now=iso(),rule=Object.assign({schema:VERIFIED_REVIEW_SCHEMA,bucket,itemId:text(itemId)},plain(proof),{updatedAt:now,updatedBy:actor});
  await SlotStore.insert("gslot_policies",{id,name:"관리자 상품 정상 검증 결과",scope_hub:"country-private-product-verified-review",scope_country:scope.country,scope_region:scope.region==="NATIONWIDE"?null:scope.region,enabled:true,rule,updated_at:now,updated_by:actor},"resolution=merge-duplicates,return=minimal");
  return rule;
}
function verifiedReviewFresh(proof,url,jobId){
  const checked=Date.parse(text(proof.checkedAt)),now=Date.now(),canonical=ProductRanking.canonicalProductUrl(url);
  const urlMatched=proof.sourceUrlFingerprint?text(proof.sourceUrlFingerprint)===sha256(canonical):
    ProductRanking.canonicalProductUrl(proof.productUrl)===canonical;
  return proof.state==="verified"&&Number.isFinite(checked)&&checked<=now+300000&&now-checked<VERIFIED_REVIEW_MAX_AGE
    &&urlMatched&&(!jobId||text(proof.jobId)===text(jobId));
}
// Read review classes in bounded batches.  This is *read-only* and is scoped
// to the explicit country and region: a country switch never reuses old classifications.
async function verifiedReviewInventory(scope, bucket, requestedIds) {
  const ids=Array.from(new Set(array(requestedIds).map(text).filter(Boolean))).slice(0,100), records=new Map();
  for(let offset=0;offset<ids.length;offset+=25){
    const group=ids.slice(offset,offset+25), keys=group.map(id=>verifiedReviewKey(scope,bucket,id));
    const filter="select=id,rule&id=in.("+keys.map(key=>'"'+key+'"').join(",")+")&limit=100";
    const rows=array(await SlotStore.select("gslot_policies",filter));
    for(const row of rows){const proof=plain(row.rule);if(proof.schema===VERIFIED_REVIEW_SCHEMA&&proof.bucket===bucket&&group.includes(text(proof.itemId)))records.set(text(proof.itemId),proof);}
  }
  return ids.map(id=>{const proof=plain(records.get(id));let state=text(proof.state)||"pending";
    const checked=Date.parse(text(proof.checkedAt));
    if(state==="verified"&&(!Number.isFinite(checked)||Date.now()-checked>=VERIFIED_REVIEW_MAX_AGE))state="pending";
    // A previous success is not used after it expires; a fresh proof is
    // checked again by the server at the time of the restore call.
    return{id,state,checkedAt:proof.checkedAt||null,verifiedUrl:state==="verified"?text(proof.verifiedUrl):null,
      urlRepaired:proof.urlRepaired===true,deletedAt:proof.urlDeletedAt||null,
      recoverySource:text(proof.recoverySource),reasons:array(proof.reasons)};
  });
}
function heldCandidateMatchesScope(candidate,scope){
  const payload=plain(candidate&&candidate.source_payload),market=plain(payload.marketScope),supply=plain(payload.countrySupply);
  const country=normalizeCountry(first(market.marketCountry,supply.country,plain(payload.approvedPlacement).country));
  const region=normalizeRegion(first(market.marketRegion,supply.region,plain(payload.approvedPlacement).region,"NATIONWIDE"),country)||"NATIONWIDE";
  return !!country&&country===scope.country&&region===scope.region;
}
async function heldCandidateNoPublicAssignment(candidate,scope){
  const id=text(candidate.id),payload=plain(candidate.source_payload),publication=plain(payload.frontPublication);
  if(text(publication.status)&&!["unmatched","unpublished","cancelled","draft"].includes(lower(publication.status)))return false;
  const assignments=await frontSyncSelectByCandidate("gslot_slot_assignments","id,candidate_id,country_code,region_code,publication_status",[id]);
  // Do not clear URLs while ANY slot assignment remains, regardless of region.
  return array(assignments).length===0;
}
// In the latest-product *explicit* restore path a research proposal is NOT an
// administrator placement. The generic establishedCandidate guard intentionally
// treats even legacy placement fields as protected for AI processes, but the
// research preview writes a proposalOnly placement for an UNASSIGNED candidate.
// Do not confuse those two concepts when restoring into the C-stage pool.
function latestRestoreHasConfirmedAuthority(rowInput){
  const row=plain(rowInput),p=plain(row.source_payload),control=plain(p.managementControl),front=plain(p.frontPublication),placement=plain(p.placement);
  const hasRealPlacement=(value)=>{const item=plain(value);return !!(item.page&&(item.sectionKey||item.section||item.key)&&item.proposalOnly!==true);};
  return lower(p.slotDecision)==="slot_candidate"||hasRealPlacement(p.approvedPlacement)||hasRealPlacement(p.selectedPlacement)||
    hasRealPlacement(p.primaryPlacement)||
    (hasRealPlacement(placement)&&placement.proposalOnly!==true)||
    control.administratorLocked===true||control.aiReclassificationAllowed===false||
    plain(p.queueControl).permanentExcluded===true||p.publicPublication===true||
    ["queued","publish_requested","matched","published","active","unpublish_requested","unpublish_failed"].includes(lower(front.status))||
    ["approved","revenue_ready","enrollable","published","active"].includes(lower(row.status));
}
// Reuse only evidence persisted by THIS product-research job. A browser-provided
// "inspected" flag never authorizes candidate registration. If the durable
// inspection proof is stale/incomplete, inspect the exact detail page again.
function reusableLatestResearchInspection(sourceInput,job,url){
  const source=plain(sourceInput),checked=Date.parse(text(source.inspectedAt)),now=Date.now();
  if(text(source.researchCycleJobId)!==text(job&&job.jobId)||!Number.isFinite(checked)||checked>now+300000||now-checked>=VERIFIED_REVIEW_MAX_AGE)return false;
  const canonical=ProductRanking.canonicalProductUrl(url),observed=ProductRanking.canonicalProductUrl(productUrl(source));
  if(!canonical||canonical!==observed||!ProductRanking.isSpecificProductUrl(canonical))return false;
  if(source.inspectionComplete!==true||source.productPageLive!==true||source.sameSupplierSite!==true||!productImageUrl(source))return false;
  const title=first(source.productName,source.title);
  if(!title||ProductRanking.isGenericProductName(title)||candidateRuntimeHealth(source).live!==true)return false;
  return true;
}
async function verifyLatestDuringExplicitRestore(scope,actor,id,sourceInput,url,job){
  // The operator has explicitly requested restoration; this path cannot run
  // from ordinary research, background automation or a preview-only action.
  const source=plain(sourceInput),reuse=reusableLatestResearchInspection(source,job,url);
  let inspected=source;
  if(!reuse){
    let response;
    try{response=await RegionalSelector.inspectProductResearchStep([Object.assign({},source,{id,candidateId:id})],{
      country:scope.country,region:scope.region,timeoutMs:5500,allowSupplierRecovery:false
    });}catch(error){return{ok:false,reason:"current_product_verification_unavailable"};}
    inspected=plain(array(response&&response.items)[0]);
  }
  const exactUrl=ProductRanking.canonicalProductUrl(url),confirmedUrl=ProductRanking.canonicalProductUrl(productUrl(inspected));
  const title=first(inspected.productName,inspected.title);
  if(!exactUrl||exactUrl!==confirmedUrl||!ProductRanking.isSpecificProductUrl(exactUrl)||
     inspected.inspectionComplete!==true||inspected.productPageLive!==true||inspected.sameSupplierSite!==true||
     !productImageUrl(inspected)||!title||ProductRanking.isGenericProductName(title)||
     candidateRuntimeHealth(inspected).live!==true){
    return{ok:false,reason:reuse?"stored_inspection_failed_quality_gate":"fresh_exact_product_verification_required"};
  }
  const checkedAt=iso(),record={state:"verified",checkedAt,productUrl:url,
    sourceUrlFingerprint:sha256(exactUrl),jobId:job.jobId,verifiedUrl:url,urlRepaired:false,
    verifiedProductName:title,verifiedImageUrl:productImageUrl(inspected),
    recoverySource:reuse?"same_cycle_inspection_reused":"live_detail_inspection_on_explicit_restore",
    reasons:[reuse?"same_cycle_inspection_evidence_reused":"exact_detail_url_live_reverified"],
    inspectionComplete:true,productPageLive:true,originalLedgerPreserved:true,automaticRestoration:false};
  await verifiedReviewSave(scope,actor,"latest",id,record);
  return{ok:true,proof:record,reused:reuse};
}
// Explicit A/B -> C hand-off for a single verified latest product.
// No Front Match, assignment, PSOM mutation, research-job rewrite or AI review
// side-effect. This is intentionally independent of syncProductResearchPreview.
async function restoreVerifiedLatestCandidate(actor,scope,sourceInput,proofInput){
  const source=plain(sourceInput),proof=plain(proofInput),url=ProductRanking.canonicalProductUrl(productUrl(source));
  if(!url||!ProductRanking.isSpecificProductUrl(url)||
     proof.state!=="verified"||ProductRanking.canonicalProductUrl(proof.verifiedUrl)!==url||
     !text(proof.verifiedImageUrl)||!text(proof.verifiedProductName)){
    return {state:"skipped",reason:"verified_exact_product_evidence_missing"};
  }
  // Resolve the country/region-scoped candidate ID first.  A seller URL can be
  // sold into more than one market: never rewrite another market's ledger row.
  const candidateId=productCandidateId(scope,source);
  if(!candidateId)return {state:"skipped",reason:"product_identity_missing"};
  const fields="select=id,status,source_ref,source_payload,official_url,title,thumbnail_url";
  let existing=array(await SlotStore.select("gslot_candidates",fields+"&id=eq."+encodeURIComponent(candidateId)+"&limit=1"))[0]||null;
  if(!existing){
    const sameUrl=array(await SlotStore.select("gslot_candidates",fields+
      "&source_ref=eq."+encodeURIComponent(PRODUCT_SOURCE_REF)+
      "&official_url=eq."+encodeURIComponent(url)+"&limit=30"));
    existing=sameUrl.find(row=>heldCandidateMatchesScope(row,scope))||null;
  }
  const targetId=text(existing&&existing.id)||candidateId;
  if(existing&&text(existing.source_ref)!==PRODUCT_SOURCE_REF)
    return {state:"preserved",candidateId:targetId,reason:"other_source_candidate_preserved"};
  const assignments=array(await SlotStore.select("gslot_slot_assignments",
    "select=id&candidate_id=eq."+encodeURIComponent(targetId)+"&limit=1"));
  if(assignments.length)return {state:"preserved",candidateId:targetId,reason:"existing_slot_assignment_preserved"};
  const old=plain(existing&&existing.source_payload),oldQueue=plain(old.queueControl),oldDecision=lower(old.slotDecision);
  const priorExplicitRestore=oldQueue.action==="verified_latest_restore"&&oldDecision==="undecided"&&
    !plain(old.approvedPlacement).page&&!plain(old.selectedPlacement).page&&
    !plain(old.primaryPlacement).page&&!old.publicPublication;
  const already=existing&&lower(existing.status)==="approval_pending"&&priorExplicitRestore&&
    !oldQueue.hiddenFromCountryQueue&&!oldQueue.permanentExcluded;
  if(existing&&(!heldCandidateMatchesScope(existing,scope)||
    (latestRestoreHasConfirmedAuthority(existing)&&!priorExplicitRestore)||
    !["","undecided"].includes(oldDecision)||
    oldQueue.hiddenFromCountryQueue===true||oldQueue.permanentExcluded===true||
    ["removed","hold","rejected","suppressed","published","active"].includes(lower(existing.status)))){
    return {state:"preserved",candidateId:targetId,reason:"existing_administrator_decision_preserved"};
  }
  if(already)return {state:"already_registered",candidateId:targetId,reason:"already_in_unassigned_candidate_ledger"};
  const checked=Object.assign({},source,{
    productName:text(proof.verifiedProductName),title:text(proof.verifiedProductName),
    imageUrl:text(proof.verifiedImageUrl),imageOriginalUrl:text(proof.verifiedImageUrl),
    inspectionComplete:true,productPageLive:true,sameSupplierSite:true,
    researchStatus:"ready_for_admin_review"
  });
  const now=iso(),base=preserveOrMarkNewForeignCandidate(productCandidatePayload(actor,scope,checked,"research_pending"),scope,existing);
  // The stored selection proposal stays informational only.  No 20-section
  // assignment is made by this explicit unassigned-queue registration.
  const payload=existing?Object.assign({},old):base;
  payload.slotDecision="undecided";
  payload.approvedPlacement=null;payload.selectedPlacement=null;payload.primaryPlacement=null;
  payload.placement=Object.assign({},plain(payload.placement),{proposalOnly:true,administratorSelected:false,aiSelected:false,publicationPending:false,publicPublication:false});
  payload.queueControl=Object.assign({},plain(payload.queueControl),{
    schema:"igdc-private-product-queue-control.v1",action:"verified_latest_restore",
    hiddenFromCountryQueue:false,permanentExcluded:false,rediscoveryAllowed:true,
    restoredAt:now,restoredBy:actor
  });
  payload.review=Object.assign({},plain(payload.review),{
    state:"research_pending",nextGate:"administrator_product_selection",
    verifiedAt:text(proof.checkedAt),explicitOperatorRestore:true
  });
  payload.managementControl=Object.assign({},plain(payload.managementControl),{
    source:"administrator_verified_restore",administratorLocked:true,aiReclassificationAllowed:false,
    decidedAt:now,decidedBy:actor
  });
  payload.marketScope={marketCountry:scope.country,marketRegion:scope.region};
  payload.countrySupply=Object.assign({},plain(payload.countrySupply),{country:scope.country,region:scope.region});
  payload.publicPublication=false;payload.automaticImport=false;
  // For a brand new row use the tested canonical product card. For a legacy
  // undecided row preserve all other administrator-entered fields.
  if(!existing){
    payload.id=targetId;payload.productName=text(proof.verifiedProductName);
    payload.title=text(proof.verifiedProductName);
    payload.productUrl=url;payload.externalProductUrl=url;payload.url=url;
    payload.imageUrl=text(proof.verifiedImageUrl);payload.image=text(proof.verifiedImageUrl);
    payload.thumb=text(proof.verifiedImageUrl);
  }
  const patch={status:"approval_pending",source_payload:payload,updated_at:now};
  if(existing){
    // A pre-existing undecided candidate might carry curated title/thumbnail.
    // Never replace those merely because a new inspection was successful.
    await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(targetId),patch);
  }else{
    await SlotStore.insert("gslot_candidates",{
      id:targetId,kind:"product",title:text(proof.verifiedProductName),
      official_url:url,thumbnail_url:text(proof.verifiedImageUrl),
      status:"approval_pending",source_ref:PRODUCT_SOURCE_REF,
      description:"Private researched product awaiting administrator section selection.",
      owner_note:"Administrator verified product registration; no Front Match or publication.",
      source_payload:payload,created_at:now,created_by:actor,updated_at:now
    },"return=minimal");
  }
  // Read-after-write is REQUIRED. A 2xx response with zero updated records
  // must never be mistaken for a successful C-stage hand-off.
  const saved=array(await SlotStore.select("gslot_candidates",fields+
    "&id=eq."+encodeURIComponent(targetId)+"&limit=1"))[0];
  const q=plain(plain(saved&&saved.source_payload).queueControl);
  const actual=plain(saved&&saved.source_payload);
  if(!saved||text(saved.source_ref)!==PRODUCT_SOURCE_REF||
     lower(saved.status)!=="approval_pending"||lower(actual.slotDecision)!=="undecided"||
     q.action!=="verified_latest_restore"||q.hiddenFromCountryQueue===true||
     !heldCandidateMatchesScope(saved,scope)){
    return {state:"failed",candidateId:targetId,reason:"candidate_write_not_confirmed_by_ledger_readback"};
  }
  return {state:"restored",candidateId:targetId,reason:existing?"existing_unassigned_registered":"new_unassigned_registered"};
}

async function productVerifiedReviewAction(actorId,input){
  const scope=researchScope(input),actor=text(actorId)||"administrator",bucket=lower(input&&input.bucket)==="latest"?"latest":"hold",operation=lower(input&&input.operation),ids=Array.from(new Set(array(input&&input.ids).map(text).filter(Boolean))).slice(0,operation==="inventory"?100:8);
  if(!ids.length){const error=new Error("검증하거나 복귀할 상품을 선택하세요.");error.statusCode=400;throw error;}
  if(!["verify","restore","status","inventory","classify_incomplete","return_hold","delete_url"].includes(operation)){const error=new Error("상품 검증 작업을 확인하세요.");error.statusCode=400;throw error;}
  if(operation==="inventory")return{ok:true,bucket,operation,results:await verifiedReviewInventory(scope,bucket,ids)};
  if(["classify_incomplete","return_hold","delete_url"].includes(operation)&&bucket!=="hold"){
    const error=new Error("불완전상품 분류·URL 삭제는 보류상품에서만 허용됩니다.");error.statusCode=400;throw error;
  }
  const job=bucket==="latest"?await loadProductResearchJob(scope):null;
  if(bucket==="latest"&&(!job||job.schema!==PRODUCT_JOB_SCHEMA)){const error=new Error("최신 상품 조사 기록을 찾을 수 없습니다.");error.statusCode=404;throw error;}
  const latest=bucket==="latest"?(job.resultStorage==="chunked_v1"?await resolveChunkedProductSelection(job,{productIds:ids,productRefs:array(input&&input.productRefs)}):array(job.products).filter((row)=>productSelectionMatches(row,new Set(ids)))):[];
  const latestByAlias=new Map();for(const row of latest)for(const alias of productSelectionAliases(row))latestByAlias.set(alias,row);
  const held=bucket==="hold"?await frontSyncSelectCandidates(ids):[],heldById=new Map(array(held).map((row)=>[text(row&&row.id),row]));
  const results=[];
  for(const id of ids){
    try{
      const candidate=plain(heldById.get(id)),payload=plain(candidate.source_payload),candidateState=lower(payload.slotDecision),
        source=bucket==="hold"?(candidateRuntimeProduct(candidate,scope)||{}):plain(latestByAlias.get(id)),
        url=productUrl(source),proof=await verifiedReviewGet(scope,bucket,id),jobId=bucket==="latest"?job.jobId:null;
      if((bucket==="hold"&&(!text(candidate.id)||candidateState!=="hold"||plain(payload.queueControl).permanentExcluded===true||!heldCandidateMatchesScope(candidate,scope)))||
         (bucket==="latest"&&(!Object.keys(source).length||!url))){results.push({id,state:"skipped",reason:"item_missing_or_not_in_expected_list"});continue;}
      // Protected incomplete items are never silently revalidated, restored or
      // deleted by a generalized AI action.  An operator must explicitly return
      // the item to hold before running a new AI verification.
      if(proof.state==="incomplete"||proof.state==="url_deleted"){
        if(operation==="return_hold"){
          const record=Object.assign({},proof,{state:"pending",reasons:["administrator_returned_for_reverification"],reviewReturnedAt:iso(),reviewReturnedBy:actor});
          await verifiedReviewSave(scope,actor,bucket,id,record);
          results.push({id,state:"pending",reason:"returned_to_hold"});continue;
        }
        if(operation==="delete_url"&&proof.state==="incomplete"){
          // A later research pass must not turn a deletion confirmation for the
          // formerly reviewed URL into deletion of a newly corrected URL.
          if(text(proof.sourceUrlFingerprint)!==sha256(ProductRanking.canonicalProductUrl(url))||
             (proof.candidateTitle&&normalizedHeldEvidenceTitle(proof.candidateTitle)!==normalizedHeldEvidenceTitle(candidate.title))){
            results.push({id,state:"preserved",reason:"candidate_url_or_identity_changed_reverify_first"});continue;
          }
          if(input&&input.confirmation!=="DELETE_INCOMPLETE_URL"){
            results.push({id,state:"failed",reason:"explicit_url_deletion_confirmation_required"});continue;
          }
          if(!(await heldCandidateNoPublicAssignment(candidate,scope))){
            results.push({id,state:"preserved",reason:"front_or_slot_assignment_must_be_removed_separately"});continue;
          }
          // Delete only the private held item's active destination fields. Do
          // not destroy the candidate or any other country's publication.
          const previousUrl=first(payload.externalProductUrl,payload.productUrl,payload.url,candidate.official_url);
          const now=iso(),next=Object.assign({},payload,{
            externalProductUrl:null,productUrl:null,url:null,verifiedDetailPageUrl:null,productDetailUrl:null,
            originalProductUrl:null,originalUrl:null,checkoutUrl:null,officialProductUrl:null,productPageUrl:null,
            detailUrl:null,purchaseUrl:null,orderUrl:null,productLink:null,productPageLive:false,inspectionComplete:false,
            researchStatus:"incomplete_url_removed",slotDecision:"hold",
            runtimeValidation:Object.assign({},plain(payload.runtimeValidation),{exactProductUrl:null,state:"incomplete",live:false,dead:false,inconclusive:true}),
            productCard:Object.assign({},plain(payload.productCard),{productUrl:null,url:null,checkoutUrl:null,officialProductUrl:null,productPageUrl:null,detailUrl:null,purchaseUrl:null,orderUrl:null,productLink:null}),
            researchReadiness:Object.assign({},plain(payload.researchReadiness),{productCard:Object.assign({},plain(plain(payload.researchReadiness).productCard),{productUrl:null,url:null,checkoutUrl:null,officialProductUrl:null,productPageUrl:null,detailUrl:null,purchaseUrl:null,orderUrl:null,productLink:null})}),
            incompleteUrlRemoval:{removedAt:now,removedBy:actor,priorUrlFingerprint:sha256(ProductRanking.canonicalProductUrl(previousUrl)),reason:"administrator_confirmed_incomplete_url_deletion",originalCandidatePreserved:true},
            managementControl:Object.assign({},plain(payload.managementControl),{administratorLocked:true,aiReclassificationAllowed:false})
          });
          // Only URL and related card references change; title/image/row ID
          // remain for audit and a later manual supplier re-research.
          await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(id),{official_url:null,source_payload:next,updated_at:now});
          await verifiedReviewSave(scope,actor,bucket,id,Object.assign({},proof,{state:"url_deleted",verifiedUrl:null,urlDeletedAt:now,urlDeletedBy:actor,productUrl:"",reasons:["administrator_confirmed_incomplete_url_deletion"]}));
          results.push({id,state:"url_deleted",deletedAt:now});continue;
        }
        results.push({id,state:proof.state,reasons:array(proof.reasons),reason:"operator_classification_locked"});continue;
      }
      if(operation==="classify_incomplete"){
        const lastCheck=Date.parse(text(proof.checkedAt));
        const matchedProof=text(proof.sourceUrlFingerprint)===sha256(ProductRanking.canonicalProductUrl(url))&&
          (!proof.candidateTitle||normalizedHeldEvidenceTitle(proof.candidateTitle)===normalizedHeldEvidenceTitle(candidate.title));
        if(!matchedProof||!Number.isFinite(lastCheck)||Date.now()-lastCheck>=VERIFIED_REVIEW_MAX_AGE){
          results.push({id,state:"skipped",reason:"reverify_current_candidate_before_classification"});continue;
        }
        if(!["invalid","inconclusive"].includes(text(proof.state))){results.push({id,state:"skipped",reason:"ai_review_must_first_find_invalid_or_inconclusive"});continue;}
        const approved=Object.assign({},proof,{state:"incomplete",classifiedAt:iso(),classifiedBy:actor,automaticDeletion:false,
          reasons:Array.from(new Set(array(proof.reasons).concat(["administrator_classified_incomplete"]))) });
        await verifiedReviewSave(scope,actor,bucket,id,approved);
        results.push({id,state:"incomplete",reasons:approved.reasons});continue;
      }
      if(["delete_url","return_hold"].includes(operation)){results.push({id,state:"skipped",reason:"classify_incomplete_first"});continue;}
      let fresh=verifiedReviewFresh(proof,url,jobId)&&
        (bucket!=="hold"||!proof.candidateTitle||normalizedHeldEvidenceTitle(proof.candidateTitle)===normalizedHeldEvidenceTitle(candidate.title));
      // Explicit latest-list restore can consume recent, server-persisted
      // research inspection evidence. Without it, re-verify the exact product
      // URL before any ledger write; the separate Verify button is optional.
      if(operation==="restore"&&bucket==="latest"&&!fresh){
        const prepared=await verifyLatestDuringExplicitRestore(scope,actor,id,source,url,job);
        if(!prepared.ok){results.push({id,state:"skipped",reason:prepared.reason});continue;}
        fresh=verifiedReviewFresh(prepared.proof,url,jobId);
      }
      if(operation==="status"){
        results.push({id,state:fresh?"verified":"pending",checkedAt:proof.checkedAt||null,
          verifiedUrl:fresh?proof.verifiedUrl||url:null,urlRepaired:fresh&&proof.urlRepaired===true,recoverySource:fresh?proof.recoverySource||"":null,
          lastState:text(proof.state)||null,reasons:array(proof.reasons)});continue;
      }
      if(operation==="verify"){
        let inspected={};
        if(url&&ProductRanking.isSpecificProductUrl(url)){
          const seed=Object.assign({},source,{id,candidateId:id});
          try{const check=await RegionalSelector.inspectProductResearchStep([seed],{country:scope.country,region:scope.region,timeoutMs:6000,allowSupplierRecovery:false});inspected=plain(array(check&&check.items)[0]);}catch(_error){inspected={};}
        }
        const item=Object.keys(inspected).length?Object.assign({},source,inspected):Object.assign({},source,{productPageLive:false,inspectionComplete:false,researchStatus:"inspection_error"});
        const health=candidateRuntimeHealth(item),sameUrl=!!url&&ProductRanking.canonicalProductUrl(url)===ProductRanking.canonicalProductUrl(productUrl(inspected));
        const direct=!!url&&health.live===true&&inspected.productPageLive===true&&inspected.inspectionComplete===true&&sameUrl&&
          inspected.sameSupplierSite===true&&!!productImageUrl(inspected)&&ProductRanking.isSpecificProductUrl(productUrl(inspected));
        let recovery={verified:false,reason:"not_required"};
        if(!direct&&bucket==="hold")recovery=await twoStepHeldProductRecovery(candidate,scope,source,url);
        const verified=direct||recovery.verified===true,verifiedUrl=direct?url:(recovery.verified===true?recovery.url:""),
          urlRepaired=verified&&!!verifiedUrl&&ProductRanking.canonicalProductUrl(url)!==ProductRanking.canonicalProductUrl(verifiedUrl),
          verifiedProduct=direct?inspected:plain(recovery.product),
          ambiguous=!url||health.inconclusive===true||["http_403","http_429","http_503","blocked","inspection_error"].includes(lower(item.researchStatus))||
            /network_failure|not_live_verified|same_product_not_verified|proof_missing/i.test(text(recovery.reason));
        const state=verified?"verified":(ambiguous?"inconclusive":"invalid"),checkedAt=iso(),
          reasons=verified?(urlRepaired?["same_product_detail_url_live_recovered",text(recovery.source)]:["exact_product_detail_url_live"]):
            Array.from(new Set(array(health.reasons).concat(recovery.reason?[recovery.reason]:[]).filter(Boolean)));
        const record={state,checkedAt,productUrl:ProductRanking.isSpecificProductUrl(url)?url:"",sourceUrlFingerprint:sha256(ProductRanking.canonicalProductUrl(url)),
          jobId,verifiedUrl:verifiedUrl||null,urlRepaired,recoverySource:urlRepaired?text(recovery.source):null,
          verifiedProductName:verified?first(verifiedProduct.productName,verifiedProduct.title,source.productName,source.title):null,
          verifiedImageUrl:verified?productImageUrl(verifiedProduct)||null:null,candidateTitle:bucket==="hold"?text(candidate.title):null,
          reasons,inspectionComplete:verified,productPageLive:verified,originalLedgerPreserved:true,automaticRestoration:false};
        await verifiedReviewSave(scope,actor,bucket,id,record);
        results.push({id,state,checkedAt,verifiedUrl:verified?verifiedUrl:null,urlRepaired,recoverySource:record.recoverySource,reasons});
        continue;
      }
      // Only a separate operator restore can mutate the candidate. The proof
      // is bound to this immutable candidate and the URL seen during review.
      if(!fresh){results.push({id,state:"skipped",reason:"fresh_successful_verification_required"});continue;}
      if(bucket==="hold"){
        const priorFront=plain(payload.frontPublication),activeFront=["matched","published","active","publish_requested","queued"].includes(lower(priorFront.status));
        if(activeFront){results.push({id,state:"preserved",reason:"existing_published_candidate_preserved"});continue;}
        const assignments=await frontSyncSelectByCandidate("gslot_slot_assignments","id,candidate_id,publication_status",[id]);
        if(array(assignments).length){results.push({id,state:"preserved",reason:"existing_assignment_must_not_be_replaced"});continue;}
        const fixed=ProductRanking.canonicalProductUrl(proof.verifiedUrl||url);
        if(!fixed||!ProductRanking.isSpecificProductUrl(fixed)||!proof.verifiedImageUrl){results.push({id,state:"skipped",reason:"verified_detail_url_or_image_missing"});continue;}
        if(proof.urlRepaired===true){
          // A repaired original can only be reused with its still-unexpired
          // evidence. Reject another candidate already using this live URL.
          const duplicate=await replacementProductAlreadyInLedger(scope,{productUrl:fixed},id);
          if(duplicate.duplicate===true){results.push({id,state:"skipped",reason:duplicate.reason||"recovered_url_duplicate"});continue;}
          const historical=historicalHeldOriginal(candidate);
          if(proof.recoverySource==="historical_exact_candidate_id_and_title"){
            if(!historical||historical.url!==fixed){results.push({id,state:"skipped",reason:"historical_exact_product_proof_changed"});continue;}
          }else if(!heldRecoveryReferenceMatches(url,fixed)){
            results.push({id,state:"skipped",reason:"repaired_url_product_identity_unconfirmed"});continue;
          }
        }
        const clearedRisk=Object.assign({},plain(payload.riskAssessment),{explicitUnavailable:false,specificProductUrl:true,supplierSiteMatched:true});
        clearedRisk.blockers=array(clearedRisk.blockers).filter(reason=>!["product_page_unavailable","supplier_product_domain_mismatch","specific_product_page_not_verified"].includes(lower(reason)));
        const next=Object.assign({},payload,{
          slotDecision:"undecided",researchStatus:"ready_for_admin_review",sameSupplierSite:true,riskAssessment:clearedRisk,
          productPageLive:true,inspectionComplete:true,
          review:Object.assign({},plain(payload.review),{state:"undecided",twoStepVerifiedRestoration:true,verifiedAt:proof.checkedAt,decidedBy:actor,decidedAt:iso(),
            previousProductUrl:proof.urlRepaired===true&&ProductRanking.isSpecificProductUrl(url)?url||null:null,recoveredProductUrl:proof.urlRepaired===true?fixed:null}),
          queueControl:Object.assign({},plain(payload.queueControl),{action:"verified_normal_restoration",permanentExcluded:false,hiddenFromCountryQueue:false,rediscoveryAllowed:true,restoredAt:iso(),restoredBy:actor}),
          managementControl:Object.assign({},plain(payload.managementControl),{source:"administrator_verified_restore",administratorLocked:true,aiReclassificationAllowed:false,decidedBy:actor,decidedAt:iso()}),
          runtimeValidation:Object.assign({},plain(payload.runtimeValidation),{state:"live",live:true,dead:false,inconclusive:false,checkedAt:proof.checkedAt,source:"administrator_verified_review",exactProductUrl:fixed})
        });
        const patch={status:checkedCandidateStatus(candidate),source_payload:next,updated_at:iso()};
        if(proof.urlRepaired===true){
          // URL and its image are a single product record; never repoint an old
          // URL without preserving the corresponding detail card + audit data.
          next.externalProductUrl=fixed;next.productUrl=fixed;next.url=fixed;next.verifiedDetailPageUrl=fixed;
          next.previousProductUrl=ProductRanking.isSpecificProductUrl(url)?url||null:null;next.sourceTitle=first(proof.verifiedProductName,next.sourceTitle);
          next.imageUrl=proof.verifiedImageUrl;next.image=proof.verifiedImageUrl;next.thumb=proof.verifiedImageUrl;
          next.productName=first(proof.verifiedProductName,candidate.title);next.title=next.productName;
          next.productCard=Object.assign({},plain(next.productCard),{productUrl:fixed,url:fixed,imageUrl:proof.verifiedImageUrl,checkoutUrl:fixed,title:next.productName});
          patch.official_url=fixed;patch.thumbnail_url=proof.verifiedImageUrl;patch.title=next.productName;
        }
        await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(id),patch);
        await syncCandidateManagementResearchVisibility(actorId,scope,id,"undecided");
        results.push({id,candidateId:id,state:"restored",urlRepaired:proof.urlRepaired===true,productUrl:fixed});
      }else{
        // This is an OPERATOR-INITIATED C-stage registration, not an automatic
        // research preview. Preview deliberately preserves old AI decisions and
        // may return registered:true WITHOUT making an unassigned candidate.
        // Never infer registration success from that general-purpose API.
        const persisted=await restoreVerifiedLatestCandidate(actor,scope,source,proof);
        results.push(Object.assign({id},persisted));

      }
    }catch(error){results.push({id,state:"failed",reason:text(error&&error.message||error)});}
  }
  return{ok:true,bucket,operation,requested:ids.length,verified:results.filter(r=>r.state==="verified").length,
    restored:results.filter(r=>r.state==="restored").length,alreadyRegistered:results.filter(r=>r.state==="already_registered").length,
    preserved:results.filter(r=>r.state==="preserved").length,failed:results.filter(r=>r.state==="failed").length,
    results,automaticPublication:false,autoPlacement:false};
}

async function productCandidateHoldVerify(actorId, input) {
  const scope=researchScope(input),actor=text(actorId)||"administrator",ids=Array.from(new Set(array(input&&input.candidateIds).map(text).filter(Boolean))).slice(0,100);
  if(!ids.length){const error=new Error("AI 검증할 보류 상품을 선택하세요.");error.statusCode=400;throw error;}
  // Read the prior research status BEFORE revalidation. The validator writes
  // the latest network outcome back to source_payload: an inconclusive 403 or
  // timeout must not erase the earlier explicit-invalid evidence we need for
  // a targeted same-product URL repair attempt.
  const priorRows=await frontSyncSelectCandidates(ids),priorById=new Map(array(priorRows).map(row=>[text(row&&row.id),row]));
  const validation=await revalidateCandidateLedgerRows(actorId,input,ids,{source:"hold_ai_verify",reassign:false,reuseFreshValidation:false,freshValidationMinutes:5});
  const resultById=new Map(array(validation.results).map((row)=>[text(row&&row.candidateId),row]));
  const rows=await frontSyncSelectCandidates(ids),rowById=new Map(array(rows).map((row)=>[text(row&&row.id),row]));
  let restored=0,rejected=0,keptHold=0,repaired=0,failed=0;const failures=[],results=[];
  for(const id of ids){
    try{
      const row=plain(rowById.get(id)),v=plain(resultById.get(id));
      if(!Object.keys(row).length){failed+=1;failures.push({id,error:"candidate_missing"});continue;}
      const payload=Object.assign({},plain(row.source_payload)),now=iso();
      if(lower(payload.slotDecision)!=="hold"&&lower(row.status)!=="hold"){results.push({candidateId:id,action:"skipped_not_hold"});continue;}
      payload.runtimeValidation=Object.assign({},plain(payload.runtimeValidation),{checkedAt:now,source:"hold_ai_verify",state:v.invalid===true?"dead":(v.inconclusive===true?"inconclusive":"live"),reasons:array(v.reasons),administratorLedgerPreserved:true});
      if(v.live===true){
        payload.slotDecision="undecided";payload.queueControl=Object.assign({},plain(payload.queueControl),{action:"restored_after_hold_ai_verify",hiddenFromCountryQueue:false,permanentExcluded:false,rediscoveryAllowed:true,restoredAt:now,restoredBy:actor});payload.managementControl=Object.assign({},plain(payload.managementControl),{schema:"igdc-product-management-control.v1",source:"hold_ai_verify",administratorLocked:true,aiReclassificationAllowed:false,decidedAt:now,decidedBy:actor});payload.review=Object.assign({},plain(payload.review),{state:"undecided",decidedAt:now,decidedBy:actor,holdAiVerified:true});
        await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(id),{status:checkedCandidateStatus(row),source_payload:payload,updated_at:now});await syncCandidateManagementResearchVisibility(actorId,scope,id,"undecided");restored+=1;results.push({candidateId:id,action:"restored",reasons:array(v.reasons)});
      }else if(v.invalid===true||(v.inconclusive===true&&new Set(["http_404","http_410","product_page_explicit_invalid_message","product_page_redirected_to_seller_home","invalid_product_url"]).has(lower(plain(plain(priorById.get(id)).source_payload).researchStatus)))){
        // Legacy goodsno URLs can have an explicit prior invalid-page result,
        // while a fresh fetch is inconclusive (403, timeout, anti-bot, etc.).
        // In that case do not skip same-product reference recovery merely
        // because this particular network request could not classify the page.
        // The recovery is still verified against the same immutable product ID;
        // unverified or unrelated items remain private hold/review suggestions.
        const recovery=await recoverHeldCandidateProduct(row,scope,{pass:Number(plain(payload.review).recoveryAttemptCount)||0});
        if(recovery.ok===true&&["same_product_url_repair","same_product_reference_recovered"].includes(recovery.kind)&&heldRecoveryReferenceMatches(recovery.currentUrl,recovery.recoveredUrl)){
          const recovered=plain(recovery.product),recoveredUrl=productUrl(recovered),recoveredImage=productImageUrl(recovered),recoveredTitle=first(recovered.productName,recovered.title),recoveredIdentity=ProductRanking.productIdentity(recovered);
          payload.title=recoveredTitle;payload.productName=recoveredTitle;payload.sourceTitle=first(recovered.sourceTitle,recoveredTitle);payload.url=recoveredUrl;payload.externalProductUrl=recoveredUrl;payload.productUrl=recoveredUrl;payload.sourcePageUrl=safeUrl(first(recovered.sourcePageUrl,payload.sourcePageUrl))||payload.sourcePageUrl||null;payload.verifiedDetailPageUrl=safeUrl(first(recovered.verifiedDetailPageUrl,recoveredUrl))||recoveredUrl;payload.image=recoveredImage;payload.thumb=recoveredImage;payload.imageUrl=recoveredImage;payload.price=first(recovered.price,payload.price);payload.priceCurrency=first(recovered.priceCurrency,payload.priceCurrency);payload.availability=first(recovered.availability,payload.availability);payload.productIdentity=recoveredIdentity||payload.productIdentity;payload.productCard=candidateRuntimeCard(payload,recovered);payload.productPageLive=true;payload.sameSupplierSite=true;payload.inspectionComplete=true;payload.researchStatus=first(recovered.researchStatus,"ready_for_admin_review");
          payload.slotDecision="undecided";delete payload.approvedPlacement;delete payload.selectedPlacement;delete payload.placement;delete payload.page;delete payload.channel;delete payload.section;delete payload.psom_key;delete payload.slot;
          payload.queueControl=Object.assign({},plain(payload.queueControl),{action:"restored_after_hold_supplier_recovery",hiddenFromCountryQueue:false,permanentExcluded:false,rediscoveryAllowed:true,restoredAt:now,restoredBy:actor,reason:"verified_same_product_url_repaired"});
          payload.managementControl=Object.assign({},plain(payload.managementControl),{schema:"igdc-product-management-control.v1",source:"hold_ai_supplier_recovery",administratorLocked:false,aiReclassificationAllowed:true,decidedAt:now,decidedBy:actor});
          payload.review=Object.assign({},plain(payload.review),{state:"undecided",decidedAt:now,decidedBy:actor,holdAiVerified:true,sameProductUrlRepaired:true,recoveryKind:recovery.kind,previousProductUrl:recovery.currentUrl||null,recoveredProductUrl:recoveredUrl});
          payload.runtimeValidation={schema:"igdc-product-runtime-validation.v3",source:"hold_ai_supplier_recovery",checkedAt:now,checkedBy:actor,state:"live",live:true,dead:false,inconclusive:false,reasons:["verified_same_product_url_repaired"],exactProductUrl:recoveredUrl,imageUrl:recoveredImage,administratorLedgerPreserved:true};
          payload.productMapping=Object.assign({},plain(payload.productMapping),{productIdentity:recoveredIdentity||plain(payload.productMapping).productIdentity,firstVerifiedAt:now});
          await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(id),{title:recoveredTitle,official_url:recoveredUrl,thumbnail_url:recoveredImage,status:checkedCandidateStatus(row),source_payload:payload,updated_at:now});await syncCandidateManagementResearchVisibility(actorId,scope,id,"undecided");restored+=1;repaired+=1;results.push({candidateId:id,action:"repaired_same_product",previousProductUrl:recovery.currentUrl||null,productUrl:recoveredUrl,reasons:["verified_same_product_url_repaired"]});
        }else{
          // A dead detail URL is not evidence that the supplier itself is dead.
          // Keep the row in a private maintenance/research hold when a verified
          // replacement was not found in this bounded pass. A later research pass
          // may discover a newly listed product on the same official seller site.
          payload.slotDecision="hold";payload.queueControl=Object.assign({},plain(payload.queueControl),{action:"maintenance_replacement_pending",hiddenFromCountryQueue:true,permanentExcluded:false,rediscoveryAllowed:true,decidedAt:now,decidedBy:actor,reason:v.invalid===true?"dead_product_reference_replacement_pending":"prior_dead_reference_new_check_inconclusive",recoveryReason:recovery.reason||null,recoverySuggestionCount:array(recovery.suggestions).length});payload.managementControl=Object.assign({},plain(payload.managementControl),{schema:"igdc-product-management-control.v1",source:"hold_ai_verify",administratorLocked:false,aiReclassificationAllowed:true,decidedAt:now,decidedBy:actor});payload.review=Object.assign({},plain(payload.review),{state:"hold",decidedAt:now,decidedBy:actor,holdAiVerified:true,recoveryAttempted:true,recoveryReason:recovery.reason||null,maintenanceReplacementPending:true,recoverySuggestions:array(recovery.suggestions).slice(0,5),lastRecoveryCheckedAt:now,recoveryAttemptCount:Math.max(0,Number(plain(payload.review).recoveryAttemptCount)||0)+1});
          await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(id),{status:checkedCandidateStatus(row),source_payload:payload,updated_at:now});keptHold+=1;results.push({candidateId:id,action:"hold_replacement_pending",suggestions:array(recovery.suggestions),reasons:array(v.reasons).concat([recovery.reason||"replacement_product_not_found"])});
        }
      }else{
        payload.queueControl=Object.assign({},plain(payload.queueControl),{action:"hold",hiddenFromCountryQueue:true,permanentExcluded:false,rediscoveryAllowed:true,decidedAt:now,decidedBy:actor,reason:"hold_ai_verify_inconclusive"});payload.review=Object.assign({},plain(payload.review),{state:"hold",decidedAt:now,decidedBy:actor,holdAiVerified:true});
        await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(id),{status:checkedCandidateStatus(row),source_payload:payload,updated_at:now});keptHold+=1;results.push({candidateId:id,action:"hold",reasons:array(v.reasons)});
      }
    }catch(error){failed+=1;failures.push({id,error:text(error&&error.message||error)||"hold_ai_verify_failed"});}
  }
  return{ok:true,candidateLedger:true,requested:ids.length,processed:ids.length-failed,restored,rejected,keptHold,repaired,failed,failures,results,publicPublication:false};
}
async function scopePublishedCandidateIds(input) {
  const scope = researchScope(input);
  const rows = await SlotStore.select("gslot_slot_assignments", [
    "select=candidate_id,country_code,region_code,state,publication_status",
    "country_code=eq." + encodeURIComponent(scope.country),
    "limit=2000"
  ].join("&"));
  return Array.from(new Set(array(rows).filter((row) => {
    if (!row || !candidateRuntimePublishedStatus(row.publication_status)) return false;
    if (!["approved","pinned"].includes(lower(row.state))) return false;
    return frontSyncExpectedRegion(row, scope.country) === scope.region;
  }).map((row) => text(row.candidate_id)).filter(Boolean)));
}
async function revalidateProductFrontTargets(actorId, input, targetsInput, optionsInput) {
  const options = plain(optionsInput);
  const selectedIds = array(targetsInput).map((row)=>text(row && row.candidateId)).filter(Boolean);
  const publishedIds = options.includePublishedScope === true ? await scopePublishedCandidateIds(input) : [];
  const ids = Array.from(new Set(selectedIds.concat(publishedIds))).slice(0,500);
  // Front Match is a publication check, not another placement pass. Preserve the
  // exact 20-section assignment selected on the administrator screen; only a
  // hard runtime failure may hold/withdraw the product. AI reclassification is
  // reserved for the explicit AI placement controls.
  const result = await revalidateCandidateLedgerRows(actorId, input, ids, { source:options.includePublishedScope === true ? "front_apply_scope_refresh" : "front_apply_final_check", reassign:false, reuseFreshValidation:input&&input.reuseFreshValidation===true, freshValidationMinutes:Number(input&&input.freshValidationMinutes)||720, authoritativeTargets:array(targetsInput) });
  return Object.assign({}, result, { selectedRequested:selectedIds.length, publishedScopeRequested:publishedIds.length, scopeRefresh:options.includePublishedScope === true });
}
const PRODUCT_AI_QUEUE_SYNC_BATCH = 10;
function productAiQueueSyncPending(rowInput, runTokenInput) {
  const row=plain(rowInput),state=plain(row.candidateQueueSync),runToken=text(runTokenInput);
  if(state.pending!==true||lower(row.slotDecision)!=="slot_candidate"||!validProductSectionKey(productPlacementKey(row.approvedPlacement||row.selectedPlacement||row.primaryPlacement)))return false;
  return !runToken||text(state.runToken)===runToken;
}
async function syncPendingAiProductCandidates(actorId, scope, job, limitInput, runTokenInput) {
  const limit=Math.max(1,Math.min(20,Number(limitInput)||PRODUCT_AI_QUEUE_SYNC_BATCH)),runToken=text(runTokenInput);
  const matches=(row)=>productAiQueueSyncPending(row,runToken),pending=array(job.products).filter(matches).slice(0,limit),syncResults=[];
  if(!pending.length)return{attempted:0,synced:0,failed:0,remaining:array(job.products).filter(matches).length,results:[]};

  /* IMPORTANT SAFETY BOUNDARY:
     AI draft finalization is allowed to add/update PRIVATE candidates, but it
     must never demote or rewrite a candidate already participating in the
     Front/SearchBank publication lifecycle. Home, Distribution, Network,
     Social and Tour share that downstream candidate/assignment ledger. */
  const candidateIds=pending.map((product)=>productCandidateId(scope,product));
  let candidateRows=[],assignmentRows=[];
  try{
    [candidateRows,assignmentRows]=await Promise.all([
      frontSyncSelectCandidates(candidateIds),
      frontSyncSelectByCandidate("gslot_slot_assignments","id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,decision_note,created_at,updated_at",candidateIds)
    ]);
  }catch(frontProtectionReadError){
    const error=new Error("AI 최종 완료 중단: 기존 상품 후보·슬롯 배정 원장을 읽지 못했습니다. 관리자 배치를 보호하기 위해 이번 묶음은 저장하지 않았습니다.");
    error.statusCode=503;error.code="AI_AUTHORITY_PREFLIGHT_FAILED";
    error.cause=text(frontProtectionReadError&&frontProtectionReadError.message)||"durable_ledger_unavailable";
    throw error;
  }
  const candidateById=new Map(array(candidateRows).map((row)=>[text(row&&row.id),row]));
  const assignmentByCandidate=new Map();
  for(const row of array(assignmentRows)){const id=text(row&&row.candidate_id);if(!assignmentByCandidate.has(id))assignmentByCandidate.set(id,[]);assignmentByCandidate.get(id).push(row);}
  function downstreamProtected(candidateId){
    const candidate=plain(candidateById.get(candidateId)),payload=plain(candidate.source_payload),frontStatus=lower(plain(payload.frontPublication).status),candidateStatus=lower(candidate.status);
    if(["queued","ready","audit_ready","publish_requested","published","matched","active","unpublish_requested","unpublish_failed"].includes(frontStatus))return true;
    if(["revenue_ready","enrollable","published","active"].includes(candidateStatus))return true;
    // Assignment ledger ownership is independent of publication flags. A
    // pending/front-unmatched assignment is still an administrator placement.
    return array(assignmentByCandidate.get(candidateId)).length>0;
  }

  const settled=await Promise.allSettled(pending.map(async(product)=>{
    const candidateId=productCandidateId(scope,product);
    if(downstreamProtected(candidateId))return{status:"existing_front_publication_preserved",candidateId,preservedFrontPublication:true};
    return syncProductCandidateQueue(actorId,scope,product,"slot_candidate",{aiAutomation:true});
  }));
  const updates=new Map();
  settled.forEach((entry,index)=>{
    const product=pending[index],id=text(product&&product.id),prior=plain(product&&product.candidateQueueSync),attempts=Number(prior.attempts||0)+1,at=iso();
    if(entry.status==="fulfilled"){
      const result={ok:true,productId:id,status:text(entry.value&&entry.value.status),candidateId:text(entry.value&&entry.value.candidateId),preservedFrontPublication:entry.value&&entry.value.preservedFrontPublication===true};
      syncResults.push(result);updates.set(id,{pending:false,temporary:false,attempts,lastAttemptAt:at,syncedAt:at,finalizedAt:at,status:result.status,candidateId:result.candidateId,error:null});
    }else{
      const message=text(entry.reason&&entry.reason.message||entry.reason)||"candidate_queue_sync_failed";
      syncResults.push({ok:false,productId:id,error:message});updates.set(id,{pending:true,attempts,lastAttemptAt:at,syncedAt:null,status:"failed",candidateId:null,error:message});
    }
  });
  job.products=array(job.products).map((row)=>{
    const update=updates.get(text(row&&row.id));
    return update?Object.assign({},row,{candidateQueueSync:Object.assign({schema:"igdc-ai-product-candidate-queue-sync.v1"},plain(row.candidateQueueSync),update)}):row;
  });
  return{attempted:pending.length,synced:syncResults.filter((row)=>row.ok===true).length,failed:syncResults.filter((row)=>row.ok!==true).length,remaining:array(job.products).filter(matches).length,preservedFrontPublication:syncResults.filter((row)=>row.preservedFrontPublication===true).length,results:syncResults};
}


async function productAiAutomation(actorId, input) {
  const scope = researchScope(input), job = await loadProductResearchJob(scope);
  if (!job || job.schema !== PRODUCT_JOB_SCHEMA) { const error = new Error("공식 상품 리서치 작업을 찾을 수 없습니다."); error.statusCode = 404; throw error; }
  if (!array(job.products).length) { const error = new Error("AI 자동 배치할 상품 조사 결과가 없습니다."); error.statusCode = 409; throw error; }
  const requestedMode = lower(input && input.mode);
  if(requestedMode === "queue_sync") {
    const priorDraft=plain(job.aiAutomationDraft),runToken=text(input&&input.aiRunToken);
    const queueBatch=await syncPendingAiProductCandidates(actorId,scope,job,input&&input.batchSize,runToken);
    const now=iso(),sameDraft=!!runToken&&text(priorDraft.runToken)===runToken;
    if(sameDraft){
      const partialComplete=queueBatch.remaining<=0&&Number(priorDraft.completedItems||0)<Number(priorDraft.targetItems||0);
      job.aiAutomationDraft=Object.assign({},priorDraft,{status:queueBatch.failed?"finalize_error":(queueBatch.remaining>0?"finalizing":(partialComplete?"partial_complete":"complete")),updatedAt:now,finalizedAt:queueBatch.remaining<=0&&queueBatch.failed===0?now:priorDraft.finalizedAt||null,finalizedItems:Number(priorDraft.finalizedItems||0)+Number(queueBatch.synced||0),pendingItems:Number(queueBatch.remaining||0),lastFinalizeAttempted:Number(queueBatch.attempted||0),lastFinalizeFailed:Number(queueBatch.failed||0)});
    }
    job.version=VERSION;job.rankingVersion=ProductRanking.VERSION;job.updatedAt=now;
    job.trace=array(job.trace).concat([{at:now,source:"product-ai-candidate-queue-sync",status:queueBatch.failed?(queueBatch.synced?"partial":"failed"):"complete",runToken:runToken||null,attempted:queueBatch.attempted,synced:queueBatch.synced,failed:queueBatch.failed,remaining:queueBatch.remaining,automaticPublication:false}]).slice(-240);
    if(queueBatch.failed)job.errors=array(job.errors).concat(queueBatch.results.filter((row)=>row.ok!==true).slice(0,12).map((row)=>({at:now,stage:"product_ai_candidate_queue_sync",productId:row.productId,message:row.error}))).slice(-60);
    await saveProductJob(job,actorId);
    const compact=compactProductResearchStep(job);
    compact.aiAutomationResult={schema:"igdc-product-ai-private-placement-result.v4-draft-finalize",mode:"queue_sync",aiRunToken:runToken||null,queueSyncAttempted:queueBatch.attempted,queueSynced:queueBatch.synced,queueSyncFailed:queueBatch.failed,queueSyncRemaining:queueBatch.remaining,queueSyncBatchSize:PRODUCT_AI_QUEUE_SYNC_BATCH,automaticPublication:false,automaticProductImport:false,checkout:false,paymentExecution:false};
    return compact;
  }
  // Read durable candidates before touching even the research-job projection.
  // A stale job can say 'undecided' although the operator already placed it.
  // If this read fails, stop AI BEFORE writes (fail closed).
  const aiDurableIds = Array.from(new Set(array(job.products).map((row)=>productCandidateId(scope,row)).filter(Boolean)));
  const [aiDurableRows, aiDurableAssignments] = await Promise.all([
    frontSyncSelectCandidates(aiDurableIds),
    frontSyncSelectByCandidate("gslot_slot_assignments","id,candidate_id",aiDurableIds)
  ]);
  const aiDurableById = new Map(aiDurableRows.map((row)=>[text(row.id),row]));
  const aiEstablishedIds = new Set(aiDurableRows.filter(AdminPlacementGuard.establishedCandidate).map((row)=>text(row.id)));
  // The independent slot-assignment ledger is authoritative even if an old
  // candidate payload says undecided. A failed read aborts the whole AI action.
  for(const assignment of aiDurableAssignments)if(text(assignment.candidate_id))aiEstablishedIds.add(text(assignment.candidate_id));
  const isAiEstablished = (row) => aiEstablishedIds.has(productCandidateId(scope,row));
  const repairProductIds = new Set(array(job.products).filter((rowInput) => {
    const row = plain(rowInput), decision = lower(row.slotDecision || "undecided"), key = productPlacementKey(row.approvedPlacement || row.selectedPlacement || row.primaryPlacement);
    return decision === "slot_candidate" && !validProductSectionKey(key) && !productAdministratorLocked(row) && !isAiEstablished(row);
  }).map((row) => text(row && row.id)).filter(Boolean));
  let recoveredMissingPlacements = 0;
  job.products = array(job.products).map((rowInput) => {
    const row = plain(rowInput), decision = lower(row.slotDecision || "undecided"), key = productPlacementKey(row.approvedPlacement || row.selectedPlacement || row.primaryPlacement);
    if (isAiEstablished(row)) return AdminPlacementGuard.preserveDuringAutomation(row,aiDurableById.get(productCandidateId(scope,row)));
    if (decision !== "slot_candidate" || validProductSectionKey(key) || productAdministratorLocked(row)) return row;
    recoveredMissingPlacements += 1;
    const next = Object.assign({}, row, { slotDecision: "undecided", decisionSource: "placement_integrity_recovery", publicPublication: false, automaticImport: false });
    delete next.approvedPlacement; delete next.selectedPlacement;
    return next;
  });
  const placementOnly = requestedMode === "placement", placementBatch = requestedMode === "placement_batch", selectedProductIds = new Set(array(input && input.productIds).map((id) => text(id)).filter(Boolean)), selectionOnly = requestedMode === "products" || placementBatch, repairOnly = requestedMode === "repair", mode = requestedMode === "section" ? "section" : (repairOnly ? "repair" : (requestedMode === "products" ? "products" : "all")), sectionKey = text(input && input.sectionKey);
  const deferQueueSync=placementBatch&&input&&input.deferQueueSync===true,aiRunToken=placementBatch?text(input&&input.aiRunToken)||("ai_draft_"+sha256(iso()+"|"+scope.country+"|"+scope.region+"|"+Math.random()).slice(0,20)):"";
  if (mode === "section" && !validProductSectionKey(sectionKey)) { const error = new Error("AI 자동 관리할 23개 섹션을 확인하세요."); error.statusCode = 400; throw error; }
  if (selectionOnly && !selectedProductIds.size) { const error = new Error("AI 자동 배치할 선택 후보를 확인하세요."); error.statusCode = 400; throw error; }
  const unassignedPlacementOnly = placementOnly || placementBatch || (mode === "all" && array(job.products).some((row) =>
    lower(row && row.slotDecision || "undecided") === "undecided" && !productAdministratorLocked(row)
  ));
  const runId = "product_ai_management_" + sha256(iso() + "|" + scope.country + "|" + scope.region + "|" + mode + "|" + sectionKey + "|" + Math.random()).slice(0, 20);
  const enrichment = (unassignedPlacementOnly || placementOnly || selectionOnly || repairOnly)
    ? { attempted: 0, completed: 0, changed: 0, remaining: 0 }
    : await enrichAutomationProducts(job, mode);
  const planningSource = placementBatch ? productAutomationPlanningSource(job).filter((row) => selectedProductIds.has(text(row && row.id))) : productAutomationPlanningSource(job);
  const portfolio = ProductRanking.buildPortfolio(planningSource, plain(job.rankingContext));
  const evaluatedByIdentity = new Map(array(portfolio.products).map((row) => {
    const marketChecked=Object.assign({},row,{internationalSafety:Object.assign({},plain(row.internationalSafety),{targetCountry:scope.country})});
    const assessment = productPrivateReviewAssessment(marketChecked,scope.country), combined = combinedProductAssignments(marketChecked);
    return [ProductRanking.productIdentity(row), Object.assign({}, marketChecked, { sectionAssignments: combined, privatePlacementReviewEligible: assessment.eligible, privatePlacementReviewReason: assessment.reason, privatePlacementWarnings: assessment.warnings })];
  }));
  const currentRows = array(job.products), manualCounts = {};
  for (const key of PRODUCT_SECTION_KEYS) manualCounts[key] = 0;
  let manualPreserved = 0;
  for (const row of currentRows) {
    const decision = lower(row && row.slotDecision || "undecided"), key = productPlacementKey(row && (row.approvedPlacement || row.selectedPlacement || row.primaryPlacement));
    if (productAdministratorLocked(row)) manualPreserved += 1;
    if ((unassignedPlacementOnly || productAdministratorLocked(row)) && decision === "slot_candidate" && validProductSectionKey(key)) manualCounts[key] += 1;
  }
  let tourDiningAutomaticCount = currentRows.filter((row) => {
    const decision=lower(row&&row.slotDecision||"undecided"), key=productPlacementKey(row&&(row.approvedPlacement||row.selectedPlacement||row.primaryPlacement));
    if(decision!=="slot_candidate"||key!=="tour|tour") return false;
    if(!(productAdministratorLocked(row)||unassignedPlacementOnly)) return false;
    return ProductRanking.tourRightProfile(row).diningAuxiliary===true;
  }).length;
  const selectedPlacementByIdentity = new Map(), workingCounts = Object.assign({}, manualCounts), allocationReasons = new Map();
  const automationCandidates = currentRows.map((current) => {
    if (repairOnly && !repairProductIds.has(text(current && current.id))) return null;
    if (selectionOnly && !selectedProductIds.has(text(current && current.id))) return null;
    if (productAdministratorLocked(current) || isAiEstablished(current)) return null;
    const decision = lower(current && current.slotDecision || "undecided");
    // ABCD invariant: AI automation fills NEW/UNASSIGNED only. It is not a
    // migration or revocation command for any previous placement/hold/reject.
    if (decision !== "undecided") return null;
    if (unassignedPlacementOnly && decision !== "undecided") return null;
    if (["reject","purge"].includes(decision) && !productAutomationManaged(current)) return null;
    const identity = ProductRanking.productIdentity(current), evaluated = evaluatedByIdentity.get(identity);
    if (!evaluated) return null;
    const options = productAutomaticPlacementOptions(evaluated, mode === "section" ? sectionKey : "");
    if (!options.length) { allocationReasons.set(identity, productAutomaticUnassignedReason(evaluated)); return { identity, current, evaluated, options: [] }; }
    const best = Math.max(...options.map((assignment) => productAutomaticPlacementScore(evaluated, assignment)));
    return { identity, current, evaluated, options, best };
  }).filter(Boolean).sort((a, b) => Number(b.best || 0) - Number(a.best || 0) || Number(b.evaluated && b.evaluated.rankingScore || 0) - Number(a.evaluated && a.evaluated.rankingScore || 0) || a.identity.localeCompare(b.identity));
  for (const candidate of automationCandidates) {
    if (!candidate.options.length) continue;
    const candidateTourProfile=ProductRanking.tourRightProfile(candidate.evaluated);
    const available = candidate.options.filter((assignment) => {
      const key=productPlacementKey(assignment);
      if(Number(workingCounts[key]||0)>=PRODUCT_SECTION_CAPACITY) return false;
      if(key==="tour|tour"&&candidateTourProfile.diningAuxiliary===true&&tourDiningAutomaticCount>=Number(ProductRanking.POLICY.tourRightPolicy&&ProductRanking.POLICY.tourRightPolicy.diningAutomaticCap||2)) return false;
      return true;
    });
    if (!available.length) { allocationReasons.set(candidate.identity, "all_compatible_sections_full"); continue; }
    const picked = automaticBalancedPlacement(candidate.evaluated, available, workingCounts);
    const pickedKey = productPlacementKey(picked);
    selectedPlacementByIdentity.set(candidate.identity, picked);
    workingCounts[pickedKey] = Number(workingCounts[pickedKey] || 0) + 1;
    if(pickedKey==="tour|tour"&&candidateTourProfile.diningAuxiliary===true) tourDiningAutomaticCount+=1;
  }
  const nextRows = [], changed = [];
  for (const current of currentRows) {
    const identity = ProductRanking.productIdentity(current), evaluated = evaluatedByIdentity.get(identity) || plain(current), priorDecision = lower(current && current.slotDecision || "undecided"), priorKey = productPlacementKey(current && (current.approvedPlacement || current.selectedPlacement || current.primaryPlacement));
    if (repairOnly && !repairProductIds.has(text(current && current.id))) { nextRows.push(current); continue; }
    if (selectionOnly && !selectedProductIds.has(text(current && current.id))) { nextRows.push(current); continue; }
    if (isAiEstablished(current)) { nextRows.push(AdminPlacementGuard.preserveDuringAutomation(current,aiDurableById.get(productCandidateId(scope,current)))); continue; }
    if (productAdministratorLocked(current) || priorDecision !== "undecided") { nextRows.push(current); continue; }
    if (unassignedPlacementOnly && priorDecision !== "undecided") { nextRows.push(current); continue; }
    if (["hold","reject","purge"].includes(priorDecision) && !productAutomationManaged(current)) { nextRows.push(current); continue; }
    const preservedSettlement = normalizeAffiliateSettlement(current.affiliateSettlement || evaluated.affiliateSettlement, { existing: current.affiliateSettlement || evaluated.affiliateSettlement });
    let next = Object.assign({}, current, evaluated, { affiliateSettlement: preservedSettlement, affiliateStage: preservedSettlement.stage }), targetDecision = priorDecision, targetPlacement = null, holdReason = "";
    if (mode === "section") {
      if (selectedPlacementByIdentity.has(identity)) {
        targetDecision = "slot_candidate";
        targetPlacement = selectedPlacementByIdentity.get(identity);
      } else if (productAutomationManaged(current) && priorKey === sectionKey) {
        holdReason = productAutomaticHoldReason(evaluated);
        targetDecision = holdReason ? "hold" : "undecided";
      } else {
        nextRows.push(current);
        continue;
      }
    } else {
      if (selectedPlacementByIdentity.has(identity)) {
        targetDecision = "slot_candidate";
        targetPlacement = selectedPlacementByIdentity.get(identity);
      } else {
        holdReason = productAutomaticHoldReason(evaluated);
        targetDecision = holdReason ? "hold" : "undecided";
      }
    }
    const now = iso(), control = automaticManagementControl(actorId, mode, runId, { sectionKey: mode === "section" ? sectionKey : null, holdReason: holdReason || null });
    next = Object.assign({}, next, { slotDecision: targetDecision, decisionAt: now, decisionBy: "ai-automation", decisionSource: "ai_automation", managementControl: control, publicPublication: false, automaticImport: false });
    if (targetDecision === "slot_candidate" && targetPlacement) {
      next.approvedPlacement = automaticPlacementRecord(targetPlacement, scope, actorId, mode, runId);
      if (unassignedPlacementOnly) next.candidateQueueSync=Object.assign({schema:"igdc-ai-product-candidate-queue-sync.v1"},plain(next.candidateQueueSync),{pending:true,temporary:deferQueueSync===true,runToken:aiRunToken||null,requestedAt:now,requestedBy:text(actorId)||"administrator",placementKey:productPlacementKey(next.approvedPlacement),error:null});
    } else { delete next.approvedPlacement; delete next.selectedPlacement; if(unassignedPlacementOnly)delete next.candidateQueueSync; }
    const nextKey = productPlacementKey(next.approvedPlacement), priorSource = lower(plain(current.managementControl).source);
    if (priorDecision !== targetDecision || priorKey !== nextKey || priorSource !== "ai_automation") changed.push(next);
    nextRows.push(next);
  }
  job.products = nextRows.slice(0, PRODUCT_PORTFOLIO_LIMIT);
  /* Persist the placement decision before the queue projection.  For the
     unassigned-recovery path, project only a small batch and continue through
     separate requests so a 300+ product scope never becomes one long function. */
  job.version = VERSION; job.rankingVersion = ProductRanking.VERSION; job.updatedAt = iso();
  if(!deferQueueSync)await saveProductJob(job, actorId);
  const syncResults = [];
  let boundedQueueSync={attempted:0,synced:0,failed:0,remaining:0,results:[]};
  if(unassignedPlacementOnly&&deferQueueSync){
    boundedQueueSync.remaining=array(job.products).filter((row)=>productAiQueueSyncPending(row,aiRunToken)).length;
  }else if(unassignedPlacementOnly){
    boundedQueueSync=await syncPendingAiProductCandidates(actorId,scope,job,PRODUCT_AI_QUEUE_SYNC_BATCH,aiRunToken);
    syncResults.push(...boundedQueueSync.results);
  }else{
    for (let offset = 0; offset < changed.length; offset += 8) {
      const batch = changed.slice(offset, offset + 8);
      const settled = await Promise.allSettled(batch.map((product) => syncProductCandidateQueue(actorId, scope, product, lower(product.slotDecision) || "undecided",{aiAutomation:true})));
      settled.forEach((entry, index) => syncResults.push(entry.status === "fulfilled" ? { ok: true, productId: text(batch[index].id), status: text(entry.value && entry.value.status) } : { ok: false, productId: text(batch[index].id), error: text(entry.reason && entry.reason.message || entry.reason) }));
    }
  }
  const queueFailures = syncResults.filter((row) => row.ok !== true);
  job.version = VERSION; job.rankingVersion = ProductRanking.VERSION; job.updatedAt = iso();
  if(deferQueueSync){
    const priorDraft=plain(job.aiAutomationDraft),sameDraft=text(priorDraft.runToken)===aiRunToken,now=iso();
    job.aiAutomationDraft={schema:"igdc-product-ai-automation-draft.v1",runToken:aiRunToken,status:"temporary",mode:text(input&&input.draftMode)||"manual",startedAt:sameDraft?priorDraft.startedAt||now:now,updatedAt:now,targetItems:Math.max(Number(priorDraft.targetItems||0),Number(input&&input.targetTotal||0)),completedBatches:(sameDraft?Number(priorDraft.completedBatches||0):0)+1,completedItems:(sameDraft?Number(priorDraft.completedItems||0):0)+selectedProductIds.size,finalizedItems:sameDraft?Number(priorDraft.finalizedItems||0):0,pendingItems:boundedQueueSync.remaining,lastBatchSize:selectedProductIds.size,lastBatchCompletedAt:now,automaticFinalize:input&&input.automaticFinalize===true,automaticPublication:false};
  }
  job.trace = array(job.trace).concat([{ at: iso(), source: repairOnly ? "product-ai-assignment-repair" : (placementBatch ? "product-ai-unassigned-batch-placement" : (placementOnly ? "product-ai-stored-evidence-placement" : (unassignedPlacementOnly ? "product-ai-unassigned-auto-section-placement" : "product-ai-private-placement-management"))), status: deferQueueSync ? "temporary_saved" : (queueFailures.length ? "completed_with_queue_warnings" : "complete"), runId, mode: placementBatch ? "placement_batch" : (placementOnly ? "placement" : mode), sectionKey: mode === "section" ? sectionKey : null, changed: changed.length, recoveredMissingPlacements, manualPreserved, queueFailures: queueFailures.length, queueSyncDeferred: unassignedPlacementOnly ? boundedQueueSync.remaining : 0, queueSyncAttempted: unassignedPlacementOnly ? boundedQueueSync.attempted : syncResults.length, queueSynced: syncResults.filter((row)=>row.ok===true).length, enrichmentAttempted: enrichment.attempted, enrichmentCompleted: enrichment.completed, enrichmentChanged: enrichment.changed, enrichmentRemaining: enrichment.remaining, automaticPublication: false, automaticProductImport: false }]).slice(-240);
  if (queueFailures.length) job.errors = array(job.errors).concat(queueFailures.slice(0, 30).map((row) => ({ at: iso(), stage: "product_ai_automation_queue_sync", productId: row.productId, message: row.error }))).slice(-60);
  await saveProductJob(job, actorId);
  const compactResponse = placementBatch || plain(input).compactResponse === true;
  const result = compactResponse ? compactProductResearchStep(job) : publicProductJob(job), finalRows = compactResponse ? array(job.products) : array(result.products);
  const resultScopeRows = mode === "section" ? finalRows.filter((row) => productPlacementKey(row.approvedPlacement || row.selectedPlacement || row.primaryPlacement) === sectionKey || (productAutomationManaged(row) && plain(row.managementControl).sectionKey === sectionKey)) : ((selectionOnly || repairOnly) ? finalRows.filter((row) => (selectionOnly ? selectedProductIds : repairProductIds).has(text(row && row.id))) : finalRows);
  const unassignedReasonCounts = {};
  (placementBatch ? resultScopeRows : finalRows).filter((row) => lower(row.slotDecision || "undecided") === "undecided").forEach((row) => {
    const identity = ProductRanking.productIdentity(row), reason = allocationReasons.get(identity) || productAutomaticUnassignedReason(row);
    unassignedReasonCounts[reason] = Number(unassignedReasonCounts[reason] || 0) + 1;
  });
  result.aiAutomationResult = {
    schema: "igdc-product-ai-private-placement-result.v4-draft-finalize",
    runId, mode: placementBatch ? "placement_batch" : mode, sectionKey: mode === "section" ? sectionKey : null,
    aiRunToken: aiRunToken || null, temporary: deferQueueSync === true, temporaryCompletedItems: deferQueueSync ? Number(plain(job.aiAutomationDraft).completedItems || 0) : 0, temporaryPendingItems: deferQueueSync ? Number(plain(job.aiAutomationDraft).pendingItems || 0) : 0,
    recoveredMissingPlacements,
    considered: repairOnly ? repairProductIds.size : (selectionOnly ? currentRows.filter((row) => selectedProductIds.has(text(row && row.id)) && !productAdministratorLocked(row)).length : (unassignedPlacementOnly ? currentRows.filter((row) => lower(row && row.slotDecision || "undecided") === "undecided" && !productAdministratorLocked(row)).length : currentRows.length)),
    changed: changed.length,
    assigned: unassignedPlacementOnly ? changed.filter((row) => lower(row.slotDecision) === "slot_candidate").length : resultScopeRows.filter((row) => lower(row.slotDecision) === "slot_candidate" && productAutomationManaged(row)).length,
    pendingEvidenceAssigned: (unassignedPlacementOnly ? changed : resultScopeRows).filter((row) => lower(row.slotDecision) === "slot_candidate" && productAutomationManaged(row) && (plain(row.approvedPlacement).publicReleaseEvidencePending === true || array(plain(row.approvedPlacement).privatePlacementWarnings).length > 0)).length,
    unassigned: finalRows.filter((row) => lower(row.slotDecision || "undecided") === "undecided").length,
    held: unassignedPlacementOnly ? changed.filter((row) => lower(row.slotDecision) === "hold").length : resultScopeRows.filter((row) => lower(row.slotDecision) === "hold" && productAutomationManaged(row)).length,
    unassignedReasonCounts,
    manualPreserved,
    enrichmentAttempted: Number(enrichment.attempted || 0),
    enrichmentCompleted: Number(enrichment.completed || 0),
    enrichmentChanged: Number(enrichment.changed || 0),
    enrichmentRemaining: Number(enrichment.remaining || 0),
    enrichmentBatchSize: PRODUCT_AI_ENRICH_BATCH,
    settlementReady: finalRows.filter((row) => plain(row.affiliateSettlement).settlementReady === true).length,
    referralVerified: finalRows.filter((row) => affiliateSettlementStage(plain(row.affiliateSettlement).stage) === "referral_verified" && plain(row.affiliateSettlement).settlementReady === true).length,
    onlineAffiliateActive: finalRows.filter((row) => affiliateSettlementStage(plain(row.affiliateSettlement).stage) === "online_affiliate_active" && plain(row.affiliateSettlement).settlementReady === true).length,
    formalPartners: finalRows.filter((row) => affiliateSettlementStage(plain(row.affiliateSettlement).stage) === "formal_partner" && plain(row.affiliateSettlement).settlementReady === true).length,
    queueSyncAttempted: unassignedPlacementOnly ? boundedQueueSync.attempted : syncResults.length,
    queueSynced: syncResults.filter((row) => row.ok === true).length,
    queueSyncFailed: queueFailures.length,
    queueSyncDeferred: unassignedPlacementOnly ? boundedQueueSync.remaining : 0,
    queueSyncRemaining: unassignedPlacementOnly ? boundedQueueSync.remaining : 0,
    queueSyncBatchSize: PRODUCT_AI_QUEUE_SYNC_BATCH,
    sectionCapacity: PRODUCT_SECTION_CAPACITY,
    sectionsFilledForCount: false,
    policyAwareBalancedAutoPlacement: true,
    balancedSectionGroups: AI_AUTO_BALANCE_GROUPS,
    balancedSectionCounts: workingCounts,
    maximumPrivatePlacementWithoutWeakeningPublicReleaseGate: true,
    incompleteInspectionIsWarningNotAutomaticRejection: true,
    administratorDecisionPrecedence: true,
    automaticPublication: false,
    automaticProductImport: false,
    checkout: false,
    paymentExecution: false
  };
  return result;
}


function frontSyncChunk(rowsInput, sizeInput) {
  const rows = array(rowsInput), size = Math.max(1, Number(sizeInput) || 80), out = [];
  for (let index = 0; index < rows.length; index += size) out.push(rows.slice(index, index + size));
  return out;
}
function frontSyncInFilter(valuesInput) {
  return "(" + array(valuesInput).map((value) => encodeURIComponent(text(value))).filter(Boolean).join(",") + ")";
}
function frontSyncRelationOrderColumn(table) {
  // gslot_candidate_evidence is append-oriented and has created_at, not
  // updated_at.  Ordering it by updated_at makes PostgREST reject the entire
  // Front Match preflight before the durable candidate publication marker can
  // be written.
  return text(table) === "gslot_candidate_evidence" ? "created_at" : "updated_at";
}
async function frontSyncSelectByCandidate(table, select, candidateIds) {
  const rows = [], orderColumn = frontSyncRelationOrderColumn(table);
  for (const ids of frontSyncChunk(candidateIds, 80)) {
    if (!ids.length) continue;
    const found = await SlotStore.select(table, "select=" + select + "&candidate_id=in." + frontSyncInFilter(ids) + "&order=" + orderColumn + ".desc&limit=5000");
    rows.push(...array(found));
  }
  return rows;
}
async function frontSyncSelectCandidates(candidateIds) {
  const rows = [];
  for (const ids of frontSyncChunk(candidateIds, 80)) {
    if (!ids.length) continue;
    const found = await SlotStore.select("gslot_candidates", "select=id,kind,title,official_url,status,source_ref,thumbnail_url,description,owner_note,source_payload,created_at,updated_at&id=in." + frontSyncInFilter(ids) + "&limit=5000");
    rows.push(...array(found));
  }
  return rows;
}
function frontSyncJsonSafeRow(raw) {
  // PostgREST bulk writes require every JSON object in one request to expose
  // the same top-level key set. Object.keys() sees properties whose value is
  // undefined, but JSON.stringify() silently removes those properties.  Group
  // the exact serialized shape instead of the pre-serialization JS shape.
  const source=plain(raw),clean={};
  for(const key of Object.keys(source)){if(source[key]!==undefined)clean[key]=source[key];}
  try{return JSON.parse(JSON.stringify(clean));}catch(_error){return clean;}
}
function frontSyncUniformBatches(rowsInput, size) {
  const groups=new Map();
  for(const raw of array(rowsInput)){const row=frontSyncJsonSafeRow(raw),signature=Object.keys(row).sort().join("\u001f");if(!groups.has(signature))groups.set(signature,[]);groups.get(signature).push(row);}
  const batches=[];for(const rows of groups.values())for(const batch of frontSyncChunk(rows,size||80))if(batch.length)batches.push(batch);return batches;
}
async function frontSyncUpsert(table, rowsInput, conflictColumns) {
  const output = [];
  for (const batch of frontSyncUniformBatches(rowsInput, 80)) {
    const query = "on_conflict=" + encodeURIComponent(text(conflictColumns));
    const result = await SlotStore.request(SlotStore.rest(table, query), {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(batch)
    });
    output.push(...array(result));
  }
  return output;
}
const FRONT_AUTHORITY_NOTE_PREFIX = "IGDC_FRONT_AUTHORITY_V1:";
function frontAuthorityEnvelopeNote(candidateId,targetInput,scopeInput,splitInput,actor,stamp){
  const target=plain(targetInput),scope=plain(scopeInput),split=plain(splitInput),productUrl=safeUrl(target.administratorProductUrl);
  const envelope={
    schema:"igdc-front-authority-envelope.v1",authoritative:true,candidateId:text(candidateId),
    title:text(target.administratorTitle),productUrl:productUrl,imageUrl:safeUrl(target.administratorImageUrl),
    supplierName:text(target.administratorSupplierName),supplierUrl:authoritativeRuntimeSupplierUrl(target,productUrl,target.administratorSupplierUrl),
    price:target.administratorPrice==null?null:target.administratorPrice,priceCurrency:text(target.administratorPriceCurrency),availability:target.administratorAvailability==null?null:target.administratorAvailability,
    page:text(split.page),section:text(split.sectionKey),sectionKey:text(split.sectionKey),
    country:normalizeCountry(scope.country),region:normalizeRegion(scope.region||"NATIONWIDE",scope.country)||"NATIONWIDE",
    requestedAt:text(stamp)||iso(),requestedBy:text(actor)||"administrator"
  };
  envelope.digest=sha256([envelope.candidateId,envelope.title,envelope.productUrl,envelope.imageUrl,envelope.supplierName,envelope.supplierUrl,String(envelope.price==null?"":envelope.price),envelope.priceCurrency,String(envelope.availability==null?"":envelope.availability),envelope.page,envelope.sectionKey,envelope.country,envelope.region].join("|"));
  // Separate administrator-attested review, never a remote/independent verification.
  // An ordinary rematch cannot advance the review timestamp.
  const review=plain(target.marketEvidenceReconfirmation);
  if(review.schema==="igdc-existing-market-admin-review.v1"&&text(review.confirmedAt)&&text(review.confirmedBy)&&review.productUrl===envelope.productUrl&&review.supplierUrl===envelope.supplierUrl&&review.country===envelope.country&&review.region===envelope.region){
    envelope.marketEvidenceReconfirmation=Object.assign({},review,{binding:sha256([envelope.candidateId,envelope.page,envelope.sectionKey,envelope.country,envelope.region,envelope.productUrl,envelope.supplierUrl,review.confirmedAt,review.confirmedBy].join("|"))});
  }
  return FRONT_AUTHORITY_NOTE_PREFIX+Buffer.from(JSON.stringify(envelope),"utf8").toString("base64").replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
}
function frontSyncAuthoritativeBoardMap(input) {
  const out=new Map();
  for(const raw of array(input&&input.authoritativeBoardItems)){
    const row=plain(raw),candidateId=text(row.candidateId||row.id),sectionKey=text(row.sectionKey);
    if(!candidateId||!validProductSectionKey(sectionKey))continue;
    out.set(candidateId,{
      candidateId,sectionKey,authoritative:true,
      title:text(row.title||row.productName),
      productUrl:safeUrl(row.productUrl||row.url),
      imageUrl:safeUrl(row.imageUrl||row.thumbnailUrl||row.thumbnail),
      supplierName:text(row.supplierName),supplierUrl:safeUrl(row.supplierUrl||row.supplierSiteUrl),
      price:row.price==null?null:row.price,priceCurrency:text(row.priceCurrency),availability:row.availability==null?null:row.availability,priority:Number.isFinite(Number(row.priority))&&Number(row.priority)>0?Number(row.priority):null
    });
  }
  return out;
}
function frontSyncExpectedRegion(row, country) {
  return normalizeRegion(row && row.region_code || "NATIONWIDE", country) || "NATIONWIDE";
}
function frontSyncAssignmentStatusReady(value) {
  return ["audit_ready", "ready", "publish_requested", "queued", "matched", "published", "active"].includes(lower(value));
}
async function verifyProductFrontPreparation(candidateIdsInput, scope, targetById) {
  const candidateIds = array(candidateIdsInput).map(text).filter(Boolean);
  const [candidateRows, assignmentRows, availabilityRows, revenueRows, evidenceRows] = await Promise.all([
    frontSyncSelectCandidates(candidateIds),
    frontSyncSelectByCandidate("gslot_slot_assignments", "id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,decision_note,created_at,updated_at", candidateIds),
    frontSyncSelectByCandidate("gslot_candidate_availability", "candidate_id,country_code,region_code,availability_state,legal_basis,delivery_or_access,updated_at", candidateIds),
    frontSyncSelectByCandidate("gslot_candidate_revenue", "id,candidate_id,revenue_type,status,affiliate_url,provider_name,currency,note,updated_at", candidateIds),
    frontSyncSelectByCandidate("gslot_candidate_evidence", "id,candidate_id,evidence_type,evidence_url,note,verified,created_at", candidateIds)
  ]);
  const candidates = new Map(candidateRows.map((row) => [text(row && row.id), row]));
  const assignments = new Map(), availability = new Map(), revenues = new Map(), evidence = new Map();
  function group(map, rows) { for (const row of array(rows)) { const id = text(row && row.candidate_id); if (!map.has(id)) map.set(id, []); map.get(id).push(row); } }
  group(assignments, assignmentRows); group(availability, availabilityRows); group(revenues, revenueRows); group(evidence, evidenceRows);
  const items = [], verifiedCandidateIds = [];
  for (const candidateId of candidateIds) {
    const target = plain(targetById.get(candidateId)), split = splitProductSectionKey(target.sectionKey), reasons = [];
    const candidate = candidates.get(candidateId);
    const authoritativeBoard = target.administratorBoardAuthority===true;
    if(!candidate) reasons.push("administrator_candidate_missing");
    if(!validProductSectionKey(text(target.sectionKey))) reasons.push("administrator_target_section_invalid");
    if(candidate&&!authoritativeBoard){
      const candidatePayload=plain(candidate.source_payload),candidateDecision=lower(candidatePayload.slotDecision),candidatePlacementKey=productPlacementKey(candidatePayload.approvedPlacement||candidatePayload.selectedPlacement||candidatePayload.placement);
      if(candidateDecision!=="slot_candidate"||!validProductSectionKey(candidatePlacementKey))reasons.push("administrator_candidate_placement_not_ready");
    }
    const candidateAssignments = array(assignments.get(candidateId));
    const candidateMarkets = array(availability.get(candidateId));
    const candidateRevenues = array(revenues.get(candidateId));
    const candidateEvidence = array(evidence.get(candidateId));
    const assignment = candidateAssignments.find((row) =>
      text(row && row.hub_key) === split.page && text(row && row.slot_key) === split.sectionKey &&
      normalizeCountry(row && row.country_code) === scope.country && frontSyncExpectedRegion(row, scope.country) === scope.region &&
      ["approved", "pinned"].includes(lower(row && row.state)) && frontSyncAssignmentStatusReady(row && row.publication_status)
    );
    if (!assignment) reasons.push("ready_assignment_not_persisted");
    const hasAvailability = candidateMarkets.some((row) =>
      normalizeCountry(row && row.country_code) === scope.country && frontSyncExpectedRegion(row, scope.country) === scope.region &&
      ["active", "approved", "ready"].includes(lower(row && row.availability_state))
    );
    if (!hasAvailability&&!authoritativeBoard) reasons.push("active_availability_not_persisted");
    const hasRevenue = candidateRevenues.some((row) => lower(row && row.revenue_type) === "external_referral" && lower(row && row.status) === "approved" && !!safeUrl(row && row.affiliate_url));
    if (!hasRevenue&&!authoritativeBoard) reasons.push("approved_referral_revenue_not_persisted");
    const hasEvidence = candidateEvidence.some((row) => row && row.verified === true && !!safeUrl(row.evidence_url));
    if (!hasEvidence&&!authoritativeBoard) reasons.push("verified_supplier_evidence_not_persisted");
    let lifecycle = null;
    if (candidate) {
      lifecycle = ProductPipeline.registryState(candidate,{assignments:candidateAssignments,markets:candidateMarkets,revenues:candidateRevenues,evidence:candidateEvidence});
      // Front publication may inspect lifecycle state, but it must not require a candidate-payload
      // rewrite to manufacture registry_sync_ready. The administrator placement plus canonical
      // assignment/market/revenue/evidence relations are the only write authorities here.
    }
    const verified = reasons.length === 0;
    if (verified) verifiedCandidateIds.push(candidateId);
    items.push({ candidateId, verified, assignmentId:text(assignment && assignment.id)||null, publicationStatus:text(assignment && assignment.publication_status)||null, lifecycleStage:text(lifecycle && lifecycle.stage)||null, nextGate:text(lifecycle && lifecycle.nextGate)||null, reasons });
  }
  return { ok:verifiedCandidateIds.length===candidateIds.length, requested:candidateIds.length, verified:verifiedCandidateIds.length, failed:candidateIds.length-verifiedCandidateIds.length, verifiedCandidateIds, items };
}
async function frontSyncWriteStage(trace, name, attempted, writer) {
  const stage = { attempted: Number(attempted || 0), returned: 0, ok: true };
  trace[name] = stage;
  if (!stage.attempted) return [];
  try {
    const rows = array(await writer());
    stage.returned = rows.length;
    return rows;
  } catch (error) {
    stage.ok = false;
    stage.error = text(error && (error.code || error.message)) || "front_lifecycle_write_failed";
    error.code = error.code || "front_lifecycle_" + name + "_write_failed";
    error.statusCode = error.statusCode || 502;
    error.lifecycleTrace = trace;
    throw error;
  }
}
function frontSyncPublicReadiness(productInput, existingCandidate, targetInput) {
  const product=plain(productInput), target=plain(targetInput), existingPayload=plain(existingCandidate&&existingCandidate.source_payload), adminRecord=ProductPipeline.administratorProductRecord(existingCandidate), runtimeValidation=plain(existingPayload.runtimeValidation||product.runtimeValidation), risk=plain(product.riskAssessment), reasons=[], warnings=[];
  // Publication is a projection of the administrator ledger.  Once the Admin
  // page has a real clickable product URL + thumbnail and the operator selected
  // the placement, Front must carry that exact record forward.  Do not run a
  // second URL classifier here; that was the source of Admin-normal/Front-empty
  // divergence for food, appliances and other global suppliers.
  const authoritativeBoard=target.administratorBoardAuthority===true;
  const productPageUrl=safeUrl(authoritativeBoard?first(target.administratorProductUrl,adminRecord.productUrl):adminRecord.productUrl), imageUrl=safeUrl(authoritativeBoard?first(target.administratorImageUrl,adminRecord.imageUrl):adminRecord.imageUrl), supplierUrl=safeUrl(adminRecord.supplierUrl), supplierName=first(adminRecord.supplierName,product.supplierName,plain(product.supplier).name,adminRecord.title,"External seller");
  const productTitle=first(authoritativeBoard&&target.administratorTitle,adminRecord.title,product.productName,product.title,existingCandidate&&existingCandidate.title);
  if((!authoritativeBoard&&!adminRecord.adminDisplayReady)||!productPageUrl) reasons.push("administrator_product_url_missing");
  if(productPageUrl&&/\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)(?:$|[?#])/i.test(productPageUrl)) reasons.push("administrator_product_url_is_image_asset");
  if(!imageUrl) reasons.push("administrator_product_image_missing");
  if(!productTitle) reasons.push("administrator_product_title_missing");
  if(plain(existingPayload.queueControl).permanentExcluded===true) warnings.push("legacy_permanent_excluded_flag_ignored_after_admin_approval");
  // Runtime/research signals are diagnostics only after an explicit Front Match.
  // They may warn the administrator, but they may not silently cancel or rewrite
  // the administrator's currently normal product card.
  if(lower(runtimeValidation.state)==="dead"||runtimeValidation.dead===true) warnings.push("runtime_check_disagrees_with_admin_record");
  if(lower(runtimeValidation.state)==="inconclusive") warnings.push("runtime_validation_inconclusive_admin_record_preserved");
  if(product.productPageLive===false||risk.explicitUnavailable===true) warnings.push("research_availability_flag_admin_record_preserved");
  if(product.sameSupplierSite===false) warnings.push("research_supplier_match_flag_admin_record_preserved");
  if(!supplierUrl) warnings.push("supplier_site_url_missing_admin_product_url_used");
  return {
    eligible:reasons.length===0,
    reasons:Array.from(new Set(reasons.filter(Boolean))),
    warnings:Array.from(new Set(warnings.filter(Boolean))),
    approvalMode:"administrator_display_record_authority",
    productTitle,productPageUrl,imageUrl,supplierUrl:supplierUrl||productPageUrl,supplierName,
    adminRecordSource:adminRecord.source,
    adminDisplayReady:adminRecord.adminDisplayReady===true
  };
}
function frontSyncAssignmentId(candidateId, scope, sectionKey) {
  return "front_assignment_" + sha256(candidateId + "|" + scope.country + "|" + scope.region + "|" + sectionKey).slice(0, 24);
}
function frontSyncRevenueId(candidateId) { return "front_referral_" + sha256(candidateId).slice(0, 24); }
function frontSyncEvidenceId(candidateId) { return "front_evidence_" + sha256(candidateId).slice(0, 24); }

async function prepareAuthoritativeAdminFrontTargets(actorId,input,targetsInput){
  const scope=researchScope(input),targets=array(targetsInput),targetIds=Array.from(new Set(targets.map(row=>text(row&&row.candidateId)).filter(Boolean))),targetById=new Map(targets.map(row=>[text(row&&row.candidateId),row]));
  const actor=text(actorId)||"administrator",now=iso(),items=[],preparedCandidateIds=[];
  const writeTrace={schema:"igdc-product-front-authoritative-board-prepare.v1",version:VERSION,requested:targetIds.length,mode:"administrator-board-to-assignment-only",authoritativePublicationLedger:"gslot_slot_assignments.publication_status",phases:[]};
  function phase(name,data){writeTrace.phases.push(Object.assign({name,at:iso()},plain(data)));}
  if(!targetIds.length)return{ok:true,schema:"igdc-product-front-lifecycle-preparation.v5-authoritative",scope,requested:0,prepared:0,blocked:0,preparedCandidateIds:[],items,writeTrace};
  let candidateRows,assignmentRows;
  try{
    [candidateRows,assignmentRows]=await Promise.all([
      frontSyncSelectCandidates(targetIds),
      frontSyncSelectByCandidate("gslot_slot_assignments","id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,decision_note,created_at,updated_at",targetIds)
    ]);
    phase("preflight_read",{ok:true,candidates:array(candidateRows).length,assignments:array(assignmentRows).length});
  }catch(error){phase("preflight_read",{ok:false,error:text(error&&error.message||error)});throw error;}
  const candidateById=new Map(array(candidateRows).map(row=>[text(row&&row.id),row])),assignmentByCandidate=new Map();
  for(const row of array(assignmentRows)){const id=text(row&&row.candidate_id);if(!assignmentByCandidate.has(id))assignmentByCandidate.set(id,[]);assignmentByCandidate.get(id).push(row);}
  const upserts=[],staleIds=[];
  for(const candidateId of targetIds){
    const target=plain(targetById.get(candidateId)),candidate=plain(candidateById.get(candidateId)),sectionKey=text(target.sectionKey),title=text(target.administratorTitle),productUrl=safeUrl(target.administratorProductUrl),imageUrl=safeUrl(target.administratorImageUrl),reasons=[];
    if(!Object.keys(candidate).length)reasons.push("administrator_candidate_missing");
    if(!validProductSectionKey(sectionKey))reasons.push("administrator_target_section_invalid");
    if(!title||ProductRanking.isGenericProductName(title))reasons.push("administrator_product_title_invalid");
    if(!productUrl)reasons.push("administrator_product_url_missing");
    if(productUrl&&/\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)(?:$|[?#])/i.test(productUrl))reasons.push("administrator_product_url_is_image_asset");
    if(!imageUrl)reasons.push("administrator_product_image_missing");
    // Match the registry/intake safety gate before marking a card publish_requested.
    // Existing records and all admin placement fields stay unchanged on a hold.
    const rawPayload=plain(candidate.source_payload),nested=plain(rawPayload.candidate);
    const safety=FrontIntakeSafety(Object.keys(nested).length?nested:rawPayload);
    if(!safety.ok)reasons.push(...safety.reasons);
    if(reasons.length){items.push({candidateId,status:"blocked",queued:false,persisted:false,reason:reasons.join(","),reasons,assignmentId:null,sectionKey});continue;}
    const split=splitProductSectionKey(sectionKey),rows=array(assignmentByCandidate.get(candidateId));
    const existing=rows.find(row=>text(row&&row.hub_key)===split.page&&text(row&&row.slot_key)===split.sectionKey&&normalizeCountry(row&&row.country_code)===scope.country&&frontSyncExpectedRegion(row,scope.country)===scope.region);
    const assignmentId=text(existing&&existing.id)||frontSyncAssignmentId(candidateId,scope,sectionKey);
    // Only the authenticated explicit review command may create a new review.
    // Bind to a real current candidate card and seller, not a caller-supplied URL alone.
    const adminCard=ProductPipeline.administratorProductRecord(candidate),actualUrl=safeUrl(adminCard&&adminCard.productUrl),actualSeller=safeUrl(adminCard&&adminCard.supplierUrl),selectedSeller=authoritativeRuntimeSupplierUrl(target,productUrl,target.administratorSupplierUrl);
    const reviewRequested=input&&input.marketEvidenceReconfirmation==="EXISTING_MARKET_REVIEW_CONFIRMED_V1"&&text(actorId)&&text(input.confirmation)==="SITE_PUBLISH";
    if(reviewRequested&&actualUrl===productUrl&&actualSeller&&selectedSeller&&runtimeSameSellerSite(actualSeller,selectedSeller)&&runtimeSameSellerSite(actualSeller,productUrl)){
      target.marketEvidenceReconfirmation={schema:"igdc-existing-market-admin-review.v1",confirmedAt:now,confirmedBy:actor,productUrl,supplierUrl:selectedSeller,country:scope.country,region:scope.region};
    }else if(existing){
      // Preserve an earlier actual confirmation on ordinary same-card rematches.
      const prior=require("./commerce-candidate-registry-sync.baseline-1229.v1").assignmentFrontEnvelope(existing),review=plain(prior&&prior.marketEvidenceReconfirmation);
      if(prior&&review.schema==="igdc-existing-market-admin-review.v1"&&actualUrl===productUrl&&actualSeller&&runtimeSameSellerSite(actualSeller,selectedSeller)&&prior.productUrl===productUrl&&prior.supplierUrl===selectedSeller)target.marketEvidenceReconfirmation=review;
    }
    for(const old of rows){const oldId=text(old&&old.id),sameScope=normalizeCountry(old&&old.country_code)===scope.country&&frontSyncExpectedRegion(old,scope.country)===scope.region,samePlacement=text(old&&old.hub_key)===split.page&&text(old&&old.slot_key)===split.sectionKey;if(oldId&&sameScope&&!samePlacement&&candidateRuntimePublishedStatus(old&&old.publication_status))staleIds.push(oldId);}
    upserts.push({id:assignmentId,candidate_id:candidateId,hub_key:split.page,country_code:scope.country,region_code:scope.region||"NATIONWIDE",slot_key:split.sectionKey,priority:Math.max(0,Number(target.priority!=null?target.priority:(existing&&existing.priority)||0)),state:existing&&lower(existing.state)==="pinned"?"pinned":"approved",publication_status:"publish_requested",manual_pinned:existing&&existing.manual_pinned===true,decision_note:frontAuthorityEnvelopeNote(candidateId,target,scope,split,actor,now),created_at:text(existing&&existing.created_at)||now,updated_at:now,updated_by:actor});
    preparedCandidateIds.push(candidateId);items.push({candidateId,status:"publish_requested",queued:false,persisted:true,pendingBuild:true,reason:"administrator_board_assignment_prepared",assignmentId,sectionKey,title,productUrl,imageUrl});
  }
  try{
    for(const ids of frontSyncChunk(Array.from(new Set(staleIds)),80))await SlotStore.update("gslot_slot_assignments","id=in."+frontSyncInFilter(ids),{publication_status:"not_ready",updated_at:iso(),updated_by:actor});
    await frontSyncUpsert("gslot_slot_assignments",upserts,"id");
    phase("assignment_publish_requested",{ok:true,upserted:upserts.length,staleDemoted:Array.from(new Set(staleIds)).length});
  }catch(error){phase("assignment_publish_requested",{ok:false,error:text(error&&error.message||error)});throw error;}
  const verifyRows=await frontSyncSelectByCandidate("gslot_slot_assignments","id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,decision_note,created_at,updated_at",preparedCandidateIds),verified=[];
  for(const candidateId of preparedCandidateIds){
    const target=plain(targetById.get(candidateId)),split=splitProductSectionKey(text(target.sectionKey));
    const row=array(verifyRows).find(r=>text(r&&r.candidate_id)===candidateId&&text(r&&r.hub_key)===split.page&&text(r&&r.slot_key)===split.sectionKey&&normalizeCountry(r&&r.country_code)===scope.country&&frontSyncExpectedRegion(r,scope.country)===scope.region&&["approved","pinned"].includes(lower(r&&r.state))&&lower(r&&r.publication_status)==="publish_requested");
    if(row)verified.push(candidateId);
  }
  const missing=preparedCandidateIds.filter(id=>!verified.includes(id));
  if(missing.length){const error=new Error("관리자 Front Match publish_requested 원장 저장 확인에 실패했습니다: "+missing.slice(0,20).join(","));error.statusCode=502;error.code="administrator_front_assignment_verify_failed";error.lifecycleTrace=writeTrace;throw error;}
  phase("readback_verify",{ok:true,verified:verified.length});
  return{ok:items.every(item=>item.status!=="blocked"),schema:"igdc-product-front-lifecycle-preparation.v5-authoritative",scope,requested:targetIds.length,prepared:verified.length,blocked:items.filter(item=>item.status==="blocked").length,preparedCandidateIds:verified,items,writeTrace,administratorBoardAuthority:true,structuralValidationOnly:false,recordedSafetyGateChecked:true};
}
async function prepareProductFrontTargets(actorId, input, targetsInput, jobInput) {
  const scope = researchScope(input), candidateLedgerMode = lower(input && input.ledgerMode) === "candidate", targetList=array(targetsInput);
  if(candidateLedgerMode&&targetList.length&&targetList.every(row=>row&&row.administratorBoardAuthority===true))return prepareAuthoritativeAdminFrontTargets(actorId,input,targetList);
  const job = jobInput&&jobInput.schema===PRODUCT_JOB_SCHEMA?jobInput:(candidateLedgerMode?null:await loadProductResearchJob(scope));
  if (!candidateLedgerMode && (!job || job.schema !== PRODUCT_JOB_SCHEMA || !array(job.products).length)) { const error = new Error("프론트에 매칭할 상품 조사 결과가 없습니다."); error.statusCode = 409; throw error; }
  const targets = array(targetsInput), targetIds = Array.from(new Set(targets.map((row) => text(row && row.candidateId)).filter(Boolean))), targetById = new Map(targets.map((row) => [text(row && row.candidateId), row]));
  const actor = text(actorId) || "administrator", now = iso();
  const writeTrace = {
    schema: "igdc-product-front-lifecycle-write-trace.v5",
    version: VERSION,
    requested: targetIds.length,
    mode: "canonical-relations-two-phase-publication-commit",
    phases: [],
    relationOrder: { default: "updated_at", gslot_candidate_evidence: "created_at" },
    authoritativePublicationLedger: "gslot_slot_assignments.publication_status"
  };
  function phase(name, data) { writeTrace.phases.push(Object.assign({ name, at: iso() }, plain(data))); }
  function attachTrace(error, phaseName) {
    if (error && !error.lifecycleTrace) error.lifecycleTrace = writeTrace;
    if (error && !error.frontSyncPhase) error.frontSyncPhase = phaseName;
    if (error && !error.code) error.code = "front_sync_" + phaseName + "_failed";
    if (error && !error.statusCode) error.statusCode = 502;
    return error;
  }

  if (!targetIds.length) return { ok:true, schema:"igdc-product-front-lifecycle-preparation.v4", scope, requested:0, prepared:0, blocked:0, preparedCandidateIds:[], items:[], writeTrace };

  // 1) Strict preflight.  No write is attempted until the candidate ledger and
  // all four canonical relation ledgers can be read successfully.  This avoids
  // guessing whether an availability/assignment row already exists.
  let candidateRows, assignmentRows, availabilityRows, revenueRows, evidenceRows;
  try {
    [candidateRows, assignmentRows, availabilityRows, revenueRows, evidenceRows] = await Promise.all([
      frontSyncSelectCandidates(targetIds),
      frontSyncSelectByCandidate("gslot_slot_assignments", "id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,decision_note,created_at,updated_at", targetIds),
      frontSyncSelectByCandidate("gslot_candidate_availability", "candidate_id,country_code,region_code,availability_state,legal_basis,delivery_or_access,updated_at", targetIds),
      frontSyncSelectByCandidate("gslot_candidate_revenue", "id,candidate_id,revenue_type,status,affiliate_url,provider_name,currency,note,updated_at", targetIds),
      frontSyncSelectByCandidate("gslot_candidate_evidence", "id,candidate_id,evidence_type,evidence_url,note,verified,created_at", targetIds)
    ]);
    phase("preflight_read", { ok:true, candidates:array(candidateRows).length, assignments:array(assignmentRows).length, availability:array(availabilityRows).length, revenue:array(revenueRows).length, evidence:array(evidenceRows).length });
  } catch (error) {
    phase("preflight_read", { ok:false, error:text(error && (error.code || error.message)) || "preflight_read_failed" });
    throw attachTrace(error, "preflight_read");
  }

  const candidateById = new Map(array(candidateRows).map((row) => [text(row && row.id), row]));
  const productByCandidate = candidateLedgerMode
    ? new Map(array(candidateRows).map((row) => {
        const id=text(row&&row.id),target=plain(targetById.get(id)),restored=restoredProductFromCandidate(row,scope);
        if(restored)return[id,restored];
        if(target.administratorBoardAuthority!==true)return[id,null];
        const payload=plain(row&&row.source_payload),split=splitProductSectionKey(text(target.sectionKey));
        const url=safeUrl(target.administratorProductUrl),image=safeUrl(target.administratorImageUrl);
        if(!url||!image||!validProductSectionKey(text(target.sectionKey)))return[id,null];
        return[id,Object.assign({},payload,{
          candidateId:id,id,productName:first(target.administratorTitle,row&&row.title,"상품"),title:first(target.administratorTitle,row&&row.title,"상품"),
          productUrl:url,url,imageUrl:image,imageOriginalUrl:image,slotDecision:"slot_candidate",
          approvedPlacement:{page:split.page,section:split.sectionKey,sectionKey:split.sectionKey,country:scope.country,region:scope.region,administratorSelected:true,proposalOnly:false,publicPublication:false},
          primaryPlacement:{page:split.page,section:split.sectionKey,sectionKey:split.sectionKey,country:scope.country,region:scope.region,administratorSelected:true,proposalOnly:false,publicPublication:false},
          inspectionComplete:true,productPageLive:true,sameSupplierSite:true,publicPublication:false,automaticImport:false
        })];
      }).filter((entry)=>entry[1]))
    : new Map(array(job.products).map((row) => [productCandidateId(scope, row), row]));
  const assignmentsByCandidate = new Map(), availabilityByCandidate = new Map(), revenuesByCandidate = new Map(), evidenceByCandidate = new Map();
  function group(map, rows) { for (const row of array(rows)) { const id = text(row && row.candidate_id); if (!map.has(id)) map.set(id, []); map.get(id).push(row); } }
  group(assignmentsByCandidate, assignmentRows); group(availabilityByCandidate, availabilityRows); group(revenuesByCandidate, revenueRows); group(evidenceByCandidate, evidenceRows);

  const items = [], plannedCandidateIds = [], readinessByCandidate = new Map(), assignmentIdByCandidate = new Map();
  const assignmentUpserts = [], staleAssignmentIds = [], availabilityUpdates = [], availabilityInserts = [], revenueUpserts = [], evidenceUpserts = [];
  for (const candidateId of targetIds) {
    const target = plain(targetById.get(candidateId)), product = plain(productByCandidate.get(candidateId)), existing = plain(candidateById.get(candidateId));
    if (!Object.keys(product).length || !Object.keys(existing).length) { items.push({ candidateId, status:"blocked", queued:false, reason:"candidate_ledger_row_missing", assignmentId:null }); continue; }
    const sectionKey = text(target.sectionKey || productPlacementKey(product.approvedPlacement || product.selectedPlacement || product.primaryPlacement || product.placement));
    if (!validProductSectionKey(sectionKey)) { items.push({ candidateId, status:"blocked", queued:false, reason:"invalid_product_section", assignmentId:null }); continue; }
    const readiness = frontSyncPublicReadiness(product, existing, target);
    if (!readiness.eligible) { items.push({ candidateId, status:"blocked", queued:false, reason:readiness.reasons.join(","), reasons:readiness.reasons, assignmentId:null }); continue; }
    const split = splitProductSectionKey(sectionKey);
    const assignmentExisting = array(assignmentsByCandidate.get(candidateId)).find((row) =>
      text(row && row.hub_key) === split.page && text(row && row.slot_key) === split.sectionKey &&
      normalizeCountry(row && row.country_code) === scope.country && frontSyncExpectedRegion(row, scope.country) === scope.region
    );
    const assignmentId = text(assignmentExisting && assignmentExisting.id) || frontSyncAssignmentId(candidateId, scope, sectionKey);
    const alreadyPublicationRequested = lower(assignmentExisting && assignmentExisting.publication_status) === "publish_requested";
    assignmentIdByCandidate.set(candidateId, assignmentId);
    readinessByCandidate.set(candidateId, readiness);
    for(const oldAssignment of array(assignmentsByCandidate.get(candidateId))){
      const oldId=text(oldAssignment&&oldAssignment.id),sameScope=normalizeCountry(oldAssignment&&oldAssignment.country_code)===scope.country&&frontSyncExpectedRegion(oldAssignment,scope.country)===scope.region,samePlacement=text(oldAssignment&&oldAssignment.hub_key)===split.page&&text(oldAssignment&&oldAssignment.slot_key)===split.sectionKey,oldPublication=lower(oldAssignment&&oldAssignment.publication_status);
      if(oldId&&sameScope&&!samePlacement&&["publish_requested","published"].includes(oldPublication))staleAssignmentIds.push(oldId);
    }
    assignmentUpserts.push({
      id: assignmentId, candidate_id: candidateId, hub_key: split.page, country_code: scope.country, region_code: scope.region || "NATIONWIDE",
      slot_key: split.sectionKey, priority: Math.max(0, Number(target.priority || product.rankingScore || 0)), state: assignmentExisting && lower(assignmentExisting.state) === "pinned" ? "pinned" : "approved",
      // Phase 1 stores a non-public ready state.  A pre-existing explicit request
      // is preserved on retry and is never rolled backwards.
      publication_status: alreadyPublicationRequested ? "publish_requested" : "audit_ready",
      manual_pinned: assignmentExisting && assignmentExisting.manual_pinned === true,
      decision_note: "Explicit administrator Front Match prepared through canonical market/evidence/revenue/PSOM ledgers. External seller remains seller and merchant of record; IGDC does not execute checkout, payment, delivery, returns, refunds or after-sales service.",
      created_at: text(assignmentExisting && assignmentExisting.created_at) || now, updated_at: now, updated_by: actor
    });

    const scopeAvailability = array(availabilityByCandidate.get(candidateId)).find((row) =>
      normalizeCountry(row && row.country_code) === scope.country && frontSyncExpectedRegion(row, scope.country) === scope.region
    );
    const availabilityPatch = {
      availability_state: "active",
      legal_basis: "Administrator-confirmed official external-seller product reference for this market. The external seller remains seller and merchant of record.",
      delivery_or_access: "Administrator selected the official external-seller product destination. Checkout, delivery, returns, refunds, customer support and after-sales obligations remain with the external seller.",
      updated_at: now, updated_by: actor
    };
    if (scopeAvailability) availabilityUpdates.push({ candidateId, countryCode:scope.country, regionCode:scope.region, storedRegionCode:text(scopeAvailability.region_code), patch:availabilityPatch });
    else availabilityInserts.push(Object.assign({ candidate_id:candidateId, country_code:scope.country, region_code:scope.region || "NATIONWIDE" }, availabilityPatch));

    const hasApprovedExternalReferral = array(revenuesByCandidate.get(candidateId)).some((row) => lower(row && row.revenue_type) === "external_referral" && lower(row && row.status) === "approved" && !!safeUrl(row && row.affiliate_url));
    if (!hasApprovedExternalReferral) revenueUpserts.push({
      id:frontSyncRevenueId(candidateId), candidate_id:candidateId, revenue_type:"external_referral", status:"approved", affiliate_url:readiness.productPageUrl,
      provider_name:first(readiness.supplierName,target.title,"External seller").slice(0,240), currency:null,
      note:"Administrator-confirmed non-PG external-seller referral. Traffic/referral value only unless a separate payable affiliate or brokerage contract is verified.", updated_at:now, updated_by:actor
    });
    const hasVerifiedEvidence = array(evidenceByCandidate.get(candidateId)).some((row) => row && row.verified === true && !!safeUrl(row.evidence_url));
    if (!hasVerifiedEvidence) evidenceUpserts.push({
      id:frontSyncEvidenceId(candidateId), candidate_id:candidateId, evidence_type:"official_supplier_product_reference", evidence_url:first(readiness.supplierUrl,readiness.productPageUrl),
      note:"Administrator-confirmed official supplier/product reference for Front Match. This verifies the selected destination only and does not transfer seller, payment, delivery, return, refund or support responsibility to IGDC.", verified:true, created_at:now, created_by:actor
    });
    plannedCandidateIds.push(candidateId);
    items.push({ candidateId, status:"prepared", queued:false, reason:"canonical_front_lifecycle_planned", warnings:readiness.warnings || [], assignmentId, sectionKey, alreadyPublicationRequested });
  }
  writeTrace.policyEligible = plannedCandidateIds.length;
  phase("policy", { ok:true, eligible:plannedCandidateIds.length, blocked:items.filter((item)=>item.status==="blocked").length });
  if (!plannedCandidateIds.length) {
    return { ok:true, schema:"igdc-product-front-lifecycle-preparation.v4", scope, requested:targetIds.length, prepared:0, blocked:items.filter((item)=>item.status==="blocked").length, preparedCandidateIds:[], items, writeTrace };
  }

  // 2) Canonical relation preparation.  Assignment is deliberately last and is
  // written as audit_ready/ready, not publish_requested.  Thus a partial phase-1
  // failure can never become a public request by itself.
  try {
    await frontSyncWriteStage(writeTrace, "availability_update", availabilityUpdates.length, async () => {
      const output=[];
      for (const row of availabilityUpdates) {
        // Production gslot_candidate_availability.region_code is NOT NULL.
        // New nationwide rows use the explicit NATIONWIDE sentinel.  When an
        // older row still carries a legacy NULL, update that exact row once and
        // migrate it to the canonical sentinel without creating a duplicate.
        const storedRegion = text(row.storedRegionCode);
        const regionQuery = storedRegion
          ? "region_code=eq." + encodeURIComponent(storedRegion)
          : "region_code=is.null";
        const query = "candidate_id=eq." + encodeURIComponent(row.candidateId) + "&country_code=eq." + encodeURIComponent(row.countryCode) + "&" + regionQuery;
        const patch = Object.assign({}, row.patch);
        if (!storedRegion && row.regionCode === "NATIONWIDE") patch.region_code = "NATIONWIDE";
        output.push(...array(await SlotStore.update("gslot_candidate_availability", query, patch)));
      }
      return output;
    });
    await frontSyncWriteStage(writeTrace, "availability_insert", availabilityInserts.length, async () => {
      const output=[]; for (const batch of frontSyncUniformBatches(availabilityInserts,80)) output.push(...array(await SlotStore.insert("gslot_candidate_availability", batch, "return=representation"))); return output;
    });
    await frontSyncWriteStage(writeTrace, "evidence", evidenceUpserts.length, () => frontSyncUpsert("gslot_candidate_evidence", evidenceUpserts, "id"));
    await frontSyncWriteStage(writeTrace, "revenue", revenueUpserts.length, () => frontSyncUpsert("gslot_candidate_revenue", revenueUpserts, "id"));
    await frontSyncWriteStage(writeTrace, "stale_assignment_demote", staleAssignmentIds.length, async () => {
      const output=[];for(const ids of frontSyncChunk(Array.from(new Set(staleAssignmentIds)),80))output.push(...array(await SlotStore.update("gslot_slot_assignments","id=in."+frontSyncInFilter(ids),{publication_status:"not_ready",updated_at:iso(),updated_by:actor})));return output;
    });
    await frontSyncWriteStage(writeTrace, "assignment_ready", assignmentUpserts.length, () => frontSyncUpsert("gslot_slot_assignments", assignmentUpserts, "id"));
    phase("relation_prepare", { ok:true });
  } catch (error) {
    phase("relation_prepare", { ok:false, error:text(error && (error.code || error.message)) || "relation_prepare_failed" });
    throw attachTrace(error, "relation_prepare");
  }

  // 3) STRICT ONE-WAY BOUNDARY. Front preparation is forbidden from writing
  // gslot_candidates. The administrator candidate ledger is the immutable input
  // to publication. Only publication relations may change below.
  const candidatePreparedIds = plannedCandidateIds.slice(), candidatePrepareErrors = [];
  writeTrace.candidatePreparation = { attempted:plannedCandidateIds.length, prepared:candidatePreparedIds.length, failed:0, errors:[], readOnlyCandidateLedger:true };
  phase("candidate_prepare", { ok:true, prepared:candidatePreparedIds.length, failed:0, readOnlyCandidateLedger:true });

  // 4) Read back the complete standard lifecycle before committing publication.
  // ProductPipeline.registryState must say registry_sync_ready; this catches a
  // missing market/evidence/revenue/PSOM relation instead of silently building.
  let preparationVerification = { ok:false, requested:candidatePreparedIds.length, verified:0, failed:candidatePreparedIds.length, verifiedCandidateIds:[], items:[] };
  try {
    preparationVerification = await verifyProductFrontPreparation(candidatePreparedIds, scope, targetById);
  } catch (error) {
    phase("canonical_readback", { ok:false, error:text(error && (error.code || error.message)) || "canonical_readback_failed" });
    throw attachTrace(error, "canonical_readback");
  }
  writeTrace.preparationVerification = preparationVerification;
  phase("canonical_readback", { ok:preparationVerification.ok, verified:preparationVerification.verified, failed:preparationVerification.failed });

  const commitCandidateIds = array(preparationVerification.verifiedCandidateIds);
  const commitAssignmentIds = assignmentUpserts.filter((row)=>commitCandidateIds.includes(text(row&&row.candidate_id))).map((row)=>text(row&&row.id)).filter(Boolean);
  if (commitAssignmentIds.length) {
    try {
      await frontSyncWriteStage(writeTrace, "publication_commit", commitAssignmentIds.length, async () => {
        const output=[];
        for (const ids of frontSyncChunk(commitAssignmentIds,80)) {
          output.push(...array(await SlotStore.update("gslot_slot_assignments", "id=in." + frontSyncInFilter(ids), { publication_status:"publish_requested", updated_at:iso(), updated_by:actor })));
        }
        return output;
      });
      phase("publication_commit", { ok:true, assignments:commitAssignmentIds.length });
    } catch (error) {
      phase("publication_commit", { ok:false, error:text(error && (error.code || error.message)) || "publication_commit_failed" });
      throw attachTrace(error, "publication_commit");
    }
  }

  // 5) The assignment relation is the publication authority.  Verify it after
  // the final commit and only those rows are reported as persisted to the UI,
  // which is what triggers the single Netlify build hook call after batching.
  let finalAssignmentRows=[];
  try {
    finalAssignmentRows = await frontSyncSelectByCandidate("gslot_slot_assignments", "id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,decision_note,created_at,updated_at", commitCandidateIds);
  } catch (error) {
    phase("publication_readback", { ok:false, error:text(error && (error.code || error.message)) || "publication_readback_failed" });
    throw attachTrace(error, "publication_readback");
  }
  const finalByCandidate = new Map();
  for (const row of array(finalAssignmentRows)) {
    const candidateId=text(row&&row.candidate_id), target=plain(targetById.get(candidateId)); if(!target.sectionKey)continue;
    const split=splitProductSectionKey(target.sectionKey);
    if(text(row&&row.hub_key)===split.page && text(row&&row.slot_key)===split.sectionKey && normalizeCountry(row&&row.country_code)===scope.country && frontSyncExpectedRegion(row,scope.country)===scope.region && ["approved","pinned"].includes(lower(row&&row.state)) && lower(row&&row.publication_status)==="publish_requested") finalByCandidate.set(candidateId,row);
  }
  const persistedCandidateIds = commitCandidateIds.filter((id)=>finalByCandidate.has(id));
  const persistedSet = new Set(persistedCandidateIds);
  writeTrace.publicationReadback = { requested:commitCandidateIds.length, verified:persistedCandidateIds.length, failed:commitCandidateIds.length-persistedCandidateIds.length, assignmentIds:persistedCandidateIds.map((id)=>text(finalByCandidate.get(id)&&finalByCandidate.get(id).id)).filter(Boolean) };
  phase("publication_readback", { ok:persistedCandidateIds.length===commitCandidateIds.length, verified:persistedCandidateIds.length, failed:commitCandidateIds.length-persistedCandidateIds.length });

  // 6) No candidate/source_payload annotation is allowed from Front Match.
  // Publication state lives only in gslot_slot_assignments and downstream publication/snapshot ledgers.
  const annotationErrors=[];
  writeTrace.annotation = { attempted:0, failed:0, errors:[], skipped:true, reason:"candidate_ledger_read_only" };

  const verifyById = new Map(array(preparationVerification.items).map((row)=>[text(row&&row.candidateId),row]));
  const prepareErrorById = new Map(candidatePrepareErrors.map((row)=>[text(row&&row.candidateId),row]));
  for (let index=0; index<items.length; index+=1) {
    const item=plain(items[index]); if(item.status!=="prepared")continue;
    const id=text(item.candidateId), verified=persistedSet.has(id), verify=plain(verifyById.get(id)), prepErr=plain(prepareErrorById.get(id)), assignment=plain(finalByCandidate.get(id));
    items[index]=Object.assign({},item,verified?{
      status:"publish_requested",persisted:true,persistenceVerified:true,publicationStatus:"publish_requested",pendingBuild:true,reason:"canonical_publication_commit_verified",assignmentId:text(assignment.id)||item.assignmentId,relationVerified:true,relationWarnings:array(verify.reasons)
    }:{
      status:"blocked",persisted:false,persistenceVerified:false,pendingBuild:false,reason:text(prepErr.error)||array(verify.reasons)[0]||"canonical_publication_commit_not_verified",reasons:prepErr.error?[prepErr.error]:array(verify.reasons)
    });
  }

  const blocked = items.filter((item)=>item&&item.status==="blocked").length;
  return {
    ok:persistedCandidateIds.length>0 || targetIds.length===0,
    schema:"igdc-product-front-lifecycle-preparation.v4", scope, requested:targetIds.length, prepared:persistedCandidateIds.length, blocked,
    preparedCandidateIds:persistedCandidateIds, items, writeTrace,
    policy:{ explicitAdministratorConfirmationRequired:true, canonicalRelationLedgersRequired:true, assignmentPublicationStatusAuthoritative:true, twoPhasePublicationCommit:true, readBackVerificationRequired:true, candidateAnnotationSecondary:true, officialSellerExternalReferralOnly:true, hardUnsafeSignalsStillBlocking:true, noIgdcCheckout:true, noPaymentExecution:true, noCrossCountryFallback:true }
  };
}

async function productFrontReplacementPlan(input) {
  const scope = researchScope(input), authoritative = input && input.authoritativeReplacement === true && input.explicitReplacementCleanup === true;
  const sectionKeys = Array.from(new Set(array(input && input.replacementSectionKeys).map(text).filter(validProductSectionKey))).slice(0, PRODUCT_SECTION_KEYS.length);
  const desiredCandidateIds = Array.from(new Set(array(input && input.replacementCandidateIds).map(text).filter(Boolean))).slice(0, 3000);
  if (!authoritative || !sectionKeys.length) return { ok:true, applied:false, scope, sectionKeys:[], desiredCandidateIds, staleCandidateIds:[], withdrawAssignments:[] };
  // Empty is allowed only for an EXPLICIT administrator-verified, complete
  // board. We also verify server-side that no approved/pinned assignment is
  // left in any selected section. Otherwise a stale client projection could
  // accidentally remove legitimate public products.
  const verifiedEmptyRequest = !desiredCandidateIds.length && input && input.allowVerifiedEmptyReplacement === true;
  if (!desiredCandidateIds.length && !verifiedEmptyRequest) {
    const error=new Error("비어 있는 섹션의 공개 치환은 관리자 전체 원장 조회와 별도 확인이 필요합니다. 기존 공개 상품을 보존합니다.");
    error.statusCode=409;error.code="FRONT_REPLACEMENT_EMPTY_BOARD_PROTECTED";throw error;
  }
  const sectionSet = new Set(sectionKeys), desired = new Set(desiredCandidateIds);
  // PostgREST may cap a response below the requested limit. Page by the
  // immutable assignment ID, and never treat a truncated country scan as complete.
  const rows=[], seen=new Set(), pageSize=250, maxRows=5000;
  let cursor="", complete=false;
  while(rows.length<=maxRows){
    const page=await SlotStore.select("gslot_slot_assignments", [
      "select=id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,created_at,updated_at",
      "country_code=eq."+encodeURIComponent(scope.country),
      "state=in.(approved,pinned)",
      ...(cursor?["id=gt."+encodeURIComponent(cursor)]:[]),
      "order=id.asc", "limit="+pageSize
    ].join("&"));
    if(!Array.isArray(page)||page.length>pageSize)break;
    // Even a short nonempty page is not proof of completeness (server cap).
    if(!page.length){complete=true;break;}
    for(const row of page){
      const id=text(row&&row.id);
      if(!id||seen.has(id)||normalizeCountry(row.country_code)!==scope.country){
        const error=new Error("국가 배치 원장 페이지가 중복되거나 범위가 다릅니다. 공개 치환을 중단합니다.");error.statusCode=409;error.code="FRONT_REPLACEMENT_INCOMPLETE_ASSIGNMENT_SCAN";throw error;
      }
      seen.add(id);rows.push(row);
    }
    cursor=text(page[page.length-1].id);
  }
  if(!complete||rows.length>maxRows){
    const error=new Error("국가 배치 원장 전체 조회를 확인하지 못했습니다. 기존 공개 상품을 보존합니다.");error.statusCode=409;error.code="FRONT_REPLACEMENT_INCOMPLETE_ASSIGNMENT_SCAN";throw error;
  }
  const acceptedStates = new Set(["approved","pinned"]), acceptedPublication = new Set(["audit_ready","ready","not_ready","publish_requested","published","matched","active","queued"]);
  if (verifiedEmptyRequest) {
    const assigned=array(rows).filter((row)=>row&&normalizeCountry(row.country_code)===scope.country&&frontSyncExpectedRegion(row,scope.country)===scope.region&&acceptedStates.has(lower(row.state))&&sectionKeys.includes(text(row.hub_key)+"|"+text(row.slot_key)));
    if (assigned.length) {
      const error=new Error("관리자 화면은 빈 섹션이지만 실제 배치 원장에 "+assigned.length+"건이 남아 있습니다. 자동 공개 해제를 중단하고 배치 관계를 확인하세요.");
      error.statusCode=409;error.code="FRONT_EMPTY_SECTION_ASSIGNMENTS_REMAIN";throw error;
    }
  }
  const stale = array(rows).filter((row) => {
    if (!row || normalizeCountry(row.country_code) !== scope.country || frontSyncExpectedRegion(row, scope.country) !== scope.region) return false;
    if (!acceptedStates.has(lower(row.state)) || !acceptedPublication.has(lower(row.publication_status))) return false;
    const key = text(row.hub_key) + "|" + text(row.slot_key);
    return sectionSet.has(key) && !desired.has(text(row.candidate_id));
  });
  const withdrawAssignments = stale.map((row) => ({ candidateId:text(row.candidate_id), assignmentId:text(row.id), sectionKey:text(row.hub_key)+"|"+text(row.slot_key), reason:"administrator_authoritative_section_replacement" })).filter((row)=>row.candidateId&&row.assignmentId);
  return { ok:true, applied:true, scope, sectionKeys, desiredCandidateIds, verifiedEmpty:verifiedEmptyRequest, staleCandidateIds:Array.from(new Set(withdrawAssignments.map((row)=>row.candidateId))), withdrawAssignments };
}

async function productFrontSyncTargets(input, jobInput) {
  const scope = researchScope(input), requestedMode = lower(input && input.mode), candidateLedgerMode = lower(input && input.ledgerMode) === "candidate", mode = ["candidate","candidates","section","sections"].includes(requestedMode) ? requestedMode : "all", sectionKey = text(input && input.sectionKey), requestedProductId = text(input && input.productId), requestedCandidateId = text(input && input.candidateId);
  const requestedSectionKeys = Array.from(new Set(array(input && input.sectionKeys).map(text).filter(validProductSectionKey))).slice(0, PRODUCT_SECTION_KEYS.length);
  const requestedProductIds = Array.from(new Set(array(input && input.productIds).map(text).filter(Boolean))).slice(0, 500);
  const requestedCandidateIds = Array.from(new Set(array(input && input.candidateIds).map(text).filter(Boolean))).slice(0, 500);
  if (mode === "section" && !validProductSectionKey(sectionKey)) { const error = new Error("프론트에 매칭할 23개 섹션을 확인하세요."); error.statusCode = 400; throw error; }
  if (mode === "sections" && !requestedSectionKeys.length) { const error = new Error("프론트에 매칭할 섹션을 하나 이상 선택하세요."); error.statusCode = 400; throw error; }
  if (mode === "candidate" && !requestedProductId && !requestedCandidateId) { const error = new Error("프론트에 매칭할 상품 한 건을 선택하세요."); error.statusCode = 400; throw error; }
  if (mode === "candidates" && !requestedProductIds.length && !requestedCandidateIds.length) { const error = new Error("프론트에 매칭할 상품을 하나 이상 선택하세요."); error.statusCode = 400; throw error; }
  const operation = lower(input && input.operation) === "unmatch" ? "unmatch" : "match";
  if (candidateLedgerMode) {
    const ids = mode === "candidate" ? [requestedCandidateId || requestedProductId].filter(Boolean) : requestedCandidateIds.length ? requestedCandidateIds : requestedProductIds;
    const authoritativeBoardById=frontSyncAuthoritativeBoardMap(input);
    const [candidateRows, assignmentRows] = await Promise.all([frontSyncSelectCandidates(ids), frontSyncSelectByCandidate("gslot_slot_assignments", "id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,decision_note,created_at,updated_at", ids)]), targets = [];
    const foundCandidateIds=new Set(candidateRows.map((row)=>text(row&&row.id)));
    const targetIssues=ids.filter((id)=>!foundCandidateIds.has(id)).map((id)=>({candidateId:id,reason:"candidate_missing_from_durable_ledger"}));
    const assignmentsByCandidate = new Map();
    for (const assignment of array(assignmentRows)) { const id=text(assignment&&assignment.candidate_id); if(!assignmentsByCandidate.has(id))assignmentsByCandidate.set(id,[]); assignmentsByCandidate.get(id).push(assignment); }
    for (const candidate of candidateRows) {
      const product = candidateRuntimeProduct(candidate, scope);
      if (!product) {targetIssues.push({candidateId:text(candidate&&candidate.id),reason:"candidate_missing_product_detail_url"});continue;}
      const payload = plain(candidate && candidate.source_payload), queueControl = plain(payload.queueControl), candidateStatus = lower(candidate && candidate.status), sourceDecision = lower(payload.slotDecision || product.slotDecision || "undecided"), candidateId = text(candidate.id), boardItem=plain(authoritativeBoardById.get(candidateId));
      const activeAssignment = array(assignmentsByCandidate.get(candidateId)).find((row)=>normalizeCountry(row&&row.country_code)===scope.country&&frontSyncExpectedRegion(row,scope.country)===scope.region&&candidateRuntimePublishedStatus(row&&row.publication_status));
      const boardKey=text(boardItem.sectionKey),payloadKey = productPlacementKey(product.approvedPlacement || product.selectedPlacement || product.primaryPlacement || product.placement), activeKey = candidateRuntimeAssignmentKey(activeAssignment), key = validProductSectionKey(boardKey)?boardKey:(validProductSectionKey(payloadKey) ? payloadKey : activeKey);
      if (!validProductSectionKey(key)) {targetIssues.push({candidateId,reason:"candidate_has_no_valid_approved_section"});continue;}
      const authoritativeBoard=boardItem.authoritative===true&&validProductSectionKey(boardKey);
      if (operation === "match") {
        if(authoritativeBoard){
          const split=splitProductSectionKey(key);product.slotDecision="slot_candidate";product.approvedPlacement={page:split.page,sectionKey:split.sectionKey,section:split.sectionKey,country:scope.country,region:scope.region,administratorSelected:true,proposalOnly:false,publicPublication:false};
          if(boardItem.title){product.productName=boardItem.title;product.title=boardItem.title;}if(boardItem.productUrl){product.productUrl=boardItem.productUrl;product.url=boardItem.productUrl;}if(boardItem.imageUrl){product.imageUrl=boardItem.imageUrl;product.imageOriginalUrl=boardItem.imageUrl;}
        }else{
          const blockedDecision = ["hold","reject","purge"].includes(sourceDecision);
          const blockedStatus = ["suppressed","rejected"].includes(candidateStatus) || (candidateStatus === "hold" && sourceDecision !== "slot_candidate");
          const blocked = blockedDecision || blockedStatus || queueControl.permanentExcluded === true;
          if (blocked && !activeAssignment) {targetIssues.push({candidateId,reason:"candidate_is_held_excluded_or_blocked"});continue;}
          if (!blocked) { product.slotDecision = "slot_candidate"; if (!product.approvedPlacement) { const split=splitProductSectionKey(key); product.approvedPlacement = { page:split.page, sectionKey:split.sectionKey, section:split.sectionKey, country:scope.country, region:scope.region, administratorSelected:true, proposalOnly:false, publicPublication:false }; } }
        }
      }
      targets.push({ productId:text(product.id)||candidateId, candidateId, title:first(boardItem.title,product.productName,product.title,candidate.title), sectionKey:key, administratorBoardAuthority:authoritativeBoard, administratorTitle:text(boardItem.title), administratorProductUrl:text(boardItem.productUrl), administratorImageUrl:text(boardItem.imageUrl), administratorSupplierName:text(boardItem.supplierName), administratorSupplierUrl:text(boardItem.supplierUrl), administratorPrice:boardItem.price==null?null:boardItem.price, administratorPriceCurrency:text(boardItem.priceCurrency), administratorAvailability:boardItem.availability==null?null:boardItem.availability, existingPublicationActive:!!activeAssignment, digest:sha256({id:candidateId,placement:key,updatedAt:candidate.updated_at||null,administratorBoardAuthority:authoritativeBoard}) });
    }
    if(operation==="match"&&ids.length&&!targets.length){
      const error=new Error("Front Match 대상 "+ids.length+"건 중 실제 후보 원장·상품 URL·확정 섹션에 연결된 상품이 없습니다. "+targetIssues.slice(0,3).map((item)=>item.reason).join(","));
      error.statusCode=409;error.code="FRONT_MATCH_NO_DURABLE_TARGETS";error.targetIssues=targetIssues;throw error;
    }
    return { ok:true, candidateLedger:true, scope, mode, sectionKey:targets[0]&&targets[0].sectionKey||null, sectionKeys:requestedSectionKeys, productId:requestedProductId||null, productIds:requestedProductIds, candidateId:requestedCandidateId||null, candidateIds:ids, operation, targets, targetIssues, productCount:candidateRows.length };
  }
  const job = jobInput&&jobInput.schema===PRODUCT_JOB_SCHEMA?jobInput:await loadProductResearchJob(scope);
  if (!job || job.schema !== PRODUCT_JOB_SCHEMA) { const error = new Error("공식 상품 리서치 작업을 찾을 수 없습니다."); error.statusCode = 404; throw error; }
  if (!array(job.products).length) { const error = new Error("프론트에 매칭할 상품 조사 결과가 없습니다."); error.statusCode = 409; throw error; }
  const targets = array(job.products).filter((row) => {
    const key = productPlacementKey(row && (row.approvedPlacement || row.selectedPlacement || row.primaryPlacement));
    if (mode === "section" && key !== sectionKey) return false;
    if (mode === "sections" && !requestedSectionKeys.includes(key)) return false;
    if (mode === "candidate" && text(row && row.id) !== requestedProductId && productCandidateId(scope, row) !== requestedCandidateId) return false;
    if (mode === "candidates" && !requestedProductIds.includes(text(row && row.id)) && !requestedCandidateIds.includes(productCandidateId(scope, row))) return false;
    if (operation === "match") return lower(row && row.slotDecision) === "slot_candidate" && validProductSectionKey(key);
    const front = plain(row && row.frontPublication);
    return validProductSectionKey(key) && ["queued","publish_requested","matched","published","unpublish_failed"].includes(lower(front.status));
  }).map((row) => ({ productId:text(row.id),candidateId:productCandidateId(scope,row),title:first(row.productName,row.title),sectionKey:productPlacementKey(row.approvedPlacement||row.selectedPlacement||row.primaryPlacement),digest:sha256({id:text(row.id),identity:ProductRanking.productIdentity(row),placement:productPlacementKey(row.approvedPlacement||row.selectedPlacement||row.primaryPlacement),updatedAt:row.updatedAt||row.decisionAt||null}) }));
  return { ok:true, scope, mode, sectionKey:mode==="section"?sectionKey:(targets[0]&&targets[0].sectionKey||null), sectionKeys:mode==="sections"?requestedSectionKeys:[], productId:mode==="candidate"?(requestedProductId||targets[0]&&targets[0].productId||null):null, productIds:mode==="candidates"?requestedProductIds:[], candidateId:mode==="candidate"?(requestedCandidateId||targets[0]&&targets[0].candidateId||null):null, candidateIds:mode==="candidates"?requestedCandidateIds:[], operation, targets, productCount:array(job.products).length };
}
async function recordProductFrontSync(actorId, input, batchResult, jobInput) {
  const scope = researchScope(input), candidateLedgerMode = lower(input && input.ledgerMode) === "candidate";
  if (candidateLedgerMode) {
    const operation = lower(input && input.operation) === "unmatch" ? "unmatch" : "match";
    // Front Match/Unmatch is publication-only. Never annotate or mutate gslot_candidates.
    return { ok:true, candidateLedger:true, compact:true, status:"candidate_ledger_read_only", frontSyncResult:Object.assign({},plain(batchResult),{operation,publicSnapshotConfirmed:false,buildVerificationRequired:true,annotationErrors:[],candidateLedgerReadOnly:true}) };
  }
  const job = jobInput&&jobInput.schema===PRODUCT_JOB_SCHEMA?jobInput:await loadProductResearchJob(scope);
  if (!job || job.schema !== PRODUCT_JOB_SCHEMA) { const error = new Error("공식 상품 리서치 작업을 찾을 수 없습니다."); error.statusCode = 404; throw error; }
  const operation = lower(input && input.operation) === "unmatch" ? "unmatch" : "match", now = iso(), byCandidate = new Map(array(batchResult && batchResult.items).map((item) => [text(item && item.candidateId), plain(item)]));
  job.products = array(job.products).map((row) => {
    const candidateId = productCandidateId(scope, row), item = byCandidate.get(candidateId);
    if (!item) return row;
    const status = text(item.status) || (item.queued === true ? (operation === "match" ? "publish_requested" : "unpublish_requested") : "blocked");
    return Object.assign({}, row, {
      frontPublication: { schema: "igdc-product-front-publication-control.v1", candidateId, operation, status, queued: item.queued === true, persisted: item.persisted === true, pendingBuild: item.pendingBuild === true, persistenceVerified: item.persistenceVerified !== false && item.persisted === true, reason: text(item.reason) || null, assignmentId: text(item.assignmentId) || null, requestedAt: now, requestedBy: text(actorId) || "administrator", publicSnapshotConfirmed: false, buildVerificationRequired: true },
      publicPublication: false
    });
  });
  job.version = VERSION; job.updatedAt = now;
  job.trace = array(job.trace).concat([{ at: now, source: "product-front-publication-control", operation, requested: Number(batchResult && batchResult.requested || 0), prepared: Number(batchResult && batchResult.preparation && batchResult.preparation.prepared || 0), persisted: Number(batchResult && batchResult.persisted || 0), queued: Number(batchResult && batchResult.queued || 0), pendingBuild: Number(batchResult && batchResult.pendingBuild || 0), blocked: Number(batchResult && batchResult.blocked || 0), publicSnapshotConfirmed: false }]).slice(-240);
  await saveProductJob(job, actorId);
  const result = plain(input).compactResponse === true ? compactProductResearchStep(job) : publicProductJob(job);
  result.frontSyncResult = Object.assign({}, plain(batchResult), { operation, publicSnapshotConfirmed: false, buildVerificationRequired: true });
  return result;
}

async function runScope(options) {
  const opts = plain(options); const country = normalizeCountry(opts.countryCode || opts.country); const countryInfo = countryRow(country);
  if (!countryInfo || country === "KP") { const error = new Error("지원되는 국가 범위가 아닙니다."); error.statusCode = 400; throw error; }
  const region = normalizeRegion(opts.subdivisionCode || opts.regionCode || opts.region || "NATIONWIDE", country) || "NATIONWIDE";
  if (region !== "NATIONWIDE") {
    const valid = array(countryInfo.subdivisions).some((item) => item.code === region);
    if (!valid) { const error = new Error("선택 국가의 공식 주·성·지역 범위가 아닙니다."); error.statusCode = 400; throw error; }
  }
  const scope = { country, region, regionGroup: countryInfo.regionGroup, countryName: countryInfo.nameKo || countryInfo.nameEn || country };
  const state = await configState(); const effective = effectiveSetting(state, country, region === "NATIONWIDE" ? "" : region);
  if (!opts.force && effective.mode !== "auto") { const error = new Error("선택 범위의 AI 자동화가 자동 모드가 아닙니다."); error.statusCode = 409; throw error; }
  const startedAt = iso(); const runId = "country_run_" + sha256(startedAt + "|" + country + "|" + region + "|" + Math.random()).slice(0, 20);
  const report = { ok: true, reportType: "igdc-country-responsible-supplier-discovery-run", version: VERSION, runId, trigger: text(opts.trigger) || "manual", startedAt, scope, effective,
    trustPolicy: TRUST_POLICY,
    safety: { privateCandidateQueueOnly: true, entityKind: "supplier", igdcRole: "distribution_service_intermediary", trustBeforeRevenue: true, revenueTieBreakOnly: true, sellerOfRecord: false, merchantOfRecord: false, inventoryCustody: false, productImport: false, publicSnapshotPublication: false, checkout: false, payment: false, deliveryResponsibility: false, returnsResponsibility: false, refundResponsibility: false, afterSalesResponsibility: false, manualPinnedOverwrite: false, aiCannotInventUrls: true },
    ai: { provider: "pending", model: null, error: null, trustScale: AI_TRUST_SCALE }, summary: { collected: 0, considered: 0, researchCandidates: 0, evidenceReady: 0, ranked: 0, trustGatePassed: 0, approvalReady: 0, previewed: 0, created: 0, updated: 0, held: 0, manualPreserved: 0, skipped: 0, persistenceFailed: 0 }, candidates: [], trace: [], persistenceErrors: [], error: null };
  try {
    const manualIds = await manualPinnedIds(country, region); const manualRows = await candidateRowsByIds(manualIds);
    const maxCandidates = effective.maxCandidates || DEFAULT_MAX_CANDIDATES;
    let marketSignalStatus = null;
    try { marketSignalStatus = await MarketSignals.signalStatus(scope.regionGroup); }
    catch (signalError) { marketSignalStatus = { ok: false, error: text(signalError && signalError.message), effective: { active: false, categoryWeights: {} } }; }
    const marketSignalPlan = plain(marketSignalStatus && marketSignalStatus.effective);
    let policyControl = null;
    try { policyControl = await PolicyDiscussion.effectivePolicy({ scopeType: "country", regionGroup: scope.regionGroup, countryCode: country, subdivisionCode: region }); }
    catch (policyError) { policyControl = { ok: false, active: false, error: text(policyError && policyError.message), categoryWeights: {}, priorityDirections: [], avoidDirections: [], manualPriorityTargets: [], manualBlockedTargets: [], sources: [] }; }
    const effectiveCategoryWeights = PolicyDiscussion.mergeWithAutomaticWeights(plain(marketSignalPlan.categoryWeights), policyControl);
    report.marketSignals = {
      version: MarketSignals.VERSION,
      policy: MarketSignals.POLICY,
      regionGroup: scope.regionGroup,
      active: marketSignalPlan.active === true,
      categoryWeights: plain(marketSignalPlan.categoryWeights),
      priorityCategories: array(marketSignalPlan.priorityCategories),
      sourcePlans: array(marketSignalPlan.sourcePlans),
      storageError: text(marketSignalStatus && marketSignalStatus.storage && marketSignalStatus.storage.error || marketSignalStatus && marketSignalStatus.error) || null,
      safety: plain(marketSignalPlan.safety)
    };
    report.policyControl = {
      version: PolicyDiscussion.VERSION, active: policyControl && policyControl.active === true,
      precedence: array(policyControl && policyControl.precedence), sources: array(policyControl && policyControl.sources),
      categoryWeights: plain(policyControl && policyControl.categoryWeights), effectiveCategoryWeights,
      priorityDirections: array(policyControl && policyControl.priorityDirections), avoidDirections: array(policyControl && policyControl.avoidDirections),
      manualPriorityTargets: array(policyControl && policyControl.manualPriorityTargets), manualBlockedTargets: array(policyControl && policyControl.manualBlockedTargets),
      finalDecision: text(policyControl && policyControl.finalDecision) || null, error: text(policyControl && policyControl.error) || null, safety: plain(policyControl && policyControl.safety)
    };
    const selection = await RegionalSelector.runSelection(opts.event || {}, {
      country, region: region === "NATIONWIDE" ? undefined : region, scopeAuthority: "administrator-selected", ignoreRequestGeo: true, privateCollection: true, privateLimit: maxCandidates, maxCandidates,
      categoryWeights: effectiveCategoryWeights,
      policyHints: {
        priorityDirections: array(policyControl && policyControl.priorityDirections), avoidDirections: array(policyControl && policyControl.avoidDirections),
        manualPriorityTargets: array(policyControl && policyControl.manualPriorityTargets), manualBlockedTargets: array(policyControl && policyControl.manualBlockedTargets),
        finalDecision: text(policyControl && policyControl.finalDecision)
      },
      signalPlanVersion: array(marketSignalPlan.sourcePlans).map((row) => [row.type, row.id, row.validUntil, row.decay].join(":" )).join("|") + "|policy:" + array(policyControl && policyControl.sources).map((row) => [row.type,row.id,row.validUntil].join(":" )).join("|")
    });
    const items = mergeCandidateItems(selection && selection.items, selection && selection.privateReviewItems, maxCandidates);
    const selectionInput = array(selection && selection.items).length;
    const privateInput = Number(selection && selection.meta && selection.meta.privateReview && selection.meta.privateReview.raw || 0);
    report.summary.collected = Math.max(items.length, selectionInput, privateInput);
    report.summary.considered = items.length;
    report.summary.researchCandidates = items.filter((item) => plain(item && item.brokerageVerification).supplierResearchEligible === true).length;
    report.summary.evidenceReady = items.filter((item) => plain(item && item.brokerageVerification).supplierReviewEligible === true).length;
    report.trace = array(selection && selection.meta && selection.meta.discovery).slice(0, 30);
    report.collection = { selectorVersion: text(selection && selection.version) || null, targetSource: text(selection && selection.geo && selection.geo.source) || null, discoveryMode: "responsible_supplier", rankingMode: "trust_first_revenue_tiebreak_only", entityKind: "supplier", legacyProductSelectorItemsIgnored: array(selection && selection.items).length, privateSupplierReviewItems: array(selection && selection.privateReviewItems).length, marketSignalPlanApplied: report.marketSignals && report.marketSignals.active === true, administratorPolicyApplied: report.policyControl && report.policyControl.active === true, categoryWeights: plain(report.policyControl && report.policyControl.effectiveCategoryWeights || report.marketSignals && report.marketSignals.categoryWeights), priorityCategories: array(report.marketSignals && report.marketSignals.priorityCategories), policyPriorityTargets: array(report.policyControl && report.policyControl.manualPriorityTargets), policyBlockedTargets: array(report.policyControl && report.policyControl.manualBlockedTargets), productPageImport: false, publicPublication: false };
    const ai = await openAiAssessment(items, scope); report.ai = { provider: ai.provider, model: ai.model, error: ai.error || null, trustScale: AI_TRUST_SCALE, recommendationRule: "AI recommendation is advisory and cannot bypass the hard trust or operating-performance gates." };
    const ranked = items.map((item, index) => ({
      item, originalIndex: index,
      assessment: Object.assign({ provider: ai.provider, model: ai.model }, ai.assessments[index] || deterministicAssessment([item])[0])
    })).sort((left, right) =>
      Number(right.assessment.approvalReady === true) - Number(left.assessment.approvalReady === true) ||
      Number(right.assessment.hardGatePassed === true) - Number(left.assessment.hardGatePassed === true) ||
      Number(right.assessment.trustScore || right.assessment.score || 0) - Number(left.assessment.trustScore || left.assessment.score || 0) ||
      Number(right.assessment.commercialScore || 0) - Number(left.assessment.commercialScore || 0) ||
      itemTitle(left.item).localeCompare(itemTitle(right.item))
    );
    report.summary.ranked = ranked.length;
    const persistenceEntries = ranked.map((entry, position) => ({
      item: entry.item,
      assessment: Object.assign({}, entry.assessment, { rank: position + 1 })
    }));
    const persistenceResults = opts.dryRun === true ? [] : await persistCandidateBatch(persistenceEntries, scope, opts.actorId, manualIds, manualRows);
    for (let position = 0; position < ranked.length; position += 1) {
      const rank = position + 1, entry = ranked[position], item = entry.item;
      const assessment = Object.assign({}, entry.assessment, { rank });
      if (assessment.hardGatePassed === true) report.summary.trustGatePassed += 1;
      if (assessment.approvalReady === true) report.summary.approvalReady += 1;
      const result = opts.dryRun === true ? { status: "preview", candidateId: null, error: null } : (persistenceResults[position] || { status: "storage_error", candidateId: null, error: "후보 저장 결과가 없습니다." });
      if (result.error) {
        report.summary.persistenceFailed += 1;
        report.persistenceErrors.push({ rank, title: itemTitle(item), url: itemUrl(item), error: result.error });
      }
      if (/created_candidate/.test(result.status)) report.summary.created += 1;
      else if (/updated_candidate/.test(result.status)) report.summary.updated += 1;
      else if (/hold/.test(result.status)) report.summary.held += 1;
      else if (/manual_preserved|existing_non_ai_preserved|operator_state_preserved/.test(result.status)) report.summary.manualPreserved += 1;
      else if (/preview/.test(result.status)) report.summary.previewed += 1;
      else report.summary.skipped += 1;
      report.candidates.push({
        rank, originalIndex: entry.originalIndex, candidateId: result.candidateId || null, entityKind: "supplier",
        supplierType: text(item && item.supplierProfile && item.supplierProfile.type) || "unclassified",
        title: itemTitle(item), url: itemUrl(item), collectionStage: "responsible_supplier_private_discovery",
        productImport: false, transactionAtSupplier: true, decision: assessment.decision,
        score: assessment.trustScore || assessment.score, trustScore: assessment.trustScore || assessment.score,
        commercialScore: assessment.commercialScore || 0, trustTier: assessment.trustTier,
        rating10: Number(assessment.rating10 || trustRating10(assessment.trustScore || assessment.score)),
        recommendation: text(assessment.recommendation) || policyRecommendation(assessment),
        recommendationLabel: text(assessment.recommendationLabel) || recommendationLabel(assessment.recommendation),
        assessmentConfidence: Number(assessment.assessmentConfidence || 0), assessmentMode: text(assessment.assessmentMode) || "deterministic_fallback",
        aiSummary: text(assessment.aiSummary), strengths: clampList(assessment.strengths, 5, 180),
        concerns: clampList(assessment.concerns, 5, 180), nextChecks: clampList(assessment.nextChecks, 5, 180),
        aiAssessment: {
          scale: "1_to_10", rating10: Number(assessment.rating10 || trustRating10(assessment.trustScore || assessment.score)),
          rank, recommendation: text(assessment.recommendation) || policyRecommendation(assessment),
          recommendationLabel: text(assessment.recommendationLabel) || recommendationLabel(assessment.recommendation),
          confidence: Number(assessment.assessmentConfidence || 0), mode: text(assessment.assessmentMode) || "deterministic_fallback",
          summary: text(assessment.aiSummary), strengths: clampList(assessment.strengths, 5, 180),
          concerns: clampList(assessment.concerns, 5, 180), nextChecks: clampList(assessment.nextChecks, 5, 180)
        },
        hardGatePassed: assessment.hardGatePassed === true, approvalReady: assessment.approvalReady === true,
        evidence: evidenceProjection(item),
        missingEvidence: array(assessment.missingEvidence), performanceMissing: array(assessment.performanceMissing),
        reason: assessment.reason, persistence: result.status, persistenceError: result.error || null
      });
    }
    if (report.persistenceErrors.length) {
      report.ok = false;
      report.errorCode = "PARTIAL_SUPPLIER_PERSISTENCE_FAILURE";
      report.error = report.summary.persistenceFailed + "개 후보가 저장되지 않았습니다. 해당 국가의 다음 예약에서 재확인이 필요합니다.";
      report.storageWarning = report.summary.persistenceFailed + "개 후보 저장 실패: 서버 DB에 저장된 것으로 표시하지 않습니다.";
    }
  } catch (error) {
    report.ok = false; report.error = text(error && error.message); report.errorCode = text(error && error.code) || null;
  }
  report.finishedAt = iso(); report.durationMs = Math.max(0, Date.parse(report.finishedAt) - Date.parse(report.startedAt));
  if (opts.dryRun !== true) {
    try { await updateRunState(scope, specificSetting(state, region === "NATIONWIDE" ? "country" : "subdivision", { countryCode: country, subdivisionCode: region }), report, opts.actorId); }
    catch (error) { report.runStateWarning = text(error && error.message); }
  }
  return report;
}

function supplierRowUrl(row){return first(row&&row.sourceCandidateUrl,row&&row.url,row&&row.normalizedSupplierUrl);}
function supplierRowUrls(row){return Array.from(new Set([row&&row.sourceCandidateUrl,row&&row.url,row&&row.normalizedSupplierUrl].map((value)=>researchCandidateUrl({url:value})).filter(Boolean)));}
function sameSupplierUrl(row,url){const target=researchCandidateUrl({url});if(!target)return false;const targetLower=target.toLowerCase(),targetRoot=supplierRootUrl(target);return supplierRowUrls(row).some((candidate)=>candidate.toLowerCase()===targetLower||(targetRoot&&supplierRootUrl(candidate)===targetRoot)||sameSupplierSite(candidate,target));}
function supplierRowHost(row){try{return new URL(researchCandidateUrl({url:supplierRowUrl(row)})).hostname.toLowerCase().replace(/^www\./,"");}catch(_error){return"";}}
async function supplierScopedCandidateRows(scope,fields,extra,limitInput){
  const country=normalizeCountry(scope&&scope.country),region=normalizeRegion(scope&&scope.region||"NATIONWIDE",country)||"NATIONWIDE",limit=Math.max(1,Math.min(3000,Number(limitInput)||1000)),seen=new Map(),paths=[["->>targetCountry","->>targetRegion"],["->aiAutomation->>country","->aiAutomation->>region"]];let successful=false;
  for(const pair of paths){
    const query="select="+fields+"&source_ref=eq."+encodeURIComponent(SOURCE_REF)+"&source_payload"+pair[0]+"=eq."+encodeURIComponent(country)+"&source_payload"+pair[1]+"=eq."+encodeURIComponent(region)+(extra||"")+"&order=updated_at.desc&limit="+limit;
    try{const rows=array(await SlotStore.request(SlotStore.rest("gslot_candidates",query),{method:"GET"}));successful=true;for(const row of rows){const id=text(row&&row.id);if(id&&!seen.has(id))seen.set(id,row);if(seen.size>=limit)break;}}catch(_error){}
    if(seen.size>=limit)break;
  }
  if(!successful){const error=new Error("현재 국가의 책임 공급업체 원장을 읽지 못했습니다.");error.statusCode=502;throw error;}
  return Array.from(seen.values()).slice(0,limit);
}
async function persistSupplierSuppression(scope,row,actorId,action,key,exactSelectedUrl){
  const url=supplierControlTargetUrl(exactSelectedUrl||supplierRowUrl(row)); if(!url) return {status:"suppression_not_persisted",reason:"url_missing"};
  const id="country_supplier_control_"+sha256(scope.country+"|"+scope.region+"|"+url).slice(0,24),now=iso();
  const payload={entityKind:"supplier_control_tombstone",targetCountry:scope.country,targetRegion:scope.region,sourceCandidateUrl:url,supplierOfficialUrl:first(row&&row.normalizedSupplierUrl,url),operatorControl:{action,key,blockedAt:now,blockedBy:text(actorId)||"administrator",preventsRediscovery:true},aiAutomation:{country:scope.country,region:scope.region,operatorDecision:action,operatorDecisionAt:now,operatorDecisionBy:text(actorId)||"administrator",publicPublication:false,productImport:false}};
  const dbrow={id,kind:"supplier",title:text(row&&row.title)||supplierHostLabel(supplierRowHost(row)),official_url:url,status:checkedCandidateStatus(null),source_ref:SOURCE_REF,description:"Administrator supplier research suppression tombstone. It prevents the same URL or domain from being reintroduced automatically.",owner_note:"표시 데이터는 제거하고 재수집 방지용 최소 차단 지문만 유지합니다.",source_payload:payload,updated_at:now};
  const existing=array(await SlotStore.select("gslot_candidates","select=id&id=eq."+encodeURIComponent(id)+"&limit=1"))[0];
  if(existing){const saved=array(await SlotStore.select("gslot_candidates","select=status&id=eq."+encodeURIComponent(id)+"&limit=1"))[0];dbrow.status=checkedCandidateStatus(saved);await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(id),dbrow);} else {dbrow.created_at=now;dbrow.created_by=text(actorId)||"administrator";await SlotStore.insert("gslot_candidates",dbrow,"return=representation");}
  return {status:existing?"suppression_updated":"suppression_created",candidateId:id};
}
async function removeSupplierSuppression(scope,row,key,options){
  const host=supplierRowHost(row),country=normalizeCountry(scope&&scope.country),region=normalizeRegion(scope&&scope.region||"NATIONWIDE",country)||"NATIONWIDE";
  options=plain(options);
  const rows=array(await supplierScopedCandidateRows(scope,"id,source_payload","",1000));
  const targets=rows.filter((entry)=>{
    const payload=plain(entry&&entry.source_payload),control=plain(payload.operatorControl);
    if(payload.entityKind!=="supplier_control_tombstone"||control.preventsRediscovery!==true)return false;
    const payloadCountry=normalizeCountry(payload.targetCountry),payloadRegion=normalizeRegion(payload.targetRegion||"NATIONWIDE",payloadCountry)||"NATIONWIDE";
    const payloadHost=supplierRowHost({url:first(payload.supplierOfficialUrl,payload.sourceCandidateUrl)});
    return payloadCountry===country&&payloadRegion===region&&(
      (key&&text(control.key)===text(key))||
      (options.matchHost===true&&host&&payloadHost===host)
    );
  });
  for(const target of targets){if(target&&target.id) await SlotStore.remove("gslot_candidates","id=eq."+encodeURIComponent(target.id));}
  return {status:targets.length?"suppression_removed":"suppression_not_found",removed:targets.length};
}
async function persistentSupplierSuppressionKeys(scope){
  try{const country=normalizeCountry(scope&&scope.country),region=normalizeRegion(scope&&scope.region||"NATIONWIDE",country)||"NATIONWIDE",rows=array(await supplierScopedCandidateRows({country,region},"id,source_payload","",1000)),keys=[];for(const entry of rows){const payload=plain(entry&&entry.source_payload),control=plain(payload.operatorControl);if(payload.entityKind!=="supplier_control_tombstone"||control.preventsRediscovery!==true)continue;const payloadCountry=normalizeCountry(first(payload.targetCountry,plain(payload.aiAutomation).country)),payloadRegion=normalizeRegion(first(payload.targetRegion,plain(payload.aiAutomation).region,"NATIONWIDE"),payloadCountry)||"NATIONWIDE";if(payloadCountry===country&&payloadRegion===region&&text(control.key))keys.push(text(control.key));}return Array.from(new Set(keys));}catch(_error){return[];}
}
async function manualSupplierRegister(actorId,input){
  const scope=researchScope(input),name=text(input&&input.name).slice(0,140),officialUrl=supplierRootUrl(input&&input.officialUrl),rawProduct=text(input&&input.productPageUrl),productPageUrl=rawProduct?safeUrl(rawProduct):officialUrl,supplierType=lower(input&&input.supplierType||"responsible_seller");
  if(!name||!officialUrl){const error=new Error("업체명과 HTTPS 공식 업체 URL을 확인하세요.");error.statusCode=400;throw error;}
  if(rawProduct&&!productPageUrl){const error=new Error("공식 상품 목록 페이지는 HTTPS 주소여야 합니다.");error.statusCode=400;throw error;}
  if(productPageUrl&&!sameSupplierSite(officialUrl,productPageUrl)){const error=new Error("공식 상품 목록 페이지는 등록 업체와 같은 도메인 또는 그 하위 도메인이어야 합니다.");error.statusCode=400;throw error;}
  const existingJob=await researchJobRule(scope),host=(()=>{try{return new URL(officialUrl).hostname.toLowerCase().replace(/^www\./,"");}catch(_e){return"";}})(),urlKey="url:"+sha256(officialUrl.toLowerCase()).slice(0,32),hostKey=host?"host:"+host:"",persistentBlockedKeys=await persistentSupplierSuppressionKeys(scope),blockedKeys=new Set(array(existingJob&&existingJob.blockedSupplierKeys).concat(persistentBlockedKeys).map(text).filter(Boolean));
  if(blockedKeys.has(urlKey)||blockedKeys.has(hostKey)){const error=new Error("이 업체 URL 또는 도메인은 현재 범위에서 영구 제외·차단되어 있습니다. 먼저 후보 제외 업체 목록에서 차단을 해제하세요.");error.statusCode=409;throw error;}
  const registry=await manualSupplierRegistry(scope),now=iso(),id="manual_supplier_"+sha256(scope.country+"|"+scope.region+"|"+officialUrl.toLowerCase()).slice(0,24),existingEntry=array(registry.suppliers).find((row)=>supplierRootUrl(row&&row.officialUrl)===officialUrl),affiliateSettlement=normalizeAffiliateSettlement(input&&input.affiliateSettlement,{existing:existingEntry&&existingEntry.affiliateSettlement,validate:true,operatorApproved:true,administratorSelected:true,actorId}),entry={id,name,officialUrl,productPageUrl:productPageUrl||officialUrl,supplierType,affiliateSettlement,adminPinned:true,state:"active",registeredAt:existingEntry&&existingEntry.registeredAt||now,registeredBy:existingEntry&&existingEntry.registeredBy||text(actorId)||"administrator",updatedAt:now,updatedBy:text(actorId)||"administrator"};
  registry.suppliers=array(registry.suppliers).filter((row)=>supplierRootUrl(row&&row.officialUrl)!==officialUrl).concat([entry]);await saveManualSupplierRegistry(scope,registry,actorId);
  const seed=manualSupplierSeed(scope,entry),selectorInput={country:scope.country,region:scope.region==="NATIONWIDE"?undefined:scope.region};let inspected=seed,verificationStatus="manual_registration_verification_pending";
  try{const result=await RegionalSelector.inspectSupplierResearchStep([seed],selectorInput);inspected=Object.assign({},seed,array(result&&result.items)[0]||{});verificationStatus=text(inspected&&inspected.brokerageVerification&&inspected.brokerageVerification.researchStatus)||"verification_pending";}catch(error){inspected=Object.assign({},seed,{brokerageVerification:Object.assign({},seed.brokerageVerification,{researchStatus:"manual_registration_page_check_failed",researchError:text(error&&error.message).slice(0,180)})});verificationStatus="manual_registration_page_check_failed";}
  inspected=normalizedSupplierItem(inspected,supplierSurfaceDisposition(inspected,existingJob&&existingJob.blockedSupplierKeys));inspected.adminPinned=true;inspected.manualPinned=true;inspected.manualRegistered=true;inspected.manualSupplierId=id;inspected.productPageUrl=entry.productPageUrl;inspected.sourceCandidateUrl=entry.productPageUrl;
  const assessment=deterministicAssessment([inspected])[0],candidate=stagedCandidateRow({item:inspected,assessment,originalIndex:0},1);let job=existingJob&&existingJob.schema===RESEARCH_JOB_SCHEMA?existingJob:null;
  if(!job){const state=await configState(),effective=effectiveSetting(state,scope.country,scope.region==="NATIONWIDE"?"":scope.region);job={schema:RESEARCH_JOB_SCHEMA,version:VERSION,jobId:"country_research_manual_"+sha256(now+"|"+officialUrl).slice(0,20),status:"complete",manualOnly:true,startedAt:now,createdAt:now,finishedAt:now,scope,effective,selectorInput,researchPlanVersion:"manual-supplier-registration",planRows:[],planDiagnostics:{manualOnly:true,manualPinnedSuppliers:1},searchTasks:[],searchCursor:0,blockedSupplierKeys:[],manualSupplierCount:1,rawCandidates:[inspected],supplierHoldingCandidates:[],supplierBlockedCandidates:[],inspectionPool:[inspected],inspectCursor:1,inspectedCandidates:[inspected],reviewPool:[inspected],rankQueue:[inspected],rankCursor:1,rankAttempt:0,rankedEntries:[{item:inspected,assessment,originalIndex:0}],candidates:[candidate],trace:[{source:"manual-supplier-registration",status:verificationStatus,at:now,url:officialUrl,productPageUrl:entry.productPageUrl}],errors:[],lastError:null,marketSignals:{active:false,categoryWeights:{}},policyControl:{active:false,categoryWeights:{},priorityDirections:[],avoidDirections:[],manualPriorityTargets:[],manualBlockedTargets:[]}};}
  else{job.rawCandidates=mergeResearchItems([inspected],job.rawCandidates,SUPPLIER_RAW_LIMIT,job.blockedSupplierKeys);job.inspectedCandidates=mergeResearchItems([inspected],job.inspectedCandidates,300,job.blockedSupplierKeys);job.reviewPool=preservePinnedReviewPool([inspected].concat(array(job.reviewPool)),job.inspectedCandidates);job.rankQueue=preservePinnedReviewPool([inspected].concat(array(job.rankQueue)),job.reviewPool);job.rankedEntries=array(job.rankedEntries).filter((row)=>!sameSupplierUrl(row&&row.item,officialUrl));job.rankedEntries.unshift({item:inspected,assessment,originalIndex:0});job.candidates=reindexCandidateRows([candidate].concat(array(job.candidates).filter((row)=>!sameSupplierUrl(row,officialUrl))));job.supplierHoldingCandidates=array(job.supplierHoldingCandidates).filter((row)=>!sameSupplierUrl(row,officialUrl));job.supplierBlockedCandidates=array(job.supplierBlockedCandidates).filter((row)=>!sameSupplierUrl(row,officialUrl));job.manualSupplierCount=activeManualSupplierSeeds(registry).length;job.manualOnly=job.manualOnly===true&&array(job.searchTasks).length===0;job.status=["searching","inspecting","ranking"].includes(job.status)?job.status:"complete";if(job.status==="complete")job.finishedAt=now;job.trace=array(job.trace).concat([{source:"manual-supplier-registration",status:verificationStatus,at:now,url:officialUrl,productPageUrl:entry.productPageUrl,actor:text(actorId)||"administrator"}]).slice(-160);}
  await saveResearchJob(job,actorId);const result=publicResearchJob(job);result.manualRegistration={id,officialUrl,productPageUrl:entry.productPageUrl,adminPinned:true,affiliateSettlement:entry.affiliateSettlement,verificationStatus,publicPublication:false,productImport:false,settlementExecution:false};return result;
}

async function persistSupplierResearchDecision(scope,targetRow,action,actorId,options){
  options=plain(options);const exactUrl=supplierControlTargetUrl(options.selectedUrl||supplierRowUrl(targetRow)),targetHost=supplierRowHost(targetRow),matchHost=options.matchHost===true;
  if(!exactUrl&&!targetHost)return{updated:0};
  let rows=[];if(Array.isArray(options.rows))rows=options.rows;else try{rows=array(await supplierScopedCandidateRows(scope,"id,status,source_ref,official_url,source_payload","",1000));}catch(error){return{updated:0,error:text(error&&error.message)||"supplier_ledger_read_failed"};}
  let updated=0;const now=iso(),actor=text(actorId)||"administrator";
  for(const entry of rows){
    if(entry&&entry.__deleted===true)continue;
    const payload=plain(entry&&entry.source_payload),automation=plain(payload.aiAutomation);
    const durableCountry=normalizeCountry(first(automation.country,payload.targetCountry,plain(payload.countrySupply).country));
    const durableRegion=normalizeRegion(first(automation.region,payload.targetRegion,plain(payload.countrySupply).region,"NATIONWIDE"),scope.country)||"NATIONWIDE";
    if(durableCountry!==scope.country||durableRegion!==scope.region)continue;
    if(text(payload.entityKind)==="supplier_control_tombstone")continue;
    const specificUrls=[payload.sourceCandidateUrl,payload.url,automation.sourceUrl].map(supplierControlTargetUrl).filter(Boolean);
    const urls=Array.from(new Set(specificUrls.concat([entry&&entry.official_url,payload.supplierOfficialUrl,automation.officialUrl].map(supplierControlTargetUrl).filter(Boolean))));
    const rowHost=(()=>{try{return new URL(urls[0]||"").hostname.toLowerCase().replace(/^www\./,"");}catch(_e){return"";}})();
    if(matchHost?(!!targetHost&&rowHost===targetHost):(!!exactUrl&&urls.some((value)=>value.toLowerCase()===exactUrl.toLowerCase()))){
      if(action==="dismiss"){
        await SlotStore.remove("gslot_candidates","id=eq."+encodeURIComponent(text(entry.id)));
        const remaining=array(await SlotStore.select("gslot_candidates","select=id&id=eq."+encodeURIComponent(text(entry.id))+"&limit=1"));
        if(remaining.length)throw new Error("supplier_candidate_delete_not_confirmed:"+text(entry.id));
        entry.__deleted=true;updated+=1;continue;
      }
      let status=lower(entry&&entry.status)||"approval_pending";
      if(action==="hold"||action==="unblock")status="hold";
      else if(action==="restore"||action==="keep")status="approval_pending";
      else if(action==="purge"||action==="block")status="suppressed";
      else if(action==="remove_from_list")status="removed";
      payload.aiAutomation=Object.assign({},automation,{operatorDecision:action,operatorDecisionAt:now,operatorDecisionBy:actor,publicPublication:false,productImport:false,hiddenFromCountryQueue:action==="remove_from_list",rediscoveryAllowed:action==="remove_from_list"});
      payload.supplierProfile=Object.assign({},plain(payload.supplierProfile),{operatorReviewState:action,productCatalogImportAllowed:false});
      payload.supplierTrust=Object.assign({},plain(payload.supplierTrust),{operatorReviewState:action,automaticProductImport:false,automaticPublicPromotion:false});
      status=checkedCandidateStatus(entry);
      const changed=await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(text(entry.id)),{status,source_payload:payload,updated_at:now});if(!array(changed).some((item)=>text(item&&item.id)===text(entry.id)))throw new Error("supplier_candidate_update_not_confirmed:"+text(entry.id));updated+=1;
    }
  }
  return{updated};
}

function supplierControlTargetUrl(value){
  const url=safeUrl(value);if(!url)return "";
  try{const u=new URL(url);u.hash="";return u.toString();}catch(_error){return url;}
}

async function recoverSupplierManagementJob(scope){
  const rows=array(await listAutomationCandidates(scope.country,scope.region)),now=iso(),active=[],holding=[],blocked=[];for(const row of rows){if(text(row&&row.id).startsWith("country_supplier_control_"))continue;const status=lower(row&&row.status);if(status==="hold")holding.push(row);else if(status==="rejected")blocked.push(row);else if(status!=="removed"&&status!=="suppressed")active.push(row);}const state=await configState(),effective=effectiveSetting(state,scope.country,scope.region==="NATIONWIDE"?"":scope.region),blockedSupplierKeys=await persistentSupplierSuppressionKeys(scope);return{schema:RESEARCH_JOB_SCHEMA,version:VERSION,jobId:"country_research_management_recovery_"+sha256(scope.country+"|"+scope.region).slice(0,20),status:"complete",managementRecovered:true,startedAt:now,createdAt:now,finishedAt:now,scope,effective,researchPlanVersion:"durable-supplier-ledger-recovery",planRows:[],planDiagnostics:{managementRecovered:true},searchTasks:[],searchCursor:0,blockedSupplierKeys,manualSupplierCount:active.filter((row)=>row&&row.adminPinned===true).length,rawCandidates:active.concat(holding,blocked),supplierHoldingCandidates:holding,supplierBlockedCandidates:blocked,inspectionPool:[],inspectCursor:0,inspectedCandidates:[],reviewPool:active,rankQueue:active,rankCursor:active.length,rankAttempt:0,rankedEntries:[],candidates:reindexCandidateRows(active),trace:[{source:"supplier-management-recovery",status:"recovered_from_durable_ledger",at:now,count:rows.length}],errors:[],lastError:null,marketSignals:{active:false,categoryWeights:{}},policyControl:{active:false,categoryWeights:{},priorityDirections:[],avoidDirections:[],manualPriorityTargets:[],manualBlockedTargets:[]}};}

// Operator actions must address precisely the selected research URL. The general
// sameSupplierUrl() is intentionally looser for supplier discovery deduplication,
// but it must never delete/block an unrelated catalogue page on the same host.
function operatorSupplierUrlMatch(row,url){
  const target=supplierControlTargetUrl(url);
  return !!target&&[row&&row.sourceCandidateUrl,row&&row.url,row&&row.normalizedSupplierUrl,row&&row.officialUrl,row&&row.productPageUrl].map(supplierControlTargetUrl).some((value)=>!!value&&value.toLowerCase()===target.toLowerCase());
}
async function researchCandidateAction(actorId,input){
  const scope=researchScope(input);let job=await researchJobRule(scope);if(!job||job.schema!==RESEARCH_JOB_SCHEMA)job=await recoverSupplierManagementJob(scope);
  const action=lower(input&&input.decision),requested=Array.from(new Set(array(input&&input.urls).concat([first(input&&input.url,input&&input.supplierUrl)]).map(supplierControlTargetUrl).filter(Boolean))).slice(0,500),allowed=["keep","hold","unpin","restore","dismiss","purge","block","unblock","remove_from_list"];
  if(!requested.length||!allowed.includes(action)){const error=new Error("공급업체 후보 URL과 유지·보류·고정해제·복원·목록삭제·영구제외·차단·차단해제 결정을 확인하세요.");error.statusCode=400;throw error;}
  let active=array(job.candidates),holding=array(job.supplierHoldingCandidates),blocked=array(job.supplierBlockedCandidates);
  const keys=new Set(array(job.blockedSupplierKeys).map(text).filter(Boolean)),hiddenUrls=new Set(array(job.operatorHiddenSupplierUrls).map(supplierControlTargetUrl).filter(Boolean).map(lower)),results=[],registry=await manualSupplierRegistry(scope);let manualRows=array(registry.suppliers),manualChanged=false,durableRows=[],durableReadError="";
  try{durableRows=array(await supplierScopedCandidateRows(scope,"id,status,source_ref,official_url,source_payload","",3000));}catch(error){durableReadError=text(error&&error.message)||"supplier_ledger_read_failed";}
  if(durableReadError){const error=new Error("공급업체 후보 원장 조회 실패: "+durableReadError+". 현재 목록 변경을 수행하지 않았습니다.");error.statusCode=503;throw error;}
  function allRows(){return active.concat(holding,blocked);}function removeUrl(rows,url){return array(rows).filter((row)=>!operatorSupplierUrlMatch(row,url));}function addUnique(rows,row){const url=supplierRowUrl(row);return removeUrl(rows,url).concat([row]);}
  function removeManualExact(url){const before=manualRows.length;manualRows=manualRows.filter((row)=>supplierControlTargetUrl(row&&row.officialUrl)!==supplierControlTargetUrl(url));if(before!==manualRows.length)manualChanged=true;}
  function removeManualHost(host){const before=manualRows.length;manualRows=manualRows.filter((row)=>{try{return new URL(supplierRootUrl(row&&row.officialUrl)).hostname.toLowerCase().replace(/^www\./,"")!==host;}catch(_e){return true;}});if(before!==manualRows.length)manualChanged=true;}
  for(const targetUrl of requested){
    let target=allRows().find((row)=>operatorSupplierUrlMatch(row,targetUrl));
    if(!target&&!durableReadError){
      const wanted=supplierControlTargetUrl(targetUrl).toLowerCase();
      const durableRow=durableRows.find((entry)=>{
        const payload=plain(entry&&entry.source_payload),automation=plain(payload.aiAutomation);
        const candidates=[payload.sourceCandidateUrl,payload.supplierOfficialUrl,payload.url,entry&&entry.official_url,automation.sourceUrl,automation.officialUrl].map(supplierControlTargetUrl).filter(Boolean);
        return candidates.some((value)=>value.toLowerCase()===wanted);
      });
      if(durableRow){
        const payload=plain(durableRow.source_payload),automation=plain(payload.aiAutomation),official=supplierControlTargetUrl(first(payload.supplierOfficialUrl,durableRow.official_url,targetUrl));
        target={
          id:text(durableRow.id),title:first(durableRow.title,payload.title,payload.supplierName,automation.supplierName),
          url:targetUrl,sourceCandidateUrl:targetUrl,normalizedSupplierUrl:official||targetUrl,officialUrl:official||targetUrl,
          supplierType:first(payload.supplierType,automation.supplierType,"research_reference"),queueState:lower(durableRow.status)==="suppressed"?"blocked":lower(durableRow.status)==="hold"?"holding":"active",
          durableCandidateId:text(durableRow.id)
        };
      }
    }
    if(!target){results.push({url:targetUrl,status:"not_found"});continue;}
    if(["purge","block","dismiss","remove_from_list"].includes(action))hiddenUrls.add(targetUrl.toLowerCase());
    else if(["restore","unblock","keep","hold"].includes(action))hiddenUrls.delete(targetUrl.toLowerCase());
    const host=supplierRowHost(target),urlKey="url:"+sha256(targetUrl.toLowerCase()).slice(0,32),hostKey=host?"host:"+host:"";
    if(action==="keep"){active=active.map((row)=>operatorSupplierUrlMatch(row,targetUrl)?Object.assign({},row,{operatorDecision:"keep",updatedAt:iso()}):row);
    }else if(action==="unpin"){active=active.map((row)=>operatorSupplierUrlMatch(row,targetUrl)?Object.assign({},row,{adminPinned:false,manualPinned:false,operatorDecision:"unpin",updatedAt:iso()}):row);removeManualExact(targetUrl);
    }else if(action==="hold"){active=removeUrl(active,targetUrl);blocked=removeUrl(blocked,targetUrl);holding=addUnique(holding,Object.assign({},target,{adminPinned:false,manualPinned:false,queueState:"holding",holdReason:"operator_hold",operatorDecision:"hold",updatedAt:iso()}));removeManualExact(targetUrl);
    }else if(action==="restore"){const hostWasBlocked=!!(hostKey&&keys.has(hostKey));holding=removeUrl(holding,targetUrl);blocked=removeUrl(blocked,targetUrl);active=addUnique(active,Object.assign({},target,{adminPinned:false,manualPinned:false,queueState:"active",holdReason:null,operatorDecision:"restore",updatedAt:iso()}));keys.delete(urlKey);if(hostWasBlocked)keys.delete(hostKey);await removeSupplierSuppression(scope,target,hostWasBlocked?hostKey:urlKey,{matchHost:hostWasBlocked});
    }else if(action==="dismiss"){const hostWasBlocked=!!(hostKey&&keys.has(hostKey));active=removeUrl(active,targetUrl);holding=removeUrl(holding,targetUrl);blocked=removeUrl(blocked,targetUrl);keys.delete(urlKey);if(hostWasBlocked)keys.delete(hostKey);await removeSupplierSuppression(scope,target,hostWasBlocked?hostKey:urlKey,{matchHost:hostWasBlocked});removeManualExact(targetUrl);
    }else if(action==="purge"){keys.add(urlKey);active=removeUrl(active,targetUrl);holding=removeUrl(holding,targetUrl);blocked=removeUrl(blocked,targetUrl);await persistSupplierSuppression(scope,target,actorId,"purge",urlKey,targetUrl);removeManualExact(targetUrl);
    }else if(action==="block"){if(hostKey)keys.add(hostKey);const affected=allRows().filter((row)=>supplierRowHost(row)===host);active=active.filter((row)=>supplierRowHost(row)!==host);holding=holding.filter((row)=>supplierRowHost(row)!==host);blocked=blocked.filter((row)=>supplierRowHost(row)!==host);// Keep the block history exclusively in the durable suppression ledger, not the current candidate worklist.
      await persistSupplierSuppression(scope,target,actorId,"block",hostKey,targetUrl);removeManualHost(host);
    }else if(action==="unblock"){keys.delete(urlKey);if(hostKey)keys.delete(hostKey);const same=blocked.filter((row)=>sameSupplierUrl(row,targetUrl)||supplierRowHost(row)===host);blocked=blocked.filter((row)=>!same.includes(row));for(const row of same)holding=addUnique(holding,Object.assign({},row,{adminPinned:false,manualPinned:false,queueState:"holding",holdReason:"operator_unblocked_review_required",operatorDecision:"unblock",updatedAt:iso()}));await removeSupplierSuppression(scope,target,hostKey||urlKey,{matchHost:true});
    }else if(action==="remove_from_list"){active=removeUrl(active,targetUrl);holding=removeUrl(holding,targetUrl);blocked=removeUrl(blocked,targetUrl);removeManualExact(targetUrl);}
    // Keep the persisted private supplier ledger aligned with the research
    // workspace so hold/restore/block states survive a new cumulative run.
    let durable={updated:0},durableError=durableReadError;
    if(!durableError){try{durable=await persistSupplierResearchDecision(scope,target,action,actorId,{matchHost:action==="block",selectedUrl:targetUrl,rows:durableRows});if(durable&&durable.error)durableError=text(durable.error);}catch(error){durableError=text(error&&error.message)||"supplier_ledger_write_failed";}}
    results.push({url:targetUrl,host,status:durableError?"durable_failed":action,requestedAction:action,durableUpdated:Number(durable&&durable.updated||0),durableError:durableError||null,worklistRemoved:["purge","block","dismiss","remove_from_list"].includes(action)});
  }
  if(manualChanged){registry.suppliers=manualRows;await saveManualSupplierRegistry(scope,registry,actorId);}job.operatorHiddenSupplierUrls=Array.from(hiddenUrls).slice(-3000);job.candidates=reindexCandidateRows(active);job.supplierHoldingCandidates=holding;job.supplierBlockedCandidates=blocked;job.blockedSupplierKeys=Array.from(keys);job.manualSupplierCount=manualRows.filter((row)=>row&&row.adminPinned===true&&row.state!=="disabled").length;job.trace=array(job.trace).concat(results.map((row)=>({source:"supplier-candidate-control",status:row.status,at:iso(),url:row.url,host:row.host||null,actor:text(actorId)||"administrator"}))).slice(-160);await saveResearchJob(job,actorId);
  const result=publicResearchJob(job);result.candidateAction={action,requested:requested.length,processed:results.filter((row)=>row.status!=="not_found"&&row.status!=="durable_failed").length,notFound:results.filter((row)=>row.status==="not_found").length,durableFailed:results.filter((row)=>row.status==="durable_failed").length,results,blockedKeyCount:job.blockedSupplierKeys.length,manualRegistryUpdated:manualChanged,publicPublication:false,productImport:false};return result;
}

async function listAutomationCandidates(countryCode, regionCode) {
  const country = normalizeCountry(countryCode); const region = normalizeRegion(regionCode || "NATIONWIDE", country) || "NATIONWIDE";
  // The durable supplier ledger is shared by every country.  Reading every
  // supplier row globally and filtering in JavaScript makes one country's admin
  // page slower as the other 200+ countries grow.  Scope the database read first
  // and paginate only that country/region.  Every current supplier row carries
  // both aiAutomation and targetCountry/targetRegion scope metadata.
  async function scopedRows(pathCountry,pathRegion){
    const rows=[],seenRowIds=new Set(),pageSize=500;let offset=0;
    while(true){
      const query="select=id,kind,title,official_url,status,source_ref,thumbnail_url,owner_note,source_payload,created_at,updated_at"+
        "&source_ref=eq."+encodeURIComponent(SOURCE_REF)+
        "&source_payload"+pathCountry+"=eq."+encodeURIComponent(country)+
        "&source_payload"+pathRegion+"=eq."+encodeURIComponent(region)+
        "&order=updated_at.desc&limit="+pageSize+"&offset="+offset;
      const page=array(await SlotStore.request(SlotStore.rest("gslot_candidates",query),{method:"GET"}));
      let added=0;
      for(const row of page){const id=text(row&&row.id)||sha256({url:row&&row.official_url,updatedAt:row&&row.updated_at});if(seenRowIds.has(id))continue;seenRowIds.add(id);rows.push(row);added+=1;}
      if(page.length<pageSize||added===0)break;
      offset+=page.length;
    }
    return rows;
  }
  // Mixed-generation supplier records can use either scope location.
  // A successful empty read of the newer path is NOT proof that the older
  // country-local records are absent.  Never restart a country on a partial
  // scope scan; both reads must complete before treating zero as genuine.
  const currentRows=await scopedRows("->aiAutomation->>country","->aiAutomation->>region");
  const legacyRows=await scopedRows("->>targetCountry","->>targetRegion");
  const byId=new Map();
  for(const row of array(currentRows).concat(array(legacyRows))){
    const id=text(row&&row.id);if(id&&!byId.has(id))byId.set(id,row);
  }
  const rows=Array.from(byId.values());
  return array(rows).filter((row) => {
    const payload=plain(row&&row.source_payload),automation=plain(payload.aiAutomation);
    const rowCountry=normalizeCountry(first(automation.country,payload.targetCountry)),rowRegion=normalizeRegion(first(automation.region,payload.targetRegion,"NATIONWIDE"),rowCountry)||"NATIONWIDE";
    return rowCountry===country&&rowRegion===region&&text(payload.entityKind)!=="supplier_control_tombstone";
  }).map((row) => {
    const payload = plain(row && row.source_payload), automation = plain(payload.aiAutomation), profile = plain(payload.supplierProfile), evidence = plain(payload.brokerageVerification), contract = plain(payload.intermediaryContract), trust = plain(payload.supplierTrust);
    return {
      id: text(row.id), kind: text(row.kind) || "supplier", entityKind: "supplier", title: text(row.title), url: safeUrl(row.official_url),
      // The public management projection uses the latest operator decision,
      // NOT the restricted SQL status column. This preserves the old hold /
      // rejected / removed lists after DB-compatible updates.
      status:(()=>{const action=lower(automation.operatorDecision||profile.operatorReviewState);
        if(["hold","unblock"].includes(action))return "hold";
        if(["purge","block","reject"].includes(action))return "suppressed";
        if(["dismiss","remove_from_list"].includes(action))return "removed";
        if(["restore","keep","accept_for_completion"].includes(action))return "approval_pending";
        return text(row.status);
      })(),
      rank: Number(automation.rank || trust.rank || 0) || null,
      thumbnailUrl: safeUrl(row.thumbnail_url) || null, supplier: profile, trust, evidence: {
        official: evidence.official === true, responsibleEntity: evidence.responsibleEntity === true, directSales: evidence.directSales === true,
        payment: evidence.payment === true, secureTransport: evidence.secureTransport === true,
        shipping: evidence.shipping === true, tracking: evidence.tracking === true, deliveryCommitment: evidence.deliveryCommitment === true,
        returns: evidence.returns === true, refund: evidence.refund === true, service: evidence.service === true, contactChannel: evidence.contactChannel === true,
        warranty: evidence.warranty === true, termsPrivacy: evidence.termsPrivacy === true,
        legalIdentity: evidence.legalIdentity === true, marketplace: evidence.marketplace === true,
        supplierReviewEligible: evidence.supplierReviewEligible === true, supplierResearchEligible: evidence.supplierResearchEligible === true,
        trustEvidenceReady: evidence.trustEvidenceReady === true, researchStatus: text(evidence.researchStatus) || null,
        policyPagesInspected: Number(evidence.policyPagesInspected || 0),
        countryLogistics:plain(evidence.countryLogistics),
        publicCountryScopeCorroborated:evidence.publicCountryScopeCorroborated===true
      },
      intermediary: contract, productImport: false, ai: automation,
      confirmedRiskSignals: array(first(automation.confirmedRiskSignals,trust.confirmedRiskSignals,payload.confirmedRiskSignals)),
      supplierType:text(profile.type||evidence.supplierType)||"unclassified", trustScore:Number(trust.trustScore||trust.score||automation.trustScore||automation.score||0), score:Number(trust.trustScore||trust.score||automation.trustScore||automation.score||0), commercialScore:Number(trust.commercialScore||automation.commercialScore||0), hardGatePassed:trust.hardGatePassed===true||evidence.supplierReviewEligible===true, approvalReady:trust.approvalReady===true, recommendation:text(automation.recommendation||trust.recommendation)||null,
      adminPinned:automation.adminPinned===true||profile.adminPinned===true, manualPinned:automation.manualPinned===true||profile.manualPinned===true, manualRegistered:automation.manualRegistered===true||profile.manualRegistered===true, manualSupplierId:text(automation.manualSupplierId||profile.manualSupplierId)||null, affiliateSettlement:plain(payload.affiliateSettlement), productPageUrl:safeUrl(payload.productPageUrl)||null, sourceCandidateUrl:safeUrl(payload.sourceCandidateUrl)||null,
      createdAt: text(row.created_at) || null, updatedAt: text(row.updated_at) || null
    };
  });
}
async function candidateAction(actorId, input) {
  const id = text(input && input.candidateId); const action = lower(input && input.decision);
  if (!id || !["accept_for_completion", "hold", "reject"].includes(action)) { const error = new Error("책임 공급업체 후보 ID와 검토 결정을 확인하세요."); error.statusCode = 400; throw error; }
  const row = array(await SlotStore.select("gslot_candidates", "select=id,status,source_ref,source_payload&limit=1&id=eq." + encodeURIComponent(id)))[0];
  if (!row || text(row.source_ref) !== SOURCE_REF) { const error = new Error("책임 공급업체 비공개 후보를 찾을 수 없습니다."); error.statusCode = 404; throw error; }
  const payload = Object.assign({}, plain(row.source_payload));
  payload.aiAutomation = Object.assign({}, plain(payload.aiAutomation), { operatorDecision: action, operatorDecisionAt: iso(), operatorDecisionBy: text(actorId) });
  payload.supplierProfile = Object.assign({}, plain(payload.supplierProfile), { operatorReviewState: action, certificationState: action === "accept_for_completion" ? "verification_pending" : action, productCatalogImportAllowed: false });
  payload.supplierTrust = Object.assign({}, plain(payload.supplierTrust), {
    operatorReviewState: action,
    certificationState: action === "accept_for_completion" ? "verification_pending" : action,
    performanceVerificationRequired: true,
    approvalReady: false,
    automaticProductImport: false,
    automaticPublicPromotion: false,
    operatorReviewedAt: iso(), operatorReviewedBy: text(actorId)
  });
  const status = checkedCandidateStatus(row);
  const note = action === "accept_for_completion"
    ? "관리자가 책임 공급업체 후보를 확인했습니다. 사업체·판매 책임·결제·배송·반품·환불·고객지원과 중개 조건을 완성한 뒤, 해당 업체 상품 중 적합한 항목만 별도 선별해야 합니다."
    : (action === "reject" ? "책임 공급업체 후보를 관리자 검토에서 제외했습니다. 자동화가 다시 승격하지 않습니다." : "책임 공급업체 후보를 관리자 검토에서 보류했습니다.");
  await SlotStore.update("gslot_candidates", "id=eq." + encodeURIComponent(id), { status, source_payload: payload, owner_note: note, updated_at: iso() });
  return { ok: true, candidateId: id, entityKind: "supplier", decision: action, status, nextGate: action === "accept_for_completion" ? "legal_contract_and_operating_performance_verification" : null, trustPolicy: TRUST_POLICY.schema, productImport: false, publicPublication: false };
}

async function maintenanceStateRule(){
  const base={schema:MAINTENANCE_STATE_SCHEMA,scanCursor:"",pendingBuildCandidateIds:[],lastUnresolvedSample:[]};
  const rows=await SlotStore.select("gslot_policies","select=id,rule,updated_at,updated_by&id=eq."+encodeURIComponent(MAINTENANCE_STATE_ID)+"&limit=1");
  if(!Array.isArray(rows)||rows.length>1)throw new Error("maintenance_state_read_incomplete");
  const row=rows[0],rule=plain(row&&row.rule);
  if(row&&(!Object.keys(rule).length||(rule.schema&&rule.schema!==MAINTENANCE_STATE_SCHEMA)))throw new Error("maintenance_state_invalid");
  const state=Object.keys(rule).length?Object.assign({},base,rule):base;
  delete state.storageReadError;
  return state;
}
async function saveMaintenanceState(ruleInput,actorId){
  const rule=Object.assign({schema:MAINTENANCE_STATE_SCHEMA,scanCursor:"",pendingBuildCandidateIds:[],lastUnresolvedSample:[]},plain(ruleInput)),now=iso();
  rule.schema=MAINTENANCE_STATE_SCHEMA;rule.updatedAt=now;
  // Keep only bounded diagnostics in the singleton state row. Replacement
  // candidates themselves are stored one-per-policy row so the global queue
  // never turns into one multi-megabyte JSON document.
  rule.pendingBuildCandidateIds=Array.from(new Set(array(rule.pendingBuildCandidateIds).map(text).filter(Boolean))).slice(0,1800);
  rule.lastUnresolvedSample=array(rule.lastUnresolvedSample).slice(-100);
  const row={id:MAINTENANCE_STATE_ID,name:"IGDC 전 세계 공개 상품 유지보수 상태",scope_hub:"global-product-maintenance",scope_country:null,scope_region:null,enabled:true,rule,updated_at:now,updated_by:text(actorId)||"scheduled-product-maintenance"};
  await SlotStore.insert("gslot_policies",row,"resolution=merge-duplicates,return=minimal");return rule;
}
function maintenanceQueuePolicyId(candidateId){return MAINTENANCE_QUEUE_PREFIX+sha256(text(candidateId)).slice(0,40);}
async function maintenanceQueueRecords(limitInput){
  const limit=Math.max(1,Math.min(MAINTENANCE_QUEUE_READ_LIMIT,Number(limitInput)||MAINTENANCE_QUEUE_READ_LIMIT));
  const rows=await SlotStore.select("gslot_policies","select=id,rule,updated_at,updated_by&scope_hub=eq."+encodeURIComponent(MAINTENANCE_QUEUE_HUB)+"&enabled=eq.true&order=updated_at.asc,id.asc&limit="+limit);
  if(!Array.isArray(rows))throw new Error("maintenance_queue_read_incomplete");
  return rows.map(row=>Object.assign({policyId:text(row&&row.id),policyUpdatedAt:text(row&&row.updated_at)},plain(row&&row.rule))).filter(row=>text(row.candidateId));
}
async function saveMaintenanceQueueRecord(recordInput,actorId,existingInput){
  const existing=plain(existingInput),record=Object.assign({},plain(recordInput)),candidateId=text(record.candidateId);if(!candidateId)return null;
  const now=iso(),queuedAt=first(existing.queuedAt,record.queuedAt,now);
  record.schema=MAINTENANCE_QUEUE_SCHEMA;record.state="maintenance_replacement_queue";record.queuedAt=queuedAt;record.updatedAt=now;record.publicPublication=false;
  const row={id:maintenanceQueuePolicyId(candidateId),name:"IGDC 공개상품 대체 대기 "+candidateId.slice(0,36),scope_hub:MAINTENANCE_QUEUE_HUB,scope_country:normalizeCountry(record.country)||null,scope_region:normalizeRegion(record.region||"NATIONWIDE",record.country)||"NATIONWIDE",enabled:true,rule:record,updated_at:now,updated_by:text(actorId)||"scheduled-product-maintenance"};
  await SlotStore.insert("gslot_policies",row,"resolution=merge-duplicates,return=minimal");return Object.assign({policyId:row.id},record);
}
async function removeMaintenanceQueueRecord(entryInput){
  const entry=plain(entryInput),id=text(entry.policyId)||maintenanceQueuePolicyId(entry.candidateId);if(!id)return false;
  try{await SlotStore.remove("gslot_policies","id=eq."+encodeURIComponent(id));return true;}catch(_e){return false;}
}
function maintenanceScopeFromAssignment(rowInput){const row=plain(rowInput),country=normalizeCountry(row.country_code),region=normalizeRegion(row.region_code||"NATIONWIDE",country)||"NATIONWIDE";return country&&country!=="GLOBAL"?{country,region}:null;}
function maintenanceReplacementRecord(candidateId,assignment,scope,currentProduct,recovery,existingInput){
  const product=plain(recovery&&recovery.product),url=productUrl(product),image=productImageUrl(product),title=first(product.productName,product.title),identity=ProductRanking.productIdentity(product),existing=plain(existingInput);
  return{candidateId,assignmentId:text(assignment&&assignment.id)||null,page:text(assignment&&assignment.hub_key)||null,sectionKey:text(assignment&&assignment.slot_key)||null,country:scope.country,region:scope.region,originalTitle:first(currentProduct&&currentProduct.productName,currentProduct&&currentProduct.title),previousProductUrl:ProductRanking.canonicalProductUrl(productUrl(currentProduct))||productUrl(currentProduct)||null,replacementProductUrl:url,replacementCanonicalUrl:ProductRanking.canonicalProductUrl(url)||null,replacementProductIdentity:identity||null,title,image,price:first(product.price,currentProduct&&currentProduct.price),priceCurrency:first(product.priceCurrency,currentProduct&&currentProduct.priceCurrency),availability:first(product.availability,currentProduct&&currentProduct.availability),supplierSiteUrl:first(product.supplierSiteUrl,currentProduct&&currentProduct.supplierSiteUrl),queuedAt:first(existing.queuedAt,iso()),validatedAt:iso(),state:"maintenance_replacement_queue",publicPublication:false};
}
async function maintenancePublishedAssignments(cursorInput,limitInput,scopeInput){
  const cursor=text(cursorInput),limit=Math.max(1,Math.min(48,Number(limitInput)||MAINTENANCE_CHECK_BATCH));
  let query="select=id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,decision_note,updated_at,updated_by"+
    // The existing persistence adapter maps publish_requested to the DB's
    // established published state. Do not send unsupported in-memory enum values.
    "&state=in.(approved,pinned)&publication_status=eq.published";
  const country=normalizeCountry(plain(scopeInput).country);if(country)query+="&country_code=eq."+encodeURIComponent(country);
  if(cursor)query+="&id=gt."+encodeURIComponent(cursor);
  query+="&order=id.asc&limit="+limit;
  const rows=await SlotStore.select("gslot_slot_assignments",query);
  if(!Array.isArray(rows)||rows.length>limit||rows.some(row=>!text(row&&row.id)||!text(row&&row.candidate_id)))throw new Error("maintenance_assignment_read_incomplete");
  return rows;
}
async function inspectMaintenanceProducts(itemsInput,scopeByIdInput){
  const items=array(itemsInput),scopeById=scopeByIdInput instanceof Map?scopeByIdInput:new Map(),out=new Map(),chunks=[];
  for(let i=0;i<items.length;i+=4)chunks.push(items.slice(i,i+4));
  async function runChunk(chunk){
    const groups=new Map();
    for(const item of chunk){const id=text(item&&item.candidateId||item&&item.id),scope=plain(scopeById.get(id));const key=(scope.country||"")+"|"+(scope.region||"NATIONWIDE");if(!groups.has(key))groups.set(key,{scope,items:[]});groups.get(key).items.push(item);}
    await Promise.all(Array.from(groups.values()).map(async group=>{
      let checked=null;try{checked=await RegionalSelector.inspectProductResearchStep(group.items,{country:group.scope.country,region:group.scope.region,timeoutMs:5500,allowSupplierRecovery:false});}catch(_e){checked=null;}
      const returned=array(checked&&checked.items);
      group.items.forEach((base,index)=>{
        const id=text(base&&base.candidateId||base&&base.id),inspected=plain(returned[index]),returnedId=text(inspected.candidateId||inspected.id);
        const valid=checked&&checked.ok===true&&returned.length===group.items.length&&returnedId===id;
        out.set(id,valid?Object.assign({},base,inspected,{candidateId:id,id,maintenanceInspectionReturned:true}):Object.assign({},base,{candidateId:id,id,productPageLive:false,inspectionComplete:false,inspectionDeferred:true,researchStatus:"inspection_error",maintenanceInspectionReturned:false}));
      });
    }));
  }
  for(let i=0;i<chunks.length;i+=2)await Promise.all(chunks.slice(i,i+2).map(runChunk));
  return out;
}
// Maintenance never creates or renews market sale proof from an HTTP response.
// Track the raw evidence date separately from product liveness and admin review.
function maintenanceMarketReview(assignment,availabilityRows){
  const scope=maintenanceScopeFromAssignment(assignment);if(!scope)return null;
  const rows=availabilityRows.filter(r=>text(r&&r.candidate_id)===text(assignment.candidate_id)&&normalizeCountry(r.country_code)===scope.country&&(normalizeRegion(r.region_code||"NATIONWIDE",scope.country)||"NATIONWIDE")===scope.region&&["active","approved","ready"].includes(lower(r.availability_state)));
  const stamps=rows.map(r=>Date.parse(r.updated_at)).filter(x=>Number.isFinite(x)&&x<=Date.now()+300000).sort((a,b)=>b-a);
  const stamp=stamps[0],age=Number.isFinite(stamp)?(Date.now()-stamp)/86400000:null;
  const envelope=require("./commerce-candidate-registry-sync.baseline-1229.v1").assignmentFrontEnvelope(assignment),review=plain(envelope&&envelope.marketEvidenceReconfirmation);
  if(age!==null&&age<23)return null;
  return {candidateId:text(assignment.candidate_id),assignmentId:text(assignment.id),country:scope.country,region:scope.region,page:text(assignment.hub_key),sectionKey:text(assignment.slot_key),rawMarketVerifiedAt:Number.isFinite(stamp)?new Date(stamp).toISOString():null,administratorReconfirmationRecordedAt:review.confirmedAt||null,reason:age===null?"market_evidence_missing_or_invalid":age>=30?"raw_market_evidence_expired":"raw_market_evidence_expiring_within_7_days",canonicalReviewRequired:true,automaticEvidenceRenewal:false};
}
function maintenanceMergeSample(previous,processedKeys,next){
  const key=r=>text(r&&r.assignmentId)||[text(r&&r.candidateId),text(r&&r.country),text(r&&r.region),text(r&&r.page),text(r&&r.sectionKey)].join("|");
  const map=new Map(array(previous).filter(r=>!processedKeys.has(key(r))).map(r=>[key(r),r]));
  const oldByKey=new Map(array(previous).map(row=>[key(row),row]));
  for(const row of next){const old=oldByKey.get(key(row));map.set(key(row),old&&old.productUrl===row.productUrl&&old.recoveryReason===row.recoveryReason?Object.assign({},old,row):row);}
  return Array.from(map.values()).slice(-100);
}
async function runMaintenanceLivenessPass(actorId,optionsInput){
  const actor=text(actorId)||"scheduled-product-maintenance",options=plain(optionsInput),deadline=Number(options.deadline)||Date.now()+22000;
  const budget=(minimum)=>Date.now()+minimum<deadline;
  const state=await maintenanceStateRule(),cursor=text(state.scanCursor);
  if(!budget(5000))return{ok:false,deferred:true,reason:"maintenance_budget_before_assignment_read",scanCursor:cursor};
  const assignments=await maintenancePublishedAssignments(cursor,MAINTENANCE_CHECK_BATCH);
  if(!assignments.length){
    if(!budget(2500))return{ok:false,deferred:true,reason:"maintenance_budget_before_checkpoint",scanCursor:cursor};
    state.scanCursor="";state.lastScanCompletedAt=iso();state.lastLivenessPassAt=iso();state.lastLivenessPass={checked:0,dead:0,inconclusive:0,queued:0,emptyPage:true};
    await saveMaintenanceState(state,actor);return{ok:true,checked:0,dead:0,inconclusive:0,queued:0,scanCursor:"",cycleComplete:true};
  }
  if(!budget(9000))return{ok:false,deferred:true,reason:"maintenance_budget_before_product_read",scanCursor:cursor};
  const ids=Array.from(new Set(assignments.map(row=>text(row.candidate_id))));
  // Parallel reads, strictly checked before moving the cursor. A failed read
  // must never be mistaken for an empty successful pass.
  const [rows,availabilityRows]=await Promise.all([
    SlotStore.select("gslot_candidates","select=id,kind,title,official_url,status,source_ref,thumbnail_url,description,owner_note,source_payload,created_at,updated_at&id=in."+frontSyncInFilter(ids)+"&limit=5000"),
    SlotStore.select("gslot_candidate_availability","select=candidate_id,country_code,region_code,availability_state,updated_at&candidate_id=in."+frontSyncInFilter(ids)+"&limit=5000")
  ]);
  if(!Array.isArray(rows)||!Array.isArray(availabilityRows)||availabilityRows.length>=5000)throw new Error("maintenance_product_or_availability_read_incomplete");
  const rowById=new Map(rows.map(row=>[text(row&&row.id),row])),scopeById=new Map(),productInputs=[],inputByAssignment=new Map(),unresolved=[],inconclusiveSamples=[],marketReviewDue=[];
  const processedKeys=new Set();let checked=0,dead=0,inconclusive=0,queued=0,missing=0,protectedCount=0;
  for(const assignment of assignments){
    const id=text(assignment.id),candidateId=text(assignment.candidate_id),scope=maintenanceScopeFromAssignment(assignment),row=plain(rowById.get(candidateId));
    const review=maintenanceMarketReview(assignment,availabilityRows);if(review)marketReviewDue.push(review);
    const base={candidateId,assignmentId:id,country:scope&&scope.country||null,region:scope&&scope.region||null,page:text(assignment.hub_key),sectionKey:text(assignment.slot_key),title:text(row.title)||null,checkedAt:iso()};
    if(!scope||!Object.keys(row).length){missing++;inconclusive++;inconclusiveSamples.push({...base,reasons:["maintenance_candidate_or_scope_missing"],assessment:"inconclusive_not_confirmed_failure"});continue;}
    let product=candidateRuntimeProduct(row,scope);
    if(!product){missing++;inconclusive++;inconclusiveSamples.push({...base,reasons:["maintenance_product_reference_missing"],assessment:"inconclusive_not_confirmed_failure"});continue;}
    const envelope=require("./commerce-candidate-registry-sync.baseline-1229.v1").assignmentFrontEnvelope(assignment);
    if(envelope)product=authoritativeRuntimeProduct(product,{administratorBoardAuthority:true,administratorTitle:envelope.title,administratorProductUrl:envelope.productUrl,administratorImageUrl:envelope.imageUrl,administratorSupplierUrl:envelope.supplierUrl});
    const locked=assignment.manual_pinned===true||lower(assignment.state)==="pinned"||candidateRuntimeManualLock(plain(row.source_payload));if(locked)protectedCount++;
    // Assignment identity, not candidate alone, isolates different markets.
    product=Object.assign({},product,{candidateId:id,id});scopeById.set(id,scope);productInputs.push(product);inputByAssignment.set(id,{assignment,row,scope,base,locked});
  }
  if(productInputs.length&&!budget(9000))return{ok:false,deferred:true,reason:"maintenance_budget_before_inspection",scanCursor:cursor};
  const inspectedById=await inspectMaintenanceProducts(productInputs,scopeById);
  for(const [id,info] of inputByAssignment){
    const merged=plain(inspectedById.get(id));
    // Parse failures and temporary external access problems never establish
    // a dead product; only the actual returned, complete inspection may do so.
    const health=candidateRuntimeHealth(merged),complete=merged.maintenanceInspectionReturned===true&&merged.inspectionComplete===true&&merged.inspectionDeferred!==true;
    checked++;
    if(!complete||health.inconclusive){inconclusive++;inconclusiveSamples.push({...info.base,productUrl:productUrl(merged)||null,reasons:array(health.reasons).concat(complete?[]:["maintenance_inspection_incomplete"]),assessment:"inconclusive_not_confirmed_failure"});continue;}
    processedKeys.add(id);
    if(!health.dead)continue;
    dead++;
    const issue={...info.base,productUrl:productUrl(merged)||null,reasons:health.reasons,recoveryReason:info.locked?"administrator_protected_review_required":"maintenance_replacement_review_pending"};
    unresolved.push(issue);
  }
  if(!budget(2500))return{ok:false,deferred:true,reason:"maintenance_budget_before_checkpoint",scanCursor:cursor};
  const lastAssignment=assignments[assignments.length-1];state.scanCursor=assignments.length<MAINTENANCE_CHECK_BATCH?"":text(lastAssignment.id);
  if(assignments.length<MAINTENANCE_CHECK_BATCH)state.lastScanCompletedAt=iso();
  state.lastLivenessPassAt=iso();state.lastLivenessPass={checked,dead,inconclusive,queued,missing,protected:protectedCount,assignmentRows:assignments.length,marketReviewDue:marketReviewDue.length,batchSize:MAINTENANCE_CHECK_BATCH};
  state.lastUnresolvedSample=maintenanceMergeSample(state.lastUnresolvedSample,processedKeys,unresolved);
  state.lastInconclusiveSample=maintenanceMergeSample(state.lastInconclusiveSample,processedKeys,inconclusiveSamples);
  state.lastMarketReviewDueSample=maintenanceMergeSample(state.lastMarketReviewDueSample,new Set(assignments.map(r=>text(r.id))),marketReviewDue);
  // Recovery gets its own staggered scheduled slot. Do not hold the scan
  // cursor hostage to a slow catalogue or a seller that cannot be reached.
  await saveMaintenanceState(state,actor);
  return{ok:true,checked,dead,inconclusive,queued,missing,protected:protectedCount,marketReviewDue:marketReviewDue.length,scanCursor:state.scanCursor,cycleComplete:assignments.length<MAINTENANCE_CHECK_BATCH,privateQueue:true,automaticEvidenceRenewal:false};
}
// One private recovery attempt per recovery slot. The bounded diagnostic
// sample is not a complete global queue. Existing manual full discovery and
// application guards remain unchanged. Every failed/deferred attempt remains
// visible, and no candidate or assignment is automatically published/removed.
async function runMaintenanceRecoveryPass(actorId,optionsInput){
  const actor=text(actorId)||"scheduled-product-maintenance",deadline=Number(plain(optionsInput).deadline)||Date.now()+22000;
  const budget=ms=>Date.now()+ms<deadline,state=await maintenanceStateRule();
  const work=array(state.lastUnresolvedSample).filter(row=>text(row&&row.assignmentId)&&text(row&&row.candidateId)&&text(row.country)&&row.recoveryReason!=="administrator_protected_review_required"&&row.recoveryReason!=="replacement_queued"&&row.recoveryReason!=="assignment_changed_requires_review"&&(!row.lastRecoveryAttemptAt||Date.now()-Date.parse(row.lastRecoveryAttemptAt)>=3600000)).sort((a,b)=>(Date.parse(a.lastRecoveryAttemptAt)||0)-(Date.parse(b.lastRecoveryAttemptAt)||0));
  if(!work.length)return{ok:true,skipped:true,reason:"no_pending_recovery_sample",automaticDeploy:false};
  if(!budget(13000))return{ok:false,deferred:true,reason:"maintenance_recovery_budget"};
  const entry=work[0],scope={country:normalizeCountry(entry.country),region:normalizeRegion(entry.region||"NATIONWIDE",entry.country)||"NATIONWIDE"};
  const update=async(reason,extra={})=>{
    const now=iso(),next=Object.assign({},entry,{lastRecoveryAttemptAt:now,lastRecoveryResult:reason},extra);
    state.lastUnresolvedSample=array(state.lastUnresolvedSample).map(row=>text(row.assignmentId)===text(entry.assignmentId)?next:row);
    state.lastRecoveryPass={at:now,candidateId:entry.candidateId,assignmentId:entry.assignmentId,result:reason};
    await saveMaintenanceState(state,actor);
  };
  const [assignments,candidates]=await Promise.all([
    SlotStore.select("gslot_slot_assignments","select=id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,decision_note,updated_at,updated_by&id=eq."+encodeURIComponent(entry.assignmentId)+"&limit=1"),
    frontSyncSelectCandidates([entry.candidateId])
  ]);
  if(!Array.isArray(assignments)||!Array.isArray(candidates))throw new Error("maintenance_recovery_ledger_read_incomplete");
  const assignment=plain(assignments[0]),row=plain(candidates.find(r=>text(r.id)===text(entry.candidateId)));
  if(!Object.keys(row).length||!maintenanceAssignmentStillOwnsSlot(assignment,entry)){
    if(budget(3000))await update("assignment_changed_requires_review",{recoveryReason:"assignment_changed_requires_review"});
    return{ok:true,skipped:true,reason:"assignment_changed_requires_review"};
  }
  if(assignment.manual_pinned===true||lower(assignment.state)==="pinned"||candidateRuntimeManualLock(plain(row.source_payload))){
    if(budget(3000))await update("administrator_protected_review_required",{recoveryReason:"administrator_protected_review_required"});
    return{ok:true,skipped:true,reason:"administrator_protected_review_required"};
  }
  const current=candidateRuntimeProduct(row,scope),original=ProductRanking.canonicalProductUrl(entry.productUrl),actual=ProductRanking.canonicalProductUrl(productUrl(current));
  // A stale issue must not repair an administrator's newly changed product.
  if(!original||!actual||original!==actual){
    if(budget(3000))await update("product_reference_changed_requires_review",{recoveryReason:"assignment_changed_requires_review"});
    return{ok:true,skipped:true,reason:"product_reference_changed_requires_review"};
  }
  if(!budget(14000))return{ok:false,deferred:true,reason:"maintenance_recovery_budget_after_ledger"};
  const queueRows=await maintenanceQueueRecords(),existing=queueRows.find(r=>text(r.candidateId)===text(entry.candidateId));
  if(queueRows.length>=MAINTENANCE_QUEUE_READ_LIMIT)return{ok:false,deferred:true,reason:"maintenance_replacement_queue_read_limit"};
  if(existing){if(budget(3000))await update(text(existing.assignmentId)===text(entry.assignmentId)?"replacement_queued":"other_assignment_replacement_requires_review",{recoveryReason:text(existing.assignmentId)===text(entry.assignmentId)?"replacement_queued":"assignment_changed_requires_review"});return{ok:true,skipped:true,reason:"existing_replacement_preserved"};}
  if(!budget(12500))return{ok:false,deferred:true,reason:"maintenance_recovery_budget_after_queue"};
  // Record the attempt before any long external recovery call. If it times
  // out, the next invocation can select another issue and eventually retry.
  await update("attempt_started");
  if(!budget(11000))return{ok:false,deferred:true,reason:"maintenance_recovery_budget_after_checkpoint"};
  const recovery=await recoverHeldCandidateProduct(row,scope,{excludedCanonicalUrls:queueRows.map(r=>r.replacementCanonicalUrl||r.replacementProductUrl).filter(Boolean),excludedProductIdentities:queueRows.map(r=>r.replacementProductIdentity).filter(Boolean),reviewMaxInspectionCandidates:8,maintenanceDeadline:deadline-3000});
  if(recovery&&recovery.ok===true&&budget(4500)){
    const record=maintenanceReplacementRecord(entry.candidateId,assignment,scope,current,recovery,null);
    if(record.replacementCanonicalUrl){
      await saveMaintenanceQueueRecord(record,actor,null);
      if(budget(2500))await update("replacement_queued",{recoveryReason:"replacement_queued"});
      return{ok:true,queued:1,privateQueue:true,automaticDeploy:false};
    }
  }
  if(budget(2500))await update(text(recovery&&recovery.reason)||"replacement_review_pending");
  return{ok:true,queued:0,reason:text(recovery&&recovery.reason)||"replacement_review_pending",privateQueue:true,automaticDeploy:false};
}
// A bounded, country-only administrator repair pass. A user click scans the
// selected country's published assignments, never other countries. Each
// replacement is revalidated again before applying and uses the same revision,
// contract, identity and canonical assignment guards as scheduled maintenance.
// The scan and apply phases are separate HTTP calls to avoid Netlify timeouts.
async function runScopedMaintenanceRepair(actorId,input){
  const actor=text(actorId)||"administrator",scope=researchScope(input),mode=lower(input&&input.mode)||"scan",cursor=text(input&&input.cursor);
  if(!["scan","apply"].includes(mode))throw Object.assign(new Error("지원하지 않는 유지보수 단계"),{statusCode:400});
  if(mode==="apply"){
    return {ok:true,reportType:"igdc-country-maintenance-review-only",scope,mode,attempted:0,applied:0,failed:[],dispatch:null,buildPending:false,done:true,nextCursor:"",administratorFrontMatchRequired:true,reason:"review_and_front_match_required"};
  }
  const raw=await maintenancePublishedAssignments(cursor,8,scope),nextCursor=raw.length?text(raw[raw.length-1].id):cursor;
  const assignments=raw.filter(row=>{
    const actual=maintenanceScopeFromAssignment(row);
    return actual&&actual.country===scope.country&&actual.region===scope.region&&
      PRODUCT_SECTION_KEYS.includes(text(row.hub_key)+"|"+text(row.slot_key))&&row.manual_pinned!==true;
  });
  const ids=Array.from(new Set(assignments.map(row=>text(row.candidate_id)).filter(Boolean))),candidates=await frontSyncSelectCandidates(ids),byId=new Map(candidates.map(row=>[text(row.id),row]));
  const inputs=[],byScope=new Map();
  for(const entry of assignments){const id=text(entry.candidate_id),row=plain(byId.get(id));if(!Object.keys(row).length||plain(plain(row.source_payload).managementControl).administratorLocked===true)continue;
    const product=candidateRuntimeProduct(row,scope);if(!product)continue;product.candidateId=id;product.id=id;byScope.set(id,scope);inputs.push(product);}
  const inspected=await inspectMaintenanceProducts(inputs,byScope),queue=await maintenanceQueueRecords(),queueById=new Map(queue.map(row=>[text(row.candidateId),row]));
  const queuedUrls=new Set(queue.map(row=>ProductRanking.canonicalProductUrl(first(row.replacementCanonicalUrl,row.replacementProductUrl))).filter(Boolean));
  const queuedIdentities=new Set(queue.map(row=>text(row.replacementProductIdentity)).filter(Boolean));
  let checked=0,dead=0,inconclusive=0,queued=0;const unresolved=[];
  for(const entry of assignments){const id=text(entry.candidate_id),row=plain(byId.get(id)),product=plain(inspected.get(id));if(!Object.keys(product).length)continue;
    checked++;const health=candidateRuntimeHealth(product);if(health.inconclusive){inconclusive++;continue;}if(!health.dead)continue;dead++;
    let recovery=null;try{recovery=await recoverHeldCandidateProduct(row,scope,{excludedCanonicalUrls:Array.from(queuedUrls),excludedProductIdentities:Array.from(queuedIdentities)});}catch(error){recovery={reason:text(error&&error.message||error)};}
    if(recovery&&recovery.ok===true){const replacement=maintenanceReplacementRecord(id,entry,scope,product,recovery,queueById.get(id));
      if(replacement.replacementCanonicalUrl){const saved=await saveMaintenanceQueueRecord(replacement,actor,queueById.get(id));queueById.set(id,saved||replacement);
        queuedUrls.add(replacement.replacementCanonicalUrl);if(replacement.replacementProductIdentity)queuedIdentities.add(replacement.replacementProductIdentity);queued++;continue;}}
    unresolved.push({candidateId:id,section:text(entry.hub_key)+"|"+text(entry.slot_key),reason:text(recovery&&recovery.reason)||"verified_replacement_not_found",needsManualReview:true});
  }
  return{ok:true,reportType:"igdc-country-maintenance-scan",scope,mode,checked,dead,inconclusive,queued,unresolved,
    skippedPinned:raw.filter(r=>r.manual_pinned===true).length,nextCursor,done:raw.length<8,otherCountriesTouched:false,automaticFrontMatch:false};
}

function maintenancePublishDue(stateInput,queueInput){
  const state=plain(stateInput),queue=array(queueInput);if(!queue.length)return false;const last=Date.parse(text(state.lastGlobalMaintenancePublishAt));if(Number.isFinite(last))return Date.now()-last>=MAINTENANCE_PUBLISH_INTERVAL_MS;
  const oldest=Math.min(...queue.map(row=>Date.parse(text(row&&row.queuedAt||row&&row.policyUpdatedAt))).filter(Number.isFinite));return Number.isFinite(oldest)&&Date.now()-oldest>=MAINTENANCE_PUBLISH_INTERVAL_MS;
}
async function maintenanceAssignment(entryInput){
  const entry=plain(entryInput),id=text(entry.assignmentId),candidateId=text(entry.candidateId);if(!id||!candidateId)return null;
  try{return plain(array(await SlotStore.select("gslot_slot_assignments","select=id,candidate_id,hub_key,country_code,region_code,slot_key,state,publication_status,manual_pinned,priority,decision_note,updated_at,updated_by&id=eq."+encodeURIComponent(id)+"&candidate_id=eq."+encodeURIComponent(candidateId)+"&limit=1"))[0]);}catch(_e){return null;}
}
function maintenanceAssignmentStillOwnsSlot(assignmentInput,entryInput){
  const assignment=plain(assignmentInput),entry=plain(entryInput),country=normalizeCountry(assignment.country_code),region=normalizeRegion(assignment.region_code||"NATIONWIDE",country)||"NATIONWIDE";
  return !!text(assignment.id)&&text(assignment.candidate_id)===text(entry.candidateId)&&text(assignment.hub_key)===text(entry.page)&&text(assignment.slot_key)===text(entry.sectionKey)&&country===normalizeCountry(entry.country)&&region===(normalizeRegion(entry.region||"NATIONWIDE",entry.country)||"NATIONWIDE")&&["approved","pinned"].includes(lower(assignment.state))&&["publish_requested","published","matched","active","queued"].includes(lower(assignment.publication_status));
}
async function applyMaintenanceReplacement(actorId,entryInput){
  const actor=text(actorId)||"scheduled-product-maintenance",entry=plain(entryInput),candidateId=text(entry.candidateId),scope={country:normalizeCountry(entry.country),region:normalizeRegion(entry.region||"NATIONWIDE",normalizeCountry(entry.country))||"NATIONWIDE"};if(!candidateId||!scope.country)return{ok:false,reason:"maintenance_entry_invalid",dropQueue:true};
  const assignment=await maintenanceAssignment(entry);if(!assignment||!maintenanceAssignmentStillOwnsSlot(assignment,entry))return{ok:false,reason:"assignment_changed_after_queue",dropQueue:true};
  if(assignment.manual_pinned===true||lower(assignment.state)==="pinned")return{ok:false,reason:"administrator_pinned_assignment_protected",keepQueue:true};
  // A single candidate can be reused in more than one section or country.
  // Changing its shared product URL would also change a DIFFERENT pinned
  // listing, even if the selected assignment itself is not pinned.
  if(typeof frontSyncSelectByCandidate==="function"){
    let siblings;
    try{siblings=await frontSyncSelectByCandidate("gslot_slot_assignments","id,candidate_id,state,manual_pinned,hub_key,country_code,region_code,slot_key",[candidateId]);}
    catch(error){return{ok:false,reason:"related_assignment_read_incomplete_protect_product",keepQueue:true};}
    if(array(siblings).some(link=>link.manual_pinned===true||lower(link.state)==="pinned"))
      return{ok:false,reason:"shared_candidate_has_administrator_pinned_assignment",keepQueue:true};
  }
  const row=plain(array(await frontSyncSelectCandidates([candidateId]))[0]);if(!Object.keys(row).length)return{ok:false,reason:"candidate_missing",dropQueue:true};
  // A missing revision cannot be safely compared against an administrator edit.
  if(!text(row.updated_at)||!text(assignment.updated_at))return{ok:false,reason:"maintenance_revision_unavailable_requires_review",keepQueue:true};
  const originalPayload=plain(row.source_payload),payload=Object.assign({},originalPayload),current=candidateRuntimeProduct(row,scope);if(!current)return{ok:false,reason:"candidate_product_missing",dropQueue:true};
  if(plain(originalPayload.managementControl).administratorLocked===true)return{ok:false,reason:"administrator_locked_product_protected",keepQueue:true};
  const currentCanonical=ProductRanking.canonicalProductUrl(productUrl(current)),queuedPrevious=ProductRanking.canonicalProductUrl(entry.previousProductUrl);if(queuedPrevious&&currentCanonical&&queuedPrevious!==currentCanonical)return{ok:false,reason:"candidate_changed_after_queue",dropQueue:true};
  let currentInspected=null;try{const res=await RegionalSelector.inspectProductResearchStep([Object.assign({},current,{candidateId,id:candidateId})],{country:scope.country,region:scope.region,timeoutMs:6000,allowSupplierRecovery:false});currentInspected=plain(array(res&&res.items)[0]);}catch(_e){currentInspected={};}
  const currentHealth=candidateRuntimeHealth(Object.keys(currentInspected).length?Object.assign({},current,currentInspected):Object.assign({},current,{productPageLive:false,inspectionComplete:false,researchStatus:"inspection_error"}));
  if(currentHealth.live)return{ok:false,reason:"original_product_recovered",dropQueue:true,reasons:currentHealth.reasons};
  if(currentHealth.inconclusive)return{ok:false,reason:"original_revalidation_inconclusive",keepQueue:true,reasons:currentHealth.reasons};
  const replacementSeed={productUrl:entry.replacementProductUrl,url:entry.replacementProductUrl,productName:entry.title,title:entry.title,imageUrl:entry.image,imageOriginalUrl:entry.image,supplierSiteUrl:entry.supplierSiteUrl,price:entry.price,priceCurrency:entry.priceCurrency,availability:entry.availability,candidateId,id:candidateId};
  let inspected=null;try{const res=await RegionalSelector.inspectProductResearchStep([replacementSeed],{country:scope.country,region:scope.region,timeoutMs:6000,allowSupplierRecovery:false});inspected=plain(array(res&&res.items)[0]);}catch(_e){inspected={};}
  const health=candidateRuntimeHealth(inspected);if(!health.live)return{ok:false,reason:health.inconclusive?"replacement_revalidation_inconclusive":"replacement_revalidation_failed",keepQueue:health.inconclusive===true,dropQueue:health.inconclusive!==true,reasons:health.reasons};
  if(actor==="scheduled-product-maintenance"&&scope.country!=="KR"){
    const foreign=InternationalSafety.product(Object.assign({},originalPayload,inspected,{
      marketScope:{marketCountry:scope.country},
      countryLogistics:plain(originalPayload.countryLogistics),
      supplierPolicyChecks:plain(originalPayload.supplierPolicyChecks),
      supplierEvidenceReady:originalPayload.supplierEvidenceReady===true,
      inspectedAt:iso(),productPageLive:true,inspectionComplete:true
    }),scope.country);
    if(foreign.eligibleForAutomaticPrivatePlacement!==true)
      return{ok:false,reason:"overseas_replacement_requires_market_policy_review:"+foreign.reason,keepQueue:true,policyVersion:InternationalSafety.VERSION};
  }
  // An explicit top pin protects the selected PRODUCT, not just the section slot.
  // Never silently swap it for a different product during scheduled maintenance;
  // genuine safety/unavailability checks remain active and admin review stays possible.
  const topPin=plain(originalPayload.sectionRevenueOverride),pinKey=scope.country+"|"+scope.region+"|"+text(assignment.hub_key)+"|"+text(assignment.slot_key);
  if(topPin.mode==="pin_top"&&topPin.scopeKey===pinKey){
    const oldIdentity=ProductRanking.productIdentity(current),newIdentity=ProductRanking.productIdentity(inspected);
    if(!oldIdentity||!newIdentity||oldIdentity!==newIdentity)return{ok:false,reason:"administrator_top_pin_cross_product_replacement_requires_review",keepQueue:true,administratorTopPinned:true};
  }

  // A manually registered supplier is protected from an unnoticed cross-seller
  // substitution, but a verified same-supplier repair remains permitted.
  const registry=await manualSupplierRegistry(scope);
  const originalSupplierRoot=supplierRootUrl(first(plain(originalPayload.supplier).officialUrl,current.supplierSiteUrl));
  const contractSupplier=!!activePinnedManualSupplier(registry,{officialUrl:originalSupplierRoot,manualSupplierId:plain(originalPayload.supplier).manualSupplierId});
  if(contractSupplier&&!sameSupplierSite(first(inspected.supplierSiteUrl,entry.supplierSiteUrl),originalSupplierRoot))
    return{ok:false,reason:"administrator_supplier_cross_seller_replacement_requires_review",keepQueue:true,contractSupplierProtected:true};
  const exclusions=await replacementProductExclusions(scope,candidateId),replacementUrl=ProductRanking.canonicalProductUrl(productUrl(inspected)),replacementIdentity=ProductRanking.productIdentity(inspected);if(!replacementUrl||exclusions.urls.has(replacementUrl)||(replacementIdentity&&exclusions.identities.has(replacementIdentity)))return{ok:false,reason:"replacement_duplicate_or_existing",dropQueue:true};
  const globalDuplicate=await replacementProductAlreadyInLedger(scope,inspected,candidateId);if(globalDuplicate.duplicate===true)return{ok:false,reason:globalDuplicate.reason||"replacement_duplicate_or_existing",keepQueue:globalDuplicate.inconclusive===true,dropQueue:globalDuplicate.inconclusive!==true};
  const title=first(inspected.productName,inspected.title,entry.title),image=productImageUrl(inspected),now=iso(),card=candidateRuntimeCard(payload,inspected),supplierName=first(inspected.supplierName,plain(payload.supplier).name,payload.supplierName),supplierUrl=first(inspected.supplierSiteUrl,plain(payload.supplier).officialUrl,payload.supplierSiteUrl,entry.supplierSiteUrl);
  payload.title=title;payload.productName=title;payload.sourceTitle=first(inspected.sourceTitle,title);payload.url=productUrl(inspected);payload.externalProductUrl=productUrl(inspected);payload.productUrl=productUrl(inspected);payload.sourcePageUrl=safeUrl(first(inspected.sourcePageUrl,payload.sourcePageUrl))||payload.sourcePageUrl||null;payload.verifiedDetailPageUrl=safeUrl(first(inspected.verifiedDetailPageUrl,payload.productUrl))||payload.productUrl;payload.image=image;payload.thumb=image;payload.imageUrl=image;payload.price=first(inspected.price,payload.price);payload.priceCurrency=first(inspected.priceCurrency,payload.priceCurrency);payload.availability=first(inspected.availability,payload.availability);payload.productIdentity=replacementIdentity||payload.productIdentity;payload.productCard=card;payload.productPageLive=true;payload.sameSupplierSite=true;payload.inspectionComplete=true;payload.researchStatus=first(inspected.researchStatus,"ready_for_admin_review");
  payload.researchReadiness=Object.assign({},plain(payload.researchReadiness),{stage:payload.researchStatus,productPageLive:true,inspectionComplete:true,productCard:card,lastVerifiedAt:now});payload.runtimeValidation={schema:"igdc-product-runtime-validation.v3",source:"global_daily_maintenance_replacement",checkedAt:now,checkedBy:actor,state:"live",live:true,dead:false,inconclusive:false,reasons:["maintenance_replacement_verified"],exactProductUrl:payload.productUrl,imageUrl:image};payload.productMapping=Object.assign({},plain(payload.productMapping),{productIdentity:replacementIdentity||plain(payload.productMapping).productIdentity,lastMaintenanceReplacementAt:now});payload.maintenanceReplacement={schema:MAINTENANCE_QUEUE_SCHEMA,appliedAt:now,appliedBy:actor,previousProductUrl:currentCanonical||null,replacementProductUrl:payload.productUrl,samePageSectionPreserved:true,publicPublication:false};
  const split={page:text(entry.page),sectionKey:text(entry.sectionKey)},target={administratorTitle:title,administratorProductUrl:payload.productUrl,administratorImageUrl:image,administratorSupplierName:supplierName,administratorSupplierUrl:supplierUrl,administratorPrice:payload.price,administratorPriceCurrency:payload.priceCurrency,administratorAvailability:payload.availability},decisionNote=frontAuthorityEnvelopeNote(candidateId,target,scope,split,actor,now);
  // Operator decisions may arrive while a slow product revalidation is in flight.
  // Persist only if this candidate still has the observed ledger revision.
  await writeCandidateAtObservedRevision(candidateId,row,{title,official_url:payload.productUrl,thumbnail_url:image,status:text(row.status)||"approval_pending",source_payload:payload,updated_at:now});
  try{
    const revision=text(assignment.updated_at);
    const query="id=eq."+encodeURIComponent(text(assignment.id))+"&candidate_id=eq."+encodeURIComponent(candidateId)+
      (revision?"&updated_at=eq."+encodeURIComponent(revision):"");
    const confirmed=array(await SlotStore.update("gslot_slot_assignments",query,{decision_note:decisionNote,updated_at:now,updated_by:actor}));
    if(!confirmed.some(item=>text(item&&item.id)===text(assignment.id)))
      throw Object.assign(new Error("maintenance_assignment_revision_conflict_requires_review"),{statusCode:409});
  }catch(error){
    // Never restore a stale revision over a later manual administrator change.
    // A conditional rollback leaves the candidate untouched if anyone edited
    // it since this maintenance update; repair must then be reviewed manually.
    try{await SlotStore.update("gslot_candidates","id=eq."+encodeURIComponent(candidateId)+"&updated_at=eq."+encodeURIComponent(now),{
      title:row.title,official_url:row.official_url,thumbnail_url:row.thumbnail_url,status:row.status,
      source_payload:originalPayload,updated_at:iso()
    });}catch(_rollback){}
    throw error;
  }
  return{ok:true,candidateId,productUrl:payload.productUrl,sectionKey:text(entry.sectionKey)||null,page:text(entry.page)||null,assignmentId:text(assignment.id),samePageSectionPreserved:true};
}
async function retryMaintenanceBuild(stateInput,actorId){
  const state=plain(stateInput),ids=Array.from(new Set(array(state.pendingBuildCandidateIds).map(text).filter(Boolean)));if(!ids.length)return{state,dispatch:null};
  const dispatch=await ReleaseDispatch.dispatch({candidateId:ids[0],candidateIds:ids,assignmentId:null,actorId:text(actorId)||"scheduled-product-maintenance",operation:"publish",candidateCount:ids.length,explicitAdminAuthorization:false,scheduledMaintenanceAuthorization:true,maintenanceBatch:true});
  state.lastMaintenanceBuildDispatchAt=iso();state.lastMaintenanceBuildDispatch=dispatch;if(dispatch&&dispatch.queued===true)state.pendingBuildCandidateIds=[];return{state,dispatch};
}
async function runDailyMaintenancePublish(actorId){
  const actor=text(actorId)||"scheduled-product-maintenance",state=await maintenanceStateRule();
  const retried=await retryMaintenanceBuild(state,actor);if(retried.dispatch){await saveMaintenanceState(retried.state,actor);if(array(retried.state.pendingBuildCandidateIds).length)return{ok:true,due:false,retry:true,dispatch:retried.dispatch,pendingBuild:array(retried.state.pendingBuildCandidateIds).length};}
  const queue=await maintenanceQueueRecords();if(!maintenancePublishDue(state,queue))return{ok:true,due:false,queued:queue.length,lastGlobalMaintenancePublishAt:state.lastGlobalMaintenancePublishAt||null,oldestQueuedAt:queue.length?first(queue[0].queuedAt,queue[0].policyUpdatedAt):null};
  const applied=[],failed=[],kept=[];
  // Dead products are expected to be rare. A small concurrency keeps the daily
  // global pass bounded without turning hundreds of seller sites into a burst.
  for(let offset=0;offset<queue.length;offset+=3){
    const batch=queue.slice(offset,offset+3),settled=await Promise.all(batch.map(async entry=>{try{return{entry,result:await applyMaintenanceReplacement(actor,entry)}}catch(error){return{entry,result:{ok:false,reason:text(error&&error.message||error)||"maintenance_apply_failed",keepQueue:true}}}}));
    for(const item of settled){const entry=item.entry,result=plain(item.result);if(result.ok===true){applied.push(result);await removeMaintenanceQueueRecord(entry);}else if(result.dropQueue===true){failed.push({candidateId:text(entry.candidateId),reason:result.reason||"maintenance_dropped"});await removeMaintenanceQueueRecord(entry);}else{kept.push(entry);failed.push({candidateId:text(entry.candidateId),reason:result.reason||"maintenance_apply_failed"});}}
  }
  const now=iso(),ids=Array.from(new Set(applied.map(row=>text(row.candidateId)).filter(Boolean)));state.lastGlobalMaintenancePublishAt=now;state.lastGlobalMaintenanceBatch={at:now,queued:queue.length,applied:applied.length,failed:failed.length,kept:kept.length,failedSample:failed.slice(0,100)};
  let dispatch=null;if(ids.length){dispatch=await ReleaseDispatch.dispatch({candidateId:ids[0],candidateIds:ids,assignmentId:null,actorId:actor,operation:"publish",candidateCount:ids.length,explicitAdminAuthorization:false,scheduledMaintenanceAuthorization:true,maintenanceBatch:true});state.lastMaintenanceBuildDispatchAt=iso();state.lastMaintenanceBuildDispatch=dispatch;if(!(dispatch&&dispatch.queued===true))state.pendingBuildCandidateIds=ids;else state.pendingBuildCandidateIds=[];}
  await saveMaintenanceState(state,actor);return{ok:true,due:true,applied:applied.length,failed:failed.length,kept:kept.length,candidateIds:ids,dispatch,pendingBuild:array(state.pendingBuildCandidateIds).length,singleGlobalBuildDispatch:true,privateQueue:true};
}

function due(lastRunAt, intervalDays) {
  const stamp = Date.parse(text(lastRunAt)); if (!Number.isFinite(stamp)) return true;
  return Date.now() - stamp >= Math.max(1, Number(intervalDays) || DEFAULT_INTERVAL_DAYS) * 86400000;
}
async function dueScopes(limitInput) {
  const state = await configState();
  // A failed DB policy read must not masquerade as an operator-requested OFF.
  if (!state.storageAvailable) throw Object.assign(new Error("automation_settings_read_failed:" + (state.storageError || "unknown")), { statusCode:503 });
  if (!["auto", "manual", "selected"].includes(state.master.mode)) return { state, scopes: [], dueCount: 0 };
  const selectedCountryOnly=state.master.mode==="manual"?normalizeCountry(state.master.selectedCountryCode):"";
  if(state.master.mode==="manual"&&!countryRow(selectedCountryOnly))return {state,scopes:[],dueCount:0};
  const selectedRegionOnly=state.master.mode==="manual"?text(state.master.selectedSubdivisionCode||"NATIONWIDE").toUpperCase():"";
  const scopes = [];
  for (const country of registry().countries) {
    if(state.master.mode==="selected" && !array(state.master.selectedCountryCodes).includes(country.code))continue;
    if(country.enabled===false)continue;
    if(selectedCountryOnly && country.code!==selectedCountryOnly)continue;
    const countryEffective = effectiveSetting(state, country.code, "");
    if (state.master.mode==="manual" && selectedRegionOnly && selectedRegionOnly!=="NATIONWIDE"){
      const local=effectiveSetting(state,country.code,selectedRegionOnly);
      if(local.mode==="auto" && due(local.lastRunAt,local.intervalDays))scopes.push({countryCode:country.code,subdivisionCode:selectedRegionOnly,effective:local});
      continue;
    }
    if (countryEffective.mode !== "auto") continue;
    const countrySetting = specificSetting(state, "country", { countryCode: country.code });
    if (country.requiresSubdivision && countryEffective.expandSubdivisions === true && array(country.subdivisions).length) {
      for (const subdivision of country.subdivisions) {
        const effective = effectiveSetting(state, country.code, subdivision.code);
        if (effective.mode === "auto" && due(effective.lastRunAt, effective.intervalDays)) scopes.push({ countryCode: country.code, subdivisionCode: subdivision.code, effective });
      }
    } else if (due(countryEffective.lastRunAt, countryEffective.intervalDays)) {
      scopes.push({ countryCode: country.code, subdivisionCode: "NATIONWIDE", effective: countryEffective });
    }
  }
  // Use the last ATTEMPT for queue fairness (not just last SUCCESS).
  // Otherwise, after a partial supplier save the same 12 failing countries
  // stay first forever, starving the other selected markets. Keep lastRunAt
  // for 84-hour DUE eligibility: this changes ordering only, never approval.
  const attemptedAt = (scope) => {
    const effective = plain(scope.effective);
    const attempt = Date.parse(text(effective.lastAttemptAt));
    const success = Date.parse(text(effective.lastRunAt));
    return Math.max(Number.isFinite(attempt) ? attempt : 0, Number.isFinite(success) ? success : 0);
  };
  scopes.sort((a, b) => attemptedAt(a) - attemptedAt(b) || a.countryCode.localeCompare(b.countryCode) || a.subdivisionCode.localeCompare(b.subdivisionCode));
  const limit = Math.round(clamp(limitInput || process.env.IGDC_COUNTRY_AUTOMATION_SCOPES_PER_RUN, 1, MAX_SCOPES_PER_RUN, DEFAULT_SCOPES_PER_RUN));
  return { state, scopes: scopes.slice(0, limit), dueCount: scopes.length };
}
// Scheduled PRODUCT research uses the same active country/IP whitelist as
// supplier discovery, but is not limited to supplier discovery's 3.5-day due
// queue.  Every active market has a separate durable research/PSOM checkpoint.
function supplierProductScope(setting,countryCode,subdivisionCode){
  const latest=plain(setting&&setting.lastAttemptSummary),prior=plain(setting&&setting.lastRunSummary);
  // These are observational numbers, not eligibility overrides. Actual URLs
  // and policy evidence are always re-read in beginProductResearchJob().
  // Unlike first() (which discards numeric zero), a freshly confirmed ZERO
  // suppliers must not fall back to an obsolete nonzero completed-run count.
  const newestCount=latest.activeSupplierCount!=null?latest.activeSupplierCount:prior.activeSupplierCount;
  const newestRounds=latest.supplierRoundsCompleted!=null?latest.supplierRoundsCompleted:prior.supplierRoundsCompleted;
  const supplierCount=Math.max(0,Number(newestCount)||0);
  const supplierRoundsCompleted=Math.max(0,Number(newestRounds)||0);
  return{countryCode,subdivisionCode,supplierLastRunAt:text(setting&&setting.lastDurableSupplierAt)||null,
    supplierCount,supplierRoundsCompleted};
}
async function autoProductScopes() {
  const state=await configState();
  if(!state.storageAvailable)throw Object.assign(new Error("automation_settings_unavailable"),{statusCode:503});
  if(!["auto","selected","manual"].includes(state.master.mode))return{mode:state.master.mode,scopes:[]};
  const selected=state.master.mode==="selected"?new Set(array(state.master.selectedCountryCodes)):null;
  const manual=state.master.mode==="manual"?normalizeCountry(state.master.selectedCountryCode):"";
  const manualRegion=state.master.mode==="manual"?text(state.master.selectedSubdivisionCode||"NATIONWIDE").toUpperCase():"NATIONWIDE";
  if(state.master.mode==="manual"&&!countryRow(manual))return{mode:state.master.mode,scopes:[]};
  const scopes=[];
  for(const country of registry().countries){
    if(country.enabled===false||country.code==="KP")continue;
    if(selected&&!selected.has(country.code))continue;
    if(manual&&manual!==country.code)continue;
    if(manual&&manualRegion!=="NATIONWIDE"){
      const setting=effectiveSetting(state,country.code,manualRegion);
      if(setting.mode==="auto")scopes.push(supplierProductScope(setting,country.code,manualRegion));
      continue;
    }
    const effective=effectiveSetting(state,country.code,"");
    if(effective.mode!=="auto")continue;
    if(country.requiresSubdivision&&effective.expandSubdivisions===true&&array(country.subdivisions).length){
      for(const region of country.subdivisions){
        const child=effectiveSetting(state,country.code,region.code);
        if(child.mode==="auto")scopes.push(supplierProductScope(child,country.code,region.code));
      }
    }else scopes.push(supplierProductScope(effective,country.code,"NATIONWIDE"));
  }
  return{mode:state.master.mode,scopes};
}

// A scheduled step checks one explicit country/region, not the whole 249-market
// catalog.  An old recheck used autoProductScopes() here, reading every policy
// rule repeatedly during the same invocation.  This read is fresh (no cache),
// so an administrator STOP still takes effect before the next private write.
async function autoScopeStatus(input) {
  const requested=plain(input),code=normalizeCountry(requested.countryCode||requested.country);
  const country=countryRow(code),subdivision=text(requested.subdivisionCode||requested.region||'NATIONWIDE').toUpperCase();
  if(!country||country.enabled===false||country.code==='KP')return{active:false,reason:'unsupported_or_disabled_country'};
  if(subdivision!=='NATIONWIDE'&&!array(country.subdivisions).some(row=>row.code===subdivision))return{active:false,reason:'invalid_subdivision'};
  const ids=[settingId('master',{}),settingId('region',{regionGroup:country.regionGroup}),
    settingId('country',{countryCode:country.code})];
  if(subdivision!=='NATIONWIDE')ids.push(settingId('subdivision',{countryCode:country.code,subdivisionCode:subdivision}));
  // Do not mask storage failures as an operator-initiated stop.
  const rows=array(await SlotStore.select('gslot_policies',
    'select=id,scope_country,scope_region,enabled,rule,updated_at&'+
    'id=in.('+ids.map(encodeURIComponent).join(',')+')&limit='+ids.length));
  const settings=rows.map(rowToSetting),map=new Map(settings.map(row=>[row.id,row]));
  const master=map.get(settingId('master',{}));
  if(!master)return{active:false,reason:'master_not_saved'};
  if(!['auto','manual','selected'].includes(master.mode))return{active:false,reason:'master_stopped'};
  if(master.mode==='selected'&&!array(master.selectedCountryCodes).includes(country.code))return{active:false,reason:'not_selected'};
  if(master.mode==='manual'&&master.selectedCountryCode!==country.code)return{active:false,reason:'other_manual_country'};
  const state={master,map};
  if(master.mode==='manual'&&text(master.selectedSubdivisionCode||'NATIONWIDE').toUpperCase()!=='NATIONWIDE'){
    const only=text(master.selectedSubdivisionCode).toUpperCase();
    return{active:only===subdivision&&effectiveSetting(state,country.code,only).mode==='auto',reason:'manual_subdivision'};
  }
  const overall=effectiveSetting(state,country.code,'');
  if(overall.mode!=='auto')return{active:false,reason:'country_setting_off'};
  const expanded=country.requiresSubdivision&&overall.expandSubdivisions===true&&array(country.subdivisions).length>0;
  if(expanded)return{active:subdivision!=='NATIONWIDE'&&effectiveSetting(state,country.code,subdivision).mode==='auto',reason:'expanded_subdivisions'};
  return{active:subdivision==='NATIONWIDE',reason:'nationwide'};
}

// Use the stored research job only: never synthesize a replacement job from
// existing product candidates when deciding whether automation owns the work.
// Small, read-only job checkpoint for scheduled supplier continuation.
// Do not return the often multi-MB research payload to a scheduled worker.
async function autoSupplierJobCheckpoint(input){
  const scope=researchScope(input),id=researchJobId(scope,"scheduled-automation");
  const query="select=id,updated_by,jobId:rule->>jobId,status:rule->>status,manualOnly:rule->>manualOnly,"+
    "researchRounds:rule->>researchRounds,researchRoundIndex:rule->>researchRoundIndex,checkpointMeta:rule->checkpointMeta"+
    "&id=eq."+encodeURIComponent(id)+"&limit=1";
  let rows=array(await SlotStore.select("gslot_policies",query));
  if(!rows.length){
    // Only migrate a legacy record when it belongs to the scheduler; this
    // operation does not touch an administrator's shared job checkpoint.
    await researchJobRule(scope,"scheduled-automation");
    rows=array(await SlotStore.select("gslot_policies",query));
  }
  const stored=plain(rows[0]),meta=plain(stored.checkpointMeta);
  return{jobId:text(stored.jobId)||null,status:text(stored.status)||"not_started",updatedBy:text(stored.updated_by)||null,
    manualOnly:stored.manualOnly===true||text(stored.manualOnly)==="true",
    researchRounds:Number(stored.researchRounds||0),researchRoundIndex:Number(stored.researchRoundIndex||1),
    candidateCount:Number(meta.candidateCount||0),searchCursor:Number(meta.searchCursor||0),
    searchTotal:Number(meta.searchTotal||0),inspectCursor:Number(meta.inspectCursor||0),
    inspectTotal:Number(meta.inspectTotal||0),rankCursor:Number(meta.rankCursor||0),rankTotal:Number(meta.rankTotal||0)};
}

// A supplier research step does not make a seller durable. Commit completion
// alone may release product research, only after the CURRENT country-local
// candidate ledger has been read successfully. Empty results are retried.
async function recordScheduledSupplierCompletion(input){
  const scope=researchScope(input),checkpoint=await autoSupplierJobCheckpoint(input),requested=text(plain(input).jobId);
  const progressive=plain(input).progressivePrivateCommit===true;
  const allowed=progressive?['searching','inspecting','ranking','complete','committed']:['complete','committed'];
  if(!requested||checkpoint.jobId!==requested||checkpoint.updatedBy!=="scheduled-automation"||!allowed.includes(checkpoint.status)){
    const error=new Error("scheduled_supplier_commit_checkpoint_not_confirmed");error.statusCode=409;throw error;
  }
  // This signal starts PRIVATE product research, not public seller approval.
  // Reuse the exact durable-source eligibility of beginProductResearchJob:
  // an official usable seller URL, no administrator hold/rejection and no
  // recorded fraud/counterfeit flag. Missing release paperwork is NOT fraud.
  // Waiting for approvalReady/contract/performance here could otherwise keep
  // all new countries at zero product research despite genuine private leads.
  const inactiveStatuses=new Set(['blocked','suppressed','rejected','reject','disabled','excluded','removed','purged']);
  const inactiveDecisions=new Set(['hold','held','blocked','suppressed','rejected','reject','disabled','excluded','dismiss','remove_from_list','purge']);
  const rows=await listAutomationCandidates(scope.country,scope.region);
  const privateSupplierGate={ledgerRows:rows.length,eligibleSellerSites:0,
    excludedByStatus:0,excludedByOperator:0,excludedByRisk:0,missingUsableSellerSource:0};
  const active=rows.filter(row=>{
    if(inactiveStatuses.has(lower(row.status))){privateSupplierGate.excludedByStatus++;return false;}
    if(inactiveDecisions.has(lower(first(row&&row.operatorDecision,plain(row.ai).operatorDecision,plain(row.supplier).operatorReviewState)))){
      privateSupplierGate.excludedByOperator++;return false;
    }
    if(supplierExplicitDanger(row)){privateSupplierGate.excludedByRisk++;return false;}
    if(!productSupplierSource(row,scope.country)){privateSupplierGate.missingUsableSellerSource++;return false;}
    privateSupplierGate.eligibleSellerSites++;return true;
  });
  // Many search-result URLs on one vendor are NOT distinct responsible
  // suppliers. Base both the private product trigger and goal on verified
  // site identities, not raw row counts or repeated product landing pages.
  const seenSellerSites=new Set(),distinctActive=active.filter(row=>{
    const source=productSupplierSource(row,scope.country),key=source&&productSupplierSourceKey(source);
    if(!key||seenSellerSites.has(key))return false;
    seenSellerSites.add(key);return true;
  });
  privateSupplierGate.duplicateSellerSites=Math.max(0,active.length-distinctActive.length);
  privateSupplierGate.eligibleSellerSites=distinctActive.length;
  // Strong public merchant evidence is still a separate release decision.
  const safetyAssessed=distinctActive.map(row=>InternationalSafety.supplier(row,scope.country));
  const qualified=distinctActive.filter((row,index)=>scope.country==='KR'
    ? plain(row.evidence).supplierReviewEligible===true&&Number(plain(row.evidence).policyPagesInspected||0)>0&&
      plain(row.evidence).responsibleEntity===true&&plain(row.evidence).directSales===true
    : safetyAssessed[index].overseasPolicyQualified===true);
  const foreignPolicyPending=safetyAssessed.filter(check=>check.overseasPolicyQualified!==true).length,
    crossBorderPending=safetyAssessed.filter(check=>check.crossBorder===true).length;
  const kind=scope.region==='NATIONWIDE'?"country":"subdivision";
  const id=settingId(kind,{countryCode:scope.country,subdivisionCode:scope.region});
  const policy=array(await SlotStore.select('gslot_policies','select=id,scope_country,scope_region,enabled,rule,updated_at,updated_by&id=eq.'+encodeURIComponent(id)+'&limit=1'))[0],oldRule=plain(policy&&policy.rule),t=iso();
  const setting=policy?Object.assign({},oldRule):sanitizeSetting({scopeType:kind,countryCode:scope.country,subdivisionCode:scope.region,mode:'inherit'});
  const rule=Object.assign({},setting,{schema:VERSION,lastAttemptAt:t,lastAttemptSummary:{source:progressive?'scheduled_progressive_private_supplier':'scheduled_staged_research',jobId:requested,activeSupplierCount:distinctActive.length,qualifiedSupplierCount:qualified.length,foreignPolicyPending,crossBorderPending,
    safetyPolicyVersion:InternationalSafety.VERSION,privateSupplierGate,
    created:Number(plain(input).recordedSuppliers||0),researchRounds:checkpoint.researchRounds,
    supplierRoundsCompleted:Math.max(0,Number(first(plain(input).supplierRoundsCompleted,oldRule.lastAttemptSummary&&oldRule.lastAttemptSummary.supplierRoundsCompleted,0))||0)},updatedAt:t,updatedBy:'scheduled-automation'});
  const newlySaved=Math.max(0,Number(plain(input).recordedSuppliers||0));
  // A zero-new-supplier pass may still see a pre-existing validated portfolio:
  // permit the initial product cycle, but don't force a full product rescan
  // after every subsequent empty/repeated research round.
  if(distinctActive.length){
    if(newlySaved>0||!text(oldRule.lastDurableSupplierAt))rule.lastDurableSupplierAt=t;
    if(!progressive){rule.lastRunAt=t;rule.lastRunSummary=Object.assign({},rule.lastAttemptSummary,{completed:true});}
  }
  // Keep durable seller records unchanged, but do not unlock product research
  // based on a stale timestamp when no supplier still passes the safety gate.
  if (!distinctActive.length) rule.lastDurableSupplierAt=null;
  // Preserve the last completed *attempt* for diagnostics; do not grant private product research without a current usable supplier.
  const row={id,name:'국가 책임 공급업체 발굴 자동화',scope_hub:'country-commerce-control',scope_country:scope.country,scope_region:kind==='subdivision'?scope.region:null,enabled:true,rule,updated_at:t,updated_by:'scheduled-automation'};
  if(!policy)row.created_at=t;
  const saved=array(await SlotStore.insert('gslot_policies',row,'resolution=merge-duplicates,return=representation'));
  if(!saved.length||text(saved[0].id)!==id)throw Object.assign(new Error('scheduled_supplier_setting_save_not_confirmed'),{statusCode:503});
  return{ok:true,scope:{country:scope.country,region:scope.region},activeSupplierCount:distinctActive.length,
    privateSupplierGate,qualifiedSupplierCount:qualified.length,foreignPolicyPending,crossBorderPending,
    safetyPolicyVersion:InternationalSafety.VERSION,qualification:scope.country==='KR'?"public_merchant_and_policy_evidence_not_independent_fulfillment_verification":"overseas_seller_site_policy_and_local_market_evidence_only_not_fulfillment_certification",
    lastDurableSupplierAt:distinctActive.length?text(rule.lastDurableSupplierAt):null};
}

// Read-only recovery for country schedulers whose historical supplier
// completion marker was never stored. Do not backfill fake counts or modify
// admin policy. The actual product-start function independently rechecks this
// same ledger and the explicit 10 distinct seller threshold.
async function autoSupplierPortfolioGate(input){
  const scope=researchScope(input),rows=await listAutomationCandidates(scope.country,scope.region);
  const inactiveStatuses=new Set(['blocked','suppressed','rejected','reject','disabled','excluded','removed','purged']);
  const inactiveDecisions=new Set(['hold','held','blocked','suppressed','rejected','reject','disabled','excluded','dismiss','remove_from_list','purge']);
  const unique=new Map();let noSource=0,excluded=0,duplicates=0;
  for(const row of rows){
    if(inactiveStatuses.has(lower(row.status))||inactiveDecisions.has(lower(first(row.operatorDecision,plain(row.ai).operatorDecision,plain(row.supplier).operatorReviewState)))||supplierExplicitDanger(row)){
      excluded++;continue;
    }
    const source=productSupplierSource(row,scope.country),key=source&&productSupplierSourceKey(source);
    if(!key){noSource++;continue;}
    if(unique.has(key)){duplicates++;continue;}
    unique.set(key,row);
  }
  const dates=Array.from(unique.values()).map(row=>Date.parse(text(first(row.updatedAt,row.createdAt)))).filter(Number.isFinite);
  const latestEligibleSupplierAt=dates.length?new Date(Math.max(...dates)).toISOString():null;
  return{ok:true,country:scope.country,region:scope.region,ledgerRows:rows.length,usableSellerSites:unique.size,excluded,noSource,duplicateSellerSites:duplicates,
    latestEligibleSupplierAt,meetsAutomaticStartThreshold:unique.size>=AutoResearchPolicy.INITIAL_SUPPLIER_SITES,
    requiredDistinctSellerSites:AutoResearchPolicy.INITIAL_SUPPLIER_SITES,publicApprovalNotImplied:true};
}

// Save a small batch of *inspected* private supplier leads before the full
// country research plan completes. This is neither public seller approval nor
// an instruction to publish or make a commercial offer. The remaining search
// tasks/cursor and all five rounds stay intact. Existing administrator manual
// decisions are enforced again by persistCandidate, never overwritten.
async function progressivePrivateSupplierCommit(actorId,input){
  if(text(actorId)!=="scheduled-automation")throw Object.assign(new Error("scheduler_only_progressive_supplier_commit"),{statusCode:403});
  const scope=researchScope(input),job=await researchJobRule(scope,"scheduled-automation");
  if(!job||job.schema!==RESEARCH_JOB_SCHEMA||job.status!=="searching")return{ok:true,skipped:"not_searching",inspected:0,persisted:0};
  const checkpoint=await autoSupplierJobCheckpoint(input);
  if(checkpoint.updatedBy!=="scheduled-automation"||checkpoint.jobId!==job.jobId)throw new Error("supplier_progressive_owner_mismatch");
  const checked=new Set(array(job.progressiveCheckedSupplierKeys).map(text).filter(Boolean));
  const leads=array(job.rawCandidates).filter(item=>{
    const disposition=supplierSurfaceDisposition(item,job.blockedSupplierKeys);
    const key=supplierResearchRootKey(item);
    return disposition.state==="active"&&!!key&&!checked.has(key);
  }).slice(0,2);
  if(!leads.length)return{ok:true,skipped:"no_uninspected_supplier_leads",inspected:0,persisted:0};
  const selector=Object.assign({},plain(job.selectorInput),{country:scope.country,region:scope.region==="NATIONWIDE"?undefined:scope.region,timeoutMs:5000});
  const verified=await RegionalSelector.inspectSupplierResearchStep(leads,selector);
  const items=array(verified.items);
  if(items.length!==leads.length)throw new Error("supplier_progressive_inspection_incomplete");
  const assessments=deterministicAssessment(items);
  const staged=items.map((item,index)=>stagedCandidateRow({item,assessment:assessments[index],originalIndex:index},index+1));
  const saved=await commitPreviewCandidates(actorId,{countryCode:scope.country,subdivisionCode:scope.region,candidates:staged,sourceRunId:job.jobId,sourceStartedAt:job.startedAt,progressivePrivateCommit:true});
  // Do not advance the inspected cursor on an incomplete write. If the
  // Netlify invocation stops, deterministic candidate IDs make retry safe.
  if(!saved||saved.ok!==true||Number(plain(saved.summary).persistenceFailed||0)>0)throw new Error("supplier_progressive_private_ledger_write_failed");
  for(let i=0;i<items.length;i++){
    const row=plain(array(saved.candidates)[i]);
    if(!text(row.persistence)||row.persistence==="storage_error")throw new Error("supplier_progressive_row_unconfirmed");
    const key=supplierResearchRootKey(leads[i]);if(key)checked.add(key);
  }
  // Mark the supplier handoff first, then the job progress cursor.  If the
  // database handoff fails, the identical supplier URLs remain retryable on the
  // next tick rather than getting permanently skipped by a saved cursor.
  const newlyPersisted=Number(plain(saved.summary).created||0)+Number(plain(saved.summary).updated||0)+Number(plain(saved.summary).held||0);
  const usable=await recordScheduledSupplierCompletion({countryCode:scope.country,subdivisionCode:scope.region,jobId:job.jobId,recordedSuppliers:newlyPersisted,progressivePrivateCommit:true});
  job.inspectedCandidates=mergeResearchItems(job.inspectedCandidates,items,300,job.blockedSupplierKeys);
  job.progressiveCheckedSupplierKeys=Array.from(checked).slice(-SUPPLIER_RAW_LIMIT);
  job.progressiveSavedSuppliers=Number(job.progressiveSavedSuppliers||0)+newlyPersisted;
  job.trace=array(job.trace).concat([{at:iso(),source:"scheduled-progressive-private-supplier",status:"inspected_candidates_saved",count:items.length,newSaved:Number(plain(saved.summary).created||0),held:Number(plain(saved.summary).held||0),searchCursor:Number(job.searchCursor||0),searchTotal:array(job.searchTasks).length}]).slice(-160);
  await saveResearchJob(job,actorId);
  return{ok:true,inspected:items.length,persisted:Number(plain(saved.summary).created||0)+Number(plain(saved.summary).updated||0)+Number(plain(saved.summary).held||0),usableSuppliers:Number(usable.activeSupplierCount||0),privateSupplierGate:plain(usable.privateSupplierGate),searchCursor:Number(job.searchCursor||0),searchTotal:array(job.searchTasks).length,stillSearching:true,automaticPublication:false};
}

async function autoProductJobCheckpoint(input){
  const scope=researchScope(input),stored=array(await SlotStore.select("gslot_policies",
    "select=id,updated_by,jobId:rule->>jobId,status:rule->>status,"+
    "resultCount:rule->>resultCount,startedAt:rule->>startedAt"+
    "&id=eq."+encodeURIComponent(productJobId(scope))+"&limit=1"))[0],
    row=plain(stored),legacy=plain(row.rule),runtime=await productRuntimeRule(scope);
  const jobId=text(first(row.jobId,legacy.jobId));
  return{jobId:jobId||null,status:text(first(row.status,legacy.status))||"not_started",
    resultCount:Math.max(0,Number(first(row.resultCount,legacy.resultCount,array(legacy.products).length,0))||0),
    updatedBy:text(row.updated_by)||null,
    // A manual pause applies only to its exact saved job ID; a stale/missing
    // runtime pointer must never authorize takeover of Korean manual work.
    paused:runtime.pauseRequested===true&&!!jobId&&text(runtime.jobId)===jobId,
    pauseRequested:runtime.pauseRequested===true,
    pauseMode:text(runtime.pauseMode)||null,
    runtimeJobId:text(runtime.jobId)||null,
    startedAt:text(first(row.startedAt,legacy.startedAt))||null};
}

async function schedulerRun(event,optionsInput) {
  const startedAt=iso(),deadline=Number(plain(optionsInput).deadline)||Date.now()+22000;
  // Supplier, product and PSOM research have their own staged schedulers.
  // This lane performs maintenance only; expensive due-scope enumeration must
  // not prevent the private liveness checkpoint from being saved.
  let maintenanceLiveness={ok:false,error:"not_run"},dueResult=null,dueError=null;
  const recoveryTick=new Date().getUTCMinutes()%10>=6;
  let maintenanceRecovery=null;
  if(recoveryTick){try{maintenanceRecovery=await runMaintenanceRecoveryPass("scheduled-product-maintenance",{deadline});}catch(error){maintenanceRecovery={ok:false,error:text(error&&error.message||error)||"maintenance_recovery_failed"};}maintenanceLiveness={ok:true,skipped:true,reason:"separate_recovery_tick"};}
  else{try{maintenanceLiveness=await runMaintenanceLivenessPass("scheduled-product-maintenance",{deadline});}catch(error){maintenanceLiveness={ok:false,error:text(error&&error.message||error)||"maintenance_liveness_failed"};}}
  if(Date.now()+7500<deadline){try{dueResult=await dueScopes();}catch(error){dueError=text(error&&error.message||error)||"automation_settings_read_failed";}}
  const maintenanceDaily={ok:true,due:false,automaticApply:false,automaticDeploy:false,reason:"administrator_front_match_required"};
  return {ok:maintenanceLiveness.ok===true&&(!maintenanceRecovery||maintenanceRecovery.ok===true)&&!dueError,version:VERSION,startedAt,finishedAt:iso(),masterMode:dueResult?dueResult.state.master.mode:null,dueCount:dueResult?dueResult.dueCount:null,dueScopeDiagnosticDeferred:!dueResult&&!dueError,dueScopeDiagnosticError:dueError,processed:0,results:[],maintenance:{liveness:maintenanceLiveness,recovery:maintenanceRecovery,daily:maintenanceDaily,privateQueue:true,singleGlobalBuildDispatch:true}};
}

async function globalControlDiagnostic() {
  const state = await configState(); let dueResult = { dueCount: 0, scopes: [] }, jobs = [];
  try { dueResult = await dueScopes(MAX_SCOPES_PER_RUN); } catch (error) { dueResult = { dueCount: 0, scopes: [], error: text(error && error.message) }; }
  // Global diagnostics are an overview. Never hydrate every research-job rule:
  // one country product job may contain thousands of inspected product objects.
  // Metadata is enough to show saved/active scopes; detailed progress is read only
  // when the administrator opens that exact country scope.
  try { jobs = array(await SlotStore.select("gslot_policies", "select=id,scope_hub,scope_country,scope_region,enabled,updated_at,updated_by&scope_hub=in.(country-supplier-research-job,country-supplier-scheduled-research-job,country-product-reference-research-job)&order=updated_at.desc&limit=1000")); } catch (_error) { jobs = []; }
  function summarize(prefix, kind) { return jobs.filter((row) => text(row && row.id).startsWith(prefix)).map((row) => ({ kind, jobId: text(row && row.id), country: text(row && row.scope_country), region: text(row && row.scope_region || "NATIONWIDE") || "NATIONWIDE", status: row && row.enabled === false ? "saved_inactive" : "saved_active", progress: null, startedAt: null, updatedAt: text(row && row.updated_at) || null, lastError: null, detailDeferred: true })); }
  const supplierJobs = summarize(RESEARCH_JOB_PREFIX, "supplier"), productJobs = summarize(PRODUCT_JOB_PREFIX, "product");
  let stagedRows=[],stagedReadError=null;
  try{stagedRows=array(await SlotStore.select("gslot_policies","select=id,scope_hub,scope_country,scope_region,updated_at,"+
    "phase:rule->>phase,jobId:rule->>jobId,rounds:rule->rounds,lastResult:rule->>lastResult,"+
    "autoTakeover:rule->autoTakeover,progressiveInspected:rule->progressiveInspected,"+
    "progressivePersisted:rule->progressivePersisted,progressiveUsableSuppliers:rule->progressiveUsableSuppliers,"+
    "lastStepAt:rule->>lastStepAt,nextCycleAt:rule->>nextCycleAt,nextRefreshAt:rule->>nextRefreshAt,"+
    "nextRetryAt:rule->>nextRetryAt,sectionFill:rule->sectionFill,lastProvider:rule->lastProvider,"+
    "providerSuccesses:rule->providerSuccesses,providerFailures:rule->providerFailures,"+
    "privateCandidatesStaged:rule->privateCandidatesStaged,"+
    "stagedNewLastBatch:rule->latestStaging->>created,stagedUpdatedLastBatch:rule->latestStaging->>updated,"+
    "latestStagedAt:rule->latestStaging->>stagedAt,"+
    "activeSupplierCount:rule->activeSupplierCount,qualifiedSupplierCount:rule->qualifiedSupplierCount,"+
    "errors:rule->errors"+
    "&scope_hub=in.(country-supplier-staged-auto,country-product-ai-private-pipeline)&limit=1000"));}
  catch(e){stagedReadError=text(e&&e.message);}
  const staged=stagedRows.map(row=>{
    const rule=plain(row.rule||row),fill=plain(rule.sectionFill),scope=plain(rule.scope);
    return{kind:row.scope_hub==="country-supplier-staged-auto"?"supplier":"product",country:text(row.scope_country||scope.countryCode),region:text(row.scope_region||scope.subdivisionCode||"NATIONWIDE"),phase:text(rule.phase)||"idle",jobId:text(rule.jobId)||null,rounds:Number(rule.rounds||0),autoTakeover:rule.autoTakeover===true,progressiveInspected:Number(rule.progressiveInspected||0),progressivePersisted:Number(rule.progressivePersisted||0),progressiveUsableSuppliers:Number(rule.progressiveUsableSuppliers||0),lastResult:text(rule.lastResult)||null,lastStepAt:rule.lastStepAt||null,
      nextCycleAt:rule.nextCycleAt||rule.nextRefreshAt||null,nextRetryAt:rule.nextRetryAt||null,
      lastProvider:plain(rule.lastProvider),providerSuccesses:Number(rule.providerSuccesses||0),
      providerFailures:Number(rule.providerFailures||0),privateCandidatesCreatedTotal:Number(rule.privateCandidatesStaged||0),
      newProductsSavedLastBatch:Number(rule.stagedNewLastBatch||0),productsUpdatedLastBatch:Number(rule.stagedUpdatedLastBatch||0),
      latestStagedAt:rule.latestStagedAt||null,
      activeSupplierCount:Number(rule.activeSupplierCount||0),
      qualifiedSupplierCount:Number(rule.qualifiedSupplierCount||0),
      lastError:text(plain(array(rule.errors).slice(-1)[0]).error||plain(array(rule.errors).slice(-1)[0]).reason).slice(0,180)||null,
      privateSlotsUnder20:array(fill.under20).length,privateSlotsUnder100:array(fill.under100).length,sectionFillAvailable:fill.totalSections===PRODUCT_SECTION_KEYS.length,errorCount:array(rule.errors).length,updatedAt:row.updated_at||null};
  });
  // Read only bounded private PSOM state: this view must not hydrate candidate
  // rows or alter any previous diagnostic response fields. A failed read is
  // reported explicitly, never interpreted as an empty successful queue.
  let privatePsomRows=[],privatePsomReadError=null;
  try{privatePsomRows=array(await SlotStore.select("gslot_policies",
    "select=id,scope_country,scope_region,updated_at,"+
    "phase:rule->>phase,lastResult:rule->>lastResult,nextCycleAt:rule->>nextCycleAt,"+
    "lastStepAt:rule->>lastStepAt,lastPlacementAttemptAt:rule->>lastPlacementAttemptAt,"+
    "lastPlacementOutcome:rule->lastPlacementOutcome,placed:rule->placed,"+
    "reviewRequired:rule->reviewRequired,errors:rule->errors"+
    "&scope_hub=eq.country-private-psom-auto&order=id.asc&limit=1000"));}
  catch(error){privatePsomReadError=text(error&&error.message||error);}
  const privatePsomStates=privatePsomRows.map(row=>({country:text(row.scope_country),
    region:text(row.scope_region||"NATIONWIDE"),phase:text(row.phase)||"idle",
    lastResult:text(row.lastResult)||null,nextCycleAt:row.nextCycleAt||null,
    lastStepAt:row.lastStepAt||null,lastPlacementAttemptAt:row.lastPlacementAttemptAt||null,
    lastPlacementOutcome:plain(row.lastPlacementOutcome),placed:Number(row.placed||0),
    reviewRequired:Number(row.reviewRequired||0),errorCount:array(row.errors).length,
    updatedAt:row.updated_at||null}));
  // Operational proof is deliberately separate from enabled buttons, stored
  // jobs and historic candidate totals.  A recorded provider response of
  // HTTP 403/429 or "empty" is never counted as an actual new seller/product.
  const supplierStages=staged.filter(row=>row.kind==='supplier');
  const productStages=staged.filter(row=>row.kind==='product');
  const providerStatuses={};
  for(const row of supplierStages){
    const outcome=plain(row.lastProvider),source=text(outcome.provider)||'unknown',status=text(outcome.status)||'no_report';
    const label=source+':'+status;providerStatuses[label]=Number(providerStatuses[label]||0)+1;
  }
  const durableWriteEvidence={
    interpretation:'checkpoint-counters-not-independent-live-database-proof',
    supplierCheckpoints:supplierStages.length,productCheckpoints:productStages.length,
    lastObservedProviderStatusByCountry:providerStatuses,
    supplierScopesReportingPersistedLeads:supplierStages.filter(row=>row.progressivePersisted>0).length,
    productScopesReportingPrivateCandidateWrites:productStages.filter(row=>row.privateCandidatesCreatedTotal>0).length,
    lastBatchCreatedProducts:productStages.reduce((n,row)=>n+Math.max(0,row.newProductsSavedLastBatch),0),
    lastBatchUpdatedProducts:productStages.reduce((n,row)=>n+Math.max(0,row.productsUpdatedLastBatch),0),
    last24HoursCheckpointCreated:productStages.filter(row=>Date.now()-Date.parse(text(row.latestStagedAt))<=86400000 &&
      Date.parse(text(row.latestStagedAt))<=Date.now()).reduce((n,row)=>n+Math.max(0,row.newProductsSavedLastBatch),0),
    last24HoursCheckpointWriteScopes:productStages.filter(row=>Date.now()-Date.parse(text(row.latestStagedAt))<=86400000 &&
      Date.parse(text(row.latestStagedAt))<=Date.now() && row.newProductsSavedLastBatch>0).length,
    productScopesWithLastBatchNewProduct:productStages.filter(row=>row.newProductsSavedLastBatch>0).length,
    notes:'Do not infer fresh products from a historical eight-product checkpoint; verify gslot_candidates.created_at for this country and run.'
  };
  const schedulerProtection=await require("./commerce-scheduler-db-guard.v1").status();
  return { schedulerProtection, ok: true, reportType: "igdc-global-automation-control-diagnostic", version: VERSION, patchRevision: PATCH_REVISION, generatedAt: iso(), operatingStatus: operatingStatus(state), master: state.master, savedSettings: state.settings, scheduler: { schedule: "supplier-staggered-2-per-5min + product-5min + private-PSOM-5min", dueCount: Number(dueResult.dueCount || 0), nextScopes: array(dueResult.scopes).map((row) => ({ country: row.countryCode, region: row.subdivisionCode || "NATIONWIDE", lastRunAt: row.effective && row.effective.lastRunAt || null })) }, searchProviderReadiness:{
      googleCredentialsPresent:!!text(process.env.GOOGLE_CUSTOM_SEARCH_API_KEY||process.env.GOOGLE_SEARCH_API_KEY||process.env.GOOGLE_API_KEY||process.env.GOOGLE_CLOUD_API_KEY)&&
        !!text(process.env.GOOGLE_CSE_ID||process.env.GOOGLE_CX||process.env.GOOGLE_SEARCH_ENGINE_ID||process.env.GOOGLE_CUSTOM_SEARCH_ENGINE_ID),
      naverCredentialsPresent:!!text(process.env.NAVER_API_KEY||process.env.NAVER_CLIENT_ID||process.env.NAVER_SEARCH_CLIENT_ID||process.env.NAVER_OPENAPI_CLIENT_ID)&&
        !!text(process.env.NAVER_CLIENT_SECRET||process.env.NAVER_API_SECRET||process.env.NAVER_SEARCH_CLIENT_SECRET),
      paidFallbackEnabled:true,googleAutomaticPaidQueriesAllowed:true,
      automaticGooglePolicy:'conditional_only_after_five_free_rounds_and_10_country_calls',
      manualGooglePolicy:'only_after_free_research_and_5_country_calls',
      freeCandidateDirectoryAvailable:FreeSupplierSearch.configured(),
      freeDirectoryProviders:['wikidata','osm'],freeProviderLiveSuccessNotYetVerified:true,
      credentialPresenceDoesNotGuaranteeProviderAccess:true,
      verifiedLiveSearchRequiresSuccessfulExternalHttpResponse:true
    }, durableWriteEvidence, researchJobs: { supplier: supplierJobs, product: productJobs, activeSupplier: supplierJobs.filter((row) => row.status === "saved_active").length, activeProduct: productJobs.filter((row) => row.status === "saved_active").length,
      activeScheduledSupplier: supplierJobs.filter(row=>row.jobId.endsWith("_scheduled")&&row.status==="saved_active").length,
      detailedProgressDeferredToScope: true }, stagedAutomation:{readError:stagedReadError,total:staged.length,supplierCount:staged.filter(x=>x.kind==='supplier').length,productCount:staged.filter(x=>x.kind==='product').length,manualPreserved:staged.filter(x=>x.phase==='manual_preserved'||x.phase==='manual_job_preserved').length,errors:staged.filter(x=>x.errorCount>0).length,rows:staged},
    privatePsomAutomation:{readError:privatePsomReadError,total:privatePsomStates.length,
      inconclusive:privatePsomStates.filter(x=>x.lastResult==='private_psom_inconclusive_retry_scheduled').length,
      delayed:privatePsomStates.filter(x=>{const when=Date.parse(text(x.nextCycleAt));return Number.isFinite(when)&&when>Date.now();}).length,
      rows:privatePsomStates}, safety: { privateResearchOnly: true, administratorApplyRequired: true, automaticProductImport: false, automaticSlotPublication: false, paymentExecution: false, excludedCountries: ["KP"], manualDecisionPrecedence: true, largeLedgerRulesExcludedFromGlobalOverview: true } };
}

function diagnostic(state) {
  const reg = registry();
  return {
    ok: true, reportType: "igdc-country-responsible-supplier-control-diagnostic", version: VERSION, generatedAt: iso(),
    registry: { schema: reg.schema, version: reg.version, countryCount: reg.countries.length, regionGroupCount: reg.regions.length, largeCountryCount: reg.countries.filter((row) => row.requiresSubdivision).length, subdivisionCount: Array.from(reg.subdivisionMap.values()).reduce((sum, rows) => sum + rows.length, 0), excludedCountryCodes: ["KP"] },
    configuration: { storageAvailable: state.storageAvailable, storageError: state.storageError, masterMode: state.master.mode, savedSettingCount: state.settings.length, operatingStatus: operatingStatus(state), openAiConfigured: !!text(process.env.OPENAI_API_KEY || process.env.OPENAI_KEY), automaticOpenAiSupplierCallsAllowed: false, localEvidenceAssessmentDefault: true, schedule: "hourly-due-check", defaultIntervalDays: DEFAULT_INTERVAL_DAYS, defaultScopesPerRun: DEFAULT_SCOPES_PER_RUN, maxScopesPerRun: MAX_SCOPES_PER_RUN },
    trustPolicy: TRUST_POLICY,
    aiTrustRanking: AI_TRUST_SCALE,
    marketSignalIntelligence: { version: MarketSignals.VERSION, policy: MarketSignals.POLICY },
    administratorPolicyDiscussion: { version: PolicyDiscussion.VERSION, precedence: ["country_manual", "regional_manual", "global_manual", "automatic_ai"] },
    safety: { privateQueueOnly: true, entityKind: "supplier", igdcRole: "distribution_service_intermediary", trustBeforeRevenue: true, revenueTieBreakOnly: true, sellerOfRecord: false, merchantOfRecord: false, inventoryCustody: false, productImport: false, publicSnapshotPublication: false, automaticCheckout: false, automaticPayment: false, deliveryResponsibility: false, returnsResponsibility: false, refundResponsibility: false, afterSalesResponsibility: false, crossCountryFallback: false, unresolvedGeo: "empty", manualPinnedPrecedence: true, aiCannotInventUrls: true },
    pipeline: ["global direction signals", "regional situation signals", "administrator-applied bounded category weights", "IP/administrator country scope", "large-country subdivision", "responsible manufacturer/producer/cooperative/seller discovery", "same-domain policy-page evidence inspection", "trust-first hard gate", "private supplier ranking", "legal and contract verification", "delivery/return-refund/support performance verification", "administrator supplier certification", "separate selective product-reference stage", "automatic private product research queue", "administrator selection", "market/evidence/revenue/slot gates", "registry sync", "Canonical/release gate"]
  };
}

module.exports = {
  VERSION, PATCH_REVISION, SOURCE_REF, TRUST_POLICY, AI_TRUST_SCALE, registry, countryRow, regionRow, settingId, configState, effectiveSetting,
  saveSetting, operatingStatus, applyOperatingPreset, autoProductScopes, autoScopeStatus, autoSupplierJobCheckpoint, recordScheduledSupplierCompletion, autoSupplierPortfolioGate, progressivePrivateSupplierCommit, autoProductJobCheckpoint, runScope, beginResearchJob, advanceResearchJob, researchJobStatus, manualSupplierRegister, researchCandidateAction, commitResearchJob, beginProductResearchJob, advanceProductResearchJob, productResearchPauseControl, stageCurrentProductResearchQueue, importTargetResearch691, productResearchJobStatus, loadProductResearchJob, productCandidateAction, productCandidateLedgerAction, productCandidateLedgerBulkAction, syncCandidateManagementResearchVisibilityByInput, productCandidatePsomPlace, productCandidateVerifiedPsomPlace, productCandidatePsomRankedReplace, productCandidateAiRecover, productCandidateHoldVerify, productVerifiedReviewAction, revalidateProductFrontTargets, productAiAutomation, prepareProductFrontTargets, productFrontReplacementPlan, productFrontSyncTargets, recordProductFrontSync, commitPreviewCandidates, listAutomationCandidates, candidateAction, dueScopes, schedulerRun, runMaintenanceLivenessPass, runMaintenanceRecoveryPass, runDailyMaintenancePublish, runScopedMaintenanceRepair, globalControlDiagnostic, diagnostic
};
