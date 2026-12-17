"use strict";
// Public, same-content language alternates only. No links to unrelated pages,
// no hidden body links and no expansion of the approved commerce registry.
const ORIGIN="https://igdcglobal.com";
const LANGS=Object.freeze(["ko","ar","bn","de","en","es","fa","fr","hi","hu","id","it","ja","ms","nl","pl","pt","ru","sv","sw","ta","th","tl","tr","uk","ur","uz","vi","zh","zht"]);
const FRONT=Object.freeze(["home","distributionhub","mediahub","networkhub","socialnetwork","tour","donation"]);
const GUIDES=Object.freeze(["platform","maru"]);
function esc(v){return String(v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
function route(family,lang){
 if(!LANGS.includes(lang))throw Error("UNKNOWN_LOCALE");
 if(FRONT.includes(family))return lang==="ko"?`/${family}.html`:`/${lang}/${family}_${lang}.html`;
 if(GUIDES.includes(family))return `/igdc-amplify-${family}${lang==="ko"?"":"-"+lang}.html`;
 throw Error("UNKNOWN_FAMILY");
}
function languageTag(family,lang){
 if(FRONT.includes(family))return ({ko:"ko-KR",zh:"zh-CN",zht:"zh-TW"})[lang]||lang;
 return ({zh:"zh-Hans",zht:"zh-Hant"})[lang]||lang;
}
function familyRows(family){return LANGS.map(lang=>({lang,tag:languageTag(family,lang),url:ORIGIN+route(family,lang)}));}
const byUrl=new Map();
for(const family of [...FRONT,...GUIDES])for(const row of familyRows(family))byUrl.set(row.url,family);
function familyOf(url){return byUrl.get(url)||null;}
function alternates(family){return [...familyRows(family).map(({tag,url})=>({tag,url})),{tag:"x-default",url:ORIGIN+route(family,"en")}];}
function completeFamilies(urls){const set=new Set(urls);return new Set([...FRONT,...GUIDES].filter(f=>familyRows(f).every(x=>set.has(x.url))));}
function alternateXml(url,complete){const family=familyOf(url);return family&&complete.has(family)?alternates(family).map(x=>`<xhtml:link rel="alternate" hreflang="${esc(x.tag)}" href="${esc(x.url)}" />`).join("\n"):"";}
function verifyAlternates(row,family){const expected=new Map(alternates(family).map(x=>[x.tag.toLowerCase(),x.url]));const actual=new Map();for(const x of row||[]){const k=String(x.tag||"").toLowerCase();if(actual.has(k)||x.rel!=="alternate"||!expected.has(k)||expected.get(k)!==x.url)return false;actual.set(k,x.url);}return actual.size===expected.size;}
module.exports={ORIGIN,LANGS,FRONT,GUIDES,route,languageTag,familyRows,familyOf,alternates,completeFamilies,alternateXml,verifyAlternates};
