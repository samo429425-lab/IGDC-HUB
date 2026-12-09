"use strict";
const {isFootwearOutdoor} = require("./commerce-footwear-category.v1");

/**
 * IGDC/MARU private product-ranking policy.
 *
 * This module is deliberately non-publishing. It normalizes and de-duplicates
 * official seller product references, applies a deterministic risk gate, ranks
 * only the products that passed that gate, and proposes PSOM/front section keys
 * for later administrator approval. It never creates a public snapshot, opens a
 * payment route, or treats commercial potential as proof of trust.
 */

const crypto = require("crypto");
const ProfitabilityGate = require("./commerce-profitability-gate.v1");
const CommerceHardRisk = require("./commerce-hard-risk.v1");

const VERSION = "commerce-product-ranking-v1.22.7-section-local-ranking-preserve-placement-v20261017";

const CATEGORY_KEYS = Object.freeze([
  "local_products",
  "manufacturer_brands",
  "food_household_essentials",
  "beauty_personal_care",
  "fashion",
  "electronics_accessories",
  "home_appliances_living",
  "baby_family_education",
  "agriculture_fishery_forestry",
  "travel_local_services"
]);

const FRONT_SECTION_KEYS = Object.freeze({
  home: Object.freeze(["home_1", "home_2", "home_7", "home_3", "home_4", "home_5", "home_6", "home_right_top", "home_right_middle", "home_right_bottom"]),
  distribution: Object.freeze(["distribution-recommend", "distribution-trending", "distribution-sponsor", "distribution-special", "distribution-footwear", "distribution-new", "distribution-others", "distribution-extra", "distribution-misc", "distribution-right"]),
  network: Object.freeze(["network-right"]),
  tour: Object.freeze(["tour"]),
  social: Object.freeze(["rightPanel"])
});

const SECTION_CAPACITY = 400;
const TOUR_RIGHT_DINING_AUTO_CAP = 2;
const AI_AUTO_BALANCE_GROUPS = Object.freeze({
  homeMain: Object.freeze(["home|home_1", "home|home_2", "home|home_7", "home|home_3", "home|home_4", "home|home_5"]),
  homeRight: Object.freeze(["home|home_right_top", "home|home_right_middle", "home|home_right_bottom"]),
  distributionMain: Object.freeze([
    "distribution|distribution-recommend", "distribution|distribution-trending",
    "distribution|distribution-sponsor", "distribution|distribution-special", "distribution|distribution-footwear",
    "distribution|distribution-new", "distribution|distribution-others",
    "distribution|distribution-extra", "distribution|distribution-misc"
  ])
});
const SECTION_ORDER = Object.freeze([
  "home|home_1", "home|home_2", "home|home_7", "home|home_3", "home|home_4", "home|home_5", "home|home_6",
  "home|home_right_top", "home|home_right_middle", "home|home_right_bottom",
  "distribution|distribution-recommend", "distribution|distribution-trending",
  "distribution|distribution-sponsor", "distribution|distribution-special", "distribution|distribution-footwear",
  "distribution|distribution-new", "distribution|distribution-others", "distribution|distribution-extra", "distribution|distribution-misc",
  "distribution|distribution-right", "network|network-right", "social|rightPanel", "tour|tour"
]);

// Derived from data/commerce-candidate-policy.v1.json.  The additional
// audience-demand, transaction-frequency and unit-revenue dimensions implement
// the administrator requirement that neither raw commission nor raw popularity
// alone may dominate the portfolio.
const VALUE_WEIGHTS = Object.freeze({
  sourcePriority: 50,
  audienceDemand: 20,
  essentiality: 24,
  affordability: 10,
  repeatPurchase: 8,
  sellerTrust: 18,
  supplierOperationalQuality: 18,
  marketReadiness: 22,
  revenueCertainty: 24,
  transactionFrequency: 16,
  unitRevenue: 10,
  expectedNetRevenue: 12,
  searchExposure: 6,
  conversionQuality: 8,
  trafficValue: 8,
  operatorCostPenalty: 14,
  riskPenalty: 30
});

const CATEGORY_VALUE_PRIORS = Object.freeze({
  local_products: Object.freeze({ essentiality: 62, broadAppeal: 60, repeatPurchase: 58, operationalFriction: 28 }),
  manufacturer_brands: Object.freeze({ essentiality: 48, broadAppeal: 54, repeatPurchase: 32, operationalFriction: 34 }),
  food_household_essentials: Object.freeze({ essentiality: 96, broadAppeal: 90, repeatPurchase: 92, operationalFriction: 20 }),
  beauty_personal_care: Object.freeze({ essentiality: 78, broadAppeal: 76, repeatPurchase: 84, operationalFriction: 22 }),
  fashion: Object.freeze({ essentiality: 54, broadAppeal: 66, repeatPurchase: 44, operationalFriction: 38 }),
  electronics_accessories: Object.freeze({ essentiality: 72, broadAppeal: 78, repeatPurchase: 30, operationalFriction: 32 }),
  home_appliances_living: Object.freeze({ essentiality: 70, broadAppeal: 72, repeatPurchase: 24, operationalFriction: 48 }),
  baby_family_education: Object.freeze({ essentiality: 76, broadAppeal: 62, repeatPurchase: 64, operationalFriction: 30 }),
  agriculture_fishery_forestry: Object.freeze({ essentiality: 88, broadAppeal: 78, repeatPurchase: 82, operationalFriction: 28 }),
  travel_local_services: Object.freeze({ essentiality: 44, broadAppeal: 58, repeatPurchase: 26, operationalFriction: 42 })
});

const POLICY = Object.freeze({
  schema: "igdc-private-product-ranking-policy.v1",
  principle: "risk_gate_before_revenue_ranking",
  hardDuplicateRule: "same_supplier_and_same_product_id_or_canonical_url",
  sameTitleDifferentSupplierRule: "preserve_as_competing_offer",
  titleOnlyRule: "never_hard_merge",
  sponsorRule: "explicit_approved_sponsor_contract_only",
  sectionAssignmentRule: "proposal_only_until_administrator_approval",
  publication: false,
  automaticImport: false,
  checkout: false,
  payment: false,
  maxSupplierRun: 2,
  maxCategoryRun: 2,
  sectionCapacity: SECTION_CAPACITY,
  primaryPlacementPolicy: "audience_and_revenue_value_first_then_category_fit_then_capacity_ceiling",
  fillPolicy: "never_fill_sections_for_count; leave_unqualified_or_full_items_unassigned",
  aiAutoPlacementPolicy: Object.freeze({
    principle: "policy_fit_first_then_even_distribution_within_compatible_section_group",
    groups: AI_AUTO_BALANCE_GROUPS,
    sponsorContractGatePreserved: true,
    evidenceGatedSectionsPreserved: true,
    administratorPinnedPlacementsPreserved: true,
    capacityCeilingPreserved: true,
    noCrossPolicyForcedFill: true
  }),
  homePolicy: Object.freeze({
    mainRole: "shopping_hot_item_recommendation",
    mainSections: AI_AUTO_BALANCE_GROUPS.homeMain,
    mainDistributionRule: "home_1_beauty_bags_accessories; home_2_apparel_fashion; home_3_small_electronics_computer_accessories_stationery; home_4_packaged_ingredients_agricultural_food; home_5_daily_essentials_household_small_living",
    rightTop: Object.freeze({ section: "home|home_right_top", label: "지식 · 건강 · 생활", families: Object.freeze(["knowledge", "health", "everyday_life"]) }),
    rightMiddle: Object.freeze({ section: "home|home_right_middle", label: "자동차 · 아웃도어", families: Object.freeze(["automotive", "outdoor"]) }),
    rightBottom: Object.freeze({ section: "home|home_right_bottom", label: "리빙 · 책방 · 기타", families: Object.freeze(["living", "books", "other"]) }),
    rightDistributionRule: "policy_fit_first_then_even_distribution_among_compatible_right_sections"
  }),
  distributionPolicy: Object.freeze({
    mainSections: AI_AUTO_BALANCE_GROUPS.distributionMain,
    recommend: "mixed_today_pick_beauty_small_appliance_hot_fashion",
    trending: "verified_realtime_popularity_beauty_small_appliance_hot_fashion",
    beauty: "distribution-sponsor legacy key now serves beauty category",
    smallAppliance: "distribution-new legacy key now serves small_appliance_and_consumer_electronics category",
    apparelFashion: "distribution-special legacy key now serves apparel_fashion category",
    essentialsLiving: "distribution-others legacy key now serves household_essentials_and_daily_living category",
    footwear: "distribution-footwear serves footwear_outdoor_retail category",
    extra: "distribution-extra serves food and grocery category",
    misc: "distribution-misc serves verified miscellaneous physical goods",
    right: "brand_furniture_and_apparel_first; verified_brand_beauty_secondary",
    legacyStatusFlags: "sponsor_new_special_are_priority_attributes_not_visible_section_meanings",
    distributionRule: "category_fit_first; recommend_and_trending_may_overlap; category_sections_are_not_interchangeable; administrator_pins_preserved"
  }),
  tourRightPolicy: Object.freeze({
    role: "travel_tourism_recreation_commercial_panel",
    primaryFamilies: Object.freeze(["travel_booking_service", "outdoor_recreation_product", "golf_sports_product", "tourism_activity_service"]),
    auxiliaryFamilies: Object.freeze(["local_dining_venue"]),
    diningAutomaticCap: TOUR_RIGHT_DINING_AUTO_CAP,
    administratorOverridePreserved: true,
    directDetailPageRequired: true
  }),
  valueRankingRule: "trust_gate_then_verified_partner_revenue_then_approved_ad_inventory_then_ad_opportunity_then_ordinary_products; never_discard_lower_tiers; preserve_approved_section_and_front_match; reorder_positions_only_inside_same_section_on_publication",
  valueWeights: VALUE_WEIGHTS,
  allowedSections: FRONT_SECTION_KEYS
});

const TRACKING_QUERY_KEYS = new Set([
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
  "utm_id", "utm_name", "fbclid", "gclid", "dclid", "yclid", "ref", "referrer",
  "source", "src", "campaign", "campaignid", "affiliate", "aff", "affid", "session",
  "sid", "timestamp", "ts", "mtn", "mtnidx", "mtn_idx", "track", "tracking", "from", "fromurl", "referer"
]);

const PRODUCT_ID_QUERY_KEYS = new Set([
  "goodsno", "goods_no", "goodsid", "goods_id", "goodscd", "goods_cd",
  "product_no", "productno", "productid", "product_id", "productseq", "product_seq",
  "prdno", "prd_no", "itemid", "item_id", "itemno", "item_no", "sku", "branduid",
  "uid", "pid", "productcode", "product_code", "itemcode", "item_code",
  "hotelid", "hotel_id", "roomid", "room_id", "activityid", "activity_id",
  "attractionid", "attraction_id", "tourid", "tour_id", "ticketid", "ticket_id",
  "packageid", "package_id", "bookingid", "booking_id"
]);

// Some legitimate commerce platforms use deliberately generic query keys such
// as ?no=43630 or ?idx=123 on a product-detail route.  Those keys are accepted
// only when the URL path itself is clearly a product-detail path, so category,
// search and article pages cannot become products merely because they carry
// a generic numeric query parameter.
const CONTEXTUAL_PRODUCT_ID_QUERY_KEYS = new Set(["no", "idx", "id"]);

function productDetailPathHint(value) {
  let path = "";
  try { path = decodeURIComponent(String(value || "")); } catch (_error) { path = String(value || ""); }
  path = lower(path);
  return /(?:^|\/)(?:goods|product|item|prd)(?:\/|[_-])(?:view|detail)(?:[._\/-]|$)/i.test(path) ||
    /(?:^|\/)(?:goods_view|product_view|item_view|prd_view|goods_detail|product_detail|item_detail|shopdetail)\.(?:php|html?|aspx?|jsp)$/i.test(path) ||
    /\/(?:dp\/prod|i\/item)(?:\/|$)/i.test(path);
}

function text(value) { return value == null ? "" : String(value).trim(); }
function lower(value) { return text(value).toLowerCase(); }
function plain(value) { return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
function array(value) { return Array.isArray(value) ? value : []; }
function bool(value) { return value === true || ["1","true","yes","on","approved","verified","active","enabled","ready"].includes(lower(value)); }
function clamp(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}
function finiteNumber(value, fallback) {
  const raw = String(value == null ? "" : value).replace(/[^0-9.\-]/g, "");
  if (!raw || raw === "-" || raw === "." || raw === "-.") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}
function ratio01(value, fallback) {
  const n = finiteNumber(value, NaN);
  if (!Number.isFinite(n)) return fallback;
  return clamp(n > 1 ? n / 100 : n, 0, 1, fallback);
}
function logScore(value, scale) {
  const n = Math.max(0, finiteNumber(value, 0));
  const base = Math.max(1, finiteNumber(scale, 1));
  return Math.round(clamp(Math.log1p(n) / Math.log1p(base) * 100, 0, 100, 0));
}
function median(valuesInput) {
  const values = array(valuesInput).map((value) => finiteNumber(value, NaN)).filter(Number.isFinite).sort((a, b) => a - b);
  if (!values.length) return 0;
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}
function sha256(value) { return crypto.createHash("sha256").update(String(value || "")).digest("hex"); }
function first() {
  for (const value of arguments) {
    const out = text(value);
    if (out) return out;
  }
  return "";
}
function safeHttpsUrl(value) {
  try {
    const url = new URL(text(value));
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname) return "";
    return url.toString();
  } catch (_error) { return ""; }
}
function hostKey(value) {
  try { return new URL(text(value)).hostname.toLowerCase().replace(/^www\./, ""); }
  catch (_error) { return ""; }
}
function sameSite(left, right) {
  const a = hostKey(left), b = hostKey(right);
  return !!a && !!b && (a === b || a.endsWith("." + b) || b.endsWith("." + a));
}

function safeProductImageUrl(value) {
  const safe = safeHttpsUrl(value);
  if (!safe) return "";
  try {
    const parsed = new URL(safe), low = lower(parsed.pathname + parsed.search);
    if (/\.(?:css|js|mjs|json|xml|map|txt|pdf|zip|svg)(?:$|[?#])/i.test(low)) return "";
    if (/(?:^|[\/_\-.])(?:logo|favicon|icon|sprite|avatar|profile|banner|header|footer|brandmark|placeholder|no[-_]?image)(?:[\/_\-.]|$)/i.test(low)) return "";
    // Reject storefront chrome/UI assets that can be scraped as if they were
    // actual product thumbnails.
    if (/(?:\/sns\/|\/img\/common\/btn\/|\/common\/btn\/|\/(?:shop_assets|assets|static|common)\/img\/btn\/|\/(?:images?|img)\/(?:btn|buttons|icons)\/|btn[_-](?:top[_-]?search|search|h[_-]?sch|keep[_-]?shopping)|top[_-]?search|search[_-]?btn|\/category\/overimg\d*\.|(?:blank|loading|spinner)\.(?:gif|png|jpe?g))/i.test(low)) return "";
    return safe;
  } catch (_error) { return ""; }
}

function canonicalProductUrl(value) {
  const safe = safeHttpsUrl(value);
  if (!safe) return "";
  try {
    const url = new URL(safe);
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    url.hash = "";
    if (url.port === "443") url.port = "";
    url.pathname = url.pathname.replace(/\/{2,}/g, "/");
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
    const params = [];
    for (const [rawKey, rawValue] of url.searchParams.entries()) {
      const key = lower(rawKey);
      if (!key || TRACKING_QUERY_KEYS.has(key) || key.startsWith("utm_")) continue;
      const valuePart = text(rawValue);
      if (!valuePart && !PRODUCT_ID_QUERY_KEYS.has(key)) continue;
      // Original supplier URLs may depend on case-sensitive parameter names.
      params.push([rawKey, valuePart]);
    }
    params.sort((a, b) => lower(a[0]).localeCompare(lower(b[0])) || a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]));
    url.search = "";
    for (const [key, valuePart] of params) url.searchParams.append(key, valuePart);
    return url.toString();
  } catch (_error) { return ""; }
}

function productIdFromUrl(value) {
  const url = canonicalProductUrl(value);
  if (!url) return "";
  try {
    const parsed = new URL(url);
    for (const [rawKey, rawValue] of parsed.searchParams.entries()) {
      const key = lower(rawKey);
      if (PRODUCT_ID_QUERY_KEYS.has(key) && text(rawValue)) return key + ":" + lower(rawValue);
    }
    const path = decodeURIComponent(parsed.pathname || "");
    if (productDetailPathHint(path)) {
      for (const [rawKey, rawValue] of parsed.searchParams.entries()) {
        const key = lower(rawKey);
        if (CONTEXTUAL_PRODUCT_ID_QUERY_KEYS.has(key) && text(rawValue)) return key + ":" + lower(rawValue);
      }
    }
    const patterns = [
      /\/(?:dp\/prod|i\/item|product\/detail|products?|items?|detail|prd|ebooks?|webtoons?|webcomics?|comics?|digital-books?|episodes?)\/([^/?#]{1,})/i,
      /\/(?:product|item|goods|prd)[_-](?:view|detail)[._/-]?([^/?#]{1,})/i,
      /\/goods\/(?:view|detail)\/([^/?#]{1,})/i,
      /\/goods\/([^/?#]{1,})/i
    ];
    for (const pattern of patterns) {
      const match = path.match(pattern);
      if (!match || !match[1]) continue;
      const segment = lower(match[1]);
      if (/\.(?:php|html?|aspx?|jsp)$/i.test(segment)) continue;
      if (/^(?:view|detail|list|best|today|brand|event|sale|search|category|first[_-]?time|home|index|about|all|featured|popular|free|latest|new|series|genres|browse)$/i.test(segment)) continue;
      return "path:" + segment;
    }
    return "";
  } catch (_error) { return ""; }
}

function isTemplateOrPlaceholderUrl(value) {
  let raw = text(value);
  try { raw = decodeURIComponent(raw); } catch (_error) {}
  if (/(?:[?&](?:goodsno|goods_no|productno|product_no|productid|product_id|itemno|item_no|itemid|item_id|prdno|prd_no|sku|skuid|code|idx|no)=)(?:$|[&#])/i.test(raw)) return true;
  return /(?:`|\$\{|item\.itemno|brand\.autocomp|targeturl|\+\s*\+\s*|%60|__product__|placeholder)/i.test(raw);
}

function isStaticOrApiUrl(value) {
  const url = canonicalProductUrl(value);
  if (!url) return true;
  try {
    const parsed = new URL(url), path = lower(parsed.pathname), query = lower(parsed.search);
    if (/\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp|css|js|json|xml|map|txt|pdf|hwp|hwpx|docx?|xlsx?|pptx?|zip|rar|7z)(?:$|[?#])/i.test(path + query)) return true;
    if (/(?:^|\/)(?:api|graphql|ajax|rest)(?:\/|$)/i.test(path)) return true;
    if (/\/(?:v\d+\/)?(?:item|product|goods|auto|recentseen|ship|exhibition)\/[^/?#]*api\/?$/i.test(path)) return true;
    return false;
  } catch (_error) { return true; }
}

function isListOrCampaignUrl(value) {
  const url = canonicalProductUrl(value);
  if (!url) return true;
  try {
    const parsed = new URL(url), path = lower(parsed.pathname), query = lower(parsed.search);
    // A discovered /login or /register URL is not a product detail even when
    // it contains a product ID in a returnUrl query. Do not inspect query
    // text here: a genuine product detail can legitimately link to checkout.
    let decodedPath = path;
    try { decodedPath = decodeURIComponent(path); } catch (_error) {}
    if (/(?:^|\/)(?:login|log-in|sign-?in|sign-?up|register|registration|join|회원가입|로그인)(?:\.(?:html?|php|aspx?|jsp))?(?:\/|$)/i.test(decodedPath)
      || /(?:^|\/)(?:account|member|members|user|users|auth|authentication)\/(?:login|sign-?in|sign-?up|register|join)(?:\/|\.|$)/i.test(decodedPath)) return true;
    // Worldwide commercial-item gate: a publisher, tour operator, news site or
    // merchant may use a category/listing page with a path that looks like an
    // individual product. A catalog is NOT a saleable item merely because the
    // URL is nested below /tour, /book or /news.
    const genericProviderCollection = /^(?:\/(?:[a-z]{2}(?:-[a-z]{2})?))?\/(?:tour|travel|trips?|vacations?|agency|services?|discover|magazine|blog)\/(?:books?|guides?|articles?|posts?|news|info|information|destinations?|catalog|categories?|search|lists?|index|packages?|offers?|promotions?|hotels?|tickets?|activities)(?:\/)?$/i.test(path) ||
      /^\/(?:news|press|blog|journal|editorial|articles?)(?:\/|$)/i.test(path) || /^\/media\/(?:news|press|articles?|blog|stories|events)(?:\/|$)/i.test(path);
    if (genericProviderCollection) return true;
    // Brand directories have IDs too (brand code, uid, etc.). These identify
    // a collection, not a SKU, even on view.php/detail routes.
    if (/(?:^|\/)(?:brands?|makers?|manufacturers?|vendors?|sellers?|stores?)\/(?:view|detail|list|index|products?|catalog)(?:[./_-]|$)/i.test(decodedPath)) return true;
    if (/(?:^|\/)(?:brand|maker|manufacturer|vendor|seller|store)[_-](?:view|detail|list|index)(?:[./_-]|$)/i.test(decodedPath)) return true;
    if (/(?:^|\/)(?:goods|products?|items?|prd)\/(?:list|search|catalog|category|categories|brand|brands|index|all|featured)(?:[./_-]|$)/i.test(decodedPath)) return true;
    if (/(?:^|\/)(?:brands?|makers?|manufacturers?|vendors?|sellers?)\/[^/]+\/?$/i.test(decodedPath)) return true;
    // Kayak/HotelsCombined-style KSP destination search is a collection of
    // offers, not a verified car or hotel inventory item. The numeric suffix
    // is a location code, not a purchasable product ID.
    if(/\/(?:car-rental|cars|car-hire|hotel-search)\/[^/?#]+\.\d+\.ksp\/?$/i.test(path))return true;
    const detailContext = productDetailPathHint(parsed.pathname);
    const queryProductId = Array.from(parsed.searchParams.entries()).some(([rawKey, rawValue]) => {
      const key = lower(rawKey);
      return !!text(rawValue) && (PRODUCT_ID_QUERY_KEYS.has(key) || (detailContext && CONTEXTUAL_PRODUCT_ID_QUERY_KEYS.has(key)));
    });
    const obviousListPath = /(?:goods_list|product_list|products_list|item_list|goods_brand_list|brand_list|goods_best_list|goods_search|goods_today|first_time|event_sale|planshop|exhibition|category|categories|catalog|collection|collections|search|best|event)(?:[._/\-]|$)/i.test(path);
    if (obviousListPath && (!queryProductId || !detailContext)) return true;
    if (/(?:^|[?&])(?:category|cate|search|keyword|exhibitionno|sno)=/i.test(query) && !queryProductId) return true;
    return false;
  } catch (_error) { return true; }
}

function travelInventoryTailIsSpecific(value) {
  const raw = lower(value).replace(/\.(?:html?|php|aspx?|jsp)$/i, "").replace(/^\/+|\/+$/g, "");
  if (!raw) return false;
  const segments = raw.split("/").filter(Boolean);
  if (!segments.length) return false;
  const tail = segments.join("-");

  // A travel provider/about page, destination guide or campaign landing page is
  // not inventory.  Do not infer a product merely from a long slug or a number.
  if (/^(?:about(?:-us)?|company|operator|agency|provider|partner|partners|contact|support|help|faq|home|main|index|overview|information|info)(?:-|$)/i.test(tail)) return false;
  if (/(?:^|-)(?:blog|news|article|guide|guides|destination|destinations|collection|collections|category|categories|search|listing|list|directory|deals?|offers?|promotions?|promo|campaigns?)(?:-|$)/i.test(tail)) return false;
  if (/^(?:spring|summer|autumn|fall|winter|season|seasonal)[-_]?(?:19|20)\d{2}$/i.test(tail)) return false;
  if (/^(?:page|p)[-_]?\d+$/i.test(tail) || /^\d+$/.test(tail)) return false;

  // Locale folders do not count as product evidence. At least one remaining
  // segment must carry an inventory/property/activity-specific slug.
  const meaningful = segments.filter((segment) => !/^[a-z]{2}(?:-[a-z]{2})?$/i.test(segment));
  return meaningful.length > 0 && meaningful.some((segment) => !/^(?:all|best|popular|featured|special|new|top)$/i.test(segment));
}

// A repository record can have a stable /items/{uuid} detail URL without
// being a saleable product. The commercial Books/ebooks case is deliberately
// not blocked merely by the /items path or the host's country/language.
function isNonCommercialReferenceUrl(value) {
  const safe = safeHttpsUrl(value);
  if (!safe) return false;
  try {
    const u = new URL(safe), host = u.hostname.toLowerCase().replace(/^www\./, ''), path = decodeURIComponent(u.pathname).toLowerCase();
    const repositoryHost = /(?:^|\.)(?:openknowledge\.fao\.org|knowledge\.un\.org|openknowledge\.worldbank\.org)$/.test(host) ||
      /(?:^|[.-])(?:repository|repositories|digitalcommons|openknowledge|dspace|researcharchive)(?:[.-]|$)/i.test(host);
    return repositoryHost && /^\/(?:items?|handle|record|records|bitstream|publications?|reports?|research|datasets?|articles?)(?:\/|$)/i.test(path);
  } catch (_error) { return false; }
}

function isSpecificProductUrl(value) {
  const url = canonicalProductUrl(value);
  if (!url || isNonCommercialReferenceUrl(url) || isTemplateOrPlaceholderUrl(url) || isStaticOrApiUrl(url) || isListOrCampaignUrl(url)) return false;
  if (productIdFromUrl(url)) return true;
  try {
    const path = lower(new URL(url).pathname);
    // Localized travel inventory often uses a numeric item ID; the inspected
    // page must still prove a real booking, so this is discovery-only.
    if(/\/(?:activit(?:y|ies)|attractions?|experiences?|tours?|tickets?|hotels?|rooms?|properties)\/\d{3,}(?:\/|$)/i.test(path))return true;
    // Travel inventory uses detail URL shapes that differ from retail goods.
    // The service-family path is necessary but not sufficient: generic provider,
    // guide, search, campaign, deal and year/page routes are explicitly rejected.
    const travel = path.match(/\/(?:hotels?|resorts?|rooms?|stays?|propert(?:y|ies)|activity|activities|attraction|attractions|experience|experiences|tour|tours|ticket|tickets|cruises?|packages?|car-rental|cars|golf-course|tee-time|ski-resort|spa|wellness|marina|boat-tour|yacht-charter|diving|surfing|rafting|restaurants?|dining|cafes?|bistro|menu|reservation)\/(.+)$/i);
    if (travel && travelInventoryTailIsSpecific(travel[1])) return true;
    const explicitTravelDetail = path.match(/\/(?:hotel-detail|hotel-information|property-detail|activity-detail|attraction-detail|tour-detail|ticket-detail|booking-detail|restaurant-detail|dining-detail)\/(.+)$/i);
    if (explicitTravelDetail && travelInventoryTailIsSpecific(explicitTravelDetail[1])) return true;
    if (/\.(?:php|html?|aspx?|jsp)$/i.test(path) && !/(?:goods_view|product_view|item_view|product_detail|goods_detail|shopdetail)/i.test(path)) return false;
    return /\/(?:dp\/prod|i\/item|goods\/view|product\/detail|products?\/[^/?#]{1,}|items?\/[^/?#]{1,}|detail\/[^/?#]{1,}|goods\/(?:view|detail)\/[^/?#]{1,}|prd\/[^/?#]{1,})/i.test(path);
  } catch (_error) { return false; }
}

function normalizeTitle(value) {
  return lower(value)
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, " ")
    .replace(/\[[^\]]{0,80}\]/g, " ")
    .replace(/\([^)]{0,80}\)/g, " ")
    .replace(/(?:lucky\s*\d+|주차\s*특가|온라인\s*단독|사은품\s*증정|포차코|본사\s*운영|한정\s*특가|특가|할인|이벤트)/gi, " ")
    .replace(/[^0-9a-z가-힣]+/g, "")
    .slice(0, 260);
}

function isGenericProductName(value) {
  const raw = text(value), normalized = normalizeTitle(raw);
  if (!raw || raw.length < 2 || !normalized) return true;
  if (raw.length > 220) return true;
  if (/(?:\br\.push\s*\(|\b(?:item|product|goods)\.[a-z_$][\w$]*|document\.|window\.|function\s*\(|=>|<\/?script\b|getCurrency\s*\()/i.test(raw)) return true;
  if (/^(?:keep\s+shopping|continue\s+shopping|shop\s+now|add\s+to\s+cart|product\s+information|쇼핑\s*계속|계속\s*쇼핑|買い物を続ける|继续购物|상품명\s*확인\s*중|상품\s*확인\s*중|대표\s*이미지|판매처에서\s*현재\s*가격\s*확인|현재\s*가격\s*확인|aside\s*menu|로고|검색|메뉴|홈|인스타그램|페이스북|유튜브|트위터|sns|instagram|facebook|youtube|twitter|logo|search|menu|home|\d+(?:[.,]\d+)?)$/i.test(raw.trim())) return true;
  if (/^(?:상품명\s*확인\s*중|상품|제품|상품목록|제품목록|제품별|브랜드별|카테고리|전체상품|전체보기|보기|상세|더보기|구매|결과|검색|검색결과|로그인|로그아웃|회원가입|마이페이지|장바구니|주문조회|상품\s*삭제|최근\s*검색어\s*전체삭제|전체삭제|품절|다른\s*기획전\s*보기|브랜드\s*사이트\s*목록\s*열기|사이트\s*목록\s*열기|업체\s*사이트\s*열기|공식\s*사이트\s*열기|원본\s*링크|shop|store|view|detail|list|result|results|login|logout|cart|search)$/i.test(raw)) return true;
  if (/^(?:new|best|sale|event|lucky\s*\d+|기획전|이벤트|추천상품|오늘의\s*딜|오늘만\s*특가|타임\s*딜|핫\s*딜)$/i.test(raw)) return true;
  if (/(?:사이트|브랜드|업체|공식몰).*(?:목록|열기|바로가기)$/i.test(raw)) return true;
  if (/(?:공식몰|브랜드몰|쇼핑몰|몰)\s*\|?.*(?:일상|행복|새로운|더\s*빛나게)|(?:일상|행복|새로운|더\s*빛나게).*(?:공식몰|브랜드몰|쇼핑몰)/i.test(raw)) return true;
  return false;
}


function normalizeFamilyTitle(value) {
  return normalizeTitle(value)
    .replace(/(?:\d+(?:[.,]\d+)?(?:ml|l|g|kg|mg|cm|mm|m|개|매|팩|입|병|봉|포|캔|세트|롤|겹|호|인치|oz|lb|pack|pcs|piece|set|roll)s?)/gi, "")
    .replace(/(?:\d+\s*[x×]\s*\d+)/gi, "")
    .replace(/(?:대용량|소용량|묶음|멀티팩|리필|본품|증정|선물세트|옵션|색상|컬러|사이즈|size|color|option|refill|bundle|multipack)/gi, "")
    .replace(/\d+/g, "")
    .slice(0, 220);
}

function imageFingerprint(value) {
  const url = canonicalProductUrl(value);
  if (!url) return "";
  try {
    const parsed = new URL(url);
    const base = decodeURIComponent((parsed.pathname.split("/").pop() || "").toLowerCase())
      .replace(/(?:_main|_thumb|thumbnail|large|small|resize|\b\d{2,4}x\d{2,4}\b)/g, "")
      .replace(/[^0-9a-z가-힣]+/g, "");
    return hostKey(url) + "|" + base.slice(0, 180);
  } catch (_error) { return ""; }
}

function supplierKey(rowInput) {
  const row = plain(rowInput);
  return hostKey(first(row.supplierSiteUrl, row.supplierOfficialUrl, row.productUrl, row.url)) || lower(first(row.supplierId, row.supplierName)).replace(/[^0-9a-z가-힣]+/g, "_").slice(0, 160);
}

function productIdentity(rowInput) {
  const row = plain(rowInput), url = canonicalProductUrl(first(row.productUrl, row.url));
  const supplier = supplierKey(row), explicit = first(row.productSku, row.productSKU, row.sku, row.productId, row.product_id), urlId = productIdFromUrl(url);
  const title = normalizeTitle(first(row.productName, row.title)), image = imageFingerprint(first(row.imageUrl, row.imageOriginalUrl));
  if (supplier && explicit) return supplier + "|id:explicit:" + lower(explicit);
  if (supplier && urlId) return supplier + "|id:" + urlId;
  if (supplier && url) return supplier + "|url:" + url;
  if (supplier && title && image) return supplier + "|fingerprint:" + sha256(title + "|" + image).slice(0, 28);
  return supplier + "|unresolved:" + sha256(JSON.stringify([title, image, url])).slice(0, 28);
}

function productFamilyKey(rowInput) {
  const row = plain(rowInput), supplier = supplierKey(row), rawTitle = first(row.productName, row.title);
  const title = isGenericProductName(rawTitle) ? "" : normalizeFamilyTitle(rawTitle);
  const productSpecificFallback = productIdFromUrl(first(row.productUrl, row.url)) || sha256(first(row.productUrl, row.url)).slice(0, 18);
  return supplier + "|family:" + (title || productSpecificFallback);
}

function displayFamilyKey(rowInput) {
  const row = plain(rowInput), rawTitle = first(row.productName, row.title);
  const title = isGenericProductName(rawTitle) ? "" : normalizeFamilyTitle(rawTitle);
  const productSpecificFallback = productIdFromUrl(first(row.productUrl, row.url)) || sha256(first(row.productUrl, row.url)).slice(0, 18);
  return "display-family:" + (title || productSpecificFallback);
}

function isTravelServiceText(value) {
  const hay = lower(value);
  if (!hay) return false;
  // Strong service/booking signals. Physical travel accessories and review
  // "experience packs" must not become Tour inventory merely by keyword.
  if (/(숙박|호텔|리조트|관광|투어|입장권|여행티켓|여행패키지|여행상품|항공권|렌터카|렌트카|교통패스|철도패스|관광버스|크루즈|페리|유람선|hotel|resort|tour\b|admission|travel\s*(?:ticket|package|booking)|flight\s*ticket|rental\s*car|rail\s*pass|transport\s*pass|cruise|ferry|booking)/i.test(hay)) return true;
  if (/(체험|experience|activity)/i.test(hay) && /(예약|티켓|입장권|프로그램|관광|투어|현지|지역|booking|ticket|admission|program|tour|local)/i.test(hay)) return true;
  if (/(여행|travel|trip)/i.test(hay) && /(예약|상품|패키지|일정|가이드|티켓|숙박|호텔|리조트|항공|교통|booking|package|itinerary|guide|ticket|hotel|resort|flight|transport)/i.test(hay)) return true;
  return false;
}

function tourRightProfile(rowInput) {
  const row = plain(rowInput), hay = lower([
    row.productName, row.title, row.priorityLabel, row.description, row.summary, row.productUrl, row.url
  ].map(text).join(" "));
  const misleadingAccessory = /(여행용\s*(?:티슈|물티슈|휴지|세면|파우치)|포켓물티슈|캠핑용?\s*(?:물티슈|휴지)|체험팩|travel\s*(?:size|tissue|wipe))/i.test(hay);
  const outdoorGear = !misleadingAccessory && /(등산|캠핑|백패킹|트레킹|하이킹|텐트|타프|침낭|코펠|버너|캠핑의자|캠핑테이블|등산스틱|아웃도어|낚시|차박|클라이밍|등산화|트레킹화|outdoor|camping|hiking|trekking|tent|sleeping bag|backpacking|fishing|climbing)/i.test(hay);
  const golfGear = !misleadingAccessory && /(골프|골프채|골프공|골프백|골프웨어|골프화|퍼터|드라이버|아이언|웨지|golf|putter|driver|iron set|golf ball|golf bag)/i.test(hay);
  const sportsGear = !misleadingAccessory && /(스포츠|운동용품|헬스용품|피트니스|축구용품|농구용품|야구용품|배구용품|탁구용품|자전거|사이클|러닝|조깅|테니스|배드민턴|수영|스키|스노보드|서핑|카약|요가용품|sports?\s*gear|sporting goods|fitness gear|bicycle|cycling|running|jogging|tennis|badminton|swimming|ski|snowboard|surf|kayak|yoga gear)/i.test(hay);
  const leisureService = !misleadingAccessory && /(골프장|티타임|스키장|스키패스|테마파크|놀이공원|워터파크|아쿠아리움|박물관|미술관|전망대|스파|웰니스|마리나|요트|보트투어|낚시체험|다이빙|서핑강습|래프팅|golf\s*course|tee\s*time|ski\s*resort|ski\s*pass|theme\s*park|amusement\s*park|water\s*park|aquarium|museum|gallery|observatory|spa|wellness|marina|yacht\s*charter|boat\s*tour|fishing\s*charter|diving|surf(?:ing)?\s*(?:lesson|school)|rafting)/i.test(hay);
  const travelService = !misleadingAccessory && (isTravelServiceText(hay) || leisureService);
  const packagedRetail = /(밀키트|냉동|즉석|가공식품|포장제품|배송상품|세트상품|meal\s*kit|frozen|packaged|grocery)/i.test(hay);
  const diningVenue = !misleadingAccessory && !packagedRetail && /(맛집|레스토랑|식당|음식점|다이닝|카페|뷔페|브런치|비스트로|그릴|스테이크하우스|펍|restaurant|dining|cafe|café|buffet|brunch|bistro|grill|steakhouse|pub)/i.test(hay);
  const diningAuxiliary = diningVenue && (/(예약|메뉴|코스|테이블|매장|영업시간|reservation|menu|course|table|opening hours)/i.test(hay) || /\/(?:restaurants?|dining|cafes?|bistro|menu|reservation)\//i.test(hay));
  const recreationProduct = outdoorGear || golfGear || sportsGear;
  return {
    eligible: travelService || recreationProduct || diningAuxiliary,
    service: travelService,
    recreationProduct,
    outdoorGear, golfGear, sportsGear, leisureService, diningAuxiliary,
    auxiliary: diningAuxiliary,
    misleadingAccessory
  };
}

function classifyCategory(rowInput) {
  const row = plain(rowInput);
  const productHay = lower([
    row.productName, row.title, row.priorityLabel, row.description, row.summary, row.productUrl
  ].map(text).join(" "));
  const supplierHay = lower([
    row.supplierName, row.supplierOfficialName, row.supplierDescription, row.officialDirectoryName
  ].map(text).join(" "));
  const combinedHay = productHay + " " + supplierHay;
  const scores = Object.fromEntries(CATEGORY_KEYS.map((key) => [key, 0]));
  const addProduct = (key, score, pattern) => { if (pattern.test(productHay)) scores[key] += score; };
  const addSupplier = (key, score, pattern) => { if (pattern.test(supplierHay)) scores[key] += score; };
  const addCombined = (key, score, pattern) => { if (pattern.test(combinedHay)) scores[key] += score; };

  addProduct("food_household_essentials", 80, /(화장지|두루마리|휴지|티슈|물티슈|키친타올|생리대|위생|세제|세정제|주방용품|생활용품|생필품|식료품|건강식품|가공식품|즉석식품|냉동식품|신선식품|수입식품|유기농식품|(?:^|[^가-힣])식품(?:[^가-힣]|$)|김치|장류|고추장|된장|쌈장|간장|젓갈|양념|소스|식초|식용유|쌀|잡곡|콩|참깨|들깨|고춧가루|마늘|양파|반찬|떡|한과|household|tissue|detergent|grocery|food)/i);
  addProduct("food_household_essentials", 35, /(미용티슈|각티슈|롤화장지|배변패드|발티슈|키친타월|키친타올|생리대|오버나이트)/i);
  addProduct("beauty_personal_care", 85, /(화장품|뷰티|스킨케어|세럼|앰플|에센스|토너|크림|로션(?!\s*\d*겹)|보습제|선크림|자외선차단|샴푸|린스|컨디셔너|트리트먼트|헤어팩|클렌징|클렌저|마스크팩|메이크업|파운데이션|쿠션|BB\s*크림|CC\s*크림|립스틱|립틴트|립밤|마스카라|아이라이너|아이브로우|아이섀도|블러셔|컨실러|페이스파우더|향수|미스트|네일|매니큐어|바디워시|헤어케어|바디케어|그루밍|전동면도기|고데기|헤어스타일러|미용기기|LED\s*마스크|갈바닉|피부마사지|두피관리|이어클리너|이어클렌저|personal care|beauty|cosmetic|skincare|serum|ampoule|essence|toner|moisturizer|cleanser|sunscreen|makeup|foundation|cushion|bb cream|cc cream|lipstick|lip tint|lip balm|mascara|eyeliner|eyebrow|eyeshadow|blush|concealer|face powder|perfume|fragrance|nail polish|manicure|shampoo|conditioner|treatment|body wash|hair care|body care|grooming|electric shaver|hair straightener|hair styler|beauty device|led mask|galvanic|facial massager|scalp care)/i);
  addProduct("fashion", 75, /(패션|의류|옷|신발|가방|주얼리|보석|반지|목걸이|귀걸이|시계|안경|등산복|등산화|아웃도어의류|fashion|apparel|jewelry|ring|watch|shoes|bag|outdoor wear)/i);
  addProduct("electronics_accessories", 80, /(전자|소형전자|스마트폰|휴대폰|태블릿|컴퓨터|노트북|모니터|스피커|블루투스\s*스피커|이어버드|블루투스\s*이어폰|이어폰|헤드폰|마이크|마이크로폰|USB|USB\s*허브|USB\s*메모리|플래시\s*드라이브|충전기|케이블|보조배터리|웹캠|도킹|카메라|어댑터|아답터|커넥터|리모컨|전원부|센서|컨트롤러|배터리|충전식|인버터|계측기|측정기|멀티미터|electronics|small electronics|smartphone|tablet|computer|laptop|monitor|speaker|bluetooth speaker|earbud|earphone|headphone|microphone|usb hub|flash drive|charger|cable|power bank|webcam|dock|docking|camera|adapter|connector|remote control|battery|inverter|multimeter)/i);
  addProduct("home_appliances_living", 75, /(가전|소형가전|전기포트|토스터|블렌더|믹서|커피메이커|커피머신|가습기|제습기|헤어드라이어|냉장고|세탁기|청소기|에어컨|공기청정기|가구|침구|조명|인테리어|온수매트|전기요|전기장판|카본매트|냉온수|난방|써큘레이터|선풍기|펫하우스|메밀베개|베개|매트커버|클린필터|에어펌프|수납장|테이블|의자|소파|책상|home appliance|small appliance|electric kettle|toaster|blender|mixer|coffee maker|coffee machine|humidifier|dehumidifier|hair dryer|furniture|living|vacuum|refrigerator|air purifier|heated mat|electric blanket|circulator|fan|table|chair|sofa|desk)/i);
  addProduct("baby_family_education", 75, /(유아|아기|어린이|키즈|학생|교육|학습|도서|문구|장난감|아기물티슈|유아용|보솜이|baby|kids|child|education|book|toy)/i);
  addProduct("agriculture_fishery_forestry", 85, /(버섯|표고|느타리|목이|송이|고사리|산채|임산물|밤|대추|호두|잣|꿀|약초|쌀|잡곡|콩|참깨|들깨|고춧가루|마늘|양파|과일|채소|농산물|한우|돼지고기|닭고기|계란|우유|축산물|수산물|건어물|김|미역|젓갈|전복|굴|새우|agriculture|fishery|forestry|farm|seafood)/i);
  if (isTravelServiceText(productHay)) scores.travel_local_services += 90;
  addCombined("local_products", 55, /(로컬푸드|지역특산|특산품|향토|산지직송|농장|어촌|산촌|local product|regional specialty|farm direct)/i);
  addSupplier("manufacturer_brands", 50, /(공식몰|본사|제조사|제조업체|생산자|manufacturer|official store|producer|brand)/i);
  addProduct("manufacturer_brands", 90, /(전동공구|공구세트|드릴|해머드릴|임팩트|그라인더|절단기|샌더|용접기|콤프레샤|에어공구|작업대|측정공구|수공구|톱날|비트세트|공업용|산업재|power tool|drill|grinder|welder|compressor|sander|impact driver)/i);
  addProduct("manufacturer_brands", 75, /(공구|산업용품|기계|부품|금속|철강|플라스틱|고무|목재|포장재|전기자재|전자부품|자동차부품|건축자재|설비|안전용품|industrial|machinery|machine|tool|component|parts|metal|steel|plastic|rubber|packaging|electrical|hardware)/i);
  const automotiveProductContext = /(자동차|차량|자동차용품|차량용품|카케어|세차|세차기|카샴푸|타이어|휠|블랙박스|대시캠|car\b|vehicle|automotive|car care|car wash|tire|wheel|dashcam)/i.test(productHay);
  const explicitCosmeticContext = /(화장품|뷰티|스킨케어|두피|헤어케어|바디케어|미용|cosmetic|beauty|skincare|scalp|hair care|body care|grooming)/i.test(productHay);
  if (automotiveProductContext && !explicitCosmeticContext) { scores.beauty_personal_care = 0; scores.manufacturer_brands += 70; }

  if (!Object.values(scores).some((score) => score > 0)) scores.manufacturer_brands = 15;
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return {
    primary: ranked[0][0],
    scores,
    tags: ranked.filter(([, score]) => score > 0).map(([key]) => key).slice(0, 5)
  };
}


// Hard semantic gate used by every automatic placement path.  Supplier names,
// old placements and section load are intentionally NOT classification evidence.
// If the product itself cannot be identified with enough confidence, AI leaves
// it unassigned instead of guessing a convenient section.
function strictPlacementFamily(rowInput) {
  const row = plain(rowInput);
  const hay = lower([
    row.productName, row.title, row.sourceTitle, row.priorityLabel,
    row.description, row.summary, row.productCategoryLabel
  ].map(text).join(" "));
  const tour = tourRightProfile(row);
  const premiumBrand = /(프리미엄|명품|럭셔리|고급|하이엔드|밍크|모피|디자이너|premium|luxury|high[- ]?end|mink|fur|designer|flagship)/i.test(hay);
  const trending = /(베스트(?:셀러)?|인기상품|인기\s*상품|판매\s*상위|핫딜|best\s*seller|most\s*popular|trending)/i.test(hay);

  if (tour.service === true || /(숙박|호텔|리조트|관광|투어|입장권|여행\s*티켓|여행\s*패키지|항공권|렌터카|교통패스|철도패스|크루즈|페리|예약\s*서비스|hotel|resort|tour\b|ticket|travel\s*(?:package|booking)|flight|rental\s*car|rail\s*pass|cruise|ferry|booking)/i.test(hay)) return { family:"travel_service", premiumBrand, trending, confidence:100 };
  if (tour.diningAuxiliary === true || /(레스토랑|맛집|카페|다이닝|식당\s*예약|restaurant|dining|cafe\s*reservation)/i.test(hay)) return { family:"local_dining", premiumBrand, trending, confidence:92 };

  if (/(반려동물|강아지|고양이|애견|애묘|반려견|반려묘|펫용품|완구|장난감|보드게임|퍼즐|취미용품|공예용품|모형\s*키트|pet\s*(?:supplies|food|clothes|clothing|toys?)|dog\s*(?:food|clothes|toys?)|cat\s*(?:food|litter|toys?)|\btoys?\b|board\s*game|puzzle|craft\s*kit|hobby\s*kit)/i.test([row.productName,row.title,row.sourceTitle].map(text).join(" "))) return { family:"other_goods", premiumBrand, trending, confidence:95 };
  if (/(?:신발장|shoe\s*(?:rack|cabinet))/i.test([row.productName,row.title].join(" "))) return { family:"furniture_living", premiumBrand, trending, confidence:98 };
  if (isFootwearOutdoor(row)) return { family:"footwear_outdoor", premiumBrand, trending, confidence:98 };

  // Specific merchant-product names must be understood even without generic category words.
  if (/(복사용지|프린터\s*용지|A[345]\s*용지|종이\s*리필|printer\s*paper|copy\s*paper)/i.test(hay)) return { family:"stationery",premiumBrand,trending,confidence:95 };
  if (/(한우|소고기\s*선물|홍삼|인삼|굴비|건어물|농산물|축산물|수산물|김치|된장|고추장|간장|식재료|ginseng|beef\s*gift|dried\s*fish)/i.test(hay)) return { family:"food",premiumBrand,trending,confidence:96 };
  if (/(핸드백|숄더백|크로스백|백팩|지갑|주얼리|보석|목걸이|귀걸이|반지|handbag|shoulder\s*bag|crossbody\s*bag|wallet|jewelry)/i.test(hay)) return { family:"fashion",premiumBrand,trending,confidence:95 };
  if (/(자동차|차량|자동차용품|차량용품|카케어|세차|세차기|카샴푸|타이어|휠|블랙박스|대시캠|차량청소|전기차|오토바이|모터사이클|car\b|vehicle|automotive|car\s*care|car\s*wash|tire|wheel|dashcam|motorcycle)/i.test(hay)) return { family:"automotive", premiumBrand, trending, confidence:98 };
  if (/(도서|책방|서점|전자책|웹툰|코믹|만화|출판|bookstore|ebook|webtoon|comic|publishing|\bbooks?\b)/i.test(hay)) return { family:"books", premiumBrand, trending, confidence:96 };

  // Beauty must be a real beauty/personal-care product.  Automotive shampoo is
  // already captured above and can therefore never fall into Beauty.
  if (/(화장품|뷰티|스킨케어|세럼|앰플|에센스|토너|페이스\s*크림|보습크림|로션|선크림|자외선차단|클렌징|클렌저|메이크업|파운데이션|쿠션|립스틱|립틴트|립밤|마스카라|아이라이너|아이브로우|아이섀도|블러셔|치크|프라이머|메이크업\s*실러|픽서|립글로스|하이라이터|컨실러|향수|마스크팩|바디워시|헤어케어|샴푸|컨디셔너|트리트먼트|네일|미용기기|beauty|cosmetic|skincare|serum|ampoule|toner|moisturizer|sunscreen|cleanser|makeup|foundation|lipstick|perfume|shampoo|conditioner|body\s*wash|beauty\s*device)/i.test(hay)) return { family:"beauty", premiumBrand, trending, confidence:96 };

  if (/(패션|의류|옷|자켓|재킷|코트|셔츠|블라우스|원피스|팬츠|청바지|정장|캐주얼|빈티지|스니커즈|신발|가방|주얼리|보석|반지|목걸이|귀걸이|시계|등산복|아웃도어\s*의류|fashion|apparel|clothing|jacket|coat|shirt|blouse|dress|pants|jeans|suit|casual|vintage|sneaker|shoes|bag|jewelry|outdoor\s*wear|hiking\s*wear)/i.test(hay)) return { family:"fashion", premiumBrand, trending, confidence:95 };

  // Specific appliance/electronics nouns outrank food words such as "coffee".
  if (/(소형가전|전기장판|전기매트|온열매트|전기요|전기이불|이어폰|이어버드|헤드폰|스피커|태블릿|웹캠|카메라|캠코더|짐벌|마이크|스마트워치|프로젝터|선풍기|손선풍기|써큘레이터|가습기|제습기|공기청정기|청소기|전기포트|토스터|블렌더|믹서|커피머신|커피메이커|충전기|보조배터리|키보드|무선\s*키보드|마우스|프린터|노트북\s*거치대|태블릿\s*받침대|거치대|휴대용\s*선풍기|keyboard|mouse|printer|tablet\s*stand|laptop\s*stand|USB\s*(?:허브|메모리|케이블|어댑터)|블루투스|small\s*appliance|electric\s*(?:blanket|mat)|heated\s*(?:blanket|mat)|earbud|earphone|headphone|speaker|tablet|webcam|camera|camcorder|gimbal|microphone|smartwatch|projector|fan|handheld\s*fan|circulator|humidifier|dehumidifier|air\s*purifier|vacuum|electric\s*kettle|toaster|blender|mixer|coffee\s*(?:machine|maker)|charger|power\s*bank|usb\s*(?:hub|drive|cable|adapter)|bluetooth)/i.test(hay)) return { family:"small_appliance", premiumBrand, trending, confidence:96 };

  if (/(주방용품|조리도구|프라이팬|후라이팬|냄비|칼세트|도마|식기|그릇|접시|커피잔|찻잔|머그잔|컵|텀블러|밀폐용기|키친툴|kitchenware|cookware|frying\s*pan|pan\b|pot\b|knife\s*set|cutting\s*board|tableware|dishware|plate|cup|tumbler|food\s*container)/i.test(hay)) return { family:"kitchenware", premiumBrand, trending, confidence:94 };

  if (/(가구|소파|의자|테이블|책상|수납장|침대|매트리스|침구|조명|인테리어|리빙가구|furniture|sofa|chair|table|desk|cabinet|bed|mattress|bedding|lighting|interior)/i.test(hay)) return { family:"furniture_living", premiumBrand, trending, confidence:94 };

  if (/(아웃도어|등산|트레킹|캠핑|골프|스포츠용품|텐트|타프|침낭|코펠|버너|캠핑의자|캠핑테이블|등산스틱|낚시|클라이밍|outdoor|hiking|trekking|camping|golf|sports\s*gear|tent|sleeping\s*bag|fishing|climbing)/i.test(hay)) return { family:"outdoor", premiumBrand, trending, confidence:94 };

  if (/(식품|식료품|식재료|농산물|수산물|축산물|건강식품|가공식품|즉석식품|간편식|음료|과자|커피|차\b|김치|장류|고추장|된장|간장|젓갈|양념|소스|식용유|쌀|잡곡|콩|과일|채소|육류|해산물|food|grocery|ingredient|produce|seafood|beverage|snack|coffee|tea\b|sauce|rice|grain|fruit|vegetable|meat)/i.test(hay)) return { family:"food", premiumBrand, trending, confidence:94 };

  if (/(생필품|생활필수|생활용품|화장지|두루마리|휴지|티슈|물티슈|생리대|기저귀|배변패드|세제|세정제|청소용품|위생용품|주방용품|욕실용품|수납용품|household|essential|tissue|wipe|diaper|detergent|cleaning|hygiene|kitchen\s*ware|bathroom|storage)/i.test(hay)) return { family:"household", premiumBrand, trending, confidence:94 };

  if (/(지식|교육|학습|강의|자격증|건강관리|헬스|피트니스|영양제|비타민|웰니스|knowledge|education|learning|course|fitness|supplement|vitamin|wellness)/i.test(hay)) return { family:"health_knowledge", premiumBrand, trending, confidence:90 };

  if (/(전동공구|공구세트|드릴|해머드릴|임팩트|그라인더|절단기|샌더|용접기|콤프레샤|에어공구|산업재|공업용|power\s*tool|drill|grinder|welder|compressor|industrial)/i.test(hay)) return { family:"industrial", premiumBrand, trending, confidence:90 };

  if (/(문구|문구류|필기구|복사용지|프린터\s*용지|A4\s*용지|노트|수첩|볼펜|연필|샤프|파일|바인더|스테이플러|사무용품|stationery|notebook|pen\b|pencil|binder|stapler|office\s*supplies)/i.test(hay)) return { family:"stationery", premiumBrand, trending, confidence:92 };
  if (/(생활잡화|일상잡화|잡화|가정용\s*잡화|휴대용\s*잡화|daily\s*goods|everyday\s*goods|general\s*goods|household\s*accessory)/i.test(hay)) return { family:"misc", premiumBrand, trending, confidence:82 };
  return { family:"unknown", premiumBrand, trending, confidence:0 };
}

function strictPlacementSectionKeys(rowInput) {
  const profile = strictPlacementFamily(rowInput), keys = [];
  const add = (key) => { if (!keys.includes(key)) keys.push(key); };
  switch (profile.family) {
    case "travel_service": add("tour|tour"); break;
    case "local_dining": add("social|rightPanel"); add("tour|tour"); break;
    case "automotive": add("home|home_right_middle"); add("distribution|distribution-misc"); if (profile.premiumBrand) add("distribution|distribution-right"); break;
    case "books": add("home|home_right_bottom"); break;
    case "beauty":
      add("home|home_1"); add("distribution|distribution-sponsor"); add("distribution|distribution-recommend");
      if (profile.trending) add("distribution|distribution-trending"); break;
    case "footwear_outdoor":
      add("home|home_7"); add("distribution|distribution-footwear"); add("distribution|distribution-recommend");
      if (profile.trending) add("distribution|distribution-trending");
      if (profile.premiumBrand) add("distribution|distribution-right");
      add("home|home_right_middle"); break;
    case "fashion":
      add("home|home_2"); add("distribution|distribution-special"); add("distribution|distribution-recommend");
      if (/(가방|핸드백|백팩|지갑|장신구|액세서리|악세사리|주얼리|보석|목걸이|귀걸이|반지|핸드백|handbag|bag\b|wallet|jewelry|accessor)/i.test([rowInput.productName,rowInput.title].join(" "))) add("home|home_1");
      if (profile.trending) add("distribution|distribution-trending"); break;
    case "small_appliance":
      add("home|home_3"); add("distribution|distribution-new"); add("distribution|distribution-recommend"); add("social|rightPanel");
      if (profile.trending) add("distribution|distribution-trending"); break;
    case "kitchenware": add("home|home_5"); add("distribution|distribution-others"); add("network|network-right"); break;
    case "furniture_living": add("home|home_5"); add("home|home_right_bottom"); add("distribution|distribution-others"); if (profile.premiumBrand) add("distribution|distribution-right"); break;
    case "outdoor": add("home|home_right_middle"); add("distribution|distribution-footwear"); if (profile.premiumBrand) add("distribution|distribution-right"); break;
    case "food": add("home|home_4"); add("distribution|distribution-extra"); add("network|network-right"); break;
    case "household": add("home|home_6"); add("home|home_5"); add("distribution|distribution-others"); add("network|network-right"); break;
    case "health_knowledge": add("home|home_right_top"); break;
    case "industrial": if (profile.premiumBrand) add("distribution|distribution-right"); break;
    case "stationery": add("home|home_3"); add("distribution|distribution-misc"); break;
    case "other_goods": add("distribution|distribution-misc"); break;
    case "misc": add("home|home_6"); add("distribution|distribution-misc"); break;
    default: break;
  }
  // Network Hub right rail is a market/popularity showcase, not a product-category bucket.
  // Only products with an explicit popularity signal may join it; Tour services remain Tour-only.
  if (profile.trending && !["travel_service","books","unknown"].includes(profile.family)) add("network|network-right");
  return { family:profile.family, confidence:profile.confidence, premiumBrand:profile.premiumBrand, trending:profile.trending, keys };
}

function metricContainers(rowInput) {
  const row = plain(rowInput);
  return [
    row,
    plain(row.revenue),
    plain(row.affiliate),
    plain(row.affiliateSettlement),
    plain(row.outboundReferral),
    plain(row.sponsor),
    plain(row.analytics),
    plain(row.marketMetrics),
    plain(row.performance),
    plain(row.signals),
    plain(row.evidence),
    plain(row.satisfaction),
    plain(plain(row.satisfaction).delivery),
    plain(plain(row.satisfaction).quality),
    plain(plain(row.satisfaction).support),
    plain(row.shipping),
    plain(row.delivery),
    plain(row.quality),
    plain(row.commerce),
    plain(plain(row.commerceCandidate).revenue),
    plain(plain(row.candidateSelection).revenue)
  ];
}

function firstMetric(rowInput, namesInput, fallback) {
  const names = array(namesInput);
  for (const container of metricContainers(rowInput)) {
    for (const name of names) {
      if (!Object.prototype.hasOwnProperty.call(container, name)) continue;
      const value = finiteNumber(container[name], NaN);
      if (Number.isFinite(value)) return value;
    }
  }
  return fallback;
}

function anyEvidenceFlag(rowInput, namesInput) {
  const names = array(namesInput);
  for (const container of metricContainers(rowInput)) {
    for (const name of names) {
      if (bool(container[name])) return true;
    }
  }
  return false;
}

function explicitRevenue(rowInput) {
  const row = plain(rowInput), affiliate = plain(row.affiliate), outbound = plain(row.outboundReferral), sponsor = plain(row.sponsor), revenue = plain(row.revenue), settlement = plain(row.affiliateSettlement), settlementStage = lower(settlement.stage);
  const nestedCandidateRevenue = plain(plain(row.commerceCandidate).revenue), nestedSelectionRevenue = plain(plain(row.candidateSelection).revenue);
  const route = Object.assign({}, nestedCandidateRevenue, nestedSelectionRevenue, revenue);
  const revenueTypeRaw = lower(first(route.type, route.revenueType, affiliate.type, outbound.type, sponsor.type));
  const allowedRevenueTypes = new Set(["advertising","affiliate","brokerage","external_referral","lead","manual_affiliate","referral","sponsor"]);
  const payoutBasisVerified = anyEvidenceFlag(row, ["payoutBasisVerified","payout_basis_verified","settlementVerified","settlementModeVerified"]);
  const disclosureReady = anyEvidenceFlag(row, ["disclosureReady","disclosureApproved","sponsorDisclosure","sponsorDisclosureApproved"]);
  const counterparty = first(settlement.counterparty, settlement.providerName, route.counterparty, route.providerName, affiliate.providerName, outbound.providerName, sponsor.counterparty);
  const contractId = first(settlement.contractId, settlement.programId, route.contractId, route.programId, affiliate.contractId, affiliate.programId, outbound.contractId, sponsor.contractId);
  const settlementMode = lower(first(settlement.settlementMode, route.settlementMode, route.payoutBasis, route.payoutType, affiliate.settlementMode, outbound.settlementMode, sponsor.settlementMode));
  const settlementTrackingUrl = safeHttpsUrl(first(settlement.trackingUrl, settlement.destinationUrl));
  const settlementBaseReady = settlement.settlementReady === true && settlement.payoutBasisVerified === true && settlement.trackingVerified === true && settlement.officialDestination === true && !!settlementTrackingUrl && !!counterparty && !!settlementMode;
  const affiliateReady = (affiliate.approved === true && lower(affiliate.status) === "approved" && !!safeHttpsUrl(first(affiliate.trackingUrl, row.affiliateOutboundUrl))) || (["online_affiliate_active","formal_partner"].includes(settlementStage) && settlementBaseReady && !!contractId);
  const referralReady = (outbound.approved === true && outbound.operatorApproved === true && outbound.officialDestination === true && !!safeHttpsUrl(first(outbound.destinationUrl, row.externalOutboundUrl))) || (settlementStage === "referral_verified" && settlementBaseReady);
  const sponsorReady = sponsor.approved === true && sponsor.contractVerified === true && !!first(sponsor.contractId, route.contractId);
  const directPayable = (settlementStage === "formal_partner" && settlementBaseReady && settlement.contractVerified === true && !!contractId) || route.payable === true || (
    allowedRevenueTypes.has(revenueTypeRaw) && revenueTypeRaw !== "external_referral" &&
    lower(first(route.status, route.approvalState)) === "approved" && !!contractId && !!counterparty &&
    disclosureReady && payoutBasisVerified
  );
  const contractReady = affiliateReady || referralReady || sponsorReady || directPayable;
  const monetization = plain(row.monetization), impression = plain(monetization.impression), monetizationProvider = lower(first(impression.provider, monetization.provider, monetization.network));
  const passiveTrafficMonetization = (monetization.enabled === true || impression.enabled === true) && ["adsense","ad_manager","display_ads","impression_ads","cpm"].includes(monetizationProvider);
  const trafficOnly = route.monetizationState === "traffic_value_only_review" || (revenueTypeRaw === "external_referral" && !directPayable) || passiveTrafficMonetization;
  if (passiveTrafficMonetization && !route.monetizationState) route.monetizationState = "traffic_value_only_review";
  const revenueType = sponsorReady ? "sponsor" : affiliateReady ? "affiliate" : referralReady ? "external_referral" : (allowedRevenueTypes.has(revenueTypeRaw) ? revenueTypeRaw : "commercial_candidate");

  const metricsVerified = anyEvidenceFlag(row, ["serverVerified","metricsVerified","revenueMetricsVerified","marketMetricsVerified","verifiedByServer"]);
  const commissionRate = ratio01(firstMetric(row, ["commissionRate","commission_rate","commissionPercent","commissionPct"], NaN), NaN);
  const payoutPerTransaction = firstMetric(row, ["payoutPerTransaction","payout_per_transaction","commissionAmount","commission_amount","feePerOrder","fee_per_order","leadFee","cpaAmount"], NaN);
  const expectedTransactions = firstMetric(row, ["verifiedExpectedTransactions","expectedTransactions","expected_transactions","expectedOrders","expected_orders","monthlyOrders","monthly_orders"], NaN);
  const expectedConversionRate = ratio01(firstMetric(row, ["verifiedExpectedConversionRate","expectedConversionRate","expected_conversion_rate","conversionRate","conversion_rate"], NaN), NaN);
  const expectedNetRevenue = firstMetric(row, ["verifiedExpectedNetRevenue","expectedNetRevenue","expected_net_revenue","monthlyExpectedNetRevenue","monthly_expected_net_revenue"], NaN);
  const verifiedImpressions = firstMetric(row, ["verifiedImpressions","serverVerifiedImpressions"], NaN);
  const verifiedClicks = firstMetric(row, ["verifiedOutboundClicks","serverVerifiedOutboundClicks","verifiedClicks"], NaN);
  const verifiedConversions = firstMetric(row, ["verifiedConversions","serverVerifiedConversions","verifiedOrders"], NaN);

  return {
    contractReady,
    directPayable,
    sponsorReady,
    affiliateReady,
    referralReady,
    trafficOnly,
    affiliateSettlementStage: settlementStage || "connection_required",
    affiliateSettlementReady: settlementBaseReady,
    revenueType,
    contractId: contractId || null,
    counterparty: counterparty || null,
    settlementMode: settlementMode || null,
    payoutBasisVerified,
    disclosureReady,
    metricsVerified,
    commissionRate: Number.isFinite(commissionRate) ? commissionRate : null,
    payoutPerTransaction: Number.isFinite(payoutPerTransaction) && payoutPerTransaction >= 0 ? payoutPerTransaction : null,
    expectedTransactions: Number.isFinite(expectedTransactions) && expectedTransactions >= 0 ? expectedTransactions : null,
    expectedConversionRate: Number.isFinite(expectedConversionRate) ? expectedConversionRate : null,
    expectedNetRevenue: Number.isFinite(expectedNetRevenue) && expectedNetRevenue >= 0 ? expectedNetRevenue : null,
    verifiedImpressions: Number.isFinite(verifiedImpressions) && verifiedImpressions >= 0 ? verifiedImpressions : null,
    verifiedClicks: Number.isFinite(verifiedClicks) && verifiedClicks >= 0 ? verifiedClicks : null,
    verifiedConversions: Number.isFinite(verifiedConversions) && verifiedConversions >= 0 ? verifiedConversions : null,
    monetizationState: settlementStage === "formal_partner" && contractReady ? "formal_partner_active" : settlementStage === "online_affiliate_active" && contractReady ? "online_affiliate_active" : settlementStage === "referral_verified" && contractReady ? "referral_revenue_verified" : contractReady ? "approved_contract" : (trafficOnly ? "traffic_value_only_review" : "affiliate_connection_required")
  };
}

function portfolioContext(rowsInput, contextInput) {
  const context = Object.assign({}, plain(contextInput));
  const buckets = {};
  for (const row of array(rowsInput)) {
    const price = finiteNumber(row && row.price, NaN), currency = upper(first(row && row.priceCurrency, "UNKNOWN"));
    if (!Number.isFinite(price) || price <= 0) continue;
    const category = classifyCategory(row).primary, key = category + "|" + currency;
    if (!buckets[key]) buckets[key] = [];
    buckets[key].push(price);
  }
  context.priceBenchmarks = Object.fromEntries(Object.entries(buckets).map(([key, values]) => [key, median(values)]));
  context.valueWeights = VALUE_WEIGHTS;
  return context;
}

function upper(value) { return text(value).toUpperCase(); }

function supplierAssessment(rowInput) {
  const row = plain(rowInput), decision = lower(first(row.supplierDecision, row.supplierStatus));
  const evidenceReady = row.supplierEvidenceReady === true;
  const approvalReady = row.supplierApprovalReady === true;
  const trustScore = Math.round(clamp(first(row.supplierTrustScore, row.trustScore), 0, 100, 0));
  const satisfaction = plain(row.satisfaction), delivery = plain(satisfaction.delivery), quality = plain(satisfaction.quality);
  const reliabilityEvidence = anyEvidenceFlag(row, ["supplierReliabilityVerified","satisfactionVerified","deliveryMetricsVerified","shippingMetricsVerified","qualityMetricsVerified","defectMetricsVerified"]);
  const onTimeRate = ratio01(first(delivery.onTimeRate, delivery.on_time_rate, row.onTimeDeliveryRate, row.on_time_delivery_rate, row.shippingOnTimeRate), NaN);
  const defectRate = ratio01(first(quality.defectRate, quality.defect_rate, row.defectRate, row.defect_rate, row.productDefectRate), NaN);
  const returnRate = ratio01(first(plain(row.commerce).refundRate, plain(row.commerce).returnRate, row.returnRate, row.return_rate), NaN);
  let operationalQualityScore = 50;
  if (reliabilityEvidence) {
    const deliveryScore = Number.isFinite(onTimeRate) ? onTimeRate * 100 : 50;
    const defectScore = Number.isFinite(defectRate) ? (1 - defectRate) * 100 : 50;
    const returnScore = Number.isFinite(returnRate) ? (1 - returnRate) * 100 : 50;
    operationalQualityScore = Math.round(clamp(deliveryScore * 0.45 + defectScore * 0.40 + returnScore * 0.15, 0, 100, 0));
  }
  const blockers = [], concerns = [];
  if (!evidenceReady) blockers.push("supplier_evidence_not_ready");
  if (["reject", "exclude", "suppressed", "blocked", "blacklisted", "permanent_excluded", "fraud"].includes(decision)) blockers.push("supplier_rejected_or_excluded");
  if (!approvalReady) concerns.push("supplier_approval_pending");
  if (trustScore < 82) concerns.push("supplier_trust_below_public_threshold");
  if (reliabilityEvidence && Number.isFinite(defectRate) && defectRate > 0.12) blockers.push("verified_defect_rate_too_high");
  else if (reliabilityEvidence && Number.isFinite(defectRate) && defectRate > 0.05) concerns.push("verified_defect_rate_elevated");
  if (reliabilityEvidence && Number.isFinite(onTimeRate) && onTimeRate < 0.65) blockers.push("verified_delivery_reliability_too_low");
  else if (reliabilityEvidence && Number.isFinite(onTimeRate) && onTimeRate < 0.85) concerns.push("verified_delivery_reliability_below_target");
  if (reliabilityEvidence && Number.isFinite(returnRate) && returnRate > 0.20) concerns.push("verified_return_rate_elevated");
  return {
    reviewEligible: blockers.length === 0,
    evidenceReady,
    approvalReady,
    trustScore,
    decision: decision || "unresolved",
    reliabilityEvidence,
    onTimeRate: Number.isFinite(onTimeRate) ? onTimeRate : null,
    defectRate: Number.isFinite(defectRate) ? defectRate : null,
    returnRate: Number.isFinite(returnRate) ? returnRate : null,
    operationalQualityScore,
    blockers: Array.from(new Set(blockers)),
    concerns: Array.from(new Set(concerns)),
    publicTrustThreshold: 82
  };
}

function riskAssessment(rowInput) {
  const row = plain(rowInput), url = canonicalProductUrl(first(row.productUrl, row.url)), image = safeProductImageUrl(first(row.imageUrl, row.imageOriginalUrl));
  const name = first(row.productName, row.title), blockers = [], concerns = [];
  CommerceHardRisk.collect(row).forEach(reason => blockers.push("confirmed_commerce_danger:" + reason));
  const specificUrl = isSpecificProductUrl(url), genericName = isGenericProductName(name), sameSupplier = row.sameSupplierSite !== false && (!row.supplierSiteUrl || sameSite(row.supplierSiteUrl, url));
  const inspected = row.inspectionComplete === true, live = row.productPageLive !== false, ready = text(row.researchStatus) === "ready_for_admin_review";
  const productEvidence = row.jsonLdProduct === true || row.offerPresent === true || !!productIdFromUrl(url);
  const availability = lower(row.availability), explicitlyUnavailable = /outofstock|soldout|discontinued|preorderended/.test(availability);

  if (!url) blockers.push("missing_https_product_url");
  else if (!specificUrl) blockers.push("not_specific_product_page");
  if (!image) blockers.push("missing_https_product_image");
  if (genericName) blockers.push("generic_or_unresolved_product_name");
  if (!inspected) blockers.push("inspection_incomplete");
  if (!live) blockers.push("product_page_unavailable");
  if (!sameSupplier) blockers.push("supplier_site_mismatch");
  if (!ready) blockers.push("not_ready_for_admin_review");
  if (!productEvidence) blockers.push("product_evidence_insufficient");
  if (isTemplateOrPlaceholderUrl(url)) blockers.push("template_or_placeholder_url");
  if (isStaticOrApiUrl(url)) blockers.push("api_or_static_resource");
  if (isListOrCampaignUrl(url)) blockers.push("list_or_campaign_page");
  if (explicitlyUnavailable) blockers.push("explicitly_unavailable");
  if (!row.offerPresent) concerns.push("offer_not_confirmed");
  if (!text(row.price)) concerns.push("price_not_confirmed");
  if (!availability) concerns.push("availability_not_confirmed");
  const reliability = supplierAssessment(row);
  if (reliability.reliabilityEvidence === true) {
    if (Number.isFinite(reliability.defectRate) && reliability.defectRate > 0.12) blockers.push("verified_defect_rate_too_high");
    else if (Number.isFinite(reliability.defectRate) && reliability.defectRate > 0.05) concerns.push("verified_defect_rate_elevated");
    if (Number.isFinite(reliability.onTimeRate) && reliability.onTimeRate < 0.65) blockers.push("verified_delivery_reliability_too_low");
    else if (Number.isFinite(reliability.onTimeRate) && reliability.onTimeRate < 0.85) concerns.push("verified_delivery_reliability_below_target");
  }

  const operationalAdjustment = reliability.reliabilityEvidence === true ? (Number(reliability.operationalQualityScore || 50) - 50) * 0.20 : 0;
  const quality = Math.round(clamp(
    (specificUrl ? 18 : 0) + (image ? 14 : 0) + (!genericName ? 12 : 0) + (inspected ? 14 : 0) +
    (live ? 10 : 0) + (sameSupplier ? 10 : 0) + (row.jsonLdProduct === true ? 10 : 0) +
    (row.offerPresent === true ? 7 : 0) + (text(row.price) ? 3 : 0) + (availability ? 2 : 0) + operationalAdjustment,
    0, 100, 0
  ));
  const gatePassed = blockers.length === 0;
  return {
    gatePassed,
    qualityScore: quality,
    riskLevel: gatePassed ? (concerns.length <= 1 ? "low" : "controlled") : "hold",
    blockers: Array.from(new Set(blockers)),
    concerns: Array.from(new Set(concerns)),
    specificProductUrl: specificUrl,
    supplierSiteMatched: sameSupplier,
    explicitUnavailable: explicitlyUnavailable,
    operationalQualityVerified: reliability.reliabilityEvidence === true,
    onTimeRate: reliability.onTimeRate,
    defectRate: reliability.defectRate,
    returnRate: reliability.returnRate,
    operationalQualityScore: reliability.operationalQualityScore
  };
}

function commercialAssessment(rowInput, category, risk, contextInput) {
  const row = plain(rowInput), context = plain(contextInput), weights = plain(context.categoryWeights), revenue = explicitRevenue(row);
  const weight = Math.round(clamp(weights[category.primary], -20, 20, 0));
  const name = lower(first(row.productName, row.title)), availability = lower(row.availability), price = finiteNumber(row.price, NaN);
  const promotional = /(한정|특가|할인|세트|증정|신제품|신상|season|limited|sale|bundle|gift|new)/i.test(name);
  const visual = !!safeProductImageUrl(first(row.imageUrl, row.imageOriginalUrl)) && (!!safeHttpsUrl(first(row.videoUrl, row.videoContentUrl, row.videoEmbedUrl)) || category.primary === "fashion" || category.primary === "beauty_personal_care");
  const inStock = /instock|in stock|available/.test(availability);
  const marketReadinessScore = Math.round(clamp(
    (row.offerPresent === true ? 25 : 0) + (Number.isFinite(price) && price > 0 ? 18 : 0) +
    (inStock ? 24 : 0) + (safeProductImageUrl(first(row.imageUrl, row.imageOriginalUrl)) ? 12 : 0) +
    (row.productPageLive !== false ? 10 : 0) + (row.inspectionComplete === true ? 11 : 0),
    0, 100, 0
  ));
  const sourcePotential = revenue.contractReady ? 90 : (revenue.trafficOnly ? 36 : 24);
  let score = Math.round(clamp(
    risk.qualityScore * 0.34 + marketReadinessScore * 0.28 + sourcePotential * 0.18 +
    (promotional ? 4 : 0) + (visual ? 4 : 0) + weight * 0.6 +
    (row.supplierEvidenceReady === true ? 4 : 0) + (row.supplierApprovalReady === true ? 8 : 0),
    0, 100, 0
  ));
  if (!risk.gatePassed) score = Math.min(score, 39);
  return {
    potentialScore: score,
    marketSignalWeight: weight,
    marketReadinessScore,
    monetizationState: revenue.monetizationState,
    revenueType: revenue.revenueType,
    contractReady: revenue.contractReady,
    sponsorReady: revenue.sponsorReady,
    revenueEvidence: revenue,
    promotional,
    visual,
    inStock,
    rankingEligible: risk.gatePassed,
    revenueRule: "commercial_potential_only_after_risk_gate; public_release_requires_verified_payable_right"
  };
}

function audienceValueAssessment(rowInput, category, risk, commercial, contextInput) {
  const row = plain(rowInput), context = plain(contextInput), priors = plain(CATEGORY_VALUE_PRIORS[category.primary]);
  const hay = lower([row.productName, row.title, row.description, row.summary, row.priorityLabel, row.badge, row.badges].map(text).join(" "));
  const revenue = plain(commercial.revenueEvidence);
  let essentiality = Number(priors.essentiality || 45), broadAppeal = Number(priors.broadAppeal || 50), repeatPurchase = Number(priors.repeatPurchase || 35);

  if (/(화장지|휴지|티슈|물티슈|세제|비누|치약|샴푸|식품|쌀|잡곡|채소|과일|고기|생리대|위생|기저귀|cleaner|detergent|grocery|food|hygiene)/i.test(hay)) {
    essentiality = Math.max(essentiality, 90); broadAppeal = Math.max(broadAppeal, 82); repeatPurchase = Math.max(repeatPurchase, 86);
  }
  if (/(충전기|케이블|보조배터리|이어폰|이어버드|헤드폰|스피커|블루투스|마이크|태블릿|USB|웹캠|전구|조명|청소기|소형가전|전기포트|가습기|제습기|charger|cable|power bank|earphone|earbud|headphone|speaker|bluetooth|microphone|tablet|usb|webcam|lamp|vacuum|small appliance|electric kettle|humidifier|dehumidifier)/i.test(hay)) {
    essentiality = Math.max(essentiality, 72); broadAppeal = Math.max(broadAppeal, 76);
  }
  if (/(가구|침대|소파|냉장고|세탁기|에어컨|대형가전|furniture|sofa|refrigerator|washer|air conditioner)/i.test(hay)) repeatPurchase = Math.min(repeatPurchase, 18);

  let narrowDemandPenalty = 0;
  if (/(as\s*전용|a\/s\s*전용|전용\s*부품|교체용\s*부품|수리용|어댑터만|커넥터만|리모컨만|필터만|부속품|replacement\s*part|spare\s*part|service\s*part)/i.test(hay)) narrowDemandPenalty += 34;
  if (/(한정판|수집용|컬렉터|명품|초고가|limited edition|collector|luxury)/i.test(hay)) narrowDemandPenalty += 12;
  if (/(품절|판매중지|단종|sold out|discontinued)/i.test(hay)) narrowDemandPenalty += 45;

  const verifiedDemandEvidence = anyEvidenceFlag(row, ["trendEvidence","marketDemandEvidence","verifiedDemandEvidence","serverVerifiedDemand","demandVerified"]);
  const officialDemandWording = row.productPageLive !== false && /(베스트(?:셀러)?|인기상품|판매\s*상위|재구매|best\s*seller|most\s*popular|repeat\s*purchase)/i.test(hay);
  let demandEvidenceScore = verifiedDemandEvidence ? 86 : (officialDemandWording ? 58 : 22);
  if (Number(revenue.verifiedImpressions || 0) >= 100) demandEvidenceScore = Math.max(demandEvidenceScore, Math.min(100, 55 + logScore(revenue.verifiedImpressions, 1000000) * 0.45));
  if (Number(revenue.verifiedClicks || 0) >= 10) demandEvidenceScore = Math.max(demandEvidenceScore, Math.min(100, 60 + logScore(revenue.verifiedClicks, 100000) * 0.4));

  const currency = upper(first(row.priceCurrency, "UNKNOWN")), benchmarkKey = category.primary + "|" + currency;
  const benchmark = finiteNumber(plain(context.priceBenchmarks)[benchmarkKey], 0), price = finiteNumber(row.price, NaN);
  let affordabilityScore = Number.isFinite(price) && price > 0 ? 50 : 15;
  if (benchmark > 0 && Number.isFinite(price) && price > 0) {
    const ratio = price / benchmark;
    affordabilityScore = ratio <= 1 ? 62 + Math.min(28, (1 - ratio) * 28) : 62 - Math.min(42, Math.log2(ratio) * 18);
  }
  if (anyEvidenceFlag(row, ["affordabilityEvidence","priceCompetitivenessVerified","valueForMoneyEvidence"])) affordabilityScore = Math.max(affordabilityScore, 78);
  affordabilityScore = Math.round(clamp(affordabilityScore, 0, 100, 0));

  const marketReadiness = Number(commercial.marketReadinessScore || 0);
  const audienceDemandScore = Math.round(clamp(
    broadAppeal * 0.26 + essentiality * 0.20 + repeatPurchase * 0.16 + demandEvidenceScore * 0.22 + marketReadiness * 0.16 - narrowDemandPenalty,
    0, 100, 0
  ));
  const audienceQualified = risk.gatePassed === true && marketReadiness >= 30 && audienceDemandScore >= 45 && (narrowDemandPenalty < 40 || verifiedDemandEvidence);
  return {
    audienceDemandScore,
    essentialityScore: Math.round(clamp(essentiality, 0, 100, 0)),
    broadAppealScore: Math.round(clamp(broadAppeal, 0, 100, 0)),
    repeatPurchaseScore: Math.round(clamp(repeatPurchase, 0, 100, 0)),
    affordabilityScore,
    demandEvidenceScore: Math.round(clamp(demandEvidenceScore, 0, 100, 0)),
    marketReadinessScore: marketReadiness,
    narrowDemandPenalty,
    audienceQualified,
    demandEvidenceState: verifiedDemandEvidence ? "verified" : (officialDemandWording ? "official_wording_proxy" : "category_proxy_only"),
    necessityClass: essentiality >= 85 ? "essential" : (essentiality >= 65 ? "high_utility" : (essentiality >= 45 ? "general_utility" : "discretionary"))
  };
}

function revenueValueAssessment(rowInput, audience, commercial) {
  const row = plain(rowInput), revenue = plain(commercial.revenueEvidence), price = finiteNumber(row.price, NaN);
  const sourceTier = lower(first(row.sourceTier, row.supplyLane, row.candidateSourceTier));
  let sourcePriorityScore = 24;
  if (revenue.affiliateSettlementStage === "formal_partner" && revenue.contractReady) sourcePriorityScore = 100;
  else if (/approved_commerce_member|direct_member/.test(sourceTier)) sourcePriorityScore = 96;
  else if (revenue.affiliateSettlementStage === "online_affiliate_active" && revenue.contractReady) sourcePriorityScore = 88;
  else if (revenue.sponsorReady) sourcePriorityScore = 82;
  else if (revenue.affiliateSettlementStage === "referral_verified" && revenue.contractReady) sourcePriorityScore = 76;
  else if (revenue.contractReady && ["brokerage","affiliate","manual_affiliate","lead","referral"].includes(revenue.revenueType)) sourcePriorityScore = 74;
  else if (revenue.referralReady || revenue.trafficOnly) sourcePriorityScore = 46;

  let revenueCertaintyScore = revenue.contractReady ? 76 : (revenue.trafficOnly ? 28 : 12);
  if (revenue.contractReady && revenue.payoutBasisVerified) revenueCertaintyScore += 12;
  if (revenue.contractReady && revenue.disclosureReady) revenueCertaintyScore += 6;
  if (revenue.contractReady && revenue.contractId && revenue.counterparty) revenueCertaintyScore += 6;
  revenueCertaintyScore = Math.round(clamp(revenueCertaintyScore, 0, 100, 0));

  const explicitTransactions = finiteNumber(revenue.expectedTransactions, NaN);
  const transactionFrequencyScore = Number.isFinite(explicitTransactions) && explicitTransactions >= 0 && revenue.metricsVerified
    ? logScore(explicitTransactions, 1000)
    : Math.round(clamp(audience.repeatPurchaseScore * 0.58 + audience.audienceDemandScore * 0.22, 0, 70, 0));
  const frequencyEvidenceState = Number.isFinite(explicitTransactions) && revenue.metricsVerified ? "verified_forecast" : "audience_proxy";

  const commissionRate = finiteNumber(revenue.commissionRate, NaN), payout = finiteNumber(revenue.payoutPerTransaction, NaN);
  let unitRevenueScore = revenue.contractReady ? 34 : 12;
  if (Number.isFinite(commissionRate)) unitRevenueScore = Math.max(unitRevenueScore, Math.round(clamp(commissionRate * 500, 0, 100, 0)));
  if (Number.isFinite(payout) && payout >= 0 && Number.isFinite(price) && price > 0) unitRevenueScore = Math.max(unitRevenueScore, Math.round(clamp((payout / price) * 500, 0, 100, 0)));
  else if (Number.isFinite(payout) && payout >= 0) unitRevenueScore = Math.max(unitRevenueScore, logScore(payout, 1000));

  let expectedNetRevenueValue = finiteNumber(revenue.expectedNetRevenue, NaN), expectedNetRevenueState = "not_verified";
  if (Number.isFinite(expectedNetRevenueValue) && revenue.metricsVerified) expectedNetRevenueState = "verified_forecast";
  else if (revenue.contractReady && Number.isFinite(payout) && Number.isFinite(explicitTransactions)) {
    expectedNetRevenueValue = Math.max(0, payout * explicitTransactions);
    expectedNetRevenueState = revenue.metricsVerified ? "derived_from_verified_inputs" : "derived_unverified_inputs";
  } else expectedNetRevenueValue = NaN;
  let expectedNetRevenueScore = 0;
  if (Number.isFinite(expectedNetRevenueValue) && expectedNetRevenueValue >= 0) {
    expectedNetRevenueScore = Number.isFinite(price) && price > 0
      ? logScore(expectedNetRevenueValue / price, 100)
      : logScore(expectedNetRevenueValue, 1000);
    if (!revenue.metricsVerified) expectedNetRevenueScore = Math.min(expectedNetRevenueScore, 55);
  }

  let conversionQualityScore = 20;
  if (Number.isFinite(revenue.expectedConversionRate)) conversionQualityScore = Math.round(clamp(revenue.expectedConversionRate * 500, 0, 100, 0));
  if (Number(revenue.verifiedClicks || 0) > 0 && Number(revenue.verifiedConversions || 0) >= 0) conversionQualityScore = Math.max(conversionQualityScore, Math.round(clamp(Number(revenue.verifiedConversions) / Number(revenue.verifiedClicks) * 500, 0, 100, 0)));
  const searchExposureScore = Math.round(clamp(
    (Number(revenue.verifiedImpressions || 0) >= 100 ? logScore(revenue.verifiedImpressions, 1000000) * 0.55 : 0) +
    (Number(revenue.verifiedClicks || 0) >= 10 ? logScore(revenue.verifiedClicks, 100000) * 0.45 : 0),
    0, 100, 0
  ));
  const trafficValueScore = revenue.trafficOnly || Number(revenue.verifiedClicks || 0) >= 10 ? Math.min(100, searchExposureScore + 20) : 0;
  const revenueOpportunityScore = Math.round(clamp(
    revenueCertaintyScore * 0.28 + transactionFrequencyScore * 0.24 + unitRevenueScore * 0.18 + expectedNetRevenueScore * 0.20 + conversionQualityScore * 0.10,
    0, 100, 0
  ));
  const revenueQualifiedForPrivatePlacement = revenue.contractReady || (commercial.marketReadinessScore >= 30 && revenueOpportunityScore >= 10 && row.productPageLive !== false);
  return {
    sourcePriorityScore,
    revenueCertaintyScore,
    transactionFrequencyScore,
    frequencyEvidenceState,
    unitRevenueScore,
    expectedNetRevenueScore,
    expectedNetRevenueValue: Number.isFinite(expectedNetRevenueValue) ? expectedNetRevenueValue : null,
    expectedNetRevenueState,
    conversionQualityScore,
    searchExposureScore,
    trafficValueScore,
    revenueOpportunityScore,
    revenueQualifiedForPrivatePlacement,
    contractReady: revenue.contractReady === true,
    payableRevenueRightVerified: revenue.directPayable === true || revenue.affiliateReady === true || revenue.referralReady === true || revenue.sponsorReady === true,
    revenuePriorityState: revenue.contractReady ? "verified_or_approved_revenue_route" : (revenue.trafficOnly ? "traffic_value_only_review" : "contract_required")
  };
}

function portfolioValueAssessment(rowInput, category, risk, supplier, audience, revenueValue, commercial) {
  const row = plain(rowInput), priors = plain(CATEGORY_VALUE_PRIORS[category.primary]);
  const hay = lower([row.productName, row.title, row.description, row.summary].map(text).join(" "));
  let operatorCostPenalty = Number(priors.operationalFriction || 35);
  if (/(대형|설치|맞춤제작|주문제작|냉장|냉동|신선배송|파손주의|가구|소파|침대|대형가전|bulky|installation|custom made|refrigerated|frozen|fragile)/i.test(hay)) operatorCostPenalty += 18;
  if (/(디지털|이메일|온라인\s*티켓|소형|경량|digital|email delivery|small|lightweight)/i.test(hay)) operatorCostPenalty -= 10;
  operatorCostPenalty = Math.round(clamp(firstMetric(row, ["operatorCostPenalty","operator_cost_penalty"], operatorCostPenalty), 0, 100, operatorCostPenalty));
  const riskPenalty = Math.round(clamp(100 - Number(risk.qualityScore || 0) + array(risk.concerns).length * 4, 0, 100, 100));
  const sellerTrustScore = supplier.approvalReady === true
    ? Math.max(50, Number(supplier.trustScore || 0))
    : (supplier.evidenceReady === true ? Math.max(30, Number(supplier.trustScore || 0)) : Number(supplier.trustScore || 0));
  const components = {
    sourcePriority: revenueValue.sourcePriorityScore,
    audienceDemand: audience.audienceDemandScore,
    essentiality: audience.essentialityScore,
    affordability: audience.affordabilityScore,
    repeatPurchase: audience.repeatPurchaseScore,
    sellerTrust: Math.round(clamp(sellerTrustScore, 0, 100, 0)),
    supplierOperationalQuality: Number(supplier.operationalQualityScore || 50),
    marketReadiness: audience.marketReadinessScore,
    revenueCertainty: revenueValue.revenueCertaintyScore,
    transactionFrequency: revenueValue.transactionFrequencyScore,
    unitRevenue: revenueValue.unitRevenueScore,
    expectedNetRevenue: revenueValue.expectedNetRevenueScore,
    searchExposure: revenueValue.searchExposureScore,
    conversionQuality: revenueValue.conversionQualityScore,
    trafficValue: revenueValue.trafficValueScore,
    operatorCostPenalty,
    riskPenalty
  };
  let numerator = 0, denominator = 0;
  for (const [name, weight] of Object.entries(VALUE_WEIGHTS)) {
    const score = name === "operatorCostPenalty" || name === "riskPenalty" ? 100 - Number(components[name] || 0) : Number(components[name] || 0);
    numerator += clamp(score, 0, 100, 0) * weight;
    denominator += weight;
  }
  let portfolioPriorityScore = Math.round(clamp(denominator ? numerator / denominator : 0, 0, 100, 0));
  if (!risk.gatePassed) portfolioPriorityScore = Math.min(portfolioPriorityScore, 34);
  if (!revenueValue.contractReady) portfolioPriorityScore = Math.max(0, portfolioPriorityScore - 5);
  if (audience.narrowDemandPenalty >= 34 && audience.demandEvidenceState === "category_proxy_only") portfolioPriorityScore = Math.max(0, portfolioPriorityScore - 8);
  const privatePlacementEligible = risk.gatePassed === true && audience.audienceQualified === true && revenueValue.revenueQualifiedForPrivatePlacement === true && portfolioPriorityScore >= 34;
  return {
    portfolioPriorityScore,
    privatePlacementEligible,
    reviewPriority: !risk.gatePassed ? "risk_hold" : (portfolioPriorityScore >= 72 ? "highest" : (portfolioPriorityScore >= 58 ? "high" : (portfolioPriorityScore >= 45 ? "standard" : "low"))),
    audience,
    revenue: revenueValue,
    components,
    operatorCostPenalty,
    riskPenalty,
    rankingPrinciple: "verified_product_and_supplier_trust_gate_then_delivery_defect_quality_then_audience_need_and_total_expected_value; no_count_filling"
  };
}

function proposedSections(rowInput, category, risk, commercial, supplierInput, valueInput, contextInput, policyAssessmentInput) {
  const row = plain(rowInput), out = [], evidence = plain(row.evidence), supplier = plain(supplierInput), value = plain(valueInput), context = plain(contextInput), policyAssessment = plain(policyAssessmentInput);
  const strictPlacement = strictPlacementSectionKeys(row);
  const strictAllowedKeys = new Set(strictPlacement.keys);
  const audience = plain(value.audience), revenueValue = plain(value.revenue);
  const baseScore = Number(value.portfolioPriorityScore || commercial.potentialScore || 0);
  const hay = lower([row.productName, row.title, row.supplierName, row.supplierType, row.description, row.summary, category.tags.join(" ")].join(" "));
  const has = function(names){
    return array(names).some(function(name){
      const direct = row[name], nested = evidence[name];
      if (bool(direct) || bool(nested)) return true;
      if (text(direct) || text(nested)) return true;
      return false;
    });
  };
  const evidenceGaps = function(required){ return array(required).filter(function(name){ return !has([name]); }); };
  const add = function(page, sectionKey, score, reason, role, required){
    const hardKey = page + "|" + sectionKey;
    if (!strictAllowedKeys.has(hardKey)) return;
    if (!FRONT_SECTION_KEYS[page] || !FRONT_SECTION_KEYS[page].includes(sectionKey)) return;
    if (out.some(function(item){ return item.key === page + "|" + sectionKey; })) return;
    const requiredEvidence = array(required), gaps = evidenceGaps(requiredEvidence);
    const valueQualified = value.privatePlacementEligible === true;
    out.push({
      key: page + "|" + sectionKey,
      page,
      sectionKey,
      score: Math.round(clamp(score, 0, 100, 0)),
      reason,
      policyRole: role,
      requiredEvidence,
      evidenceGaps: gaps,
      valueQualified,
      reviewEligible: risk.gatePassed === true,
      audienceDemandScore: Number(audience.audienceDemandScore || 0),
      revenueOpportunityScore: Number(revenueValue.revenueOpportunityScore || 0),
      portfolioPriorityScore: baseScore,
      approvalEligible: risk.gatePassed === true && valueQualified && gaps.length === 0,
      proposalOnly: true,
      publicPublication: false
    });
  };

  const supplierIdentityHay = lower([row.supplierName, row.supplierOfficialName, row.officialDirectoryName, row.supplierDescription].map(text).join(" "));
  const cooperative = /(농협|축협|수협|산림조합|협동조합|영농조합|농업회사법인|생산자조합|producer\s*cooperative|co-?operative)/i.test(supplierIdentityHay);
  const manufacturer = /(제조사|제조업체|공식몰|본사|manufacturer|official store|brand)/i.test(hay) || category.tags.includes("manufacturer_brands");
  const marketplace = /(마켓|시장|유통|도매|총판|marketplace|market|distributor|wholesale)/i.test(hay);
  const localOrigin = cooperative || category.tags.includes("local_products") || category.tags.includes("agriculture_fishery_forestry");
  const recurringEssential = ["food_household_essentials","beauty_personal_care","baby_family_education","agriculture_fishery_forestry"].includes(category.primary) && Number(audience.repeatPurchaseScore || 0) >= 60;
  const tourProfile = tourRightProfile(row);
  const policyText=lower(array(context.priorityDirections).concat(array(context.manualPriorityTargets)).concat(text(context.finalDecision)?[context.finalDecision]:[]).join(" "));
  const policyTourIntent=/(투어|관광|여행|등산|캠핑|골프|스포츠|맛집|레스토랑|tour|travel|tourism|hiking|camping|golf|sports|restaurant|旅行|旅遊|旅游|登山|露营|露營|高尔夫|高爾夫|スポーツ|レストラン|viaje|turismo|senderismo|golfe?|deporte|restaurante|voyage|tourisme|randonnée|reise|tourismus|wandern|viagem|trilha|esporte|путеше|туризм|поход|гольф|спорт|ресторан|سفر|سياحة|تخييم|جولف|رياضة|مطعم|यात्र|पर्यटन|ट्रेक|गोल्फ|खेल|रेस्तरां|ท่องเที่ยว|เดินป่า|กอล์ฟ|กีฬา|ร้านอาหาร|du lịch|leo núi|thể thao|nhà hàng|wisata|mendaki|olahraga|restoran|seyahat|turizm|yürüyüş|spor)/i.test(policyText);
  const policyTourMatch=policyTourIntent&&policyAssessment.active===true&&Number(policyAssessment.score||0)>0;
  const travel = category.primary === "travel_local_services" || tourProfile.service;
  const localService = travel || /(지역서비스|방문서비스|예약|상담|local service)/i.test(hay);
  const highTrust = risk.gatePassed === true && supplier.approvalReady === true && Number(supplier.trustScore || 0) >= 82 && (supplier.reliabilityEvidence !== true || Number(supplier.operationalQualityScore || 0) >= 75);
  const highestValue = highTrust && baseScore >= 72 && revenueValue.contractReady === true;
  const recentDiscovery = !!row.inspectedAt && Number.isFinite(Date.parse(row.inspectedAt)) && Date.now() - Date.parse(row.inspectedAt) <= 45 * 86400000;
  const officialProductText = row.productPageLive !== false && isSpecificProductUrl(first(row.productUrl, row.url)) && (row.sameSupplierSite === true || sameSite(first(row.productUrl, row.url), first(row.supplierSiteUrl, row.supplierOfficialUrl)));
  const titleHay = lower([row.productName, row.title, row.priorityLabel, row.badge, row.badges, row.labels].map(text).join(" "));
  const sponsorship = plain(row.sponsorship);
  const sponsorshipMode = lower(sponsorship.mode || sponsorship.state || sponsorship.status);
  const sponsorshipActive = bool(sponsorship.active) || bool(sponsorship.enabled) || bool(sponsorship.required) || ["sponsored","sponsorship","contracted","paid_sponsor","paid-sponsor"].includes(sponsorshipMode);
  const sponsorEvidence = commercial.sponsorReady === true || has(["sponsorDisclosure","sponsorContractVerified","sponsorEvidence"]);
  const trendEvidence = has(["trendEvidence","marketDemandEvidence","verifiedDemandEvidence","serverVerifiedDemand"]);
  const newnessEvidence = has(["newnessEvidence","newListingEvidence","verifiedNewness"]);
  const specialEvidence = has(["specialEvidence","certificationEvidence","producerSpecialEvidence"]);
  const titleNewnessEvidence = officialProductText && /(신제품|신상품|새상품|신규출시|신규\s*출시|new\s*(?:arrival|product|release)|newly\s*launched)/i.test(titleHay);
  const titleTrendEvidence = officialProductText && /(베스트(?:셀러)?|인기상품|인기\s*상품|판매\s*상위|best\s*seller|most\s*popular)/i.test(titleHay);
  const titleSpecialEvidence = officialProductText && /(특산품|지역특산|한정판|리미티드|에디션|수상|인증|유기농|무농약|명품|special\s*edition|limited\s*edition|certified)/i.test(titleHay);
  const verifiedTrend = trendEvidence || titleTrendEvidence || audience.demandEvidenceState === "verified";
  const verifiedNewness = newnessEvidence || titleNewnessEvidence;
  const verifiedSpecial = specialEvidence || titleSpecialEvidence;
  const travelOperatorEvidence = has(["travelOperatorEvidence","operatorLicenseEvidence","tourOperatorVerified"]);
  const responsibilityEvidence = has(["marketResponsibilityEvidence","sellerResponsibilityEvidence","localResponsibilityEvidence"]) || (row.supplierEvidenceReady === true && supplier.reviewEligible === true);
  const socialMarketEvidence = has(["marketEvidenceReady","sameMarketEvidence","socialMarketEvidence"]);
  const manufacturerBrand = manufacturer && !cooperative;
  const outdoorGear = tourProfile.outdoorGear;
  const golfGear = tourProfile.golfGear;
  const sportsGear = tourProfile.sportsGear;
  const tourRecreationProduct = tourProfile.recreationProduct;
  const tourDiningAuxiliary = tourProfile.diningAuxiliary;
  const industrialTool = /(전동공구|공구세트|드릴|해머드릴|임팩트|그라인더|절단기|샌더|용접기|콤프레샤|에어공구|작업대|측정공구|수공구|톱날|비트세트|공업용|산업재|power tool|drill|grinder|welder|compressor|sander|impact driver)/i.test(hay);
  const electronicsUtility = category.primary === "electronics_accessories" || /(배터리|충전기|인버터|계측기|측정기|멀티미터|전자부품|센서|컨트롤러|스피커|블루투스|이어버드|이어폰|헤드폰|마이크|태블릿|USB|웹캠|보조배터리|battery|charger|inverter|multimeter|sensor|controller|speaker|bluetooth|earbud|earphone|headphone|microphone|tablet|usb|webcam|power bank)/i.test(hay);
  const socialLifestyle = ["beauty_personal_care","fashion","baby_family_education"].includes(category.primary) || /(뷰티|패션|의류|신발|가방|주얼리|화장품|스킨케어|키즈|유아|beauty|fashion|apparel|cosmetic|kids)/i.test(hay);
  const consumerHotCategory = ["beauty_personal_care","fashion","electronics_accessories","home_appliances_living","food_household_essentials"].includes(category.primary);
  const consumerHotFit = consumerHotCategory || socialLifestyle || electronicsUtility || /(생필품|생활필수|위생용품|세제|청소용품|주방용품|욕실용품|소형가전|가전|화장품|스킨케어|헤어케어|바디케어|이어폰|이어버드|헤드폰|태블릿|카메라|짐벌|마이크|스마트워치|프로젝터|선풍기|써큘레이터|가습기|공기청정기|청소기|household|essential|small appliance|cosmetic|skincare|earbud|headphone|tablet|camera|gimbal|microphone|smartwatch|projector|fan|humidifier|air purifier|vacuum)/i.test(hay);

  // Travel/hotel/ticket/booking services are exclusive to the Tour right rail.
  // They must never leak into Home or Distribution. Physical recreation goods
  // (camping/golf/sports gear) are intentionally handled separately below.
  if (travel) {
    if (risk.gatePassed === true) {
      add("tour", "tour", baseScore + (Number(audience.audienceDemandScore || 0) >= 55 ? 2 : 0), "여행·관광·숙박·교통·티켓·예약 서비스의 투어 우측 전용 배치", "tour_right_exclusive_travel_service", travelOperatorEvidence ? [] : ["travelOperatorEvidence"]);
    }
    const travelPageOrder = { home: 0, distribution: 1, network: 2, tour: 3, social: 4 };
    return out.sort(function(a, b){ return travelPageOrder[a.page] - travelPageOrder[b.page] || b.score - a.score || a.sectionKey.localeCompare(b.sectionKey); });
  }

  // HOME. The five main rows are all the same front policy: 쇼핑 핫템 추천.
  // AI may therefore spread a policy-qualified product across home_1..home_5
  // by load. The three right rails follow the actual Home labels and are not
  // interchangeable merely to make the counts look even.
  const footwearOutdoorFit = isFootwearOutdoor(row);
  const fashionFit = category.primary === "fashion" || /(패션|의류|옷|신발|가방|주얼리|보석|반지|목걸이|귀걸이|시계|안경|fashion|apparel|clothing|shoes|bag|jewelry|watch)/i.test(hay);
  const automotiveFit = /(자동차|차량|자동차용품|차량용품|타이어|휠|블랙박스|대시캠|카케어|세차|세차기|카샴푸|차량청소|모빌리티|전기차|오토바이|모터사이클|car\b|vehicle|automotive|tire|wheel|dashcam|car care|car wash|mobility|motorcycle)/i.test(hay);
  const bookShopFit = /(도서|책방|서점|책\b|출판|전자책|웹툰|코믹|만화|디지털\s*독서|bookstore|book\b|books\b|publishing|ebook|webtoon|comic|digital reading)/i.test(hay);
  // Home 6 is the daily-goods / household-consumables lane, not the book lane.
  // Match the actual individual product text first; an all-purpose supplier name
  // must not turn unrelated products into Home 6 candidates.
  const home6ProductText = lower([row.productName,row.title,row.sourceTitle,row.description,row.summary].map(text).join(" "));
  const home6DailyGoodsFit = !bookShopFit &&
    /(생활잡화|일상잡화|잡화|생필품|생활필수품|생활용품|생활소모품|일회용품|화장지|휴지|티슈|물티슈|생리대|기저귀|위생용품|욕실용품|수납용품|수납함|정리함|휴대용품|생활편의|daily\s*goods|everyday\s*(?:goods|essentials)|general\s*merchandise|household\s*(?:goods|essentials|supplies|consumables)|personal\s*care\s*supplies|toiletries|tissue|wipes?|diapers?|disposable\s*supplies|organizers?)/i.test(home6ProductText) &&
    !/(미용기기|소형가전|이어폰|충전기|보조배터리|화장품|도서|웹툰|전자책|스마트폰|tablet|charger|power\s*bank|webtoon|ebook|bookstore)/i.test(home6ProductText);

  const outdoorProductFit = tourProfile.outdoorGear || tourProfile.golfGear || tourProfile.sportsGear || /(아웃도어|등산|트레킹|캠핑|골프|스포츠용품|텐트|침낭|등산화|등산스틱|outdoor|hiking|trekking|camping|golf|sports gear|tent|sleeping bag)/i.test(hay);
  const explicitFoodHomeFit = /(식품|식료품|식재료|농산물|수산물|축산물|건강식품|가공식품|즉석식품|간편식|음료|과자|커피|차\b|김치|장류|고추장|된장|간장|젓갈|양념|소스|쌀|잡곡|과일|채소|food|grocery|ingredient|produce|seafood|beverage|snack|coffee|tea\b)/i.test(lower([row.productName,row.title,row.sourceTitle,row.description,row.summary].map(text).join(" "))) || category.primary === "agriculture_fishery_forestry";
  const householdEssentialHomeFit = !explicitFoodHomeFit && (category.primary === "food_household_essentials" || /(생필품|생활필수|생활용품|화장지|휴지|티슈|물티슈|세제|세정제|청소|위생|주방용품|욕실용품|수납|household|essential|tissue|detergent|cleaning|hygiene|kitchen|bath|storage)/i.test(hay));
  const furnitureLivingFit = /(가구|소파|의자|테이블|책상|수납장|침대|매트리스|침구|조명|인테리어|리빙|furniture|sofa|chair|table|desk|cabinet|bed|mattress|bedding|lighting|interior|living)/i.test(hay);
  const smallApplianceHomeFit = !furnitureLivingFit && (category.primary === "electronics_accessories" || /(소형가전|이어폰|이어버드|헤드폰|스피커|태블릿|웹캠|카메라|짐벌|마이크|스마트워치|프로젝터|선풍기|써큘레이터|가습기|제습기|공기청정기|청소기|전기포트|토스터|블렌더|커피머신|small appliance|earbud|earphone|headphone|speaker|tablet|webcam|camera|gimbal|microphone|smartwatch|projector|fan|humidifier|dehumidifier|air purifier|vacuum|kettle|toaster|blender|coffee machine)/i.test(hay));
  const beautyHomeFit = category.primary === "beauty_personal_care" || /(뷰티|화장품|스킨케어|세럼|앰플|토너|크림|로션|선크림|클렌징|메이크업|립스틱|립틴트|마스크팩|향수|샴푸|beauty|cosmetic|skincare|serum|toner|cream|sunscreen|makeup|lipstick|perfume|shampoo)/i.test(hay);
  const miscEverydayFit = /(생활잡화|일상잡화|잡화|가정용|휴대용|daily goods|everyday goods|general goods|household accessory)/i.test(hay);
  const foodLivingFit = ["food_household_essentials","agriculture_fishery_forestry","home_appliances_living","local_products"].includes(category.primary) || /(푸드|식품|식료품|농산물|수산물|축산물|리빙|생활용품|주방|가구|침구|인테리어|food|grocery|produce|seafood|living|household|kitchen|furniture|interior)/i.test(hay);
  const everydayLifeFit = ["food_household_essentials","home_appliances_living","electronics_accessories"].includes(category.primary) || /(생활|생필품|청소|위생|주방|욕실|수납|가정용|소형가전|휴대용|차량용|household|daily|everyday|cleaning|hygiene|kitchen|bath|storage|small appliance|portable)/i.test(hay);
  const knowledgeHealthFit = category.primary === "baby_family_education" || /(지식|교육|학습|강의|자격증|건강|헬스|피트니스|영양제|비타민|웰니스|knowledge|education|learning|course|health|fitness|supplement|vitamin|wellness)/i.test(hay);
  const homeMainEligible = risk.gatePassed === true && (value.privatePlacementEligible === true || baseScore >= 34 || officialProductText);
  if (homeMainEligible) {
    const mainScore = baseScore + (verifiedTrend ? 4 : 0) + (recurringEssential ? 2 : 0) + 6;
    // Home rows are semantic category lanes. Never balance an item into an unrelated row.
    if (beautyHomeFit || (fashionFit && /(가방|핸드백|지갑|주얼리|목걸이|귀걸이|악세사리|액세서리|handbag|wallet|jewelry|accessor)/i.test(hay))) add("home", "home_1", mainScore + (beautyHomeFit ? 6 : 3), "홈 1 뷰티·가방·패션 액세서리", "home1_beauty_bags_accessories", []);
    if (footwearOutdoorFit) add("home", "home_7", mainScore + 8, "홈 신발·아웃도어", "home_footwear_outdoor", []);
    if (fashionFit && !footwearOutdoorFit) add("home", "home_2", mainScore + 6, "홈 2 의류·브랜드·트렌디 패션", "home2_apparel_fashion", []);
    if (smallApplianceHomeFit || /(문구|복사용지|프린터\s*용지|사무용품|키보드|마우스|충전기|거치대|stationery|printer\s*paper|keyboard|mouse|charger|stand)/i.test(hay)) add("home", "home_3", mainScore + 6, "홈 3 소형가전·모바일·컴퓨터 주변기기·문구", "home3_electronics_stationery", []);
    if (explicitFoodHomeFit) add("home", "home_4", mainScore + 5, "홈 4 마트형 가공·포장 식재료·농축수산 상품", "home4_packaged_ingredients", []);
    if (householdEssentialHomeFit || furnitureLivingFit || /(?:주방용품|조리도구|프라이팬|후라이팬|냄비|식기|그릇|도마|청소도구|수건|타월|방향제|kitchenware|cookware|tableware|cleaning|towel|air\s*freshener)/i.test(hay)) add("home", "home_5", mainScore + 5, "홈 5 생필품·청소·주방·소형 리빙", "home5_household_living", []);
  }
  if (home6DailyGoodsFit && risk.gatePassed === true && !explicitFoodHomeFit &&
      !beautyHomeFit && !fashionFit && !smallApplianceHomeFit && !automotiveFit && !outdoorProductFit) {
    add("home", "home_6", baseScore + 12, "홈 6 잡화·생필품·생활소모품 직접 판매 상품", "home_6_misc_daily_essentials", []);
  }
  if (knowledgeHealthFit && risk.gatePassed === true) {
    add("home", "home_right_top", baseScore + 4, "지식·건강·생활 우측 상단 정책 적합", "home_right_knowledge_health_life", []);
  }
  if ((automotiveFit || outdoorProductFit) && risk.gatePassed === true) {
    add("home", "home_right_middle", baseScore + (automotiveFit ? 8 : 5), "자동차·아웃도어 우측 중단 정책 적합", "home_right_automotive_outdoor", []);
  }
  if ((furnitureLivingFit || bookShopFit || /(주방용품|식기|접시|책꽂이|선반|테이블|의자|주방|tableware|shelving|kitchen)/i.test(hay) || (!automotiveFit && !outdoorProductFit && !knowledgeHealthFit && miscEverydayFit)) && risk.gatePassed === true) {
    add("home", "home_right_bottom", baseScore + (bookShopFit ? 4 : 2), "리빙·책방·기타 우측 하단 정책 적합", "home_right_living_books_other", []);
  }

  // DISTRIBUTION FRONT POLICY (legacy section keys retained for snapshot compatibility):
  // recommend = Today’s Picks, trending = Real-Time Popularity,
  // sponsor = Beauty, new = Small Appliances, special = Apparel/Fashion,
  // others = Household Essentials/Daily Life, right = Brand Picks.
  // Sponsor/new/special evidence remains a ranking attribute only; it no longer
  // defines a visible Distribution section. Travel/service inventory is already
  // returned to Tour exclusively above and cannot enter these rails.
  const beautyDistributionFit = category.primary === "beauty_personal_care" || /(뷰티|화장품|스킨케어|메이크업|헤어케어|바디케어|향수|선크림|세럼|크림|립|마스크팩|beauty|cosmetic|skincare|makeup|hair care|body care|perfume|serum|sunscreen)/i.test(hay);
  const smallApplianceDistributionFit = !bookShopFit && !furnitureLivingFit && (category.primary === "electronics_accessories" || smallApplianceHomeFit);
  const apparelFashionDistributionFit = category.primary === "fashion" || /(패션|의류|옷|자켓|재킷|코트|셔츠|블라우스|원피스|팬츠|청바지|정장|캐주얼|빈티지|스니커즈|신발|가방|아웃도어 의류|등산복|fashion|apparel|clothing|jacket|coat|shirt|blouse|dress|pants|jeans|suit|casual|vintage|sneaker|shoes|bag|outdoor wear|hiking wear)/i.test(hay);
  const distributionProductText = lower([row.productName, row.title, row.description, row.summary].map(text).join(" "));
  const explicitFoodDistributionFit = /(식재료|식료품|조미료|간편식|음료|농산물|수산물|축산물|건강식품|과자|커피|차\b|grocery|ingredient|seasoning|meal|beverage|produce|seafood|food|health food|snack|coffee|tea\b)/i.test(distributionProductText);
  const essentialsLivingDistributionFit = strictPlacement.family === "kitchenware" || (!explicitFoodDistributionFit && (householdEssentialHomeFit || furnitureLivingFit));
  const distributionExtraFit = strictPlacement.family === "food";
  const distributionMiscFit = ["other_goods","stationery","automotive","misc"].includes(strictPlacement.family);
  const distributionCoreHotFit = beautyDistributionFit || smallApplianceDistributionFit || apparelFashionDistributionFit;
  const explicitBrandText = lower(first(row.brandName, row.brand, row.manufacturerName, row.manufacturer, supplier.brandName, supplier.brand, supplier.companyName));
  const premiumBrandSignal = /(프리미엄|명품|럭셔리|고급|하이엔드|밍크|모피|디자이너|premium|luxury|high[- ]?end|mink|fur|designer|flagship)/i.test(hay);
  const distributionBrandEvidence = premiumBrandSignal || (!!explicitBrandText && (highTrust || furnitureLivingFit || outdoorProductFit));
  const statusAttributeBoost = (sponsorshipActive && sponsorEvidence && revenueValue.contractReady === true ? 4 : 0) + (verifiedNewness ? 2 : 0) + (verifiedSpecial ? 2 : 0);
  const distributionStandardEligible = risk.gatePassed === true && (value.privatePlacementEligible === true || Number(audience.audienceDemandScore || 0) >= 40 || recurringEssential || socialLifestyle || electronicsUtility || officialProductText);

  // Mixed discovery rails.
  if (distributionCoreHotFit && distributionStandardEligible) {
    add("distribution", "distribution-recommend", baseScore + 7 + statusAttributeBoost, "뷰티·소형가전·핫한 최신 의류 중심 오늘의 추천", "distribution_today_core_consumer_pick", []);
  }
  if (distributionCoreHotFit && verifiedTrend && Number(audience.audienceDemandScore || 0) >= 55 && risk.gatePassed === true) {
    add("distribution", "distribution-trending", baseScore + 8 + Math.min(3, statusAttributeBoost), "검증된 인기 신호 기반 뷰티·소형가전·핫 패션 실시간 인기", "distribution_realtime_core_popularity", []);
  }

  // Category rails. Keep the old technical keys so SearchBank/Snapshot/Admin
  // contracts remain compatible while the visible semantics become explicit.
  if (risk.gatePassed === true) {
    if (distributionMiscFit) {
      add("distribution", "distribution-misc", baseScore + 6 + statusAttributeBoost, "검증된 기타 상품 전용 섹션", "distribution_misc_category", []);
    } else if (distributionExtraFit) {
      add("distribution", "distribution-extra", baseScore + 6 + statusAttributeBoost, "푸드·식품 전용 섹션", "distribution_food_category", []);
    } else if (strictPlacement.family === "kitchenware") {
      add("distribution", "distribution-others", baseScore + 6 + statusAttributeBoost, "생필품·주방용품 전용 섹션", "distribution_kitchenware_category", []);
    } else if (footwearOutdoorFit || strictPlacement.family === "outdoor") {
      add("distribution", "distribution-footwear", baseScore + 9 + statusAttributeBoost, "신발·아웃도어 전용 섹션", "distribution_footwear_outdoor", []);
    } else if (beautyDistributionFit) {
      add("distribution", "distribution-sponsor", baseScore + 7 + statusAttributeBoost, "뷰티 전용 섹션", "distribution_beauty_category", []);
    } else if (smallApplianceDistributionFit) {
      add("distribution", "distribution-new", baseScore + 7 + statusAttributeBoost, "소형가전·소형 전자 전용 섹션", "distribution_small_appliance_category", []);
    } else if (apparelFashionDistributionFit) {
      add("distribution", "distribution-special", baseScore + 6 + statusAttributeBoost, "캐주얼·정장·빈티지·브랜드·아웃도어 의류 중심 의류·패션 섹션", "distribution_apparel_fashion_category", []);
    } else if (essentialsLivingDistributionFit) {
      add("distribution", "distribution-others", baseScore + 6 + statusAttributeBoost, "생필품·생활용품 중심 생활 섹션", "distribution_essentials_living_category", []);
    } else if (distributionExtraFit) {
      add("distribution", "distribution-extra", baseScore + 6 + statusAttributeBoost, "푸드·식품 전용 섹션", "distribution_food_category", []);
    }
  }

  // Brand Picks right rail: mixed across the four consumer families. Fashion
  // receives a smaller score so beauty, small appliances and essentials occupy
  // a larger share when equivalent branded candidates are available.
  const brandRightFit = (furnitureLivingFit || apparelFashionDistributionFit || beautyDistributionFit || essentialsLivingDistributionFit) && !travel;
  if (risk.gatePassed === true && brandRightFit && distributionBrandEvidence) {
    const brandCategoryBoost = furnitureLivingFit ? 7 : (apparelFashionDistributionFit ? 7 : (beautyDistributionFit ? 5 : 3));
    add("distribution", "distribution-right", baseScore + brandCategoryBoost + Math.min(4, statusAttributeBoost), "브랜드 추천: 검증된 브랜드 가구·의류 우선, 프리미엄 뷰티 보완", "distribution_brand_focused_mixed_right", []);
  }

  // Valid consumer goods that fit none of the four visible category rails stay
  // private/unassigned for administrator review instead of contaminating a
  // mismatched visible category.
  const networkHouseholdFit = ["food_household_essentials","home_appliances_living","agriculture_fishery_forestry"].includes(category.primary) || /(생필품|생활용품|세제|청소|위생|주방|욕실|수납|침구|가정용|양념|조미료|한우|지역특산|농산물|유제품|household|essential|detergent|cleaning|hygiene|kitchen|bedding|grocery|dairy|seasoning)/i.test(hay);
  if (networkHouseholdFit && risk.gatePassed === true) {
    const networkScore = baseScore + (recurringEssential ? 5 : 2);
    add("network", "network-right", networkScore, "생필품·생활용품 중심 네트워크 우측 배치", "network_household_essentials_living", []);
  }
  if (travel && Number(audience.audienceDemandScore || 0) >= 42) {
    add("tour", "tour", baseScore - 4, "여행·관광·숙박·교통·예약 서비스", "local_travel_or_tourism_service", travelOperatorEvidence ? [] : ["travelOperatorEvidence"]);
  }
  // Physical outdoor/sports goods stay in retail rails (Home right-middle / Distribution extra).
  if (tourDiningAuxiliary && officialProductText && risk.gatePassed === true) {
    add("tour", "tour", baseScore - 10, "지역 맛집·레스토랑·카페 등 여행 동선 보조 상업 콘텐츠", "tour_right_local_dining_auxiliary", []);
  }
  if (policyTourMatch && risk.gatePassed === true && !out.some((row)=>row.key==="tour|tour")) {
    add("tour", "tour", baseScore + 4, "관리자 확정 정책과 일치하는 투어 우측 우선 검토 대상", "administrator_policy_tour_right_priority", []);
  }
  const socialHotFit = category.primary === "electronics_accessories" || /(아웃도어|등산용품|촬영장비|방송장비|유튜브|인플루언서|카페|레스토랑|식당|캠핑|hiking|camping|broadcast|creator|vlog|restaurant|cafe)/i.test(hay) || /(?:소형가전|이어폰|이어버드|헤드폰|스마트워치|카메라|웹캠|캠코더|마이크|짐벌|USB\s*(?:허브|메모리|케이블|어댑터)|보조배터리|충전기|small appliance|earbud|headphone|smartwatch|camera|webcam|camcorder|microphone|gimbal|usb\s*(?:hub|drive|cable|adapter)|power\s*bank|charger)/i.test(hay);
  if ((commercial.visual || commercial.promotional || localOrigin || socialHotFit) && (socialHotFit || Number(audience.audienceDemandScore || 0) >= 52)) {
    add("social", "rightPanel", baseScore + (socialHotFit ? 4 : -3), socialHotFit ? "SNS 제작·모바일 활용도가 높은 소형가전·USB·카메라 중심 소셜 우측 배치" : "소셜 반응 가능성과 실제 수요가 함께 확인된 상품", socialHotFit ? "social_hot_consumer_offer" : "social_context_market_offer", socialHotFit ? [] : (socialMarketEvidence ? [] : ["socialMarketEvidence"]));
  }

  // Private management fallback: products that passed the hard product/risk
  // gate still receive a category-fit section proposal even when demand or
  // revenue evidence is not yet strong enough for front publication.  This
  // lets the administrator's full-AI button organise the review queue without
  // weakening the separate public release gate.
  if (risk.gatePassed === true && !out.length) {
    if (travel) add("tour", "tour", baseScore, "검증 완료 여행·지역 서비스의 비공개 검토 배치", "private_review_travel_fit", []);
    else if (tourRecreationProduct) add("tour", "tour", baseScore + 2, "검증 완료 여행·레저 연계 실상품의 투어 우측 비공개 검토 배치", "private_review_tour_recreation_fit", []);
    else if (networkHouseholdFit) add("network", "network-right", baseScore + 1, "검증 완료 생필품·생활용품의 네트워크 우측 비공개 검토 배치", "private_review_network_household_fit", []);
    else if (footwearOutdoorFit) add("distribution", "distribution-footwear", baseScore, "신발·아웃도어 비공개 검토", "private_review_footwear_outdoor", []);
    else if (beautyDistributionFit) add("distribution", "distribution-sponsor", baseScore, "검증 완료 뷰티 상품의 비공개 카테고리 검토 배치", "private_review_beauty_distribution_fit", []);
    else if (smallApplianceDistributionFit) add("distribution", "distribution-new", baseScore, "검증 완료 소형가전 상품의 비공개 카테고리 검토 배치", "private_review_small_appliance_distribution_fit", []);
    else if (apparelFashionDistributionFit) add("distribution", "distribution-special", baseScore, "검증 완료 의류·패션 상품의 비공개 카테고리 검토 배치", "private_review_apparel_distribution_fit", []);
    else if (essentialsLivingDistributionFit) add("distribution", "distribution-others", baseScore, "검증 완료 생필품·생활 상품의 비공개 카테고리 검토 배치", "private_review_essentials_distribution_fit", []);
    else if (distributionExtraFit) add("distribution", "distribution-extra", baseScore, "검증 완료 기타·아웃도어·식품 상품의 비공개 카테고리 검토 배치", "private_review_distribution_extra_fit", []);
    else if (distributionMiscFit) add("distribution", "distribution-misc", baseScore, "검증 완료 기타 상품의 비공개 검토 배치", "private_review_distribution_misc_fit", []);
  }

  const pageOrder = { home: 0, distribution: 1, network: 2, tour: 3, social: 4 };
  return out.sort(function(a, b){ return pageOrder[a.page] - pageOrder[b.page] || b.score - a.score || a.sectionKey.localeCompare(b.sectionKey); });
}

function releaseReadiness(rowInput, risk, commercial, supplier, valueInput) {
  const blockers = [], value = plain(valueInput), revenueValue = plain(value.revenue);
  if (!risk.gatePassed) blockers.push("risk_gate_not_passed");
  if (!supplier.approvalReady) blockers.push("supplier_approval_not_complete");
  if (supplier.trustScore < supplier.publicTrustThreshold) blockers.push("supplier_trust_below_public_threshold");
  if (!commercial.contractReady) blockers.push("revenue_or_referral_contract_not_approved");
  if (commercial.contractReady && revenueValue.payableRevenueRightVerified !== true) blockers.push("payable_revenue_right_not_verified");
  if (value.privatePlacementEligible !== true) blockers.push("audience_or_total_value_threshold_not_met");
  return {
    releaseEligible: blockers.length === 0,
    blockers,
    administratorApprovalRequired: true,
    payableRevenueRightRequired: true,
    trafficOnlyReferralIsNotConfirmedRevenue: true,
    publicSnapshotWrite: false,
    paymentExecution: false
  };
}


function policyTermList(values){
  const stop=new Set(["공식","업체","상품","제품","관련","위주","우선","선별","리서치","검색","운영","정책","적용","포함","추천","판매","온라인","구매","서비스","the","and","for","with","official","product","products","supplier","suppliers","research","search","priority","policy"]),out=[];
  for(const raw of array(values)){
    for(const token of text(raw).toLowerCase().replace(/https?:\/\/\S+/g," ").split(/[^\p{L}\p{N}]+/u)){
      if(token.length<2||stop.has(token)||out.includes(token))continue;
      out.push(token);if(out.length>=48)return out;
    }
  }
  return out;
}
function administratorPolicyAssessment(rowInput, contextInput){
  const row=plain(rowInput),context=plain(contextInput),priority=policyTermList(array(context.manualPriorityTargets).concat(array(context.priorityDirections)).concat(text(context.finalDecision)?[context.finalDecision]:[])),avoid=policyTermList(array(context.manualBlockedTargets).concat(array(context.avoidDirections))),hay=lower([row.productName,row.title,row.sourceTitle,row.description,row.summary,row.productCategory,row.supplierName,row.supplierType,row.productUrl,row.url].map(text).join(" "));
  const positiveHits=priority.filter(term=>hay.includes(term)).slice(0,12),negativeHits=avoid.filter(term=>hay.includes(term)).slice(0,12);
  const score=Math.max(-20,Math.min(20,positiveHits.length*4-negativeHits.length*8));
  return {active:context.administratorPolicyActive===true,score,positiveHits,negativeHits,matched:positiveHits.length>0||negativeHits.length>0,manualPrecedence:true,riskGateChanged:false};
}
function evaluateProduct(rowInput, contextInput) {
  const row = plain(rowInput), category = classifyCategory(row), productRisk = riskAssessment(row), supplier = supplierAssessment(row);
  const risk = Object.assign({}, productRisk, {
    productGatePassed: productRisk.gatePassed,
    supplierGatePassed: supplier.reviewEligible,
    gatePassed: productRisk.gatePassed && supplier.reviewEligible,
    blockers: Array.from(new Set(array(productRisk.blockers).concat(array(supplier.blockers)))),
    concerns: Array.from(new Set(array(productRisk.concerns).concat(array(supplier.concerns))))
  });
  const policyAssessment = administratorPolicyAssessment(row, contextInput);
  const commercial = commercialAssessment(row, category, risk, contextInput);
  const profitability = ProfitabilityGate.assess(row, commercial.revenueEvidence, contextInput);
  const audience = audienceValueAssessment(row, category, risk, commercial, contextInput);
  const revenueValue = revenueValueAssessment(row, audience, commercial);
  revenueValue.commercialClass = profitability.commercialClass;
  revenueValue.commercialPriority = profitability.commercialPriority;
  // Advertising inventory readiness is not a commission entitlement. Rank it
  // above unverified opportunities in PRIVATE proposal lists only. No product
  // becomes publishable or receives a revenue claim from this ranking signal.
  if (profitability.commercialClass === "AD_INVENTORY_READY") {
    revenueValue.sourcePriorityScore = Math.max(Number(revenueValue.sourcePriorityScore || 0), 55);
    revenueValue.revenuePriorityState = "approved_ad_inventory_candidate_only";
  } else if (profitability.commercialClass === "AD_OPPORTUNITY") {
    revenueValue.sourcePriorityScore = Math.max(Number(revenueValue.sourcePriorityScore || 0), 35);
    revenueValue.revenuePriorityState = "advertising_opportunity_unverified";
  }
  revenueValue.profitabilityGatePassed = profitability.gatePassed === true;
  revenueValue.monetizationAllowed = profitability.monetizationAllowed === true;
  // A contract without verified tax/legal/cost economics must never receive
  // commercial priority. The product may still remain reviewable as ordinary
  // content, but its monetization route stays on HOLD until the gate passes.
  if (profitability.applicable === true && profitability.gatePassed !== true) {
    revenueValue.sourcePriorityScore = Math.min(Number(revenueValue.sourcePriorityScore || 0), 24);
    revenueValue.revenueCertaintyScore = Math.min(Number(revenueValue.revenueCertaintyScore || 0), 12);
    revenueValue.unitRevenueScore = Math.min(Number(revenueValue.unitRevenueScore || 0), 12);
    revenueValue.expectedNetRevenueScore = 0;
    revenueValue.expectedNetRevenueValue = null;
    revenueValue.expectedNetRevenueState = "blocked_until_verified_profitability";
    revenueValue.revenueOpportunityScore = Math.min(Number(revenueValue.revenueOpportunityScore || 0), 18);
    revenueValue.revenuePriorityState = "monetization_economics_hold";
  }
  const value = portfolioValueAssessment(row, category, risk, supplier, audience, revenueValue, commercial);
  // Administrator policy changes priority, never the trust/risk gate.  Positive
  // matches can lift an otherwise comparable safe product; avoid/block matches
  // suppress ranking but do not silently delete the research evidence.
  if(policyAssessment.active&&risk.gatePassed){
    value.portfolioPriorityScore=Math.round(clamp(Number(value.portfolioPriorityScore||0)+policyAssessment.score,0,100,0));
  }
  commercial.rankingEligible = risk.gatePassed;
  commercial.potentialScore = value.portfolioPriorityScore;
  commercial.audienceDemandScore = audience.audienceDemandScore;
  commercial.revenueOpportunityScore = revenueValue.revenueOpportunityScore;
  commercial.privatePlacementEligible = value.privatePlacementEligible;
  if (!risk.gatePassed) commercial.potentialScore = Math.min(Number(commercial.potentialScore) || 0, 34);
  const identity = productIdentity(row), family = productFamilyKey(row), displayFamily = displayFamilyKey(row);
  const sections = proposedSections(row, category, risk, commercial, supplier, value, contextInput, policyAssessment), release = releaseReadiness(row, risk, commercial, supplier, value);
  return Object.assign({}, row, {
    productUrl: canonicalProductUrl(first(row.productUrl, row.url)) || first(row.productUrl, row.url),
    url: canonicalProductUrl(first(row.productUrl, row.url)) || first(row.productUrl, row.url),
    productIdentity: identity,
    duplicateGroupKey: identity,
    productFamilyKey: family,
    displayFamilyKey: displayFamily,
    supplierKey: supplierKey(row),
    supplierAssessment: supplier,
    administratorPolicyAssessment: policyAssessment,
    productCategory: category.primary,
    productCategoryTags: category.tags,
    categoryScores: category.scores,
    riskAssessment: risk,
    commercialAssessment: commercial,
    profitabilityAssessment: profitability,
    commercialPriorityClass: profitability.commercialClass,
    commercialPriority: profitability.commercialPriority,
    valueAssessment: value,
    releaseReadiness: release,
    rankingEligible: risk.gatePassed,
    rankingScore: value.portfolioPriorityScore,
    recommendedDecision: !risk.gatePassed
      ? (risk.blockers.some((reason) => /api_or_static|list_or_campaign|template_or_placeholder|supplier_rejected_or_excluded/.test(reason)) ? "reject" : "hold")
      : (value.privatePlacementEligible ? "review_for_slot" : "hold_for_demand_revenue_or_value_review"),
    sectionAssignments: sections,
    primaryPlacement: sections[0] || null,
    publicPublication: false,
    automaticImport: false
  });
}

function rowQuality(rowInput) {
  const row = plain(rowInput);
  return (text(row.researchStatus) === "ready_for_admin_review" ? 1000 : 0) +
    (row.inspectionComplete === true ? 300 : 0) +
    (row.jsonLdProduct === true ? 120 : 0) +
    (row.offerPresent === true ? 90 : 0) +
    (safeProductImageUrl(first(row.imageUrl, row.imageOriginalUrl)) ? 80 : 0) +
    (text(row.price) ? 40 : 0) +
    (text(row.availability) ? 30 : 0) +
    (isSpecificProductUrl(first(row.productUrl, row.url)) ? 60 : 0);
}

function mergePair(leftInput, rightInput, reason) {
  const left = plain(leftInput), right = plain(rightInput);
  const primary = rowQuality(right) > rowQuality(left) ? right : left;
  const secondary = primary === right ? left : right;
  const merged = Object.assign({}, secondary, primary);
  const pickField = (name) => first(primary[name], secondary[name]);
  for (const name of ["productName", "title", "productUrl", "url", "imageUrl", "imageOriginalUrl", "videoUrl", "videoContentUrl", "videoEmbedUrl", "videoThumbnailUrl", "supplierId", "supplierName", "supplierSiteUrl", "supplierType", "price", "priceCurrency", "availability", "researchStatus"]) merged[name] = pickField(name);
  merged.inspectionComplete = left.inspectionComplete === true || right.inspectionComplete === true;
  merged.productPageLive = left.productPageLive !== false && right.productPageLive !== false;
  merged.sameSupplierSite = left.sameSupplierSite !== false && right.sameSupplierSite !== false;
  merged.jsonLdProduct = left.jsonLdProduct === true || right.jsonLdProduct === true;
  merged.offerPresent = left.offerPresent === true || right.offerPresent === true;
  merged.supplierEvidenceReady = left.supplierEvidenceReady === true || right.supplierEvidenceReady === true;
  merged.supplierApprovalReady = left.supplierApprovalReady === true || right.supplierApprovalReady === true;
  merged.supplierTrustScore = Math.max(Number(left.supplierTrustScore) || 0, Number(right.supplierTrustScore) || 0);
  merged.slotDecision = [left.slotDecision, right.slotDecision].find((value) => text(value) && text(value) !== "undecided") || "undecided";
  merged.decisionAt = first(left.decisionAt, right.decisionAt) || null;
  merged.decisionBy = first(left.decisionBy, right.decisionBy) || null;
  // New single-item inspections are an atomic evidence bundle. Do not fill
  // their missing fields from an older catalog card or another page preview.
  const inspected=[left,right].filter(row=>row.singleProductEvidenceVersion===1&&row.inspectionComplete===true)
    .sort((a,b)=>(Date.parse(b.inspectedAt)||0)-(Date.parse(a.inspectedAt)||0));
  if(inspected.length){
    const latest=inspected[0];
    for(const key of ["productName","title","productUrl","url","imageUrl","imageOriginalUrl","imageSource","price","priceCurrency","availability","offerPresent","jsonLdProduct","videoUrl","videoContentUrl","videoEmbedUrl","videoThumbnailUrl","videoSource","verifiedDetailPageUrl","inspectionComplete","productPageLive","sameSupplierSite","productDetailProof","productEvidenceReviewRequired","productMediaReviewReasons","productDetailEvidenceSource","researchStatus","inspectedAt","singleProductEvidenceVersion"]){
      if(Object.prototype.hasOwnProperty.call(latest,key))merged[key]=latest[key];else delete merged[key];
    }
  }
  merged.duplicateCount = Math.max(1, Number(left.duplicateCount) || 1) + Math.max(1, Number(right.duplicateCount) || 1);
  merged.duplicateReason = reason || "exact_product_identity";
  merged.duplicateUrls = Array.from(new Set(array(left.duplicateUrls).concat(array(right.duplicateUrls), [first(left.productUrl, left.url), first(right.productUrl, right.url)].filter(Boolean)).map(canonicalProductUrl).filter(Boolean))).slice(0, 20);
  return merged;
}

function mergeProductRows(existingInput, incomingInput, optionsInput) {
  const options = plain(optionsInput), limit = Math.max(1, Math.min(2000, Number(options.limit) || 300));
  const out = [], index = new Map();
  for (const raw of array(existingInput).concat(array(incomingInput))) {
    const row = plain(raw), url = canonicalProductUrl(first(row.productUrl, row.url));
    if (!url) continue;
    const normalized = Object.assign({}, row, {
      id: text(row.id) || "product_ref_" + sha256(url + "|" + first(row.productName, row.title)).slice(0, 22),
      productUrl: url,
      url,
      imageUrl: safeProductImageUrl(first(row.imageUrl, row.imageOriginalUrl)),
      imageOriginalUrl: safeProductImageUrl(first(row.imageOriginalUrl, row.imageUrl)),
      slotDecision: text(row.slotDecision) || "undecided",
      publicPublication: false,
      automaticImport: false,
      duplicateCount: Math.max(1, Number(row.duplicateCount) || 1)
    });
    const identity = productIdentity(normalized);
    if (index.has(identity)) {
      const at = index.get(identity);
      const priorUrl = canonicalProductUrl(first(out[at].productUrl, out[at].url));
      const reason = productIdFromUrl(url) ? "same_supplier_product_id" : (priorUrl === url ? "same_supplier_canonical_url" : "same_supplier_unresolved_identity");
      out[at] = mergePair(out[at], normalized, reason);
    } else {
      index.set(identity, out.length);
      out.push(normalized);
    }
    if (out.length >= limit) break;
  }
  return out;
}

function arrangeDiverseBucket(rowsInput) {
  const pending = array(rowsInput).slice(), out = [];
  let supplierRun = 0, categoryRun = 0, lastSupplier = "", lastCategory = "", lastDisplayFamily = "";
  while (pending.length) {
    const eligibleIndexes = [];
    for (let i = 0; i < pending.length; i += 1) {
      const row = pending[i], supplier = text(row.supplierKey), category = text(row.productCategory), family = text(row.displayFamilyKey);
      const noAdjacentFamily = !lastDisplayFamily || family !== lastDisplayFamily;
      const supplierOk = supplier !== lastSupplier || supplierRun < POLICY.maxSupplierRun;
      const categoryOk = category !== lastCategory || categoryRun < POLICY.maxCategoryRun;
      if (noAdjacentFamily && supplierOk && categoryOk) eligibleIndexes.push(i);
    }
    let pick = eligibleIndexes[0];
    if (pick == null) pick = pending.findIndex((row) => !lastDisplayFamily || text(row.displayFamilyKey) !== lastDisplayFamily);
    if (pick < 0) pick = pending.findIndex((row) => text(row.supplierKey) !== lastSupplier || supplierRun < POLICY.maxSupplierRun);
    if (pick < 0) pick = 0;
    const row = pending.splice(pick, 1)[0], supplier = text(row.supplierKey), category = text(row.productCategory), family = text(row.displayFamilyKey);
    supplierRun = supplier === lastSupplier ? supplierRun + 1 : 1;
    categoryRun = category === lastCategory ? categoryRun + 1 : 1;
    lastSupplier = supplier; lastCategory = category; lastDisplayFamily = family;
    out.push(row);
  }
  return out;
}

function commercialPriorityOf(rowInput) {
  const row = plain(rowInput);
  const explicit = Number(row.commercialPriority);
  if (Number.isFinite(explicit)) return explicit;
  return ProfitabilityGate.priorityOf(row);
}

function arrangeDiverse(rowsInput) {
  // Commercial class is authoritative before diversity. Diversity is applied
  // only inside the same commercial-priority bucket so a lower-value generic
  // row can never jump ahead of a verified direct/partner route merely to
  // satisfy supplier/category alternation.
  const buckets = new Map();
  for (const row of array(rowsInput)) {
    const priority = commercialPriorityOf(row);
    if (!buckets.has(priority)) buckets.set(priority, []);
    buckets.get(priority).push(row);
  }
  return Array.from(buckets.keys()).sort((a, b) => b - a).flatMap((priority) => arrangeDiverseBucket(buckets.get(priority)));
}

function assignmentKey(rowInput) {
  const row = plain(rowInput), page = lower(first(row.page, row.site, row.hub, row.hubKey)), section = first(row.sectionKey, row.section, row.slotKey, row.slot);
  return page && section ? page + "|" + section : "";
}

function deterministicFraction(seed) {
  const hex = sha256(seed).slice(0, 8);
  return parseInt(hex, 16) / 0xffffffff;
}

// Durable C-stage placements are immutable in the private ranking proposal,
// regardless of whether the original placement was made by AI or an operator.
// Classification upgrades apply to unassigned candidates; they do not evict
// a live, valid section placement or silently rewrite Front Match results.
function explicitAdministratorPlacement(rowInput) {
  const row = plain(rowInput);
  const control = plain(row.managementControl);
  const candidates = [plain(row.approvedPlacement), plain(row.selectedPlacement)];
  for (const placement of candidates) {
    const key = assignmentKey(placement);
    if (!SECTION_ORDER.includes(key)) continue;
    if (row.placementInvalid === true || placement.placementInvalid === true) continue;
    // Do not silently unassign a valid existing placement when the AI refresh
    // does not like its monetization class or category score.
    if (lower(row.slotDecision) === "slot_candidate" ||
        placement.administratorSelected === true || placement.aiSelected === true ||
        control.administratorLocked === true || control.aiReclassificationAllowed === false ||
        ["queued","publish_requested","matched","published","active"].includes(lower(plain(row.frontPublication).status))) return placement;
  }
  return {};
}

function allocatePrimaryPlacements(rowsInput) {
  const rows = array(rowsInput), counts = Object.fromEntries(SECTION_ORDER.map((key) => [key, 0]));
  const tourAuxiliaryCounts = { dining: 0 };
  const resultByRow = new Map();
  const ordered = rows.slice().sort((a, b) => {
    const aManual = assignmentKey(explicitAdministratorPlacement(a)) ? 1 : 0;
    const bManual = assignmentKey(explicitAdministratorPlacement(b)) ? 1 : 0;
    const aValue = plain(a && a.valueAssessment).privatePlacementEligible === true ? 1 : 0;
    const bValue = plain(b && b.valueAssessment).privatePlacementEligible === true ? 1 : 0;
    return bManual - aManual ||
      Number(b && b.rankingEligible === true) - Number(a && a.rankingEligible === true) ||
      commercialPriorityOf(b) - commercialPriorityOf(a) ||
      bValue - aValue ||
      Number(b && b.familyRepresentative !== false) - Number(a && a.familyRepresentative !== false) ||
      Number(b && b.rankingScore || 0) - Number(a && a.rankingScore || 0) ||
      first(a && a.productName, a && a.title).localeCompare(first(b && b.productName, b && b.title));
  });

  function place(row) {
    const decision = lower(row && row.slotDecision);
    if (["hold", "reject", "purge"].includes(decision)) {
      return Object.assign({}, row, { primaryPlacement: null, placementCapacityState: "excluded_from_active_section_capacity" });
    }
    const manual = explicitAdministratorPlacement(row), manualKey = assignmentKey(manual);
    const proposals = array(row.sectionAssignments).filter((item) => SECTION_ORDER.includes(assignmentKey(item)));
    const eligible = proposals.filter((item) => item.approvalEligible === true);
    let candidates = eligible;
    if (manualKey && SECTION_ORDER.includes(manualKey)) {
      const matched = Object.assign({}, proposals.find((item) => assignmentKey(item) === manualKey) || {}, manual, {
        key: manualKey,
        page: manualKey.split("|")[0],
        sectionKey: manualKey.split("|")[1],
        approvalEligible: true,
        valueQualified: true,
        proposalOnly: false,
        publicPublication: false
      });
      candidates = [matched].concat(eligible.filter((item) => assignmentKey(item) !== manualKey));
    } else if (plain(row.valueAssessment).privatePlacementEligible !== true) {
      candidates = [];
    }
    if (!candidates.length) {
      return Object.assign({}, row, {
        primaryPlacement: null,
        placementCapacityState: proposals.length ? "unassigned_value_or_evidence_threshold" : "unassigned_no_compatible_section"
      });
    }
    const available = candidates.filter((item) => {
      const key = assignmentKey(item);
      if (counts[key] >= SECTION_CAPACITY) return false;
      if (key === "tour|tour" && item.policyRole === "tour_right_local_dining_auxiliary" && manualKey !== key && tourAuxiliaryCounts.dining >= TOUR_RIGHT_DINING_AUTO_CAP) return false;
      return true;
    });
    if (!available.length) {
      return Object.assign({}, row, { primaryPlacement: null, placementCapacityState: "all_compatible_sections_full" });
    }
    const bestRawScore = Math.max(...available.map((item) => Number(item.score || 0)));
    const closeFit = available.filter((item) => assignmentKey(item) === manualKey || Number(item.score || 0) >= bestRawScore - 8);
    const pool = closeFit.length ? closeFit : available;
    const picked = pool.slice().sort((a, b) => {
      const aKey = assignmentKey(a), bKey = assignmentKey(b);
      const aManual = aKey === manualKey ? 10000 : 0, bManual = bKey === manualKey ? 10000 : 0;
      const aLoadPenalty = (counts[aKey] / SECTION_CAPACITY) * 5;
      const bLoadPenalty = (counts[bKey] / SECTION_CAPACITY) * 5;
      const aScore = aManual + Number(a.score || 0) - aLoadPenalty + deterministicFraction(text(row.productIdentity) + "|" + aKey) * 0.01;
      const bScore = bManual + Number(b.score || 0) - bLoadPenalty + deterministicFraction(text(row.productIdentity) + "|" + bKey) * 0.01;
      return bScore - aScore || SECTION_ORDER.indexOf(aKey) - SECTION_ORDER.indexOf(bKey);
    })[0];
    const key = assignmentKey(picked);
    counts[key] += 1;
    if (key === "tour|tour" && picked.policyRole === "tour_right_local_dining_auxiliary" && manualKey !== key) tourAuxiliaryCounts.dining += 1;
    const placement = Object.assign({}, picked, {
      capacity: SECTION_CAPACITY,
      occupiedAfterProposal: counts[key],
      allocationPolicy: manualKey === key ? "administrator_selected_preserved" : "audience_revenue_value_and_section_fit_with_capacity_ceiling",
      proposalOnly: manualKey === key ? false : true,
      publicPublication: false
    });
    return Object.assign({}, row, {
      primaryPlacement: placement,
      sectionAssignments: [placement].concat(proposals.filter((item) => assignmentKey(item) !== key)),
      placementCapacityState: "within_capacity"
    });
  }

  ordered.forEach((row) => resultByRow.set(row, place(row)));
  return {
    products: rows.map((row) => resultByRow.get(row) || row),
    counts,
    capacity: SECTION_CAPACITY,
    unassigned: Array.from(resultByRow.values()).filter((row) => !["hold","reject","purge"].includes(lower(row && row.slotDecision)) && !row.primaryPlacement).length,
    overflow: Object.fromEntries(Object.entries(counts).filter(([, count]) => count > SECTION_CAPACITY)),
    tourAuxiliaryCounts: Object.assign({}, tourAuxiliaryCounts),
    tourDiningAutomaticCap: TOUR_RIGHT_DINING_AUTO_CAP
  };
}

function buildSectionQueues(rankedInput) {
  const queues = Object.fromEntries(SECTION_ORDER.map((key) => [key.replace("|", ":"), []]));
  for (const product of array(rankedInput).filter((row) => row.rankingEligible === true && row.familyRepresentative !== false)) {
    const assignment = plain(product.primaryPlacement);
    if (assignment.approvalEligible !== true) continue;
    const assignmentId = assignmentKey(assignment);
    if (!assignmentId) continue;
    const key = assignment.page + ":" + assignment.sectionKey;
    if (!queues[key]) queues[key] = [];
    if (queues[key].length >= SECTION_CAPACITY) continue;
    queues[key].push(Object.assign({}, product, { targetAssignment: assignment }));
  }
  const output = {}, counts = {};
  for (const [key, rows] of Object.entries(queues)) {
    const ordered = arrangeDiverse(rows.sort((a, b) =>
      commercialPriorityOf(b) - commercialPriorityOf(a) ||
      Number(b.targetAssignment && b.targetAssignment.score || 0) - Number(a.targetAssignment && a.targetAssignment.score || 0) ||
      Number(b.rankingScore || 0) - Number(a.rankingScore || 0) ||
      first(a.productName, a.title).localeCompare(first(b.productName, b.title))
    ));
    output[key] = ordered.map((row, index) => ({
      position: index + 1,
      id: text(row.id),
      productIdentity: text(row.productIdentity),
      displayFamilyKey: text(row.displayFamilyKey),
      supplierKey: text(row.supplierKey),
      supplierName: text(row.supplierName),
      productName: first(row.productName, row.title),
      productUrl: first(row.productUrl, row.url),
      imageUrl: first(row.imageUrl, row.imageOriginalUrl),
      category: text(row.productCategory),
      rankingScore: Number(row.rankingScore) || 0,
      audienceDemandScore: Number(plain(row.valueAssessment).audience && plain(row.valueAssessment).audience.audienceDemandScore || 0),
      revenueOpportunityScore: Number(plain(row.valueAssessment).revenue && plain(row.valueAssessment).revenue.revenueOpportunityScore || 0),
      revenuePriorityState: text(plain(row.valueAssessment).revenue && plain(row.valueAssessment).revenue.revenuePriorityState),
      commercialPriorityClass: text(row.commercialPriorityClass),
      commercialPriority: commercialPriorityOf(row),
      profitabilityState: text(plain(row.profitabilityAssessment).state),
      assignment: row.targetAssignment,
      proposalOnly: true,
      publicPublication: false
    }));
    counts[key] = output[key].length;
  }
  return { queues: output, counts };
}

function markFamilyRepresentatives(evaluatedInput) {
  const rows = array(evaluatedInput), representativeByFamily = new Map(), familySizes = new Map();
  for (const row of rows) {
    const key = text(row.productFamilyKey) || text(row.productIdentity);
    familySizes.set(key, (familySizes.get(key) || 0) + 1);
    if (!representativeByFamily.has(key)) representativeByFamily.set(key, text(row.id));
  }
  return rows.map((row) => {
    const key = text(row.productFamilyKey) || text(row.productIdentity), representativeId = representativeByFamily.get(key) || text(row.id);
    const representative = text(row.id) === representativeId;
    return Object.assign({}, row, {
      familyRepresentative: representative,
      familyRepresentativeId: representativeId || null,
      familyVariant: !representative,
      familyVariantCount: Math.max(0, Number(familySizes.get(key) || 1) - 1),
      familyVariantReason: representative ? null : "same_supplier_product_family_variant"
    });
  });
}

function buildPortfolio(rowsInput, contextInput) {
  const inputRows = array(rowsInput), merged = mergeProductRows([], inputRows, { limit: Math.max(300, inputRows.length) });
  const effectiveContext = portfolioContext(merged, contextInput);
  const evaluatedBase = merged.map((row) => evaluateProduct(row, effectiveContext)).sort((a, b) =>
    Number(b.rankingEligible === true) - Number(a.rankingEligible === true) ||
    commercialPriorityOf(b) - commercialPriorityOf(a) ||
    Number(b.rankingScore || 0) - Number(a.rankingScore || 0) ||
    Number(b.riskAssessment && b.riskAssessment.qualityScore || 0) - Number(a.riskAssessment && a.riskAssessment.qualityScore || 0) ||
    first(a.productName, a.title).localeCompare(first(b.productName, b.title))
  );
  const evaluated = markFamilyRepresentatives(evaluatedBase);
  const allocation = allocatePrimaryPlacements(evaluated);
  const allocated = allocation.products;
  const eligible = arrangeDiverse(allocated.filter((row) => row.rankingEligible === true && row.familyRepresentative !== false));
  const variants = allocated.filter((row) => row.familyVariant === true);
  const held = allocated.filter((row) => row.familyVariant !== true && row.rankingEligible !== true);
  const ranked = eligible.concat(variants, held).map((row, index) => Object.assign({}, row, {
    rank: row.rankingEligible === true ? index + 1 : null,
    reviewOrder: index + 1
  }));
  const sectionPortfolio = buildSectionQueues(eligible);
  return {
    version: VERSION,
    policy: POLICY,
    products: ranked,
    sectionQueues: sectionPortfolio.queues,
    summary: {
      input: inputRows.length,
      exactDuplicatesRemoved: Math.max(0, inputRows.length - merged.length),
      uniqueProducts: merged.length,
      familyRepresentatives: evaluated.filter((row) => row.familyRepresentative === true).length,
      familyVariantsSuppressed: variants.length,
      rankingEligible: eligible.length,
      riskHeld: held.length,
      supplierEvidenceReady: ranked.filter((row) => row.supplierAssessment && row.supplierAssessment.evidenceReady === true).length,
      contractReady: ranked.filter((row) => row.commercialAssessment && row.commercialAssessment.contractReady === true).length,
      payableRevenueRightVerified: ranked.filter((row) => plain(row.valueAssessment).revenue && plain(row.valueAssessment).revenue.payableRevenueRightVerified === true).length,
      audienceQualified: ranked.filter((row) => plain(row.valueAssessment).audience && plain(row.valueAssessment).audience.audienceQualified === true).length,
      privatePlacementValueEligible: ranked.filter((row) => plain(row.valueAssessment).privatePlacementEligible === true).length,
      revenueReviewRequired: ranked.filter((row) => plain(row.valueAssessment).privatePlacementEligible === true && !(row.commercialAssessment && row.commercialAssessment.contractReady === true)).length,
      highValuePriority: ranked.filter((row) => Number(row.rankingScore || 0) >= 58).length,
      profitabilityGatePassed: ranked.filter((row) => plain(row.profitabilityAssessment).gatePassed === true).length,
      profitabilityHeld: ranked.filter((row) => plain(row.profitabilityAssessment).applicable === true && plain(row.profitabilityAssessment).gatePassed !== true).length,
      directCommerceVerified: ranked.filter((row) => text(row.commercialPriorityClass) === "DIRECT_COMMERCE_VERIFIED").length,
      formalPartnersPriority: ranked.filter((row) => text(row.commercialPriorityClass) === "FORMAL_PARTNER").length,
      activeAffiliatesPriority: ranked.filter((row) => text(row.commercialPriorityClass) === "AFFILIATE_ACTIVE").length,
      releaseReady: ranked.filter((row) => row.releaseReadiness && row.releaseReadiness.releaseEligible === true).length,
      proposedPlacementProducts: eligible.filter((row) => array(row.sectionAssignments).length > 0).length,
      assignedPlacementProducts: eligible.filter((row) => !!row.primaryPlacement).length,
      sectionCounts: sectionPortfolio.counts,
      primaryPlacementCounts: allocation.counts,
      sectionCapacity: allocation.capacity,
      sectionCapacityUnassigned: allocation.unassigned,
      sectionCapacityOverflow: allocation.overflow
    }
  };
}

function isReviewableProduct(rowInput) {
  const row = plain(rowInput), url = first(row.productUrl, row.url), name = first(row.productName, row.title);
  if (!safeHttpsUrl(url) || isNonCommercialReferenceUrl(url) || isStaticOrApiUrl(url) || isListOrCampaignUrl(url) || isGenericProductName(name)) return false;
  return row.jsonLdProduct === true || isSpecificProductUrl(url);
}

module.exports = {
  VERSION,
  POLICY,
  CATEGORY_KEYS,
  FRONT_SECTION_KEYS,
  AI_AUTO_BALANCE_GROUPS,
  VALUE_WEIGHTS,
  canonicalProductUrl,
  safeProductImageUrl,
  isTemplateOrPlaceholderUrl,
  productIdFromUrl,
  productIdentity,
  productFamilyKey,
  displayFamilyKey,
  supplierKey,
  isSpecificProductUrl,
  isNonCommercialReferenceUrl,
  isReviewableProduct,
  isGenericProductName,
  normalizeFamilyTitle,
  classifyCategory,
  strictPlacementFamily,
  strictPlacementSectionKeys,
  tourRightProfile,
  supplierAssessment,
  riskAssessment,
  commercialAssessment,
  audienceValueAssessment,
  revenueValueAssessment,
  portfolioValueAssessment,
  portfolioContext,
  evaluateProduct,
  mergeProductRows,
  commercialPriorityOf,
  arrangeDiverse,
  allocatePrimaryPlacements,
  buildSectionQueues,
  markFamilyRepresentatives,
  buildPortfolio
};
