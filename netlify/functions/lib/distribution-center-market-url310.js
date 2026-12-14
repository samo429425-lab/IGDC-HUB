'use strict';
const channels=Object.freeze({coupang:'https://www.coupang.com/',gmarket:'https://www.gmarket.co.kr/',auction:'https://www.auction.co.kr/',karrot:'https://www.daangn.com/',ssg:'https://www.ssg.com/',lotteon:'https://www.lotteon.com/',oliveyoung:'https://www.oliveyoung.co.kr/'});
const markets=Object.keys(channels);
function productKey(raw,market){try{if(typeof raw!=='string'||raw.length>2048||!Object.hasOwn(channels,market))return '';const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.port)return '';const h=u.hostname.toLowerCase(),p=u.pathname;let id='';
 if(market==='coupang'&&['www.coupang.com','coupang.com','m.coupang.com'].includes(h)){id=/^\/vp\/products\/(\d+)\/?$/.exec(p)?.[1]||'';const variants=['itemId','vendorItemId'].map(k=>u.searchParams.getAll(k));if(variants.some(a=>a.length>1||a.some(x=>!/^\d+$/.test(x))))return '';return id?market+':'+id+':'+variants.map(a=>a[0]||'').join(':'):'';}
 if(market==='gmarket'&&['item.gmarket.co.kr','mitem.gmarket.co.kr','www.gmarket.co.kr'].includes(h)&&/^\/(?:Item|ItemDetail|item)\/?$/i.test(p)){const a=[...u.searchParams].filter(([k])=>k.toLowerCase()==='goodscode');id=a.length===1&&/^\d+$/.test(a[0][1])?a[0][1]:'';}
 if(market==='auction'&&['itempage3.auction.co.kr','itempage.auction.co.kr','mitem.auction.co.kr','www.auction.co.kr'].includes(h)&&/^\/(?:DetailView.aspx|Item|ItemDetail)\/?$/i.test(p)){const a=[...u.searchParams].filter(([k])=>k.toLowerCase()==='itemno');id=a.length===1&&/^[A-Za-z0-9]{5,30}$/.test(a[0][1])?a[0][1]:'';}
 if(market==='ssg'&&['www.ssg.com','ssg.com','emart.ssg.com','shinsegaemall.ssg.com'].includes(h)&&p==='/item/itemView.ssg'){const a=u.searchParams.getAll('itemId'),site=u.searchParams.getAll('siteNo'),store=u.searchParams.getAll('salestrNo');if(a.length!==1||!/^\d{8,20}$/.test(a[0])||[site,store].some(v=>v.length>1||v.some(n=>!/^\d{1,12}$/.test(n))))return '';return 'ssg:'+a[0]+':'+(site[0]||'')+':'+(store[0]||'');}
 if(market==='lotteon'&&['www.lotteon.com','lotteon.com'].includes(h)){id=/^\/(?:p|m)\/product\/(LO[0-9]{6,20})\/?$/.exec(p)?.[1]||'';}
 if(market==='oliveyoung'&&['www.oliveyoung.co.kr','oliveyoung.co.kr','m.oliveyoung.co.kr'].includes(h)&&p==='/store/goods/getGoodsDetail.do'){const a=u.searchParams.getAll('goodsNo');id=a.length===1&&/^A[0-9]{9,15}$/.test(a[0])?a[0]:'';}
 if(market==='karrot'&&['www.daangn.com','daangn.com'].includes(h)){id=/^\/(?:kr\/)?(?:articles|buy-sell)\/([A-Za-z0-9가-힣%_-]{4,250})\/?$/.exec(p)?.[1]||'';}
 return id?market+':'+id:'';}catch{return '';}}
module.exports={channels,markets,productKey};
