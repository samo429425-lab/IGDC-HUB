'use strict';
// Search hints only; never promote a hint to a verified purchase or matching product.
const P=require('../../../distribution-center/price253-core');
const R=require('../../../distribution-center/research-core');
const norm=x=>typeof x==='string'?x.normalize('NFKC').replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim():'';
function join(...values){const out=[];for(const v of values.map(norm).filter(Boolean))if(!out.some(x=>x.toLowerCase()===v.toLowerCase())&&!out.some(x=>x.toLowerCase().startsWith(v.toLowerCase()+' ')))out.push(v);return out.join(' ').slice(0,220);}
function plan(record={}){const brand=norm(record.brand),title=norm(record.title),raw=norm(record.model),source=P.wholesaleSource(record),sku=norm(record.catalog155?.sku);const model=raw&&![source?.id,sku,record.supplier265?.id].map(norm).filter(Boolean).some(x=>x.toLowerCase()===raw.toLowerCase())?raw:'';
 const gtin=R.gtin(record.gtin||record.details?.barcode||record.catalog155?.gtin);const family=title.replace(/\s*[-–—,]\s*(?:size\s*\d+|사이즈\s*\d+).*$/i,'').replace(/\s+(?:size|사이즈)\s*\d+(?:\.\d+)?\s*$/i,'');
 const titled=brand&&family.toLowerCase().startsWith(brand.toLowerCase()+' ')?family:join(brand,family);const primary=gtin?join(brand,gtin):brand&&model?join(brand,model):titled||join(model,title);const fallback=join(titled,'가격');return {primary:primary.slice(0,220),fallback:fallback.slice(0,220),wholesale:(model?join(brand,model):titled||title).slice(0,80),wholesaleFallback:titled.slice(0,80),strategy:gtin?'gtin_then_title':model?'model_then_title':'title_then_detail',model,gtin:gtin||null};}
module.exports={plan};
