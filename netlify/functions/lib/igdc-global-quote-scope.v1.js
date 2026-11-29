'use strict';
const auth=require('./distribution-center-auth');
const access=require('./distribution-center-access');
const center=require('./distribution-center-core');
const registry=require('./search-exposure/registry');
const currency=require('../../../distribution-center/currency-policy');
const crypto=require('node:crypto');
const error=center.error;
const eq=x=>'eq.'+x;
const idOK=x=>typeof x==='string'&&/^[\p{L}\p{N}_.:@-]{1,220}$/u.test(x);
async function resolve(e,b,db,deps={}){
 const country=b.country, kind=b.kind, id=b.id;
 if(!center.countries.has(country)||country==='KP'||!idOK(id)||!['hq','center'].includes(kind))throw error(400,'상품·국가·관리 영역 확인 필요');
 let member, record, binding;
 if(kind==='hq'){
  member=await (deps.owner||auth.requireOwner)(e);
  const rows=(deps.registry||registry.buildRegistry)().targets.filter(x=>x.kind==='commerce'&&x.id===id&&x.eligibleMarkets?.includes(country));
  if(rows.length!==1)throw error(404,'해당 국가의 공개 등록 상품 없음');
  record=rows[0];binding=[id,country,record.sourceUrl,record.price,record.currency,record.fingerprint];
 }else{
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))throw error(400,'상품 ID 오류');
  member=await (deps.member||auth.authenticateMember)(e);
  const [grant]=await db('dcenter_grants',{member_id:eq(member.memberId),limit:'1'});
  const g=await (deps.scope||access.scope)(e,member,grant,country);
  const [row]=await db('dcenter_products',{id:eq(id),country:eq(country),limit:'1'});
  if(!row||!center.allowed(g,member,row))throw error(404,'권한 내 상품 없음');
  record=row;binding=[id,country,row.seller_id,row.revision,row.source_ref,row.cost,row.base];
 }
 if(!member?.memberId)throw error(403,'회원 권한 확인 필요');
 return {kind,id,country,memberId:member.memberId,title:String(record.title||'').slice(0,220),binding:crypto.createHash('sha256').update(JSON.stringify(binding)).digest('hex'),currencies:currency.countries[country]||[]};
}
module.exports={resolve};
