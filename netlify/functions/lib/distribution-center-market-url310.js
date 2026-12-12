'use strict';
const channels=Object.freeze({coupang:'https://www.coupang.com/',gmarket:'https://www.gmarket.co.kr/',auction:'https://www.auction.co.kr/',karrot:'https://www.daangn.com/'});
const markets=Object.keys(channels);
function productKey(raw,market){try{if(typeof raw!=='string'||raw.length>2048||!Object.hasOwn(channels,market))return '';const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.port)return '';const h=u.hostname.toLowerCase(),p=u.pathname;let id='';
 if(market==='coupang'&&['www.coupang.com','coupang.com','m.coupang.com'].includes(h)){id=/^\/vp\/products\/(\d+)\/?$/.exec(p)?.[1]||'';const variants=['itemId','vendorItemId'].map(k=>u.searchParams.getAll(k));if(variants.some(a=>a.length>1||a.some(x=>!/^\d+$/.test(x))))return '';return id?market+':'+id+':'+variants.map(a=>a[0]||'').join(':'):'';}
 if(market==='gmarket'&&['item.gmarket.co.kr','mitem.gmarket.co.kr','www.gmarket.co.kr'].includes(h)&&/^\/(?:Item|ItemDetail|item)\/?$/i.test(p)){const a=[...u.searchParams].filter(([k])=>k.toLowerCase()==='goodscode');id=a.length===1&&/^\d+$/.test(a[0][1])?a[0][1]:'';}
 if(market==='auction'&&['itempage3.auction.co.kr','itempage.auction.co.kr','mitem.auction.co.kr','www.auction.co.kr'].includes(h)&&/^\/(?:DetailView.aspx|Item|ItemDetail)\/?$/i.test(p)){const a=[...u.searchParams].filter(([k])=>k.toLowerCase()==='itemno');id=a.length===1&&/^[A-Za-z0-9]{5,30}$/.test(a[0][1])?a[0][1]:'';}
 if(market==='karrot'&&['www.daangn.com','daangn.com'].includes(h)){id=/^\/(?:kr\/)?(?:articles|buy-sell)\/([A-Za-z0-9가-힣%_-]{4,250})\/?$/.exec(p)?.[1]||'';}
 return id?market+':'+id:'';}catch{return '';}}
module.exports={channels,markets,productKey};
