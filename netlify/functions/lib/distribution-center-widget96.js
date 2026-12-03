'use strict';
const crypto=require('node:crypto');
const TTL=8*60*1000;
const sign=(fields,w,expires)=>crypto.createHmac('sha256',w.key).update(JSON.stringify(['igdc-widget96-test',fields.member,fields.order,fields.pgOrder,fields.mid,fields.fingerprint,fields.gross,w.client,expires])).digest('hex');
function issue(fields,w,now=Date.now()){const expires=now+TTL;return expires+'.'+sign(fields,w,expires);}
function verify(token,fields,w,now=Date.now()){
 if(typeof token!=='string'||!/^\d{1,16}\.[a-f0-9]{64}$/.test(token))return false;
 const [x,mac]=token.split('.'),expires=Number(x);
 if(!Number.isSafeInteger(expires)||expires<=now||expires>now+TTL)return false;
 return crypto.timingSafeEqual(Buffer.from(mac,'hex'),Buffer.from(sign(fields,w,expires),'hex'));
}
module.exports={issue,verify,TTL};
