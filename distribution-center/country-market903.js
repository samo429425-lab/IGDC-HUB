'use strict';
// Country-market discovery references only. Never grants permission or implies
// an API integration, local seller eligibility, tax approval or verified price.
(function(root){
 const refs=Object.freeze({
 US:['Amazon US','Walmart','eBay US'],CA:['Amazon Canada','Walmart Canada','Kijiji'],GB:['Amazon UK','eBay UK','Gumtree'],
 JP:['Rakuten Ichiba','Amazon Japan','Mercari Japan'],CN:['Taobao','JD.com','Tmall'],TW:['momo','PChome','Shopee Taiwan'],
 HK:['HKTVmall','Carousell Hong Kong'],SG:['Shopee Singapore','Lazada Singapore','Carousell Singapore'],
 MY:['Shopee Malaysia','Lazada Malaysia','Mudah'],TH:['Shopee Thailand','Lazada Thailand'],VN:['Shopee Vietnam','Lazada Vietnam','Tiki'],
 PH:['Shopee Philippines','Lazada Philippines'],ID:['Tokopedia','Shopee Indonesia','Blibli'],IN:['Flipkart','Amazon India','Meesho'],
 AU:['Amazon Australia','eBay Australia','Gumtree Australia'],NZ:['Trade Me'],DE:['Amazon Germany','eBay Germany','Kleinanzeigen'],
 FR:['Amazon France','Cdiscount','Leboncoin'],IT:['Amazon Italy','Subito'],ES:['Amazon Spain','Wallapop'],NL:['bol','Marktplaats'],
 BE:['bol','2dehands'],PL:['Allegro','OLX Poland'],SE:['Tradera','Blocket'],NO:['FINN'],DK:['DBA'],FI:['Tori'],
 CH:['Ricardo','Galaxus'],AT:['Willhaben'],CZ:['Alza','Aukro'],PT:['OLX Portugal'],TR:['Trendyol','Hepsiburada'],
 BR:['Mercado Livre','Shopee Brazil','OLX Brazil'],MX:['Mercado Libre Mexico','Amazon Mexico'],AR:['Mercado Libre Argentina'],
 CL:['Mercado Libre Chile','Falabella Chile'],CO:['Mercado Libre Colombia'],PE:['Mercado Libre Peru'],
 AE:['noon UAE','Amazon UAE'],SA:['noon Saudi Arabia','Amazon Saudi Arabia'],EG:['Jumia Egypt','Amazon Egypt'],
 ZA:['Takealot','Bob Shop'],KE:['Jumia Kenya'],NG:['Jumia Nigeria','Jiji Nigeria'],PK:['Daraz Pakistan'],
 BD:['Daraz Bangladesh'],LK:['Daraz Sri Lanka'],NP:['Daraz Nepal'],UA:['Rozetka','OLX Ukraine'],RU:['Ozon','Wildberries'],
 IL:['Yad2'],MA:['Avito Morocco'],GH:['Jumia Ghana'],KZ:['Kaspi.kz']
 });
 for(const names of Object.values(refs))Object.freeze(names);
 const kr=Object.freeze(['IGDC','쿠팡','G마켓','옥션','당근']);
 function view(country){
  if(typeof country!=='string'||!/^[A-Z]{2}$/.test(country))return {country:'',channels:[],references:[],krOperational:false};
  if(country==='KR')return {country,channels:[...kr],references:[],krOperational:true};
  return {country,channels:[],references:Object.hasOwn(refs,country)?[...refs[country]]:[],krOperational:false};
 }
 function approved(root){
  if(root.DCenterLocal)return 'KR';
  const a=root.DCenterFrontAccess, token=root.IGDCMemberAuth?.getIdToken?.();
  return token&&root.DCenterScopeTokenMatches?.(token)&&root.DCenterCatalog?.countries?.some(c=>c.code===a?.country)?a.country:'';
 }
 const api=Object.freeze({view,approved});
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.DCenterCountryMarket903=api;
})(typeof window==='undefined'?globalThis:window);
