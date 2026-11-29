'use strict';
// Only carries a selected market, never tokens, costs, seller identity or product data.
(()=>{for(const a of document.querySelectorAll('[data-igdc-quote-launch]'))a.addEventListener('click',()=>{const c=window.IGDCCountryBudgetBridge?.scope?.()?.country||document.getElementById('scope-country')?.value||'';a.href='/distribution-center/global-quote-preview.html'+(/^[A-Z]{2}$/.test(c)?'?country='+encodeURIComponent(c):'');});})();
