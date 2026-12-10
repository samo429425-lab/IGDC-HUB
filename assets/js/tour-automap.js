// tour-automap.js (PRODUCTION v7.3 - Canonical product authority + legacy detail fallback)
// - Right panel/mobile rail cards use the same internal /content.html?id=... route as Home cards
// - Only actual product/booking-detail destinations are eligible for the Tour right rail
// - Live Tour cards without an explicit id receive the exact same deterministic id as content-engine.js
// - Hosts that explicitly refuse IGDC framing are removed before they can open a dead grey page
// - Legacy .thumb-grid[data-psom-key="tour"] is disabled so it cannot push the index/slots
// - Main external tour .link-btn anchors open in the IGDC contained viewer; dynamic outbound rail links keep legacy top navigation
// - Revenue autohook loader is preserved

(function () {
  "use strict";

  if (window.__TOUR_RIGHTPANEL_AUTOMAP_V73__) return;
  window.__TOUR_RIGHTPANEL_AUTOMAP_V73__ = true;

  const HUB = "tour";
  const SNAPSHOT_URL = "/data/tour-snapshot.json";
  const FEED_URL = ""; // No non-IP fallback for the tour offer rail.

  const RIGHT_PANEL_ID = "rightAutoPanel";
  const RIGHT_SLOT_COUNT = 200;
  const RENDER_BATCH = 12;
  const SOURCE_SCAN_LIMIT = RIGHT_SLOT_COUNT + 40;

  const MOBILE_RAIL_ID = "tour-mobile-rail";
  const MOBILE_LIST_SEL = "#tour-mobile-rail .list";
  const MOBILE_LIMIT = 200;

  const MOBILE_CSS_ID = "tour-mobile-rail-cap-v2";

  const CONTAINED_VIEWER_SRC = '/assets/js/igdc-contained-external-viewer.js?v=20261011-commerce-contained-v2';
  const CONTAINED_VIEWER_SCRIPT_ID = 'igdc-contained-viewer-loader-network-tour-v8';
  const CONTAINED_THEME_ID = 'igdc-contained-toolbar-network-tour-theme-v6';

  function ensureContainedToolbarTheme(){
    if (document.getElementById(CONTAINED_THEME_ID)) return;
    const style = document.createElement('style');
    style.id = CONTAINED_THEME_ID;
    style.textContent = `
#igdc-contained-external-viewer .igdc-contained-bar{
  background:#cce89a !important;
  color:#16365c !important;
  border-bottom-color:#9dbd69 !important;
}
#igdc-contained-external-viewer .igdc-contained-back{
  background:#eff8df !important;
  color:#16365c !important;
  border-color:#94b861 !important;
}
#igdc-contained-external-viewer .igdc-contained-back:hover{
  background:#c3df86 !important;
  border-color:#7fa34f !important;
}
#igdc-contained-external-viewer .igdc-contained-back:active{
  background:#b7d679 !important;
}
#igdc-contained-external-viewer .igdc-contained-title{
  color:#16365c !important;
}
#igdc-contained-external-viewer .igdc-contained-host{
  color:#355b78 !important;
}
`;
    (document.head || document.documentElement).appendChild(style);
  }

  function ensureContainedViewer(){
    ensureContainedToolbarTheme();
    if (window.IGDCContainedViewer && Number(window.IGDCContainedViewer.version || 0) >= 10 && typeof window.IGDCContainedViewer.open === 'function') {
      return Promise.resolve(window.IGDCContainedViewer);
    }
    if (window.__IGDC_NETWORK_TOUR_VIEWER_V8_PROMISE__) return window.__IGDC_NETWORK_TOUR_VIEWER_V8_PROMISE__;

    window.__IGDC_NETWORK_TOUR_VIEWER_V8_PROMISE__ = new Promise(function(resolve, reject){
      let script = document.getElementById(CONTAINED_VIEWER_SCRIPT_ID);
      const finish = function(){
        if (window.IGDCContainedViewer && Number(window.IGDCContainedViewer.version || 0) >= 10 && typeof window.IGDCContainedViewer.open === 'function') {
          ensureContainedToolbarTheme();
          resolve(window.IGDCContainedViewer);
        } else {
          reject(new Error('IGDC contained viewer unavailable'));
        }
      };
      if (script) {
        if (script.dataset.loaded === '1') { finish(); return; }
        script.addEventListener('load', finish, { once:true });
        script.addEventListener('error', function(){ reject(new Error('IGDC contained viewer load failed')); }, { once:true });
        return;
      }
      script = document.createElement('script');
      script.id = CONTAINED_VIEWER_SCRIPT_ID;
      script.src = CONTAINED_VIEWER_SRC;
      script.async = true;
      script.dataset.igdcContainedViewer = '1';
      script.addEventListener('load', function(){ script.dataset.loaded = '1'; finish(); }, { once:true });
      script.addEventListener('error', function(){ reject(new Error('IGDC contained viewer load failed')); }, { once:true });
      (document.head || document.documentElement).appendChild(script);
    }).catch(function(err){
      window.__IGDC_NETWORK_TOUR_VIEWER_V8_PROMISE__ = null;
      throw err;
    });

    return window.__IGDC_NETWORK_TOUR_VIEWER_V8_PROMISE__;
  }


  // Prime the existing viewer AFTER the first paint, never ahead of product images.
  // A first click then reuses the same loader promise and preserves its navigation policy.
  function warmFrontProductViewer(){
    function start(){
      if(document.hidden)return;
      ensureContainedViewer().catch(function(){});
    }
    function schedule(){
      if(typeof window.requestIdleCallback==='function')window.requestIdleCallback(start,{timeout:2000});
      else window.setTimeout(start,450);
    }
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',schedule,{once:true});
    else schedule();
  }
  warmFrontProductViewer();
  // Product intent warmup: the existing viewer starts loading BEFORE the
  // eventual click, but the real seller URL and navigation policy remain unchanged.
  // Hover/focus/touch are passive; do not block image fetches or open pages.
  (function warmViewerOnProductIntent(){
    var selector='a[data-igdc-source-url]';
    var pending=false, ready=false, lastFailure=0;
    function onIntent(event){
      if(ready || pending || Date.now()-lastFailure<2500)return;
      var target=event && event.target;
      if(!target || !target.closest || !target.closest(selector))return;
      pending=true;
      ensureContainedViewer().then(function(){
        ready=true;
        document.removeEventListener('pointerover',onIntent);
        document.removeEventListener('focusin',onIntent);
        document.removeEventListener('touchstart',onIntent);
      }).catch(function(){lastFailure=Date.now();}).then(function(){pending=false;});
    }
    document.addEventListener('pointerover',onIntent,{passive:true});
    document.addEventListener('focusin',onIntent,{passive:true});
    document.addEventListener('touchstart',onIntent,{passive:true});
  })();

  function $(sel, root = document) { return root.querySelector(sel); }
  function byId(id) { return document.getElementById(id); }

  function pick(it, keys) {
    for (const k of keys) {
      const v = it && it[k];
      if (typeof v === "string" && v.trim()) return v.trim();
      if (typeof v === "number" && Number.isFinite(v)) return String(v);
    }
    return "";
  }

  function pickId(it){ return pick(it, ["id", "contentId", "productId", "itemId", "sku", "code", "pid", "candidateId", "candidate_id"]); }

  const PRODUCT_ID_QUERY_KEYS = new Set([
    "goodsno","goods_no","goodsid","goods_id","productno","product_no","productid","product_id",
    "itemno","item_no","itemid","item_id","prdno","prd_no","sku","skuid","code","idx","no",
    "hotelid","hotel_id","roomid","room_id","activityid","activity_id","tourid","tour_id",
    "ticketid","ticket_id","packageid","package_id","bookingid","booking_id","offerid","offer_id"
  ]);

  function pad3(n){
    const x = Number(n);
    if (!Number.isFinite(x) || x <= 0) return "001";
    return String(Math.floor(x)).padStart(3, "0");
  }

  function numberFromUrl(url){
    try {
      const parsed = new URL(String(url || ""), window.location.origin);
      const last = (parsed.pathname.split("/").filter(Boolean).pop() || "");
      const m = last.match(/(\d+)/);
      return m ? Number(m[1]) : null;
    } catch(e) {
      const m = String(url || "").match(/(\d+)(?!.*\d)/);
      return m ? Number(m[1]) : null;
    }
  }

  // IMPORTANT: keep generated ids byte-for-byte compatible with
  // content-engine.js stableIdForItem().  In particular, the engine derives
  // the numeric fallback from item.url -> item.link -> item.href, not from an
  // affiliate alias.  Using a different URL here can resolve the clicked card
  // to a different snapshot item.
  function stableTourContentId(it, collection, index){
    const explicit = pickId(it);
    if (explicit) return explicit;
    const base = collection || "items";
    const stableUrl = pick(it, ["url", "link", "href"]);
    const n = Number(it && (it.priority || it.order || it.rank)) || numberFromUrl(stableUrl) || (Number(index) + 1) || 1;
    return base + "-" + pad3(n);
  }

  function isExternal(url){ return /^https?:\/\//i.test(String(url || "")); }
  function isBadUrl(url){
    const u = String(url || "").trim();
    return !u || u === "#" || /^javascript:/i.test(u) || /^about:blank$/i.test(u);
  }
  function isExampleUrl(url){
    const u = String(url || "").trim();
    if (!u) return false;
    try { return /(^|\.)example\.(com|org|net)$/i.test(new URL(u, window.location.origin).hostname); }
    catch(e){ return /example\.(com|org|net)/i.test(u); }
  }

  function isSpecificTravelInventoryTail(value){
    const tail = String(value || "").replace(/\/+$/, "").replace(/\.(?:html?|php|aspx?|jsp)$/i, "").toLowerCase();
    if (!tail) return false;
    const flat = tail.replace(/\//g, "-");
    const parts = tail.split("/").filter(Boolean);
    if (/^(?:about(?:-us)?|company|operator|agency|provider|partner|partners|contact|support|help|faq|home|main|index|overview|information|info)(?:-|$)/i.test(flat)) return false;
    if (/(?:^|-)(?:blog|news|article|guide|guides|destination|destinations|collection|collections|category|categories|search|listing|list|directory|deals?|offers?|promotions?|promo|campaigns?)(?:-|$)/i.test(flat)) return false;
    if (/^(?:spring|summer|autumn|fall|winter|season|seasonal)[-_]?(?:19|20)\d{2}$/i.test(flat) || /^(?:page|p)[-_]?\d+$/i.test(flat) || /^\d+$/.test(flat)) return false;
    const meaningful = parts.filter(function(part){ return !/^[a-z]{2}(?:-[a-z]{2})?$/i.test(part) && !/^(?:all|best|popular|featured|special|new|top)$/i.test(part); });
    return meaningful.length > 0;
  }

  function isSpecificTourDestination(value){
    const raw = String(value || "").trim();
    if (isBadUrl(raw) || isExampleUrl(raw)) return false;
    try {
      const url = new URL(raw, window.location.origin);
      if (!/^https?:$/i.test(url.protocol) || !url.hostname) return false;
      const path = decodeURIComponent(url.pathname || "/").replace(/\/{2,}/g, "/").replace(/\/+$/, "") || "/";
      const lowPath = path.toLowerCase();
      if(url.origin===window.location.origin&&lowPath==="/distribution-center/product.html"&&url.searchParams.get("country")==="KR"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(url.searchParams.get("id")||""))return true;
      const queryHasProductId = Array.from(url.searchParams.entries()).some(function(pair){
        return PRODUCT_ID_QUERY_KEYS.has(String(pair[0] || "").toLowerCase()) && String(pair[1] || "").trim();
      });
      // A product-looking query parameter is not sufficient on a provider,
      // host, agency or operator profile page (for example /hosts/123?goodsid=).
      // Keep query-based legacy retail detail pages valid, but never promote a
      // travel-company/profile route as inventory.
      if (/(?:^|\/)(?:hosts?|providers?|operators?|agencies?|partners?|company|about)(?:\/|$)/i.test(lowPath)) return false;
      if (queryHasProductId) return true;
      if (path === "/") return false;
      if (/(?:^|\/)(?:search|category|categories|catalog|collection|collections|best|event|events|home|main|travel|shop|store|list|destinations?|things-to-do)(?:\/|$)/i.test(lowPath)) return false;
      if (/(?:^|[?&])(?:category|cate|search|keyword|destination|city|region|sort|page)=/i.test(url.search)) return false;
      if (/\/(?:dp\/prod|i\/item|goods\/view|product\/detail|products?\/[^/?#]{2,}|items?\/[^/?#]{2,}|goods\/(?:view|detail)\/[^/?#]{1,}|prd\/[^/?#]{1,}|(?:pck|package|packages?|booking|reservation)\/detail\/[^/?#]{1,}|detail\/[^/?#]{2,})/i.test(lowPath)) return true;
      if (/(?:goods_view|product_view|item_view|prd_view|goods_detail|product_detail|item_detail|shopdetail)\.(?:php|html?|aspx?|jsp)$/i.test(lowPath)) return true;
      const travel = lowPath.match(/\/(hotels?|resorts?|rooms?|stays?|propert(?:y|ies)|activit(?:y|ies)|attractions?|experiences?|tours?|tickets?|cruises?|packages?|car-rental|cars|golf-course|tee-time|ski-resort|spa|wellness|marina|boat-tour|yacht-charter|diving|surfing|rafting|restaurants?|dining|reservation)\/(.+)$/i);
      if (travel && isSpecificTravelInventoryTail(travel[2])) return true;
      const explicitTravelDetail = lowPath.match(/\/(?:hotel-detail|hotel-information|property-detail|activity-detail|attraction-detail|tour-detail|ticket-detail|booking-detail|restaurant-detail|dining-detail)\/(.+)$/i);
      if (explicitTravelDetail && isSpecificTravelInventoryTail(explicitTravelDetail[1])) return true;
      return false;
    } catch(e) { return false; }
  }

  function nestedTourDestination(it){
    const rr = it && it.researchReadiness && typeof it.researchReadiness === "object" ? it.researchReadiness : null;
    const sources = [
      it && it.productCard,
      rr && rr.productCard,
      it && it.directCommerceListing,
      it && it.brokerageContract
    ];
    for (const source of sources) {
      if (!source || typeof source !== "object") continue;
      const value = pick(source, ["checkoutUrl","paymentUrl","purchaseUrl","orderUrl","externalProductUrl","officialProductUrl","productUrl","productPageUrl","detailUrl","destinationUrl","url","href","link"]);
      if (isSpecificTourDestination(value)) return value;
    }
    return "";
  }

  function canonicalPublishedProductDestination(it){
    if (!it || typeof it !== "object") return "";
    const publication = it.canonicalPublication && typeof it.canonicalPublication === "object" ? it.canonicalPublication : null;
    if (!publication || String(publication.status || "").toLowerCase() !== "published" || !String(publication.candidateId || "").trim()) return "";
    const directKeys = [
      "externalProductUrl","officialProductUrl","productUrl","product_url","productPageUrl","detailUrl","productLink","displayUrl",
      "checkoutUrl","paymentUrl","purchaseUrl","orderUrl","sourceUrl","source_url","url","href","link"
    ];
    for (const key of directKeys) {
      const value = pick(it,[key]);
      // A published candidate still needs an inventory/detail destination on
      // the Tour rail. Provider home/category pages stay out of the slot so a
      // later research pass can supply the actual hotel/ticket/tour product.
      if (!isSpecificTourDestination(value)) continue;
      return value;
    }
    return "";
  }

  function centerDetailPath(item) {
    const id=String(item?.id||'');
    if(item?.centerSource!==true&&!/^center:/i.test(id))return null;
    if(item?.centerSource!==true||!/^center:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return '';
    const expected='/distribution-center/product.html?id='+id.slice(7)+'&country=KR';
    const links=[item.url,item.link,item.href,item.productUrl,item.sourceUrl].filter(Boolean);
    return links.length&&links.every(x=>x===expected)?expected:'';
  }
  function pickProductDestination(it){
    if (!it || typeof it !== "object") return "";
    const center=centerDetailPath(it);if(center!==null)return center;
    const canonical = canonicalPublishedProductDestination(it);
    if (canonical) return canonical;
    const directKeys = [
      // Legacy/non-canonical fallback keeps the strict route classifier.
      "externalProductUrl","officialProductUrl","productUrl","product_url","productPageUrl","detailUrl","productLink","displayUrl",
      "checkoutUrl","paymentUrl","purchaseUrl","orderUrl",
      "affiliateOutboundUrl","affiliate_outbound_url","externalOutboundUrl","external_outbound_url"
    ];
    for (const key of directKeys) {
      const value = pick(it, [key]);
      if (isSpecificTourDestination(value)) return value;
    }
    const nested = nestedTourDestination(it);
    if (nested) return nested;
    for (const key of ["url","href","link","contentUrl","pageUrl"]) {
      const value = pick(it, [key]);
      if (isSpecificTourDestination(value)) return value;
    }
    return "";
  }
  function contentHref(id){ return id ? ("/content.html?id=" + encodeURIComponent(id)) : ""; }
  function resolveItemHref(item){
    if (item && item.__igdcReserve === true) return "";
    const center=centerDetailPath(item);if(center!==null)return center;
    // Use the exact booking/product detail URL approved in Admin.  A generated
    // content id can point at a stale or missing snapshot row and must not win.
    if (item && isSpecificTourDestination(item.sourceUrl)) return item.sourceUrl;
    return item && item.id ? contentHref(item.id) : "";
  }

  function normalizeItems(raw, collection) {
    const arr = Array.isArray(raw) ? raw : [];
    const out = [];
    for (let index = 0; index < arr.length; index++) {
      const it = arr[index];
      if (it && !it.canonicalPublication && !it.realProduct && (it.sample===true || it.placeholder===true || it.isSample===true || it.type==='placeholder' || it.type==='sample')) {
        const slot = Number(it.slot || it.slotId || index+1);
        out.push({id:'tour-sample-'+slot,title:'Loading '+slot,thumb:'/assets/images/commerce-slot-sample.svg',sourceUrl:'',__igdcReserve:true});
        if(out.length >= SOURCE_SCAN_LIMIT) break;
        continue;
      }
      const title = pick(it, ["title", "name", "label", "caption"]);
      const thumb = pick(it, ["thumb", "image", "imageUrl", "imageOriginalUrl", "thumbnail", "thumbnail_url", "img", "photo", "cover", "coverUrl", "thumbnailUrl"]);
      const sourceUrl = pickProductDestination(it);
      const id = stableTourContentId(it, collection, index);
      const genericTitle = /^(?:본문\s*바로가기|바로가기|홈|메인|여행\s*홈|여행,?\s*액티비티,?\s*투어,?\s*렌트카\s*예약|more|view|home|main|travel)$/i.test(String(title || "").replace(/\s+/g," ").trim());
      // The Tour rail is a transaction/detail surface. Do not publish a card
      // whose only destination is a provider/profile/listing route or whose
      // scraped title is site chrome rather than the actual inventory title.
      if (!title || genericTitle || !thumb || !sourceUrl || !id) continue;
      out.push({
        id, title, thumb, centerSource:it.centerSource===true, link: it.centerSource===true?sourceUrl:contentHref(id), sourceUrl,
        affiliateOutboundUrl: pick(it, ["affiliateOutboundUrl","affiliate_outbound_url"]),
        externalOutboundUrl: pick(it, ["externalOutboundUrl","external_outbound_url"])
      });
      if (out.length >= SOURCE_SCAN_LIMIT) break;
    }
    return out;
  }

  async function fetchJson(url) {
    try {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) return null;
      return await r.json();
    } catch {
      return null;
    }
  }

  // Start the canonical IP-scoped Tour request while the document is parsing.
  // This promise is page-local; failures may retry on the existing load trigger.
  let initialTourSnapshotPromise = fetchJson(SNAPSHOT_URL);

  function disablePsomThumbGrid() {
    const grids = document.querySelectorAll('.thumb-grid[data-psom-key="tour"]');
    grids.forEach(function(grid){
      grid.innerHTML = "";
      grid.style.display = "none";
      grid.setAttribute("data-psom-mode", "disabled");
      grid.setAttribute("data-disabled", "1");
      grid.setAttribute("aria-hidden", "true");
    });
  }

  function installExternalTopNavigation(){
    if (window.__IGDC_TOUR_TOP_NAV_INSTALLED__) return;
    window.__IGDC_TOUR_TOP_NAV_INSTALLED__ = true;
    document.addEventListener('click', function(ev){
      const a = ev.target && ev.target.closest && ev.target.closest('a.link-btn[href^="http"], a[data-igdc-external="top"][href^="http"]');
      if (!a) return;
      const href = a.href;
      if (!href) return;
      ev.preventDefault();
      if (a.matches('a.link-btn[href^="http"]')) {
        ev.stopPropagation();
        if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
        const label = String(a.textContent || '').replace(/\s+/g, ' ').trim();
        ensureContainedViewer().then(function(viewer){
          viewer.open(href, { label: label, kind: 'tour' });
        }).catch(function(err){
          console.warn('[IGDC][Tour] contained viewer load failed:', err && err.message ? err.message : err);
        });
        return;
      }
      try { (window.top || window).location.assign(href); }
      catch(e){ window.location.href = href; }
    }, true);
  }

  const FRAME_CHECK_ENDPOINT = "/.netlify/functions/tour-page-proxy?action=frame-check&url=";
  const FRAME_CACHE_PREFIX = "igdc:tour:frame-host:v2:";
  const frameCheckPromises = new Map();
  const blockedFrameHosts = new Set();
  let renderedItems = [];

  function destinationHost(value){
    try { return new URL(String(value || ""), window.location.origin).hostname.toLowerCase(); }
    catch(e) { return ""; }
  }

  function readFrameHostCache(host){
    if (!host) return null;
    try {
      const raw = sessionStorage.getItem(FRAME_CACHE_PREFIX + host);
      if (!raw) return null;
      const row = JSON.parse(raw);
      if (!row || Date.now() - Number(row.at || 0) > 6 * 60 * 60 * 1000) return null;
      return row.allowed === true;
    } catch(e) { return null; }
  }

  function writeFrameHostCache(host, allowed){
    if (!host) return;
    try { sessionStorage.setItem(FRAME_CACHE_PREFIX + host, JSON.stringify({ at:Date.now(), allowed:allowed === true })); } catch(e) {}
  }

  function frameAllowedInsideIgdc(url){
    if (!isExternal(url)) return Promise.resolve(true);
    const host = destinationHost(url);
    if (!host) return Promise.resolve(false);
    const cached = readFrameHostCache(host);
    if (cached !== null) return Promise.resolve(cached);
    if (frameCheckPromises.has(host)) return frameCheckPromises.get(host);

    const promise = fetch(FRAME_CHECK_ENDPOINT + encodeURIComponent(url), { cache:"no-store", credentials:"same-origin" })
      .then(function(r){ return r.ok ? r.json() : null; })
      .then(function(data){
        // Only an explicit X-Frame-Options/CSP denial is grounds to remove a
        // card.  A probe timeout is unknown, not a rejection.
        const allowed = !(data && data.ok === true && data.directAllowed === false);
        writeFrameHostCache(host, allowed);
        if (!allowed) blockedFrameHosts.add(host);
        return allowed;
      })
      .catch(function(){
        // Network probe failure must not misclassify a legitimate seller.
        return true;
      })
      .finally(function(){ frameCheckPromises.delete(host); });

    frameCheckPromises.set(host, promise);
    return promise;
  }

  function filteredRenderableItems(items){
    // A legitimate seller/booking page must not disappear merely because the
    // remote host blocks iframe embedding.  Navigation can safely fall back to
    // the exact product page at top level.
    return (items || []).slice(0, RIGHT_SLOT_COUNT);
  }

  function rerenderAfterFrameGate(){
    const safe = filteredRenderableItems(renderedItems);
    renderMobileRail(safe);
    renderRightPanel(safe);
  }

  async function preflightFrameHosts(items){
    const firstByHost = new Map();
    (items || []).forEach(function(item){
      const host = destinationHost(item && item.sourceUrl);
      if (host && !firstByHost.has(host)) firstByHost.set(host, item.sourceUrl);
    });
    const urls = Array.from(firstByHost.values());
    if (!urls.length) return;
    let cursor = 0;
    async function worker(){
      while(cursor < urls.length){
        const index = cursor++;
        await frameAllowedInsideIgdc(urls[index]);
      }
    }
    const workers = [];
    const workerCount = Math.min(3, urls.length);
    for(let i=0;i<workerCount;i++) workers.push(worker());
    await Promise.all(workers);
    rerenderAfterFrameGate();
  }

  function deferFramePreflight(items){
    const task = function(){ preflightFrameHosts(items); };
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(task, { timeout: 1800 });
    else setTimeout(task, 500);
  }

  function gateCardNavigation(ev, item, href){
    const sourceUrl = item && item.sourceUrl;
    if (!sourceUrl || !isExternal(sourceUrl)) return;
    ev.preventDefault();
    ensureContainedViewer().then(function(viewer){
      // The contained viewer owns X-Frame/CSP handling and proxy fallback.
      // A blocked third-party frame must never replace the IGDC top-level page.
      return viewer.open(sourceUrl, { label:item.title || '', kind:'commerce-product', pushHistory:true });
    }).catch(function(err){
      try{console.warn('[IGDC][Tour] product viewer unavailable:',err&&err.message?err.message:err);}catch(_e){}
    });
  }

  function ensureMobileCss() {
    if (document.getElementById(MOBILE_CSS_ID)) return;
    const style = document.createElement("style");
    style.id = MOBILE_CSS_ID;
    style.textContent = `
/* Mobile rail cards should look IDENTICAL to right panel cards */
#${MOBILE_RAIL_ID} .list{ display:flex; gap:12px; overflow-x:auto; scroll-snap-type:x proximity; -webkit-overflow-scrolling:touch; }
#${MOBILE_RAIL_ID} .ad-box{ position:relative; flex:0 0 220px; aspect-ratio: 4 / 5; border-radius:8px; overflow:hidden; background:#fff; border:1px solid #d7dce1; scroll-snap-align:start; }
#${MOBILE_RAIL_ID} .ad-box > a{ display:block; width:100%; height:100%; text-decoration:none; color:inherit; position:relative; }
#${MOBILE_RAIL_ID} .ad-box img{ display:block; width:100%; height:100%; object-fit:cover; }
#${MOBILE_RAIL_ID} .ad-box .tour-card-title{
  position:absolute; left:0; right:0; bottom:0;
  padding:6px 10px;
  font-size:14px; line-height:1.15; font-weight:800;
  color:#fff;
  background:linear-gradient(to top, rgba(0,0,0,.62), rgba(0,0,0,0));
  text-shadow:0 1px 2px rgba(0,0,0,.55);
  white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
}
@media (max-width:768px){
  #${MOBILE_RAIL_ID} .ad-box{ flex:0 0 100%; }
}
`;
    document.head.appendChild(style);
  }


  function applyAnchor(a, item){
    const href = resolveItemHref(item);
    a.removeAttribute('target');
    a.removeAttribute('rel');
    a.removeAttribute('data-igdc-external');
    a.removeAttribute('data-affiliate-outbound');
    a.removeAttribute('data-external-outbound');
    if (!href){
      a.href = '#';
      a.tabIndex = -1;
      a.setAttribute('aria-disabled', 'true');
      a.setAttribute('data-igdc-disabled', '1');
      a.addEventListener('click', function(ev){ ev.preventDefault(); }, { passive:false });
      return;
    }
    a.href = href;
    if (item && item.id) a.setAttribute('data-igdc-content-id', item.id);
    if (item && item.sourceUrl) a.setAttribute('data-igdc-source-url', item.sourceUrl);
    // Right-rail cards intentionally stay on the same Home-style IGDC route.
    // The external seller URL is used only for eligibility/frame-safety checks;
    // content-engine owns the actual seller hand-off.
    if (item && item.affiliateOutboundUrl) a.setAttribute('data-affiliate-outbound','1');
    if (item && item.externalOutboundUrl) a.setAttribute('data-external-outbound','1');
    if (item && item.sourceUrl) {
      a.addEventListener('click', function(ev){ gateCardNavigation(ev, item, href); }, { passive:false });
    }
  }

  function createRightBox(item, index, mobile) {
    const box = document.createElement("div");
    box.className = "ad-box";

    const a = document.createElement("a");
    applyAnchor(a, item);

    const img = document.createElement("img");
    img.alt = item.title || "";
    if(item && item.__igdcReserve===true){ box.classList.add('dummy-card'); box.setAttribute('data-dummy','1'); }
    // Prioritize images actually visible above the fold. Hidden desktop/mobile
    // rails must not compete for bandwidth, and reserve items stay lazy.
    const visibleRail = mobile
      ? window.matchMedia('(max-width:1024px)').matches
      : window.matchMedia('(min-width:1025px)').matches;
    const aboveFold = visibleRail && item && item.__igdcReserve !== true && index < (mobile ? 3 : 5);
    img.loading = aboveFold ? "eager" : "lazy";
    img.decoding = "async";
    if (aboveFold && index < 2) { try { img.fetchPriority = "high"; } catch (_e) {} }
    try { img.referrerPolicy = "no-referrer"; } catch (_e) {}
    img.setAttribute("referrerpolicy","no-referrer");
    if(item && item.thumb) img.src = item.thumb;

    const cap = document.createElement("div");
    cap.className = "tour-card-title";
    cap.textContent = item.title || "";

    a.appendChild(img);
    a.appendChild(cap);
    box.appendChild(a);
    return box;
  }

  const railRenderJobs = new WeakMap();

  function renderRailBatch(container, items, limit, mobile) {
    if (!container) return;
    const list = (items || []).slice(0, limit);
    const oldJob = railRenderJobs.get(container);
    if (oldJob && oldJob.observer) oldJob.observer.disconnect();
    container.innerHTML = "";
    if (!list.length) return;
    const job = { container: container, items: list, offset: 0, mobile: mobile, observer: null };
    railRenderJobs.set(container, job);

    function armObserver(current){
      if (!current || !('IntersectionObserver' in window) || current.offset >= current.items.length) return;
      if (current.observer) current.observer.disconnect();
      const last = current.container.lastElementChild;
      if (!last) return;
      current.observer = new IntersectionObserver(function(entries){
        if (!entries.some(function(entry){ return entry.isIntersecting; })) return;
        current.observer.disconnect();
        more(current);
      }, { root:null, rootMargin:'600px', threshold:0.01 });
      current.observer.observe(last);
    }

    function more(current){
      if (!current || railRenderJobs.get(container) !== current) return;
      const end = Math.min(current.offset + RENDER_BATCH, current.items.length);
      const frag = document.createDocumentFragment();
      for (let i=current.offset;i<end;i++) {
        const card = createRightBox(current.items[i], i, current.mobile);
        if (current.mobile) card.classList.add("card");
        frag.appendChild(card);
      }
      current.container.appendChild(frag);
      current.offset = end;
      armObserver(current);
    }
    more(job);

    if (container.dataset.igdcTourBatchBound === "1") return;
    container.dataset.igdcTourBatchBound = "1";
    container.addEventListener("scroll", function(){
      const current = railRenderJobs.get(container);
      if (!current || current.offset >= current.items.length) return;
      const horizontal = container.scrollWidth > container.clientWidth + 2;
      const nearEnd = horizontal
        ? container.scrollLeft + container.clientWidth >= container.scrollWidth - 60
        : container.scrollTop + container.clientHeight >= container.scrollHeight - 60;
      if (nearEnd) more(current);
    }, { passive:true });
  }

  function renderRightPanel(items) {
    const panel = byId(RIGHT_PANEL_ID);
    if (!panel) return;
    const list=(items||[]).slice(0,RIGHT_SLOT_COUNT);
    for(let i=list.length;i<RIGHT_SLOT_COUNT;i++)list.push({id:'tour-reserve-'+(i+1),title:'Loading '+(i+1),thumb:'/assets/images/commerce-slot-sample.svg',sourceUrl:'',__igdcReserve:true});
    renderRailBatch(panel, list, RIGHT_SLOT_COUNT, false);
  }

  function renderMobileRail(items) {
    const rail = byId(MOBILE_RAIL_ID);
    const list = $(MOBILE_LIST_SEL);
    if (!rail || !list) return;
    if (!items || !items.length) { list.innerHTML = ""; rail.style.display = "none"; return; }
    rail.style.display = "block";
    ensureMobileCss();
    renderRailBatch(list, items, MOBILE_LIMIT, true);
  }

  let tourRunPromise = null;
  let tourRunCompleted = false;
  async function run() {
    if (tourRunCompleted) return;
    if (tourRunPromise) return tourRunPromise;
    tourRunPromise = runOnce().finally(function(){ tourRunPromise = null; });
    return tourRunPromise;
  }
  async function runOnce() {
    disablePsomThumbGrid();
    installExternalTopNavigation();

    const snap = await initialTourSnapshotPromise;
    if (!snap) initialTourSnapshotPromise = fetchJson(SNAPSHOT_URL);
    let items = [];

    // Keep both halves of the Tour snapshot: primary items + reserve slots.
    const primary = normalizeItems((snap && snap.items) || [], "items");
    const reserve = normalizeItems((snap && snap.slots) || [], "slots");
    const seen = new Set();
    items = [];
    primary.concat(reserve).forEach(function(item){
      const key=String((item&&(item.id||item.contentId||item.sourceUrl||item.title))||'');
      if(key&&seen.has(key))return; if(key)seen.add(key); items.push(item);
    });

    // No generic feed fallback: only the Edge-routed canonical IP snapshot is
    // allowed to populate the tour right panel and mobile rail.
    if (!snap) return; // Allow a future trigger to retry after network failure.
    disablePsomThumbGrid();
    renderedItems = items;
    const visible = filteredRenderableItems(items);
    renderMobileRail(visible);
    renderRightPanel(visible);
    // The contained viewer handles frame compatibility when the visitor clicks.
    // Background host probes formerly re-rendered both rails without changing
    // their item lists, consuming network/DOM work on high-volume sections.
    tourRunCompleted = true;
  }

  disablePsomThumbGrid();

  if (document.readyState === "complete" || document.readyState === "interactive") {
    setTimeout(run, 0);
  } else {
    installExternalTopNavigation();
    document.addEventListener("DOMContentLoaded", run, { once: true });
    window.addEventListener("load", run, { once: true });
  }
})();

/* ------------------------------------------------------------------
 * MARU Revenue AutoHook Loader
 * Added by revenue tracking patch.
 *
 * Purpose:
 * - Load /assets/js/maru-revenue-tracker.js
 * - Then load /assets/js/maru-revenue-autohook.js
 * - Do not change this automap's original rendering pipeline.
 * ------------------------------------------------------------------ */
(function loadMaruRevenueAutoHookForAutomap(){
  "use strict";

  if (typeof window === "undefined" || typeof document === "undefined") return;

  function installIfReady(){
    try {
      if (
        window.MaruRevenueAutoHook &&
        typeof window.MaruRevenueAutoHook.install === "function"
      ) {
        window.MaruRevenueAutoHook.install({
          service: "front-automap"
        });
      }
    } catch (e) {
      console.warn("[MARU Revenue] autohook install skipped:", e);
    }
  }

  function loadScriptOnce(src, id, globalName, done){
    var existing = document.getElementById(id);

    if (window[globalName]) {
      if (typeof done === "function") done();
      return;
    }

    if (existing) {
      existing.addEventListener("load", function(){
        if (typeof done === "function") done();
      }, { once:true });
      existing.addEventListener("error", function(){
        console.warn("[MARU Revenue] failed to load:", src);
      }, { once:true });
      return;
    }

    var script = document.createElement("script");
    script.id = id;
    script.src = src;
    script.async = false;
    script.onload = function(){
      if (typeof done === "function") done();
    };
    script.onerror = function(){
      console.warn("[MARU Revenue] failed to load:", src);
    };

    (document.head || document.documentElement).appendChild(script);
  }

  if (window.__MARU_REVENUE_AUTOMAP_LOADER_DONE__) {
    installIfReady();
    return;
  }

  window.__MARU_REVENUE_AUTOMAP_LOADER_DONE__ = true;

  loadScriptOnce(
    "/assets/js/maru-revenue-tracker.js",
    "maruRevenueTrackerScript",
    "MaruRevenueTracker",
    function(){
      loadScriptOnce(
        "/assets/js/maru-revenue-autohook.js",
        "maruRevenueAutoHookScript",
        "MaruRevenueAutoHook",
        installIfReady
      );
    }
  );
})();
