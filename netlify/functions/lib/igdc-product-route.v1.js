'use strict';
// Read-only candidate for front-to-product handoff. No publication or redirects.
const {countryCode,regionCode}=require('./request-geo.v1');
const {safeHttps}=require('./commerce-product-standard.v1');
const countries=new Set(require('../../../distribution-center/countries.json').map(x=>x.code));
function resolve(targets,{id,source,geo,lang}={}){
 if(typeof id!=='string'||! /^[\p{L}\p{N}_.:@-]{1,220}$/u.test(id))return null;
 const country=countryCode(geo?.country), region=regionCode(geo?.region,country), href=safeHttps(source);
 if(!countries.has(country)||country==='KP'||!href)return null;
 const matches=targets.filter(x=>x.kind==='commerce'&&x.id===id);
 if(matches.length!==1)return null;
 const r=matches[0];
 if(safeHttps(r.sourceUrl)!==href||!r.eligibleMarkets?.includes(country))return null;
 const m=r.markets?.find(x=>x.country===country);
 if(!m||!(m.nationwide===true||(region&&m.regions?.includes(region))))return null;
 const language=typeof lang==='string'&&/^[a-z]{2,3}(?:-[a-z]{2,4})?$/i.test(lang)?lang.toLowerCase():'en';
 return `/product/${encodeURIComponent(id)}/${country}?lang=${encodeURIComponent(language)}`;
}
module.exports={resolve};
