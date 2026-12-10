// network-rightpanel-automap.js (PRODUCTION v10 - isolated network viewer + internal content routing)
// - Right panel product slots open IGDC internal /content.html?id=...
// - Placeholder/# links are disabled unless an item id exists
// - Main hub external .link-btn anchors open in the IGDC contained viewer; dynamic outbound rail links keep legacy top navigation
// - Desktop/mobile rail rendering and revenue autohook are preserved

(function () {
  'use strict';

  if (window.__NETWORK_AUTOMAP_V6__) return;
  window.__NETWORK_AUTOMAP_V6__ = true;

  const SNAPSHOT_URL = '/data/networkhub-snapshot.json?view=front'; // Same country-scoped verified product list, compact front projection.
  const FEED_URL = ''; // IP-scoped network market slots never fall back to a generic feed.
  const LIMIT = 200;
  const RENDER_BATCH = 12;

  const MOBILE_ID = 'nh-mobile-rail-list';
  const MOBILE_CSS_ID = 'nh-mobile-rail-fix-v2';

  const CONTAINED_VIEWER_SRC = '/assets/js/igdc-network-external-viewer.js?v=20261011-network-v11';
  const CONTAINED_VIEWER_SCRIPT_ID = 'igdc-network-viewer-loader-v11';
  const CONTAINED_THEME_ID = 'igdc-network-toolbar-theme-v11';

  // Product cards share the exact same contained commerce viewer as Distribution Hub.
  // Keep the Network-specific viewer only for the marketplace/platform buttons above.
  const COMMERCE_VIEWER_SRC = '/assets/js/igdc-contained-external-viewer.js?v=20261011-commerce-contained-v2';
  const COMMERCE_VIEWER_SCRIPT_ID = 'igdc-network-commerce-contained-viewer-loader-v1';

  function ensureContainedToolbarTheme(){
    if (document.getElementById(CONTAINED_THEME_ID)) return;
    const style = document.createElement('style');
    style.id = CONTAINED_THEME_ID;
    style.textContent = `
#igdc-network-external-viewer .igdc-contained-bar{
  background:#cce89a !important;
  color:#16365c !important;
  border-bottom-color:#9dbd69 !important;
}
#igdc-network-external-viewer .igdc-contained-back{
  background:#eff8df !important;
  color:#16365c !important;
  border-color:#94b861 !important;
}
#igdc-network-external-viewer .igdc-contained-back:hover{
  background:#c3df86 !important;
  border-color:#7fa34f !important;
}
#igdc-network-external-viewer .igdc-contained-back:active{
  background:#b7d679 !important;
}
#igdc-network-external-viewer .igdc-contained-title{
  color:#16365c !important;
}
#igdc-network-external-viewer .igdc-contained-host{
  color:#355b78 !important;
}
`;
    (document.head || document.documentElement).appendChild(style);
  }

  function ensureContainedViewer(){
    ensureContainedToolbarTheme();
    if (window.IGDCNetworkViewer && Number(window.IGDCNetworkViewer.version || 0) >= 11 && typeof window.IGDCNetworkViewer.open === 'function') {
      return Promise.resolve(window.IGDCNetworkViewer);
    }
    if (window.__IGDC_NETWORK_VIEWER_V11_PROMISE__) return window.__IGDC_NETWORK_VIEWER_V11_PROMISE__;

    window.__IGDC_NETWORK_VIEWER_V11_PROMISE__ = new Promise(function(resolve, reject){
      let script = document.getElementById(CONTAINED_VIEWER_SCRIPT_ID);
      const finish = function(){
        if (window.IGDCNetworkViewer && Number(window.IGDCNetworkViewer.version || 0) >= 11 && typeof window.IGDCNetworkViewer.open === 'function') {
          ensureContainedToolbarTheme();
          resolve(window.IGDCNetworkViewer);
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
      window.__IGDC_NETWORK_VIEWER_V11_PROMISE__ = null;
      throw err;
    });

    return window.__IGDC_NETWORK_VIEWER_V11_PROMISE__;
  }


  function ensureCommerceContainedViewer(){
    if (window.IGDCContainedViewer && Number(window.IGDCContainedViewer.version || 0) >= 10 && typeof window.IGDCContainedViewer.open === 'function') {
      return Promise.resolve(window.IGDCContainedViewer);
    }
    if (window.__IGDC_NETWORK_COMMERCE_VIEWER_PROMISE__) return window.__IGDC_NETWORK_COMMERCE_VIEWER_PROMISE__;

    window.__IGDC_NETWORK_COMMERCE_VIEWER_PROMISE__ = new Promise(function(resolve, reject){
      let script = document.getElementById(COMMERCE_VIEWER_SCRIPT_ID);
      const finish = function(){
        if (window.IGDCContainedViewer && Number(window.IGDCContainedViewer.version || 0) >= 10 && typeof window.IGDCContainedViewer.open === 'function') {
          resolve(window.IGDCContainedViewer);
        } else {
          reject(new Error('IGDC commerce contained viewer unavailable'));
        }
      };
      if (script) {
        if (script.dataset.loaded === '1') { finish(); return; }
        script.addEventListener('load', finish, { once:true });
        script.addEventListener('error', function(){ reject(new Error('IGDC commerce contained viewer load failed')); }, { once:true });
        return;
      }
      script = document.createElement('script');
      script.id = COMMERCE_VIEWER_SCRIPT_ID;
      script.src = COMMERCE_VIEWER_SRC;
      script.async = true;
      script.addEventListener('load', function(){ script.dataset.loaded = '1'; finish(); }, { once:true });
      script.addEventListener('error', function(){ reject(new Error('IGDC commerce contained viewer load failed')); }, { once:true });
      (document.head || document.documentElement).appendChild(script);
    }).catch(function(err){
      window.__IGDC_NETWORK_COMMERCE_VIEWER_PROMISE__ = null;
      throw err;
    });
    return window.__IGDC_NETWORK_COMMERCE_VIEWER_PROMISE__;
  }

  // Prime the existing viewer AFTER the first paint, never ahead of product images.
  // A first click then reuses the same loader promise and preserves its navigation policy.
  function warmFrontProductViewer(){
    function start(){
      if(document.hidden)return;
      ensureCommerceContainedViewer().catch(function(){});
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
    var selector='a[data-igdc-contained-product]';
    var pending=false, ready=false, lastFailure=0;
    function onIntent(event){
      if(ready || pending || Date.now()-lastFailure<2500)return;
      var target=event && event.target;
      if(!target || !target.closest || !target.closest(selector))return;
      pending=true;
      ensureCommerceContainedViewer().then(function(){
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

  function $(id){ return document.getElementById(id); }

  function pick(it, keys){
    for (const k of keys){
      const v = it && it[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    }
    return '';
  }

  function pickId(it){ return pick(it, ['id','contentId','productId','itemId','sku','code','pid']); }
  function centerDetailPath(item) {
    const id=String(item?.id||'');
    if(item?.centerSource!==true&&!/^center:/i.test(id))return null;
    if(item?.centerSource!==true||!/^center:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return '';
    const expected='/distribution-center/product.html?id='+id.slice(7)+'&country=KR';
    const links=[item.url,item.link,item.href,item.productUrl,item.sourceUrl].filter(Boolean);
    return links.length&&links.every(x=>x===expected)?expected:'';
  }
  function pickLink(it){ const center=centerDetailPath(it);if(center!==null)return center;return pick(it, ['externalProductUrl','officialProductUrl','productUrl','product_url','productPageUrl','detailUrl','checkoutUrl','purchaseUrl','orderUrl','productLink','displayUrl','sourceUrl','source_url','targetUrl','target_url','url','link','href','affiliateOutboundUrl','affiliate_outbound_url','externalOutboundUrl','external_outbound_url','contentUrl','pageUrl']) || '#'; }
  function pickThumb(it){ return pick(it, ['thumb','image','imageUrl','imageOriginalUrl','thumbnail','thumbnail_url','img','photo','cover','coverUrl','thumbnailUrl']); }
  function pickTitle(it){ return pick(it, ['title','name','label','caption']); }

  function isExternal(url){ return /^https?:\/\//i.test(String(url || '')); }
  function isBadUrl(url){
    const u = String(url || '').trim();
    return !u || u === '#' || /^javascript:/i.test(u) || /^about:blank$/i.test(u);
  }
  function isExampleUrl(url){
    const u = String(url || '').trim();
    if (!u) return false;
    try { return /(^|\.)example\.(com|org|net)$/i.test(new URL(u, window.location.origin).hostname); }
    catch(e){ return /example\.(com|org|net)/i.test(u); }
  }
  function contentHref(id){ return id ? ('/content.html?id=' + encodeURIComponent(id)) : ''; }
  function resolveItemHref(item){
    if(item && item.sample) return "";
    const center=centerDetailPath(item);if(center!==null)return center;
    // Front must use the same exact product/detail route that Admin verified.
    // An IGDC content id may be stale/missing from a public snapshot, so it is
    // only a fallback when no usable seller/detail route survived publication.
    const outbound = item && (item.sourceUrl || item.link || item.affiliateOutboundUrl || item.externalOutboundUrl || '');
    if (outbound && !isBadUrl(outbound) && !isExampleUrl(outbound)) return outbound;
    if (item && item.id) return contentHref(item.id);
    return '';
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
      a.setAttribute('aria-disabled','true');
      a.setAttribute('data-igdc-disabled','1');
      a.addEventListener('click', function(ev){ ev.preventDefault(); }, { passive:false });
      return;
    }
    a.href = href;
    if (item && item.id) a.setAttribute('data-igdc-content-id', item.id);
    if (item && item.sourceUrl) a.setAttribute('data-igdc-source-url', item.sourceUrl);
    if (isExternal(href)){
      if (item && item.affiliateOutboundUrl) a.setAttribute('data-affiliate-outbound','1');
      if (item && item.externalOutboundUrl) a.setAttribute('data-external-outbound','1');
      a.removeAttribute('target');
      a.rel = 'noopener';
      a.setAttribute('data-igdc-contained-product','1');
      a.addEventListener('click', function(ev){
        if(ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
        ev.preventDefault();
        // Use the same product-detail viewer path as Distribution Hub so an
        // identical seller item behaves identically in both right rails.
        ensureCommerceContainedViewer().then(function(viewer){
          return viewer.open(href,{label:(item && item.title) || '',kind:'commerce-product',pushHistory:true});
        }).catch(function(err){
          try{console.warn('[IGDC][Network] commerce product viewer unavailable:',err&&err.message?err.message:err);}catch(_e){}
        });
      }, { passive:false });
    }
  }

  function installExternalTopNavigation(){
    if (window.__IGDC_NETWORK_TOP_NAV_INSTALLED__) return;
    window.__IGDC_NETWORK_TOP_NAV_INSTALLED__ = true;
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
          try {
            const host = new URL(href, window.location.href).hostname.toLowerCase();
            if ((host === 'coupang.com' || host.endsWith('.coupang.com')) && typeof viewer.openCoupangPartners === 'function') {
              return viewer.openCoupangPartners(href, { label: label, kind: 'market', source: 'networkhub' });
            }
          } catch (_e) {}
          return viewer.open(href, { label: label, kind: 'market' });
        }).catch(function(err){
          console.warn('[IGDC][Network] contained viewer load failed:', err && err.message ? err.message : err);
        });
        return;
      }
      try { (window.top || window).location.assign(href); }
      catch(e){ window.location.href = href; }
    }, true);
  }

  function ensureMobileCss(){
    if (document.getElementById(MOBILE_CSS_ID)) return;
    const style = document.createElement('style');
    style.id = MOBILE_CSS_ID;
    style.textContent = `
/* network mobile rail fix (production) */
#nh-mobile-rail .card{ position:relative; }
#nh-mobile-rail .card a{ display:block; width:100%; height:100%; }
#nh-mobile-rail .card img{ display:block; width:100%; height:100%; object-fit:cover; }
#nh-mobile-rail .cap{
  position:absolute; left:0; right:0; bottom:0;
  padding:6px 10px;
  font-weight:800; font-size:.92rem; line-height:1.15;
  color:#fff;
  background:linear-gradient(to top, rgba(0,0,0,.62), rgba(0,0,0,0));
  text-shadow:0 1px 2px rgba(0,0,0,.55);
  white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
}
`;
    document.head.appendChild(style);
  }

  async function fetchJson(url){
    try{
      const r = await fetch(url, { cache:'no-store' });
      if (!r.ok) return null;
      return await r.json();
    }catch{
      return null;
    }
  }

  function normalizeItems(raw){
    const arr = Array.isArray(raw) ? raw : [];
    const out = [];
    for (const it of arr){
      const thumb = pickThumb(it);
      const title = pickTitle(it);
      if (!thumb || !title) continue;
      out.push({
        id: pickId(it),
        centerSource:it.centerSource===true,
        sample: it.sample===true || it.placeholder===true || it.isSample===true || it.type==="placeholder" || it.type==="sample",
        title,
        thumb,
        link: pickLink(it),
        sourceUrl: pickLink(it),
        affiliateOutboundUrl: pick(it, ['affiliateOutboundUrl','affiliate_outbound_url']),
        externalOutboundUrl: pick(it, ['externalOutboundUrl','external_outbound_url'])
      });
      if (out.length >= LIMIT) break;
    }
    return out;
  }

  function createCard(item, mobile, index){
    const card = document.createElement('div');
    card.className = mobile ? 'card' : 'ad-box';

    const a = document.createElement('a');
    applyAnchor(a, item);

    const img = document.createElement('img');
    img.alt = item.title || '';
    // Set priority and referrer rules BEFORE starting the image request.
    const firstView = index < 3;
    img.loading = firstView ? 'eager' : 'lazy';
    img.decoding = 'async';
    if (firstView) { try { img.fetchPriority = 'high'; } catch (_e) {} }
    try { img.referrerPolicy = 'no-referrer'; } catch (_e) {}
    img.setAttribute('referrerpolicy','no-referrer');
    img.src = item.thumb;

    a.appendChild(img);
    card.appendChild(a);

    const cap = document.createElement('div');
    cap.className = 'cap';
    cap.textContent = item.title || '';
    card.appendChild(cap);

    return card;
  }

  function disablePsomThumbGrid(){
    document.querySelectorAll('.thumb-grid[data-psom-key="network-right"]').forEach(function(grid){
      grid.innerHTML = '';
      grid.style.display = 'none';
      grid.setAttribute('data-psom-mode', 'disabled');
      grid.setAttribute('data-disabled', '1');
      grid.setAttribute('aria-hidden', 'true');
    });
  }

  const railRenderJobs = new WeakMap();

  function renderRail(container, items, mobile){
    if(!container) return;
    const list = (items || []).slice(0, LIMIT);
    container.innerHTML = '';
    if(!list.length) return;
    const job = { container:container, items:list, offset:0, mobile:mobile, observer:null };
    railRenderJobs.set(container,job);

    function armObserver(current){
      if(!current||!('IntersectionObserver' in window)||current.offset>=current.items.length) return;
      if(current.observer) current.observer.disconnect();
      const last=current.container.lastElementChild;
      if(!last) return;
      current.observer=new IntersectionObserver(function(entries){
        if(!entries.some(function(entry){return entry.isIntersecting;})) return;
        current.observer.disconnect();
        more(current);
      },{root:null,rootMargin:'600px',threshold:.01});
      current.observer.observe(last);
    }

    function more(current){
      if(!current || railRenderJobs.get(container)!==current) return;
      const end=Math.min(current.offset+RENDER_BATCH,current.items.length);
      const frag=document.createDocumentFragment();
      for(let i=current.offset;i<end;i++) frag.appendChild(createCard(current.items[i],current.mobile,i));
      current.container.appendChild(frag);
      current.offset=end;
      armObserver(current);
    }
    more(job);

    if(container.dataset.igdcNetworkBatchBound==='1') return;
    container.dataset.igdcNetworkBatchBound='1';
    container.addEventListener('scroll',function(){
      const current=railRenderJobs.get(container);
      if(!current||current.offset>=current.items.length) return;
      const horizontal=container.scrollWidth>container.clientWidth+2;
      const nearEnd=horizontal
        ? container.scrollLeft+container.clientWidth>=container.scrollWidth-60
        : container.scrollTop+container.clientHeight>=container.scrollHeight-60;
      if(nearEnd) more(current);
    },{passive:true});
  }

  function renderMobile(items){
    const list = $(MOBILE_ID);
    if (!list) return;
    if (!items || !items.length) { list.innerHTML = ''; return; }
    ensureMobileCss();
    renderRail(list,items,true);
  }

  function renderDesktopDirect(items){
    const panel = document.getElementById('rightAutoPanel');
    if (!panel) return;
    if (!items || !items.length) { panel.innerHTML = ''; return; }
    renderRail(panel,items,false);
  }

  // Start the same country-scoped fetch while the rest of the page parses.
  // Never cache across visits/IPs; only share this page load's one request.
  let networkSnapshotPromise = fetchJson(SNAPSHOT_URL);
  let railBootPromise = null;
  function run(){
    // DOMContentLoaded and window.load may both fire; only one of them may
    // fetch/render the country-scoped rail. Never empty already painted cards.
    if (railBootPromise) return railBootPromise;
    railBootPromise = (async function(){
      disablePsomThumbGrid();
      installExternalTopNavigation();
      const snap = await networkSnapshotPromise;

      const items = snap && Array.isArray(snap.items)
        ? normalizeItems(snap.items)
        : [];

      // No generic feed fallback: it has no canonical country/region scope.
      renderMobile(items);
      renderDesktopDirect(items);
    })();
    return railBootPromise;
  }

  disablePsomThumbGrid();

  if (document.readyState === 'complete' || document.readyState === 'interactive'){
    setTimeout(run, 0);
  } else {
    installExternalTopNavigation();
    document.addEventListener('DOMContentLoaded', run, { once:true });
    window.addEventListener('load', run, { once:true });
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
