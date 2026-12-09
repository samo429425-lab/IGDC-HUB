"use strict";
// Distribution research routing only. Never authorizes publishing or changes placed items.
const PSOM = require('../data/psom.json');
const keys = Object.freeze(PSOM.pages.distribution.sections.slice());
const legacy = ['recommend','sponsor','trending','new','special','others','right','extra'];
const aliases = Object.freeze(legacy.flatMap((name,i)=>[`dist${i+1}`,`dist-${i+1}`,`distribution${i+1}`,`distribution-${i+1}`].map(a=>[a,'distribution-'+name])));
function section(value){
  const key=String(value||'').trim().toLowerCase().replace(/^distribution\|/,'').replace(/_/g,'-');
  if(keys.includes(key))return key;
  return (aliases.find(a=>a[0]===key)||[])[1]||'';
}
const english={recommend:['recommended consumer products','new products','beauty','fashion','footwear','small appliances','household essentials','kitchenware','groceries','pet supplies','toys','stationery','furniture'],trending:['popular consumer products','best selling products','popular cosmetics','popular apparel','popular footwear','popular appliances','popular household essentials','popular kitchenware','popular groceries','popular pet supplies','popular toys','popular stationery','popular furniture'],sponsor:['cosmetics','skincare','makeup','body care','hair care'],special:['apparel','fashion','brand clothing'],footwear:['footwear','outdoor equipment','hiking boots'],new:['small appliances','electronics','computer peripherals'],others:['household essentials','kitchenware','cleaning supplies','cookware','tableware'],extra:['food','groceries','packaged food','produce','seafood','beverages'],misc:['pet supplies','toys','stationery','hobby supplies','office supplies','automotive accessories','craft supplies'],right:['branded furniture','branded apparel','premium brands']};
function researchTerms(value,lang){
  const key=section(value);if(!key)return [];
  const entry=PSOM.commercePlacementPolicy.sections['distribution|'+key]||{};
  return (/^ko(?:[-_]|$)/i.test(String(lang||'')) ? (entry.searchbankKeywordsKo||[]) : (english[key.slice(13)]||[])).filter(x=>x&&x!=='기타 상품');
}
function researchQuery(value, raw, lang, index=0){
  const key=section(value); if(!key)return String(raw||'');
  const q=String(raw||'').trim();
  if(q&&!section(q)&&q.toLowerCase()!=='distribution'&&q.toLowerCase()!=='distributionhub')return q;
  const terms=researchTerms(key,lang);const n=Number(index);
  return terms.length?terms[(Number.isSafeInteger(n)&&n>=0?n:0)%terms.length]:'';
}
// Use authoritative section fields, not tags/keyword hints. A tag is not a placement.
function itemSection(item){
  if(!item||typeof item!=='object')return '';
  const bind=item.bind||{},p=item.placement||{},lp=item.layerPointer||{};
  for(const v of [p.section,p.sectionKey,bind.section,bind.psom_key,item.psom_key,item.section,item.slotKey,lp.section,lp.slotKey]){
    if(v!=null&&String(v).trim())return section(v);
  }
  return '';
}
function exact(item,value){
 const key=section(value); if(!key||itemSection(item)!==key)return false;
 const page=String(item.placement?.page||item.bind?.page||item.page||item.layerPointer?.page||'').toLowerCase();
 return !page||['distribution','distributionhub','distribution-hub','distributionhub.html','commerce'].includes(page);
}
module.exports={keys,aliases,section,researchTerms,researchQuery,itemSection,exact};
