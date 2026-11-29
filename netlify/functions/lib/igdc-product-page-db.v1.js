'use strict';
const config=require('./distribution-center-db-config');
const allowed=new Set(['igdc_product_page_plans_v1','igdc_product_reviews_v1','igdc_product_review_summary_v1','dcenter_products','dcenter_grants','igdc_center_activation_v1']);
async function db(table,query={},method='GET',body,prefer='return=representation'){
 if(!allowed.has(table))throw Error('Invalid table');
 const {url,key}=config.resolve();
 const r=await fetch(`${url}/rest/v1/${table}?${new URLSearchParams(query)}`,{method,headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json',Prefer:prefer},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(2500)});
 if(!r.ok)throw Object.assign(Error('Product page database unavailable.'),{statusCode:r.status===409?409:503});
 const raw=await r.text();return raw?JSON.parse(raw):[];
}
module.exports={db};
