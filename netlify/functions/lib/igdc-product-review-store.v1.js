'use strict';
const core=require('./igdc-product-page-core.v1');
const eq=v=>'eq.'+v;
function filters(ctx){return {product_id:eq(ctx.id),market:eq(ctx.market),identity:eq(ctx.identity)};}
async function list(db,ctx,offset=0,manage=false){
 if(!Number.isSafeInteger(offset)||offset<0||offset>3000)throw core.error(400,'Invalid review offset.');
 const f=filters(ctx);
 if(manage)return {reviews:await db('igdc_product_reviews_v1',{...f,select:'id,rating,content,status,created_at,updated_at',order:'updated_at.desc,id.asc',limit:'50'})};
 const [reviews,summary]=await Promise.all([db('igdc_product_reviews_v1',{...f,status:'eq.published',select:'id,rating,content,created_at,updated_at',order:'updated_at.desc,id.asc',offset:String(offset),limit:'30'}),db('igdc_product_review_summary_v1',{...f,select:'count,average',limit:'1'})]);
 const count=Number(summary[0]?.count||0);return {reviews,next_offset:reviews.length===30&&offset+30<=3000&&offset+30<count?offset+30:null,count,average:summary[0]?.average==null?null:Number(summary[0].average)};
}
async function write(db,ctx,member,b){if(typeof member?.memberId!=='string'||!member.memberId.trim()||member.memberId.length>200)throw core.error(401,'Member authentication required.');const value=core.reviewInput(b);await db('igdc_product_reviews_v1',{on_conflict:'product_id,market,identity,member_id'},'POST',{product_id:ctx.id,market:ctx.market,identity:ctx.identity,member_id:member.memberId,...value,status:'pending',updated_at:new Date().toISOString()},'resolution=merge-duplicates,return=minimal');return {ok:true,status:'pending'};}
async function moderate(db,ctx,b){if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(b.review_id||'')||!['published','hidden'].includes(b.status)||typeof b.updated_at!=='string'||!Number.isFinite(Date.parse(b.updated_at)))throw core.error(400,'Invalid moderation.');const rows=await db('igdc_product_reviews_v1',{...filters(ctx),id:eq(b.review_id),updated_at:eq(b.updated_at)},'PATCH',{status:b.status,updated_at:new Date().toISOString()});if(rows.length!==1)throw core.error(409,'Review changed. Reload.');return {ok:true};}
module.exports={list,write,moderate};
