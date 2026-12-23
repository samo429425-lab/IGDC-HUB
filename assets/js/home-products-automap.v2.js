// home-products-automap.v2.js
// HOME AUTOMAP — FULL RESTORE + SNAPSHOT FIRST + FEED FALLBACK
// Goals:
// 1) Keep existing DOM behavior for MAIN and RIGHT panel.
// 2) Read the public front.snapshot.json first as the normal operating source.
// 3) Keep the current feed contract only as a fallback when the Snapshot is unavailable.
// 4) Preserve empty-state i18n, priority sorting, incremental rendering, and right-panel safety.
// 5) Keep exactly 100 slot cards per Home section/right panel; never collapse the slot array.

(function () {
  'use strict';

  if (window.__HOME_PRODUCTS_AUTOMAP_V2__) return;
  window.__HOME_PRODUCTS_AUTOMAP_V2__ = true;

  const FEED_URL = '/.netlify/functions/feed?page=homeproducts';
  // The Edge function resolves this path to an approved same-country snapshot.
  // Do not try a legacy root fallback because that would bypass the IP gate.
  const SNAPSHOT_CANDIDATES = [ '/data/front.snapshot.json?view=front' ];

  const KEYS_MAIN = ['home_1', 'home_2', 'home_7', 'home_3', 'home_4', 'home_5', 'home_6'];
  window.__HOME_PRODUCTS_AUTOMAP_V2_HOME6__ = true;
  const KEYS_RIGHT = ['home_right_top', 'home_right_middle', 'home_right_bottom'];
  const ALL_KEYS = KEYS_MAIN.concat(KEYS_RIGHT);

  const MAIN_LIMIT = 200;
  const MAIN_BATCH = 6;
  const RIGHT_LIMIT = 200;
  const RIGHT_BATCH = 4;
  const FIRST_VIEW_EAGER = 5;

  const EMPTY_I18N = {
    de: 'Inhalte werden vorbereitet.',
    en: 'Content is being prepared.',
    es: 'El contenido está en preparación.',
    fr: 'Contenu en cours de préparation.',
    id: 'Konten sedang disiapkan.',
    ja: 'コンテンツ準備中です。',
    ko: '콘텐츠 준비 중입니다.',
    pt: 'Conteúdo em preparação.',
    ru: 'Контент готовится.',
    th: 'กำลังเตรียมเนื้อหาอยู่',
    tr: 'İçerik hazırlanıyor.',
    vi: 'Nội dung đang được chuẩn bị.',
    zh: '内容正在准备中。'
  };

  const SUPPORTED_12 = new Set([
    'de', 'en', 'es', 'fr', 'id', 'ja', 'ko', 'pt', 'ru', 'th', 'tr', 'vi', 'zh'
  ]);

  function qs(sel, root) {
    return (root || document).querySelector(sel);
  }

  function pick(obj, keys) {
    for (const k of keys) {
      const v = obj && obj[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return '';
  }

  const TITLE_KEYS = [
    'title','name','label','caption',
    'productName','product_name','productTitle','product_title',
    'itemName','item_name','itemTitle','item_title',
    'displayName','display_name','displayTitle','display_title',
    'offerTitle','offer_title','sourceTitle','source_title'
  ];
  const TITLE_NESTED_KEYS = [
    'product','item','offer','metadata','meta',
    'sourcePayload','source_payload','raw','data'
  ];

  function resolveTitle(src, fallback) {
    const seen = new Set();

    function visit(obj, depth) {
      if (!obj || typeof obj !== 'object' || seen.has(obj)) return '';
      seen.add(obj);

      const direct = pick(obj, TITLE_KEYS);
      if (direct) return direct;
      if (depth >= 2) return '';

      for (const key of TITLE_NESTED_KEYS) {
        const nested = obj[key];
        const found = visit(nested, depth + 1);
        if (found) return found;
      }
      return '';
    }

    return visit(src, 0) || visit(fallback, 0) || '상품';
  }

  function toArray(v) {
    return Array.isArray(v) ? v : [];
  }

  function escAttr(s) {
    return String(s || '').replace(/"/g, '&quot;');
  }

  function getLangCode() {
    try {
      const raw = String(
        (window.localStorage && localStorage.getItem('igdc_lang')) ||
        (document.documentElement && document.documentElement.getAttribute('lang')) ||
        (navigator && (navigator.language || (navigator.languages && navigator.languages[0]))) ||
        'en'
      ).trim().toLowerCase();
      const base = raw.split('-')[0];
      if (SUPPORTED_12.has(base)) return base;
      if (base === 'ko') return 'ko';
      return 'en';
    } catch (e) {
      return 'en';
    }
  }

  function emptyText() {
    return EMPTY_I18N[getLangCode()] || EMPTY_I18N.en;
  }

  function isExternal(url) {
    return /^https?:\/\//i.test(String(url || ''));
  }

  const COMMERCE_VIEWER_SRC = '/assets/js/igdc-contained-external-viewer.js?v=20261011-commerce-contained-v2';
  const COMMERCE_VIEWER_SCRIPT_ID = 'igdc-commerce-contained-viewer-loader-v1';
  function ensureCommerceContainedViewer(){
    if(window.IGDCContainedViewer && Number(window.IGDCContainedViewer.version || 0) >= 10 && typeof window.IGDCContainedViewer.open === 'function') return Promise.resolve(window.IGDCContainedViewer);
    if(window.__IGDC_COMMERCE_CONTAINED_VIEWER_PROMISE__) return window.__IGDC_COMMERCE_CONTAINED_VIEWER_PROMISE__;
    window.__IGDC_COMMERCE_CONTAINED_VIEWER_PROMISE__ = new Promise(function(resolve,reject){
      var script=document.getElementById(COMMERCE_VIEWER_SCRIPT_ID);
      function finish(){
        if(window.IGDCContainedViewer && Number(window.IGDCContainedViewer.version || 0) >= 10 && typeof window.IGDCContainedViewer.open === 'function') resolve(window.IGDCContainedViewer);
        else reject(new Error('IGDC contained viewer unavailable'));
      }
      if(script){
        if(script.dataset.loaded==='1'){finish();return;}
        script.addEventListener('load',finish,{once:true});
        script.addEventListener('error',function(){reject(new Error('IGDC contained viewer load failed'));},{once:true});
        return;
      }
      script=document.createElement('script');
      script.id=COMMERCE_VIEWER_SCRIPT_ID;script.src=COMMERCE_VIEWER_SRC;script.async=true;
      script.addEventListener('load',function(){script.dataset.loaded='1';finish();},{once:true});
      script.addEventListener('error',function(){reject(new Error('IGDC contained viewer load failed'));},{once:true});
      (document.head||document.documentElement).appendChild(script);
    }).catch(function(error){window.__IGDC_COMMERCE_CONTAINED_VIEWER_PROMISE__=null;throw error;});
    return window.__IGDC_COMMERCE_CONTAINED_VIEWER_PROMISE__;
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

  function openCommerceContained(url,label){
    return ensureCommerceContainedViewer().then(function(viewer){
      return viewer.open(url,{label:String(label||'').trim(),kind:'commerce-product',pushHistory:true});
    }).catch(function(error){
      try{console.warn('[IGDC][Commerce] contained viewer unavailable:',error&&error.message?error.message:error);}catch(_e){}
      return false;
    });
  }


  function isBadUrl(url) {
    const u = String(url || '').trim();
    return !u || u === '#' || /^javascript:/i.test(u) || /^about:blank$/i.test(u);
  }

  function isExampleUrl(url) {
    const u = String(url || '').trim();
    if (!u) return false;
    try {
      const parsed = new URL(u, window.location.origin);
      return /(^|\.)example\.(com|org|net)$/i.test(parsed.hostname);
    } catch (e) {
      return /example\.(com|org|net)/i.test(u);
    }
  }

  function pad3(n) {
    const x = Number(n);
    if (!Number.isFinite(x) || x <= 0) return '001';
    return String(Math.floor(x)).padStart(3, '0');
  }

  function numberFromUrl(url) {
    try {
      const parsed = new URL(String(url || ''), window.location.origin);
      const last = (parsed.pathname.split('/').filter(Boolean).pop() || '');
      const m = last.match(/(\d+)/);
      return m ? Number(m[1]) : null;
    } catch (e) {
      const m = String(url || '').match(/(\d+)(?!.*\d)/);
      return m ? Number(m[1]) : null;
    }
  }

  function makeStableContentId(src, fb, page, section, url, priority, order) {
    const explicit = pick(src, ['id', 'contentId', 'productId', 'itemId', 'sku', 'code', 'pid', 'candidateId', 'candidate_id']) || pick(fb, ['id', 'contentId', 'productId', 'itemId', 'sku', 'code', 'pid', 'candidateId', 'candidate_id']);
    if (explicit) return explicit;
    const base = section || page || 'home';
    const n = priority || order || numberFromUrl(url) || 1;
    return base + '-' + pad3(n);
  }

  function contentHref(id) {
    return id ? ('/content.html?id=' + encodeURIComponent(id)) : '';
  }

  function centerDetailPath(item) {
    const id=String(item?.id||'');
    if(item?.centerSource!==true&&!/^center:/i.test(id))return null;
    if(item?.centerSource!==true||!/^center:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return '';
    const expected='/distribution-center/product.html?id='+id.slice(7)+'&country=KR';
    const links=[item.url,item.link,item.href,item.productUrl,item.sourceUrl].filter(Boolean);
    return links.length&&links.every(x=>x===expected)?expected:'';
  }
  function resolveSlotHref(item) {
    if (!item || item.__igdcFallbackSlot) return '';
    const center=centerDetailPath(item);if(center!==null)return center;
    // Administrator-approved exact seller/product detail route is authoritative.
    // Do not detour a valid front card through /content.html when the published
    // snapshot already carries the same product URL that works in Admin.
    const outbound = item && (item.externalProductUrl || item.officialProductUrl || item.productUrl || item.productPageUrl || item.detailUrl || item.checkoutUrl || item.purchaseUrl || item.orderUrl || item.productLink || item.displayUrl || item.sourceUrl || item.targetUrl || item.url || item.href || item.link || item.affiliateOutboundUrl || item.externalOutboundUrl || item.outboundUrl || '');
    if (outbound && !isBadUrl(outbound) && !isExampleUrl(outbound)) return outbound;
    // Internal IGDC detail remains a fallback only when a real published id exists.
    if (item.id && item.__igdcExplicitId !== false) return contentHref(item.id);
    return '';
  }

  function applyAnchorDestination(a, item) {
    const href = resolveSlotHref(item);
    a.removeAttribute('target');
    a.removeAttribute('rel');
    a.removeAttribute('data-igdc-external');
    a.removeAttribute('data-affiliate-outbound');
    a.removeAttribute('data-external-outbound');

    if (!href) {
      a.href = '#';
      a.tabIndex = -1;
      a.setAttribute('aria-disabled', 'true');
      a.setAttribute('data-igdc-disabled', '1');
      a.addEventListener('click', function (ev) { ev.preventDefault(); }, { passive: false });
      return;
    }

    a.href = href;
    if (item && item.id) a.setAttribute('data-igdc-content-id', item.id);
    if (item && item.sourceUrl) a.setAttribute('data-igdc-source-url', item.sourceUrl);

    if (isExternal(href)) {
      if (item && item.affiliateOutboundUrl) a.setAttribute('data-affiliate-outbound', '1');
      if (item && item.externalOutboundUrl) a.setAttribute('data-external-outbound', '1');
      a.removeAttribute('target');
      a.rel = 'noopener';
      a.setAttribute('data-igdc-contained-product', '1');
      // Intent-driven only: one background route lookup per viewer at a time,
      // no bulk seller requests and no cached cross-country route response.
      let intentRoute=null,intentTimer=null;
      function routeLookup(){
        if(intentRoute && Date.now()-intentRoute.started<5000 && intentRoute.lang===getLangCode()) return intentRoute.promise;
        const q=new URLSearchParams({id:String(item.id),candidate:String(item.candidateId||''),source:item.productRouteSource||href,lang:getLangCode()});
        const controller=new AbortController();
        const timeout=setTimeout(()=>controller.abort(),2200);
        const promise=fetch('/.netlify/functions/igdc-product-route?'+q,{cache:'no-store',credentials:'same-origin',signal:controller.signal})
          .then(r=>r.ok?r.json():null).catch(()=>null).finally(()=>clearTimeout(timeout));
        intentRoute={started:Date.now(),lang:getLangCode(),promise};return promise;
      }
      function warmChosen(){
        if(document.hidden || !/^https?:\/\//i.test(href) || !item || !item.id || item.__igdcFallbackSlot || item.__igdcExplicitId===false) return;
        if(navigator.connection && navigator.connection.saveData) return;
        if(window.IGDCContainedViewer && typeof window.IGDCContainedViewer.warm==='function') window.IGDCContainedViewer.warm(href);
        if(window.__IGDC_PRODUCT_ROUTE_INTENT_BUSY__ || Date.now()-Number(window.__IGDC_PRODUCT_ROUTE_INTENT_AT__||0)<900) return;
        window.__IGDC_PRODUCT_ROUTE_INTENT_BUSY__=true;window.__IGDC_PRODUCT_ROUTE_INTENT_AT__=Date.now();
        routeLookup().finally(()=>{window.__IGDC_PRODUCT_ROUTE_INTENT_BUSY__=false;});
      }
      a.addEventListener('pointerenter',()=>{clearTimeout(intentTimer);intentTimer=setTimeout(warmChosen,180);},{passive:true});
      a.addEventListener('pointerleave',()=>clearTimeout(intentTimer),{passive:true});
      a.addEventListener('focus',warmChosen,{passive:true});
      a.addEventListener('click', function(ev){
        if(ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
        ev.preventDefault();
        // Only a server-confirmed same-market product may replace the existing destination.
        const fallback=()=>openCommerceContained(href,item && item.title);
        if (!item || !item.id || item.__igdcFallbackSlot || item.__igdcExplicitId === false) return fallback();
        if (a.dataset.igdcRouteBusy === '1') return;
        a.dataset.igdcRouteBusy='1';
        routeLookup().then(d=>{if(d&&typeof d.path==='string'&&/^\/product\/[^/?#]+\/[A-Z]{2}\?lang=[a-z-]+$/i.test(d.path)) window.location.assign(d.path);else if(d?.blocked===true)window.alert('IGDC product details are not yet available.');else fallback();})
          .catch(fallback).finally(()=>{delete a.dataset.igdcRouteBusy;});
      }, { passive:false });
    }
  }

  function safeNumber(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function normalizeItem(it, fallback) {
    const src = it || {};
    const fb = fallback || {};

    const page = src.page || fb.page || 'home';
    const section = src.section || fb.section || null;
    const center=centerDetailPath(src);
    const sourceUrl = center!==null?center:pick(src, ['affiliateOutboundUrl', 'affiliate_outbound_url', 'externalOutboundUrl', 'external_outbound_url', 'externalProductUrl', 'officialProductUrl', 'productUrl', 'product_url', 'productPageUrl', 'detailUrl', 'checkoutUrl', 'paymentUrl', 'purchaseUrl', 'orderUrl', 'productLink', 'displayUrl', 'sourceUrl', 'source_url', 'targetUrl', 'target_url', 'outboundUrl', 'outbound_url', 'url', 'href', 'link', 'path', 'contentUrl', 'pageUrl']) || '#';
    const priority = (typeof src.priority === 'number')
      ? src.priority
      : (Number.isFinite(Number(src.priority)) ? Number(src.priority) : safeNumber(fb.priority, null));
    const order = safeNumber(src.order, safeNumber(fb.order, 0));
    const explicitId = pick(src, ['id', 'contentId', 'productId', 'itemId', 'sku', 'code', 'pid', 'candidateId', 'candidate_id']) || pick(fb, ['id', 'contentId', 'productId', 'itemId', 'sku', 'code', 'pid', 'candidateId', 'candidate_id']);
    const id = makeStableContentId(src, fb, page, section, sourceUrl, priority, order);
    const rightSlot = String(section || '').indexOf('home_right_') === 0;
    const fallbackSlot = src.__igdcFallbackSlot === true || src.placeholder === true || src.isPlaceholder === true || src.sample === true || src.isSample === true || src.type === "sample" || src.type === "placeholder" || src.replaceableSlot === true || (!explicitId && (isBadUrl(sourceUrl) || isExampleUrl(sourceUrl)));

    return {
      id,
      candidateId:pick(src,['candidateId','candidate_id'])||src.canonicalPublication?.candidateId||'',
      centerSource:src.centerSource===true,
      __igdcExplicitId: !!explicitId,
      __igdcFallbackSlot: fallbackSlot,
      __igdcRight: rightSlot,
      title: resolveTitle(src, fb),
      thumb: pick(src, ['thumb', 'image', 'image_url', 'imageUrl', 'imageOriginalUrl', 'img', 'photo', 'thumbnail', 'thumbnail_url', 'thumbnailUrl', 'cover', 'coverUrl']),
      url: sourceUrl,
      sourceUrl,
      // Keep navigation/affiliate destination separate from the verified
      // seller identity used by the server's own-product-page lookup.
      productRouteSource: pick(src,['externalProductUrl','productPageUrl','productDetailUrl','detailUrl','productUrl','originalProductUrl','url','href']),
      affiliateOutboundUrl: pick(src, ['affiliateOutboundUrl', 'affiliate_outbound_url']),
      externalOutboundUrl: pick(src, ['externalOutboundUrl', 'external_outbound_url']),
      priority,
      weight: safeNumber(src.weight, safeNumber(fb.weight, 0)),
      order,
      enabled: src.enabled !== false && fb.enabled !== false,
      lang: Array.isArray(src.lang) ? src.lang : (Array.isArray(fb.lang) ? fb.lang : []),
      page,
      section
    };
  }

  function sortItems(items) {
    return toArray(items)
      .filter(Boolean)
      .filter((item) => item.enabled !== false)
      .sort((a, b) => {
        const wa = safeNumber(a.weight, 0);
        const wb = safeNumber(b.weight, 0);
        if (wb !== wa) return wb - wa;

        const oa = safeNumber(a.order, 0);
        const ob = safeNumber(b.order, 0);
        if (oa !== ob) return oa - ob;

        const pa = (a.priority == null ? 999999 : a.priority);
        const pb = (b.priority == null ? 999999 : b.priority);
        if (pa !== pb) return pa - pb;

        return String(a.title || '').localeCompare(String(b.title || ''));
      });
  }

  function resolveTargets(psomEl, key) {
    const isRight = key.indexOf('home_right_') === 0;

    if (isRight) {
      const section = psomEl.closest('.ad-section');
      const scrollA = section && (section.querySelector('.ad-scroll') || section);
      const listA = section && section.querySelector('.ad-list');
      if (listA) {
        return { isRight: true, mode: 'ad-section', section, scroller: scrollA, list: listA, psomEl };
      }

      const panel = psomEl.closest('.right-panel') || psomEl.closest('.ad-panel') || null;
      const scrollB = psomEl.closest('.ad-scroll') || panel || null;
      const listB = psomEl;
      return { isRight: true, mode: 'direct', section: panel, scroller: scrollB, list: listB, psomEl };
    }

    const scroller = psomEl.closest('.shop-scroller');
    const row = scroller && scroller.querySelector('.shop-row');
    return { isRight: false, mode: 'shop', section: scroller, scroller, list: row, psomEl };
  }

  function clearEmptyStyles(el) {
    if (!el) return;
    el.textContent = '';
    el.style.padding = '';
    el.style.background = '';
    el.style.borderRadius = '';
    el.style.color = '';
    el.style.textAlign = '';
    el.style.fontSize = '';
    el.style.lineHeight = '';
    el.style.minHeight = '';
  }

  function showEmpty(target) {
    const psomIsList = (target.psomEl === target.list);

    if (target.isRight && target.mode === 'direct') {
      return;
    }

    target.psomEl.style.display = 'block';
    target.psomEl.textContent = emptyText();
    target.psomEl.style.padding = '12px';
    target.psomEl.style.borderRadius = '12px';
    target.psomEl.style.background = '#f7f7f7';
    target.psomEl.style.color = '#666';
    target.psomEl.style.textAlign = 'center';
    target.psomEl.style.fontSize = '14px';
    target.psomEl.style.lineHeight = '1.6';
    target.psomEl.style.minHeight = '44px';

    if (target.scroller) {
      if (!target.isRight) {
        target.scroller.style.display = 'none';
      } else if (target.mode === 'ad-section') {
        if (!psomIsList) target.scroller.style.display = 'none';
      }
    }
  }

  function showData(target) {
    const psomIsList = (target.psomEl === target.list);

    if (!psomIsList) {
      target.psomEl.style.display = 'none';
    } else {
      target.psomEl.style.display = '';
      clearEmptyStyles(target.psomEl);
    }

    if (target.scroller) {
      target.scroller.style.display = '';
    }
  }

  let deferredBackgroundObserver = null;

  function applyDeferredBackground(el, url) {
    if (!el || !url) return;
    el.style.backgroundImage = 'url("' + escAttr(url) + '")';
    el.style.backgroundPosition = 'center';
    el.style.backgroundSize = 'cover';
    el.style.backgroundRepeat = 'no-repeat';
    delete el.dataset.igdcDeferredBg;
  }

  function deferBackground(el, url) {
    if (!el || !url) return;
    el.dataset.igdcDeferredBg = String(url);
    if (!('IntersectionObserver' in window)) {
      applyDeferredBackground(el, url);
      return;
    }
    if (!deferredBackgroundObserver) {
      deferredBackgroundObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          deferredBackgroundObserver.unobserve(entry.target);
          const pending = entry.target.dataset.igdcDeferredBg || '';
          if (pending) applyDeferredBackground(entry.target, pending);
        });
      }, { root: null, rootMargin: '700px 420px', threshold: 0.01 });
    }
    deferredBackgroundObserver.observe(el);
  }

  function prepareRemoteImage(img, url) {
    if (!img || !url) return;
    // Some supplier/CDN hosts reject hotlinked images when the IGDC page URL is
    // sent as Referer. Suppress cross-site Referer without rewriting the source
    // URL so the exact administrator-approved thumbnail remains authoritative.
    if (/^https?:\/\//i.test(String(url))) {
      try { img.referrerPolicy = 'no-referrer'; } catch (_e) {}
      img.setAttribute('referrerpolicy', 'no-referrer');
    }
    img.src = url;
  }

  function buildMainCard(item, eager) {
    const a = document.createElement('a');
    a.className = 'shop-card';
    applyAnchorDestination(a, item);
    if (item && item.__igdcFallbackSlot) {
      a.setAttribute('data-igdc-slot-placeholder', '1');
      a.setAttribute('data-igdc-sample', '1');
      a.setAttribute('aria-hidden', 'true');
    }

    const imageWrap = document.createElement('div');
    imageWrap.className = 'shop-card-image';
    imageWrap.style.width = '100%';
    imageWrap.style.height = '100%';
    imageWrap.style.minWidth = '0';
    imageWrap.style.minHeight = '0';
    imageWrap.style.overflow = 'hidden';
    imageWrap.style.background = '#fff';
    imageWrap.style.display = 'flex';
    imageWrap.style.alignItems = 'center';
    imageWrap.style.justifyContent = 'center';

    if (item.thumb) {
      const img = document.createElement('img');
      img.className = 'shop-card-image-el';
      img.loading = eager ? 'eager' : 'lazy';
      img.decoding = 'async';
      if (eager) { try { img.fetchPriority = 'high'; } catch (_e) {} }
      prepareRemoteImage(img, item.thumb);
      img.alt = '';
      img.style.width = '100%';
      img.style.height = '100%';
      img.style.objectFit = 'contain';
      img.style.display = 'block';
      imageWrap.appendChild(img);
    }

    const cap = document.createElement('div');
    cap.className = 'shop-card-cap';
    cap.style.gridRow = '2';
    cap.style.justifySelf = 'stretch';
    cap.style.alignSelf = 'stretch';
    cap.style.width = '100%';
    cap.style.minWidth = '100%';
    cap.style.maxWidth = '100%';
    cap.style.height = '72px';
    cap.style.minHeight = '72px';
    cap.style.maxHeight = '72px';
    cap.style.boxSizing = 'border-box';
    cap.style.background = '#f4f6f8';
    cap.style.borderTop = '1px solid #cfd5db';
    cap.style.padding = '6px 8px';
    cap.style.margin = '0';
    cap.style.color = '#222';
    cap.style.overflow = 'hidden';
    cap.style.display = 'block';

    const capText = document.createElement('span');
    capText.className = 'shop-card-cap-text';
    capText.textContent = item.title || ((item && item.section === 'home_6') ? 'Home 6' : '상품');
    capText.style.display = '-webkit-box';
    capText.style.width = '100%';
    capText.style.maxWidth = '100%';
    capText.style.fontWeight = '700';
    capText.style.fontSize = '14px';
    capText.style.lineHeight = '1.35';
    capText.style.textAlign = 'left';
    capText.style.whiteSpace = 'normal';
    capText.style.overflow = 'hidden';
    capText.style.overflowWrap = 'anywhere';
    capText.style.wordBreak = 'break-word';
    capText.style.webkitBoxOrient = 'vertical';
    capText.style.webkitLineClamp = '3';
    cap.appendChild(capText);

    a.style.display = 'grid';
    a.style.gridTemplateRows = 'minmax(0, 1fr) 72px';
    a.style.alignItems = 'stretch';
    a.style.justifyItems = 'stretch';
    a.style.background = '#fff';
    a.style.backgroundImage = 'none';
    a.style.overflow = 'hidden';
    a.style.padding = '0';
    a.style.margin = '0';
    a.style.boxSizing = 'border-box';

    a.appendChild(imageWrap);
    a.appendChild(cap);
    return a;
  }

  function buildRightCard(item, eager) {
    const a = document.createElement('a');
    a.className = 'ad-box news-btn';
    applyAnchorDestination(a, item);
    if (item && item.__igdcFallbackSlot) {
      a.setAttribute('data-igdc-slot-placeholder', '1');
      a.setAttribute('data-igdc-sample', '1');
      a.removeAttribute('aria-hidden');
      a.setAttribute('aria-label', item.title || '준비 중');
    }

    a.style.display = 'grid';
    a.style.gridTemplateRows = 'minmax(0, 1fr) 58px';
    a.style.alignItems = 'stretch';
    a.style.justifyItems = 'stretch';
    a.style.overflow = 'hidden';
    a.style.background = '#fff';
    a.style.padding = '0';
    a.style.margin = '0';
    a.style.boxSizing = 'border-box';

    const imageWrap = document.createElement('div');
    imageWrap.className = 'home-right-card-image';
    imageWrap.style.width = '100%';
    imageWrap.style.height = '100%';
    imageWrap.style.minWidth = '0';
    imageWrap.style.minHeight = '0';
    imageWrap.style.overflow = 'hidden';
    imageWrap.style.display = 'flex';
    imageWrap.style.alignItems = 'center';
    imageWrap.style.justifyContent = 'center';
    imageWrap.style.background = '#fff';

    const img = document.createElement('img');
    img.loading = eager ? 'eager' : 'lazy';
    img.decoding = 'async';
    if (eager) { try { img.fetchPriority = 'high'; } catch (_e) {} }
    prepareRemoteImage(img, item.thumb || '');
    img.alt = '';
    img.style.width = '100%';
    img.style.height = '100%';
    img.style.objectFit = 'contain';
    img.style.display = 'block';
    imageWrap.appendChild(img);

    const cap = document.createElement('div');
    cap.className = 'home-right-card-cap';
    cap.style.gridRow = '2';
    cap.style.justifySelf = 'stretch';
    cap.style.alignSelf = 'stretch';
    cap.style.boxSizing = 'border-box';
    cap.style.width = '100%';
    cap.style.minWidth = '100%';
    cap.style.maxWidth = '100%';
    cap.style.height = '58px';
    cap.style.minHeight = '58px';
    cap.style.maxHeight = '58px';
    cap.style.padding = '5px 6px';
    cap.style.margin = '0';
    cap.style.background = '#f4f6f8';
    cap.style.borderTop = '1px solid #cfd5db';
    cap.style.color = '#222';
    cap.style.overflow = 'hidden';
    cap.style.display = 'block';

    const capText = document.createElement('span');
    capText.className = 'home-right-card-cap-text';
    capText.textContent = item.title || '상품';
    capText.style.display = '-webkit-box';
    capText.style.width = '100%';
    capText.style.maxWidth = '100%';
    capText.style.fontSize = '12px';
    capText.style.fontWeight = '700';
    capText.style.lineHeight = '1.3';
    capText.style.textAlign = 'left';
    capText.style.whiteSpace = 'normal';
    capText.style.overflow = 'hidden';
    capText.style.overflowWrap = 'anywhere';
    capText.style.wordBreak = 'break-word';
    capText.style.webkitBoxOrient = 'vertical';
    capText.style.webkitLineClamp = '3';
    cap.appendChild(capText);

    a.appendChild(imageWrap);
    a.appendChild(cap);
    return a;
  }

  function makeFallbackSlotItem(key, index, isRight) {
    const slotNo = index + 1;
    return {
      id: key + '-slot-' + pad3(slotNo),
      title: key === 'home_6' ? 'Home 6' : '',
      thumb: '',
      url: '#',
      sourceUrl: '#',
      affiliateOutboundUrl: '',
      externalOutboundUrl: '',
      priority: slotNo,
      weight: 0,
      order: slotNo,
      enabled: true,
      lang: [],
      page: 'home',
      section: key,
      __igdcFallbackSlot: true,
      __igdcRight: !!isRight
    };
  }

  function ensureExactSlotCount(items, key, isRight) {
    const limit = isRight ? RIGHT_LIMIT : MAIN_LIMIT;
    const out = toArray(items).slice(0, limit);
    while (out.length < limit) {
      out.push(makeFallbackSlotItem(key, out.length, isRight));
    }
    return out;
  }

  function indexSectionsFromFeed(payload) {
    const map = Object.create(null);
    if (!payload || !Array.isArray(payload.sections)) return map;

    for (const s of payload.sections) {
      const id = String((s && (s.id || s.sectionId)) || '').trim();
      if (!id) continue;
      map[id] = toArray(s.items || s.cards);
    }

    return map;
  }

  function buildSectionsFromSnapshot(snapshot) {
    const sectionsMap = snapshot && snapshot.pages && snapshot.pages.home && snapshot.pages.home.sections;
    const out = Object.create(null);

    if (!sectionsMap || typeof sectionsMap !== 'object') {
      return out;
    }

    for (const key of ALL_KEYS) {
      // Snapshot Engine already publishes the authoritative slot order.
      // Preserve that order exactly so real products stay in slots 1,2,3...
      // instead of being re-ranked to the end by front-side weight/order sorting.
      out[key] = toArray(sectionsMap[key]).map((item) =>
        normalizeItem(item, { page: 'home', section: key })
      );
    }

    return out;
  }

  function normalizeFeedSectionsMap(feedMap) {
    const out = Object.create(null);

    for (const key of ALL_KEYS) {
      const raw = feedMap[key] || [];
      out[key] = sortItems(
        toArray(raw).map((item) => normalizeItem(item, { page: 'home', section: key }))
      );
    }

    return out;
  }

  function legacyKey(key) {
    if (key.startsWith('home_right_')) return key.replace('home_right_', 'home-right-');
    return key.replace('home_', 'home-shop-');
  }

  function resolveSectionItems(sectionMap, key) {
    if (!sectionMap) return [];
    const alt = key.replace(/_/g, '-');
    return sectionMap[key] || sectionMap[alt] || sectionMap[legacyKey(key)] || [];
  }

function bindIncremental(target, items) {

  const isRight = target.isRight;
  const limit = isRight ? RIGHT_LIMIT : MAIN_LIMIT;

  let offset = 0;

  function renderMore() {
    const batch = isRight ? RIGHT_BATCH : MAIN_BATCH;
    const end = Math.min(offset + batch, limit, items.length);
    const frag = document.createDocumentFragment();

    for (let i = offset; i < end; i++) {
      const it = items[i];
      const eager = i < FIRST_VIEW_EAGER;
      frag.appendChild(isRight ? buildRightCard(it, eager) : buildMainCard(it, eager));
    }

    target.list.appendChild(frag);
    offset = end;
  }

  target.list.innerHTML = '';

  // 초기 렌더링은 화면 크기와 관계없이 한 묶음만 실행한다.
  renderMore();

  const scroller = target.scroller;
  if (!scroller) return;

  scroller.addEventListener('scroll', function () {

    if (offset >= items.length || offset >= limit) return;

    const rightUsesHorizontalScroll = isRight && (scroller.scrollWidth > scroller.clientWidth + 1);
    const nearEnd = isRight
      ? (rightUsesHorizontalScroll
          ? (scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 20)
          : (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 20))
      : (scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 20);

    if (nearEnd) renderMore();

  }, { passive: true });
}

  function renderSlot(key, rawItems, preserveSnapshotOrder) {
    const psomEl = qs('[data-psom-key="' + key + '"]');
    if (!psomEl) return;

    const target = resolveTargets(psomEl, key);
    if (!target.list) return;

    if (target.isRight && target.scroller) {
      try {
        target.scroller.style.overflowY = 'auto';
        target.scroller.style.webkitOverflowScrolling = 'touch';
        target.scroller.style.touchAction = 'pan-y';
      } catch (e) {}
    }

    const isRight = target.isRight;
    const normalized = toArray(rawItems)
      .map((item) => normalizeItem(item, { page: 'home', section: key }))
      .filter(Boolean);

    // Snapshot order is authoritative. Never discard a published slot merely
    // because its thumbnail is temporarily blank; that would collapse the
    // 100-slot contract and shift every following card. Legacy/feed input may
    // still use the historical sort, but both sources are padded/truncated to
    // exactly 100 slots per section.
    const ordered = preserveSnapshotOrder ? normalized : sortItems(normalized);
    const list = ensureExactSlotCount(ordered, key, isRight);

    if (!list.length) {
      showEmpty(target);
      return;
    }

    if (target.isRight) {
      target.list.innerHTML = '';
    }

    showData(target);
    bindIncremental(target, list);
  }

  async function fetchJSON(url) {
    const isHomeSnapshot = url === SNAPSHOT_CANDIDATES[0];

    if (isHomeSnapshot && window.__IGDC_HOME_SNAPSHOT_DATA__) {
      return window.__IGDC_HOME_SNAPSHOT_DATA__;
    }
    if (isHomeSnapshot && window.__IGDC_HOME_SNAPSHOT_PROMISE__) {
      return await window.__IGDC_HOME_SNAPSHOT_PROMISE__;
    }

    const request = fetch(url, { cache: 'no-store', priority: 'high' }).then(async function(res) {
      if (!res.ok) throw new Error('HTTP ' + res.status + ' @ ' + url);
      return await res.json();
    });

    if (isHomeSnapshot) {
      window.__IGDC_HOME_SNAPSHOT_PROMISE__ = request;
      try {
        const data = await request;
        window.__IGDC_HOME_SNAPSHOT_DATA__ = data;
        return data;
      } catch (e) {
        window.__IGDC_HOME_SNAPSHOT_PROMISE__ = null;
        throw e;
      }
    }

    return await request;
  }

  let initialSnapshotPromise = null;
  function getInitialSnapshotPromise() {
    if (!initialSnapshotPromise) initialSnapshotPromise = fetchJSON(SNAPSHOT_CANDIDATES[0]);
    return initialSnapshotPromise;
  }

  async function loadFromFeed() {
    const payload = await fetchJSON(FEED_URL);
    const sectionMap = normalizeFeedSectionsMap(indexSectionsFromFeed(payload));
    return { source: 'feed', sections: sectionMap };
  }

  async function loadFromSnapshot() {
    let lastErr = null;

    for (const url of SNAPSHOT_CANDIDATES) {
      try {
        const snapshot = url === SNAPSHOT_CANDIDATES[0] ? await getInitialSnapshotPromise() : await fetchJSON(url);
        const sections = buildSectionsFromSnapshot(snapshot);
        return { source: 'snapshot', sections };
      } catch (e) {
        lastErr = e;
      }
    }

    throw lastErr || new Error('SNAPSHOT_LOAD_FAILED');
  }

  async function loadSections() {
    // Home product and right-panel slots are IP scoped. A generic feed is not
    // a safe fallback because it has no request-time country/region proof.
    return await loadFromSnapshot();
  }


  function installHomeNewsTopNavigation() {
    if (window.__IGDC_HOME_NEWS_TOP_NAV_INSTALLED__) return;
    window.__IGDC_HOME_NEWS_TOP_NAV_INSTALLED__ = true;
    document.addEventListener('click', function (ev) {
      const target = ev.target;
      const a = target && target.closest && target.closest('.news-section a.news-btn[href^="http"], a.news-btn[data-igdc-external="top"][href^="http"]');
      if (!a) return;
      // Commerce cards (including Home right top/middle/bottom) own their click
      // through the IGDC contained viewer.  Do not let the legacy news capture
      // handler promote those cards to top-level navigation.
      if (a.hasAttribute('data-igdc-contained-product')) return;
      const href = a.href;
      if (!href) return;
      ev.preventDefault();
      try {
        (window.top || window).location.assign(href);
      } catch (e) {
        window.location.href = href;
      }
    }, true);
  }


  function installCardLayoutGuard() {
    if (document.getElementById('igdc-home-card-layout-guard-v4')) return;
    const style = document.createElement('style');
    style.id = 'igdc-home-card-layout-guard-v4';
    style.textContent = `
      section.shopping-section .shop-row > .shop-card {
        display:grid !important;
        grid-template-rows:minmax(0,1fr) 72px !important;
        align-items:stretch !important;
        justify-items:stretch !important;
        width:250px !important;
        height:330px !important;
        min-height:330px !important;
        max-height:330px !important;
        aspect-ratio:auto !important;
        background:#fff !important;
        background-image:none !important;
        overflow:hidden !important;
        padding:0 !important;
        margin:0 !important;
        box-sizing:border-box !important;
      }
      section.shopping-section .shop-row > .shop-card > .shop-card-image {
        grid-row:1 !important;
        justify-self:stretch !important;
        align-self:stretch !important;
        width:100% !important;
        min-width:100% !important;
        max-width:100% !important;
        height:100% !important;
        min-height:0 !important;
        overflow:hidden !important;
        background:#fff !important;
      }
      section.shopping-section .shop-row > .shop-card > .shop-card-image > img {
        width:100% !important;
        min-width:100% !important;
        max-width:100% !important;
        height:100% !important;
        object-fit:contain !important;
        display:block !important;
      }
      section.shopping-section .shop-row > .shop-card > .shop-card-cap {
        grid-row:2 !important;
        position:static !important;
        justify-self:stretch !important;
        align-self:stretch !important;
        box-sizing:border-box !important;
        width:auto !important;
        min-width:0 !important;
        max-width:none !important;
        height:72px !important;
        position:relative !important;
        left:0 !important;
        right:0 !important;
        min-height:72px !important;
        max-height:72px !important;
        margin:0 !important;
        padding:6px 8px !important;
        background:#f4f6f8 !important;
        border-top:1px solid #cfd5db !important;
        overflow:hidden !important;
        display:block !important;
        text-align:left !important;
      }
      section.shopping-section .shop-row > .shop-card > .shop-card-cap > .shop-card-cap-text {
        display:-webkit-box !important;
        width:100% !important;
        min-width:0 !important;
        max-width:100% !important;
        margin:0 !important;
        color:#222 !important;
        font-size:14px !important;
        font-weight:700 !important;
        line-height:1.35 !important;
        white-space:normal !important;
        overflow:hidden !important;
        overflow-wrap:anywhere !important;
        word-break:break-word !important;
        -webkit-box-orient:vertical !important;
        -webkit-line-clamp:3 !important;
      }

      .ad-panel .ad-section .ad-list > .ad-box {
        display:grid !important;
        grid-template-rows:minmax(0,1fr) 58px !important;
        align-items:stretch !important;
        justify-items:stretch !important;
        overflow:hidden !important;
        padding:0 !important;
        margin:0 !important;
        box-sizing:border-box !important;
      }
      .ad-panel .ad-section .ad-list > .ad-box > .home-right-card-image {
        grid-row:1 !important;
        justify-self:stretch !important;
        align-self:stretch !important;
        width:100% !important;
        min-width:100% !important;
        max-width:100% !important;
        min-height:0 !important;
        overflow:hidden !important;
      }
      .ad-panel .ad-section .ad-list > .ad-box > .home-right-card-image > img {
        width:100% !important;
        min-width:100% !important;
        max-width:100% !important;
        height:100% !important;
        object-fit:contain !important;
      }
      .ad-panel .ad-section .ad-list > .ad-box > .home-right-card-cap {
        grid-row:2 !important;
        justify-self:stretch !important;
        align-self:stretch !important;
        box-sizing:border-box !important;
        width:auto !important;
        min-width:0 !important;
        max-width:none !important;
        position:relative !important;
        left:0 !important;
        right:0 !important;
        height:58px !important;
        min-height:58px !important;
        max-height:58px !important;
        margin:0 !important;
        padding:5px 6px !important;
        background:#f4f6f8 !important;
        border-top:1px solid #cfd5db !important;
        overflow:hidden !important;
        display:block !important;
        text-align:left !important;
      }
      .ad-panel .ad-section .ad-list > .ad-box > .home-right-card-cap > .home-right-card-cap-text {
        display:-webkit-box !important;
        width:100% !important;
        min-width:0 !important;
        max-width:100% !important;
        margin:0 !important;
        color:#222 !important;
        font-size:12px !important;
        font-weight:700 !important;
        line-height:1.3 !important;
        white-space:normal !important;
        overflow:hidden !important;
        overflow-wrap:anywhere !important;
        word-break:break-word !important;
        -webkit-box-orient:vertical !important;
        -webkit-line-clamp:3 !important;
      }

      @media (max-width:600px){
        section.shopping-section .shop-row > .shop-card{
          width:100% !important;
          height:auto !important;
          min-height:0 !important;
          max-height:none !important;
          aspect-ratio:4/5 !important;
          grid-template-rows:minmax(0,1fr) 72px !important;
        }
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  async function boot() {
    try {
      const loaded = await loadSections();
      const sections = loaded.sections || Object.create(null);

      const preserveSnapshotOrder = loaded.source === 'snapshot';

      // First paint: render the first Home main rail and all three Home
      // right rails from the exact same country-verified snapshot. Preserve
      // the real item order and all 200 slots in every section.
      renderSlot(KEYS_MAIN[0], resolveSectionItems(sections, KEYS_MAIN[0]), preserveSnapshotOrder);
      for (const key of KEYS_RIGHT) {
        renderSlot(key, resolveSectionItems(sections, key), preserveSnapshotOrder);
      }
      await new Promise(function(resolve){
        if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(function(){resolve();});
        else setTimeout(resolve, 0);
      });
      for (const key of KEYS_MAIN.slice(1)) {
        renderSlot(key, resolveSectionItems(sections, key), preserveSnapshotOrder);
        // Yield a task between below-fold rows, even when rAF is throttled.
        await new Promise(function(resolve){setTimeout(resolve,0);});
      }

      window.__HOME_PRODUCTS_AUTOMAP_V2_SOURCE__ = loaded.source;
      window.__IGDC_HOME_AUTOMAP_RENDERED__ = true;
      try {
        document.dispatchEvent(new CustomEvent('igdc:home-automap-rendered', {
          detail: { source: loaded.source }
        }));
      } catch (_e) {}
    } catch (e) {
      for (const key of ALL_KEYS) {
        const psomEl = qs('[data-psom-key="' + key + '"]');
        if (!psomEl) continue;
        const target = resolveTargets(psomEl, key);
        showEmpty(target);
      }
      try {
        console.error('[HOME AUTOMAP V2] Error:', e);
      } catch (_) {}
    }
  }

  installCardLayoutGuard();
  installHomeNewsTopNavigation();
  // Start the canonical snapshot request as soon as this script is evaluated.
  // Rendering still waits for the DOM, but network/JSON time overlaps page parsing.
  getInitialSnapshotPromise().catch(function(){ initialSnapshotPromise = null; });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function(){
      installHomeNewsTopNavigation();
      boot();
    });
  } else {
    boot();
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
